'use strict';
/*
 * tabs/workdays.js — LA PESTAÑA «HORAS Y TOKENS» DEL SITIO DE LA ORGANIZACIÓN, SÓLO PARA QUIEN MANTIENE.
 *
 * Una tabla de los últimos 30 días por máquina con las horas que trabajaron sus sesiones de agente y los tokens que
 * consumieron. Los días los arma cada máquina (scripts/metrics/workday-upload.js), los sube a
 * `<maquina>/jornadas/v<versión>/<día>.json` y el sitio los baja a su espejo (`jornadas: true`, sources.js). El día es el
 * de cada máquina: la tabla muestra la fecha que trae el archivo, sin pasarla a ninguna zona.
 *
 * Dos horas por celda: «con el arnés trabajando» (el tiempo con al menos una sesión trabajando) y «de sesión» (la suma de
 * todas). La fila de total las suma por separado entre máquinas. 🔴 «NO MEDIDO» NUNCA ES CERO: una máquina sin archivo de
 * un día dice «no medido»; un archivo con otra forma, «no medido (no se entendió el archivo)»; una parte sin medir,
 * «horas/tokens no medidos» con el motivo al pasar el mouse.
 *
 * El costo es una estimación: los tokens de cada modelo (`tokens.por_modelo`, desde la versión 2 del día) por los precios
 * de `site.prices` de operations.json, en dólares por millón. Un día de la versión 1 dice «sin dato de modelo» y un modelo
 * sin precio, «sin precio para <modelo>»: ninguno de los dos suma cero. El modelo se busca por su nombre exacto y, si no
 * está, con el sufijo de la nube de Ollama (`-cloud` o `:cloud`), que la respuesta de Ollama no trae.
 *
 * Rutas (`maintainer`): GET /horas · GET /api/horas. Casos: scripts/tests/site-workdays.test.js.
 */
const fs = require('fs');
const path = require('path');
const TX = require('../texts.js');
const views = require('../views.js');
// los días de la tabla, con el mismo formato que el resto del sitio (el mes en letras), sin pasarlos a ninguna zona
const { textoDia } = require('../when.js');

