#!/usr/bin/env node
'use strict';
/**
 * daily-control-changes.js — el parte del día: qué entró a main que cambia un control, y si lo cubre una constancia.
 *
 * Sale de git y de los clicks del dueño en esta máquina (`owner-approvals/`); no escribe en la carpeta de estado. Sin
 * período, el día de ayer; los lunes suma los clicks de la semana que terminó el domingo y los clicks por entrada. Los días
 * son UTC. Lo que no se pudo leer sale «no medido», nunca 0.
 *   · Es un control el archivo que da `archivosDeControles` (topics.js: el inventario y todo lo que cargan sus guiones), el
 *     de la lista de lo sensible (save-ok.js) o el que nombraba el inventario de antes de esa entrada: así se ve también el
 *     control que la entrada borra. Las dos primeras salen del árbol del repo medido, no de `--ref`.
 *   · Lo cubre una constancia que nombra la ruta con el contenido que entró o con el de la punta del pedido; la de un control
 *     borrado lo nombra como «borrado». Los borrados salen además en su propia lista, firmados o no.
 *   · De cada lista de reglas (un `.json` que es control) dice qué renglón se sumó y en qué lista, firmado o no, con los
 *     mismos nombres que la firma (`jsonDiff` de run-base-controls.sh). Un renglón que cambia adentro sale como sumado. Un
 *     valor suelto que cambia y lo que se saca no salen. Con `--line` no se leen.
 *   · Un commit directo a main sale también, sin número: el parte no puede callar lo que entró sin pedido.
 *   · De cada entrada dice qué formas de las que firma el dueño toca. La lista y el detector son los de signature-forms.js:
 *     acá no hay otra. Los casos del banco se leen como quedaron con esa entrada; los controles y los conectores, del árbol
 *     del repo medido. Sin los casos o los conectores, con un árbol de antes de la entrada o si el detector no pudo, la
 *     forma es «no medido». Una entrada que toca una forma sale aunque no cambie un control. Con `--line` no se miden.
 *   · Los clicks son sólo los de esta máquina.
 *   · Los caminos cortos de los repos del arnés que se abrieron por delegación o se ampliaron sin firma no le mandan aviso
 *     al dueño: el parte dice cuántos fueron y cuáles, de los renglones de adhoc.log de esta máquina. Con `--line` no salen.
 *
 * Uso:
 *   node scripts/metrics/daily-control-changes.js --repo <dir> [--repo <dir>…] [--since AAAA-MM-DD --until AAAA-MM-DD]
 *        [--ref <rama>] [--home <dir>] [--json | --line] [--out <archivo>]
 *   Sin --ref: origin/main si existe, si no main.
 *   `--line`: una sola línea, sólo con números, para el resumen de la mañana (daily-summary.js --extra). Corre en la nube, que
 *   no tiene los clicks: no los nombra. Con un repo sin medir es «?», y un clon sin toda su historia no se mide.
 * Sale 0 si midió (aunque algo sea «no medido»); 2 si un argumento no se entiende o no puede escribir --out.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const { stateDir } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));
const { archivosDeControles } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'topics.js'));
const { esSensible } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'save-ok.js'));
// dónde viven las constancias lo sabe control-change-prints.js, el mismo que lee el freno de la consola: no se repite acá
const { CARPETAS } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'control-change-prints.js'));
const { gitOrThrow: git } = require(path.join(__dirname, '..', 'lib', 'clean-git-env.js'));
const { refDe, nombreDelRepo, leerArchivos, leerAprobaciones, pedidoDelMensaje, iso, dia } = require(path.join(__dirname, 'owner-cost.js'));

const NO_MEDIDO = 'no medido';
const CONSTANCIAS = CARPETAS.map((c) => `${c}/`);
const INVENTARIO = 'scripts/ci/controls-from-base.json';
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

// ── los controles que entraron ──────────────────────────────────────────────────────────────────────────────────────

const esConstancia = (ruta) => CONSTANCIAS.some((c) => ruta.startsWith(c));

/** Las rutas que nombra un inventario de controles, o vacío si no hay o no se lee. */
function rutasDelInventario(texto) {
  const out = new Set();
  let inv;
  try { inv = JSON.parse(texto); } catch (_) { return out; }
  const ruta = (r) => (typeof r === 'string' ? r : r && r.path) || null;
  for (const c of (inv && inv.controls) || []) for (const r of [c.script, ...(c.rules || []).map(ruta)]) if (r) out.add(r);
  return out;
}

