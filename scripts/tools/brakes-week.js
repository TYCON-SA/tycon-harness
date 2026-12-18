#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/**
 * brakes-week.js — los frenos de la semana en las máquinas del equipo, para cazar falsos positivos y huecos (T-1468).
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * Un freno que frena de más en una sola máquina no lo ve nadie más que quien lo sufre: si esa persona sigue a mano en
 * vez de escribir, el falso positivo dura días. Cada máquina ya sube al buzón su registro de frenos (`frenos.jsonl`,
 * scripts/lib/guard-record.js: el freno, la regla, el veredicto y la huella del comando, nunca el comando ni el repo) y
 * en `place.json` su sistema y la versión del arnés. Lo que faltaba es mirarlo junto: esto lo arma, y la coordinadora
 * lo revisa una vez por semana (guides/coordination.md, «Los frenos de la semana»).
 *
 * ── QUÉ HACE ─────────────────────────────────────────────────────────────────────────────────────────────────────
 * Lee lo bajado del buzón (`<carpeta del estado>/corridas-buzon/<máquina>/registros/`, lo baja
 * scripts/metrics/download-runs.js) y cuenta los bloqueos de la ventana (por omisión, los últimos 7 días) por regla y
 * sistema: cuántos, en cuántas máquinas, cuántos comandos distintos, cuántos frenó más de una vez (alguien insistió),
 * cuántos pasaron después con una firma (un escape con la misma huella) y las versiones del arnés de esas máquinas.
 * Marca «mucho más en <sistema>» la regla que frena el triple de las decisiones de su freno en un sistema que en cada uno de
 * los otros donde ese freno decidió lo suficiente (con 5 bloqueos como mínimo): así se ve un freno que lee mal en un
 * sistema. El freno de mano no anota lo que deja pasar: su tasa es sobre lo que frenó o dejó pasar con una firma. Lista aparte las máquinas sin noticias en los últimos 2 días y las que no midieron sus
 * frenos: de ésas no se sabe, y no se cuentan como cero. Una carpeta sin noticias en 30 días (un nombre viejo, una máquina
 * que ya no está) sólo se cuenta.
 *
 * Lo que NO puede decir: si la persona después lo hizo a mano. Un bloqueo sin firma ni reintento se dejó o se hizo por
 * otro camino, y el registro no distingue cuál. Tampoco el repo: la línea no lo lleva, a propósito.
 *
 * Sólo lee: no baja nada (para tener lo último, antes `node scripts/metrics/download-runs.js`), no escribe, no frena.
 * Lee la misma carpeta en la que baja download-runs.js: `TYCON_MAILBOX_DIR` si está puesta, si no la de la carpeta del
 * estado. Así la vista nunca mira una copia vieja mientras la descarga escribe en otro lado.
 *
 * Uso:   node brakes-week.js [--days N] [--now <fecha ISO>] [--dir <carpeta del buzón bajado>] [--all] [--json]
 *        En texto, las 25 filas con más bloqueos; --all las muestra todas.
 * Salida: 0 armó la lista (también «ningún bloqueo») · 2 no pude (sin la carpeta del buzón, o un argumento roto).
 * Casos: scripts/tests/brakes-week.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { readEnv } = require('../lib/legacy-names.js');

const DIA_MS = 24 * 60 * 60 * 1000;
const SIN_NOTICIAS_DIAS = 2;
const VIEJA_DIAS = 30;
// «mucho más en <sistema>»: la regla frena el triple de las decisiones de su freno que en cada otro sistema donde ese
// freno decidió 20 veces o más, y con 5 bloqueos como mínimo
const VECES_MAS = 3;
const MINIMO_PARA_COMPARAR = 5;
const DECISIONES_PARA_COMPARAR = 20;
// las filas que se muestran en texto; --all las muestra todas (y --json siempre)
const FILAS_A_LA_VISTA = 25;
const NOMBRE_SISTEMA = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };
// el registro de frenos de una máquina, descomprimido: más que esto no es un registro de una semana, y no se lee
const MAXIMO_DESCOMPRIMIDO = 64 * 1024 * 1024;
// el largo de un texto escrito por otra máquina en el resumen (regla, motivo, versión, carpeta)
const LARGO_DE_UN_TEXTO = 120;