const DIAS = 30;
// la evolución: 6 semanas, así que la pestaña lee 42 días; la tabla de cada día sigue mostrando 30
const SEMANAS = 6;
const DIAS_EVOLUCION = SEMANAS * 7;
// los colores de las personas en el gráfico, en orden fijo (la paleta de referencia, validada en claro y oscuro); de la
// novena persona en adelante van juntas en «otras», en gris
const SERIES = 8;
const MAQUINA = /^[a-z0-9][a-z0-9._-]*$/;
const DIA = /^\d{4}-\d{2}-\d{2}$/;
// un día de verdad: la forma y una fecha que existe (un 2026-13-45 tiene la forma y no es un día)
const esDia = (d) => {
  if (!DIA.test(d)) return false;
  const t = Date.parse(`${d}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d;
};
const ARCHIVO = /^(\d{4}-\d{2}-\d{2})\.json$/;
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const entero = (n) => Number.isInteger(n) && n >= 0;
const PARTES = ['lectura', 'escritura', 'cache'];
// la escritura de caché por plazo: parte de la lectura, con su propio precio (`site.prices.<modelo>.cache_escrita_*`)
const EXTRAS = ['cache_escrita_5m', 'cache_escrita_1h'];
// el nombre de un modelo como lo escriben las conversaciones; `sin_modelo` junta los tokens que llegaron sin él
const MODELO = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const SIN_MODELO = 'sin_modelo';
const texto = (s) => typeof s === 'string' && s.trim().length > 0;

/** Una parte del día (`horas` o `tokens`) con la forma esperada, o null. */
function parte(o, campos) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  if (o.medido === false) return texto(o.motivo) ? { medido: false, motivo: o.motivo } : null;
  if (o.medido !== true || !campos.every((k) => entero(o[k]))) return null;
  return Object.fromEntries([...campos.map((k) => [k, o[k]]), ['medido', true]]);
}

/** El reparto por modelo de la versión 2: `{ <modelo>: { lectura, escritura, cache } }`, o undefined si está mal formado. */
function reparto(pm) {
  if (!pm || typeof pm !== 'object' || Array.isArray(pm)) return undefined;
  const out = {};
  for (const [m, v] of Object.entries(pm)) {
    if (!MODELO.test(m) || !v || typeof v !== 'object' || !PARTES.every((k) => entero(v[k]))) return undefined;
    if (!EXTRAS.every((k) => v[k] === undefined || entero(v[k]))) return undefined;
    out[m] = { lectura: v.lectura, escritura: v.escritura, cache: v.cache };
    for (const k of EXTRAS) if (v[k]) out[m][k] = v[k];
  }
  return out;
}

/**
 * El día leído, validado: `{ ok: true, horas, tokens }` o `{ ok: false }` (otra versión, un campo que falta, un negativo).
 * Los tokens medidos traen `porModelo`: el reparto de la versión 2, o null si el día no lo tiene (la versión 1, o uno
 * rearmado con los tokens de antes).
 */
function validarDia(o, dia) {
  if (!o || typeof o !== 'object' || (o.v !== 1 && o.v !== 2) || o.dia !== dia || !texto(o.tz)) return { ok: false };
  const horas = parte(o.horas, ['arnes_segundos', 'sesion_segundos', 'sesiones']);
  const tokens = parte(o.tokens, PARTES);
  if (!horas || !tokens) return { ok: false };
  if (tokens.medido) {
    tokens.porModelo = null;
    if (o.v === 2 && o.tokens.por_modelo !== undefined) {
      tokens.porModelo = reparto(o.tokens.por_modelo);
      if (!tokens.porModelo) return { ok: false };
      // un reparto que no suma los totales no vale como costo: el día se lee igual, «sin dato de modelo»
      // y la escritura de caché de un modelo no puede pasar de su lectura
      const escritaDeMas = Object.values(tokens.porModelo).some((m) => EXTRAS.reduce((a, k) => a + (m[k] || 0), 0) > m.lectura);
      if (escritaDeMas || PARTES.some((k) => Object.values(tokens.porModelo).reduce((a, m) => a + m[k], 0) !== tokens[k])) tokens.porModelo = null;
    }
  }
  if (horas.medido && horas.arnes_segundos > horas.sesion_segundos) return { ok: false };
  // los tramos (opcionales): si no tienen la forma, el día se lee igual, sin tramos (sus horas se suman)
  if (horas.medido) { const t = tramosDe(o.horas.tramos, horas.arnes_segundos); if (t) horas.tramos = t; }
  return { ok: true, horas, tokens };
}

// los tramos van en segundos desde la medianoche UTC de la fecha: un día local cae entre las -14 h y las +38 h de ella
const MIN_TRAMO = -14 * 3600;
const MAX_TRAMO = 38 * 3600;
/** Los tramos del día validados: pares de enteros ordenados, sin pisarse, que suman las horas del día; o null. */
function tramosDe(tr, arnes) {
  if (!Array.isArray(tr)) return null;
  let fin = -Infinity; let suma = 0;
  const num = (n) => Number.isInteger(n) && n >= MIN_TRAMO && n <= MAX_TRAMO;
  for (const t of tr) {
    if (!Array.isArray(t) || t.length !== 2 || !num(t[0]) || !num(t[1]) || t[0] < fin || t[1] <= t[0]) return null;
    fin = t[1]; suma += t[1] - t[0];
  }
  // cada tramo se redondea a segundos por separado: la suma puede correrse un segundo por tramo
  return Math.abs(suma - arnes) <= tr.length ? tr.map((t) => [t[0], t[1]]) : null;
}

/** Los días de horas y tokens a partir de su texto: `{ <máquina>: { <día>: texto } }` → `{ maquinas: { <máquina>: { <día>: validado } } }`. */
function jornadasDe(crudo) {
  const maquinas = {};
  for (const [maq, dias] of Object.entries(crudo || {})) {
    if (!MAQUINA.test(maq)) continue;
    maquinas[maq] = {};
    for (const [dia, t] of Object.entries(dias || {})) {
      if (!esDia(dia)) continue;
      let o = null;
      try { o = typeof t === 'string' ? JSON.parse(t) : t; } catch { o = null; }
      maquinas[maq][dia] = validarDia(o, dia);
    }
  }
  return { maquinas };
}

/**
 * Los días del espejo del buzón: `<espejo>/<máquina>/jornadas/<día>.json`. Un archivo que no se puede leer, como «no se
 * entendió»; la carpeta de una máquina que no se puede leer va en `ilegibles` (`{ <máquina>: código }`, sin rutas) y
 * sigue en la tabla; el espejo entero que no se puede leer va en `problema`. Que no exista no es un problema: todavía no
 * llegó nada.
 */
function leerJornadas(dirBuzon) {
  const crudo = {};
  const ilegibles = {};
  // las que suben ejecuciones y ningún día de horas: una máquina con un arnés viejo. Una carpeta con sólo sus registros o
  // las huellas de la oficina (una máquina de laboratorio, o un nombre viejo de una máquina que ya sube con otro) no sube
  // ejecuciones y no cuenta. `ultimaEjecucion` dice el día de la ejecución más nueva de cada una (null si ningún nombre
  // trae fecha): la que no sube nada hace mucho es una máquina vieja, no una que haya que actualizar
  const sinJornadas = [];
  const ultimaEjecucion = {};
  let maquinas = [];
  try { maquinas = fs.readdirSync(dirBuzon, { withFileTypes: true }).filter((e) => e.isDirectory() && MAQUINA.test(e.name)).map((e) => e.name); } catch (e) {
    return e.code === 'ENOENT' ? { maquinas: {}, ilegibles } : { maquinas: {}, ilegibles, problema: e.code || 'error' };
  }
  for (const maq of maquinas) {
    let nombres = [];
    try { nombres = fs.readdirSync(path.join(dirBuzon, maq, 'jornadas')); } catch (e) {
      if (e.code !== 'ENOENT') { ilegibles[maq] = e.code || 'error'; continue; }
      const ejecuciones = ejecucionesDe(path.join(dirBuzon, maq));
      if (ejecuciones.hay) { sinJornadas.push(maq); ultimaEjecucion[maq] = ejecuciones.ultima; }
      continue;
    }
    crudo[maq] = {};
    for (const n of nombres) {
      const m = ARCHIVO.exec(n);
      if (!m) continue;
      try { crudo[maq][m[1]] = fs.readFileSync(path.join(dirBuzon, maq, 'jornadas', n), 'utf8'); } catch { crudo[maq][m[1]] = null; }
    }
  }
  // la carpeta del nombre viejo de una máquina queda en el buzón con las ejecuciones de antes. Que sea la misma máquina
  // lo dice la unión de carpetas que deja la bajada (`unida`, con su nueva); el parecido de los nombres no alcanza, porque
  // otra máquina con el mismo nombre puede seguir subiendo a la vieja. Se calla sólo si la nueva trae algún día de horas;
  // sin la unión, se avisa como siempre
  let union = {};
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(dirBuzon, '.carpetas-de-maquina.json'), 'utf8'));
    if (doc && typeof doc.carpetas === 'object' && doc.carpetas) union = doc.carpetas;
  } catch { /* sin la unión no se calla ninguna */ }
  const subeHoras = (m) => Object.prototype.hasOwnProperty.call(crudo, m) && Object.keys(crudo[m]).length > 0;
  const unidaAUnaConHoras = (vieja) => {
    const u = Object.prototype.hasOwnProperty.call(union, vieja) ? union[vieja] : null;
    return !!u && u.estado === 'unida' && typeof u.nueva === 'string' && subeHoras(u.nueva);
  };
  const avisables = sinJornadas.filter((m) => !unidaAUnaConHoras(m));
  // de cada carpeta, lo que dice su place.json: el día de su última subida y la huella de la máquina
  const subidas = {};
  const huellas = {};
  for (const maq of maquinas) {
    const l = lugarDe(path.join(dirBuzon, maq));
    if (l.dia) subidas[maq] = l.dia;
    if (l.huella) huellas[maq] = l.huella;
  }
  return { ...jornadasDe(crudo), ilegibles, sinJornadas: avisables, ultimaEjecucion: Object.fromEntries(avisables.map((m) => [m, ultimaEjecucion[m]])), subidas, huellas };
}

// el place.json que la máquina sube con sus registros cada día que sube (scripts/metrics/upload-runs.js): `day` es el de
// esa subida y `machine_id.fingerprint`, la huella de la máquina. Viene de otra máquina: sólo cuenta con su forma exacta
function lugarDe(dir) {
  let p = null;
  try { p = JSON.parse(fs.readFileSync(path.join(dir, 'registros', 'place.json'), 'utf8')); } catch { return {}; }
  if (!isObj(p)) return {};
  const dia = typeof p.day === 'string' && esDia(p.day) ? p.day : null;
  const f = isObj(p.machine_id) ? p.machine_id.fingerprint : null;
  return { dia, huella: typeof f === 'string' && /^[0-9a-f]{16}$/.test(f) ? f : null };
}

// una ejecución en la carpeta de una máquina: un `.json` suelto en su raíz (las demás cosas van en subcarpetas). Su día
// sale del nombre («…-2026-10-15T1249.json», «…-20261009135749-sin-cerrar.json»); el más nuevo es la última subida
const FECHA_EJECUCION = /(\d{4})-?(\d{2})-?(\d{2})(?:T|\d{6})/;
function ejecucionesDe(dir) {
  let hay = false; let ultima = null;
  let entradas = [];
  // una carpeta que no se puede listar se avisa, como antes: no se sabe si sube ejecuciones
  try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return { hay: true, ultima: null }; }
  for (const e of entradas) {
    if (!e.isFile() || e.name.startsWith('.') || !e.name.endsWith('.json')) continue;
    hay = true;
    const f = FECHA_EJECUCION.exec(e.name);
    const d = f ? `${f[1]}-${f[2]}-${f[3]}` : null;
    if (d && esDia(d) && (!ultima || d > ultima)) ultima = d;
  }
  return { hay, ultima };
}

const diaMas = (dia, n) => new Date(Date.parse(`${dia}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/**
 * La tabla: los 30 días que terminan en el más nuevo entre los archivos y `ayer` (del más nuevo al más viejo), las
 * máquinas, cada celda y el total de cada día. Celda: `{ estado: 'no_medido' | 'raro' | 'medido', horas, tokens,
 * horasMotivo, tokensMotivo }`. El total suma lo medido de cada máquina, cada hora por separado, y cuenta las no medidas.
 */
function armarTabla({ maquinas, ilegibles = {}, problema = null, sinJornadas = [], ultimaEjecucion = {}, subidas = {}, huellas = {} }, { ayer, dias: cuantos = DIAS }) {
  // una máquina cuya carpeta no se pudo leer sigue en la tabla, con sus celdas «no se pudo leer»
  const nombres = [...new Set([...Object.keys(maquinas), ...Object.keys(ilegibles)])].sort();
  // la tabla termina en el día más nuevo que se entendió: un archivo raro no corre la ventana
  let nuevo = ayer;
  for (const m of Object.keys(maquinas)) for (const [d, v] of Object.entries(maquinas[m])) if (v && v.ok && esDia(d) && d > nuevo) nuevo = d;
  const dias = Array.from({ length: cuantos }, (_, i) => diaMas(nuevo, -i));
  const celdas = {};
  const totales = {};
  for (const d of dias) {
    celdas[d] = {};
    const t = { arnes_segundos: 0, sesion_segundos: 0, lectura: 0, escritura: 0, cache: 0, no_medidas: 0, sin_tokens: 0, sin_horas: 0, con_horas: 0, con_tokens: 0 };
    for (const m of nombres) {
      const v = maquinas[m] ? maquinas[m][d] : null;
      let c;
      if (ilegibles[m]) c = { estado: 'ilegible', motivo: ilegibles[m] };
      else if (!v) c = { estado: 'no_medido' };
      else if (!v.ok) c = { estado: 'raro' };
      else {
        c = { estado: 'medido', horas: v.horas.medido ? v.horas : null, horasMotivo: v.horas.medido ? null : v.horas.motivo, tokens: v.tokens.medido ? v.tokens : null, tokensMotivo: v.tokens.medido ? null : v.tokens.motivo };
        if (c.horas) { t.arnes_segundos += c.horas.arnes_segundos; t.sesion_segundos += c.horas.sesion_segundos; t.con_horas += 1; }
        if (c.tokens) { t.lectura += c.tokens.lectura; t.escritura += c.tokens.escritura; t.cache += c.tokens.cache; t.con_tokens += 1; }
      }
      // una celda medida a medias tampoco entra entera en el total: se cuenta como sin medir
      // una máquina con horas y sin tokens (o al revés) no es «sin medir»: se cuenta aparte, por lo que le falta
      if (c.estado !== 'medido' || (!c.horas && !c.tokens)) t.no_medidas += 1;
      else if (!c.tokens) t.sin_tokens += 1;
      else if (!c.horas) t.sin_horas += 1;
      celdas[d][m] = c;
    }
    totales[d] = t;
  }
  // hasta qué día subió cada máquina: el primer día que todavía no se sabe. Del día más nuevo que trajo, el siguiente (un
  // día se arma cerrado). Del día de su place.json, el anterior: ese día es UTC, y una subida del 10 UTC puede ser del 9 a
  // la noche en la zona de la máquina, con el 9 todavía abierto
  // `contacto`, el último día en que la máquina subió algo (el de su place.json, o el siguiente a su día más nuevo): para
  // el aviso de «sin subir», que pregunta cuándo subió, no hasta qué día se sabe
  const ultimaSubida = {};
  const contacto = {};
  for (const m of nombres) {
    const lugar = Object.prototype.hasOwnProperty.call(subidas, m) ? subidas[m] : null;
    let u = lugar ? diaMas(lugar, -1) : null;
    let c = lugar;
    for (const [d, v] of Object.entries(maquinas[m] || {})) if (v && v.ok && esDia(d)) { const sig = diaMas(d, 1); if (!u || sig > u) u = sig; if (!c || sig > c) c = sig; }
    if (u) ultimaSubida[m] = u;
    if (c) contacto[m] = c;
  }
  return { dias, maquinas: nombres, celdas, totales, problema, sinJornadas: sinJornadas.slice().sort(), ultimaEjecucion, ultimaSubida, contacto, huellas };
}

// los decimales con coma en castellano, como el resto del sitio («2,1 h»); con punto en inglés
const decimal = (x, d, idioma) => (idioma === 'en' ? x.toFixed(d) : x.toFixed(d).replace('.', ','));
const horasDe = (s, idioma) => `${decimal(s / 3600, 1, idioma)} h`;
function abreviar(n) {
  if (n < 1000) return String(n);
  if (n < 1e6) return n < 1e4 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n / 1000)}k`;
  return n < 1e7 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1e6)}M`;
}

