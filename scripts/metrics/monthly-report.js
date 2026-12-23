#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/**
 * monthly-report.js — el informe de un mes de lo que atajó el arnés en esta máquina, armado con los registros que ya existen.
 *
 * Arriba, seis números del mes:
 *   1. frenos que frenaron: los bloqueos por freno, y de ésos cuántos no se repitieron, cuántos pasaron después con
 *      firma y cuántos pasaron después sin firma (las marcas de controls-table.js, que no son una prueba de nada);
 *   2. controles del pipeline en rojo, por control;
 *   3. firmas: cuántas, por qué vía y cuántas delegadas;
 *   4. escapes: los que anotaron los frenos, por freno y regla, y los renglones de `bypass.log`, por tipo;
 *   5. fallas del propio arnés: cuántas, cuántas dejaron pasar y cuántas frenaron;
 *   6. merges con su latido: cuántos, y cuántos con historia.
 * Debajo, el termómetro de los arreglos y del consumo, con la línea de base de la auditoría del 10/11/2026 al lado:
 *   · los arreglos de git, con `--repo` (se repite): de los commits del mes sin contar los merges, cuántos son arreglos
 *     (el asunto empieza con «fix» o «revert», o es el «Revert "…"» de git revert), de ésos cuántos nombran al pase
 *     adversarial o a la revisión, y cuántos revierten otro commit. Depende de que el asunto lo diga: un arreglo con otro
 *     asunto no se ve. Sin `--repo`, «no medido»;
 *   · el consumo de las corridas del pipeline que se archivaron en el mes (`timing-history/*.json`, el `consumo.por_paso`
 *     que guarda scripts/metrics/tokens-digest.js), repartido en crear (armar el plan, implementar), verificar (validar
 *     la historia, aprobar el plan, las pruebas, los revisores, los hallazgos) y trámite (el arranque, preparar el
 *     pedido). El consumo se corta en la hora en que se cerró cada paso, y el pase adversarial, la prueba en vivo y el
 *     cierre de la historia no dejan esa hora: lo del pase cae en los hallazgos (verificar), lo de la prueba en vivo en
 *     preparar el pedido (trámite), y lo del cierre queda fuera de la cuenta. Un paso de un marcador viejo que junta
 *     pasos de dos clases (el 4 viejo era implementar y correr las pruebas) va a «sin clase»;
 *   · al lado, el costo del dueño del mes (scripts/metrics/owner-cost.js, con los mismos `--repo`): sus firmas, sus
 *     clicks y los minutos que se lo esperó.
 * Abajo, la tabla de controles de ese mes, entera.
 *
 * Lee `frenos.jsonl`, `signatures.jsonl`, `gates.log` y `hook-errors.log` (los cuenta scripts/metrics/controls-table.js,
 * que además lee las conversaciones de `~/.claude/projects` para saber el modelo), `bypass.log` y los
 * `dashboard/metrics-*.json` de la carpeta de estado. El mes es [AAAA-MM-01, primer día del mes siguiente), en hora
 * universal, que es como los registros anotan la fecha. Un registro que no está sale «no medido», nunca cero: no haberlo
 * medido no es no haber frenado.
 *
 * Los registros guardan huellas a propósito: el informe lleva sólo cuentas y nombres de freno, regla, control y tipo,
 * nunca un comando ni el contenido de un renglón. Un tipo de `bypass.log` que no tiene forma de constante sale «otro».
 *
 * Sólo lee los registros. Escribe un único archivo, el informe: sin `--out`, en `dashboard/informe-AAAA-MM.md` de la
 * carpeta de estado, y dice la ruta; con `--out -`, va a la salida y no escribe ningún archivo. `--json` imprime además
 * los seis números en JSON (no va junto con `--out -`: los dos usan la salida).
 *
 * Uso: node scripts/metrics/monthly-report.js --month <AAAA-MM> [--repo <dir>]… [--out <archivo.md> | --out -] [--home <dir>] [--json]
 * Sale 0 si armó el informe; 2 si un argumento no se entiende o no pudo escribir el informe.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ct = require(path.join(__dirname, 'controls-table.js'));
const { NO_MEDIDO } = ct;

