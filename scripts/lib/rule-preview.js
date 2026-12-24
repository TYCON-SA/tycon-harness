#!/usr/bin/env node
'use strict';
/**
 * rule-preview.js — la vista previa de una regla: a cuántas corridas de los últimos 30 días
 * les habría sumado controles, medido sobre lo que ya guardó cada corrida.
 *
 * De dónde sale. Las corridas son las del espejo del buzón, leídas con `leerRegistro` de la vista de corridas
 * (scripts/nightly/dashboard/runs.js), que junta las copias de una misma corrida. De cada una: su inicio, el modo que
 * registró (`marker.workMode.id` del volcado) y su cambio según git: `<volcado>.cambio.json.gz` (run-change.js, con los
 * parches) o, si el sitio ya lo resumió y lo borró, `<volcado>.resumen.json.gz` (sólo los nombres de los archivos). Se
 * buscan en todas las copias de la corrida, como la vista de corridas. Con eso se arman los `files` y `lines` de
 * `detect` (topics.js) y se corre sólo el tema de la regla con sus parámetros.
 *
 * Lo que no se leyó nunca cuenta como «no disparó». Una corrida que no disparó va a `noMedidas` si algo de ella no se
 * pudo leer: el cambio entero, un repo sin medir o sin su historial de commits, una parte sin el texto completo (sin
 * parche, cortado o pasado del tope) en un tema que lee renglones, un detector que necesita la carpeta del repo, o lo que
 * pantalla sólo juzga con la carpeta (lo que puede ser pantalla con alguna carpeta que declara el repo: todo menos
 * documentos, guiones, CI, tipos, configuración de las herramientas y pruebas; lo dice `couldBeScreen` de ui-signal.js).
 * Si disparó por otro archivo, cuenta el disparo. Una regla incompleta o rota (sin controles o con uno que no existe, un
 * tope que no es un entero, una carpeta sin repo o sin glob) no se mide.
 *
 * Qué se habría sumado sale con la regla de work-rules.js: revisores, la revisión a fondo y la prueba en vivo
 * si el paso está apagado en el modo; la aprobación del plan por una persona siempre que el modo tenga el plan. Una
 * corrida que no suma nada va a `yaLosTenia` si el modo tenía prendido alguno de los controles de la regla, y a
 * `noAplica` si lo único que suma es la aprobación del plan en un modo sin plan.
 *
 *   preview({ rule, runs, modes, now, packsDir, catalog })
 *     → { medido: true, ventana, total, disparo, sinModo, fueraDeModo, yaLosTenia, noAplica, noMedidas, noMira, sinLeer }
 *       | { medido: false, motivo }
 *     `total` son las corridas de la ventana que se pudieron medir; `noMedidas` quedan afuera y se cuentan aparte;
 *     `sinModo` es una parte de `disparo`. `noMira`: `[{ repo, terminacion, corridas }]`, lo que el tema no mira
 *     y no marcó por otra vía.
 *     `sinLeer`: `{ volcados, carpetas }` que el lector del buzón no pudo leer (no están en ninguna cuenta).
 *   corridasDelBuzon(buzon, { desde }) → { medido: true, runs: [{ inicio, modo, cambio }], sinLeer } | { medido: false, motivo }
 *   renglonesDelParche(parche) → [{ line, borrada, texto }]
 *
 * Línea de comandos:
 *   node scripts/lib/rule-preview.js --mailbox <carpeta> --rule <regla.json> [--now <fecha>] [--tree <perfil>] [--json]
 * Sale 0 si midió, 3 si no midió (con el motivo) y 2 con argumentos inválidos.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const PIPELINE_LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const T = require(path.join(PIPELINE_LIB, 'topics.js'));
const { matchGlob } = require(path.join(PIPELINE_LIB, 'match-glob.js'));

const DIAS = 30;
const DIA_MS = 86400000;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const runs = () => require(path.join(ROOT, 'scripts', 'nightly', 'dashboard', 'runs.js'));
const changes = () => require(path.join(ROOT, 'scripts', 'nightly', 'dashboard', 'changes.js'));
const WR = () => require(path.join(ROOT, 'scripts', 'lib', 'work-rules.js'));

// ── los renglones de un parche ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Los renglones agregados y borrados de un parche de git (con o sin los prefijos a/ y b/, con contexto): cada bloque
 * `@@ -a,b +c,d @@` cuenta el contexto en los dos lados. El encabezado no cuenta, aunque empiece con «---» o «+++».
 */