/** Las líneas de una celda (o del total): las dos horas con su nombre y los tokens. */
function lineas(idioma, { horas, tokens, horasMotivo, tokensMotivo }) {
  const t = (k, v) => TX.t(idioma, k, v);
  const out = [];
  if (horas) out.push(`<div>${esc(t('horas.arnes'))}: ${horasDe(horas.arnes_segundos, idioma)}</div>`, `<div>${esc(t('horas.sesion'))}: ${horasDe(horas.sesion_segundos, idioma)}</div>`);
  // el motivo va a la vista, no sólo al pasar el mouse
  else out.push(`<div>${esc(horasMotivo ? t('horas.noMedidasPorque', { que: t('horas.horasNoMedidas'), motivo: horasMotivo }) : t('horas.horasNoMedidas'))}</div>`);
  if (tokens) out.push(`<div>${esc(t('horas.tokens'))}: ${abreviar(tokens.lectura)} · ${abreviar(tokens.escritura)} · ${abreviar(tokens.cache)}</div>`);
  else out.push(`<div>${esc(tokensMotivo ? t('horas.noMedidasPorque', { que: t('horas.tokensNoMedidos'), motivo: tokensMotivo }) : t('horas.tokensNoMedidos'))}</div>`);
  return out.join('');
}

/** La tabla en HTML, en el idioma del pedido. */
function htmlTabla(tabla, idioma) {
  const t = (k, v) => TX.t(idioma, k, v);
  if (!tabla.maquinas.length) return `<p>${esc(t('horas.sinMaquinas'))}</p>`;
  const cab = `<tr><th>${esc(t('horas.dia'))}</th>${tabla.maquinas.map((m) => `<th>${esc(m)}</th>`).join('')}<th>${esc(t('horas.total'))}</th></tr>`;
  const filas = tabla.dias.slice(0, DIAS).map((d) => {
    const celdas = tabla.maquinas.map((m) => {
      const c = tabla.celdas[d][m];
      if (c.estado === 'no_medido') return `<td class="no-medido">${esc(t('horas.noMedido'))}</td>`;
      if (c.estado === 'raro') return `<td class="no-medido">${esc(t('horas.raro'))}</td>`;
      if (c.estado === 'ilegible') return `<td class="no-medido"><span title="${esc(c.motivo)}">${esc(t('horas.ilegible'))}</span></td>`;
      return `<td>${lineas(idioma, c)}</td>`;
    }).join('');
    const tot = tabla.totales[d];
    const sinMedir = (tot.no_medidas ? `<div>${esc(tot.no_medidas === 1 ? t('horas.sinMedir1') : t('horas.sinMedirN', { n: tot.no_medidas }))}</div>` : '')
      + (tot.sin_tokens ? `<div>${esc(tot.sin_tokens === 1 ? t('horas.sinTokens1') : t('horas.sinTokensN', { n: tot.sin_tokens }))}</div>` : '')
      + (tot.sin_horas ? `<div>${esc(tot.sin_horas === 1 ? t('horas.sinHoras1') : t('horas.sinHorasN', { n: tot.sin_horas }))}</div>` : '');
    // sin ninguna máquina medida, el total no es cero: es «no medido»; y lo mismo por separado para las horas y los
    // tokens: sin ninguna máquina con horas medidas, el total de horas dice «no medidas», no 0.0 h
    const ninguna = !tot.con_horas && !tot.con_tokens;
    const total = ninguna ? `<div>${esc(t('horas.noMedido'))}</div>${sinMedir}`
      : lineas(idioma, { horas: tot.con_horas ? { arnes_segundos: tot.arnes_segundos, sesion_segundos: tot.sesion_segundos } : null, tokens: tot.con_tokens ? tot : null }) + sinMedir;
    return `<tr><th scope="row">${esc(textoDia(d, idioma, 'fecha'))}</th>${celdas}<td class="total">${total}</td></tr>`;
  }).join('');
  return `<div class="desliza" tabindex="0"><table class="horas"><thead>${cab}</thead><tbody>${filas}</tbody></table></div>`;
}

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