/** Lo que cubren las constancias de `ref`: el conjunto de «ruta\0contenido». */
function cubiertoPorConstancias(repo, ref) {
  const archivos = git(repo, ['ls-tree', '-r', '--name-only', ref, '--', ...CONSTANCIAS]).split('\n').filter((x) => x.endsWith('.json'));
  const out = new Set();
  for (const texto of leerArchivos(repo, archivos.map((a) => `${ref}:${a}`)).values()) {
    let c;
    try { c = JSON.parse(texto); } catch (_) { continue; }
    for (const r of (c && c.rules) || []) if (r && r.path && r.blob) out.add(`${r.path}\0${r.blob}`);
  }
  return out;
}

/** Los renglones de un JSON: `listas` («lista: valor» de cada elemento) y `sueltos` (clave → valor). */
function renglonesDe(texto) {
  const canonico = (v) => {
    if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`;
    if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonico(v[k])}`).join(',')}}`;
    return JSON.stringify(v);
  };
  const out = { listas: new Set(), sueltos: new Map() };
  const andar = (v, donde) => {
    if (Array.isArray(v)) for (const x of v) out.listas.add(`${donde || '(raíz)'}: ${canonico(x)}`);
    else if (v && typeof v === 'object' && Object.keys(v).length) for (const k of Object.keys(v)) andar(v[k], donde ? `${donde}.${k}` : k);
    else out.sueltos.set(donde || '(raíz)', JSON.stringify(v));
  };
  andar(JSON.parse(texto), '');
  return out;
}

/** Los renglones que `despues` suma sobre `antes`; null si alguno no se pudo leer como JSON. */
function renglonesSumados(antes, despues) {
  let a; let b;
  try { a = renglonesDe(antes); b = renglonesDe(despues); } catch (_) { return null; }
  return [...[...b.listas].filter((x) => !a.listas.has(x)), ...[...b.sueltos].filter(([k]) => !a.sueltos.has(k)).map(([k, v]) => `${k}: ${v}`)];
}

// se carga recién al medir: un detector que no carga deja las formas «no medido», y el parte sale igual
const detector = () => require(path.join(__dirname, '..', 'lib', 'signature-forms.js'));
const CASOS_DEL_BANCO = 'scripts/controls-bench/cases';

/** Lo que hace falta para medir las formas en `repo`: una función de la entrada y sus controles, `{ formas }` o `{ motivo }`. */
function medidorDeFormas(repo) {
  const medir1 = (commit, controles) => {
    const { detectar, archivosDeCi, leerLista } = detector();
    // los controles y los conectores salen del disco: con uno de antes de la entrada, un control nuevo no se vería
    try { git(repo, ['merge-base', '--is-ancestor', commit, 'HEAD']); } catch (_) { return { formas: null, motivo: 'la copia en el disco es de antes de la entrada: hay que traer main' }; }
    const lista = leerLista();
    const ci = archivosDeCi(repo);
    if (ci.error) return { formas: null, motivo: ci.error };
    // sin los conectores no se sabe cuáles son los archivos de la CI: una forma quedaría sin mirar
    const clases = new Set([...lista.forms, lista.also.publish].flatMap((f) => f.rules).flatMap((r) => [r.ci_files, r.except_ci_files]).filter(Boolean));
    const faltan = [...clases].filter((c) => !(ci[c] || []).length);
    if (faltan.length) return { formas: null, motivo: `los conectores del repo no dicen cuáles son los archivos de la CI (${faltan.join(', ')})` };
    const casos = git(repo, ['ls-tree', '-r', '--name-only', commit, '--', CASOS_DEL_BANCO]).split('\n').filter(Boolean);
    // sin los casos, todo control parecería no tener el suyo
    if (!casos.length) return { formas: null, motivo: 'el repo no trae los casos del banco' };
    const textos = [...leerArchivos(repo, casos.map((c) => `${commit}:${c}`)).values()];
    if (textos.some((x) => typeof x !== 'string')) return { formas: null, motivo: 'no pude leer un caso del banco' };
    const r = detectar({ repo, base: `${commit}^1`, punta: commit, controles, banco: textos.join('\n'), ci });
    return r.estado === 'medido' ? { formas: r.formas, hallazgos: r.hallazgos } : { formas: null, motivo: r.motivo };
  };
  // un detector que se cae no puede llevarse la entrada: sus controles y constancias ya están medidos
  return (commit, controles) => {
    try { return medir1(commit, controles); } catch (e) { return { formas: null, motivo: `el detector falló (${String((e && e.message) || e).split('\n')[0]})` }; }
  };
}

/** Las entradas a `ref` del período (pedidos y commits directos) con los controles que cambió cada una; null sin inventario. */
function entradasConControles(repo, { ref, desde, hasta, renglones = false }) {
  const lista = archivosDeControles(repo);
  if (!lista) return null;
  // en un clon recortado las entradas que faltan se verían como un día sin cambios
  if (git(repo, ['rev-parse', '--is-shallow-repository']).trim() === 'true') throw new Error('el clon no trae toda la historia');
  const nombre = nombreDelRepo(repo);
  const desdeGit = new Date(Date.parse(`${desde}T00:00:00Z`) - 86400000).toISOString();
  const entradas = [];
  const crudo = git(repo, ['-c', 'core.quotepath=false', 'log', '--first-parent', '--diff-merges=first-parent', '--raw', '--no-abbrev', '--no-renames', '--root',
    `--since=${desdeGit}`, '--format=%x1e%H%x1f%cI%x1f%s%x1f%b%x1f', ref]);
  for (const bloque of crudo.split('\x1e').slice(1)) {
    const [sha, cuando, asunto, cuerpo, crudos] = bloque.split('\x1f');
    const d = dia(cuando);
    if (d < desde || d > hasta) continue;
    const pr = pedidoDelMensaje(asunto);
    // el título del pedido: una plataforma lo deja abajo del «Merge pull request»; otra, en el mismo renglón
    const titulo = (pr && cuerpo.trim().split('\n')[0]) || asunto;
    const cambios = crudos.split('\n').map((l) => /^:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) (\w)\t(.+)$/.exec(l)).filter(Boolean)
      // la constancia de un control que se borra lleva «borrado» en lugar del contenido (run-base-controls.sh)
      .map((m) => ({ blob: m[2] === 'D' ? 'borrado' : m[1], borrado: m[2] === 'D', nuevo: m[2] === 'A', ruta: m[3] }));
    entradas.push({ repo: nombre, numero: pr ? pr.numero : null, commit: sha, entro: iso(cuando), titulo, cambios });
  }
  const antes = leerArchivos(repo, entradas.map((e) => `${e.commit}^1:${INVENTARIO}`));
  const cubierto = cubiertoPorConstancias(repo, ref);
  const cubre = (ruta, blob) => cubierto.has(`${ruta}\0${blob}`);
  // lo firmado es la punta del pedido: al juntarse con otro cambio de main, el archivo queda con un contenido nuevo
  const enLaPunta = (e, ruta) => {
    if (!e.numero) return null;
    try { return git(repo, ['rev-parse', '--verify', '--quiet', `${e.commit}^2:${ruta}`]).trim(); } catch (_) { return null; }
  };
  const formasDe = renglones ? medidorDeFormas(repo) : null;
  for (const e of entradas) {
    const deAntes = rutasDelInventario(antes.get(`${e.commit}^1:${INVENTARIO}`));
    const controles = e.cambios.filter((c) => !esConstancia(c.ruta) && (lista.has(c.ruta) || deAntes.has(c.ruta) || esSensible(c.ruta)));
    const firmado = (c) => cubre(c.ruta, c.blob) || cubre(c.ruta, enLaPunta(e, c.ruta));
    e.con_constancia = controles.filter(firmado).map((c) => c.ruta);
    e.sin_constancia = controles.map((c) => c.ruta).filter((x) => !e.con_constancia.includes(x));
    e.borrados = controles.filter((c) => c.borrado).map((c) => c.ruta);
    e.solo_constancia = e.cambios.length > 0 && e.cambios.every((c) => esConstancia(c.ruta));
    delete e.cambios;
    if (!renglones) continue;
    const conElla = rutasDelInventario(leerArchivos(repo, [`${e.commit}:${INVENTARIO}`]).get(`${e.commit}:${INVENTARIO}`));
    Object.assign(e, formasDe(e.commit, new Set([...lista, ...deAntes, ...conElla])));
    const listas = controles.filter((c) => !c.borrado && c.ruta.endsWith('.json'));
    const textos = leerArchivos(repo, listas.flatMap((c) => [`${e.commit}^1:${c.ruta}`, `${e.commit}:${c.ruta}`]));
    e.sumas = listas.map((c) => {
      const antesDe = c.nuevo ? '{}' : textos.get(`${e.commit}^1:${c.ruta}`);
      const despues = textos.get(`${e.commit}:${c.ruta}`);
      // sin el texto de antes, un archivo que no es nuevo saldría entero como sumado
      const leido = typeof antesDe === 'string' && typeof despues === 'string';
      return { ruta: c.ruta, renglones: leido ? renglonesSumados(antesDe, despues) : null };
    }).filter((x) => x.renglones === null || x.renglones.length);
  }
  return entradas.sort((x, y) => (x.entro < y.entro ? -1 : x.entro > y.entro ? 1 : 0));
}

/** Los clicks del dueño en esta máquina por tipo de firma: `{ total, por_tipo }`, o null si el registro no se leyó. */
function clicksPorTipo(aprob, desde, hasta) {
  if (aprob.estado !== 'ok') return null;
  const out = { total: 0, por_tipo: {} };
  for (const x of aprob.filas) {
    const d = x.tipo === 'click' ? dia(x.ts) : null;
    if (!d || d < desde || d > hasta) continue;
    const m = / \(firma ([\w:.-]+)/.exec(String(x.pregunta || ''));
    const tipo = m ? m[1] : 'sin tipo';
    out.total++;
    out.por_tipo[tipo] = (out.por_tipo[tipo] || 0) + 1;
  }
  return out;
}

/**
 * Los caminos cortos de los repos del arnés abiertos por delegación o ampliados sin firma, que no le mandaron aviso al
 * dueño (T-2200): sus renglones `ADHOC_NOTICE_LOGGED` de adhoc.log en esta máquina. `{ total, cuales: [{ destino, que,
 * reason }] }`, o null si el registro no se leyó.
 */
function caminosSinAviso(archivo, desde, hasta) {
  let texto;
  try { texto = fs.readFileSync(archivo, 'utf8'); } catch (_) { return null; }
  const cuales = [];
  for (const l of texto.split('\n')) {
    let r;
    try { r = JSON.parse(l); } catch (_) { continue; }
    if (!r || r.kind !== 'ADHOC_NOTICE_LOGGED' || typeof r.ts !== 'string' || Number.isNaN(Date.parse(r.ts))) continue;
    const d = dia(r.ts);
    if (d < desde || d > hasta) continue;
    cuales.push({ destino: String(r.destino || ''), que: r.que === 'sumo' ? 'sumo' : 'abrio', reason: String(r.reason || '') });
  }
  return { total: cuales.length, cuales };
}

const masDias = (fecha, n) => new Date(Date.parse(`${fecha}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** El parte de `desde` a `hasta`; con `semana` (`{ desde, hasta }`), también los clicks y las entradas de esa semana. */
function parte({ repos, desde, hasta, semana = null, renglones = true, home = os.homedir(), ref = null } = {}) {
  const aprob = leerAprobaciones(path.join(stateDir(home), 'owner-approvals'));
  const sinMedir = new Map();
  const leer = (p) => {
    const out = [];
    for (const repo of repos || []) {
      const r = refDe(repo, ref);
      if (!r) { sinMedir.set(path.basename(repo), `no encontré ${ref || 'origin/main ni main'}`); continue; }
      try {
        const e = entradasConControles(repo, { ref: r, ...p });
        if (e) out.push(...e); else sinMedir.set(path.basename(repo), `no tiene ${INVENTARIO}`);
      } catch (e) { sinMedir.set(path.basename(repo), `no pude leerlo (${String((e && e.message) || e).split('\n')[0]})`); }
    }
    return out;
  };
  const entradas = leer({ desde, hasta, renglones });
  let sem = null;
  if (semana) {
    const cuantas = leer(semana).length;
    const clicks = clicksPorTipo(aprob, semana.desde, semana.hasta);
    // con un repo sin medir, las entradas son menos que las de verdad: la razón no se da
    sem = { ...semana, entradas: cuantas, clicks, clicks_por_entrada: clicks && cuantas && !sinMedir.size ? Math.round((clicks.total / cuantas) * 100) / 100 : null };
  }
  return { desde, hasta, entradas, clicks: clicksPorTipo(aprob, desde, hasta), caminos_sin_aviso: caminosSinAviso(path.join(stateDir(home), 'adhoc.log'), desde, hasta),
    semana: sem, repos_sin_medir: [...sinMedir].map(([repo, motivo]) => ({ repo, motivo })) };
}