function renglonesDelParche(parche) {
  const out = [];
  let viejo = 0;
  let nuevo = 0;
  let quedanViejo = 0;
  let quedanNuevo = 0;
  for (const crudo of String(parche).split('\n')) {
    const r = crudo.replace(/\r$/, '');
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(r);
    if (h) {
      viejo = Number(h[1]); quedanViejo = h[2] === undefined ? 1 : Number(h[2]);
      nuevo = Number(h[3]); quedanNuevo = h[4] === undefined ? 1 : Number(h[4]);
      // un bloque que empieza en 0 (archivo nuevo o borrado) cuenta desde el renglón 1
      if (viejo === 0) viejo = 1;
      if (nuevo === 0) nuevo = 1;
      continue;
    }
    if (quedanViejo <= 0 && quedanNuevo <= 0) continue;
    if (r.startsWith('+')) { out.push({ line: nuevo, borrada: false, texto: r.slice(1) }); nuevo += 1; quedanNuevo -= 1; }
    else if (r.startsWith('-')) { out.push({ line: viejo, borrada: true, texto: r.slice(1) }); viejo += 1; quedanViejo -= 1; }
    else if (r.startsWith(' ') || r === '') { viejo += 1; nuevo += 1; quedanViejo -= 1; quedanNuevo -= 1; }
    // «\ No newline at end of file» y lo demás no son renglones
  }
  return out;
}

// ── las corridas del buzón ─────────────────────────────────────────────────────────────────────────────────────────

/** El cambio de run-change.js con una forma sola: `{ medido: true, repos: [{ nombre, proyecto, sinLeer, partes }] }`. */
function delCambio(x) {
  if (!x || x.estado !== 'medido') return { medido: false, motivo: (x && x.motivo) || `el cambio de git de la ejecución está ${(x && x.estado) || 'sin estado'}` };
  const repos = [];
  for (const r of Array.isArray(x.repos) ? x.repos : []) {
    if (!isObject(r)) continue;
    const nombre = String(r.nombre || 'repo sin nombre');
    if (r.estado !== 'medido') { repos.push({ nombre, proyecto: r.proyecto || null, sinLeer: `${nombre}: ${r.motivo || 'no se pudo medir'}`, partes: [] }); continue; }
    const crudas = [...(Array.isArray(r.commits) ? r.commits : []).flatMap((k) => (isObject(k) && Array.isArray(k.archivos) ? k.archivos : [])),
      ...(Array.isArray(r.sin_commitear) ? r.sin_commitear : [])];
    const partes = crudas.filter((p) => isObject(p) && typeof p.ruta === 'string' && p.ruta).map((p) => {
      const parche = typeof p.parche === 'string' ? p.parche : null;
      return { ruta: p.ruta, borrada: p.estado === 'D', binario: Boolean(p.binario), parche,
        completo: parche !== null && !(p.cortado > 0) && !p.sin_parche_por_tope && !p.omitido };
    });
    // sin el historial local de commits (sin reflog) no se sabe qué commiteó la corrida
    const sinLeer = r.commits === null ? `${nombre}: ${r.commits_motivo || 'no se pudo saber qué commits hizo la ejecución'}` : null;
    repos.push({ nombre, proyecto: r.proyecto || null, sinLeer, partes });
  }
  return { medido: true, repos };
}