// El costo estimado de un grupo de celdas: `usd` (null si ninguna tuvo costo), cuántos días de una persona con tokens no
// traen el reparto o traen tokens sin modelo (`sinModelo`; el de un equipo suma los de sus personas), y los modelos sin
// precio (`sinPrecio`). Un precio vale si trae sus tres
// números de cero en adelante; lo valida también el lector de operations.json. `conPrecio`: algún modelo con precio sumó.
// Sin ninguno, días medidos sin tokens junto a modelos sin precio (o sin modelo) no dan un cero: no hay costo.
const costoVacio = () => ({ usd: 0, conCosto: false, conPrecio: false, sinModelo: 0, sinPrecio: new Set(), sinPrecioCache: new Set() });
const numeroValido = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const precioValido = (p) => isObj(p) && PARTES.every((k) => typeof p[k] === 'number' && Number.isFinite(p[k]) && p[k] >= 0);
// el precio de un modelo: por su nombre exacto y, si no está, por su nombre de la nube de Ollama. Ollama contesta con el
// nombre sin el sufijo de la nube (pedido «gemma4:31b-cloud», responde «gemma4:31b»), y la tabla lo escribe como lo
// publica Ollama («gemma4:31b-cloud», «deepseek-v4-pro:cloud»). Sólo se agrega el sufijo, nunca se saca: un modelo
// con precio propio lo usa siempre
const tiene = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const SUFIJOS_NUBE = ['-cloud', ':cloud'];
function precioDe(tabla, m) {
  if (tiene(tabla, m)) return tabla[m];
  if (/[-:]cloud$/.test(m)) return null;
  for (const s of SUFIJOS_NUBE) if (tiene(tabla, m + s)) return tabla[m + s];
  return null;
}
function costeador(precios) {
  const tabla = isObj(precios) ? precios : {};
  return (tokens) => {
    const c = costoVacio();
    if (!tokens.porModelo) { c.sinModelo = 1; return c; }
    let sinModelo = false;
    // un día medido sin tokens cuesta cero de verdad: lo medido en cero no es «sin medir»
    if (!Object.keys(tokens.porModelo).length) c.conCosto = true;
    for (const [m, v] of Object.entries(tokens.porModelo)) {
      if (m === SIN_MODELO) { sinModelo = true; continue; }
      const p = precioDe(tabla, m);
      if (!precioValido(p)) { c.sinPrecio.add(m); continue; }
      // la escritura de caché sale de la lectura y se cobra con el precio de su plazo; sin ese precio no se cuenta (no
      // se cobra como entrada) y se dice
      const escrita = EXTRAS.reduce((a, k) => a + (v[k] || 0), 0);
      let usd = (v.lectura - escrita) * p.lectura + v.escritura * p.escritura + v.cache * p.cache;
      for (const k of EXTRAS) {
        if (!v[k]) continue;
        if (numeroValido(p[k])) usd += v[k] * p[k]; else c.sinPrecioCache.add(m);
      }
      c.usd += usd / 1e6;
      c.conCosto = true;
      c.conPrecio = true;
    }
    if (sinModelo) c.sinModelo = 1;
    return c;
  };
}
function sumarCosto(a, b) {
  if (b.conCosto) { a.usd += b.usd || 0; a.conCosto = true; }
  if (b.conPrecio) a.conPrecio = true;
  a.sinModelo += b.sinModelo;
  for (const m of b.sinPrecio) a.sinPrecio.add(m);
  for (const m of b.sinPrecioCache) a.sinPrecioCache.add(m);
}
// el costo se sabe si algo con precio sumó, o si todo lo medido fue cero sin nada sin precio ni sin modelo
const costoSabido = (c) => c.conCosto && (c.conPrecio || (![...c.sinPrecio].length && !c.sinModelo));
const cerrarCosto = (c) => ({ usd: costoSabido(c) ? c.usd : null, conCosto: c.conCosto, conPrecio: c.conPrecio, sinModelo: c.sinModelo, sinPrecio: [...c.sinPrecio].sort(), sinPrecioCache: [...c.sinPrecioCache].sort() });

/** El costo en texto: «US$ 12.00 estimado» y lo que no se contó, o por qué no hay costo; nunca cero sin medir. */
function textoCosto(c, t, idioma) {
  // los modelos sin precio se cuentan en el texto y se nombran aparte, en chico: la lista entera no entra en la ficha
  const n = c.sinPrecio.length;
  const sinPrecio = n ? t(n === 1 ? 'horas.sinPrecio1' : 'horas.sinPrecioN', { n }) : null;
  const lista = n ? `<div class="nota">${esc(t('horas.sinPrecioLista', { lista: c.sinPrecio.join(', ') }))}</div>` : '';
  const sinModelo = c.sinModelo ? (c.sinModelo === 1 ? t('horas.sinModelo1') : t('horas.sinModeloN', { n: c.sinModelo })) : null;
  const sinPrecioCache = c.sinPrecioCache && c.sinPrecioCache.length ? t('horas.sinPrecioCache', { lista: c.sinPrecioCache.join(', ') }) : null;
  if (c.usd === null) {
    if (!sinPrecio && !sinModelo) return esc(t('horas.noMedido'));
    return `${esc([sinPrecio, sinModelo ? t('horas.sinModelo') : null].filter(Boolean).join(' · '))}${lista}`;
  }
  const faltan = [sinModelo, sinPrecio, sinPrecioCache].filter(Boolean);
  // con algo sin contar, el número es un piso: lo dice el número mismo, no sólo la nota de abajo
  return `${esc(t(faltan.length ? 'horas.costoAlMenos' : 'horas.costoEstimado', { valor: decimal(c.usd, 2, idioma) }))}${faltan.length ? `<div class="nota">${esc(t('horas.costoParcial', { partes: faltan.join(' · ') }))}</div>` : ''}${lista}`;
}

/**
 * Las horas de una persona en un día, de las celdas de sus máquinas (una por máquina): `{ segundos, sumado }` o null si
 * ninguna trae horas. Con una sola máquina trabajando, las suyas. Con varias, la unión de sus tramos: las horas con al
 * menos un agente trabajando en alguna (con sus máquinas en una misma zona, no pasan de un día). Si a alguna le faltan
 * los tramos (un arnés de antes), se suman y `sumado` lo dice: pueden pisarse.
 */
function horasDelDia(celdas) {
  const con = celdas.filter((c) => c && c.estado === 'medido' && c.horas);
  if (!con.length) return null;
  const trabajaron = con.filter((c) => c.horas.arnes_segundos > 0);
  if (trabajaron.length <= 1) return { segundos: trabajaron.length ? trabajaron[0].horas.arnes_segundos : 0, sumado: false };
  if (!trabajaron.every((c) => c.horas.tramos)) return { segundos: trabajaron.reduce((a, c) => a + c.horas.arnes_segundos, 0), sumado: true };
  // los tramos de todas cuentan desde la misma medianoche UTC de la fecha: se juntan sin mirar la zona
  const todos = [];
  for (const c of trabajaron) for (const [a, b] of c.horas.tramos) todos.push([a, b]);
  todos.sort((x, y) => x[0] - y[0]);
  let total = 0; let cur = null;
  for (const [a, b] of todos) {
    if (!cur || a > cur[1]) { if (cur) total += cur[1] - cur[0]; cur = [a, b]; } else cur[1] = Math.max(cur[1], b);
  }
  if (cur) total += cur[1] - cur[0];
  return { segundos: total, sumado: false };
}