const TIPO = /^[A-Z][A-Z0-9_]{2,40}$/;
const LATIDO = /^metrics-.*\.json$/;
const orden = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** El período de un mes `AAAA-MM`: `{ desde, hasta }`, con `hasta` sin incluir; `null` si no es un mes. */
function periodoDe(mes) {
  const m = /^(\d{4})-(\d\d)$/.exec(String(mes));
  if (!m) return null;
  const anio = Number(m[1]);
  const n = Number(m[2]);
  if (n < 1 || n > 12) return null;
  const dos = (x) => String(x).padStart(2, '0');
  const siguiente = n === 12 ? `${String(anio + 1).padStart(4, '0')}-01` : `${m[1]}-${dos(n + 1)}`;
  return { desde: `${m[1]}-${m[2]}-01`, hasta: `${siguiente}-01` };
}

/** Por qué un registro no se midió, o `null` si se leyó. */
function sinMedir(r, nombre) {
  if (r.estado === 'ausente') return `no hay ${nombre}`;
  if (r.estado === 'ilegible') return `no se pudo leer ${nombre}: ${r.motivo}`;
  return null;
}

/**
 * La fecha de un latido: `ts`; en los que no lo traen, `generated_at`, `captured_at` o la del nombre del archivo
 * (`metrics-AAAA-MM-DD-…`). Una fecha sin hora es el comienzo de ese día. Sin ninguna, null.
 */
function fechaDeLatido(d, archivo) {
  const nombre = /^metrics-(\d{4}-\d\d-\d\d)\b/.exec(archivo);
  for (const v of [d.ts, d.generated_at, d.captured_at, nombre && nombre[1]]) {
    if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\d/.test(v)) continue;
    return /^\d{4}-\d\d-\d\d$/.test(v) ? `${v}T00:00:00.000Z` : v;
  }
  return null;
}