/**
 * La carpeta del buzón bajado por omisión: la misma de download-runs.js, `TYCON_MAILBOX_DIR` o `corridas-buzon` en la
 * carpeta del estado de esta máquina.
 */
function carpetaPorOmision({ home = os.homedir(), env = process.env } = {}) {
  const variable = readEnv('TYCON_MAILBOX_DIR', { env, where: 'scripts/tools/brakes-week.js' });
  if (variable) return path.resolve(variable);
  return path.join(require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).stateDir(home), 'corridas-buzon');
}

/** Compara dos textos por sus caracteres, igual en toda máquina (sin depender del idioma de la terminal). */
const comparar = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Un JSON de la máquina, o null. */
function leerJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
}

/**
 * Las líneas de un `frenos.jsonl.gz`: `{ filas, rotas }` o `{ filas: [], problema }`. Lo escribe otra máquina: se
 * descomprime con tope, y una línea rota no tapa las demás pero se cuenta.
 */
function leerFrenos(file, { maximo = MAXIMO_DESCOMPRIMIDO } = {}) {
  let texto;
  try {
    texto = zlib.gunzipSync(fs.readFileSync(file), { maxOutputLength: maximo }).toString('utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { filas: [], problema: 'no está' };
    return { filas: [], problema: e.code === 'ERR_BUFFER_TOO_LARGE' ? 'el registro pasa el tope' : 'no se pudo leer' };
  }
  const filas = [];
  let rotas = 0;
  for (const l of texto.split('\n')) {
    if (!l.trim()) continue;
    try { const o = JSON.parse(l); if (o && typeof o === 'object') filas.push(o); else rotas += 1; } catch (_) { rotas += 1; }
  }
  return { filas, rotas };
}

/**
 * Las máquinas del buzón bajado: `[{ carpeta, id, sistema, version, dia, frenos: { filas, problema } }]`. Una carpeta
 * sin `registros/` (sólo corridas) no es una máquina con frenos: no sale.
 */
function maquinasDe(dir) {
  const out = [];
  // en orden de nombre: el orden de readdirSync cambia con el sistema de archivos, y con él las listas del resumen
  const entradas = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => comparar(a.name, b.name));
  for (const e of entradas) {
    if (!e.isDirectory()) continue;
    const reg = path.join(dir, e.name, 'registros');
    if (!fs.existsSync(reg)) continue;
    const place = leerJson(path.join(reg, 'place.json')) || {};
    const cobertura = leerJson(path.join(reg, 'cobertura.json')) || {};
    const medido = cobertura.fuentes && cobertura.fuentes.frenos ? cobertura.fuentes.frenos.estado === 'medido' : fs.existsSync(path.join(reg, 'frenos.jsonl.gz'));
    out.push({
      carpeta: e.name,
      // la huella de la máquina (upload-runs.js la escribe como `{ fingerprint }`): dos carpetas de la misma máquina, una
      id: place.machine_id && typeof place.machine_id.fingerprint === 'string' && place.machine_id.fingerprint ? place.machine_id.fingerprint : e.name,
      sistema: typeof place.platform === 'string' ? place.platform : null,
      version: place.install && typeof place.install.version === 'string' ? place.install.version : null,
      dia: typeof cobertura.fecha === 'string' ? cobertura.fecha : (typeof place.day === 'string' ? place.day : null),
      frenos: medido ? leerFrenos(path.join(reg, 'frenos.jsonl.gz')) : { filas: [], problema: 'no los midió' },
    });
  }
  return out;
}

/**
 * La cuenta de la ventana `[desde, hasta]` (ms): `{ filas, maquinas, sinNoticias, noMedidas }`. Una línea que dos
 * carpetas de la misma máquina traen (un nombre viejo y el nuevo) cuenta una vez.
 */
