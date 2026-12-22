#!/usr/bin/env node
'use strict';
/**
 * owner-cost.js — lo que le costó al dueño cada pedido que entró a main: cuántas firmas y clicks suyos llevó, cuántos
 * minutos se lo esperó y si después se revirtió.
 *
 * Sale de lo que ya se registra; no escribe nada en la carpeta de estado:
 *   · git de cada repo medido: los merges de pedidos en main (el número y la rama salen del mensaje del merge, el de
 *     de cada plataforma), las constancias de cambio de control que agregó cada pedido
 *     (las carpetas que nombra control-change-prints.js, campo `by`) y las reversiones (un commit posterior con «This reverts commit
 *     <sha>» sobre el merge o sobre un commit del pedido). Límite: un merge que corrige o deshace a mano, sin ese
 *     mensaje, no se ve.
 *   · `signatures.jsonl` (scripts/lib/signature-log.js): las firmas.
 *   · `owner-approvals/<sesión>.jsonl` (scripts/lib/owner-approvals.js): los clicks del dueño en el cuadro de opciones y
 *     sus «aprobado» escritos.
 *   · `owner-window/*.consumido-<ms>`: cuándo se abrió y cuándo se consumió la ventana de una firma en la terminal.
 *   · la conversación de la sesión (`<carpeta de Claude Code>/projects/*\/<sesión>.jsonl`): cuándo salió el cuadro que el
 *     dueño contestó con un click.
 *   · `gates.log`: en qué carpeta trabajaba cada sesión, para saber de qué pedido es cada firma.
 *
 * QUÉ CUENTA COMO FIRMA DEL DUEÑO: un renglón del registro de firmas que no es delegado y cuya vía es una persona
 * (`window`, `terminal`, `click`, `message`, `command`), que no se desvió a la coordinadora (`routed`) y cuyo
 * firmante (`signer`) es el dueño (`--owner`, por defecto el usuario del sistema), más cada constancia de cambio de control firmada por el dueño
 * (`by: "dueño"`). Una firma con vía de persona sin firmante no se atribuye a nadie. NO cuentan: las de la coordinadora (`delegation`, `review`), las de trámite del arnés (`automatic`)
 * ni lo hecho y avisado (`notified`); se informan aparte. El renglón `control-change` del registro no se suma: esa firma
 * ya está en su constancia. Un click del dueño es una respuesta suya en el cuadro de opciones que el arnés anotó como
 * aprobación; un click que firma cuenta como firma y como click.
 *
 * DE QUÉ PEDIDO ES CADA FIRMA O CLICK: de la carpeta donde trabajaba su sesión en ese momento (el último renglón de
 * gates.log de esa sesión hasta esa hora). Una carpeta `<repo>--wt-<x>` es la rama `wt/<x>` de `<repo>`
 * (scripts/tools/tycon-worktree.sh); el pedido es el primero de esa rama que entró a main después. Lo que no se puede
 * atribuir (la sesión no dejó rastro, trabajaba en la carpeta principal o la rama no entró en el período) va en
 * «sin pedido», con el motivo.
 *
 * LA ESPERA: un click, desde que salió el cuadro hasta la respuesta; una firma en la terminal, desde que se abrió su
 * ventana hasta que se consumió. Un «aprobado» escrito no tiene hora de pregunta: su espera no se mide.
 *
 * «NO MEDIDO» NUNCA ES 0: un registro que falta, o un pedido en cuya rama no trabajó ninguna sesión de esta máquina,
 * sale `null` con el motivo. Una espera que no se pudo medir no suma: se cuenta en `esperas_sin_medir`.
 *
 * Uso:
 *   node scripts/metrics/owner-cost.js --repo <dir> [--repo <dir>…] [--month AAAA-MM | --since AAAA-MM-DD --until AAAA-MM-DD]
 *        [--ref <rama>] [--home <dir>] [--owner <usuario>] [--json] [--out <archivo>]
 *   Sin período: el mes en curso. Sin --ref: origin/main si existe, si no main.
 *
 * EL PARTE DEL DÍA (`--controls`): qué entró a main que cambia un control, y si lo cubre una constancia. Sin período, el
 * día de ayer; los lunes suma los clicks de la semana que terminó el domingo y los clicks por entrada. Los días son UTC.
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
 *   node scripts/metrics/owner-cost.js --controls --repo <dir> [--since AAAA-MM-DD --until AAAA-MM-DD] [--json | --line] [--out <archivo>]
 *   `--line`: una sola línea, sólo con números, para el resumen de la mañana (daily-summary.js --extra). Corre en la nube, que
 *   no tiene los clicks: no los nombra. Con un repo sin medir es «?», y un clon sin toda su historia no se mide.
 * Sale 0 si midió (aunque algo sea «no medido»); 2 si un argumento no se entiende o no puede escribir --out.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const LIB = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
const { stateDir } = require(path.join(LIB, 'state-dir.js'));
const { transcriptIndex } = require(path.join(__dirname, '..', 'lib', 'session-model.js'));

const NO_MEDIDO = 'no medido';
const VIAS_DEL_DUENO = new Set(['window', 'terminal', 'click', 'message', 'command']);
const VIAS_DELEGADAS = new Set(['delegation', 'review']);
// dónde viven las constancias lo sabe control-change-prints.js, el mismo que lee el freno de la consola: no se repite acá
const { CARPETAS: CARPETAS_DE_CONSTANCIAS } = require(path.join(LIB, 'control-change-prints.js'));
const CONSTANCIAS = CARPETAS_DE_CONSTANCIAS.map((c) => `${c}/`);
const INVENTARIO = 'scripts/ci/controls-from-base.json';
const DUENO = 'dueño';
// la firma y su ventana se escriben con segundos de diferencia; dos minutos alcanzan y no juntan firmas distintas
const MARGEN_VENTANA_MS = 2 * 60 * 1000;
const MAX_CONVERSACION = 256 * 1024 * 1024;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const MES = /^\d{4}-\d{2}$/;
const MOTIVOS = Object.freeze({
  'sin-rastro': 'la sesión no dejó rastro en gates.log antes de esa hora',
  'carpeta-principal': 'la sesión trabajaba fuera de una carpeta de trabajo (la principal u otra)',
  'rama-sin-pedido': 'la rama no entró a main en el período, o es de un repo que no se midió',
});

// ── lo que dice un merge y una carpeta ─────────────────────────────────────────────────────────────────────────────

/** `{ numero, rama }` del mensaje de un merge de pedido (en las formas que escribe cada plataforma), o null si no es uno. */
function pedidoDelMensaje(asunto) {
  const s = String(asunto || '');
  let m = /^Merge pull request #?(\d+) from (\S+) into \S+/.exec(s);
  if (m) return { numero: Number(m[1]), rama: m[2] };
  m = /^Merge pull request #(\d+) from [^/\s]+\/(\S+)/.exec(s);
  if (m) return { numero: Number(m[1]), rama: m[2] };
  m = /^Merged PR (\d+):/.exec(s);
  if (m) return { numero: Number(m[1]), rama: null };
  return null;
}

