'use strict';
/*
 * tabs/config.js — LA PESTAÑA CONFIGURACIÓN DEL SITIO DE LA ORGANIZACIÓN.
 *
 * Qué resuelve: quien mantiene el arnés en una organización configura lo de la organización desde el sitio —dónde vive
 * cada repo, a quién se asignan avisos y pedidos, los despliegues, el canal del aviso, personas y máquinas, el sitio
 * mismo, los umbrales y las diferencias declaradas de la paridad— con las MISMAS validaciones que usa el arnés, y cada
 * cambio se propone con una rama y un pedido al repo que corresponde (nunca se escribe la rama principal). No toca la
 * configuración de ninguna máquina; muestra, de sólo lectura, los productos y la versión del arnés de cada máquina.
 *
 * QUIÉN ENTRA: todas las rutas se registran en la tabla de rutas del sitio como `maintainer` (un dev recibe 403 sin
 * un dato; sin sesión, lo que manda el sitio). Cada ESCRITURA exige, en este orden: el `Origin` del sitio (o, sin `Origin`,
 * `Sec-Fetch-Site: same-origin`), `X-Site-Token` igual al token de la sesión (doble envío: nace con la sesión en la
 * cookie firmada y la página lo recibe en un `<meta>`), `Content-Type` JSON y un cuerpo de hasta 256 KB. Ninguna falta
 * crea nada en ningún repo.
 *
 * LO QUE LEE: los clones que mantienen las fuentes del sitio (`fuentes.clones()`): el de operaciones y, con
 * `SITE_PROFILE_REPO`, el del perfil; el espejo del buzón (`fuentes.dirBuzon`) para las versiones. Las secciones, sus
 * lectores y la revisión viven en scripts/lib/org-config.js (el núcleo común con la página local); la propuesta, en
 * scripts/lib/repo-proposal.js. «Descargar el archivo» no es una ruta: el navegador lo arma con lo que «Revisar» validó.
 *
 * Rutas: GET /configuracion (la página) · GET /static/config.js (su código, sin nada en línea) · GET /api/config (las
 * secciones) · POST /api/config/revisar · POST /api/config/stages (la propuesta de stages, sólo lee) ·
 * POST /api/config/proponer · GET /api/config/propuesta (si el pedido de una propuesta ya existe, por su marca) ·
 * GET /api/config/repo · POST /api/config/repo/revisar · POST /api/config/repo/proponer (la sección por repo: el
 * `advisors.yaml` de cada repo de producto, con las claves de `ORG.CLAVES_DEL_REPO`).
 * Casos: scripts/tests/site-config.test.js y scripts/tests/site-propose.test.js.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnGit } = require('../../lib/clean-git-env.js');
const ORG = require('../../lib/org-config.js');
const RP = require('../../lib/repo-proposal.js');
const { readModes } = require('../../lib/work-modes.js');
const MKC = require('../../metrics/mailbox-key-check.js');
/** La llave de subida del depósito de las ejecuciones (el buzón de las máquinas), en el perfil del equipo. */
const ARCHIVO_DEL_BUZON = 'scripts/metrics/corridas-buzon.json';
const people = require('../../lib/people.js');
const access = require('../access.js');
const { esc } = require('../../nightly/dashboard/common.js');
const { FICHAS: FICHAS_DEL_SITIO } = require('./cards.js');
const views = require('../views.js');
const MODES = require('../mode-changes.js');
const PAGE = require('./work-modes-page.js');
const TX = require('../texts.js');
// los mensajes se arman en castellano (así los guarda el caché y los compara la página local) y se dicen en el idioma
// del pedido al salir de cada ruta (texts.js, `traducirRespuesta`)
const M = (clave, valores) => TX.t('es', clave, valores);
const { dentroDe, limpiarLinea, oidDeTexto } = require('../sources.js');
const { displayFingerprint } = require('../../tools/office/fields.js');
const LANG = require('../language.js');

const TREE = path.join(__dirname, '..', '..', '..');
const CUERPO_MAX = 256 * 1024;
const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
// un nombre de proyecto o repo escrito con %20 (como en una URL) es el mismo que con espacio; uno mal codificado queda
// igual, y quien llama puede anotarlo
const decodificar = (s, alFallar = null) => { try { return decodeURIComponent(s); } catch { if (alFallar) alFallar(s); return s; } };
// lo armado de la pestaña vale, a lo sumo, lo que el refresco de fondo de los datos
const VIGENCIA_MS = 15 * 60 * 1000;
const norm = (c) => String(c || '').trim().toLowerCase();
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
// la lista de quién entra: los correos de quienes mantienen, con la regla de people.js
const mantenedoresDe = (site) => people.listaDeAcceso({ site }).entradas.filter((e) => e.role === 'maintainer').flatMap((e) => e.emails);
const SIN_MANTENEDORES = M('config.sinMantenedores');
const json = (status, obj) => ({ status, tipo: 'application/json; charset=utf-8', cuerpo: JSON.stringify(obj) });
const rechazo = (status, message) => json(status, { ok: false, message });

/**
 * Un archivo de un clon: `{ estado: 'leido', texto, oid }` · `{ estado: 'nuevo' }` · `{ estado: 'ilegible', motivo }`.
 * Con la copia de operaciones la carpeta no tiene git: la versión de cada archivo la dice el `indice` de la foto.
 */