/** El cambio del resumen del sitio (la forma de la vista de corridas, sin parches), con la misma forma. */
function delResumen(g) {
  if (!isObject(g) || g.estado !== 'medido') return { medido: false, motivo: (g && g.motivo) || 'el resumen de la ejecución no trae su cambio de git medido' };
  const crudos = Array.isArray(g.repos) ? g.repos : [];
  const repos = crudos.map((r) => {
    const nombre = String((r && r.n) || 'repo sin nombre');
    const sinLeer = !r || r.estado !== 'medido' ? `${nombre}: ${(r && r.motivo) || 'no se pudo medir'}` : r.commits_motivo ? `${nombre}: ${r.commits_motivo}` : null;
    // el resumen no guarda el proyecto: una regla «proyecto/repo» se compara sólo por el nombre
    return { nombre, proyecto: null, sinLeer, partes: [] };
  });
  for (const a of Array.isArray(g.archivos) ? g.archivos : []) {
    if (!isObject(a) || !repos[a.r] || typeof a.f !== 'string') continue;
    const repo = repos[a.r];
    // en los repos que no son el principal, la ruta lleva adelante el nombre del repo
    const ruta = crudos[a.r].p ? a.f : a.f.startsWith(`${repo.nombre}/`) ? a.f.slice(repo.nombre.length + 1) : a.f;
    for (const p of Array.isArray(a.partes) ? a.partes : []) {
      if (!isObject(p)) continue;
      repo.partes.push({ ruta, borrada: p.e === 'D', binario: Boolean(p.b), parche: null, completo: false });
    }
  }
  return { medido: true, repos };
}

// una corrida es su sesión y su arranque, como la junta `leerRegistro` (runKey de runs.js)
const claveDe = (m) => `${m && m.sessionId}\n${(m && m.startedAt) || ''}`;

/** Los volcados del buzón por corrida (`clave → [ruta]`): las copias de una misma corrida, para buscar su cambio. */
function indiceDeCopias(buzon) {
  const indice = new Map();
  let entradas = [];
  try { entradas = fs.readdirSync(buzon, { withFileTypes: true }); } catch (_) { return indice; }
  const archivos = [];
  for (const e of entradas) {
    const ruta = path.join(buzon, e.name);
    // un enlace se sigue, como lo sigue el lector de corridas
    let tipo = e;
    if (e.isSymbolicLink()) { try { tipo = fs.statSync(ruta); } catch (_) { continue; } }
    if (tipo.isFile() && e.name.endsWith('.json')) archivos.push(ruta);
    else if (tipo.isDirectory()) { try { for (const f of fs.readdirSync(ruta)) if (f.endsWith('.json')) archivos.push(path.join(ruta, f)); } catch (_) { /* una carpeta que no se lee: sin copias de ahí */ } }
  }
  for (const f of archivos.sort()) {
    let m;
    try { m = JSON.parse(fs.readFileSync(f, 'utf8')).marker; } catch (_) { continue; }
    if (!m || typeof m.sessionId !== 'string') continue;
    const k = claveDe(m);
    if (!indice.has(k)) indice.set(k, []);
    indice.get(k).push(f);
  }
  return indice;
}

/** El cambio de una corrida: el de git en cualquiera de sus copias; si no, su resumen; si no, por qué no se mide. */
function cambioDe(rutas, cambioDelVolcado) {
  const C = changes();
  const conCambio = rutas.find((r) => fs.existsSync(C.rutaDeCambio(r)));
  if (conCambio) return delCambio(C.leerCambioDeGit(conCambio));
  for (const r of rutas) {
    const s = runs().leerResumen(r);
    if (s && s.cambios) return delResumen(s.cambios.git);
  }
  if (isObject(cambioDelVolcado) && cambioDelVolcado.estado && cambioDelVolcado.estado !== 'medido') {
    return { medido: false, motivo: String(cambioDelVolcado.motivo || 'el archivador no pudo armar el cambio de git') };
  }
  return { medido: false, motivo: 'la ejecución no tiene su cambio de git guardado' };
}