// ── el texto ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const cel = (v) => (v === null || v === undefined ? NO_MEDIDO : String(v));

function porTipo(c) {
  if (c === null) return NO_MEDIDO;
  const detalle = Object.entries(c.por_tipo).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join(', ');
  return detalle ? `${c.total} (${detalle})` : String(c.total);
}

const MAX_RENGLONES = 20;
const quien = (e) => (e.numero ? `#${e.numero}` : `${e.commit.slice(0, 9)} (sin pedido)`);
/** Un renglón de una lista, sin caracteres de control y con un largo que se puede leer. */
const enUnRenglon = (x) => { const y = x.replace(/\p{C}/gu, ' '); return y.length > 300 ? `${y.slice(0, 300)}…` : y; };

/** Cuántos caminos cortos fueron sin aviso y cuáles: la sesión, si se abrió o se amplió, y el motivo. */
const MAX_CAMINOS = 10;
function sinAviso(c) {
  if (c === null || c === undefined) return NO_MEDIDO;
  if (!c.total) return '0';
  const uno = (x) => enUnRenglon(`sesión ${x.destino} (${x.que === 'sumo' ? 'ampliado' : 'abierto'}): «${x.reason.slice(0, 80)}»`);
  const mas = c.cuales.length > MAX_CAMINOS ? `; y ${c.cuales.length - MAX_CAMINOS} más` : '';
  return `${c.total} (${c.cuales.slice(0, MAX_CAMINOS).map(uno).join('; ')}${mas})`;
}