function contar(maquinas, { desde, hasta }) {
  const vistas = new Set();
  const grupos = new Map();
  // las decisiones de cada freno en cada sistema dentro de la ventana (pasó, frenó o pasó con firma): el denominador de
  // «mucho más en <sistema>»
  const decisiones = new Map();
  const sinNoticias = [];
  const noMedidas = [];
  const conLineasRotas = [];
  let viejas = 0;
  const conRegistro = new Set();
  const limiteNoticias = hasta - SIN_NOTICIAS_DIAS * DIA_MS;
  const cuentan = [];
  for (const m of maquinas) {
    const diaMs = m.dia ? Date.parse(`${m.dia}T23:59:59Z`) : NaN;
    // sin un día legible no se sabe si es vieja: se lista con lo que no se sabe, no se esconde entre las viejas
    if (!Number.isFinite(diaMs)) { noMedidas.push({ maquina: m.carpeta, motivo: 'no dice de qué día es', sistema: m.sistema }); continue; }
    // la que dejó de mandar se lista; la que no manda hace un mes es una carpeta vieja (otro nombre, una máquina que ya no
    // está) y sólo se cuenta
    if (diaMs < hasta - VIEJA_DIAS * DIA_MS) { viejas += 1; continue; }
    if (m.frenos.problema) { noMedidas.push({ maquina: m.carpeta, motivo: m.frenos.problema, sistema: m.sistema }); continue; }
    if (diaMs < limiteNoticias) sinNoticias.push({ maquina: m.carpeta, dia: m.dia, sistema: m.sistema });
    if (m.frenos.rotas) conLineasRotas.push({ maquina: m.carpeta, rotas: m.frenos.rotas });
    conRegistro.add(m.id);
    cuentan.push(m);
  }
  // los escapes de cada huella en cada máquina, con su hora, para saber si un bloqueo pasó después con una firma. Se juntan
  // los de todas las carpetas de la misma máquina antes de contar: el bloqueo y su firma pueden venir en carpetas
  // distintas (un nombre viejo y el nuevo), y el orden en que se leen no cambia la cuenta
  const escapesPorMaquina = new Map();
  for (const m of cuentan) {
    if (!escapesPorMaquina.has(m.id)) escapesPorMaquina.set(m.id, new Map());
    const escapes = escapesPorMaquina.get(m.id);
    for (const f of m.frenos.filas) {
      if (f.veredicto !== 'escape' || typeof f.sha256 !== 'string') continue;
      const t = Date.parse(f.ts);
      if (Number.isFinite(t)) escapes.set(f.sha256, [...(escapes.get(f.sha256) || []), t]);
    }
  }
  for (const m of cuentan) {
    const escapes = escapesPorMaquina.get(m.id);
    for (const f of m.frenos.filas) {
      const t = Date.parse(f.ts);
      if (!Number.isFinite(t) || t < desde || t > hasta) continue;
      // la máquina va en la clave: dos máquinas con la misma línea al mismo milisegundo son dos decisiones, y las dos
      // carpetas de una misma máquina comparten su huella
      const clave = [m.id, f.ts, f.sha256, f.freno, f.regla, f.veredicto, f.sesion].join('\u0000');
      if (vistas.has(clave)) continue;
      vistas.add(clave);
      const sistema = m.sistema || 'desconocido';
      const d = `${f.freno || '?'}\u0000${sistema}`;
      decisiones.set(d, (decisiones.get(d) || 0) + 1);
      if (f.veredicto !== 'bloqueo') continue;
      const k = [f.freno || '?', f.regla || '?', f.motivo || '', sistema].join('\u0000');
      if (!grupos.has(k)) grupos.set(k, { freno: f.freno || '?', regla: f.regla || '?', motivo: f.motivo || null, sistema, bloqueos: 0, maquinas: new Set(), porHuella: new Map(), conFirma: new Set(), versiones: new Set() });
      const g = grupos.get(k);
      g.bloqueos += 1;
      g.maquinas.add(m.id);
      if (m.version) g.versiones.add(m.version);
      const h = typeof f.sha256 === 'string' ? `${m.id}\u0000${f.sha256}` : null;
      if (h) g.porHuella.set(h, (g.porHuella.get(h) || 0) + 1);
      if (h && (escapes.get(f.sha256) || []).some((te) => te >= t)) g.conFirma.add(h);
    }
  }
  // la tasa de una regla en un sistema: sus bloqueos sobre las decisiones de su freno ahí. Una regla que frena el triple en
  // un sistema que en los otros que decidieron lo suficiente es la forma de un freno que lee mal en ese sistema
  const bloqueosDe = new Map();
  for (const g of grupos.values()) {
    const k = `${g.freno}\u0000${g.regla}\u0000${g.sistema}`;
    bloqueosDe.set(k, (bloqueosDe.get(k) || 0) + g.bloqueos);
  }
  const sistemas = [...new Set([...decisiones.keys()].map((d) => d.split('\u0000')[1]))];
  const tasa = (g, s) => (bloqueosDe.get(`${g.freno}\u0000${g.regla}\u0000${s}`) || 0) / (decisiones.get(`${g.freno}\u0000${s}`) || 1);
  const muchoMas = (g) => {
    if ((bloqueosDe.get(`${g.freno}\u0000${g.regla}\u0000${g.sistema}`) || 0) < MINIMO_PARA_COMPARAR) return false;
    const otros = sistemas.filter((s) => s !== g.sistema && (decisiones.get(`${g.freno}\u0000${s}`) || 0) >= DECISIONES_PARA_COMPARAR);
    return otros.length > 0 && otros.every((s) => tasa(g, g.sistema) >= VECES_MAS * tasa(g, s));
  };
  const filas = [...grupos.values()].map((g) => {
    return {
      freno: g.freno, regla: g.regla, motivo: g.motivo, sistema: g.sistema,
      bloqueos: g.bloqueos, maquinas: g.maquinas.size, comandos: g.porHuella.size,
      repetidos: [...g.porHuella.values()].filter((n) => n > 1).length,
      conFirma: g.conFirma.size,
      versiones: [...g.versiones].sort(),
      muchoMasEnEsteSistema: muchoMas(g),
    };
  }).sort((a, b) => b.bloqueos - a.bloqueos || comparar(a.regla, b.regla) || comparar(a.freno, b.freno)
    || comparar(a.sistema, b.sistema) || comparar(a.motivo || '', b.motivo || ''));
  // las máquinas que entraron en la cuenta: con su registro y con noticias del último mes (las viejas sólo se cuentan aparte)
  return { filas, maquinas: conRegistro.size, sinNoticias, noMedidas, conLineasRotas, viejas };
}

