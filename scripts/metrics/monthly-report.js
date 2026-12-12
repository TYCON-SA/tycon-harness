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
 * Uso: node scripts/metrics/monthly-report.js --month <AAAA-MM> [--out <archivo.md> | --out -] [--home <dir>] [--json]
 * Sale 0 si armó el informe; 2 si un argumento no se entiende o no pudo escribir el informe.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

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

const lista = (pares) => pares.map(([k, v]) => `${k} ${v}`).join(', ');
const aparte = (r) => `${r.ilegibles ? ` ${r.ilegibles} ilegible(s), aparte.` : ''}${r.sinFecha ? ` ${r.sinFecha} sin fecha, fuera del mes.` : ''}`;

/** El informe en markdown: los seis números y, abajo, la tabla de controles del mes. */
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

  // la tabla entra un nivel más abajo: su título pasa a ser una sección del informe
  l.push('', tablaMd.replace(/^#/gm, '##').trimEnd());
  return `${l.join('\n')}\n`;
}

/** El informe de un mes: `{ mes, desde, hasta, numeros, md }`, o `null` si `mes` no es un mes `AAAA-MM`. */
function informe({ home = os.homedir(), mes, ahora = new Date().toISOString(), modelOf, clasificacion } = {}) {
  const periodo = periodoDe(mes);
  if (!periodo) return null;
  const { desde, hasta } = periodo;
  const dir = ct.stateDirOf(home);
  const t = ct.tabla({ home, desde, hasta, ahora, modelOf, ...(clasificacion ? { clasificacion } : {}) });
  const bypass = ct.leerRegistro(path.join(dir, 'bypass.log'), desde, hasta);
  const latidos = leerLatidos(path.join(dir, 'dashboard'), desde, hasta);
  const n = numeros({ t, bypass, latidos });
  return { mes, desde, hasta, numeros: n, md: markdown({ mes, desde, hasta, ahora, n, tablaMd: t.md }) };
}

/** Dónde queda el informe de un mes cuando no se pide otro lugar. */
const destinoDe = (home, mes) => path.join(ct.stateDirOf(home), 'dashboard', `informe-${mes}.md`);

module.exports = { periodoDe, leerLatidos, numeros, markdown, informe, destinoDe };

if (require.main === module) {
  const no = (m) => { process.stderr.write(`monthly-report: ${m}\n`); process.exit(2); };
  const CON_VALOR = ['--month', '--out', '--home'];
  const argv = process.argv.slice(2);
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') { opt.json = true; continue; }
    if (!CON_VALOR.includes(a)) no(`no entiendo ${JSON.stringify(a)}; uso: --month <AAAA-MM> [--out <archivo.md> | --out -] [--home <dir>] [--json]`);
    const v = argv[++i];
    if (v === undefined || v === '' || v === '--json' || CON_VALOR.includes(v)) no(`${a} va con un valor`);
    opt[a.slice(2)] = v;
  }
  if (!opt.month) no('falta --month <AAAA-MM>');
  if (!periodoDe(opt.month)) no('--month va con un mes AAAA-MM');
  if (opt.json && opt.out === '-') no('--json y --out - no van juntos: los dos usan la salida');
  const home = opt.home || os.homedir();
  try { if (!fs.statSync(home).isDirectory()) throw Object.assign(new Error('no es una carpeta'), { code: 'ENOTDIR' }); } catch (e) { no(`--home no es una carpeta que pueda leer (${e.code || e.message})`); }

  const r = informe({ home, mes: opt.month });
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