/**
 * El resumen de la semana para quien decide: la semana son los 7 días más nuevos de la tabla y la anterior, los 7 de
 * antes. Junta las máquinas de cada persona (`people.machines`: la máquina → `person`); una máquina sin persona sale con
 * su nombre. No salen las ocultas (`people.hidden_machines`) ni las que no trajeron horas medidas en ningún día de la
 * tabla (nombres viejos, máquinas de CI): `fuera` dice cuántas. 🔴 «NO MEDIDO» NUNCA ES CERO: una persona sin días
 * medidos tiene `segundos`, `promedioDia` y `tokens` en null; un día cuenta como medido si alguna de sus máquinas trae
 * horas medidas ese día, y el promedio es por día medido.
 * `diasConDato` dice cuántos de los 7 días trajeron algo medido de alguna máquina: comparar una semana con otra que
 * tiene menos días medidos engaña, y la pantalla lo dice en vez de poner la flecha.
 *   → { semana: { dias, promedioDia, tokens, sinMedir, diasConDato }, anterior: { dias, promedioDia, tokens,
 *       diasConDato }, personas: [{ persona, maquinas, segundos, diasMedidos, promedioDia, tokens }], fuera }
 */
function resumen(tabla, people, precios = null) {
  const p = isObj(people) ? people : {};
  const costoDe = costeador(precios);
  const duenos = isObj(p.machines) ? p.machines : {};
  const ocultas = isObj(p.hidden_machines) ? p.hidden_machines : {};
  const ocultaM = (m) => Object.prototype.hasOwnProperty.call(ocultas, m);
  const conHoras = (m) => tabla.dias.some((d) => { const c = tabla.celdas[d][m]; return c && c.estado === 'medido' && c.horas; });
  // la huella de la máquina (place.json): dos carpetas con la misma huella son la misma máquina (un nombre que cambió de
  // código, o que volvió a subir sus días desde otra carpeta)
  const huellas = isObj(tabla.huellas) ? tabla.huellas : {};
  const huellaDe = (m) => (typeof huellas[m] === 'string' ? huellas[m] : null);
  const equipoDe = (m) => (huellaDe(m) ? `h:${huellaDe(m)}` : `c:${m}`);
  const asignada = (m) => isObj(duenos[m]) && texto(duenos[m].person);
  // una carpeta sin persona con la huella de una que la tiene es de esa persona; si ninguna de esa huella tiene persona,
  // van todas juntas con el nombre de la primera (es una sola máquina, no dos filas)
  const porHuella = {};
  for (const m of Object.keys(duenos).sort()) if (asignada(m) && huellaDe(m) && !porHuella[huellaDe(m)]) porHuella[huellaDe(m)] = duenos[m].person;
  for (const m of tabla.maquinas.slice().sort()) if (!ocultaM(m) && huellaDe(m) && !porHuella[huellaDe(m)]) porHuella[huellaDe(m)] = m;
  const personaDe = (m) => (asignada(m) ? duenos[m].person : (huellaDe(m) && porHuella[huellaDe(m)]) || m);
  // sale la que trajo horas, y también su hermana de la misma huella (el mismo equipo con otra carpeta)
  const conHorasVisibles = new Set(tabla.maquinas.filter((m) => !ocultaM(m) && conHoras(m)).map(equipoDe));
  const visibles = tabla.maquinas.filter((m) => !ocultaM(m) && (conHoras(m) || conHorasVisibles.has(equipoDe(m))));
  const grupos = new Map();
  for (const m of visibles) { const k = personaDe(m); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(m); }
  // las celdas de un día de varias carpetas. Un día que la misma máquina subió por dos carpetas de la misma huella trae los
  // mismos tokens: cuenta una vez, con la más completa (con horas, después con tokens) o, si empatan, la que subió último.
  // Con tokens distintos son dos máquinas (una copia de la misma imagen, dos cuentas) y cuentan las dos
  const ultimas = isObj(tabla.ultimaSubida) ? tabla.ultimaSubida : {};
  const subidaDe = (m) => (Object.prototype.hasOwnProperty.call(ultimas, m) ? ultimas[m] : '');
  const rango = (c) => (!c ? -1 : c.estado === 'medido' ? (c.horas ? 3 : 2) : c.estado === 'no_medido' ? 0 : 1);
  const mismoDia = (a, b) => a.estado === 'medido' && b.estado === 'medido' && (a.tokens && b.tokens
    ? PARTES.every((k) => a.tokens[k] === b.tokens[k])
    : !a.tokens && !b.tokens && !!a.horas && !!b.horas && a.horas.arnes_segundos === b.horas.arnes_segundos);
  const celdasDelDia = (maqs, d) => {
    const grupos = new Map();
    for (const m of maqs) {
      const c = tabla.celdas[d][m];
      if (!c) continue;
      const k = equipoDe(m);
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k).push({ m, c });
    }
    const out = [];
    for (const g of grupos.values()) {
      g.sort((x, y) => rango(y.c) - rango(x.c) || (subidaDe(y.m) > subidaDe(x.m) ? 1 : subidaDe(y.m) < subidaDe(x.m) ? -1 : 0));
      const quedan = [];
      for (const x of g) {
        // sin archivo no suma nada si otra carpeta de la máquina trae el día
        if (x.c.estado === 'no_medido' && quedan.length) continue;
        if (quedan.some((q) => mismoDia(q.c, x.c))) continue;
        quedan.push(x);
      }
      out.push(...quedan.map((x) => x.c));
    }
    return out;
  };
  const medir = (maqs, dias) => {
    let segundos = 0; let dm = 0; let tokens = 0; let conTokens = false; let sumados = 0;
    const costo = costoVacio();
    for (const d of dias) {
      const cs = celdasDelDia(maqs, d);
      const h = horasDelDia(cs);
      // el costo del día de la persona: «sin dato de modelo» cuenta días, aunque falte en dos de sus máquinas
      const delDia = costoVacio();
      for (const c of cs) {
        if (c.estado !== 'medido' || !c.tokens) continue;
        tokens += c.tokens.lectura + c.tokens.escritura; conTokens = true; sumarCosto(delDia, costoDe(c.tokens));
      }
      delDia.sinModelo = Math.min(1, delDia.sinModelo);
      sumarCosto(costo, delDia);
      if (h) { segundos += h.segundos; dm += 1; if (h.sumado) sumados += 1; }
    }
    return { segundos: dm ? segundos : null, diasMedidos: dm, promedioDia: dm ? segundos / dm : null, tokens: conTokens ? tokens : null, costo: cerrarCosto(costo), sumados };
  };
  const semana = tabla.dias.slice(0, 7);
  const anterior = tabla.dias.slice(7, 14);
  const conDato = (dias) => dias.filter((d) => visibles.some((m) => { const c = tabla.celdas[d][m]; return c && c.estado === 'medido' && (c.horas || c.tokens); })).length;
  // una máquina sin persona asignada va con su nombre, y lo dice: no es una persona (una persona con dos máquinas sin
  // asignar saldría como dos)
  // sin persona: ninguna de sus carpetas tiene una, ni la tiene otra carpeta de su misma huella
  const huellasConPersona = new Set(Object.keys(duenos).filter((m) => asignada(m) && huellaDe(m)).map(huellaDe));
  const sinDueno = (maqs) => !maqs.some((m) => asignada(m) || (huellaDe(m) && huellasConPersona.has(huellaDe(m))));
  // cada día de la tabla, por persona: medido (con sus horas, y si se sumaron), horas no medidas, sin actividad o sin
  // subir. Sin actividad, sólo si se sabe: alguna máquina subió después de ese día y no lo armó (no hubo ninguna sesión), y
  // ninguna otra que venía subiendo quedó sin subirlo. Una que no subía nada desde una semana antes de ese día no cuenta
  // (apagada o retirada): si no, una máquina vieja dejaría para siempre los días en «sin subir»
  const ultimaDe = (maqs) => maqs.map(subidaDe).filter(Boolean).sort().pop() || null;
  const estadoSinArchivo = (maqs, d) => {
    // por máquina: las carpetas de una misma huella cuentan con la que subió último
    const porEquipo = new Map();
    for (const m of maqs) { const k = equipoDe(m); if (!porEquipo.has(k) || subidaDe(m) > porEquipo.get(k)) porEquipo.set(k, subidaDe(m)); }
    const subidas = [...porEquipo.values()];
    const sabe = subidas.filter((u) => u > d);
    const debe = subidas.filter((u) => u && u <= d && u >= diaMas(d, -7));
    return sabe.length && !debe.length ? 'sin_actividad' : 'sin_subir';
  };
  const estadosDe = (maqs) => Object.fromEntries(tabla.dias.slice(0, DIAS).map((d) => {
    const cs = celdasDelDia(maqs, d);
    const h = horasDelDia(cs);
    if (h) return [d, { estado: 'medido', segundos: h.segundos, sumado: h.sumado }];
    if (cs.some((c) => c.estado === 'medido')) return [d, { estado: 'horas_no_medidas' }];
    if (cs.some((c) => c.estado === 'raro' || c.estado === 'ilegible')) return [d, { estado: 'no_medido' }];
    return [d, { estado: estadoSinArchivo(maqs, d) }];
  }));
  const personas = [...grupos.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([persona, maqs]) => ({ persona, sinPersona: sinDueno(maqs), maquinas: maqs.slice().sort(), ...medir(maqs, semana), ultimaSubida: ultimaDe(maqs), dias: estadosDe(maqs) }));
  const equipo = (dias) => {
    const filas = [...grupos.values()].map((maqs) => medir(maqs, dias));
    const dm = filas.reduce((a, f) => a + f.diasMedidos, 0);
    const seg = filas.reduce((a, f) => a + (f.segundos || 0), 0);
    const tok = filas.filter((f) => f.tokens !== null);
    const costo = costoVacio();
    for (const f of filas) sumarCosto(costo, f.costo);
    return { dias, promedioDia: dm ? seg / dm : null, tokens: tok.length ? tok.reduce((a, f) => a + f.tokens, 0) : null, costo: cerrarCosto(costo), diasConDato: conDato(dias) };
  };
  let sinMedir = 0;
  // los días con horas y sin tokens: los tokens de la semana los dejan afuera, y la ficha lo dice
  let tokensSinMedir = 0;
  // por máquina (las carpetas de una misma huella cuentan una vez)
  const equipos = new Map();
  for (const m of visibles) { const k = equipoDe(m); if (!equipos.has(k)) equipos.set(k, []); equipos.get(k).push(m); }
  for (const maqs of equipos.values()) for (const d of semana) {
    const cs = celdasDelDia(maqs, d).filter((c) => c.estado === 'medido' && c.horas);
    if (!cs.length) sinMedir += 1;
    else if (cs.some((c) => !c.tokens)) tokensSinMedir += 1;
  }
  // hasta 6 semanas enteras, de la más nueva a la más vieja; una persona sin días medidos en una semana va en null
  const semanas = [];
  for (let i = 0; i < SEMANAS && (i + 1) * 7 <= tabla.dias.length; i++) {
    const ds = tabla.dias.slice(i * 7, i * 7 + 7);
    const porPersona = {};
    let tokens = 0; let conTokens = false; let medida = false;
    for (const [persona, maqs] of grupos) {
      const f = medir(maqs, ds);
      porPersona[persona] = f.segundos;
      if (f.segundos !== null) medida = true;
      if (f.tokens !== null) { tokens += f.tokens; conTokens = true; }
    }
    semanas.push({ desde: ds[6], hasta: ds[0], porPersona, tokens: conTokens ? tokens : null, medida, diasConDato: conDato(ds) });
  }
  // sin horas: las que subieron alguna ejecución en los últimos 30 días (o sin fecha en el nombre) se avisan, para que
  // se actualicen; las de antes son máquinas viejas y sólo se nombran, con el día de su última subida
  const desde = tabla.dias.length ? diaMas(tabla.dias[0], -(DIAS - 1)) : null;
  const ejecs = isObj(tabla.ultimaEjecucion) ? tabla.ultimaEjecucion : {};
  const sinHoras = []; const viejas = [];
  for (const m of (tabla.sinJornadas || []).filter((x) => !ocultaM(x))) {
    const u = Object.prototype.hasOwnProperty.call(ejecs, m) ? ejecs[m] : null;
    if (u && desde && u < desde) viejas.push({ maquina: m, ultima: u }); else sinHoras.push(m);
  }
  // las máquinas que no suben nada hace más de 2 días hábiles (el fin de semana no cuenta: un lunes no avisa de quien
  // subió el viernes). Una que no sube hace más de 30 días ya no se avisa: es una máquina vieja
  const hoy = tabla.dias.length ? diaMas(tabla.dias[0], 1) : null;
  const habilesEntre = (a, b) => { let n = 0; for (let d = diaMas(a, 1); d < b; d = diaMas(d, 1)) if (!esFinde(d)) n += 1; return n; };
  // por máquina: de las carpetas de una misma huella, la que subió último. Dos copias de una misma máquina (tokens
  // distintos el mismo día) comparten huella: si una deja de subir y la otra no, no se avisa
  const contactos = isObj(tabla.contacto) ? tabla.contacto : {};
  const contactoDe = (m) => (Object.prototype.hasOwnProperty.call(contactos, m) ? contactos[m] : '');
  const sinSubir = [];
  if (hoy) {
    for (const f of personas) {
      const porEquipo = new Map();
      for (const m of f.maquinas) { const k = equipoDe(m); if (!porEquipo.has(k) || contactoDe(m) > contactoDe(porEquipo.get(k))) porEquipo.set(k, m); }
      for (const m of porEquipo.values()) {
        const c = contactoDe(m);
        if (c && c >= diaMas(hoy, -DIAS) && habilesEntre(c, hoy) > 2) sinSubir.push({ maquina: m, persona: f.persona, sinPersona: f.sinPersona, desde: c });
      }
    }
  }
  return { semana: { ...equipo(semana), sinMedir, tokensSinMedir }, anterior: equipo(anterior), personas, fuera: tabla.maquinas.length - visibles.length, semanas, sinHoras, viejas, sinSubir };
}