function corridasDelBuzon(buzon, { desde } = {}) {
  if (!buzon) return { medido: false, motivo: 'no hay carpeta del buzón: la vista previa no tiene ejecuciones que leer' };
  const R = runs();
  const reg = R.leerRegistro(null, R.nombresDePasos().nombres, { buzon, soloBuzon: true, sinHilos: true });
  if (!reg.buzon || reg.buzon.estado !== 'leido') return { medido: false, motivo: (reg.buzon && reg.buzon.motivo) || 'la carpeta del buzón no se pudo leer' };
  const out = [];
  // el índice de las copias se arma una vez, y sólo si una corrida no tiene su cambio al lado de su volcado
  let indice = null;
  const otrasCopias = (m, yo) => { if (!indice) indice = indiceDeCopias(buzon); return (indice.get(claveDe(m)) || []).filter((f) => f !== yo); };
  for (const c of reg.corridas) {
    if (desde && (!c.inicio || c.inicio < desde)) continue;
    let d = null;
    try { d = JSON.parse(fs.readFileSync(c._volcado, 'utf8')); } catch (e) {
      out.push({ inicio: c.inicio, modo: null, cambio: { medido: false, motivo: `el volcado de la ejecución no se pudo leer (${e.code || e.message})` } });
      continue;
    }
    const m = (d && d.marker) || {};
    const modo = isObject(m.workMode) && typeof m.workMode.id === 'string' && m.workMode.id ? m.workMode.id : null;
    // sin el cambio de git al lado de esta copia, se busca en las otras copias de la misma corrida antes de usar un
    // resumen: el resumen no trae los parches
    const copias = fs.existsSync(changes().rutaDeCambio(c._volcado)) ? [c._volcado] : [c._volcado, ...otrasCopias(m, c._volcado)];
    const cambio = cambioDe(copias, d.cambio);
    out.push({ inicio: c.inicio, modo, cambio });
  }
  const cuenta = (v) => (Number.isInteger(v) && v > 0 ? v : 0);
  return { medido: true, runs: out, sinLeer: { volcados: cuenta(reg.ilegibles), carpetas: cuenta(reg.buzon.carpetas_ilegibles) } };
}

// ── la vista previa ────────────────────────────────────────────────────────────────────────────────────────────────

// lo que pantalla puede tomar con alguna carpeta que declara el repo (`evidence.fe_paths`): sin la carpeta no se lee, así
// que lo pregunta al detector de pantalla mismo y no lleva una lista aparte
const puedeSerPantalla = (rel) => require(path.join(PIPELINE_LIB, 'ui-signal.js')).couldBeScreen(rel);
function terminacion(rel) {
  const base = String(rel).split('/').pop();
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i).toLowerCase() : '';
}
/** ¿El detector mira este archivo? La misma regla que `detect` de topics.js. */
const aplica = (d, rel) => (d.tests ? !(d.exclude || []).some((g) => matchGlob(rel, g)) : !T.esDePrueba(rel, d.exclude))
  && (!d.files || d.files.some((g) => matchGlob(rel, g)));
// un nombre de repo o de proyecto como lo compara la vista de corridas (`claveRepo` de runs.js): decodificado, sin
// espacios en los bordes y sin distinguir mayúsculas
const decodificar = (s) => { try { return decodeURIComponent(String(s)); } catch (_) { return String(s); } };
const claveRepo = (s) => decodificar(s).trim().toLowerCase();

/** ¿La regla `folder` nombra este repo? «proyecto/repo» se compara con el proyecto del cambio, si lo trae. */
function nombraAl(reglaRepo, repo) {
  const partes = String(reglaRepo).split('/');
  if (partes.length === 1) return claveRepo(repo.nombre) === claveRepo(reglaRepo);
  const nombre = partes.pop();
  return claveRepo(repo.nombre) === claveRepo(nombre) && (repo.proyecto == null || claveRepo(repo.proyecto) === claveRepo(partes.join('/')));
}

/**
 * Los controles que la regla le habría sumado a una corrida con este modo: los pasos apagados, y la aprobación del plan
 * siempre que el modo tenga el plan (nunca cuenta como «ya lo tenía»).
 */
function seSumaria(adds, modo) {
  return adds.filter((a) => (a === 'human-plan' ? prendido(modo, 'approve-plan') : !prendido(modo, a)));
}
const prendido = (modo, s) => Boolean(modo.steps && modo.steps[s] && modo.steps[s].on === true);

/** Por qué la regla no se puede medir así como está (los parámetros que la lectura de reglas rechazaría), o null. */
function reglaRota(rule) {
  // sin controles, ninguna corrida suma nada: el cero no sería una medición
  if (!Array.isArray(rule.adds) || !rule.adds.length) return 'la regla no suma ningún control';
  // un control que no existe no está prendido en ningún modo: contaría como sumado en toda corrida
  // por la posición, no por el valor: un lugar sin valor (`undefined`, o un hueco de la lista) tampoco es un control
  for (let i = 0; i < rule.adds.length; i++) {
    if (!WR().ADDS.includes(rule.adds[i])) return `«${rule.adds[i]}» no es un control: tiene que ser ${WR().ADDS.join(', ')}`;
  }
  if (rule.topic === 'size') {
    const p = rule.params;
    if (!isObject(p) || !Number.isInteger(p.maxFiles) || p.maxFiles < 1) return 'el tema size lleva { maxFiles } con un entero mayor o igual que 1';
  }
  if (rule.topic === 'folder') {
    if (!Array.isArray(rule.params) || !rule.params.length) return 'el tema folder lleva una lista no vacía de { repo, glob }';
    for (const p of rule.params) { const roto = T.carpetaRota(p); if (roto) return roto; }
  }
  return null;
}