/** `{ repo, rama }` de una carpeta de trabajo `<repo>--wt-<x>`, o null si no es una. */
function ramaDeLaCarpeta(carpeta) {
  const base = String(carpeta || '').split(/[\\/]/).filter(Boolean).pop() || '';
  const m = /^(.+?)--wt-(.+)$/.exec(base);
  return m ? { repo: m[1], rama: `wt/${m[2]}`, slug: m[2] } : null;
}

/**
 * ¿La rama del pedido es la de esa carpeta de trabajo? `wt/<slug>` (tycon-worktree.sh), o `<tipo>/<slug>` con o sin
 * un título después (`<tipo>/<id>-<título>` para la carpeta `--wt-<id>`, como nombra el pipeline las ramas de historia).
 */
function ramaCoincide(rama, slug) {
  if (!rama || !slug) return false;
  if (rama === `wt/${slug}`) return true;
  const i = rama.indexOf('/');
  if (i <= 0) return false;
  const resto = rama.slice(i + 1);
  return resto === slug || resto.startsWith(`${slug}-`);
}

// ── git ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

function git(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
}

function refDe(repo, pedida) {
  const candidatas = pedida ? [pedida] : ['origin/main', 'main'];
  for (const r of candidatas) {
    try { git(repo, ['rev-parse', '--verify', '--quiet', `${r}^{commit}`]); return r; } catch (_) { /* la siguiente */ }
  }
  return null;
}

/** El nombre del repo: el de su clon principal, aunque se mida desde una carpeta de trabajo. */
function nombreDelRepo(repo) {
  try {
    const comun = git(repo, ['rev-parse', '--git-common-dir']).trim();
    return path.basename(path.dirname(path.resolve(repo, comun)));
  } catch (_) { return path.basename(path.resolve(repo)); }
}

const iso = (t) => new Date(Date.parse(t)).toISOString();
const dia = (t) => iso(t).slice(0, 10);