/**
 * Un texto que escribió otra máquina, para el resumen: sin caracteres de control ni de dirección (que en una terminal o
 * para un agente pueden hacerse pasar por otra cosa) y con un largo tope.
 */
function limpio(v, largo = LARGO_DE_UN_TEXTO) {
  const t = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/g, ' ').trim();
  return t.length > largo ? `${t.slice(0, largo - 1)}…` : t;
}

const nombreSistema = (s) => limpio(NOMBRE_SISTEMA[s] || s);

/** El texto para la coordinadora. */
function texto(r, { dias, todas = false }) {
  const l = [];
  const total = r.filas.reduce((n, f) => n + f.bloqueos, 0);
  l.push(r.maquinas === 0
    ? `Frenos de los últimos ${dias} días: ninguna máquina con su registro en el buzón, así que de los frenos no se sabe nada.`
    : `Frenos de los últimos ${dias} días: ${total === 0 ? 'ningún bloqueo' : `${total} bloqueo(s)`} en ${r.maquinas} máquina(s) con su registro.`);
  if (r.filas.length) {
    l.push('', 'regla (freno, motivo) · sistema · bloqueos · máquinas · comandos · insistidos · después con firma · versiones');
    for (const f of todas ? r.filas : r.filas.slice(0, FILAS_A_LA_VISTA)) {
      const motivo = f.motivo ? `, ${limpio(f.motivo)}` : '';
      const marca = f.muchoMasEnEsteSistema ? `  ← mucho más en ${nombreSistema(f.sistema)}` : '';
      const v = f.versiones.map((x) => limpio(x, 40));
      const versiones = v.length > 3 ? `${v[0]} … ${v[v.length - 1]}` : (v.join(', ') || '?');
      l.push(`  ${limpio(f.regla)} (${limpio(f.freno)}${motivo}) · ${nombreSistema(f.sistema)} · ${f.bloqueos} · ${f.maquinas} · ${f.comandos} · ${f.repetidos} · ${f.conFirma} · ${versiones}${marca}`);
    }
    if (!todas && r.filas.length > FILAS_A_LA_VISTA) l.push(`  … y ${r.filas.length - FILAS_A_LA_VISTA} fila(s) más, con menos bloqueos (--all las muestra)`);
    l.push('', 'Para mirar: una regla con «mucho más en» un sistema, o con comandos insistidos en varias máquinas, puede ser un falso positivo.',
      'Un bloqueo sin firma ni reintento se dejó o se hizo por otro camino: el registro no dice cuál.');
  }
  if (r.sinNoticias.length) l.push('', `Sin noticias en los últimos ${SIN_NOTICIAS_DIAS} días (de éstas no se sabe): ${r.sinNoticias.map((m) => `${limpio(m.maquina)}${m.dia ? ` (${limpio(m.dia, 20)})` : ''}`).join(', ')}.`);
  if (r.noMedidas.length) l.push('', `No midieron sus frenos: ${r.noMedidas.map((m) => `${limpio(m.maquina)} (${m.motivo})`).join(', ')}.`);
  if (r.conLineasRotas && r.conLineasRotas.length) l.push('', `Líneas del registro que no se pudieron leer (no entran en la cuenta): ${r.conLineasRotas.map((m) => `${limpio(m.maquina)} (${m.rotas})`).join(', ')}.`);
  if (r.viejas) l.push('', `${r.viejas} carpeta(s) sin noticias en ${VIEJA_DIAS} días (nombres viejos o máquinas que ya no están): no se listan.`);
  return l.join('\n');
}