function leer(dir, rel, indice = null) {
  const ruta = path.join(dir, rel);
  let texto;
  try {
    if (fs.existsSync(ruta) && !dentroDe(dir, ruta)) return { estado: 'ilegible', motivo: M('config.noEsDelRepo', { rel }) };
    texto = fs.readFileSync(ruta, 'utf8');
  } catch (e) {
    if (e && e.code === 'ENOENT') return { estado: 'nuevo' };
    return { estado: 'ilegible', motivo: M('config.noSePudoLeer', { rel, codigo: (e && e.code) || 'error' }) };
  }
  if (indice) {
    const oid = isObject(indice.archivos) ? indice.archivos[rel] : null;
    if (typeof oid !== 'string' || !/^[0-9a-f]{40,64}$/.test(oid)) return { estado: 'ilegible', motivo: M('config.copiaSinVersion', { rel }) };
    return { estado: 'leido', texto, oid };
  }
  const r = spawnGit(dir, ['rev-parse', `HEAD:${rel}`], { timeout: 'none' });
  // lo que el sitio acaba de dejar en main y el clon todavía no bajó (`escrito` de sources.js) difiere de HEAD, o no está
  // en HEAD: su versión es la de los bytes del archivo, como la calcularía git. El clon del sitio no tiene otros cambios
  // (cada bajada hace `reset --hard` y `clean`)
  let crudo = null;
  try { const b = fs.readFileSync(ruta); crudo = crypto.createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${b.length}\0`), b])).digest('hex'); } catch { crudo = null; }
  if (r.status !== 0) return crudo && fs.existsSync(path.join(dir, '.git')) ? { estado: 'leido', texto, oid: crudo } : { estado: 'ilegible', motivo: M('config.gitSinVersion', { rel }) };
  return { estado: 'leido', texto, oid: crudo || r.stdout.trim() };
}
// con la marca de orden de bytes, como la lee la máquina (team.js)
const docDe = (t) => { try { const v = JSON.parse(String(t).replace(/^﻿/, '')); return isObject(v) ? v : null; } catch { return null; } };
/** El archivo de una sección en un clon: el de hoy, o el de antes (`archivoViejo`) si el repo todavía sólo trae ése. */
const archivoDe = (s, dir) => (s.archivoViejo && dir && !fs.existsSync(path.join(dir, s.archivo)) && fs.existsSync(path.join(dir, s.archivoViejo)) ? s.archivoViejo : s.archivo);
/**
 * Las herramientas de horas que trae el árbol del sitio, de sus manifiestos (`integrations/<n>/integration.json`, kind
 * `timeTracking`): `[{ name, label, url, token }]`. `url`: si pide la dirección de su instancia en el perfil; `token`: el
 * comando con que cada persona pone el suyo en su máquina (nunca se pide acá). Un manifiesto roto no se ofrece: se dice en
 * `problemas`, igual que la biblioteca que no carga (la pantalla los muestra, en vez de un selector mudo).
 */
function herramientasDeHoras() {
  let INT;
  try { INT = require(path.join(TREE, 'scripts', 'lib', 'integrations.js')); } catch (e) {
    return { horas: [], problemas: [M('config.horasSinBiblioteca', { motivo: (e && e.code) || (e && e.message) || 'error' })] };
  }
  const l = INT.listManifests({ dir: path.join(TREE, 'integrations') });
  const horas = l.manifests.filter((m) => m.kind === 'timeTracking').map((m) => {
    const secreto = m.settings.find((x) => x.type === 'secreto');
    // la dirección de la instancia va en `integrations.<nombre>.url`, la hoja que la sección sabe cambiar
    return { name: m.name, label: m.label, url: m.settings.some((x) => x.type === 'url' && x.from === 'profile' && x.key === `integrations.${m.name}.url`), token: secreto ? `harness.js config set ${secreto.key}` : null };
  });
  return { horas, problemas: l.problems.map((b) => M('config.horasManifiestoRoto', { nombre: b.name, motivo: b.reasons.join('; ') })) };
}
// Qué operación tiene que declarar un conector para atender cada área de integrations.platform: la del equipo abre los
// pedidos de cambio, la de los pedidos de trabajo los crea y la de la cola la lee. Así un conector que sólo hace tarjetas
// se ofrece sólo para los pedidos de trabajo, y uno cuya cola el arnés no lee no se ofrece para la cola (A432).
const AREA_PIDE = [['default', 'change-request.open'], ['workItems', 'work-item.create'], ['queue', 'queue.read']];
/**
 * Los conectores de plataforma que trae el árbol del sitio (`kind: platform`): `[{ name, label, areas }]`, con las
 * áreas que cada uno puede atender por las operaciones de su manifiesto; ninguno si no se leen.
 */
function conectoresDePlataforma() {
  try {
    const INT = require(path.join(TREE, 'scripts', 'lib', 'integrations.js'));
    return INT.listManifests({ dir: path.join(TREE, 'integrations') }).manifests.filter((m) => m.kind === 'platform').map((m) => {
      const ops = Array.isArray(m.operations) ? m.operations : [];
      return { name: m.name, label: m.label, areas: AREA_PIDE.filter(([, op]) => ops.includes(op)).map(([area]) => area) };
    });
  } catch (_) { return []; }
}
/** Los paquetes legibles de las carpetas `packs/` del árbol y del clon del perfil (la capa del equipo trae los suyos). */
function paquetesLegibles(perfilDir) {
  const out = [];
  for (const raiz of [TREE, perfilDir].filter(Boolean)) {
    try { out.push(...require('../../lib/pack-pieces.js').listPacks(path.join(raiz, 'packs')).packs); } catch { /* sin paquetes legibles ahí */ }
  }
  return out;
}
/** Los paquetes que trae esta versión del sitio o el perfil del equipo, y los que activa un valor de `packs.default`. */
function paquetesDe(valor, perfilDir) {
  const instalados = [...new Set(paquetesLegibles(perfilDir).map((p) => p.name))].sort();
  const activos = valor === 'all' ? instalados : Array.isArray(valor) ? instalados.filter((n) => valor.includes(n)) : [];
  return { instalados, activos };
}

/**
 * Cómo contesta el asistente según el perfil: `{ vigente: { language, style, max_chars }, origen }`. Lo que
 * el perfil no dice sale de lo que hace el lector de la máquina sin valor (su `DEFAULTS` y el tope de cada estilo).
 */
function respuestaVigente(lector, doc) {
  const r = doc && isObject(doc.response) ? doc.response : {};
  const def = (lector && lector.DEFAULTS) || {};
  const topes = (lector && lector.TOPE_POR_ESTILO) || {};
  const language = r.language || def['response.language'] || null;
  const style = r.style || def['response.style'] || null;
  const max = Number.isInteger(r.max_chars) ? r.max_chars : (topes[style] || null);
  return {
    vigente: { language, style, max_chars: max },
    origen: { language: r.language ? 'perfil' : 'por defecto', style: r.style ? 'perfil' : 'por defecto', max_chars: Number.isInteger(r.max_chars) ? 'perfil' : 'del estilo' },
  };
}
/**
 * Los revisores que conoce esta versión y el perfil del equipo: los de `agents/*.md` del árbol y del clon del perfil, y
 * los de sus paquetes (`reviewers` de cada pack.json), sin repetir y ordenados. Para elegir el modelo de un revisor por
 * nombre y no escribirlo a mano.
 */
// las herramientas que la puerta de pruebas corre por dentro, con su propia lógica: se muestran, no se cambian
const RUNNERS_INTERNOS = Object.freeze(['dotnet', 'vitest', 'jest', 'node']);
/**
 * Las terminaciones que el arnés ya cuenta como código, por lenguaje, del mismo lector que usan los controles
 * (`code-files.js` de la skill, buscado por su archivo); `null` si esta versión no lo trae: la pantalla no las inventa.
 */
function terminacionesQueReconoce() {
  let skills = [];
  try { skills = fs.readdirSync(path.join(TREE, 'skills')).sort(); }
  catch (e) { return { lista: null, motivo: `no pude listar las skills de esta versión (${(e && e.code) || 'error'})` }; }
  let motivo = 'esta versión del arnés no trae la lista de terminaciones';
  for (const n of skills) {
    const f = path.join(TREE, 'skills', n, 'scripts', 'lib', 'code-files.js');
    if (!fs.existsSync(f)) continue;
    try { const c = require(f); if (typeof c.byLanguage === 'function') return { lista: c.byLanguage(), motivo: null }; }
    catch (e) { motivo = `no pude leer la lista de terminaciones (${String((e && e.message) || e).split('\n')[0]})`; }
  }
  return { lista: null, motivo };
}
/** Lo de fábrica para la sección «Tu tecnología»; sin la tabla en esta versión, `fabrica: null` y el motivo. */
function tecnologiaDeFabrica() {
  try {
    // la skill que la trae se busca por su archivo, como los modelos de hoy (org-config.js, buscarModelosDeHoy)
    let skills = [];
    try { skills = fs.readdirSync(path.join(TREE, 'skills')).sort(); } catch (_) { skills = []; }
    for (const n of skills) {
      const f = path.join(TREE, 'skills', n, 'scripts', 'lib', 'test-runners.js');
      if (!fs.existsSync(f)) continue;
      const t = require(f);
      if (typeof t.factoryTable === 'function') return { fabrica: t.factoryTable(), internos: RUNNERS_INTERNOS };
    }
    return { fabrica: null, internos: RUNNERS_INTERNOS, motivo: 'esta versión del arnés no trae la lista de fábrica' };
  } catch (e) {
    return { fabrica: null, internos: RUNNERS_INTERNOS, motivo: `no pude leer la lista de fábrica (${(e && e.message) || e})` };
  }
}
function revisoresDelArbol(perfilDir) {
  const ids = new Set();
  for (const raiz of [TREE, perfilDir].filter(Boolean)) {
    try { for (const f of fs.readdirSync(path.join(raiz, 'agents'))) if (/^[a-z0-9-]+\.md$/.test(f)) ids.add(f.slice(0, -3)); } catch { /* sin carpeta: ninguno de ahí */ }
  }
  for (const p of paquetesLegibles(perfilDir)) {
    let doc = null; try { doc = JSON.parse(fs.readFileSync(p.file, 'utf8')); } catch { continue; }
    for (const r of Array.isArray(doc && doc.reviewers) ? doc.reviewers : []) if (r && typeof r.agent === 'string' && /^[a-z0-9-]+$/.test(r.agent)) ids.add(r.agent);
  }
  return [...ids].sort();
}

/**
 * Los mismos revisores, agrupados: los del arnés (`paquete: null`) y los de cada paquete, en el orden de su pack.json.
 * Cada uno con su modelo de fábrica, el `model:` de su archivo (como lo lee models.js), para que la pantalla diga qué
 * nivel toma sin que la organización lo elija.
 */
function revisoresPorPaquete(perfilDir) {
  const raices = [TREE, perfilDir].filter(Boolean);
  // { fabrica, ilegible }: sin archivo en una raíz se busca en la otra; un archivo que está y no se puede leer se dice
  const deFabrica = (id) => {
    let ilegible = false;
    for (const raiz of raices) {
      try {
        const fm = (fs.readFileSync(path.join(raiz, 'agents', `${id}.md`), 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || '';
        const m = (fm.match(/^model:\s*["']?([\w.-]+)/m) || [])[1];
        if (['haiku', 'sonnet', 'opus', 'fable'].includes(m)) return { fabrica: m };
      } catch (e) { if (!e || e.code !== 'ENOENT') ilegible = true; }
    }
    return ilegible ? { fabrica: null, ilegible: true } : { fabrica: null };
  };
  const revisor = (id) => ({ id, ...deFabrica(id) });
  const grupos = []; const vistos = new Set();
  for (const p of paquetesLegibles(perfilDir)) {
    // un paquete que no se puede leer va igual, vacío y marcado: la pantalla dice que no pudo leer su lista
    let doc = null; try { doc = JSON.parse(fs.readFileSync(p.file, 'utf8')); } catch { grupos.push({ paquete: p.name, ilegible: true, revisores: [] }); continue; }
    const ids = (Array.isArray(doc && doc.reviewers) ? doc.reviewers : []).map((r) => r && r.agent).filter((id) => typeof id === 'string' && /^[a-z0-9-]+$/.test(id) && !vistos.has(id));
    ids.forEach((id) => vistos.add(id));
    if (ids.length) grupos.push({ paquete: p.name, revisores: ids.map(revisor) });
  }
  // los del arnés y, aparte, los que trae sólo el perfil del equipo (los propios de la organización)
  const delArbol = new Set(revisoresDelArbol(null));
  const todos = revisoresDelArbol(perfilDir).filter((id) => !vistos.has(id));
  const propios = todos.filter((id) => !delArbol.has(id));
  if (propios.length) grupos.unshift({ paquete: null, propios: true, revisores: propios.map(revisor) });
  const nucleo = todos.filter((id) => delArbol.has(id));
  if (nucleo.length) grupos.unshift({ paquete: null, revisores: nucleo.map(revisor) });
  return grupos;
}

/**
 * Qué trae cada perfil de instalación, leído de install-effects.json del árbol y de los hooks de sus integraciones (los
 * textos de cada uno están en su manifiesto): `profiles` de cada entrada.
 */
function perfilesDeInstalacion() {
  try {
    const archivo = JSON.parse(fs.readFileSync(path.join(TREE, 'scripts', 'setup', 'install-effects.json'), 'utf8')).effects || [];
    // un árbol anterior, sin el lector de los manifiestos: sólo el archivo
    let ints = [];
    let faltan = [];
    const lector = path.join(TREE, 'scripts', 'setup', 'harness', 'managed.js');
    if (fs.existsSync(lector)) { const MG = require(lector); if (typeof MG.manifestEffects === 'function') ({ entries: ints, problems: faltan } = MG.manifestEffects(TREE)); }
    const lista = archivo.concat(ints);
    // cada pieza con lo que la pantalla muestra: el título y su grupo, el detalle, si viene prendida y dónde se cambia;
    // las piezas con el mismo título y el mismo detalle (un hook en dos eventos) van una vez; `en` lleva su inglés, y la
    // pantalla elige el idioma (así la respuesta guardada es una sola)
    const ficha = (e) => ({ title: e.title, group: e.group, does: e.does, default: e.default, when: e.when, switch: e.switch || null, site_section: e.site_section || null, site_pending: e.site_pending || null, en: isObject(e.en) ? e.en : null });
    const de = (p) => {
      const vistas = new Set();
      return lista.filter((e) => isObject(e) && Array.isArray(e.profiles) && e.profiles.includes(p) && typeof e.does === 'string' && typeof e.title === 'string')
        .map(ficha).filter((f) => { const k = `${f.title}\0${f.does}`; if (vistas.has(k)) return false; vistas.add(k); return true; });
    };
    // una integración que no se pudo leer no está en las listas: se dice
    return { minimal: de('minimal'), full: de('full'), motivo: faltan.length ? faltan.join(' · ') : null };
  } catch (e) { return { minimal: [], full: [], motivo: M('config.sinEfectos', { codigo: (e && e.code) || 'error' }) }; }
}
/** Lo que trae la organización en el repo del perfil: skills, revisores, guías de alta y paquetes. */
const CONTENIDO = [['agents', M('config.tipoRevisor'), (d, f) => f.endsWith('.md')], ['onboarding', M('config.tipoGuia'), (d, f) => f.endsWith('.md')], ['packs', M('config.tipoPaquete'), (d, f) => fs.existsSync(path.join(d, f, 'pack.json'))]];
// las skills: una carpeta con SKILL.md, hasta tres niveles bajo skills/ (`skills/<s>`, `skills/<grupo>/<s>`,
// `skills/projects/<cliente>/<s>`), como las acepta la capa del equipo
const PROFUNDIDAD_SKILLS = 3;
function skillsDe(raiz, rel, nivel, out, enlace) {
  let nombres = [];
  try { nombres = fs.readdirSync(path.join(raiz, rel), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch (e) {
    if (e && e.code !== 'ENOENT') out.push({ tipo: M('config.carpetaIlegible', { tipo: 'skill', codigo: e.code || 'error' }), ruta: rel, enlace: null });
    return;
  }
  for (const n of nombres) {
    const r = `${rel}/${n}`;
    if (fs.existsSync(path.join(raiz, r, 'SKILL.md'))) out.push({ tipo: 'skill', ruta: r, enlace: enlace(r.split('/').map(encodeURIComponent).join('/')) });
    else if (nivel < PROFUNDIDAD_SKILLS) skillsDe(raiz, r, nivel + 1, out, enlace);
  }
}
function contenidoDelPerfil(dir, enlace) {
  if (!dir) return null;
  const out = [];
  skillsDe(dir, 'skills', 1, out, enlace);
  for (const [carpeta, tipo, es] of CONTENIDO) {
    let nombres = [];
    // una carpeta que no está es «no trae»; una que está y no se deja leer se dice (no es lo mismo que vacía)
    try { nombres = fs.readdirSync(path.join(dir, carpeta)).sort(); } catch (e) {
      if (e && e.code !== 'ENOENT') out.push({ tipo: M('config.carpetaIlegible', { tipo, codigo: e.code || 'error' }), ruta: carpeta, enlace: null });
      continue;
    }
    // el enlace lleva cada parte de la ruta escapada: un nombre con «?» o «#» no rompe la dirección
    for (const f of nombres) if (es(path.join(dir, carpeta), f)) out.push({ tipo, ruta: `${carpeta}/${f}`, enlace: enlace(`${carpeta}/${encodeURIComponent(f)}`) });
  }
  return out;
}

// ── el resumen de lo que cambia una propuesta ──
/** Las hojas de un valor: la ruta de cada valor escalar (y de cada lista u objeto vacío) y lo que vale. */
function hojasDe(valor, ruta, out) {
  if (isObject(valor) && Object.keys(valor).length) for (const k of Object.keys(valor)) hojasDe(valor[k], ruta ? `${ruta}.${k}` : k, out);
  else if (Array.isArray(valor) && valor.length) valor.forEach((x, i) => hojasDe(x, `${ruta}.${i}`, out));
  else out.set(ruta, valor);
  return out;
}
// los valores con nombre propio: la ruta de la hoja y el texto de la pantalla con que se la llama
const ETIQUETAS = { 'response.max_chars': 'pantalla.largoMaximoDeProsaEn' };
// el título que la pantalla le pone a cada sección sale de su propio código (`PLANO`), para que el resumen diga lo mismo
let clavesDeTitulo = null;
function tituloVisible(s, idioma) {
  if (!clavesDeTitulo) {
    clavesDeTitulo = {};
    const rx = /\n\s+([a-z]+): \{ t: T\('(pantalla\.[A-Za-z0-9]+)'\)/g;
    const fuente = ORG.pantalla.toString();
    let m;
    while ((m = rx.exec(fuente))) clavesDeTitulo[m[1]] = m[2];
  }
  return clavesDeTitulo[s.id] ? TX.t(idioma, clavesDeTitulo[s.id]) : s.titulo;
}
/**
 * Las frases de lo que cambia una sección, en el idioma pedido: quién se suma o se saca de la lista de acceso, cada valor
 * con nombre propio, y «Cambiás N valores» para el resto. `antes` y `despues` son los archivos enteros, ya leídos.
 */
function resumenDe(s, antes, despues, idioma) {
  const dec = (clave, valores) => TX.t(idioma, clave, valores);
  const seccion = tituloVisible(s, idioma);
  const frases = [];
  const aparte = [];
  if (s.id === 'sitio') {
    const c = people.cambiosDeAcceso(antes, despues);
    for (const x of c.altas) frases.push(dec('config.resumenSuma', { correo: x.email, rol: x.role, seccion }));
    for (const x of c.bajas) frases.push(dec('config.resumenSaca', { correo: x.email, seccion }));
    for (const x of c.roles) frases.push(dec('config.resumenRol', { correo: x.email, de: x.de, a: x.a, seccion }));
    aparte.push('site.access', 'site.maintainers');
  }
  const ha = hojasDe(antes, '', new Map());
  const hd = hojasDe(despues, '', new Map());
  const mostrar = (v) => (v === undefined ? dec('config.resumenSinValor') : String(typeof v === 'string' ? v : JSON.stringify(v)).replace(/\s+/g, ' ').slice(0, 80));
  let sueltos = 0;
  for (const k of [...new Set([...ha.keys(), ...hd.keys()])]) {
    if (!k || JSON.stringify(ha.get(k)) === JSON.stringify(hd.get(k)) || aparte.some((p) => k === p || k.startsWith(`${p}.`))) continue;
    if (ETIQUETAS[k]) frases.push(dec('config.resumenCambia', { etiqueta: dec(ETIQUETAS[k]).split(' (')[0], antes: mostrar(ha.get(k)), despues: mostrar(hd.get(k)) }));
    else sueltos += 1;
  }
  if (sueltos) frases.push(sueltos === 1 ? dec('config.resumenUnValor', { seccion }) : dec('config.resumenValores', { n: sueltos, seccion }));
  return frases;
}

// ── las marcas de las propuestas ──
// cada propuesta lleva una marca (16 bytes al azar, en 32 caracteres hexadecimales en minúscula)
const FORMA_DE_MARCA = RP.FORMA_DE_MARCA;
// cuántas propuestas terminadas recuerda el sitio, con su respuesta
const MARCAS_RECORDADAS = 200;
// «releé ya» (`GET /api/config?releer=1`): una relectura a la vez y no más de una cada RELECTURA_MS, para que muchas
// páginas abiertas no golpeen el repo
const RELECTURA_MS = 30 * 1000;
// después de aplicar solo, cuánto espera la respuesta al refresco antes de decir «se ve en el próximo refresco»
const ESPERA_REFRESCO_MS = 8 * 1000;

/**
 * Las rutas de la pestaña, para `rutasExtra` de crearSitio. `cfg` es la del servidor; `fuentes`, las del sitio.
 * Inyectables (pruebas): `lectores`, `versionImagen`, `ahora`, `hoy`, `fetch`, `urlBase` (la dirección de la API de cada plataforma) y
 * `remotos` ({ operaciones, perfil }: la plataforma de cada repo cuando la dirección no la dice) y `esperaRefrescoMs`.
 * `demo` (el sitio demo, demo.js): Proponer, Invitar y Revocar revisan como siempre y muestran lo que pasaría, sin abrir nada.
 * `liveModes`: si los modos de trabajo están prendidos (sin ellos, su sección sólo se mira).
 */
function crearRutas({ cfg, fuentes, versionImagen = null, ahora = Date.now, hoy = null, lectores = {}, fetch = globalThis.fetch, urlBase = {}, remotos = {}, log = () => {}, esperaRefrescoMs = ESPERA_REFRESCO_MS, invitaciones = null, clavesDelRepo = ORG.CLAVES_DEL_REPO, urlDeProducto = ORG.urlDeRepo, demo = false, repoDeEjemplo = null, llaves = null, liveModes = PAGE.isLive() }) {
  const dia = () => (hoy ? hoy() : new Date(ahora()).toISOString().slice(0, 10));
  const lector = (nombre) => ORG.loadReader(TREE, nombre, lectores);
  // los umbrales del arnés (los de la imagen): `{ thresholds, motivo }`; sin ellos, Umbrales no edita y lo dice
  const arnes = () => {
    let texto = null;
    try { texto = fs.readFileSync(path.join(TREE, 'scripts', 'nightly', 'dashboard', 'sources.json'), 'utf8'); } catch (e) { return { thresholds: {}, motivo: M('config.sinSources', { codigo: (e && e.code) || 'error' }) }; }
    const d = docDe(texto);
    return d && isObject(d.thresholds) ? { thresholds: d.thresholds, motivo: null } : { thresholds: {}, motivo: M('config.sourcesSinUmbrales') };
  };
  const clones = () => (typeof fuentes.clones === 'function' ? fuentes.clones() : { operaciones: null, perfil: null });
  /** `leer` con la versión del índice cuando `dir` es la carpeta de la copia de operaciones. */
  // el clon (o la carpeta de la copia, o la del sitio demo) con su índice de versiones lee sin git
  const leerDe = (dir, rel) => { const cl = clones(); const o = [cl.operaciones, cl.perfil].find((x) => x && x.dir === dir && x.indice); return leer(dir, rel, o ? o.indice : null); };
  const urlDe = (repo) => (repo === 'perfil' ? cfg.profileRepo : cfg.operationsRepo);
  const remoteDe = (repo) => remotos[repo] || ORG.remoteOf(urlDe(repo));

  // ── la defensa de las escrituras ──
  const escritura = (ctx) => defensaDeEscritura(cfg, ctx);

  // ── la oficina de cada máquina: se decide en el disco del sitio, sin pedido al repo ──
  function contextoDeOficinas() {
    const config = fuentes.config();
    const site = isObject(config) && isObject(config.site) ? config.site : {};
    const personas = typeof fuentes.personas === 'function' ? fuentes.personas() : null;
    return { huellas: typeof fuentes.huellas === 'function' ? fuentes.huellas() : null, reglas: access.crearReglas({ config, modelo: fuentes.modelo(), personas }), conBuzon: isObject(site.mailbox) };
  }
  function vistaDeOficinas() {
    if (!llaves) return null;
    const ctx = contextoDeOficinas();
    llaves.emparejar(ctx);
    const v = llaves.vista(ctx);
    return { pedidos: v.pedidos.map((p) => ({ ...p, huella: displayFingerprint(p.fingerprint) })), maquinas: v.maquinas, conBuzon: ctx.conBuzon, sinDisco: !cfg.dataDir, noGuarda: v.noGuarda, proximaLectura: typeof fuentes.proximaLectura === 'function' ? fuentes.proximaLectura() : null };
  }
  function accionDeOficina(body, por) {
    const { accion, fingerprint, maquina } = body;
    const texto = (v) => (typeof v === 'string' ? v : '');
    if (accion === 'approve') return llaves.aprobar(texto(fingerprint), por, contextoDeOficinas());
    if (accion === 'reject') return llaves.rechazar(texto(fingerprint), por);
    if (accion === 'confirm') return llaves.confirmarHuella(texto(fingerprint), por);
    if (accion === 'disable') return llaves.darDeBaja(texto(maquina), por);
    if (accion === 'reactivate') return llaves.reactivar(texto(maquina), por, contextoDeOficinas().reglas);
    if (accion === 'revoke') return llaves.retirar(texto(maquina), por, contextoDeOficinas().reglas);
    if (accion === 'clear_mark') return llaves.borrarMarca(texto(maquina), por);
    return null;
  }

  // ── la vista de una sección ──
  function contextoPersonas(doc) {
    const pers = typeof fuentes.personas === 'function' ? fuentes.personas() : null;
    return { c: people.contexto({ operations: doc || {}, informados: pers && isObject(pers.informados) ? pers.informados : null }), informados: pers && isObject(pers.informados) ? pers.informados : null, pers };
  }

  function vista(s) {
    const base = { id: s.id, titulo: s.titulo, archivo: s.archivo, repo: s.repo, lector: s.lector, estado: 'cargado', motivo: null, soloLectura: false, borrador: {}, problems: [], avisos: [], texto: null, oid: null };
    const cl = clones();
    let dir = null;
    if (s.repo === 'perfil') {
      // `falta`: lo que hay que poner, dicho corto para la lista de secciones («falta el repo del perfil»)
      if (!cfg.profileRepo || !cl.perfil) return { ...base, estado: 'no_configurado', falta: M('config.elRepoDelPerfil'), motivo: M('config.faltaPerfil', { archivo: s.archivo }) };
      // todavía bajándose (el primer refresco después de arrancar): no es «sin configurar», y se dice
      if (!cl.perfil.dir && cl.perfil.estado === 'pendiente') return { ...base, estado: 'bajando', motivo: cl.perfil.motivo || M('config.perfilBajando') };
      if (!cl.perfil.dir) return { ...base, estado: 'no_configurado', motivo: cl.perfil.motivo || M('config.perfilSinBajar') };
      dir = cl.perfil.dir;
    } else {
      if (!cl.operaciones) return { ...base, estado: 'ilegible', motivo: M('config.opsSinBajar') };
      dir = cl.operaciones.dir;
    }
    base.archivo = archivoDe(s, dir);
    const a = leerDe(dir, base.archivo);
    if (a.estado === 'ilegible') return { ...base, estado: 'ilegible', motivo: M('config.seCorrigeAMano', { motivo: a.motivo }) };
    const doc = a.estado === 'leido' ? docDe(a.texto) : null;
    const v = { ...base, texto: a.texto || null, oid: a.estado === 'leido' ? a.oid : null };

    if (s.id === 'umbrales') {
      const ar = arnes();
      const th = ar.thresholds;
      if (ar.motivo) return { ...v, soloLectura: true, motivo: M('config.sinUmbralesDelArnes', { motivo: ar.motivo }), borrador: doc && isObject(doc.thresholds) ? doc.thresholds : {} };
      if (a.estado === 'nuevo') return { ...v, soloLectura: true, motivo: M('config.sinSourcesDeLaOrg'), borrador: th };
      const marca = leerDe(dir, '.dashboard/applied-config.json');
      const aplicado = marca.estado === 'leido' ? docDe(marca.texto) : null;
      if (marca.estado === 'ilegible' || (marca.estado === 'leido' && !aplicado)) return { ...v, soloLectura: true, motivo: M('config.marcaIlegible'), borrador: doc && isObject(doc.thresholds) ? doc.thresholds : th };
      const r = ORG.thresholdsParse(a.texto, { arnes: { thresholds: th }, tree: TREE });
      const borrador = doc && isObject(doc.thresholds) ? doc.thresholds : th;
      if (!aplicado || !isObject(aplicado.files) || !aplicado.files[s.archivo]) return { ...v, soloLectura: true, motivo: M('config.nocturnoNoLee'), borrador, avisos: r.avisos || [] };
      if (r.soloLectura) return { ...v, soloLectura: true, motivo: r.problems[0].message, borrador };
      return { ...v, borrador, problems: r.problems, avisos: r.avisos || [] };
    }

    if (s.id === 'paridad') {
      if (a.estado === 'nuevo') return { ...v, estado: 'no_configurado', motivo: M('org.paridadSinLista'), vista: ORG.paridadPorProducto({ lista: null }) };
      if (!doc) return { ...v, estado: 'ilegible', motivo: M('config.paridadIlegible') };
      const res = leerDe(dir, `.dashboard/paridad/paridad-${dia()}.json`);
      const leido = res.estado === 'leido' ? docDe(res.texto) : null;
      const vp = ORG.paridadPorProducto({ lista: doc, resultado: leido, hoy: dia(), resultadoIlegible: res.estado === 'ilegible' || (res.estado === 'leido' && !leido) });
      if (vp.estado === 'sin_productos' || vp.estado === 'sin_lista') return { ...v, estado: 'no_configurado', motivo: vp.texto, vista: vp };
      if (!lector('check-product-parity.js')) return { ...v, estado: 'no_reader', motivo: M('org.noLeeDeclaradas'), vista: vp };
      return { ...v, vista: vp, borrador: {} };
    }

    const lec = lector(s.lector);
    // la marca es una parte de site que un lector anterior no conoce: la sección dice qué parte
    if (s.id === 'organizacion' && !(Array.isArray(lec.SITE_KEYS) && lec.SITE_KEYS.includes('brand'))) return { ...base, estado: 'no_reader', motivo: M('config.noLeeMarca') };
    if (!ORG.lectorSabe(lec, s)) return { ...base, estado: 'no_reader', motivo: M('org.noLee', { que: `${s.archivo}${s.claves ? ` → ${(s.rutas && s.rutas.length === 1 ? s.rutas : s.claves).join(', ')}` : ''}` }) };
    if (a.estado === 'nuevo') v.estado = 'nuevo';
    // Personas tiene su propia regla con el archivo roto (abajo): el último bueno 24 horas
    else if (!doc && s.id !== 'personas') return { ...v, estado: 'ilegible', motivo: M('org.noEsObjeto', { archivo: s.archivo }) };
    const parsed = a.estado === 'leido' ? lec.parse(a.texto) : { ok: true, problems: [] };
    v.problems = (parsed.problems || []).filter((p) => !s.claves || s.claves.some((k) => p.path === k || String(p.path).startsWith(`${k}.`)));
    // lo que el lector da aparte sin anular el archivo (un modelo mal escrito) se ve en su sección
    if (s.claves) v.problems.push(...ORG.problemasDeSeccion(s, parsed, null, null));
    v.borrador = s.claves === null ? clone(doc || { version: 1 }) : Object.fromEntries(s.claves.filter((k) => doc && doc[k] !== undefined).map((k) => [k, clone(doc[k])]));
    if (s.id === 'modos' && (!liveModes || v.estado === 'nuevo')) { v.soloLectura = true; v.motivo = M(liveModes ? 'config.modosSinRepos' : 'config.modosApagados'); }
    if (s.id === 'sitio') v.campos = { url: Array.isArray(lec.SITE_KEYS) && lec.SITE_KEYS.includes('url') };
    // la marca es una parte de site que un lector anterior no conoce: la sección dice «todavía no sabe leer»
    if (s.id === 'organizacion' && !(Array.isArray(lec.SITE_KEYS) && lec.SITE_KEYS.includes('brand'))) return { ...base, estado: 'no_reader', motivo: M('config.noLeeMarca') };
    if (s.id === 'modelos') { const hoy = ORG.modelosDeHoy(TREE); v.extras = { hoy, motivoHoy: hoy ? null : ORG.motivoDeHoy(TREE), revisores: revisoresDelArbol(cl.perfil && cl.perfil.dir), porPaquete: revisoresPorPaquete(cl.perfil && cl.perfil.dir) }; const eq = ORG.equivalenciasDe(TREE); v.extras.equivalencias = eq.equivalencias; v.extras.motivoEquivalencias = eq.motivo; v.extras.proveedores = ORG.proveedoresDe(TREE); }
    // lo guardado con nombres de Claude se carga en niveles; el original también, así abrir no es un cambio y
    // el próximo «Proponer» de la sección lo escribe con niveles
    if (s.id === 'modelos' && v.borrador.models !== undefined) v.borrador.models = ORG.modelosEnNiveles(v.borrador.models, lec);
    // un trabajo declarado por encima del tope se marca al cargar (y «revisar» no lo deja proponer); los repos
    // sin pipeline dicen qué pasa, con la misma respuesta que da el lector al merge
    if (s.id === 'modelos' && doc) v.problems.push(...ORG.problemasDelTope(s, lec, doc));
    if (s.id === 'suites') v.extras = { sinPipeline: ORG.sinPipelinePorRegla(lec), queHace: ORG.queHacePorRegla(lec) };
    if (s.id === 'estimaciones') { const e = ORG.estimacionesDeHoy(TREE); v.extras = { hoy: e.hoy, motivoHoy: e.motivo }; }
    if (s.id === 'integraciones') { const h = herramientasDeHoras(); v.extras = { horas: h.horas, horasProblemas: h.problemas, plataformas: conectoresDePlataforma() }; }
    // las herramientas de prueba de fábrica de esta versión, para que «Cambiar» arranque desde ellas; las que la puerta
    // corre por dentro se listan sin poder cambiarse
    if (s.id === 'tecnologia') { const rs = reposDeLaOrganizacion(cl.operaciones && cl.operaciones.dir, doc); const tr = terminacionesQueReconoce(); v.extras = { ...tecnologiaDeFabrica(), reconocidas: tr.lista, reconocidasMotivo: tr.motivo, repos: rs.lista, reposMotivo: rs.motivo }; }
    // la lista de fichas es la de este sitio; un lector que no conoce la clave deja la sección en «no sabe leer»
    if (s.id === 'fichas') {
      if (!(Array.isArray(lec.SITE_KEYS) && lec.SITE_KEYS.includes('hidden_cards'))) return { ...base, estado: 'no_reader', motivo: 'esta versión del arnés todavía no sabe leer las fichas que muestra el sitio (site.hidden_cards)' };
      v.extras = { fichas: FICHAS_DEL_SITIO.map((f) => ({ id: f.id, titulo: f.titulo, paraQue: f.paraQue, pestana: f.pestana })) };
    }
    if (s.id === 'sitio') {
      // la lista de quién entra (si el lector la conoce) y con qué se entra, de sólo lectura
      const conAcceso = Array.isArray(lec.SITE_KEYS) && lec.SITE_KEYS.includes('access');
      // de cada servicio del buzón, sus campos y su nombre (los de un conector salen de su manifiesto); un lector que no
      // los sabe da sólo la lista, y la pantalla pide los campos de siempre (cuenta y contenedor)
      const servicios = Array.isArray(lec.MAILBOX_PROVIDERS) ? lec.MAILBOX_PROVIDERS : null;
      const campos = servicios && typeof lec.mailboxFields === 'function' ? Object.fromEntries(servicios.map((x) => [x, lec.mailboxFields(x)]).filter(([, c]) => Array.isArray(c))) : null;
      const nombres = servicios && typeof lec.mailboxLabels === 'function' ? lec.mailboxLabels() : null;
      v.extras = { servicios, campos, nombres, conAcceso, inicioDeSesion: cfg.inicioDeSesion || null };
      // sin la lista, la sección arranca con la armada con lo de hoy y la propone en lugar de site.maintainers
      const lista = conAcceso && doc && !(isObject(doc.site) && Array.isArray(doc.site.access)) ? people.listaDeAcceso(doc) : null;
      // lo que no se pudo leer queda afuera de la lista: se dice, para que nadie quede sin entrar sin saberlo (también si
      // no quedó nadie y no hay lista para proponer)
      const ojo = lista && lista.descartados ? M(lista.descartados === 1 ? 'config.ojoCorreos1' : 'config.ojoCorreos', { n: lista.descartados }) : '';
      if (lista && lista.entradas.length) {
        const site = clone(isObject(doc.site) ? doc.site : {});
        delete site.maintainers;
        site.access = lista.entradas;
        v.borrador = { site };
        v.extras.migracion = ojo ? M('config.migracionYOjo', { ojo }) : M('config.migracion');
      } else if (ojo) v.extras.migracion = ojo;
    }
    // la plataforma, la organización y el proyecto del repo de operaciones: ahí se elige por nombre el pipeline de un despliegue
    if (s.id === 'despliegues') { const r = remoteDe('operaciones') || {}; v.extras = { plataforma: r.platform || null, org: r.org || null, proyecto: r.project || null }; }
    if (s.id === 'paquetes') v.extras = paquetesDe(doc && isObject(doc.packs) ? doc.packs.default : undefined, cl.perfil && cl.perfil.dir);
    // las secciones del perfil que cambian la experiencia de cada dev
    if (s.id === 'respuesta') {
      v.extras = respuestaVigente(lec, doc);
      // con una capa que pide una versión que no lee `response`, se muestra y no se propone
      const capa = leerDe(dir, 'team-layer.json');
      const gate = ORG.teamProfileGateProblem({ layerText: capa.estado === 'leido' ? capa.texto : '', versionImagen, doc: { response: {} } });
      if (gate) { v.soloLectura = true; v.motivo = gate; }
    }
    // con una capa que pide una versión que no lee `approvals`, se muestra y no se propone (como `response`)
    if (s.id === 'aprobaciones') {
      // el catálogo de firmas y las huellas que vio el buzón: la pantalla arma una fila por firma y la lista de máquinas
      // y, con el lector de la sección, qué valor guardado rechaza en cada lista de firmas
      v.extras = ORG.extrasDeAprobaciones(contextoPersonas(doc).informados, { lector: lec, approvals: doc && doc.approvals });
      const capa = leerDe(dir, 'team-layer.json');
      const gate = ORG.teamProfileGateProblem({ layerText: capa.estado === 'leido' ? capa.texto : '', versionImagen, doc: { approvals: {} } });
      if (gate) { v.soloLectura = true; v.motivo = gate; }
    }
    if (s.id === 'ado') {
      v.extras = {
        proyecto: M('config.adoProyecto'),
        pedidos: M('config.adoPedidos'),
      };
      if (remoteDe('perfil').platform === 'github') { v.soloLectura = true; v.motivo = M('config.noAplicaGithub'); }
    }
    if (s.id === 'instalacion') v.extras = { perfiles: perfilesDeInstalacion() };
    if (s.id === 'hilos' && !(doc && isObject(doc.site) && isObject(doc.site.mailbox))) {
      v.soloLectura = true; v.motivo = M('config.hilosSinBuzon');
    }
    if (s.id === 'personas') {
      // operations.json que no valida: el último bueno (24 h, la regla de people.js); el sitio frenado ya contesta 503
      let base2 = parsed.ok ? doc : null;
      const est = fuentes.estado();
      const extras = {};
      if (!base2) {
        base2 = fuentes.config();
        if (est.bandaConfig) {
          extras.ultimoBueno = M('config.ultimoBueno', { desde: views.hora(est.bandaConfig.desde), motivo: est.bandaConfig.motivo });
          // el instante aparte, con el pedazo en UTC que lo dice: la pantalla lo cambia por la hora de quien mira
          const desde = new Date(est.bandaConfig.desde);
          if (Number.isFinite(desde.getTime())) { extras.ultimoBuenoDesde = desde.toISOString(); extras.ultimoBuenoHoraUtc = views.hora(est.bandaConfig.desde); }
        }
        else { extras.vencido = M('config.peopleVencio'); v.soloLectura = true; v.motivo = extras.vencido; }
        v.borrador = { people: clone((base2 && base2.people) || {}) };
      }
      const { c, informados, pers } = contextoPersonas(base2);
      extras.porConfirmar = informados ? people.maquinasPorConfirmar(c) : [];
      extras.sinActividad = informados ? people.maquinasSinActividad(c) : [];
      // las ocultas salen de la configuración: se listan aunque no se haya leído lo informado
      extras.ocultas = people.maquinasOcultas(c);
      const reglas = access.crearReglas({ config: base2, modelo: fuentes.modelo(), personas: pers });
      // Las personas salen de «Quién entra al sitio» (por su primer correo), más quien ya tenga algo declarado: con las
      // máquinas confirmadas, quien todavía no tiene máquina no aparecía. Sin lista de acceso, las de las máquinas.
      const lista = people.listaDeAcceso(base2);
      const deLaLista = lista.origen === 'lista' ? lista.entradas.filter((e) => e.role === 'dev').map((e) => e.emails[0]) : null;
      const candidatos = [...(deLaLista || Object.values(c.machines).filter(isObject).map((e) => norm(e.person))),
        ...Object.keys((base2 && isObject(base2.people) && isObject(base2.people.projects) ? base2.people.projects : {})).filter((k) => !k.startsWith('_')).map(norm)].filter(Boolean);
      const vistos = new Set();
      const correos = [];
      for (const correo of candidatos) {
        const suyos = people.correosDe(correo, c);
        if (suyos.some((x) => vistos.has(x)) || vistos.has(correo)) continue;
        [correo, ...suyos].forEach((x) => vistos.add(x));
        correos.push(correo);
      }
      correos.sort();
      const declarados = (base2 && isObject(base2.people) && isObject(base2.people.projects)) ? base2.people.projects : {};
      // una máquina confirmada a un correo que informa otro: las dos filas pueden ser la misma persona
      const comparten = new Map();
      const juntar = (a, b) => { if (!comparten.has(a)) comparten.set(a, new Set()); comparten.get(a).add(b); };
      for (const [m, e] of Object.entries(c.machines)) {
        const inf = c.informados.maquinas[m];
        if (!isObject(e) || !isObject(inf) || inf.estado !== 'informa' || typeof inf.correo !== 'string') continue;
        const a = norm(e.person); const b = norm(inf.correo);
        if (!a || !b || a === b || people.correosDe(a, c).includes(b)) continue;
        juntar(a, b); juntar(b, a);
      }
      extras.personas = correos.map((correo) => {
        // todos sus correos: sus máquinas y lo declarado pueden estar a nombre de cualquiera de ellos
        const suyos = new Set([correo, ...people.correosDe(correo, c)]);
        // una oculta no cuenta: esconder la máquina de laboratorio de alguien no lo vuelve «caído»
        const suyas = Object.entries(c.machines).filter(([m, e]) => isObject(e) && suyos.has(norm(e.person)) && people.estadoDeMaquina(m, c).estado !== 'oculta').map(([m]) => m);
        // la pantalla edita la clave que ya existe (con su grafía), así no crea una segunda para la misma persona
        const clave = Object.keys(declarados).find((k) => !k.startsWith('_') && suyos.has(norm(k))) || correo;
        const comparteCon = [...new Set([...suyos].flatMap((x) => [...(comparten.get(x) || [])]))].filter((x) => !suyos.has(x)).sort();
        return { correo, clave, sugeridos: reglas.sugeridosDe(correo), caida: suyas.length > 0 && suyas.every((m) => people.estadoDeMaquina(m, c).estado !== 'confirmada'), comparteCon };
      });
      v.extras = extras;
    }
    return v;
  }

  // la opción de la organización «los cambios de un mantenedor se aplican solos»: la de main, la que el sitio ya leyó,
  // nunca la del cambio que se propone (así prenderla nunca se aplica sola)
  const aplicarSolo = () => { const c = fuentes.config(); return Boolean(c && isObject(c.site) && c.site.auto_apply === true); };

  // una sección que nunca se aplica sola (`noSeAplicaSola` en la lista de secciones de este servidor, nunca lo que manda
  // el navegador): se propone como si la organización no tuviera la opción, así la política de main exige un revisor que
  // no sea quien propone
  const aplicaSoloLaSeccion = (s) => !(s && s.noSeAplicaSola) && aplicarSolo();

  async function estadoProponer(repo) {
    const cred = cfg.escritura && cfg.escritura[repo];
    if (!cred) return { habilitado: false, motivo: M('config.sinIdentidad') };
    const remote = remoteDe(repo);
    if (!remote.platform) return { habilitado: false, motivo: M('config.sinPlataforma') };
    const una = async (archivo, conLaOpcion = true) => {
      try {
        const solo = conLaOpcion && aplicarSolo();
        const p = await RP.politicaDeRevision({ remote, credencial: cred, urlBase, fetch, archivo, aplicarSolo: solo });
        // el código viaja: un repo sin política que pida revisión es un aviso de seguridad, no una frase al costado
        if (!p.ok) return { habilitado: false, motivo: p.message, codigo: p.codigo || null };
        return solo ? { habilitado: true, motivo: null, aplicaSolo: p.aplicaSolo === true, motivoAplicar: p.motivoAplicar || null } : { habilitado: true, motivo: null };
      } catch (e) { return { habilitado: false, motivo: M('config.sinPolitica', { codigo: (e && e.name) || 'error' }) }; }
    };
    // con una política con filtro de ruta, «Proponer» va archivo por archivo (`porArchivo`, que la
    // pantalla prefiere al estado del repo)
    // también el nombre de antes (`archivoViejo`): un repo que todavía lo usa lee y propone sobre ése, y la pantalla busca el
    // estado con el archivo que resolvió la sección
    const archivos = [...new Set(ORG.SECCIONES.filter((s) => s.repo === repo).flatMap((s) => [s.archivo, s.archivoViejo].filter(Boolean)))];
    const porArchivo = {};
    for (const a of archivos) porArchivo[a] = await una(a);
    const todos = Object.values(porArchivo);
    // con la opción de aplicar solo, el repo entero «se aplica solo» sólo si cada archivo se aplica solo
    const r = todos.length && todos.every((x) => x.habilitado) ? (todos.find((x) => x.aplicaSolo === false) || todos[0]) : (todos.find((x) => !x.habilitado) || await una(null));
    // cada sección que nunca se aplica sola, con su propio estado: sin la opción, y diciéndolo si la organización la tiene
    const porSeccion = {};
    for (const s of ORG.SECCIONES.filter((x) => x.repo === repo && x.noSeAplicaSola)) {
      // con el archivo que resuelve la sección (un repo del perfil puede usar todavía el nombre de antes), el mismo contra
      // el que después se propone
      let archivo = s.archivo;
      try {
        const cl = clones();
        const dir = repo === 'perfil' ? cl.perfil && cl.perfil.dir : cl.operaciones && cl.operaciones.dir;
        if (dir) archivo = archivoDe(s, dir);
      } catch (_) { /* sin el clon, el nombre de hoy: es el que se propone en un repo nuevo */ }
      const e = await una(archivo, false);
      porSeccion[s.id] = e.habilitado && aplicarSolo() ? { ...e, aplicaSolo: false, motivoAplicar: M('config.noSeAplicaSola') } : e;
    }
    return { ...r, porArchivo, ...(Object.keys(porSeccion).length ? { porSeccion } : {}) };
  }

  // un nombre con un «%» que no es de URL se muestra tal cual y queda anotado (una vez por nombre)
  const malCodificados = new Set();
  const anotarMalCodificado = (s) => { if (!malCodificados.has(s)) { malCodificados.add(s); log(`configuración: «${limpiarLinea(String(s).slice(0, 80))}» trae un «%» que no se pudo leer como espacio: se muestra tal cual`); } };

  /** Los productos: `{ lista, motivo }` — una lista que no se pudo leer lo dice; no es «ningún producto». */
  function productos(dirOps, opsDoc) {
    const out = [];
    const r = dirOps ? leerDe(dirOps, 'scripts/nightly/dependencies/repos.json') : { estado: 'nuevo' };
    const d = r.estado === 'leido' ? docDe(r.texto) : null;
    let motivo = null;
    if (r.estado === 'ilegible' || (r.estado === 'leido' && (!d || !Array.isArray(d.repos)))) motivo = M('config.reposIlegible');
    // una entrada repetida repite ruta, carpeta y tipo de otra: otro tipo u otra carpeta del mismo repo es otra revisión
    const vistas = new Set();
    for (const x of (d && Array.isArray(d.repos) ? d.repos : [])) {
      if (!isObject(x) || typeof x.producto !== 'string') continue;
      const ruta = typeof x.ruta === 'string' ? x.ruta : null;
      const repo = x.ado || x.github || ruta;
      const clave = [decodificar(ruta || repo || '').toLowerCase(), x.subruta || '', x.tipo || ''].join('\0');
      const repetida = vistas.has(clave);
      vistas.add(clave);
      out.push({ producto: x.producto, origen: 'dependencias', ruta, repo: typeof repo === 'string' ? decodificar(repo, anotarMalCodificado) : null, activo: x.activo !== false, motivo: typeof x.motivo === 'string' ? x.motivo : null, repetida });
    }
    // la forma de `deployments` es la del lector de despliegues: { provider, products: { "<producto>": { staging, production } } }
    const dep = opsDoc && isObject(opsDoc.deployments) && isObject(opsDoc.deployments.products) ? opsDoc.deployments.products : {};
    for (const k of Object.keys(dep)) if (!k.startsWith('__')) out.push({ producto: k, origen: 'deployments', repo: null, activo: true, motivo: null });
    return { lista: out, motivo };
  }
  /**
   * Los repos de la organización para elegir en «El filtro de cada repo»: los que mira la revisión de dependencias
   * (`ado: "<proyecto>/<repo>"` con la organización del repo de operaciones, o `github: "<org>/<repo>"`) y los que ya
   * nombra team-repos.json, sin repetir. `{ lista, motivo }`: una lista que no se pudo leer lo dice.
   */
  function reposDeLaOrganizacion(dirOps, doc) {
    const out = new Map();
    const sumar = (x) => {
      if (!isObject(x) || typeof x.platform !== 'string' || typeof x.org !== 'string' || typeof x.repo !== 'string' || !x.org || !x.repo) return false;
      // la forma de cada plataforma (con proyecto o sin él) la juzga el lector al revisar; acá sólo se arma la identidad
      // «Dar%20Prest» y «Dar Prest» son el mismo proyecto: se guarda decodificado, así no aparece dos veces
      const e = typeof x.project === 'string' && x.project ? { platform: x.platform, org: x.org, project: decodificar(x.project, anotarMalCodificado), repo: decodificar(x.repo, anotarMalCodificado) } : { platform: x.platform, org: x.org, repo: decodificar(x.repo, anotarMalCodificado) };
      out.set([e.platform, e.org, e.project || '', e.repo].join('\0').toLowerCase(), e);
      return true;
    };
    const motivos = [];
    const r = dirOps ? leerDe(dirOps, 'scripts/nightly/dependencies/repos.json') : { estado: 'sin_copia' };
    const d = r.estado === 'leido' ? docDe(r.texto) : null;
    if (r.estado === 'sin_copia') motivos.push(M('config.reposSinOperaciones'));
    else if (r.estado === 'ilegible' || (r.estado === 'leido' && (!d || !Array.isArray(d.repos)))) motivos.push(M('config.reposListaIlegible'));
    const ops = remoteDe('operaciones') || {};
    let ignoradas = 0;
    for (const x of (d && Array.isArray(d.repos) ? d.repos : [])) {
      // una entrada es un repo si su «ado» («<proyecto>/<repo>», en la plataforma y la organización del repo de
      // operaciones, que tiene proyectos) o su «github» lo nombran
      const ado = isObject(x) && typeof x.ado === 'string' ? x.ado.split('/') : [];
      const gh = isObject(x) && typeof x.github === 'string' ? x.github.split('/') : [];
      const okAdo = ado.length === 2 && Boolean(ops.project) && sumar({ platform: ops.platform, org: ops.org, project: ado[0], repo: ado[1] });
      const okGh = gh.length === 2 && sumar({ platform: 'github', org: gh[0], repo: gh[1] });
      if (!okAdo && !okGh) ignoradas++;
    }
    if (ignoradas) motivos.push(M(ignoradas === 1 ? 'config.reposIgnorados1' : 'config.reposIgnorados', { n: ignoradas }));
    if (isObject(doc)) {
      for (const k of ['public', 'profile', 'operations']) sumar(doc[k]);
      if (isObject(doc.merge_suites) && Array.isArray(doc.merge_suites.repos)) for (const e of doc.merge_suites.repos) sumar(isObject(e) ? e.repo : null);
    }
    const lista = [...out.values()].sort((a, b) => [a.platform, a.org, a.project || '', a.repo].join('/').localeCompare([b.platform, b.org, b.project || '', b.repo].join('/')));
    return { lista, motivo: motivos.length ? motivos.join('; ') : null };
  }
  const enlaceArchivo = (rel) => RP.enlaceArchivo(remoteDe('operaciones'), rel);

  // ── la sección por repo: el advisors.yaml de main de cada repo de producto ──
  // Los repos son los de «El filtro de cada repo» sin el público, el perfil ni operaciones. Cada uno se lee a pedido, en su
  // clon de escritura (`fuentes.clonDeProducto`), con SITE_PRODUCTS_WRITE_TOKEN o, sin ella, con la credencial de
  // lectura de operaciones; proponer pide SITE_PRODUCTS_WRITE_TOKEN y nunca completa el pedido (ni con `site.auto_apply`).
  const { ARCHIVO: ARCHIVO_DEL_REPO, ARCHIVOS: ARCHIVOS_DEL_REPO } = require('../../lib/repo-config-readers.js');
  const lecturasDeRepo = new Map();
  const identidad = (e) => [e.platform, e.org, e.project || '', e.repo].join('\0').toLowerCase();
  function reposDeProducto() {
    const cl = clones();
    const tr = cl.perfil && cl.perfil.dir ? docDe(leerDe(cl.perfil.dir, 'team-repos.json').texto || '') : null;
    const r = reposDeLaOrganizacion(cl.operaciones && cl.operaciones.dir, tr);
    const fuera = new Set();
    for (const k of ['public', 'profile', 'operations']) if (tr && isObject(tr[k])) fuera.add(identidad(tr[k]));
    for (const repo of ['operaciones', 'perfil']) { const x = remoteDe(repo); if (x && x.platform) fuera.add(identidad(x)); }
    const lista = r.lista.filter((e) => !fuera.has(identidad(e))).map((e) => ({ ...e, id: ORG.idDeRepo(e), nombre: [e.org, e.project, e.repo].filter(Boolean).join('/') }));
    return { lista, motivo: r.motivo };
  }
  const repoPorId = (id) => (typeof id === 'string' ? reposDeProducto().lista.find((e) => e.id === id) || null : null);
  const remoteDeProducto = (e) => ORG.remoteOf(ORG.urlDeRepo(e));
  const credencialDeLectura = () => (cfg.escritura && cfg.escritura.productos) || (cfg.operationsCredencial && cfg.operationsCredencial.token) || null;

  /** El clon de escritura de un repo de producto: `{ dir }` o `{ motivo }`. */
  async function clonDelRepo(e) {
    const url = urlDeProducto(e);
    if (!url) return { motivo: M('config.repoSinDireccion') };
    if (typeof fuentes.clonDeProducto !== 'function') return { motivo: M('config.repoSinClon') };
    const c = await fuentes.clonDeProducto({ id: e.id, url });
    return c && c.dir ? c : { motivo: M('config.clonFallo', { motivo: (c && c.motivo) || M('config.noSeArmoClon') }) };
  }

  /** ¿Se puede proponer a este repo? Sin el secreto, a mano; con él, la política de revisión de su main. */
  async function estadoProponerRepo(e, archivo = ARCHIVO_DEL_REPO) {
    const cred = cfg.escritura && cfg.escritura.productos;
    if (!cred) return { habilitado: false, motivo: M('config.repoSinSecreto') };
    const remote = remoteDeProducto(e);
    if (!remote.platform) return { habilitado: false, motivo: M('config.sinPlataforma') };
    try {
      const p = await RP.politicaDeRevision({ remote, credencial: cred, urlBase, fetch, archivo, aplicarSolo: false });
      return p.ok ? { habilitado: true, motivo: null } : { habilitado: false, motivo: p.message };
    } catch (err) {
      log(`configuración: la política de revisión de ${e.nombre} no se pudo leer (${(err && err.message) || err})`);
      return { habilitado: false, motivo: M('config.sinPolitica', { codigo: (err && err.name) || 'error' }) };
    }
  }

  /** Lo que dice el archivo de main de un repo, clave por clave, con su lector. Guarda la lectura para revisar. */
  async function leerRepo(e) {
    const base = { ok: true, id: e.id, nombre: e.nombre, enlace: RP.enlaceArchivo(remoteDeProducto(e), ARCHIVO_DEL_REPO), claves: [] };
    let leer;
    // el sitio demo lee el archivo de ejemplo de cada repo (demo/data.js): sin credencial, sin clon y sin git
    if (demo && typeof repoDeEjemplo === 'function') leer = async (archivo) => repoDeEjemplo(e, archivo);
    else {
      const cred = credencialDeLectura();
      if (!cred) return { ...base, estado: 'no_se_pudo', motivo: M('config.repoSinCredencial'), proponer: { habilitado: false, motivo: M('config.repoSinSecreto') } };
      const c = await clonDelRepo(e);
      if (!c.dir) return { ...base, estado: 'no_se_pudo', motivo: c.motivo, proponer: { habilitado: false, motivo: c.motivo } };
      leer = (archivo) => RP.leerDeMain({ clon: c.dir, archivo, credencial: cred, exclusivo: fuentes.exclusivo || ((fn) => fn()), log });
    }
    let archivo = ARCHIVOS_DEL_REPO[0];
    let r = await leer(archivo);
    if (!r.ok) return { ...base, estado: 'no_se_pudo', motivo: r.message, proponer: { habilitado: false, motivo: r.message } };
    // sin `.yaml`, el arnés lee `.yml`: el sitio también, y propone sobre ése
    const otro = ARCHIVOS_DEL_REPO.slice(1).find((a) => !r.oid && r.archivos.includes(a));
    if (otro) {
      archivo = otro;
      r = await leer(archivo);
      if (!r.ok) return { ...base, estado: 'no_se_pudo', motivo: r.message, proponer: { habilitado: false, motivo: r.message } };
    }
    base.archivo = archivo;
    base.enlace = RP.enlaceArchivo(remoteDeProducto(e), archivo);
    lecturasDeRepo.set(e.id, { texto: r.texto, oid: r.oid, archivo });
    const claves = clavesDelRepo.map((d) => {
      const vistaClave = { clave: d.clave, titulo: d.titulo, forma: d.forma };
      const lector = ORG.lectorDeClave(TREE, d, lectores);
      if (!lector) return { ...vistaClave, estado: 'no_reader', motivo: M('config.repoClaveSinLector', { clave: d.clave }) };
      const forma = ORG.reemplazarBloque(r.texto, d.clave, '');
      if (forma.ilegible) return { ...vistaClave, estado: 'ilegible', motivo: forma.ilegible };
      const l = lector.leerClave(r.texto);
      if (l.ilegible) return { ...vistaClave, estado: 'ilegible', motivo: l.ilegible };
      // un lector que no sabe marcar lo podrido no dice «nada podrido»: null es «no se miró»
      const podridas = typeof lector.podridasDelValor === 'function' ? lector.podridasDelValor(l.valor, r.archivos, dia()) : null;
      return { ...vistaClave, estado: 'ok', presente: l.presente, valor: l.valor, problemas: l.problemas, podridas };
    });
    // en el demo «Proponer» muestra lo que pasaría: no hay credencial ni política que mirar
    const proponer = demo ? { habilitado: true, motivo: null } : await estadoProponerRepo(e, archivo);
    return { ...base, estado: r.oid ? 'leido' : 'nuevo', motivo: null, oid: r.oid, texto: r.texto, claves, proponer };
  }

  /** Revisa lo que se propondría de una clave sobre la versión que abrió la página. */
  function revisarRepo(e, body) {
    const d = clavesDelRepo.find((x) => x.clave === body.clave);
    if (!d) return { ok: false, problemas: [M('config.repoClaveDesconocida')], filas: [] };
    const lector = ORG.lectorDeClave(TREE, d, lectores);
    if (!lector) return { ok: false, problemas: [M('config.repoClaveSinLector', { clave: d.clave })], filas: [] };
    const leida = lecturasDeRepo.get(e.id);
    if (!leida || (body.oid || null) !== (leida.oid || null)) return { ok: false, codigo: 'cambio', problemas: [M('rp.cambio')], filas: [] };
    const r = ORG.revisarClaveDelRepo({ descriptor: d, lector, texto: leida.texto, valor: body.valor });
    return { ok: r.ok, problemas: r.generales, filas: r.filas, texto: r.texto, diferencia: r.ok ? ORG.diferencia(leida.texto || '', r.texto) : [] };
  }

  /** Propone el cambio como un pedido al repo del producto: rama y pedido, nunca main ni completar el pedido. */
  async function proponerRepo(e, body, ctx) {
    const rechazoDeRevision = (rev) => ({ ok: false, codigo: rev.codigo, message: rev.problemas.concat(rev.filas.flat()).join(' · ') || M('config.repoNoValida'), filas: rev.filas });
    // el sitio demo revisa como siempre y muestra lo que pasaría: ni credencial, ni clon, ni pedido
    if (demo) {
      const rev = revisarRepo(e, body);
      if (!rev.ok) return rechazoDeRevision(rev);
      const d = clavesDelRepo.find((x) => x.clave === body.clave);
      const archivo = lecturasDeRepo.get(e.id).archivo;
      return { ok: true, codigo: 'demo', demo: true, message: M('config.demoPropuesta', { seccion: d.titulo, archivo, repo: e.nombre }),
        loQuePasaria: { repo: e.nombre, archivo, diferencia: rev.diferencia } };
    }
    const cred = cfg.escritura && cfg.escritura.productos;
    if (!cred) return { ok: false, message: M('config.repoSinSecreto') };
    const rev = revisarRepo(e, body);
    if (!rev.ok) return rechazoDeRevision(rev);
    const remote = remoteDeProducto(e);
    if (!remote.platform) return { ok: false, message: M('config.sinPlataforma') };
    const c = await clonDelRepo(e);
    if (!c.dir) return { ok: false, message: c.motivo };
    const d = clavesDelRepo.find((x) => x.clave === body.clave);
    const archivo = lecturasDeRepo.get(e.id).archivo;
    // sobre un `.yml`: si mientras tanto apareció un `.yaml` en main, el arnés leería ése y el pedido no tendría efecto
    if (archivo !== ARCHIVO_DEL_REPO) {
      const ahoraYaml = await RP.leerDeMain({ clon: c.dir, archivo: ARCHIVO_DEL_REPO, credencial: cred, exclusivo: fuentes.exclusivo || ((fn) => fn()), log });
      if (!ahoraYaml.ok) return { ok: false, message: ahoraYaml.message };
      if (ahoraYaml.oid) { lecturasDeRepo.delete(e.id); return { ok: false, codigo: 'cambio', message: M('rp.cambio') }; }
    }
    const r = await RP.proponer({
      clon: c.dir, archivo, contenido: rev.texto, oidEsperado: body.oid || null,
      idCorto: `advisors-${String(e.repo).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'repo'}`,
      secciones: [`${d.titulo} (${e.nombre})`], quien: norm(ctx.sesion.email), credencial: cred, remote, urlBase,
      exclusivo: fuentes.exclusivo || ((fn) => fn()), now: new Date(ahora()), fetch, log, aplicarSolo: false, marca: body.marca || null,
      // un repo de producto no se aplica solo, y su sección lo lee de main cada vez que se abre: no hay nada que mostrar antes
      alEntrar: null,
    });
    if (r && r.ok) lecturasDeRepo.delete(e.id);
    if (r && r.codigo === 'cambio') { const { textoActual: _t, oidActual: _o, ...cambio } = r; return cambio; }
    return r;
  }

  // ── el buzón de las máquinas: la llave de SUBIDA, la única llave que el sitio pide ──
  // La llave vive en el perfil del equipo (scripts/metrics/corridas-buzon.json). El sitio la recibe del formulario, la
  // prueba contra la nube con la misma prueba de sólo-crear que la subida (mailbox-key-check.js) y, sólo si pasa, la
  // propone al perfil con la fecha del cambio. El secreto va en el archivo del pedido, como siempre; en todo lo demás
  // (respuestas, vista previa, cuerpo del pedido, registros) sale tapado.
  const llaveActual = () => {
    const p = clones().perfil;
    if (!p || !p.dir) return { estado: 'sin_perfil' };
    const l = leerDe(p.dir, ARCHIVO_DEL_BUZON);
    if (l.estado !== 'leido') return { estado: l.estado, motivo: l.motivo, dir: p.dir };
    return { estado: 'leido', dir: p.dir, oid: l.oid, doc: docDe(l.texto) };
  };
  /** Lo que se puede mostrar de la llave de hoy: nunca el secreto ni el id de la clave. */
  function vistaDelBuzon() {
    const a = llaveActual();
    if (a.estado === 'sin_perfil') return { ok: false, message: M('config.buzonSinPerfil') };
    if (a.estado === 'ilegible') return { ok: false, message: a.motivo };
    return { ok: true, archivo: ARCHIVO_DEL_BUZON, oid: a.oid || null, hayLlave: a.estado === 'leido', ...MKC.vistaDeLlave(a.estado === 'leido' ? a.doc : null) };
  }
  // la llave del formulario sobre la de hoy (lo que el formulario no trae, queda), con la fecha del cambio
  const llaveDelFormulario = (body, actual) => MKC.formarLlave(body, actual, dia());
  /** El texto del archivo con el secreto tapado: lo que ve la persona antes de proponer. */
  const vistaPrevia = (llave) => ORG.formatJson(MKC.llaveTapada(llave));
  // valor por valor (no sobre el JSON entero: un secreto que coincidiera con un trozo del JSON lo rompería)
  const sinSecretos = (v, secretos) => {
    if (typeof v === 'string') return MKC.tapar(v, secretos);
    if (Array.isArray(v)) return v.map((x) => sinSecretos(x, secretos));
    if (isObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sinSecretos(x, secretos)]));
    return v;
  };
  /** La carpeta de una máquina que ya subió (del espejo del depósito), para probar la lectura por prefijo, o null. */
  const unaMaquinaDelDeposito = () => {
    try { return fs.readdirSync(fuentes.dirBuzon, { withFileTypes: true }).filter((e) => e.isDirectory() && /^[A-Za-z0-9._-]+$/.test(e.name) && !e.name.startsWith('.')).map((e) => e.name).sort()[0] || null; } catch { return null; }
  };
  /** Revisar: la forma de la llave, sin salir a la red, y la vista previa tapada. */
  function revisarBuzon(bodyIn) {
    const body = isObject(bodyIn) ? bodyIn : {};
    const a = llaveActual();
    if (a.estado === 'sin_perfil') return { ok: false, message: M('config.buzonSinPerfil') };
    const llave = llaveDelFormulario(body, a.doc);
    const secretos = MKC.secretosDe(llave);
    const v = MKC.validarForma(llave);
    if (!v.ok) return sinSecretos({ ok: false, message: v.motivo }, secretos);
    return { ok: true, archivo: ARCHIVO_DEL_BUZON, vistaPrevia: vistaPrevia(llave) };
  }
  /** Proponer: prueba la llave contra la nube y, sólo si sólo crea, abre el pedido al perfil. Nunca propone sin probar. */
  async function proponerBuzon(bodyIn, ctx) {
    const body = isObject(bodyIn) ? bodyIn : {};
    const a = llaveActual();
    if (a.estado === 'sin_perfil') return { ok: false, message: M('config.buzonSinPerfil') };
    if (a.estado === 'ilegible') return { ok: false, message: a.motivo };
    if (body.oid === undefined) return { ok: false, message: M('config.faltaOid') };
    if ((body.oid || null) !== (a.oid || null)) return { ok: false, codigo: 'cambio', message: M('rp.cambio') };
    const llave = llaveDelFormulario(body, a.doc);
    const secretos = MKC.secretosDe(llave);
    const registrar = (l) => log(MKC.tapar(l, secretos));
    const v = MKC.validarForma(llave);
    if (!v.ok) return sinSecretos({ ok: false, message: v.motivo }, secretos);
    if (demo) return { ok: true, codigo: 'demo', demo: true, message: M('config.demoPropuesta', { seccion: M('config.buzonTitulo'), archivo: ARCHIVO_DEL_BUZON, repo: 'perfil' }), loQuePasaria: { repo: 'perfil', archivo: ARCHIVO_DEL_BUZON, vistaPrevia: vistaPrevia(llave) } };
    const cred = cfg.escritura && cfg.escritura.perfil;
    if (!cred) return { ok: false, message: M('config.sinIdentidad2') };
    const remote = remoteDe('perfil');
    if (!remote.platform) return { ok: false, message: M('config.sinPlataforma') };
    const prueba = await MKC.probarLlave(llave, { urlBase: urlBase.buzon || null, maquina: unaMaquinaDelDeposito() });
    if (!prueba.ok) {
      registrar(`depósito de las ejecuciones: la llave no se propuso (${prueba.estado})`);
      const noSePudo = ['sin_red', 'servicio_fallo'].includes(prueba.estado);
      return sinSecretos({ ok: false, codigo: noSePudo ? 'sin_probar' : 'rechazada', message: M(noSePudo ? 'config.buzonNoSePudoProbar' : 'config.buzonRechazada', { motivo: prueba.motivo }) }, secretos);
    }
    const r = await RP.proponer({
      clon: a.dir, archivo: ARCHIVO_DEL_BUZON, contenido: ORG.formatJson(llave), oidEsperado: a.oid || null, idCorto: 'mailbox-key',
      secciones: [M('config.buzonTitulo')], quien: norm(ctx.sesion.email), credencial: cred, remote, urlBase,
      exclusivo: fuentes.exclusivo || ((fn) => fn()), now: new Date(ahora()), fetch, log: registrar, aplicarSolo: false, marca: body.marca || null, alEntrar: null,
    });
    const { textoActual: _t, oidActual: _o, ...respuesta } = r || { ok: false, message: M('config.buzonRechazada', { motivo: 'sin respuesta' }) };
    return sinSecretos(respuesta, secretos);
  }

  /** Qué suman las reglas a cada modo y cómo se llama cada acción; sin poder leerlo, vacíos: las frases salen sin eso. */
  function palabrasDeLosModos() {
    try { return PAGE.forWords(clones().perfil.dir); } catch (e) { log(`configuración: no pude leer las reglas ni las acciones de los modos (${(e && e.message) || e})`); return { added: {}, names: {} }; }
  }

  /** El resumen de una propuesta. El de los modos dice además cuántas de sus primeras frases sacan un control (`saca`). */
  function loQueCambia(s, antes, despues, ctx) {
    const idioma = views.idiomaDe(ctx);
    if (s.id !== 'modos') return { resumen: resumenDe(s, antes, despues, idioma) };
    // sin poder leer qué suman las reglas, no se promete que un control vuelva en lo delicado
    const { added, names } = palabrasDeLosModos();
    const d = MODES.describe(antes, despues, idioma, added, names);
    return { resumen: d.lines, saca: d.removes };
  }

  /** La sección de los modos con lo que pide su página para editar: se arma al leer todo, no en cada revisión. */
  function conModos(v) {
    if (v.id !== 'modos' || v.soloLectura || v.problems.length || v.estado !== 'cargado') return v;
    try { return { ...v, extras: PAGE.editData({ profileDir: clones().perfil.dir, doc: docDe(v.texto || '') }) }; } catch (e) {
      log(`configuración: no pude armar los modos de trabajo para editar (${(e && e.message) || e})`);
      return { ...v, soloLectura: true, motivo: M('config.modosSinArmar', { motivo: String((e && e.message) || e).split('\n')[0] }) };
    }
  }

  async function leerTodo() {
    const secciones = ORG.SECCIONES.map(vista).map(conModos);
    const cl = clones();
    const opsDoc = cl.operaciones ? docDe((leerDe(cl.operaciones.dir, 'operations.json').texto) || '') : null;
    const machines = (opsDoc || fuentes.config() || {}).people;
    const quien = Object.fromEntries(Object.entries(isObject(machines) && isObject(machines.machines) ? machines.machines : {}).filter(([, e]) => isObject(e)).map(([m, e]) => [m, norm(e.person)]));
    const ocultas = ocultasDe(machines);
    const prods = productos(cl.operaciones && cl.operaciones.dir, opsDoc);
    let versionesMotivo = null;
    try { fs.readdirSync(fuentes.dirBuzon); } catch (e) { if (e && e.code !== 'ENOENT') versionesMotivo = M('config.espejoIlegible', { codigo: e.code || 'error' }); }
    return {
      ok: true, secciones,
      proponer: { operaciones: await estadoProponer('operaciones'), perfil: cfg.profileRepo ? await estadoProponer('perfil') : { habilitado: false, motivo: M('config.perfilNoConfigurado') } },
      productos: prods.lista, productosMotivo: prods.motivo, versionesMotivo,
      reposDeProducto: reposDeProducto(),
      productosEnlace: enlaceArchivo('scripts/nightly/dependencies/repos.json'),
      contenido: contenidoDelPerfil(cl.perfil && cl.perfil.dir, (rel) => RP.enlaceArchivo(remoteDe('perfil'), rel)),
      versiones: ORG.versionesDeMaquinas({ espejo: fuentes.dirBuzon, versionImagen, ahora: ahora(), personas: quien, ocultas }),
    };
  }

  /** Las máquinas ocultas de `people` (`hidden_machines`), sin las claves de comentario. */
  function ocultasDe(peopleDoc) {
    const h = isObject(peopleDoc) && isObject(peopleDoc.hidden_machines) ? peopleDoc.hidden_machines : {};
    return new Set(Object.keys(h).filter((k) => !k.startsWith('__') && isObject(h[k])));
  }

  // ── revisar ──
  // ── la base que abrió la página y la mezcla con lo que cambió afuera ──
  /** La base que manda la página, si es de verdad la versión que dice (`oid`): `{ texto, doc }`; null si no. */
  function baseVerificada(body) {
    if (!isObject(body) || typeof body.base !== 'string') return null;
    if (body.oid === null) return body.base === '' ? { texto: null, doc: {} } : null;
    if (typeof body.oid !== 'string' || !/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(body.oid)) return null;
    if (ORG.versionDeTexto(body.base, body.oid.length) !== body.oid) return null;
    const doc = docDe(body.base);
    return doc ? { texto: body.base, doc } : null;
  }
  /** El borrador de la sección que sale de un documento, con la forma que le da `vista`. */
  function borradorDe(s, doc) {
    if (s.id === 'umbrales') return isObject(doc) && isObject(doc.thresholds) ? clone(doc.thresholds) : {};
    if (s.claves === null) return clone(isObject(doc) ? doc : { version: 1 });
    return Object.fromEntries(s.claves.filter((k) => isObject(doc) && doc[k] !== undefined).map((k) => [k, clone(doc[k])]));
  }
  // Diferencias entre productos no es una parte del archivo (su borrador es una acción): no se mezcla. «Confirmar máquina»
  // tampoco al revisar, porque se arma siempre sobre la versión de hoy; al proponer, su texto se mezcla como los demás
  const mezclable = (s, borrador) => s.id !== 'paridad' && !(isObject(borrador) && borrador.accion !== undefined);
  /** Cada choque con el camino dentro del borrador de la sección (Umbrales lo tiene sin `thresholds`). */
  const choquesDe = (s, conflictos) => conflictos.map((c) => ({ ...c, camino: s.id === 'umbrales' && c.camino[0] === 'thresholds' ? c.camino.slice(1) : c.camino }));
  const revisarCon = (s, texto, borrador) => ORG.revisar({ seccion: s, texto, borrador, lectores: { [s.lector]: lector(s.lector) }, arnes: { thresholds: arnes().thresholds }, hoy: dia(), tree: TREE });

  /**
   * Los problemas de los modos de trabajo que agrega un cambio de team-repos.json (el lector del archivo sólo mira la
   * forma de la sección). Los que ya estaban en la base no cuentan: un modo roto a mano no traba el cambio de otra cosa.
   */
  function problemasDeModos(s, texto, base) {
    if (s.archivo !== 'team-repos.json') return [];
    const deAntes = new Set(typeof base === 'string' ? readModes({ text: base }).problems : []);
    const nuevos = readModes({ text: texto }).problems.filter((p) => !deAntes.has(p));
    return [...nuevos, ...MODES.newProblems(docDe(base || ''), docDe(texto))].map((message) => ({ path: 'work_modes', message, sinCampo: true }));
  }

  function revisarSeccion(s, borradorIn, ctx, body = {}) {
    const v = vista(s);
    if (['no_reader', 'no_configurado', 'bajando', 'ilegible'].includes(v.estado) || v.soloLectura) return { ok: false, problems: [{ path: '', message: v.motivo, sinCampo: true }], texto: null };
    // la página carga sobre su versión (la base): se revisa sobre ésa aunque el sitio tenga otra, más vieja o más nueva.
    // Aplicar el borrador entero sobre otra versión pisaría en silencio lo que cambió en el medio; si el archivo cambió en
    // main, la mezcla la hace «Proponer» contra la punta
    let texto = v.texto;
    if (body.oid !== undefined && body.oid !== v.oid && mezclable(s, borradorIn)) {
      const b = baseVerificada(body);
      if (!b) return { ok: false, problems: [{ path: '', message: M('config.baseNoCoincide'), sinCampo: true }], texto: null };
      texto = b.texto;
    }
    let borrador = clone(borradorIn);
    const problemas = [];
    let advertencia = null;
    // la página de los modos manda lo que se tocó; acá se escribe sobre la sección del archivo
    if (s.id === 'modos') {
      const e = MODES.applyEdits((docDe(texto || '') || {}).work_modes, isObject(borrador) ? borrador.edits : null);
      if (e.problems) return { ok: false, problems: e.problems.map((message) => ({ path: 'work_modes', message, sinCampo: true })), texto: null };
      borrador = { work_modes: e.section };
    }
    if (s.id === 'personas' && isObject(borrador) && borrador.accion === 'confirm') {
      const peopleDoc = clone(isObject(borrador.people) ? borrador.people : ((docDe(v.texto || '') || {}).people || {}));
      const { informados } = contextoPersonas(null);
      const inf = informados && isObject(informados.maquinas) ? informados.maquinas[borrador.maquina] : null;
      const correo = inf && inf.estado === 'informa' ? inf.correo : null;
      peopleDoc.machines = isObject(peopleDoc.machines) ? peopleDoc.machines : {};
      // el correo informado nunca se escribe en claro: la huella, normalizada
      peopleDoc.machines[borrador.maquina] = { person: norm(borrador.person || correo || ''), reported_sha256: correo ? people.huellaDeCorreo(correo) : null, confirmed_by: norm(ctx.sesion.email), confirmed_on: dia() };
      borrador = { people: peopleDoc };
    }
    // «No es del equipo», «Ocultar» y «Mostrar»: un renglón de people.hidden_machines, con quién y cuándo; la entrada de
    // people.machines, si la tiene, no se toca (al mostrarla vuelve confirmada). La carpeta del buzón no se borra nunca
    if (s.id === 'personas' && isObject(borrador) && ['not_team', 'hide', 'show'].includes(borrador.accion) && typeof borrador.maquina === 'string') {
      const peopleDoc = clone(isObject(borrador.people) ? borrador.people : ((docDe(v.texto || '') || {}).people || {}));
      const ocultas = isObject(peopleDoc.hidden_machines) ? peopleDoc.hidden_machines : {};
      if (borrador.accion === 'show') delete ocultas[borrador.maquina];
      else ocultas[borrador.maquina] = { reason: borrador.accion === 'not_team' ? 'not_team' : 'hidden', hidden_by: norm(ctx.sesion.email), hidden_on: dia() };
      if (Object.keys(ocultas).length) peopleDoc.hidden_machines = ocultas; else delete peopleDoc.hidden_machines;
      borrador = { people: peopleDoc };
    }
    if (s.id === 'sitio') {
      const site = isObject(borrador) && isObject(borrador.site) ? borrador.site : {};
      // toda baja de la lista saca también la marca de su invitación: la lista editada como siempre no deja marcas sueltas
      if (isObject(site.invitations) && Array.isArray(site.access)) {
        const enLista = new Set(site.access.flatMap((e) => (isObject(e) && Array.isArray(e.emails) ? e.emails : [])).map(norm));
        for (const k of Object.keys(site.invitations)) if (!k.startsWith('__') && !enLista.has(norm(k))) delete site.invitations[k];
        if (!Object.keys(site.invitations).length) delete site.invitations;
      }
      // quien propone, con todos sus correos de la lista vigente
      const suyos = people.correosDe(ctx.sesion.email, people.contexto({ operations: fuentes.config() || {} }));
      if (Array.isArray(site.access)) {
        const mant = mantenedoresDe(site);
        if (!mant.length) problemas.push({ path: 'site.access', message: SIN_MANTENEDORES });
        else if (!suyos.some((m) => mant.includes(m))) advertencia = M('config.noEstas');
      } else {
        const lista = site.maintainers;
        if (!Array.isArray(lista) || !lista.length) problemas.push({ path: 'site.maintainers', message: M('config.listaVacia') });
        else if (!lista.map(norm).some((m) => suyos.includes(m))) advertencia = M('config.noEstas');
      }
    }
    const r = revisarCon(s, texto, borrador);
    if (r.ok) problemas.push(...problemasDeModos(s, r.texto, texto));
    const problems = [...problemas, ...r.problems];
    const bueno = r.ok && !problemas.length;
    // lo que cambia, para mostrarlo antes de proponer: la diferencia por renglones y el resumen en palabras
    const cambia = bueno && typeof r.texto === 'string';
    const dicho = cambia ? loQueCambia(s, docDe(texto || '') || {}, docDe(r.texto) || {}, ctx) : { resumen: [] };
    // la diferencia por valor: el sitio reescribe el archivo en su formato, y eso se cuenta aparte (`forma`)
    const dif = cambia ? ORG.diferenciaDeJson(texto || '', r.texto) : { tramos: [], forma: 0 };
    // antes de confirmar: si el pedido también sube la versión que pide la capa, o por qué no se va a poder proponer
    let aviso = r.aviso || null;
    if (cambia && s.repo === 'perfil' && s.archivo === 'team-profile.json' && clones().perfil) {
      const sube = capaPara(docDe(r.texto), texto, clones().perfil.dir);
      if (sube && sube.problema) advertencia = advertencia ? `${advertencia} ${sube.problema}` : sube.problema;
      else if (sube && sube.aviso) aviso = aviso ? `${aviso} ${sube.aviso}` : sube.aviso;
    }
    // la versión sobre la que se armó el texto: la de la página, o la del sitio para lo que se arma siempre sobre la versión
    // de hoy («Confirmar máquina»). «Proponer» la necesita para comparar contra la misma
    const version = { texto, oid: texto === v.texto ? v.oid : body.oid };
    return { ...r, ok: bueno, problems, texto: bueno ? r.texto : null, borrador, advertencia, aviso, ...dicho, diferencia: dif.tramos, forma: dif.forma, version };
  }

  /** El texto que llega a «Proponer» se vuelve a validar entero, con el lector de su archivo: nunca se confía en la pantalla. */
  function validarTexto(s, texto, actualTexto = vista(s).texto) {
    const doc = docDe(texto);
    if (!doc || ORG.formatJson(doc) !== texto) return M('config.noEsElRevisado');
    // el pedido cambia sólo la sección: lo demás del archivo tiene que quedar como está en el clon
    if (s.claves) {
      const actual = docDe(actualTexto || '') || {};
      const ajenas = [...new Set([...Object.keys(actual), ...Object.keys(doc)])].filter((k) => !s.claves.includes(k) && JSON.stringify(actual[k]) !== JSON.stringify(doc[k]));
      if (ajenas.length) return M('config.cambiaAjenas', { claves: ajenas.join(', ') });
      // una sección con `rutas` cambia sólo esas hojas de su clave: las otras, como están en el clon
      const hojas = ORG.hojasAjenas(s, actual, doc);
      if (hojas.length) return M('config.cambiaAjenas', { claves: hojas.join(', ') });
    }
    if (s.id === 'umbrales') { const r = ORG.thresholdsParse(texto, { arnes: { thresholds: arnes().thresholds }, previas: Object.keys(((docDe(actualTexto || '') || {}).thresholds) || {}), tree: TREE }); return r.ok ? null : r.problems[0].message; }
    if (s.id === 'paridad') { const l = lector('check-product-parity.js'); const r = l && l.leerDeclaradas(doc, dia()); return !r ? M('config.noLeeDeclaradas') : (r.problemas.length ? r.problemas[0].message : null); }
    const lec = lector(s.lector);
    if (!ORG.lectorSabe(lec, s)) return M('org.noLee', { que: s.archivo });
    const r = lec.parse(texto);
    if (!r.ok) return M('config.lectorRechaza', { detalle: (r.problems || []).map((p) => `${p.path || '(el archivo)'}: ${p.message}`).join(' · ') });
    // el lector da por bueno un archivo con un modelo mal escrito (lo pone aparte): la sección que lo cambia no lo propone
    const aparte = ORG.problemasDeSeccion(s, r, docDe(actualTexto || ''), doc);
    if (!aparte.length) aparte.push(...problemasDeModos(s, texto, actualTexto));
    if (aparte.length) return M('config.lectorRechazaParte', { detalle: aparte.map((p) => `${p.path}: ${p.message}`).join(' · ') });
    if (s.archivo === 'operations.json' && isObject(doc.site) && Array.isArray(doc.site.maintainers) && !doc.site.maintainers.length) return M('config.listaVacia');
    if (s.archivo === 'operations.json' && isObject(doc.site) && Array.isArray(doc.site.access) && !mantenedoresDe(doc.site).length) return SIN_MANTENEDORES;
    if (s.repo === 'perfil') {
      const capa = leerDe(clones().perfil.dir, 'team-layer.json');
      let layerText = capa.estado === 'leido' ? capa.texto : '';
      // el perfil del equipo: una clave que pide una versión del arnés sube la capa en el mismo pedido si todas las
      // máquinas activas la tienen (capaQueSube); si no, frena y dice cuáles. Con la capa que sube, el portón de abajo
      // mira la capa nueva (sigue frenando una lista de paquetes que el sitio no conoce). Sin capa, ninguna máquina
      // aplica el perfil: no hay versión que pedir
      if (s.archivo === 'team-profile.json') {
        if (capa.estado !== 'leido') return null;
        const sube = capaPara(doc, actualTexto, clones().perfil.dir);
        if (sube && sube.problema) return sube.problema;
        if (sube) layerText = sube.contenido;
      }
      // la sección Paquetes vive en un archivo que cualquier versión lee; sólo una LISTA pide una versión que la conozca
      // el perfil del equipo: una lista de paquetes y `response` piden su versión; team-repos.json, la suya
      const gate = s.archivo === 'team-profile.json'
        ? ORG.teamProfileGateProblem({ layerText, versionImagen, doc, actual: docDe(actualTexto || '') })
        : ORG.profileGateProblem(layerText, doc);
      if (gate) return gate;
    }
    return null;
  }

  /**
   * Las máquinas del buzón con su versión (`versionesDeMaquinas`), para la regla de la capa: `{ maquinas, motivo }`, con
   * `maquinas` null si el espejo no se puede leer. Un espejo que todavía no existe es un buzón sin máquinas.
   */
  function maquinasDelBuzon() {
    try { fs.readdirSync(fuentes.dirBuzon); } catch (e) {
      if (e && e.code === 'ENOENT') return { maquinas: [], motivo: null };
      return { maquinas: null, motivo: M('config.espejoIlegible', { codigo: (e && e.code) || 'error' }) };
    }
    const cl = clones();
    const opsDoc = cl.operaciones ? docDe((leerDe(cl.operaciones.dir, 'operations.json').texto) || '') : null;
    const machines = (opsDoc || fuentes.config() || {}).people;
    const quien = Object.fromEntries(Object.entries(isObject(machines) && isObject(machines.machines) ? machines.machines : {}).filter(([, e]) => isObject(e)).map(([m, e]) => [m, norm(e.person)]));
    // una oculta no frena subir la versión mínima: no es parte del equipo
    return { maquinas: ORG.versionesDeMaquinas({ espejo: fuentes.dirBuzon, versionImagen, ahora: ahora(), personas: quien, ocultas: ocultasDe(machines) }), motivo: null };
  }
  /**
   * La capa que acompaña a un cambio de team-profile.json (ORG.capaQueSube), leída del clon `dir`: null, `{ archivo,
   * contenido, oid, aviso }` o `{ problema }`. Una capa que no se puede leer frena con su motivo; sin capa, null.
   */
  function capaPara(doc, actualTexto, dir) {
    const actual = docDe(actualTexto || '');
    // sin una clave que pida versión, ni la capa ni el buzón se leen: una capa rota no frena lo que no la necesita
    if (!ORG.clavesQuePidenVersion({ actual, doc }).length) return null;
    const capa = leerDe(dir, 'team-layer.json');
    if (capa.estado === 'ilegible') return { problema: capa.motivo };
    if (capa.estado !== 'leido') return null;
    const { maquinas, motivo } = maquinasDelBuzon();
    const sube = ORG.capaQueSube({ layerText: capa.texto, actual, doc, maquinas, maquinasMotivo: motivo, versionImagen, ahora: ahora() });
    return sube && !sube.problema ? { ...sube, oid: capa.oid } : sube;
  }

  async function proponer(s, body, ctx) {
    const v = vista(s);
    if (['no_reader', 'no_configurado', 'bajando', 'ilegible'].includes(v.estado) || v.soloLectura) return { ok: false, message: v.motivo };
    if (s.id === 'personas' && v.extras && v.extras.vencido) return { ok: false, message: v.extras.vencido };
    const texto = typeof body.texto === 'string' ? body.texto : '';
    // sin la versión que abrió, no se puede saber si otro cambió el archivo: no se propone a ciegas
    if (body.oid === undefined) return { ok: false, message: M('config.faltaOid') };
    // lo propuesto se arma sobre la base que abrió la página: «no toca otras partes» se mira contra esa base. Que la base
    // sea la punta de main lo comprueba RP.proponer; si no lo es, se mezcla abajo
    const base = body.oid !== v.oid ? baseVerificada(body) : null;
    // una base que no es la versión que dice se rechaza, como en «Revisar»: controlar contra la copia del sitio dejaría
    // pasar un texto que deshace lo que ya entró en main
    if (body.oid !== v.oid && typeof body.base === 'string' && !base) return { ok: false, message: M('config.baseNoCoincide') };
    const problema = validarTexto(s, texto, base ? base.texto : v.texto);
    if (problema) return { ok: false, message: problema };
    const cred = cfg.escritura && cfg.escritura[s.repo];
    if (!cred) return { ok: false, message: M('config.sinIdentidad2') };
    const remote = remoteDe(s.repo);
    if (!remote.platform) return { ok: false, message: M('config.sinPlataforma') };
    // el sitio demo muestra lo que pasaría con lo ya revisado, sin abrir ningún pedido
    if (demo) {
      return { ok: true, codigo: 'demo', demo: true, message: M('config.demoPropuesta', { seccion: s.titulo, archivo: v.archivo, repo: s.repo }),
        loQuePasaria: { repo: s.repo, archivo: v.archivo, diferencia: ORG.diferencia(base ? base.texto || '' : v.texto || '', texto), ...loQueCambia(s, docDe(v.texto || '') || {}, docDe(texto) || {}, ctx) } };
    }
    let dir = s.repo === 'perfil' ? clones().perfil.dir : clones().operaciones.dir;
    // con la copia de operaciones la carpeta de la foto no tiene git y nunca se escribe: la propuesta trae main en
    // un clon de escritura aparte, compara contra esa punta y arma el commit ahí
    if (s.repo === 'operaciones' && clones().operaciones.indice) {
      if (typeof fuentes.clonDeEscritura !== 'function') return { ok: false, message: M('config.sinClonEscritura') };
      const e = await fuentes.clonDeEscritura();
      if (!e || !e.dir) return { ok: false, message: M('config.clonFallo', { motivo: (e && e.motivo) || M('config.noSeArmoClon') }) };
      dir = e.dir;
    }
    // una clave del perfil que sólo lee una versión nueva del arnés: el mismo pedido sube `requires.harness` de la capa,
    // si todas las máquinas activas ya la tienen (ORG.capaQueSube; una máquina vieja rechazaría el perfil entero)
    let archivos = null;
    if (s.repo === 'perfil' && s.archivo === 'team-profile.json') {
      const sube = capaPara(docDe(texto), base ? base.texto || '' : v.texto || '', dir);
      if (sube && sube.problema) return { ok: false, message: sube.problema };
      if (sube) archivos = [{ archivo: v.archivo, contenido: texto, oidEsperado: body.oid }, { archivo: sube.archivo, contenido: sube.contenido, oidEsperado: sube.oid }];
    }
    // un cambio de los modos dice cuáles en el título: quien mira la lista de pedidos lo reconoce sin abrirlo
    const titulo = s.id === 'modos' ? M('config.modosTitulo', { modos: limpiarLinea(MODES.describe(docDe((base ? base.texto : v.texto) || '') || {}, docDe(texto) || {}, 'es').names.join(', ')), correo: norm(ctx.sesion.email) }) : null;
    const r = await RP.proponer({
      clon: dir, ...(archivos ? { archivos } : { archivo: v.archivo, contenido: texto, oidEsperado: body.oid }), idCorto: s.idCorto, titulo,
      secciones: [s.titulo], quien: norm(ctx.sesion.email), credencial: cred, remote, urlBase, exclusivo: fuentes.exclusivo || ((fn) => fn()),
      now: new Date(ahora()), fetch, log, aplicarSolo: aplicaSoloLaSeccion(s), marca: body.marca || null, alEntrar: alEntrarEn(fuentes, s.repo),
    });
    if (!r || r.codigo !== 'cambio') return r;
    // lo que cambió en main fue la capa, no el archivo de la sección: no se mezcla, se pide abrir de nuevo
    if (r.archivo && r.archivo !== v.archivo) { const { textoActual: _t, oidActual: _o, ...cambio } = r; return cambio; }
    const { textoActual, oidActual, ...cambio } = r;
    // la punta tiene el archivo pero no se pudo leer: mezclar contra un archivo vacío borraría el resto al proponer
    if (oidActual && typeof textoActual !== 'string') { log(`propuesta de ${v.archivo}: no pude leer la versión de main para mezclar; queda el «cambió» de siempre`); return cambio; }
    return reaplicarSobreLaPunta(s, body, texto, { texto: oidActual ? textoActual : null, oid: oidActual || null }, ctx) || cambio;
  }

  /**
   * El archivo cambió en main desde la base de la página: lo propuesto se pone encima de la punta. Sin choques, la
   * propuesta nueva para confirmar de nuevo (`reaplicado`); con choques, cada valor con las dos versiones (`se_pisan`);
   * sin choques pero con lo mezclado que no pasa la revisión, el motivo y la base nueva (`no_valida`). null si no se puede mezclar (sin base verificada, o una sección que no se mezcla): queda el «cambió» de siempre.
   */
  function reaplicarSobreLaPunta(s, body, texto, punta, ctx) {
    const b = baseVerificada(body);
    if (!b || !mezclable(s, body.borrador) || (punta.texto !== null && !docDe(punta.texto))) return null;
    const actual = punta.texto === null ? {} : docDe(punta.texto);
    const m = ORG.reaplicar({ base: b.doc, mio: docDe(texto) || {}, actual });
    const seccion = { texto: punta.texto, oid: punta.oid, borrador: borradorDe(s, actual) };
    const borrador = borradorDe(s, m.doc);
    if (m.conflictos.length) {
      const names = s.id === 'modos' ? palabrasDeLosModos().names : {};
      const dicho = (c) => (s.id === 'modos' ? { dicho: MODES.conflictInWords(c, actual, views.idiomaDe(ctx), names) } : {});
      return { ok: false, codigo: 'se_pisan', message: M(s.id === 'modos' ? 'config.modosSePisan' : 'config.sePisan'), conflictos: choquesDe(s, m.conflictos).map((c) => ({ ...c, ...dicho(c) })), borrador, seccion };
    }
    const r = revisarCon(s, punta.texto, clone(borrador));
    if (!r.ok || typeof r.texto !== 'string') return { ok: false, codigo: 'no_valida', message: M('config.reaplicadoNoValida', { detalle: (r.problems || []).map((p) => `${p.path || '(el archivo)'}: ${p.message}`).join(' · ') }), conflictos: [], borrador, seccion };
    const problema = validarTexto(s, r.texto, punta.texto);
    if (problema) return { ok: false, codigo: 'no_valida', message: problema, conflictos: [], borrador, seccion };
    const dif = ORG.diferenciaDeJson(punta.texto || '', r.texto);
    return {
      ok: false, codigo: 'reaplicado', message: M('config.reaplicado'), texto: r.texto, borrador, seccion,
      diferencia: dif.tramos, forma: dif.forma, ...loQueCambia(s, actual, docDe(r.texto) || {}, ctx),
    };
  }

  // ── la marca de cada propuesta: un solo pedido por marca, y la forma de encontrarlo después ──
  // en memoria: las propuestas en curso (la promesa, que comparte quien repite la marca) y las últimas terminadas
  const marcasEnCurso = new Map();
  const marcasHechas = new Map();
  const claveDe = (seccion, marca) => `${seccion}\0${marca}`;
  /** Corre `fn` una vez por marca: repetirla mientras corre espera el mismo resultado y después devuelve el mismo. */
  function unaVezPorMarca(seccion, marca, fn) {
    const k = claveDe(seccion, marca);
    if (marcasHechas.has(k)) return Promise.resolve(marcasHechas.get(k));
    if (marcasEnCurso.has(k)) return marcasEnCurso.get(k);
    const promesa = fn().then((r) => {
      marcasEnCurso.delete(k);
      marcasHechas.set(k, r);
      while (marcasHechas.size > MARCAS_RECORDADAS) marcasHechas.delete(marcasHechas.keys().next().value);
      return r;
    }, (e) => { marcasEnCurso.delete(k); throw e; });
    marcasEnCurso.set(k, promesa);
    return promesa;
  }
  /** Qué pasó con la propuesta de una marca: lo que recuerda este sitio o, si no la recuerda, lo que dice el repo. */
  async function estadoDeLaMarca(s, marca) {
    const k = claveDe(s.id, marca);
    if (marcasEnCurso.has(k)) return { ok: true, estado: 'en_curso' };
    if (marcasHechas.has(k)) {
      const r = marcasHechas.get(k);
      // un «ya hay un pedido abierto» habla del pedido de otra propuesta, no de esta
      const propia = r && r.enlace && r.codigo !== 'pedido_abierto' && (r.ok || r.codigo === 'quedo_abierto');
      if (!propia) return { ok: true, estado: 'no_hay' };
      if (r.codigo === 'aplicado') return { ok: true, estado: 'aplicado', enlace: r.enlace };
      // abierta cuando se propuso: si ya entró o se cerró lo sabe la plataforma; si no contesta, sigue abierta
      const ahoraEn = await pedidoEnLaPlataforma(s, marca);
      if (ahoraEn && ahoraEn.estado === 'aplicado') await entroLaSeccion(s);
      return ahoraEn && !ahoraEn.error ? { ok: true, estado: ahoraEn.estado, ...(ahoraEn.enlace ? { enlace: ahoraEn.enlace } : {}) } : { ok: true, estado: 'abierto', enlace: r.enlace };
    }
    const r = await pedidoEnLaPlataforma(s, marca);
    if (r.error) return { ok: true, estado: 'no_se_pudo_mirar' };
    if (r.estado === 'aplicado') await entroLaSeccion(s);
    return r.enlace ? { ok: true, estado: r.estado, enlace: r.enlace } : { ok: true, estado: r.estado };
  }
  /** El pedido de la sección entró en main: la página lo ve ya (con la capa, si el pedido la subió). */
  async function entroLaSeccion(s) {
    const rutas = [s.archivo, ...(s.archivoViejo ? [s.archivoViejo] : []), ...(s.repo === 'perfil' && s.archivo === 'team-profile.json' ? ['team-layer.json'] : [])];
    const r = await mostrarLoQueEntro({ fuentes, repo: s.repo, rutas, credencial: cfg.escritura && cfg.escritura[s.repo], log });
    if (r && r.puestos) guardado = null;
  }
  /** El pedido de una marca según la plataforma: `{ estado, enlace? }` (`no_hay` si no está) o `{ error }`. */
  async function pedidoEnLaPlataforma(s, marca) {
    const cred = cfg.escritura && cfg.escritura[s.repo];
    const remote = remoteDe(s.repo);
    if (!cred || !remote || !remote.platform) return { error: 'sin_credencial' };
    let r;
    try { r = await RP.pedidoDeMarca({ remote, credencial: cred, marca, urlBase, fetch, ahora: ahora() }); } catch (e) { r = { error: (e && e.name) || 'error' }; }
    if (r && r.error) { log(`configuración: no pude mirar si existe el pedido de una propuesta (${r.error})`); return { error: r.error }; }
    return r ? { estado: r.estado, enlace: r.enlace } : { estado: 'no_hay' };
  }

  /**
   * Después de aplicar solo, el sitio relee sus fuentes enseguida —fuera del candado de la propuesta, que el refresco
   * también toma— y dice si ya usa el cambio.
   */
  // ── invitar y revocar (invitations.js): el alta o la baja, como un pedido sobre operations.json ──
  /** Lo que la sección del sitio muestra de las invitaciones: el botón, el permiso y el estado de cada invitado. */
  async function estadoDeInvitaciones() {
    if (!invitaciones) return null;
    const d = invitaciones.disponibilidad();
    const permiso = d.boton ? await invitaciones.permiso() : null;
    return { boton: d.boton, motivo: d.motivo, texto: d.texto, permiso: permiso && { ok: permiso.ok, texto: permiso.texto || null, comando: permiso.comando || null }, estados: invitaciones.estados(fuentes.config()), codigoPorCorreo: invitaciones.codigoPorCorreo };
  }
  /** operations.json de hoy, con la lista armada si todavía era `site.maintainers`: `{ s, v, doc }` o `{ error }`. */
  function operacionesParaCambiar() {
    const s = ORG.seccionPorId('sitio');
    const v = vista(s);
    if (['no_reader', 'no_configurado', 'bajando', 'ilegible'].includes(v.estado) || v.soloLectura) return { error: v.motivo };
    const doc = docDe(v.texto || '') || { version: 1 };
    doc.site = isObject(doc.site) ? doc.site : {};
    if (!Array.isArray(doc.site.access)) { doc.site.access = people.listaDeAcceso(doc).entradas; delete doc.site.maintainers; }
    return { s, v, doc };
  }
  /** Propone `doc` entero como un pedido (las secciones del sitio y de personas): la respuesta de RP.proponer. */
  async function proponerOperaciones({ s, v, doc }, ctx, marca) {
    const texto = ORG.formatJson(doc);
    const lec = lector(s.lector);
    const p = lec && lec.parse(texto);
    if (!p || !p.ok) return { ok: false, message: M('config.lectorRechaza', { detalle: ((p && p.problems) || []).map((x) => `${x.path || '(el archivo)'}: ${x.message}`).join(' · ') }) };
    if (!mantenedoresDe(doc.site).length) return { ok: false, message: SIN_MANTENEDORES };
    const cred = cfg.escritura && cfg.escritura.operaciones;
    if (!cred) return { ok: false, message: M('config.sinIdentidad2') };
    const remote = remoteDe('operaciones');
    if (!remote.platform) return { ok: false, message: M('config.sinPlataforma') };
    if (demo) return { ok: true, codigo: 'demo', demo: true, loQuePasaria: { repo: 'operaciones', archivo: v.archivo, diferencia: ORG.diferencia(v.texto || '', texto) } };
    let dir = clones().operaciones.dir;
    if (clones().operaciones.indice) {
      if (typeof fuentes.clonDeEscritura !== 'function') return { ok: false, message: M('config.sinClonEscritura') };
      const e = await fuentes.clonDeEscritura();
      if (!e || !e.dir) return { ok: false, message: M('config.clonFallo', { motivo: (e && e.motivo) || M('config.noSeArmoClon') }) };
      dir = e.dir;
    }
    const r = await RP.proponer({
      clon: dir, archivo: v.archivo, contenido: texto, oidEsperado: v.oid, idCorto: s.idCorto, secciones: [s.titulo, ORG.seccionPorId('personas').titulo],
      quien: norm(ctx.sesion.email), credencial: cred, remote, urlBase, exclusivo: fuentes.exclusivo || ((fn) => fn()),
      now: new Date(ahora()), fetch, log, aplicarSolo: aplicarSolo(), marca: marca || null, alEntrar: alEntrarEn(fuentes, 'operaciones'),
    });
    guardado = null;
    if (r && r.codigo === 'cambio') { const { textoActual: _t, oidActual: _o, ...cambio } = r; return cambio; }
    return r;
  }
  async function invitar(body, ctx) {
    if (!invitaciones) return { ok: false, message: M('invitaciones.noDisponible', { motivo: '-' }) };
    const d = invitaciones.disponibilidad();
    if (!d.boton) return { ok: false, message: d.texto };
    const p = await invitaciones.permiso();
    if (!p.ok) return { ok: false, message: p.texto, comando: p.comando };
    const base = operacionesParaCambiar();
    if (base.error) return { ok: false, message: base.error };
    const rc = await invitaciones.revisarCorreo(body.correo, base.doc);
    if (!rc.ok) return { ok: false, message: rc.motivo };
    // nombres de producto: hasta 50, de hasta 100 caracteres cada uno (el lector valida el resto)
    const productos = [...new Set((Array.isArray(body.productos) ? body.productos : []).filter((x) => typeof x === 'string').map((x) => x.trim()).filter((x) => x && x.length <= 100))].slice(0, 50);
    const doc = base.doc;
    doc.site.access.push({ role: 'dev', emails: [rc.correo] });
    if (productos.length) {
      doc.people = isObject(doc.people) ? doc.people : {};
      doc.people.projects = isObject(doc.people.projects) ? doc.people.projects : {};
      // la ficha que ya tenga la persona, con la grafía que tenga (el lector rechaza dos claves del mismo correo); lo que
      // se le suma sale de lo que se le había sacado (el lector rechaza un producto en add y en remove)
      const clave = Object.keys(doc.people.projects).find((k) => !k.startsWith('_') && norm(k) === rc.correo) || rc.correo;
      const f = isObject(doc.people.projects[clave]) ? doc.people.projects[clave] : {};
      f.add = [...new Set([...(Array.isArray(f.add) ? f.add : []), ...productos])];
      if (Array.isArray(f.remove)) { f.remove = f.remove.filter((x) => !productos.includes(x)); if (!f.remove.length) delete f.remove; }
      doc.people.projects[clave] = f;
    }
    doc.site.invitations = { ...(isObject(doc.site.invitations) ? doc.site.invitations : {}), [rc.correo]: { por: norm(ctx.sesion.email), el: dia() } };
    const r = await proponerOperaciones({ ...base, doc }, ctx, body.marca);
    if (r && r.demo) return { ...r, message: M('config.demoInvitar', { correo: rc.correo }), aviso: rc.aviso || null };
    return r && r.ok ? { ...r, message: M('invitaciones.propuesta'), aviso: rc.aviso || null } : r;
  }
  async function revocar(body, ctx) {
    const correo = norm(body.correo);
    const base = operacionesParaCambiar();
    if (base.error) return { ok: false, message: base.error };
    const doc = base.doc;
    const estaba = doc.site.access.some((e) => isObject(e) && Array.isArray(e.emails) && e.emails.map(norm).includes(correo));
    if (!estaba) return { ok: false, message: M('invitaciones.noEstaEnLista', { correo: String(body.correo || '').trim().slice(0, 120) }) };
    doc.site.access = doc.site.access.map((e) => (isObject(e) && Array.isArray(e.emails) ? { ...e, emails: e.emails.filter((m) => norm(m) !== correo) } : e)).filter((e) => !(isObject(e) && Array.isArray(e.emails) && !e.emails.length));
    if (isObject(doc.site.invitations)) {
      for (const k of Object.keys(doc.site.invitations)) if (norm(k) === correo) delete doc.site.invitations[k];
      if (!Object.keys(doc.site.invitations).length) delete doc.site.invitations;
    }
    const r = await proponerOperaciones({ ...base, doc }, ctx, body.marca);
    if (r && r.demo) return { ...r, message: M('config.demoRevocar', { correo }), portal: null };
    return r && r.ok ? { ...r, message: M('invitaciones.revocada'), portal: invitaciones ? invitaciones.portalDe(correo) : null } : r;
  }

  async function despuesDeAplicar(s, r, texto) {
    if (!r || r.codigo !== 'aplicado') return r;
    // el refresco es el entero (con la bajada del buzón) y puede tardar minutos: la respuesta lo espera como mucho
    // `esperaRefrescoMs`; si tarda más, el cambio ya está en main y el refresco sigue solo
    const refresco = Promise.resolve().then(() => fuentes.refrescar())
      .then(() => true, (e) => { log(`después de aplicar ${s.archivo}, el refresco falló (${(e && e.name) || 'error'}): se ve en el próximo`); return true; });
    let tope;
    const aTiempo = await Promise.race([refresco, new Promise((ok) => { tope = setTimeout(() => ok(false), esperaRefrescoMs); })]);
    clearTimeout(tope);
    if (!aTiempo) log(`después de aplicar ${s.archivo}, el refresco sigue (más de ${esperaRefrescoMs} ms): la respuesta no lo espera`);
    const ya = aTiempo && vista(s).texto === texto;
    return { ...r, message: ya ? M('config.aplicadoYa') : M('config.aplicadoProximo') };
  }

  // ── la propuesta de stages: sólo lee, con SITE_PIPELINES_TOKEN; lo de cada plataforma vive en repo-proposal.js ──
  const stages = (pipeline) => RP.stagesPropuestos({ pipeline, remote: remoteDe('operaciones'), token: cfg.pipelinesToken, urlBase, fetch });

  // ── los nombres en lugar de los números: los pipelines de un proyecto y los nombres de los pasos guardados ──
  // se guardan VIGENCIA_MS por proyecto (lo que no contestó, no: se vuelve a preguntar la próxima vez)
  const pipelinesGuardados = new Map();
  async function pipelines(org, project) {
    const clave = `${org}\0${project}`;
    const g = pipelinesGuardados.get(clave);
    if (g && ahora() - g.t < VIGENCIA_MS) return g.r;
    const r = await RP.pipelinesDelProyecto({ org, project, token: cfg.pipelinesToken, urlBase, fetch });
    if (r.ok || r.codigo !== 'sin_respuesta') pipelinesGuardados.set(clave, { t: ahora(), r });
    return r;
  }
  /** Los nombres de los pasos de un pipeline guardado como «proyecto/nombre»: `{ ok, nombres: { identificador: nombre } }`. */
  async function nombresDePasos(pipeline) {
    const m = /^([^/]+)\/(.+)$/.exec(String(pipeline || ''));
    const org = (remoteDe('operaciones') || {}).org;
    if (!m || !org) return { ok: false, message: M('config.pipelineNoReconocido') };
    const lista = await pipelines(org, m[1]);
    if (!lista.ok) return { ok: false, message: lista.message };
    const def = lista.pipelines.find((x) => x.nombre === m[2]);
    if (!def) return { ok: false, message: M('config.pipelineYaNo', { proyecto: m[1], nombre: m[2] }) };
    const pasos = await stages(`${m[1]}/${def.id}`);
    if (!pasos.ok) return { ok: false, message: pasos.message };
    return { ok: true, nombres: Object.fromEntries(pasos.propuestos.filter((x) => x.nombre).map((x) => [x.identificador, x.nombre])) };
  }

  // ── los tipos de pedido de trabajo y sus campos, para elegirlos en «Pedidos de trabajo» ──
  // Con la organización y el proyecto que eligió la sección, se leen de ese proyecto y de ningún otro; sin ellos, de los
  // proyectos de los productos declarados (repos.json del repo de operaciones). Siempre con el mismo token de sólo
  // lectura; lo de cada plataforma vive en repo-proposal.js. Sin lista, la pantalla deja escribir como siempre.
  function destinoDe(b) {
    const org = b && typeof b.org === 'string' ? b.org.trim() : '';
    const project = b && typeof b.project === 'string' ? b.project.trim() : '';
    return org && project ? { org: RP.nombreDeOrganizacion(org) || org, project } : null;
  }
  function dondeLeerPedidos(destino) {
    if (destino) return { org: destino.org, proyectos: [destino.project] };
    const cl = clones();
    const r = cl.operaciones ? leerDe(cl.operaciones.dir, 'scripts/nightly/dependencies/repos.json') : { estado: 'nuevo' };
    const d = r.estado === 'leido' ? docDe(r.texto) : null;
    return RP.dondeLeerPedidos(d) || { sinDonde: M(RP.porQueNoSeLeenPedidos(d) === 'organizacion' ? 'config.pedidosSinOrganizacion' : 'config.pedidosSinProyectos') };
  }
  const pedidosGuardados = new Map();
  async function pedidoGuardado(clave, leer) {
    const g = pedidosGuardados.get(clave);
    if (g && ahora() - g.t < VIGENCIA_MS) return g.r;
    const r = await leer();
    if (r.ok || r.codigo !== 'sin_respuesta') pedidosGuardados.set(clave, { t: ahora(), r });
    return r;
  }
  const tiposDe = (org, project) => pedidoGuardado(`t\0${org}\0${project}`, () => RP.tiposDePedido({ org, project, token: cfg.pipelinesToken, urlBase, fetch }));
  /** Los tipos de todos los proyectos: `{ ok, tipos, sinLeer: [{ proyecto, message }] }`; sin ninguno leído, el motivo del primero. */
  async function tiposDePedido(destino) {
    const donde = dondeLeerPedidos(destino);
    if (donde.sinDonde) return { ok: false, codigo: 'no_reconozco', message: donde.sinDonde };
    const leidos = await Promise.all(donde.proyectos.map(async (p) => ({ proyecto: p, r: await tiposDe(donde.org, p) })));
    const ok = leidos.filter((x) => x.r.ok);
    if (!ok.length) return { ok: false, codigo: leidos[0].r.codigo, message: leidos[0].r.message };
    const tipos = [...new Set(ok.flatMap((x) => x.r.tipos))].sort((a, b) => a.localeCompare(b, 'es'));
    return { ok: true, tipos, sinLeer: leidos.filter((x) => !x.r.ok).map((x) => ({ proyecto: x.proyecto, message: x.r.message })) };
  }
  /** Los campos de un tipo, del primer proyecto que lo tiene: `{ ok, campos, proyecto }`. */
  async function camposDePedido(tipo, destino) {
    const t = String(tipo || '').trim();
    const donde = dondeLeerPedidos(destino);
    if (donde.sinDonde) return { ok: false, codigo: 'no_reconozco', message: donde.sinDonde };
    for (const p of donde.proyectos) {
      const ts = await tiposDe(donde.org, p);
      if (!ts.ok || !ts.tipos.includes(t)) continue;
      const r = await pedidoGuardado(`c\0${donde.org}\0${p}\0${t}`, () => RP.camposDelTipo({ org: donde.org, project: p, tipo: t, token: cfg.pipelinesToken, urlBase, fetch }));
      return r.ok ? { ...r, proyecto: p } : r;
    }
    return { ok: false, codigo: 'no_reconozco', message: M('config.pedidosTipoEnNinguno', { tipo: t }) };
  }

  // ── la página ──
  function pagina(ctx) {
    const tok = ctx.sesion && typeof ctx.sesion.tok === 'string' ? ctx.sesion.tok : '';
    const idioma = views.idiomaDe(ctx);
    // el encabezado en un renglón; cómo se revisa, se propone y se lee la pantalla, en un desplegable cerrado de entrada
    // con `site.auto_apply`, el encabezado y «¿Cómo funciona?» no hablan de una aprobación de otra persona que no hay
    const solo = aplicarSolo();
    const como = [solo ? 'revisarSolo' : 'revisar', 'sinCambios', 'anteLaDuda', 'palabras'].map((k) => `<li>${esc(TX.t(idioma, `config.comoFunciona.${k}`))}</li>`).join('');
    const ayuda = `<details class="mas-info como-funciona"><summary>${esc(TX.t(idioma, 'config.comoFunciona'))}</summary><ul>${como}</ul></details>`;
    const html = views.layout(ctx, TX.t(idioma, 'pestana.configuracion'), `${ayuda}<div id="config-app"><p class="q-note">${TX.t(idioma, 'config.cargando')}</p></div>`, TX.t(idioma, solo ? 'config.ledeSolo' : 'config.lede'));
    // el token de doble envío y el código de la pestaña en el idioma de la página, sin nada en línea (la CSP
    // del sitio no lo admite)
    return html.replace('</head>', `<meta name="site-token" content="${tok.replace(/[^A-Za-z0-9_-]/g, '')}"><script src="/static/long-text-editor.js" defer></script><script src="/static/config.js?l=${idioma}" defer></script></head>`);
  }

  // lo que cuesta armar —cada sección leída de su clon y validada con su lector, y el permiso de proponer, que pregunta
  // a la plataforma de cada repo— se arma una vez y se sirve igual hasta que los datos de fondo se refrescan (el modelo
  // y la configuración se reemplazan en cada pasada), hasta que pasa VIGENCIA_MS o hasta que alguien propone un cambio.
  // Dos pedidos a la vez comparten el mismo armado
  let guardado = null;
  // «releé ya»: las fuentes enseguida, con una relectura a la vez y no más de una cada RELECTURA_MS
  let relectura = null;
  let ultimaRelectura = -Infinity;
  function releer() {
    if (relectura) return relectura;
    if (ahora() - ultimaRelectura < RELECTURA_MS) return Promise.resolve();
    ultimaRelectura = ahora();
    relectura = Promise.resolve().then(() => fuentes.refrescar())
      .catch((e) => log(`configuración: la relectura pedida por la página falló (${(e && e.name) || 'error'}): queda lo que había`))
      .finally(() => { relectura = null; guardado = null; });
    return relectura;
  }
  function leerTodoGuardado() {
    const marca = [fuentes.modelo(), fuentes.config()];
    if (guardado && guardado.marca.every((m, i) => m === marca[i]) && ahora() - guardado.t < VIGENCIA_MS) return guardado.promesa;
    const promesa = leerTodo();
    guardado = { marca, t: ahora(), promesa };
    promesa.catch(() => { if (guardado && guardado.promesa === promesa) guardado = null; });
    return promesa;
  }

  const solo = ['maintainer'];
  /** Una respuesta JSON de la pestaña, con sus mensajes en el idioma del pedido. */
  const enIdioma = (handler) => async (ctx) => {
    const r = await handler(ctx);
    const idioma = views.idiomaDe(ctx);
    if (idioma === LANG.POR_DEFECTO || !r || !/^application\/json/.test(String(r.tipo || ''))) return r;
    // sin poder traducir, la respuesta va como está (en castellano), y se dice en el registro
    try { return { ...r, cuerpo: JSON.stringify(TX.traducirRespuesta(idioma, JSON.parse(r.cuerpo))) }; } catch (e) { log(`configuración: una respuesta no se pudo pasar a ${idioma} (${(e && e.message) || e}): sale en castellano`); return r; }
  };
  return [
    { method: 'GET', path: '/configuracion', needs: solo, pestana: { id: 'configuracion', titulo: 'Configuración', orden: 90 }, handler: (ctx) => ({ status: 200, tipo: 'text/html; charset=utf-8', cuerpo: pagina(ctx) }) },
    { method: 'GET', path: '/static/config.js', needs: solo, handler: (ctx) => ({ status: 200, tipo: 'text/javascript; charset=utf-8', cuerpo: ORG.pantalla(LANG.valido(ctx.url && ctx.url.searchParams.get('l')) || views.idiomaDe(ctx)) }) },
    {
      method: 'GET', path: '/api/config', needs: solo, handler: enIdioma(async (ctx) => {
        if (ctx.url && ctx.url.searchParams.get('releer') === '1') await releer();
        const todo = await leerTodoGuardado();
        // el estado de las invitaciones cambia con cada ciclo de fuentes: se arma fresco, fuera de lo guardado
        const inv = await estadoDeInvitaciones();
        // las oficinas, igual: cambian con cada conexión de una máquina
        const oficinas = vistaDeOficinas();
        if (!inv && !oficinas) return json(200, todo);
        return json(200, { ...todo, secciones: todo.secciones.map((x) => {
          if (x.id === 'sitio' && inv) return { ...x, extras: { ...(x.extras || {}), invitaciones: inv } };
          if (x.id === 'personas' && oficinas) return { ...x, extras: { ...(x.extras || {}), oficinas } };
          return x;
        }) });
      }),
    },
    {
      method: 'POST', path: '/api/config/oficinas', needs: solo, handler: enIdioma(async (ctx) => {
        const e = await escritura(ctx); if (e.error) return e.error;
        if (!llaves) return rechazo(404, M('config.oficinaAccionRara'));
        const r = accionDeOficina(e.body || {}, ctx.quien.email);
        if (!r) return rechazo(400, M('config.oficinaAccionRara'));
        if (!r.ok) return json(200, { ok: false, message: M('config.oficinaNoSePudo', { motivo: M(`config.oficinaMotivo.${r.motivo}`) }), oficinas: vistaDeOficinas() });
        return json(200, { ok: true, oficinas: vistaDeOficinas() });
      }),
    },
    {
      method: 'POST', path: '/api/config/invitar', needs: solo, handler: enIdioma(async (ctx) => {
        const e = await escritura(ctx); if (e.error) return e.error;
        const marca = e.body && e.body.marca;
        if (marca !== undefined && !(typeof marca === 'string' && FORMA_DE_MARCA.test(marca))) return rechazo(400, M('config.marcaInvalida'));
        const trabajo = () => invitar(e.body || {}, ctx);
        return json(200, marca === undefined ? await trabajo() : await unaVezPorMarca('invitar', marca, trabajo));
      }),
    },
    {
      method: 'POST', path: '/api/config/revocar', needs: solo, handler: enIdioma(async (ctx) => {
        const e = await escritura(ctx); if (e.error) return e.error;
        const marca = e.body && e.body.marca;
        if (marca !== undefined && !(typeof marca === 'string' && FORMA_DE_MARCA.test(marca))) return rechazo(400, M('config.marcaInvalida'));
        const trabajo = () => revocar(e.body || {}, ctx);
        return json(200, marca === undefined ? await trabajo() : await unaVezPorMarca('revocar', marca, trabajo));
      }),
    },
    {
      method: 'POST', path: '/api/config/revisar', needs: solo, handler: enIdioma(async (ctx) => {
        const e = await escritura(ctx); if (e.error) return e.error;
        const s = ORG.seccionPorId(e.body && e.body.seccion);
        if (!s) return rechazo(400, M('org.seccionDesconocida'));
        return json(200, revisarSeccion(s, e.body.borrador, ctx, e.body));
      }),
    },
    {
      method: 'POST', path: '/api/config/stages', needs: solo, handler: enIdioma(async (ctx) => {
        const e = await escritura(ctx); if (e.error) return e.error;
        return json(200, await stages(e.body && e.body.pipeline));
      }),
    },
    {
      method: 'POST', path: '/api/config/pipelines', needs: solo, handler: enIdioma(async (ctx) => {
        const e = await escritura(ctx); if (e.error) return e.error;
        const b = e.body || {};
        return json(200, await pipelines(String(b.org || '').trim(), String(b.project || '').trim()));
      }),
    },
    {
      method: 'POST', path: '/api/config/tipos-de-pedido', needs: solo, handler: enIdioma(async (ctx) => {
        const e = await escritura(ctx); if (e.error) return e.error;
        return json(200, await tiposDePedido(destinoDe(e.body)));
      }),
    },
    {
      method: 'POST', path: '/api/config/campos-de-pedido', needs: solo, handler: enIdioma(async (ctx) => {
        const e = await escritura(ctx); if (e.error) return e.error;
        return json(200, await camposDePedido(e.body && e.body.tipo, destinoDe(e.body)));
      }),
    },
    {
      method: 'POST', path: '/api/config/pasos', needs: solo, handler: enIdioma(async (ctx) => {
        const e = await escritura(ctx); if (e.error) return e.error;
        return json(200, await nombresDePasos(e.body && e.body.pipeline));
      }),
    },
    {
      method: 'POST', path: '/api/config/proponer', needs: solo, handler: enIdioma(async (ctx) => {
        const e = await escritura(ctx); if (e.error) return e.error;
        const s = ORG.seccionPorId(e.body && e.body.seccion);
        if (!s) return rechazo(400, M('org.seccionDesconocida'));
        const marca = e.body && e.body.marca;
        if (marca !== undefined && !(typeof marca === 'string' && FORMA_DE_MARCA.test(marca))) return rechazo(400, M('config.marcaInvalida'));
        const trabajo = async () => {
          const r = await despuesDeAplicar(s, await proponer(s, e.body, ctx), e.body && e.body.texto);
          guardado = null;
          return r;
        };
        return json(200, marca === undefined ? await trabajo() : await unaVezPorMarca(s.id, marca, trabajo));
      }),
    },
    {
      // la sección por repo: se lee a pedido, al abrirla
      method: 'GET', path: '/api/config/repo', needs: solo, handler: enIdioma(async (ctx) => {
        const e = repoPorId(ctx.url && ctx.url.searchParams.get('id'));
        if (!e) return rechazo(404, M('config.repoNoEncontrado'));
        return json(200, await leerRepo(e));
      }),
    },
    {
      method: 'POST', path: '/api/config/repo/revisar', needs: solo, handler: enIdioma(async (ctx) => {
        const w = await escritura(ctx); if (w.error) return w.error;
        const e = repoPorId(w.body && w.body.id);
        if (!e) return rechazo(404, M('config.repoNoEncontrado'));
        return json(200, revisarRepo(e, w.body));
      }),
    },
    {
      method: 'POST', path: '/api/config/repo/proponer', needs: solo, handler: enIdioma(async (ctx) => {
        const w = await escritura(ctx); if (w.error) return w.error;
        const e = repoPorId(w.body && w.body.id);
        if (!e) return rechazo(404, M('config.repoNoEncontrado'));
        const marca = w.body.marca;
        if (marca !== undefined && !(typeof marca === 'string' && FORMA_DE_MARCA.test(marca))) return rechazo(400, M('config.marcaInvalida'));
        const trabajo = () => proponerRepo(e, w.body, ctx);
        return json(200, marca === undefined ? await trabajo() : await unaVezPorMarca(`repo-${e.id}`, marca, trabajo));
      }),
    },
    {
      // el buzón de las máquinas: lo que se puede mostrar de la llave de hoy (nunca el secreto)
      method: 'GET', path: '/api/config/buzon', needs: solo, handler: enIdioma(async () => json(200, vistaDelBuzon())),
    },
    {
      method: 'POST', path: '/api/config/buzon/revisar', needs: solo, handler: enIdioma(async (ctx) => {
        const w = await escritura(ctx); if (w.error) return w.error;
        return json(200, revisarBuzon(w.body || {}));
      }),
    },
    {
      method: 'POST', path: '/api/config/buzon/proponer', needs: solo, handler: enIdioma(async (ctx) => {
        const w = await escritura(ctx); if (w.error) return w.error;
        const marca = isObject(w.body) ? w.body.marca : undefined;
        if (marca !== undefined && !(typeof marca === 'string' && FORMA_DE_MARCA.test(marca))) return rechazo(400, M('config.marcaInvalida'));
        const trabajo = () => proponerBuzon(w.body, ctx);
        return json(200, marca === undefined ? await trabajo() : await unaVezPorMarca('buzon', marca, trabajo));
      }),
    },
    {
      // sólo el estado y el enlace del pedido de ESA marca, y nada más (ni la rama, ni el cuerpo, ni quién lo pidió)
      method: 'GET', path: '/api/config/propuesta', needs: solo, handler: enIdioma(async (ctx) => {
        const q = ctx.url && ctx.url.searchParams;
        const s = ORG.seccionPorId(q && q.get('seccion'));
        if (!s) return rechazo(400, M('org.seccionDesconocida'));
        const marca = q.get('marca');
        if (typeof marca !== 'string' || !FORMA_DE_MARCA.test(marca)) return rechazo(400, M('config.marcaInvalida'));
        return json(200, await estadoDeLaMarca(s, marca));
      }),
    },
  ];
}

/**
 * La defensa de una escritura de la pestaña: mismo origen, el token de la sesión, JSON y un cuerpo
 * chico. `{ body }` con el cuerpo leído, o `{ error }` con la respuesta de rechazo. La usa también «Cómo trabaja».
 */
/**
 * Lo que va en `alEntrar` de cada `RP.proponer` del sitio: cuando el cambio entra en main de `repo` ('operaciones' o
 * 'perfil'), las fuentes lo muestran ya (`escrito` de sources.js), sin esperar el refresco ni la copia de operaciones.
 * Unas fuentes sin `escrito` (las de algunas pruebas) no hacen nada.
 */
const alEntrarEn = (fuentes, repo) => (archivos) => (fuentes && typeof fuentes.escrito === 'function' ? fuentes.escrito({ repo, archivos }) : null);

/**
 * Un pedido del sitio que entró en main más tarde (lo aprobó una persona en la plataforma): trae de main los archivos
 * que cambió (`rutas`) y los muestra ya, como lo que el sitio aplica solo. Lee main con la credencial de escritura, en el
 * clon de escritura si el sitio lee la copia de operaciones, o en el clon que lee (`leerArchivosDeMain` sólo trae la
 * punta: no toca su árbol). Lo que main ya no trae, o lo que la página ya muestra igual, no se pone. Si main no se lee,
 * se ve con la próxima lectura. `{ puestos }`.
 */
async function mostrarLoQueEntro({ fuentes, repo, rutas, credencial, log = () => {} }) {
  if (!fuentes || typeof fuentes.escrito !== 'function' || !Array.isArray(rutas) || !rutas.length || !credencial) return { puestos: 0 };
  const cl = typeof fuentes.clones === 'function' ? fuentes.clones() || {} : {};
  const lectura = repo === 'operaciones' ? cl.operaciones : repo === 'perfil' ? cl.perfil : null;
  if (!lectura || !lectura.dir) return { puestos: 0 };
  let dir = lectura.dir;
  if (lectura.indice) {
    const e = typeof fuentes.clonDeEscritura === 'function' ? await fuentes.clonDeEscritura() : null;
    if (!e || !e.dir) { log('lo que entró en main: sin clon de escritura no se lee; se ve con la próxima lectura'); return { puestos: 0 }; }
    dir = e.dir;
  }
  const r = await RP.leerArchivosDeMain({ clon: dir, archivos: [...new Set(rutas)], credencial, exclusivo: fuentes.exclusivo || ((fn) => fn()), log });
  if (!r.ok) { log(`lo que entró en main no se pudo leer (${r.codigo}): se ve con la próxima lectura`); return { puestos: 0 }; }
  const archivos = [];
  for (const [archivo, x] of Object.entries(r.textos)) {
    if (!x) continue;
    let actual = null;
    try { actual = fs.readFileSync(path.join(lectura.dir, archivo), 'utf8'); } catch (e) { if (!(e && e.code === 'ENOENT')) continue; }
    if (actual === x.texto) continue;
    archivos.push({ archivo, contenido: x.texto, antes: actual === null ? null : oidDeTexto(actual) });
  }
  return archivos.length ? fuentes.escrito({ repo, archivos }) : { puestos: 0 };
}

async function defensaDeEscritura(cfg, ctx) {
  const h = ctx.req.headers;
  if (h.origin) { if (h.origin !== cfg.publicUrl) return { error: rechazo(403, M('config.otroOrigen')) }; }
  else if (h['sec-fetch-site'] !== 'same-origin') return { error: rechazo(403, M('config.sinOrigen')) };
  const tok = h['x-site-token'];
  if (!tok) return { error: rechazo(403, M('config.sinToken')) };
  const propio = ctx.sesion && typeof ctx.sesion.tok === 'string' ? Buffer.from(ctx.sesion.tok) : Buffer.alloc(0);
  const traido = Buffer.from(String(tok));
  if (!propio.length || propio.length !== traido.length || !crypto.timingSafeEqual(propio, traido)) return { error: rechazo(403, M('config.otroToken')) };
  if (!/^application\/json\b/.test(String(h['content-type'] || ''))) return { error: rechazo(415, M('config.esperaJson')) };
  const cuerpo = await new Promise((resolve) => {
    let size = 0; const partes = []; let listo = false;
    ctx.req.on('data', (c) => { size += c.length; if (size > CUERPO_MAX) { if (!listo) { listo = true; resolve({ grande: true }); } } else partes.push(c); });
    ctx.req.on('end', () => { if (!listo) { listo = true; resolve({ texto: Buffer.concat(partes).toString('utf8') }); } });
    ctx.req.on('error', () => { if (!listo) { listo = true; resolve({ grande: true }); } });
  });
  if (cuerpo.grande) return { error: rechazo(400, M('config.muyGrande')) };
  try { return { body: cuerpo.texto ? JSON.parse(cuerpo.texto) : {} }; } catch { return { error: rechazo(400, M('config.noEsJson')) }; }
}

module.exports = { crearRutas, defensaDeEscritura, alEntrarEn, mostrarLoQueEntro, docDe };