/** Una corrida medida: `{ disparo, sinLeer, noMira }`. */
function medirCorrida(cambio, { rule, detectores, porLineas, params, faltan }) {
  let sinLeer = false;
  // un detector que lee el repo no tiene carpeta acá: lo que no pudo mirar no marca, prende «sin leer»
  const detectors = detectores.map((d) => (d.kind !== 'read' ? d : { ...d, match: (rel, ctx) => {
    const r = d.match(rel, ctx);
    if (r && (r.noPude || r.sinMedir)) { sinLeer = true; return null; }
    return r;
  } }));
  const carpetas = rule.topic === 'folder' && Array.isArray(rule.params) ? rule.params : [];
  const files = [];
  const lines = [];
  const sinDetector = [];
  let juzgable = false;
  for (const repo of cambio.repos) {
    if (repo.sinLeer) sinLeer = true;
    // `detect` compara el repo de cada archivo con el de cada entrada de la regla tal como está escrito: el archivo va
    // con el nombre de cada entrada que nombra a su repo, así ninguna queda sin mirarlo
    const nombres = [...new Set(carpetas.filter((p) => p && nombraAl(p.repo, repo)).map((p) => p.repo))];
    if (!nombres.length) nombres.push(repo.nombre);
    for (const p of repo.partes) {
      for (const nombre of nombres) files.push({ repo: nombre, file: p.ruta, borrada: p.borrada });
      const t = terminacion(p.ruta);
      if (faltan.has(t) && !T.esDePrueba(p.ruta)) sinDetector.push({ repo: repo.nombre, file: p.ruta, t });
      if (rule.topic === 'screen' && !T.esDePrueba(p.ruta) && puedeSerPantalla(p.ruta)) juzgable = true;
      if (p.binario) continue;
      if (p.parche !== null) for (const l of renglonesDelParche(p.parche)) for (const nombre of nombres) lines.push({ repo: nombre, file: p.ruta, ...l });
      if (!p.completo && porLineas.some((d) => aplica(d, p.ruta))) sinLeer = true;
    }
  }
  const r = T.detect({ files, lines, catalog: { detectors }, params });
  const delTema = r.hits.filter((h) => h.topic === rule.topic);
  const disparo = delTema.length > 0;
  // un archivo que el tema marcó (por su ruta, por ejemplo) no se dice como «no mira»
  const marcados = new Set(delTema.map((h) => `${h.repo}\0${h.file}`));
  const noMira = new Set(sinDetector.filter((x) => !marcados.has(`${x.repo}\0${x.file}`)).map((x) => `${x.repo}\0${x.t}`));
  // sin la carpeta, pantalla no lee las carpetas que declara cada repo: lo que habría tomado con alguna (código, estilos,
  // páginas, documentos de una carpeta de páginas) no se pudo juzgar
  if (!disparo && juzgable) sinLeer = true;
  return { disparo, sinLeer, noMira };
}