/** El resumen en HTML: cuatro fichas (la del costo, estimado) y la tabla por persona, con su costo estimado. */
/** El nombre de una fila de «Por persona»: una máquina sin persona asignada lo dice. */
const nombreDeFila = (p, t) => (p.sinPersona ? t('horas.maquinaSinPersona', { maquina: p.persona }) : p.persona);

function htmlResumen(r, idioma) {
  const t = (k, v) => TX.t(idioma, k, v);
  const nm = esc(t('horas.noMedido'));
  const h = (s) => (s === null ? nm : horasDe(s, idioma));
  const tk = (n) => (n === null ? nm : abreviar(n));
  // la anterior con menos días medidos que ésta no se compara: lo dice, sin flecha (una semana de 3 días contra una de
  // 7 hace creer que el consumo bajó)
  const parejas = r.semana.diasConDato === r.anterior.diasConDato;
  const incompleta = r.anterior.diasConDato < 7 && r.anterior.diasConDato > 0 ? ` (${t('horas.diasDe7', { n: r.anterior.diasConDato })})` : '';
  const ant = (v, ahora, antes) => {
    // la flecha sólo cuando las dos semanas se midieron, y los mismos días: si no, no hay comparación
    const flecha = !parejas || ahora === null || antes === null || antes === undefined ? '' : ahora > antes ? ' ↑' : ahora < antes ? ' ↓' : ' =';
    return `<div class="ficha-ant">${esc(t('horas.anterior', { valor: v }) + (antes === null || antes === undefined ? '' : incompleta))}${flecha}</div>`;
  };
  const ficha = (titulo, valor, extra = '') => `<div class="ficha"><div class="ficha-titulo">${esc(titulo)}</div><div class="ficha-valor">${valor}</div>${extra}</div>`;
  const dias = r.semana.dias;
  const titulo = dias.length ? `<h2>${esc(t('horas.semanaTitulo', { desde: textoDia(dias[dias.length - 1], idioma), hasta: textoDia(dias[0], idioma, 'fecha') }))}</h2>` : '';
  const fichas = `<div class="fichas">${ficha(t('horas.fichaHoras'), h(r.semana.promedioDia), ant(r.anterior.promedioDia === null ? t('horas.noMedido') : horasDe(r.anterior.promedioDia, idioma), r.semana.promedioDia, r.anterior.promedioDia))}`
    + `${ficha(t('horas.fichaTokens'), tk(r.semana.tokens), ant(r.anterior.tokens === null ? t('horas.noMedido') : abreviar(r.anterior.tokens), r.semana.tokens, r.anterior.tokens)
      + (r.semana.tokensSinMedir ? `<div class="ficha-ant">${esc(r.semana.tokensSinMedir === 1 ? t('horas.tokensFaltan1') : t('horas.tokensFaltanN', { n: r.semana.tokensSinMedir }))}</div>` : ''))}`
    + `${ficha(t('horas.fichaSinMedir'), String(r.semana.sinMedir))}${ficha(t('horas.fichaCosto'), textoCosto(r.semana.costo, t, idioma))}</div>`;
  const filas = r.personas.map((f) => `<tr><th scope="row">${esc(nombreDeFila(f, t))}${f.maquinas.length > 1 || f.maquinas[0] !== f.persona ? `<div class="maquinas">${esc(t('horas.maquinasDe', { lista: f.maquinas.join(', ') }))}</div>` : ''}</th>`
    + `<td>${h(f.promedioDia)}</td><td>${h(f.segundos)}</td><td>${esc(t('horas.nDe7', { n: f.diasMedidos }))}</td><td>${tk(f.tokens)}</td><td>${textoCosto(f.costo, t, idioma)}</td></tr>`).join('');
  const tabla = r.personas.length ? `<h3>${esc(t('horas.porPersona'))}</h3><div class="desliza" tabindex="0"><table class="horas-personas"><thead><tr><th>${esc(t('horas.persona'))}</th><th>${esc(t('horas.promedioDia'))}</th><th>${esc(t('horas.totalSemana'))}</th><th>${esc(t('horas.diasMedidos'))}</th><th>${esc(t('horas.tokensSinCache'))}</th><th>${esc(t('horas.costoColumna'))}</th></tr></thead><tbody>${filas}</tbody></table></div>` : '';
  const fuera = r.fuera ? `<p class="nota">${esc(r.fuera === 1 ? t('horas.fuera1') : t('horas.fueraN', { n: r.fuera }))}</p>` : '';
  // un solo aviso con todas las máquinas que hay que actualizar, y una nota chica con las viejas
  const sh = r.sinHoras || [];
  const ss = r.sinSubir || [];
  const avisos = (ss.length ? `<p class="aviso">${esc(t('horas.sinSubirAviso', { lista: ss.map((x) => t(x.sinPersona ? 'horas.sinSubirMaquina' : 'horas.sinSubirDesde', { maquina: x.maquina, persona: x.persona, dia: textoDia(x.desde, idioma) })).join(', ') }))}</p>` : '')
    + (sh.length ? `<p class="aviso">${esc(sh.length === 1 ? t('horas.sinHoras', { maquina: sh[0] }) : t('horas.sinHorasVarias', { lista: sh.join(', ') }))}</p>` : '')
    + ((r.viejas || []).length ? `<p class="nota">${esc(t('horas.maquinasViejas', { n: DIAS, lista: r.viejas.map((v) => t('horas.maquinaVieja', { maquina: v.maquina, dia: textoDia(v.ultima, idioma) })).join(', ') }))}</p>` : '');
  // cómo se cuentan las horas de una persona: la unión de los tramos de sus máquinas, y la suma si alguna no los sube
  const comoSeSuman = `<p class="nota">${esc(t('horas.notaParalelo'))}</p>`;
  return `${titulo}${avisos}${fichas}${comoSeSuman}${tabla}${fuera}`;
}