/** Los merges con su latido del período: los `metrics-*.json` de `dir` cuya fecha (`fechaDeLatido`) cae adentro. */
function leerLatidos(dir, desde, hasta) {
  let nombres;
  try { nombres = fs.readdirSync(dir).filter((f) => LATIDO.test(f)); } catch (e) {
    return e.code === 'ENOENT' ? { estado: 'ausente' } : { estado: 'ilegible', motivo: e.code || e.message };
  }
  // una carpeta sin ningún latido es un registro que no está, no un mes sin merges
  if (!nombres.length) return { estado: 'ausente' };
  const r = { estado: 'ok', total: 0, conHistoria: 0, malas: 0, sinFecha: 0 };
  for (const f of nombres) {
    let d;
    try { d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (_) { r.malas++; continue; }
    if (!d || typeof d !== 'object' || Array.isArray(d)) { r.malas++; continue; }
    const fecha = fechaDeLatido(d, f);
    if (!fecha) { r.sinFecha++; continue; }
    if (fecha < desde || fecha >= hasta) continue;
    r.total++;
    // los latidos viejos dicen su historia en `story`
    const historia = d.story_id != null ? d.story_id : d.story;
    if (historia != null && historia !== '') r.conHistoria++;
  }
  return r;
}

/** Los totales de cada nombre de una cuenta por modelo de controls-table.js (`nombre → modelo → fila`). */
function totalesPorNombre(porNombre, campos) {
  return [...porNombre.entries()].map(([nombre, porModelo]) => {
    const t = { nombre };
    for (const c of campos) t[c] = 0;
    for (const fila of porModelo.values()) for (const c of campos) t[c] += fila[c] || 0;
    return t;
  }).sort((a, b) => orden(a.nombre, b.nombre));
}

const suma = (filas, campo) => filas.reduce((n, f) => n + f[campo], 0);

/** Los seis números del mes, sacados de la tabla de controles de ese período, de `bypass.log` y de los latidos. */
function numeros({ t, bypass, latidos }) {
  const n = {};

  const frenos = sinMedir(t.frenos, 'frenos.jsonl');
  if (frenos) n.frenos = { noMedido: frenos };
  else {
    const porFreno = totalesPorNombre(t.porModelo, ['bloqueo', 'a', 'b', 'c', 'sinHuella']).filter((f) => f.bloqueo);
    n.frenos = {
      bloqueos: suma(porFreno, 'bloqueo'),
      noSeRepitieron: suma(porFreno, 'c'),
      pasaronConFirma: suma(porFreno, 'a'),
      pasaronSinFirma: suma(porFreno, 'b'),
      sinHuella: suma(porFreno, 'sinHuella'),
      porFreno: porFreno.map((f) => ({ freno: f.nombre, bloqueos: f.bloqueo })),
    };
  }

  const gates = sinMedir(t.gates, 'gates.log');
  if (gates) n.pipeline = { noMedido: gates };
  else {
    const porControl = totalesPorNombre(t.porGate, ['bloqueo']);
    n.pipeline = { enRojo: suma(porControl, 'bloqueo'), porControl: porControl.map((c) => ({ control: c.nombre, enRojo: c.bloqueo })) };
  }

  const firmas = sinMedir(t.firmas, 'signatures.jsonl');
  if (firmas) n.firmas = { noMedido: firmas };
  else {
    const porVia = {};
    for (const f of t.conteo.firmas) for (const [via, k] of Object.entries(f.vias)) porVia[via] = (porVia[via] || 0) + k;
    n.firmas = { total: suma(t.conteo.firmas, 'total'), delegadas: suma(t.conteo.firmas, 'delegadas'), porVia };
  }

  n.escapes = {};
  if (frenos) n.escapes.frenos = { noMedido: frenos };
  else {
    const conEscape = t.conteo.controles.filter((c) => c.escape);
    n.escapes.frenos = { total: suma(conEscape, 'escape'), porFrenoYRegla: conEscape.map((c) => ({ freno: c.freno, regla: c.regla, escapes: c.escape })) };
  }
  const sinBypass = sinMedir(bypass, 'bypass.log');
  if (sinBypass) n.escapes.bypass = { noMedido: sinBypass };
  else {
    const porTipo = {};
    for (const l of bypass.filas) {
      const crudo = l.type || l.kind;
      const tipo = typeof crudo === 'string' && TIPO.test(crudo) ? crudo : 'otro';
      porTipo[tipo] = (porTipo[tipo] || 0) + 1;
    }
    n.escapes.bypass = { total: bypass.filas.length, porTipo, ilegibles: bypass.malas, sinFecha: bypass.sinFecha };
  }

  if (t.fallas.estado === 'ausente') n.fallas = { noMedido: 'no hay hook-errors.log' };
  else if (t.fallas.estado === 'ilegible') n.fallas = { noMedido: `no se pudo leer hook-errors.log: ${t.fallas.motivo}` };
  else {
    const f = [...t.fallas.porFreno.values()];
    const total = suma(f, 'total');
    const dejaronPasar = suma(f, 'abiertas');
    const frenaron = suma(f, 'cerradas');
    n.fallas = { total, dejaronPasar, frenaron, sinMarca: total - dejaronPasar - frenaron };
  }

  if (latidos.estado === 'ausente') n.merges = { noMedido: 'no hay ningún metrics-*.json en dashboard/' };
  else if (latidos.estado === 'ilegible') n.merges = { noMedido: `no se pudo leer dashboard/: ${latidos.motivo}` };
  else n.merges = { total: latidos.total, conHistoria: latidos.conHistoria, ilegibles: latidos.malas, sinFecha: latidos.sinFecha };

  return n;
}

// ── el termómetro: los arreglos de git y el reparto del consumo ─────────────────────────────────────────────────────

/** La línea de base de la auditoría del 10/11/2026 (la del mapa de los errores de los agentes, en el repo de mantenimiento). */
const BASE_AUDITORIA = Object.freeze({ fecha: '2026-11-10', arreglos: 48, objetivoArreglos: 35, deRevision: 19 });
// un arreglo: el asunto empieza con «fix» o «revert» (como escribe sus commits el arnés), o es el de git revert
const ES_ARREGLO = /^(?:(?:fix|revert)(?:[(:!\s]|$)|Revert ")/i;
// quién lo encontró: el mensaje nombra al pase adversarial o a la revisión
const DE_REVISION = /\b(?:adversarial|revisi[oó]n|revisor(?:es|as?)?|review)\b/i;
const REVIERTE = /^Revert "|\bThis reverts commit [0-9a-f]{7,40}\b/m;
const porciento = (a, b) => (b ? Math.round((100 * a) / b) : null);

/** La rama que se cuenta de un repo: `origin/main` si existe, si no `main`; `null` si no hay ninguna. */
function refDe(repo) {
  for (const r of ['origin/main', 'main']) {
    try {
      execFileSync('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', `${r}^{commit}`], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
      return r;
    } catch (_) { /* la siguiente */ }
  }
  return null;
}

/**
 * Los arreglos del período en la rama principal de cada repo: los commits sin contar los merges, por la fecha del commit
 * en hora universal. Un repo que no se puede leer va a `reposSinMedir`, con el motivo; sin ningún repo, «no medido».
 */
function leerArreglos(repos, desde, hasta) {
  if (!repos || !repos.length) return { noMedido: 'sin --repo: no sé de qué repos contar los commits' };
  const porRepo = [];
  const reposSinMedir = [];
  for (const repo of repos) {
    const nombre = path.basename(path.resolve(repo));
    const ref = refDe(repo);
    if (!ref) { reposSinMedir.push({ repo: nombre, motivo: 'no encontré origin/main ni main' }); continue; }
    let crudo;
    try {
      crudo = execFileSync('git', ['-C', repo, 'log', '--no-merges', `--since=${desde}T00:00:00Z`, `--until=${hasta}T00:00:00Z`, '--format=%cI%x1f%B%x1e', ref],
        { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      // lo que dijo git, no el comando con la ruta de la máquina
      const dijo = String((e && e.stderr) || '').trim().split('\n')[0] || (e && (e.code || e.signal)) || 'sin salida';
      reposSinMedir.push({ repo: nombre, motivo: `git log falló (${dijo})` });
      continue;
    }
    const r = { repo: nombre, commits: 0, arreglos: 0, deRevision: 0, revertidos: 0 };
    for (const registro of crudo.split('\x1e')) {
      const corte = registro.indexOf('\x1f');
      if (corte < 0) continue;
      const t = Date.parse(registro.slice(0, corte).trim());
      if (!Number.isFinite(t)) continue;
      const cuando = new Date(t).toISOString();
      if (cuando < desde || cuando >= hasta) continue;
      const mensaje = registro.slice(corte + 1).replace(/^\s+/, '');
      r.commits++;
      if (REVIERTE.test(mensaje)) r.revertidos++;
      if (!ES_ARREGLO.test(mensaje.split('\n')[0])) continue;
      r.arreglos++;
      if (DE_REVISION.test(mensaje)) r.deRevision++;
    }
    porRepo.push(r);
  }
  if (!porRepo.length) return { noMedido: `no pude leer ningún repo (${reposSinMedir.map((x) => `${x.repo}: ${x.motivo}`).join('; ')})`, reposSinMedir };
  const commits = suma(porRepo, 'commits');
  const arreglos = suma(porRepo, 'arreglos');
  const deRevision = suma(porRepo, 'deRevision');
  return {
    commits, arreglos, porcentaje: porciento(arreglos, commits), deRevision, porcentajeDeRevision: porciento(deRevision, arreglos),
    revertidos: suma(porRepo, 'revertidos'), porRepo, reposSinMedir, base: BASE_AUDITORIA,
  };
}

/**
 * La clase de cada paso del pipeline, por su nombre de máquina (skills/tycon-pipeline/scripts/lib/steps.js). Hoy el
 * consumo no trae el pase adversarial, la prueba en vivo ni el cierre (no dejan la hora en que se cerraron); si un
 * día la traen, ya tienen su clase.
 */
const CLASE_DEL_PASO = Object.freeze({
  plan: 'crear', implement: 'crear',
  'validate-story': 'verificar', 'approve-plan': 'verificar', 'run-tests': 'verificar', reviewers: 'verificar',
  'adversarial-pass': 'verificar', findings: 'verificar', 'live-check': 'verificar',
  start: 'tramite', 'prepare-commit': 'tramite', 'close-work-item': 'tramite',
});
let pasosViejos;
/** Los pasos nuevos que equivalen a un número de un marcador viejo; sin la biblioteca de los pasos, ninguno. */
function nuevosDeViejo(id) {
  if (pasosViejos === undefined) {
    try { pasosViejos = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'steps.js')).newFromOld; } catch (_) { pasosViejos = null; }
  }
  return pasosViejos ? pasosViejos(id).map((s) => s.id) : [];
}

/**
 * La clase de un paso del consumo: su nombre, un número de un marcador viejo, o varios juntos («5+6+7», los que se
 * cerraron a la vez). `null` si no se conoce o si junta pasos de clases distintas.
 */
function claseDelPaso(paso) {
  const clases = new Set();
  for (const parte of String(paso).split('+')) {
    const ids = CLASE_DEL_PASO[parte] ? [parte] : nuevosDeViejo(parte);
    if (!ids.length) return null;
    for (const id of ids) {
      if (!CLASE_DEL_PASO[id]) return null;
      clases.add(CLASE_DEL_PASO[id]);
    }
  }
  return clases.size === 1 ? [...clases][0] : null;
}

/** El consumo por clase de las corridas archivadas en el período (`archivedAt`), de los volcados de `dir`. */
function leerConsumo(dir, desde, hasta) {
  let nombres;
  try { nombres = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch (e) {
    return e.code === 'ENOENT' ? { estado: 'ausente' } : { estado: 'ilegible', motivo: e.code || e.message };
  }
  const r = { estado: 'ok', corridas: 0, sinConsumo: 0, malas: 0, tokens: { crear: 0, verificar: 0, tramite: 0, sinClase: 0 } };
  for (const f of nombres) {
    let d;
    try { d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (_) { r.malas++; continue; }
    if (!d || typeof d !== 'object' || Array.isArray(d)) { r.malas++; continue; }
    // una corrida sin cerrar no tiene fecha de archivo: no es de ningún mes
    const fecha = typeof d.archivedAt === 'string' ? d.archivedAt : null;
    if (!fecha || fecha < desde || fecha >= hasta) continue;
    const porPaso = d.consumo && d.consumo.por_paso;
    if (!porPaso || typeof porPaso !== 'object' || Array.isArray(porPaso)) { r.sinConsumo++; continue; }
    r.corridas++;
    for (const [paso, n] of Object.entries(porPaso)) {
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) continue;
      r.tokens[claseDelPaso(paso) || 'sinClase'] += n;
    }
  }
  return r;
}

/** El costo del dueño del período con los mismos repos (owner-cost.js): sus firmas, sus clicks y la espera. */
function costoDelDueno(repos, desde, hasta, home) {
  if (!repos || !repos.length) return { noMedido: 'sin --repo: el costo del dueño se mide por pedido' };
  // owner-cost.js toma el último día del período, no el primero del siguiente
  const ultimo = new Date(Date.parse(`${hasta}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  try {
    const m = require(path.join(__dirname, 'owner-cost.js')).medir({ repos, desde, hasta: ultimo, home });
    const sinMedir = (m.repos_sin_medir || []).map((r) => ({ repo: path.basename(String(r.repo)), motivo: r.motivo }));
    // ningún repo medido no es «0 pedidos»
    if (sinMedir.length >= repos.length) return { noMedido: `no pude medir ningún repo (${sinMedir.map((r) => `${r.repo}: ${r.motivo}`).join('; ')})` };
    const t = m.totales;
    return { pedidos: t.pedidos, firmas: t.firmas_del_dueno, clicks: t.clicks_del_dueno, minutosDeEspera: t.minutos_de_espera, reposSinMedir: sinMedir };
  } catch (e) {
    return { noMedido: `owner-cost.js falló (${String((e && e.message) || e).split('\n')[0]})` };
  }
}

/** El termómetro del período: los arreglos, el reparto del consumo y el costo del dueño. */
function termometro({ home, repos, desde, hasta }) {
  const arreglos = leerArreglos(repos, desde, hasta);
  const c = leerConsumo(path.join(ct.stateDirOf(home), 'timing-history'), desde, hasta);
  let consumo;
  if (c.estado === 'ausente') consumo = { noMedido: 'no hay timing-history/' };
  else if (c.estado === 'ilegible') consumo = { noMedido: `no se pudo leer timing-history/: ${c.motivo}` };
  else {
    const total = Object.values(c.tokens).reduce((a, b) => a + b, 0);
    const porcentajes = Object.fromEntries(Object.entries(c.tokens).map(([k, v]) => [k, porciento(v, total)]));
    consumo = { corridas: c.corridas, sinConsumo: c.sinConsumo, ilegibles: c.malas, tokens: c.tokens, total, porcentajes };
  }
  return { arreglos, consumo, dueno: costoDelDueno(repos, desde, hasta, home) };
}

const lista = (pares) => pares.map(([k, v]) => `${k} ${v}`).join(', ');
const aparte = (r) => `${r.ilegibles ? ` ${r.ilegibles} ilegible(s), aparte.` : ''}${r.sinFecha ? ` ${r.sinFecha} sin fecha, fuera del mes.` : ''}`;

const cifra = (v) => (v === null || v === undefined ? '—' : `${v} %`);
const valor = (v) => (v === null || v === undefined ? NO_MEDIDO : String(v));
const millones = (n) => `${(n / 1e6).toFixed(1).replace('.', ',')} M`;

/** Los renglones del termómetro: los arreglos, el consumo y el costo del dueño. */
function lineasDelTermometro(tm) {
  const b = BASE_AUDITORIA;
  const l = ['## El termómetro', '', `Los arreglos y el consumo del mes, con la línea de base de la auditoría del ${b.fecha} al lado.`, ''];

  const a = tm.arreglos;
  if (a.noMedido) l.push(`- **Arreglos: ${NO_MEDIDO}** (${a.noMedido}).`);
  else {
    let x = `- **Arreglos: ${cifra(a.porcentaje)} de ${a.commits} commit(s)**, ${a.arreglos} (auditoría: ${b.arreglos} %; objetivo: menos de ${b.objetivoArreglos} %).`
      + ` Nombran al pase adversarial o a la revisión: ${cifra(a.porcentajeDeRevision)} de los arreglos, ${a.deRevision} (auditoría: ${b.deRevision} %).`
      + ` Revierten otro commit: ${a.revertidos}.`;
    if (a.porRepo.length > 1) x += ` Por repo: ${lista(a.porRepo.map((r) => [r.repo, `${cifra(porciento(r.arreglos, r.commits))} de ${r.commits}`]))}.`;
    if (a.reposSinMedir.length) x += ` Sin medir: ${a.reposSinMedir.map((r) => `${r.repo} (${r.motivo})`).join(', ')}.`;
    l.push(`${x} Un arreglo es un commit cuyo asunto empieza con «fix» o «revert»: el que no lo dice no se ve.`);
  }

  const c = tm.consumo;
  if (c.noMedido) l.push(`- **Consumo de las ejecuciones: ${NO_MEDIDO}** (${c.noMedido}).`);
  else {
    const aparteC = `${c.sinConsumo ? `; ${c.sinConsumo} ejecución(es) sin su consumo, aparte` : ''}${c.ilegibles ? `; ${c.ilegibles} ilegible(s), aparte` : ''}`;
    if (!c.total) l.push(`- **Consumo de las ejecuciones: ninguna ejecución del mes trae su consumo por paso**${aparteC ? ` (${aparteC.slice(2)})` : ''}.`);
    else {
      const p = c.porcentajes;
      l.push(`- **Consumo de las ejecuciones: crear ${cifra(p.crear)}, verificar ${cifra(p.verificar)}, trámite ${cifra(p.tramite)}**`
        + ` (${c.corridas} ejecución(es), ${millones(c.total)} de tokens sin las lecturas del caché${c.tokens.sinClase ? `; sin clase, ${cifra(p.sinClase)}` : ''}${aparteC}).`
        + ' Crear: armar el plan e implementar. Verificar: validar la historia, aprobar el plan, las pruebas, los revisores y los hallazgos, con el pase adversarial adentro.'
        + ' Trámite: el arranque y preparar el pedido, con la prueba en vivo adentro cuando corre: esos dos pasos no tienen su corte. Cerrar la historia queda fuera de la cuenta.');
    }
  }

  const d = tm.dueno;
  if (d.noMedido) l.push(`- **Costo del dueño: ${NO_MEDIDO}** (${d.noMedido}).`);
  else {
    const sinMedir = d.reposSinMedir && d.reposSinMedir.length ? ` Sin medir: ${d.reposSinMedir.map((r) => `${r.repo} (${r.motivo})`).join(', ')}.` : '';
    l.push(`- **Costo del dueño en los ${d.pedidos} pedido(s) que entraron a main:** firmas ${valor(d.firmas)}, clicks ${valor(d.clicks)}, minutos de espera ${valor(d.minutosDeEspera)} (scripts/metrics/owner-cost.js).${sinMedir}`);
  }
  return l;
}

/**
 * La medida de la calidad al tocar del arnés en `raiz` (scripts/metrics/quality-on-touch.js), contra su línea de base:
 * `{ filas, total }`, o `{ noMedido: motivo }` si no se pudo medir. Sin la base, las filas salen «sin base».
 */
function calidadDelArnes(raiz) {
  try {
    const q = require('./quality-on-touch.js');
    const medida = q.medir(raiz);
    let base;
    let sinBase = null;
    try { base = q.leerBase(raiz); } catch (e) { base = { medidas: {} }; sinBase = String((e && e.message) || e); }
    return { filas: q.comparar(medida, base), total: medida.total, ...(sinBase ? { sinBase } : {}) };
  } catch (e) { return { noMedido: String((e && e.message) || e) }; }
}

/** La sección «Calidad al tocar»: cada número con su base, su meta y su ficha, y el «cerrala» del que llegó a su meta. */
function lineasDeCalidad(c) {
  const l = ['## Calidad al tocar', '', 'Cuatro números del arnés medidos hoy (scripts/metrics/quality-on-touch.js), cada uno con su ficha, la línea de base que sólo baja y la meta con la que se cierra la ficha.', ''];
  if (c.noMedido) { l.push(`- **Calidad al tocar: ${NO_MEDIDO}** (${c.noMedido}).`); return l; }
  if (c.sinBase) l.push(`- **Línea de base: ${NO_MEDIDO}** (${c.sinBase}): los números salen sin base.`);
  for (const f of c.filas) {
    if (f.estado === 'noMedido') { l.push(`- **${f.ficha}: ${NO_MEDIDO}** (${f.motivo}).`); continue; }
    const meta = f.meta === null || f.meta === undefined ? 'sin meta' : `meta ${f.meta}`;
    const base = f.base === undefined ? 'sin base' : `base ${f.base}`;
    let x = `- **${f.ficha}**: ${f.valor} (${base}, ${meta}).`;
    if (f.estado === 'noComparado') x += ` No comparado: ${f.motivo}.`;
    if (typeof f.meta === 'number' && f.valor <= f.meta) x += ` **${f.ficha} llegó a su meta: cerrala.**`;
    l.push(x);
  }
  const t = c.total || {};
  l.push(t.noMedido ? `- Bloques de código de navegador en todos los .js: ${NO_MEDIDO} (${t.noMedido}).` : `- Bloques de código de navegador en todos los .js (sin meta): ${t.valor}.`);
  return l;
}

/** El informe en markdown: los seis números, el termómetro (si se midió), la calidad al tocar (si se pidió) y, abajo, la tabla de controles del mes. */
function markdown({ mes, desde, hasta, ahora, n, tablaMd }) {
  const l = [`# Informe del arnés — ${mes}`, '',
    `Lo que atajó el arnés en esta máquina del ${desde} al ${hasta} (sin incluir ese día), en hora universal. Armado el ${ahora} sólo con los registros que ya existen: lleva cuentas y nombres, nunca un comando. Un registro que no está sale «${NO_MEDIDO}», nunca cero.`];
  if (ahora < hasta) l.push('', `El mes no terminó: los números llegan hasta el ${ahora}.`);
  l.push('', '## Los seis números', '');

  const f = n.frenos;
  if (f.noMedido) l.push(`1. **Frenos que frenaron: ${NO_MEDIDO}** (${f.noMedido}).`);
  else {
    l.push(`1. **Frenos que frenaron: ${f.bloqueos} bloqueo(s).** No se repitieron: ${f.noSeRepitieron}. Pasaron después con firma: ${f.pasaronConFirma}. Pasaron después sin firma: ${f.pasaronSinFirma}. Sin huella para seguirlos: ${f.sinHuella}.${f.porFreno.length ? ` Por freno: ${lista(f.porFreno.map((x) => [x.freno, x.bloqueos]))}.` : ''}`);
  }

  const p = n.pipeline;
  if (p.noMedido) l.push(`2. **Controles del pipeline en rojo: ${NO_MEDIDO}** (${p.noMedido}).`);
  else l.push(`2. **Controles del pipeline en rojo: ${p.enRojo}.**${p.porControl.length ? ` Por control: ${lista(p.porControl.map((x) => [x.control, x.enRojo]))}.` : ''}`);

  const s = n.firmas;
  if (s.noMedido) l.push(`3. **Firmas: ${NO_MEDIDO}** (${s.noMedido}).`);
  else l.push(`3. **Firmas: ${s.total}, de las cuales ${s.delegadas} delegada(s).**${s.total ? ` Por vía: ${lista(Object.entries(s.porVia).sort())}.` : ''}`);

  const ef = n.escapes.frenos;
  const eb = n.escapes.bypass;
  const deFrenos = ef.noMedido ? `anotados por los frenos, ${NO_MEDIDO} (${ef.noMedido})` : `${ef.total} anotado(s) por los frenos`;
  const deBypass = eb.noMedido ? `en bypass.log, ${NO_MEDIDO} (${eb.noMedido})` : `${eb.total} en bypass.log`;
  let escapes = `4. **Escapes: ${deFrenos}; ${deBypass}.** Un mismo escape puede estar en los dos registros: no se suman.`;
  if (!ef.noMedido && ef.total) escapes += ` De los frenos, por freno y regla: ${lista(ef.porFrenoYRegla.map((x) => [`${x.freno}/${x.regla}`, x.escapes]))}.`;
  if (!eb.noMedido && eb.total) escapes += ` De bypass.log, por tipo: ${lista(Object.entries(eb.porTipo).sort())}.`;
  if (!eb.noMedido) escapes += aparte(eb);
  l.push(escapes);

  const h = n.fallas;
  if (h.noMedido) l.push(`5. **Fallas del propio arnés: ${NO_MEDIDO}** (${h.noMedido}).`);
  else l.push(`5. **Fallas del propio arnés: ${h.total}.** Dejaron pasar: ${h.dejaronPasar}. Frenaron por la falla: ${h.frenaron}. Sin marca: ${h.sinMarca}.`);

  const m = n.merges;
  if (m.noMedido) l.push(`6. **Merges con su latido: ${NO_MEDIDO}** (${m.noMedido}).`);
  else l.push(`6. **Merges con su latido: ${m.total}, de los cuales ${m.conHistoria} con historia.**${aparte(m)}`);

  if (n.termometro) l.push('', ...lineasDelTermometro(n.termometro));
  if (n.calidad) l.push('', ...lineasDeCalidad(n.calidad));

  // la tabla entra un nivel más abajo: su título pasa a ser una sección del informe
  l.push('', tablaMd.replace(/^#/gm, '##').trimEnd());
  return `${l.join('\n')}\n`;
}

/**
 * El informe de un mes: `{ mes, desde, hasta, numeros, md }`, o `null` si `mes` no es un mes `AAAA-MM`. `calidad` es la
 * medida de `calidadDelArnes`: con ella sale su sección; sin ella no se mide.
 */
function informe({ home = os.homedir(), mes, ahora = new Date().toISOString(), modelOf, clasificacion, repos = [], calidad } = {}) {
  const periodo = periodoDe(mes);
  if (!periodo) return null;
  const { desde, hasta } = periodo;
  const dir = ct.stateDirOf(home);
  const t = ct.tabla({ home, desde, hasta, ahora, modelOf, ...(clasificacion ? { clasificacion } : {}) });
  const bypass = require('../lib/signature-log.js').readEscapes(dir, { desde, hasta });
  const latidos = leerLatidos(path.join(dir, 'dashboard'), desde, hasta);
  const n = numeros({ t, bypass, latidos });
  n.termometro = termometro({ home, repos, desde, hasta });
  if (calidad) n.calidad = calidad;
  return { mes, desde, hasta, numeros: n, md: markdown({ mes, desde, hasta, ahora, n, tablaMd: t.md }) };
}

/** Dónde queda el informe de un mes cuando no se pide otro lugar. */
const destinoDe = (home, mes) => path.join(ct.stateDirOf(home), 'dashboard', `informe-${mes}.md`);

module.exports = { periodoDe, leerLatidos, numeros, markdown, informe, destinoDe, leerArreglos, leerConsumo, claseDelPaso, termometro, BASE_AUDITORIA, calidadDelArnes, lineasDeCalidad };

if (require.main === module) {
  const no = (m) => { process.stderr.write(`monthly-report: ${m}\n`); process.exit(2); };
  const CON_VALOR = ['--month', '--out', '--home', '--repo'];
  const argv = process.argv.slice(2);
  const opt = { repos: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') { opt.json = true; continue; }
    if (!CON_VALOR.includes(a)) no(`no entiendo ${JSON.stringify(a)}; uso: --month <AAAA-MM> [--repo <dir>]… [--out <archivo.md> | --out -] [--home <dir>] [--json]`);
    const v = argv[++i];
    if (v === undefined || v === '' || v === '--json' || CON_VALOR.includes(v)) no(`${a} va con un valor`);
    if (a === '--repo') opt.repos.push(v);
    else opt[a.slice(2)] = v;
  }
  if (!opt.month) no('falta --month <AAAA-MM>');
  if (!periodoDe(opt.month)) no('--month va con un mes AAAA-MM');
  if (opt.json && opt.out === '-') no('--json y --out - no van juntos: los dos usan la salida');
  const home = opt.home || os.homedir();
  try { if (!fs.statSync(home).isDirectory()) throw Object.assign(new Error('no es una carpeta'), { code: 'ENOTDIR' }); } catch (e) { no(`--home no es una carpeta que pueda leer (${e.code || e.message})`); }

  // la calidad al tocar del arnés donde vive este guion, no de los --repo (ésos son los repos de los commits del termómetro)
  const r = informe({ home, mes: opt.month, repos: opt.repos, calidad: calidadDelArnes(path.join(__dirname, '..', '..')) });
  if (opt.out === '-') process.stdout.write(r.md);
  else {
    const destino = opt.out || destinoDe(home, opt.month);
    try {
      if (!opt.out) fs.mkdirSync(path.dirname(destino), { recursive: true });
      fs.writeFileSync(destino, r.md);
    } catch (e) { no(`no pude escribir ${destino} (${e.code || e.message})`); }
    process.stderr.write(`monthly-report: el informe quedó en ${destino}\n`);
  }
  if (opt.json) process.stdout.write(`${JSON.stringify({ mes: r.mes, desde: r.desde, hasta: r.hasta, ...r.numeros }, null, 2)}\n`);
}