function preview({ rule, runs: corridas, modes, now = new Date(), packsDir, catalog } = {}) {
  if (isObject(corridas) && corridas.medido === false) return { medido: false, motivo: String(corridas.motivo || 'no se pudieron leer las ejecuciones') };
  const lista = Array.isArray(corridas) ? corridas : isObject(corridas) && Array.isArray(corridas.runs) ? corridas.runs : null;
  if (!lista) return { medido: false, motivo: 'no hay ejecuciones que leer' };
  if (!isObject(rule) || typeof rule.topic !== 'string') return { medido: false, motivo: 'la regla no dice su tema' };
  if (rule.topic === 'declared') return { medido: false, motivo: 'el tema «declared» lo marca la historia, no el código: la vista previa no lo mide' };
  // un borrador a medio escribir no dispara en ninguna corrida: ese cero no sería una medición
  const rota = reglaRota(rule);
  if (rota) return { medido: false, motivo: `la regla está incompleta o rota: ${rota}` };
  // lo que el lector del buzón no pudo leer no está en ninguna cuenta (no se sabe si cae en la ventana): se dice aparte,
  // también cuando no se pudo medir nada, que es donde más importa
  const cuenta = (v) => (Number.isInteger(v) && v > 0 ? v : 0);
  const crudo = isObject(corridas) && isObject(corridas.sinLeer) ? corridas.sinLeer : {};
  const sinLeer = { volcados: cuenta(crudo.volcados), carpetas: cuenta(crudo.carpetas) };
  const noMedido = (motivo) => (sinLeer.volcados || sinLeer.carpetas
    ? { medido: false, motivo: `${motivo}; ${fraseSinLeer(sinLeer)}`, sinLeer }
    : { medido: false, motivo });
  const hasta = new Date(now).toISOString();
  const desde = new Date(Date.parse(hasta) - DIAS * DIA_MS).toISOString();
  const enVentana = lista.filter((x) => x && typeof x.inicio === 'string' && x.inicio >= desde && x.inicio <= hasta);
  if (!enVentana.length) return noMedido(`no hubo ninguna ejecución en los últimos ${DIAS} días: no hay con qué medir la regla`);
  // el catálogo con las terminaciones de lo que tocaron las corridas: los detectores del tema y lo que no mira
  const exts = new Set();
  for (const x of enVentana) if (x.cambio && x.cambio.medido) for (const r of x.cambio.repos) for (const p of r.partes) { const t = terminacion(p.ruta); if (t) exts.add(t); }
  const cat = catalog || T.catalog({ extensions: [...exts], packsDir });
  const fila = cat.topics.find((t) => t.id === rule.topic);
  if (!fila) return { medido: false, motivo: `el tema «${rule.topic}» no existe` };
  const detectores = cat.detectors.filter((d) => d.topic === rule.topic);
  const ctx = {
    rule, detectores,
    porLineas: detectores.filter((d) => d.kind === 'pattern' || d.kind === 'signal'),
    params: rule.topic === 'size' ? { size: rule.params } : rule.topic === 'folder' ? { folder: rule.params } : {},
    faltan: new Set(fila.kind === 'content' ? fila.missing || [] : []),
  };
  const modos = Array.isArray(modes) ? modes : isObject(modes) && Array.isArray(modes.all) ? modes.all : [];
  const adds = Array.isArray(rule.adds) ? rule.adds : [];
  const n = { total: 0, disparo: 0, sinModo: 0, fueraDeModo: 0, yaLosTenia: 0, noAplica: 0, noMedidas: 0 };
  const noMira = new Map();
  for (const x of enVentana) {
    if (!x.cambio || !x.cambio.medido) { n.noMedidas += 1; continue; }
    const m = medirCorrida(x.cambio, ctx);
    if (!m.disparo && m.sinLeer) { n.noMedidas += 1; continue; }
    n.total += 1;
    for (const k of m.noMira) noMira.set(k, (noMira.get(k) || 0) + 1);
    if (!m.disparo) continue;
    if (!x.modo) { n.disparo += 1; n.sinModo += 1; continue; }
    if (Array.isArray(rule.modes) && !rule.modes.includes(x.modo)) { n.fueraDeModo += 1; continue; }
    const modo = modos.find((y) => y && y.id === x.modo);
    // un modo registrado que hoy ya no existe: no se sabe si la regla valía
    if (!modo) { n.disparo += 1; n.sinModo += 1; continue; }
    if (seSumaria(adds, modo).length) n.disparo += 1;
    // «ya los tenía» si el modo tenía prendido alguno de los controles de la regla; si lo único que suma es la aprobación
    // del plan y el modo no tiene plan, la regla no aplica
    else if (adds.some((a) => a !== 'human-plan' && prendido(modo, a))) n.yaLosTenia += 1;
    else n.noAplica += 1;
  }
  if (!n.total) return noMedido(`ninguna de las ejecuciones de los últimos ${DIAS} días se pudo medir (${n.noMedidas} sin medir: sin su cambio de git, o con partes que no se pudieron leer)`);
  return {
    medido: true, ventana: { desde, hasta, dias: DIAS }, ...n, sinLeer,
    noMira: [...noMira].map(([k, corridas]) => { const [repo, t] = k.split('\0'); return { repo, terminacion: t, corridas }; })
      .sort((a, b) => (a.repo + a.terminacion < b.repo + b.terminacion ? -1 : 1)),
  };
}