/**
 * La evolución en dos gráficos chicos, uno por medida (nunca dos escalas en el mismo): horas por persona apiladas por
 * semana, y tokens sin caché por semana. Una semana sin medir queda vacía y rotulada, nunca en cero. Cada barra dice su
 * valor al pasar el mouse; la leyenda nombra a cada persona, y la tabla por persona y la diaria son la vista en tabla.
 */
function htmlSemanas(r, idioma) {
  const t = (k, v) => TX.t(idioma, k, v);
  const semanas = (r.semanas || []).slice().reverse();
  if (!semanas.length) return '';
  const nombres = r.personas.map((p) => p.persona);
  const etiquetas = r.personas.map((p) => nombreDeFila(p, t));
  const color = (i) => (i < SERIES ? `var(--serie-${i + 1})` : 'var(--nm)');
  const W = 640; const H = 200; const IZQ = 48; const ABAJO = 24; const ARRIBA = 10;
  const ancho = (W - IZQ - 10) / semanas.length;
  const barra = Math.min(48, ancho * 0.6);
  const ejeX = (i) => IZQ + i * ancho + (ancho - barra) / 2;
  const fecha = (d) => textoDia(d, idioma);
  const grafico = (titulo, valores, formato, pila) => {
    const max = Math.max(1, ...valores.map((v) => (pila ? v.reduce((a, x) => a + (x.valor || 0), 0) : v || 0)));
    const y = (v) => ARRIBA + (H - ABAJO - ARRIBA) * (1 - v / max);
    const grilla = [0, max / 2, max].map((v) => `<line class="grilla" x1="${IZQ}" x2="${W - 10}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="eje" x="${IZQ - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${esc(formato(v))}</text>`).join('');
    const barras = semanas.map((s, i) => {
      const x = ejeX(i);
      // una semana con menos de 7 días medidos lleva su marca arriba de la barra y lo dice al pasar el mouse
      const falta = s.medida && Number.isInteger(s.diasConDato) && s.diasConDato < 7;
      const deDias = falta ? ` (${t('horas.diasDe7', { n: s.diasConDato })})` : '';
      const marca = (tope) => (falta ? `<text class="incompleta" x="${(x + barra / 2).toFixed(1)}" y="${Math.max(ARRIBA + 9, tope - 4).toFixed(1)}" text-anchor="middle">${s.diasConDato}/7</text>` : '');
      const etiqueta = `<text class="eje" x="${(x + barra / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle">${esc(fecha(s.desde))}</text>`;
      if (!s.medida) return `${etiqueta}<text class="sin-medir" x="${(x + barra / 2).toFixed(1)}" y="${(H - ABAJO - 6).toFixed(1)}" text-anchor="middle">${esc(t('horas.sinMedirCorto'))}</text>`;
      if (!pila) {
        const v = valores[i];
        if (v === null) return `${etiqueta}<text class="sin-medir" x="${(x + barra / 2).toFixed(1)}" y="${(H - ABAJO - 6).toFixed(1)}" text-anchor="middle">${esc(t('horas.sinMedirCorto'))}</text>`;
        return `${etiqueta}<rect class="barra-tokens" x="${x.toFixed(1)}" y="${y(v).toFixed(1)}" width="${barra.toFixed(1)}" height="${(y(0) - y(v)).toFixed(1)}" rx="2"><title>${esc(`${s.desde} a ${s.hasta}: ${formato(v)}${deDias}`)}</title></rect>${marca(y(v))}`;
      }
      let base = 0;
      const partes = valores[i].filter((p) => p.valor).map((p) => {
        const y0 = y(base); base += p.valor; const y1 = y(base);
        // 2 px de superficie entre partes: cada persona se distingue también sin el color
        return `<rect class="barra-persona" x="${x.toFixed(1)}" y="${y1.toFixed(1)}" width="${barra.toFixed(1)}" height="${Math.max(0, y0 - y1 - 2).toFixed(1)}" rx="2" style="fill:${color(p.i)}"><title>${esc(`${p.persona} · ${s.desde} a ${s.hasta}: ${formato(p.valor)}${deDias}`)}</title></rect>`;
      }).join('');
      return `${etiqueta}${partes}${marca(y(base))}`;
    }).join('');
    // en una pantalla angosta el gráfico se desliza en vez de achicarse hasta que los rótulos no se leen
    return `<div class="desliza" tabindex="0"><figure class="grafico"><figcaption>${esc(titulo)}</figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(titulo)}">${grilla}${barras}</svg></figure></div>`;
  };
  const horas = semanas.map((s) => nombres.map((persona, i) => ({ persona, i, valor: s.porPersona[persona] })).filter((p) => p.valor !== null));
  const leyenda = `<ul class="leyenda">${nombres.map((n, i) => `<li><span class="muestra" style="background:${color(i)}"></span>${esc(i < SERIES ? etiquetas[i] : `${etiquetas[i]} (${t('horas.otras')})`)}</li>`).join('')}</ul>`;
  return `<h3>${esc(t('horas.evolucion'))}</h3>${grafico(t('horas.graficoHoras'), horas, (v) => horasDe(v, idioma), true)}${leyenda}${grafico(t('horas.graficoTokens'), semanas.map((s) => s.tokens), abreviar, false)}`;
}