/** Las formas de una entrada para la tabla: los números de la lista, «—» si no toca ninguna. */
const susFormas = (e) => (Array.isArray(e.formas) ? e.formas.map((f) => (f === 'publish' ? 'publicar' : f)).join(', ') || '—' : NO_MEDIDO);

/** Qué dice cada forma que aparece en `entradas`, y por qué no se midió la que falta. */
function detalleDeFormas(entradas) {
  const vistas = new Set(entradas.flatMap((e) => e.formas || []));
  // sin la lista no hay textos, pero el parte sale igual
  let lista = { forms: [], also: { publish: { text: 'no pude leer la lista de las formas' } } };
  try {
    if (vistas.size) lista = detector().leerLista();
  } catch (_) { /* quedan los números de la tabla */ }
  const l = lista.forms.filter((f) => vistas.has(f.id)).map((f) => `- ${f.id}: ${f.text}.`);
  if (vistas.has('publish')) l.push(`- publicar: ${lista.also.publish.text}.`);
  const motivos = new Set(entradas.filter((e) => !Array.isArray(e.formas)).map((e) => `- ${NO_MEDIDO} en ${e.repo}: ${e.motivo || 'no se pidió'}.`));
  return [...l, ...motivos];
}

function textoDelParte(m) {
  const cambia = (e) => e.con_constancia.length || e.sin_constancia.length;
  const conControl = m.entradas.filter(cambia);
  const tocan = m.entradas.filter((e) => cambia(e) || (e.formas || []).length);
  const sin = tocan.filter((e) => e.sin_constancia.length);
  // sin ninguna entrada leída y con un repo que falló, un 0 sería mentira
  const n = (x) => (m.entradas.length || !m.repos_sin_medir.length ? String(x) : NO_MEDIDO);
  const l = [`# Controles que entraron a main — ${m.desde === m.hasta ? m.desde : `${m.desde} a ${m.hasta}`}`, ''];
  l.push(`- Entradas a main: ${n(m.entradas.length)}. Traen sólo constancias: ${n(m.entradas.filter((e) => e.solo_constancia).length)}.`);
  l.push(`- Cambian un control: ${n(conControl.length)}. Con algo sin constancia: ${n(sin.length)}.`);
  const sinForma = m.entradas.filter((e) => !Array.isArray(e.formas)).length;
  const conForma = m.entradas.filter((e) => (e.formas || []).length).length;
  l.push(`- Tocan una forma que firma el dueño: ${sinForma && sinForma === m.entradas.length ? NO_MEDIDO : n(conForma)}.${sinForma && sinForma < m.entradas.length ? ` Sin medir: ${sinForma}.` : ''}`);
  l.push(`- Clicks del dueño en esta máquina: ${porTipo(m.clicks)}.`);
  l.push(`- Caminos cortos del arnés abiertos o ampliados sin aviso al dueño, en esta máquina: ${sinAviso(m.caminos_sin_aviso)}.`);
  if (m.semana) l.push(`- Semana del ${m.semana.desde} al ${m.semana.hasta}: clicks ${porTipo(m.semana.clicks)}; entradas ${m.semana.entradas}; clicks por entrada ${cel(m.semana.clicks_por_entrada)}.`);
  for (const r of m.repos_sin_medir) l.push(`- Repo sin medir: ${r.repo} (${r.motivo}).`);
  if (tocan.length) l.push('', '| Entrada | Repo | Qué trae | Formas | Con constancia | Sin constancia | Borrados |', '|---|---|---|---|---|---|---|');
  const corta = (rutas) => (rutas.length ? `${rutas.length}: ${rutas.slice(0, 3).map((x) => x.split('/').pop()).join(', ')}${rutas.length > 3 ? '…' : ''}` : '—');
  for (const e of [...sin, ...tocan.filter((x) => !sin.includes(x))]) {
    l.push(`| ${quien(e)} | ${e.repo} | ${e.titulo.replace(/\|/g, '/')} | ${susFormas(e)} | ${corta(e.con_constancia)} | ${corta(e.sin_constancia)} | ${corta(e.borrados)} |`);
  }
  const detalle = detalleDeFormas(m.entradas);
  if (detalle.length) l.push('', '## Las formas', '', ...detalle);
  const conSumas = tocan.filter((e) => (e.sumas || []).length);
  if (conSumas.length) l.push('', '## Qué renglón se sumó a qué lista');
  for (const e of conSumas) for (const x of e.sumas) {
    const firma = e.con_constancia.includes(x.ruta) ? 'con constancia' : 'sin constancia';
    const todos = x.renglones || [];
    l.push('', `${quien(e)} · ${e.repo} · ${x.ruta} (${firma}): ${x.renglones === null ? NO_MEDIDO : `${todos.length} suma(s)`}`, '');
    for (const y of todos.slice(0, MAX_RENGLONES)) l.push(`    + ${enUnRenglon(y)}`);
    if (todos.length > MAX_RENGLONES) l.push(`    … y ${todos.length - MAX_RENGLONES} más (--json los trae todos)`);
  }
  return `${l.join('\n')}\n`;
}