function main(argv) {
  const valor = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json' || argv[i] === '--all') continue;
    if (['--days', '--now', '--dir'].includes(argv[i]) && argv[i + 1] !== undefined) { i++; continue; }
    console.error(`brakes-week: no entiendo «${argv[i]}». Uso: brakes-week.js [--days N] [--now <fecha ISO>] [--dir <carpeta>] [--all] [--json]`);
    return 2;
  }
  const dias = valor('--days') === undefined ? 7 : Number(valor('--days'));
  if (!Number.isInteger(dias) || dias < 1 || dias > 90) { console.error('brakes-week: --days es un número de 1 a 90'); return 2; }
  const hasta = valor('--now') === undefined ? Date.now() : Date.parse(valor('--now'));
  if (!Number.isFinite(hasta)) { console.error('brakes-week: --now no es una fecha'); return 2; }
  const dir = valor('--dir') || carpetaPorOmision();
  if (!fs.existsSync(dir)) {
    console.error(`brakes-week: no está el buzón bajado (${dir}): bajalo con node scripts/metrics/download-runs.js, o decí dónde con --dir.`);
    return 2;
  }
  const r = contar(maquinasDe(dir), { desde: hasta - dias * DIA_MS, hasta });
  if (argv.includes('--json')) console.log(JSON.stringify({ dias, ...r }, null, 2));
  else console.log(texto(r, { dias, todas: argv.includes('--all') }));
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { carpetaPorOmision, maquinasDe, contar, texto, leerFrenos, limpio, main, SIN_NOTICIAS_DIAS };