/** El contenido de varios `<sha>:<ruta>` en una sola llamada a git: Map de cada pedido a su texto (o null). */
function leerArchivos(repo, pedidosDeArchivos) {
  const out = new Map();
  if (!pedidosDeArchivos.length) return out;
  const crudo = execFileSync('git', ['-C', repo, 'cat-file', '--batch'], { input: `${pedidosDeArchivos.join('\n')}\n`, maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  let i = 0;
  for (const pedido of pedidosDeArchivos) {
    const fin = crudo.indexOf(0x0a, i);
    if (fin < 0) break;
    const cabecera = crudo.slice(i, fin).toString('utf8');
    const m = / blob (\d+)$/.exec(cabecera);
    if (!m) { out.set(pedido, null); i = fin + 1; continue; }
    const largo = Number(m[1]);
    out.set(pedido, crudo.slice(fin + 1, fin + 1 + largo).toString('utf8'));
    i = fin + 1 + largo + 1;
  }
  return out;
}

/**
 * Los pedidos que entraron a `ref` en el período, con sus constancias y si se revirtieron. Pocas llamadas a git por
 * repo, no unas por pedido: un repo con mil pedidos en el mes se mide en segundos.
 */
function pedidosDelRepo(repo, { ref, desde, hasta }) {
  const nombre = nombreDelRepo(repo);
  // un día antes: la fecha de git va con su huso y el filtro fino es por la fecha UTC del merge
  const desdeGit = new Date(Date.parse(`${desde}T00:00:00Z`) - 86400000).toISOString();
  const pedidos = [];
  const porSha = new Map();
  const primerPadre = new Set();
  for (const renglon of git(repo, ['log', '--first-parent', `--since=${desdeGit}`, '--format=%H%x1f%cI%x1f%P%x1f%s', ref]).split('\n')) {
    if (!renglon.trim()) continue;
    const [sha, cuando, padres, asunto] = renglon.split('\x1f');
    primerPadre.add(sha);
    if (padres.split(' ').length < 2) continue;
    const d = dia(cuando);
    if (d < desde || d > hasta) continue;
    const pr = pedidoDelMensaje(asunto);
    if (!pr) continue;
    const p = { repo: nombre, numero: pr.numero, rama: pr.rama, merge: sha, entro: iso(cuando), asunto, constancias_del_dueno: 0, constancias_de_otros: 0, revertido: false, revertido_el: null };
    pedidos.push(p);
    porSha.set(sha, p);
  }
  // las constancias que agregó cada merge, contra su primer padre
  const agregadas = [];
  for (const bloque of git(repo, ['log', '--first-parent', '--diff-merges=first-parent', '--diff-filter=A', '--name-only', '--format=%x1e%H', `--since=${desdeGit}`, ref, '--', ...CONSTANCIAS]).split('\x1e')) {
    const [sha, ...archivos] = bloque.split('\n').map((x) => x.trim()).filter(Boolean);
    if (!sha || !porSha.has(sha)) continue;
    for (const a of archivos) agregadas.push({ p: porSha.get(sha), clave: `${sha}:${a}` });
  }
  const contenidos = leerArchivos(repo, agregadas.map((x) => x.clave));
  for (const { p, clave } of agregadas) {
    let by = null;
    try { by = JSON.parse(contenidos.get(clave)).by; } catch (_) { by = null; }
    if (by === DUENO) p.constancias_del_dueno++; else p.constancias_de_otros++;
  }
  // las reversiones: un commit posterior que dice qué commit deshace; el pedido es el merge que trajo ese commit
  for (const bloque of git(repo, ['log', `--since=${desdeGit}`, '--format=%H%x1f%cI%x1f%B%x1e', ref]).split('\x1e')) {
    const [, cuando, cuerpo] = bloque.replace(/^\n/, '').split('\x1f');
    if (!cuerpo) continue;
    for (const m of cuerpo.matchAll(/This reverts commit ([0-9a-f]{7,40})/g)) {
      let p = null;
      const directo = [...porSha.keys()].find((s) => s.startsWith(m[1]));
      if (directo) p = porSha.get(directo);
      else if (![...primerPadre].some((s) => s.startsWith(m[1]))) {
        // un commit de adentro de un pedido: el merge más viejo de main que lo tiene
        let merges = [];
        try { merges = git(repo, ['log', '--first-parent', '--merges', '--ancestry-path', '--format=%H', `${m[1]}..${ref}`]).split('\n').filter(Boolean); } catch (_) { merges = []; }
        p = merges.length ? porSha.get(merges[merges.length - 1]) || null : null;
      }
      const ts = iso(cuando);
      if (p && ts >= p.entro && (!p.revertido_el || ts.slice(0, 10) < p.revertido_el)) { p.revertido = true; p.revertido_el = ts.slice(0, 10); }
    }
  }
  pedidos.sort((x, y) => (x.entro < y.entro ? -1 : x.entro > y.entro ? 1 : 0));
  return pedidos;
}

// ── los registros de la máquina ───────────────────────────────────────────────────────────────────────────────────────

/** Los renglones JSON de un archivo: `{ estado: 'ok' | 'ausente' | 'ilegible', filas, malas, motivo? }`. */
function leerRenglones(file) {
  let texto;
  try { texto = fs.readFileSync(file, 'utf8'); } catch (e) {
    return e.code === 'ENOENT' ? { estado: 'ausente', filas: [], malas: 0 } : { estado: 'ilegible', filas: [], malas: 0, motivo: e.code || e.message };
  }
  const filas = [];
  let malas = 0;
  for (const l of texto.split('\n')) {
    if (!l.trim()) continue;
    let r;
    try { r = JSON.parse(l); } catch (_) { malas++; continue; }
    if (!r || typeof r !== 'object' || Array.isArray(r) || typeof r.ts !== 'string' || Number.isNaN(Date.parse(r.ts))) { malas++; continue; }
    filas.push(r);
  }
  return { estado: 'ok', filas, malas };
}

function leerAprobaciones(dir) {
  let nombres;
  try { nombres = fs.readdirSync(dir); } catch (e) {
    return e.code === 'ENOENT' ? { estado: 'ausente', filas: [], malas: 0 } : { estado: 'ilegible', filas: [], malas: 0, motivo: e.code || e.message };
  }
  const out = { estado: 'ok', filas: [], malas: 0 };
  for (const n of nombres.filter((x) => x.endsWith('.jsonl')).sort()) {
    const r = leerRenglones(path.join(dir, n));
    out.filas.push(...r.filas);
    out.malas += r.malas;
  }
  return out;
}

/** Las ventanas consumidas: `{ firma, sesion, destino, abierta, consumida }` (milisegundos). */
function leerVentanas(dir) {
  let nombres = [];
  try { nombres = fs.readdirSync(dir); } catch (_) { return []; }
  const out = [];
  for (const n of nombres) {
    const m = /\.json\.consumido-(\d+)$/.exec(n);
    if (!m) continue;
    let d;
    try { d = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch (_) { continue; }
    const abierta = Date.parse(d && d.ts);
    if (!d || Number.isNaN(abierta)) continue;
    out.push({ firma: d.firma, sesion: d.sesion, destino: d.destino, abierta, consumida: Number(m[1]), usada: false });
  }
  return out;
}

/** Por sesión, en qué carpeta trabajaba y desde cuándo, ordenado por hora. */
function carpetasPorSesion(filas) {
  const porSesion = new Map();
  for (const d of filas) {
    const s = d.sessionId || d.session || d.sesion;
    const c = d.repoPath || d.cwd;
    if (typeof s !== 'string' || typeof c !== 'string') continue;
    if (!porSesion.has(s)) porSesion.set(s, []);
    porSesion.get(s).push({ ts: iso(d.ts), carpeta: c });
  }
  for (const l of porSesion.values()) l.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
  return porSesion;
}

/** Cuándo salió el cuadro de cada click: tool_use_id → milisegundos, leyendo la conversación de cada sesión una vez. */
function horasDeLosCuadros(clicks, home) {
  const porSesion = new Map();
  for (const c of clicks) {
    if (typeof c.tool_use_id !== 'string' || !c.tool_use_id) continue;
    if (!porSesion.has(c.sesion)) porSesion.set(c.sesion, new Set());
    porSesion.get(c.sesion).add(c.tool_use_id);
  }
  const horas = new Map();
  if (!porSesion.size) return horas;
  const indice = transcriptIndex({ home });
  for (const [sesion, ids] of porSesion) {
    const file = indice.get(sesion);
    if (!file) continue;
    let texto;
    try {
      if (fs.statSync(file).size > MAX_CONVERSACION) continue;
      texto = fs.readFileSync(file, 'utf8');
    } catch (_) { continue; }
    for (const l of texto.split('\n')) {
      for (const id of ids) {
        if (horas.has(id) || !l.includes(id)) continue;
        let d;
        try { d = JSON.parse(l); } catch (_) { continue; }
        const t = Date.parse(d && d.timestamp);
        if (!Number.isNaN(t)) horas.set(id, t);
      }
    }
  }
  return horas;
}

// ── la medición ──────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * La clase de un renglón del registro de firmas. Es del dueño sólo si la vía es de una persona, no se desvió a la
 * coordinadora y quien firmó es el dueño: la vía sola no alcanza. Sin firmante no se le atribuye a nadie.
 */
function claseDeFirma(f, dueno) {
  // la de trámite viene marcada como delegada en el registro: se mira antes
  if (f.via === 'automatic') return 'tramite';
  // lo desviado a la coordinadora (delegation-routing.js) lo cierra ella, aunque llegue con la vía de un click
  if (f.routed === true) return 'desviada';
  if (f.delegated === true || VIAS_DELEGADAS.has(f.via)) return 'delegada';
  if (f.via === 'notified') return 'avisada';
  if (VIAS_DEL_DUENO.has(f.via)) {
    if (typeof f.signer !== 'string' || !f.signer.trim()) return 'sin_firmante';
    return dueno && f.signer === dueno ? 'dueno' : 'de_otro';
  }
  return 'otra';
}

/** Quién es el dueño en esta máquina: el usuario del sistema, que es el que el arnés anota cuando firma una persona. */
function duenoPorDefecto() {
  try { return os.userInfo().username || null; } catch (_) { return null; }
}

/**
 * La medición entera. `repos`: los repos a medir; `desde`/`hasta`: AAAA-MM-DD, las dos incluidas (por la fecha del
 * merge); `home`: la casa cuyos registros se leen.
 */
function medir({ repos, desde, hasta, home = os.homedir(), ref = null, dueno = duenoPorDefecto() } = {}) {
  const estado = stateDir(home);
  const firmas = leerRenglones(path.join(estado, 'signatures.jsonl'));
  const aprob = leerAprobaciones(path.join(estado, 'owner-approvals'));
  const gates = leerRenglones(path.join(estado, 'gates.log'));
  const ventanas = leerVentanas(path.join(estado, 'owner-window'));
  const carpetas = carpetasPorSesion(gates.filas);

  const pedidos = [];
  const reposSinMedir = [];
  for (const repo of repos || []) {
    const r = refDe(repo, ref);
    if (!r) { reposSinMedir.push({ repo: path.basename(repo), motivo: `no encontré ${ref || 'origin/main ni main'}` }); continue; }
    try { pedidos.push(...pedidosDelRepo(repo, { ref: r, desde, hasta })); } catch (e) {
      reposSinMedir.push({ repo: path.basename(repo), motivo: `git falló (${String((e && e.message) || e).split('\n')[0]})` });
    }
  }
  pedidos.sort((a, b) => (a.entro < b.entro ? -1 : a.entro > b.entro ? 1 : 0));

  // qué ramas tocó alguna sesión de esta máquina
  const carpetasVistas = new Map();
  for (const lista of carpetas.values()) {
    for (const x of lista) {
      const rc = ramaDeLaCarpeta(x.carpeta);
      if (!rc) continue;
      if (!carpetasVistas.has(rc.repo)) carpetasVistas.set(rc.repo, new Set());
      carpetasVistas.get(rc.repo).add(rc.slug);
    }
  }
  const conRastro = (p) => [...(carpetasVistas.get(p.repo) || [])].some((slug) => ramaCoincide(p.rama, slug));

  /** El pedido de una sesión a una hora: `{ pedido }` o `{ motivo }`. */
  function pedidoDe(sesion, ts) {
    const lista = carpetas.get(sesion) || [];
    let ultima = null;
    for (const x of lista) { if (x.ts <= ts) ultima = x; else break; }
    if (!ultima) return { motivo: 'sin-rastro' };
    const rc = ramaDeLaCarpeta(ultima.carpeta);
    if (!rc) return { motivo: 'carpeta-principal' };
    // el primero de esa rama que entró después: una historia con varios pedidos se atribuye al que siguió a la firma
    const p = pedidos.find((x) => x.repo === rc.repo && ramaCoincide(x.rama, rc.slug) && x.entro >= ts);
    return p ? { pedido: p } : { motivo: 'rama-sin-pedido' };
  }

  for (const p of pedidos) {
    p.firmas_por_via = {};
    p.firmas_del_dueno = 0;
    p.clicks_del_dueno = 0;
    p.mensajes_del_dueno = 0;
    p._espera_ms = 0;
    p.esperas_medidas = 0;
    p.esperas_sin_medir = 0;
  }
  const dentro = (ts) => { const d = ts.slice(0, 10); return d >= desde && d <= hasta; };
  const sinPedido = { firmas_del_dueno: 0, clicks_del_dueno: 0, mensajes_del_dueno: 0, motivos: {} };
  const sumarAfuera = (motivo, campo) => {
    sinPedido[campo]++;
    sinPedido.motivos[motivo] = (sinPedido.motivos[motivo] || 0) + 1;
  };
  const totales = { firmas_del_dueno_en_el_periodo: 0, firmas_por_via: {}, firmas_delegadas: 0, firmas_de_tramite: 0, firmas_avisadas: 0, firmas_desviadas: 0, firmas_de_otros: 0, firmas_sin_firmante: 0, firmas_otras: 0 };

  // las firmas
  for (const f of firmas.filas) {
    const ts = iso(f.ts);
    const clase = claseDeFirma(f, dueno);
    if (dentro(ts)) {
      const campo = { delegada: 'firmas_delegadas', tramite: 'firmas_de_tramite', avisada: 'firmas_avisadas', desviada: 'firmas_desviadas', de_otro: 'firmas_de_otros', sin_firmante: 'firmas_sin_firmante', otra: 'firmas_otras' }[clase];
      if (campo) totales[campo]++;
    }
    // la firma de un cambio de control está en su constancia: el renglón no se suma otra vez
    if (clase !== 'dueno' || f.signature === 'control-change') continue;
    if (dentro(ts)) {
      totales.firmas_del_dueno_en_el_periodo++;
      totales.firmas_por_via[f.via] = (totales.firmas_por_via[f.via] || 0) + 1;
    }
    const sesion = f.target || f.ordered_by;
    const a = pedidoDe(sesion, ts);
    if (!a.pedido) { if (dentro(ts)) sumarAfuera(a.motivo, 'firmas_del_dueno'); continue; }
    const p = a.pedido;
    p.firmas_del_dueno++;
    p.firmas_por_via[f.via] = (p.firmas_por_via[f.via] || 0) + 1;
    // la espera de una firma con click o mensaje es la del click: no se cuenta dos veces
    if (f.via === 'click' || f.via === 'message') continue;
    const t = Date.parse(ts);
    let mejor = null;
    for (const v of ventanas) {
      if (v.usada || v.firma !== f.signature || (v.sesion !== sesion && v.destino !== sesion)) continue;
      const dif = Math.abs(v.consumida - t);
      if (dif <= MARGEN_VENTANA_MS && (!mejor || dif < Math.abs(mejor.consumida - t))) mejor = v;
    }
    if (mejor && mejor.consumida >= mejor.abierta) {
      mejor.usada = true;
      p._espera_ms += mejor.consumida - mejor.abierta;
      p.esperas_medidas++;
    } else p.esperas_sin_medir++;
  }

  // los clicks y los «aprobado» escritos
  const clicks = aprob.filas.filter((x) => x.tipo === 'click');
  const cuadros = horasDeLosCuadros(clicks, home);
  for (const x of aprob.filas) {
    if (x.tipo !== 'click' && x.tipo !== 'mensaje') continue;
    const ts = iso(x.ts);
    const campo = x.tipo === 'click' ? 'clicks_del_dueno' : 'mensajes_del_dueno';
    const a = pedidoDe(x.sesion, ts);
    if (!a.pedido) { if (dentro(ts)) sumarAfuera(a.motivo, campo); continue; }
    const p = a.pedido;
    p[campo]++;
    const salio = x.tipo === 'click' ? cuadros.get(x.tool_use_id) : undefined;
    const t = Date.parse(ts);
    if (salio !== undefined && t >= salio) { p._espera_ms += t - salio; p.esperas_medidas++; } else p.esperas_sin_medir++;
  }

  // lo que no se pudo medir sale null, con el motivo
  const sinFirmas = firmas.estado !== 'ok';
  const sinAprob = aprob.estado !== 'ok';
  for (const p of pedidos) {
    const motivos = [];
    p.con_rastro = conRastro(p);
    if (!p.con_rastro) {
      motivos.push(p.rama ? 'ninguna sesión de esta máquina trabajó en su rama' : 'el merge no dice de qué rama vino');
      p.firmas_del_dueno = null; p.firmas_por_via = null; p.clicks_del_dueno = null; p.mensajes_del_dueno = null; p._espera_ms = null;
    } else {
      if (sinFirmas) { motivos.push(`el registro de firmas ${firmas.estado === 'ausente' ? 'no está' : 'no se pudo leer'}`); p.firmas_del_dueno = null; p.firmas_por_via = null; }
      if (sinAprob) { motivos.push(`el registro de clicks ${aprob.estado === 'ausente' ? 'no está' : 'no se pudo leer'}`); p.clicks_del_dueno = null; p.mensajes_del_dueno = null; }
      if (sinFirmas && sinAprob) p._espera_ms = null;
    }
    p.minutos_de_espera = p._espera_ms === null ? null : Math.round(p._espera_ms / 6000) / 10;
    if (p._espera_ms === null) { p.esperas_medidas = null; p.esperas_sin_medir = null; }
    p.no_medido = motivos.length ? motivos.join('; ') : null;
    delete p._espera_ms;
  }

  const suma = (campo) => {
    const medidos = pedidos.filter((p) => p[campo] !== null);
    return medidos.length ? Math.round(medidos.reduce((s, p) => s + p[campo], 0) * 10) / 10 : null;
  };
  Object.assign(totales, {
    pedidos: pedidos.length,
    pedidos_con_rastro: pedidos.filter((p) => p.con_rastro).length,
    firmas_del_dueno: sinFirmas ? null : suma('firmas_del_dueno'),
    constancias_del_dueno: pedidos.reduce((s, p) => s + p.constancias_del_dueno, 0),
    clicks_del_dueno: sinAprob ? null : suma('clicks_del_dueno'),
    mensajes_del_dueno: sinAprob ? null : suma('mensajes_del_dueno'),
    minutos_de_espera: suma('minutos_de_espera'),
    esperas_medidas: suma('esperas_medidas'),
    esperas_sin_medir: suma('esperas_sin_medir'),
    revertidos: pedidos.filter((p) => p.revertido).length,
  });
  if (sinFirmas) totales.firmas_del_dueno_en_el_periodo = null;
  return {
    desde, hasta, pedidos, totales, sin_pedido: sinPedido, repos_sin_medir: reposSinMedir,
    registros: {
      firmas: { estado: firmas.estado, malas: firmas.malas, ...(firmas.motivo ? { motivo: firmas.motivo } : {}) },
      clicks: { estado: aprob.estado, malas: aprob.malas, ...(aprob.motivo ? { motivo: aprob.motivo } : {}) },
      gates: { estado: gates.estado, malas: gates.malas },
    },
  };
}

// ── el parte del día: los controles que entraron ─────────────────────────────────────────────────────────────────────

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

// El sitio carga este archivo sólo por `medir`: nunca arma el parte, y su imagen no trae todo lo que piden el detector,
// topics.js y save-ok.js. Por eso los tres se cargan tarde, desde una carpeta en una constante, y T6b de
// site-server.test.js no los sigue. Si el sitio llega a armar el parte, su imagen tiene que copiarlos.
const LIB_COMUN = path.join(__dirname, '..', 'lib');
const CASOS_DEL_BANCO = 'scripts/controls-bench/cases';

/** Lo que hace falta para medir las formas en `repo`: una función de la entrada y sus controles, `{ formas }` o `{ motivo }`. */
function medidorDeFormas(repo) {
  const medir1 = (commit, controles) => {
    const { detectar, archivosDeCi, leerLista } = require(path.join(LIB_COMUN, 'signature-forms.js'));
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
  const { archivosDeControles } = require(path.join(LIB, 'topics.js'));
  const { esSensible } = require(path.join(LIB, 'save-ok.js'));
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
    // GitHub deja el título del pedido abajo del «Merge pull request»; Azure DevOps lo pone en el mismo renglón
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
  return { desde, hasta, entradas, clicks: clicksPorTipo(aprob, desde, hasta), semana: sem, repos_sin_medir: [...sinMedir].map(([repo, motivo]) => ({ repo, motivo })) };
}

// ── el texto ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const cel = (v) => (v === null || v === undefined ? NO_MEDIDO : String(v));
const vias = (o) => (o && Object.keys(o).length ? Object.entries(o).sort().map(([k, v]) => `${v} ${k}`).join(', ') : 'ninguna');

function texto(m) {
  const t = m.totales;
  const l = [];
  l.push(`# Lo que le costó al dueño cada pedido — ${m.desde} a ${m.hasta}`, '');
  l.push(`- Pedidos que entraron a main: ${t.pedidos}. En ${t.pedidos_con_rastro} trabajó alguna sesión de esta máquina; en los demás, firmas, clicks y espera salen «${NO_MEDIDO}».`);
  l.push(`- Firmas del dueño en el período: ${cel(t.firmas_del_dueno_en_el_periodo)}${t.firmas_del_dueno_en_el_periodo === null ? '' : ` (${vias(t.firmas_por_via)})`}, más ${t.constancias_del_dueno} constancias de cambio de control. En los pedidos: ${cel(t.firmas_del_dueno)}.`);
  l.push(`- No son del dueño: ${t.firmas_delegadas} de la coordinadora por delegación, ${t.firmas_desviadas} desviadas a la coordinadora, ${t.firmas_de_tramite} de trámite del arnés, ${t.firmas_avisadas} hechas y avisadas y ${t.firmas_de_otros} de otra persona.`);
  if (t.firmas_sin_firmante) l.push(`- No atribuibles: ${t.firmas_sin_firmante} firmas con vía de una persona que no dicen quién firmó; no se cuentan como del dueño.`);
  l.push(`- Clicks del dueño en los pedidos: ${cel(t.clicks_del_dueno)}, y ${cel(t.mensajes_del_dueno)} «aprobado» escritos.`);
  l.push(`- Minutos que se esperó al dueño: ${cel(t.minutos_de_espera)}${t.esperas_medidas === null ? '' : ` (${t.esperas_medidas} esperas medidas, ${t.esperas_sin_medir} sin medir)`}.`);
  l.push(`- Revertidos después: ${t.revertidos} de ${t.pedidos}. Sólo se ven las reversiones con «This reverts commit»: un merge que corrige o deshace a mano sin ese mensaje no se ve.`);
  const sp = m.sin_pedido;
  const motivos = Object.entries(sp.motivos).map(([k, v]) => `${v}: ${MOTIVOS[k] || k}`).join('; ');
  l.push(`- Sin pedido: ${sp.firmas_del_dueno} firmas y ${sp.clicks_del_dueno} clicks del dueño en el período${motivos ? ` (${motivos})` : ''}.`);
  for (const r of m.repos_sin_medir) l.push(`- Repo sin medir: ${r.repo} (${r.motivo}).`);
  for (const [nombre, r] of Object.entries(m.registros)) {
    if (r.estado !== 'ok') l.push(`- Registro de ${nombre}: ${NO_MEDIDO} (${r.estado === 'ausente' ? 'no está' : `no se pudo leer: ${r.motivo}`}).`);
    else if (r.malas) l.push(`- Registro de ${nombre}: ${r.malas} renglón(es) ilegible(s), fuera de la cuenta.`);
  }
  l.push('', '| Pedido | Repo | Rama | Entró | Firmas del dueño | Constancias | Clicks | Minutos de espera | Revertido |', '|---|---|---|---|---|---|---|---|---|');
  for (const p of m.pedidos) {
    l.push(`| #${p.numero} | ${p.repo} | ${p.rama || '—'} | ${p.entro.slice(0, 10)} | ${cel(p.firmas_del_dueno)} | ${p.constancias_del_dueno} | ${cel(p.clicks_del_dueno)} | ${cel(p.minutos_de_espera)} | ${p.revertido ? `sí, el ${p.revertido_el}` : 'no'} |`);
  }
  const conMotivo = m.pedidos.filter((p) => p.no_medido);
  if (conMotivo.length) {
    l.push('', 'Por qué algo dice «no medido»:');
    const porMotivo = new Map();
    for (const p of conMotivo) porMotivo.set(p.no_medido, (porMotivo.get(p.no_medido) || 0) + 1);
    for (const [motivo, n] of porMotivo) l.push(`- ${n} pedido(s): ${motivo}.`);
  }
  l.push('', 'Firma del dueño: una firma suya en la ventana, la terminal, un click, un «aprobado» escrito o un comando, más cada constancia de cambio de control que firmó. No cuentan las de la coordinadora, las de trámite del arnés ni lo hecho y avisado. La espera de un click va desde que salió el cuadro; la de una firma en la terminal, desde que se abrió su ventana. Una reversión se ve sólo si su commit dice «This reverts commit <sha>» (git revert); un merge correctivo sin ese mensaje no se ve.');
  return `${l.join('\n')}\n`;
}

function porTipo(c) {
  if (c === null) return NO_MEDIDO;
  const detalle = Object.entries(c.por_tipo).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join(', ');
  return detalle ? `${c.total} (${detalle})` : String(c.total);
}

const MAX_RENGLONES = 20;
const quien = (e) => (e.numero ? `#${e.numero}` : `${e.commit.slice(0, 9)} (sin pedido)`);
/** Un renglón de una lista, sin caracteres de control y con un largo que se puede leer. */
const enUnRenglon = (x) => { const y = x.replace(/\p{C}/gu, ' '); return y.length > 300 ? `${y.slice(0, 300)}…` : y; };

/** Las formas de una entrada para la tabla: los números de la lista, «—» si no toca ninguna. */
const susFormas = (e) => (Array.isArray(e.formas) ? e.formas.map((f) => (f === 'publish' ? 'publicar' : f)).join(', ') || '—' : NO_MEDIDO);

/** Qué dice cada forma que aparece en `entradas`, y por qué no se midió la que falta. */
function detalleDeFormas(entradas) {
  const vistas = new Set(entradas.flatMap((e) => e.formas || []));
  // sin la lista no hay textos, pero el parte sale igual
  let lista = { forms: [], also: { publish: { text: 'no pude leer la lista de las formas' } } };
  try {
    const { leerLista } = require(path.join(LIB_COMUN, 'signature-forms.js'));
    if (vistas.size) lista = leerLista();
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

function ultimoDia(mes) {
  const [a, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
}

function parseArgs(argv, hoy = new Date().toISOString().slice(0, 10)) {
  const a = { repos: [], json: false, controls: false, home: os.homedir(), ref: null, out: null };
  let mes = null;
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => { const x = argv[++i]; if (x === undefined) throw new Error(`a ${k} le falta el valor`); return x; };
    if (k === '--repo') a.repos.push(path.resolve(v()));
    else if (k === '--month') mes = v();
    else if (k === '--since') a.desde = v();
    else if (k === '--until') a.hasta = v();
    else if (k === '--home') a.home = path.resolve(v());
    else if (k === '--ref') a.ref = v();
    else if (k === '--owner') a.dueno = v();
    else if (k === '--out') a.out = path.resolve(v());
    else if (k === '--json') a.json = true;
    else if (k === '--controls') a.controls = true;
    else if (k === '--line') a.line = true;
    else if (k === '--help' || k === '-h') a.help = true;
    else throw new Error(`no entiendo «${k}»`);
  }
  if (mes !== null) {
    if (!MES.test(mes)) throw new Error(`--month va como AAAA-MM, no «${mes}»`);
    a.desde = `${mes}-01`;
    a.hasta = ultimoDia(mes);
  }
  if (a.controls && !a.desde && !a.hasta) {
    a.desde = masDias(hoy, -1);
    a.hasta = a.desde;
    // el parte del lunes cierra la semana que terminó ayer
    if (!a.line && new Date(`${hoy}T00:00:00Z`).getUTCDay() === 1) a.semana = { desde: masDias(hoy, -7), hasta: a.hasta };
  }
  if (!a.desde) a.desde = `${hoy.slice(0, 7)}-01`;
  if (!a.hasta) a.hasta = hoy;
  for (const [n, x] of [['--since', a.desde], ['--until', a.hasta]]) if (!FECHA.test(x)) throw new Error(`${n} va como AAAA-MM-DD, no «${x}»`);
  if (!a.help && !a.repos.length) throw new Error('falta al menos un --repo');
  if (a.line && (!a.controls || a.json)) throw new Error('--line va con --controls y sin --json');
  return a;
}

function main(argv) {
  let a;
  try { a = parseArgs(argv); } catch (e) {
    process.stderr.write(`owner-cost: ${e.message}\n`);
    return 2;
  }
  if (a.help) { process.stdout.write(fs.readFileSync(__filename, 'utf8').split('*/')[0]); return 0; }
  const m = a.controls ? parte({ repos: a.repos, desde: a.desde, hasta: a.hasta, semana: a.semana, renglones: !a.line, home: a.home, ref: a.ref })
    : medir({ repos: a.repos, desde: a.desde, hasta: a.hasta, home: a.home, ref: a.ref, ...(a.dueno ? { dueno: a.dueno } : {}) });
  const enTexto = a.controls ? (a.line ? lineaDelParte : textoDelParte) : texto;
  const salida = a.json ? `${JSON.stringify(m, null, 2)}\n` : enTexto(m);
  if (a.out) {
    try { fs.writeFileSync(a.out, salida); } catch (e) {
      process.stderr.write(`owner-cost: no pude escribir ${a.out} (${e.code || e.message})\n`);
      return 2;
    }
  } else process.stdout.write(salida);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { medir, texto, parte, textoDelParte, pedidoDelMensaje, ramaDeLaCarpeta, ramaCoincide, parseArgs, claseDeFirma };