// sábado o domingo: la columna va sombreada (los feriados no se saben: el sitio no tiene calendario)
const esFinde = (d) => { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); return w === 0 || w === 6; };

/**
 * La tabla de cada día por persona: las horas con al menos un agente trabajando en alguna de sus máquinas, o qué pasó
 * ese día: «—» sin actividad, «sin subir», «horas no medidas» o «no medido».
 */
function htmlDiaPorPersona(tabla, r, idioma) {
  const t = (k, v) => TX.t(idioma, k, v);
  const dias = tabla.dias.slice(0, DIAS);
  const fin = (d) => (esFinde(d) ? ' class="finde"' : '');
  // el día como en los gráficos (día/mes): la página no mezcla «11-27» con «27/11»
  const cab = `<tr><th>${esc(t('horas.persona'))}</th>${dias.map((d) => `<th${fin(d)}>${esc(textoDia(d, idioma))}</th>`).join('')}</tr>`;
  const filas = r.personas.map((p) => {
    const celdas = dias.map((d) => {
      const e = (p.dias && p.dias[d]) || { estado: 'no_medido' };
      const clase = (k) => ` class="${[k, esFinde(d) ? 'finde' : ''].filter(Boolean).join(' ')}"`;
      if (e.estado === 'medido') return `<td${fin(d)}>${horasDe(e.segundos, idioma)}${e.sumado ? `<div class="nota" title="${esc(t('horas.sumadoTitulo'))}">${esc(t('horas.sumado'))}</div>` : ''}</td>`;
      if (e.estado === 'sin_actividad') return `<td${clase('sin-actividad')} title="${esc(t('horas.sinActividadTitulo'))}">—</td>`;
      if (e.estado === 'sin_subir') return `<td${clase('no-medido')} title="${esc(t('horas.sinSubirTitulo'))}">${esc(t('horas.sinSubir'))}</td>`;
      if (e.estado === 'horas_no_medidas') return `<td${clase('no-medido')} title="${esc(t('horas.horasNoMedidasTitulo'))}">${esc(t('horas.horasNoMedidas'))}</td>`;
      return `<td${clase('no-medido')}>${esc(t('horas.noMedido'))}</td>`;
    }).join('');
    return `<tr><th scope="row">${esc(nombreDeFila(p, t))}</th>${celdas}</tr>`;
  }).join('');
  // 30 columnas no entran en la pantalla: se dice que hay más y hacia dónde
  return `<p class="desliza-aviso">${esc(t('horas.deslizaAviso', { n: dias.length }))}</p><div class="desliza" tabindex="0"><table class="por-persona"><thead>${cab}</thead><tbody>${filas}</tbody></table></div>`;
}

function crearRutas({ fuentes, log = () => {}, ahora = Date.now } = {}) {
  const solo = ['maintainer'];
  // la página lee 42 días (la evolución de 6 semanas); /api/horas sigue dando los 30 de siempre
  const tabla = (dias = DIAS) => {
    let jornadas = { maquinas: {} };
    try { jornadas = typeof fuentes.jornadas === 'function' ? fuentes.jornadas() : jornadas; } catch (e) { log(`horas y tokens: no se pudieron leer los días (${e.code || e.message})`); }
    const t = armarTabla(jornadas, { ayer: diaMas(new Date(ahora()).toISOString().slice(0, 10), -1), dias });
    if (t.problema) log(`horas y tokens: el espejo del buzón no se pudo leer (${t.problema})`);
    for (const [m, codigo] of Object.entries(jornadas.ilegibles || {})) log(`horas y tokens: los días de ${m} no se pudieron leer (${codigo})`);
    return t;
  };
  return [
    {
      method: 'GET', path: '/horas', needs: solo, pestana: { id: 'horas', titulo: 'Horas y tokens', orden: 50 },
      handler: (ctx) => {
        const idioma = views.idiomaDe(ctx);
        const tab = tabla(DIAS_EVOLUCION);
        // el espejo que no se pudo leer se dice arriba: la tabla vacía no es «no llegó nada»
        const aviso = tab.problema ? `<p>${esc(TX.t(idioma, 'horas.espejoIlegible', { motivo: tab.problema }))}</p>` : '';
        let people = null;
        let precios = null;
        try {
          const c = typeof fuentes.config === 'function' ? fuentes.config() : null;
          people = c && c.people;
          precios = c && c.site && c.site.prices;
        } catch (e) { log(`horas y tokens: no se pudo leer la configuración de personas y precios (${e.code || e.message})`); }
        const r = tab.maquinas.length ? resumen(tab, people, precios) : null;
        const porMaquina = `<details class="dia-a-dia"><summary>${esc(TX.t(idioma, 'horas.diaPorMaquina'))}</summary>${htmlTabla(tab, idioma)}</details>`;
        const diario = `<details class="dia-a-dia"><summary>${esc(TX.t(idioma, 'horas.diaPorDia'))}</summary>${r ? htmlDiaPorPersona(tab, r, idioma) : ''}${porMaquina}</details>`;
        const cuerpo = `<p class="lede">${esc(TX.t(idioma, 'horas.lede'))}</p>${aviso}${r ? htmlResumen(r, idioma) + htmlSemanas(r, idioma) : ''}${diario}`;
        return { status: 200, tipo: 'text/html; charset=utf-8', cuerpo: views.layout(ctx, TX.t(idioma, 'pestana.horas'), cuerpo) };
      },
    },
    { method: 'GET', path: '/api/horas', needs: solo, handler: () => ({ status: 200, tipo: 'application/json; charset=utf-8', cuerpo: JSON.stringify(tabla()) }) },
  ];
}

module.exports = { crearRutas, leerJornadas, jornadasDe, validarDia, armarTabla, htmlTabla, abreviar, resumen, htmlResumen, htmlSemanas, htmlDiaPorPersona };