/** La línea del resumen de la mañana. Su forma la exige daily-summary.js (FORMAS_EXTRA). */
function lineaDelParte(m) {
  if (m.repos_sin_medir.length) return 'Controles que cambiaron en main: ?\n';
  const cuantas = (f) => m.entradas.filter(f).length;
  const dia1 = m.desde === m.hasta ? ` (${m.desde})` : '';
  return `Controles que cambiaron en main${dia1}: ${cuantas((e) => e.con_constancia.length || e.sin_constancia.length)} entrada(s) · con algo sin firmar ${cuantas((e) => e.sin_constancia.length)} · con borrados ${cuantas((e) => e.borrados.length)}\n`;
}

// ── la línea de comandos ─────────────────────────────────────────────────────────────────────────────────────────────

function parseArgs(argv, hoy = new Date().toISOString().slice(0, 10)) {
  const a = { repos: [], json: false, line: false, home: os.homedir(), ref: null, out: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => { const x = argv[++i]; if (x === undefined) throw new Error(`a ${k} le falta el valor`); return x; };
    if (k === '--repo') a.repos.push(path.resolve(v()));
    else if (k === '--since') a.desde = v();
    else if (k === '--until') a.hasta = v();
    else if (k === '--home') a.home = path.resolve(v());
    else if (k === '--ref') a.ref = v();
    else if (k === '--out') a.out = path.resolve(v());
    else if (k === '--json') a.json = true;
    else if (k === '--line') a.line = true;
    else if (k === '--help' || k === '-h') a.help = true;
    else throw new Error(`no entiendo «${k}»`);
  }
  if (!a.desde && !a.hasta) {
    a.desde = masDias(hoy, -1);
    a.hasta = a.desde;
    // el parte del lunes cierra la semana que terminó ayer
    if (!a.line && new Date(`${hoy}T00:00:00Z`).getUTCDay() === 1) a.semana = { desde: masDias(hoy, -7), hasta: a.hasta };
  }
  if (!a.desde || !a.hasta) throw new Error('--since y --until van juntos');
  for (const [n, x] of [['--since', a.desde], ['--until', a.hasta]]) if (!FECHA.test(x)) throw new Error(`${n} va como AAAA-MM-DD, no «${x}»`);
  if (!a.help && !a.repos.length) throw new Error('falta al menos un --repo');
  if (a.line && a.json) throw new Error('--line va sin --json');
  return a;
}

function main(argv) {
  let a;
  try { a = parseArgs(argv); } catch (e) {
    process.stderr.write(`daily-control-changes: ${e.message}\n`);
    return 2;
  }
  if (a.help) { process.stdout.write(fs.readFileSync(__filename, 'utf8').split('*/')[0]); return 0; }
  const m = parte({ repos: a.repos, desde: a.desde, hasta: a.hasta, semana: a.semana, renglones: !a.line, home: a.home, ref: a.ref });
  const salida = a.json ? `${JSON.stringify(m, null, 2)}\n` : (a.line ? lineaDelParte : textoDelParte)(m);
  if (a.out) {
    try { fs.writeFileSync(a.out, salida); } catch (e) {
      process.stderr.write(`daily-control-changes: no pude escribir ${a.out} (${e.code || e.message})\n`);
      return 2;
    }
  } else process.stdout.write(salida);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { parte, textoDelParte, parseArgs };