// ── la línea de comandos ───────────────────────────────────────────────────────────────────────────────────────────

const USO = 'uso: node scripts/lib/rule-preview.js --mailbox <carpeta> --rule <regla.json> [--now <fecha>] [--tree <perfil>] [--json]';

const fraseSinLeer = (s) => `${s.volcados} volcado(s) y ${s.carpetas} carpeta(s) de máquina no se pudieron leer`;

function texto(rule, r) {
  if (!r.medido) return `no medido: ${r.motivo}`;
  const lineas = [`La regla «${rule.name || rule.id || rule.topic}» habría sumado controles a ${r.disparo} de ${r.total} ejecuciones de los últimos ${r.ventana.dias} días.`];
  if (r.sinModo) lineas.push(`  ${r.sinModo} de ellas sin modo registrado: no se sabe si la regla valía.`);
  if (r.fueraDeModo) lineas.push(`  ${r.fueraDeModo} habrían disparado en un modo donde la regla no vale.`);
  if (r.yaLosTenia) lineas.push(`  ${r.yaLosTenia} ya tenían los controles que suma la regla.`);
  if (r.noAplica) lineas.push(`  ${r.noAplica} no aplican: el modo no tiene el plan que la regla haría aprobar.`);
  if (r.noMedidas) lineas.push(`  ${r.noMedidas} no se pudieron medir.`);
  if (r.sinLeer && (r.sinLeer.volcados || r.sinLeer.carpetas)) lineas.push(`  ${fraseSinLeer(r.sinLeer)}: no están en ninguna cuenta.`);
  for (const x of r.noMira) lineas.push(`  en ${x.repo} el tema no mira ${x.terminacion} (${x.corridas} ${x.corridas === 1 ? 'ejecución' : 'ejecuciones'}).`);
  return lineas.join('\n');
}

function main(argv, { out = (s) => process.stdout.write(`${s}\n`), err = (s) => process.stderr.write(`${s}\n`) } = {}) {
  const o = { json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') o.json = true;
    else if (['--mailbox', '--rule', '--now', '--tree'].includes(a) && argv[i + 1] !== undefined) o[a.slice(2)] = argv[++i];
    else { err(USO); return 2; }
  }
  if (!o.mailbox || !o.rule || (o.now !== undefined && !Number.isFinite(Date.parse(o.now))) || o.tree === '') { err(USO); return 2; }
  let rule;
  try { rule = JSON.parse(fs.readFileSync(o.rule, 'utf8')); } catch (e) { err(`rule-preview: no pude leer la regla ${o.rule} (${e.code || e.message})`); return 2; }
  if (!isObject(rule) || typeof rule.topic !== 'string') { err(`rule-preview: ${o.rule} no es una regla (le falta «topic»)`); return 2; }
  const now = o.now ? new Date(o.now) : new Date();
  // con los modos sin leer, «ya lo tenía» y «fuera de modo» saldrían de los de fábrica: no se mide
  const leidos = require('./work-modes.js').readModes({ tree: path.resolve(o.tree || ROOT) });
  const desde = new Date(now.getTime() - DIAS * DIA_MS).toISOString();
  let r;
  // el archivo o la sección sin leer dejan los de fábrica en lugar de los de la organización; un modo roto suelto cae
  // solo y se avisa
  const sinSeccion = leidos.problems.filter((p) => p.startsWith('team-repos.json'));
  for (const p of leidos.problems.filter((x) => !sinSeccion.includes(x))) err(`rule-preview: aviso: ${p}`);
  if (sinSeccion.length) r = { medido: false, motivo: `no se pudieron leer los modos de la organización: ${sinSeccion.join('; ')}` };
  else {
    try { r = preview({ rule, runs: corridasDelBuzon(path.resolve(o.mailbox), { desde }), modes: leidos.all, now }); } catch (e) {
      r = { medido: false, motivo: String((e && e.message) || e).split('\n')[0] };
    }
  }
  out(o.json ? JSON.stringify(r, null, 2) : texto(rule, r));
  return r.medido ? 0 : 3;
}

module.exports = { DIAS, preview, corridasDelBuzon, renglonesDelParche, texto, main };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
