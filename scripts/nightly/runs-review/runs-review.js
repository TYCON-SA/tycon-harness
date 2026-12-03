#!/usr/bin/env node
'use strict';
/*
 * runs-review.js — LA REVISIÓN NOCTURNA DE LAS EJECUCIONES: LEE LAS NUEVAS DEL BUZÓN Y DICE CUÁLES TUVIERON FALLAS DEL
 * ARNÉS.
 *
 * Cada noche, sin modelo: baja el buzón (las conversaciones, sólo las de la ventana: download-runs.js --threads-since),
 * lee cada ejecución, le pasa las reglas de rules.js y deja una ficha POR CAUSA (regla y categoría) en
 * `inbox/runs-review/`, con la ficha común del ciclo de la noche (scripts/nightly/findings/cycle.js): adentro, la lista
 * de las ejecuciones que la traen. El estado de la pasada va en `inbox/runs-review/last-run.json`, que lee el resumen
 * diario. El id de cada ejecución es el de la pestaña Corridas (`leerRegistro` de runs.js: misma máquina después de
 * unir carpetas viejas); una sesión que corrió dos stories da dos ejecuciones con el mismo id y distinto `base`.
 *
 * 🔴 NINGÚN TEXTO LIBRE SALE. La ficha lleva sólo ids, fechas, números y valores de las listas cerradas de rules.js: ni
 *    comandos, ni salidas, ni rutas del disco del dev, ni el motivo escrito en bypass.log, ni el texto de un error de la
 *    bajada. El enlace de cada ejecución no se guarda: se arma al leer (`enlaceDeCaso`), con el sitio o relativo.
 *    La única excepción es el nombre de la sesión, en el campo `sesiones` del caso: sólo los que tienen forma de nombre
 *    de sesión (la regla con que la coordinadora abre sesiones, `sessionNames.NAME_RE` de tycon-config.js, sin espacios
 *    y hasta 40 caracteres), unidos con `+`. Un nombre sin esa forma o cortado al anotarlo cuenta como sin nombre.
 * 🔴 «NO PUDE» NO ES «LIMPIO». Sin conversación, la pasada lo cuenta en `sin_hilo`; con la bajada fallada no se toca
 *    ninguna ficha; y un volcado, una ficha o una línea que no se pudo leer se cuentan en `ilegibles` y dejan la pasada
 *    en `completo: false`.
 *
 * Ciclo de una ficha: nace en `pending/`; la noche que vuelve a ver la causa la actualiza donde esté (una aparición más
 * y las ejecuciones nuevas). Una pasada entera cuenta una noche sin aparecer a cada ficha de `pending/` y `promoted/`
 * que no vio; a las N noches (`findings.resolve_after_nights`) queda resuelta y pasa a `archived/`. Una pasada a medias
 * no cuenta: la causa pudo estar en lo que no se leyó. Una resuelta o una ignorada de `archived/` que vuelve se reabre
 * en `pending/` y, si tenía pedido, se le avisa al pedido que volvió (sólo un comentario). Una migrada no se toca.
 * Cada archivo se escribe a un temporal y se renombra.
 *
 * Las fichas por ejecución de antes (sin `fuente:`, con `reglas`) que siguen en `pending/` se migran una vez, al
 * empezar la pasada: se agrupan por causa, se escribe la ficha por causa y recién después cada vieja pasa a `archived/`
 * con `veredicto: "migrada"`. Las ya decididas (`promoted/`, `archived/`) no se tocan.
 *
 * Y LAS DUDAS DE LOS REVISORES: de la serie de hallazgos que cada máquina sube a sus registros
 * (collect-findings.js), las mismas (revisor, regla) refutadas o reproducidas dos o más veces en la ventana, en
 * `dudas_revisores` de last-run.json: `{ valor, motivo, maquinas, sin_medir, nombres_descartados }`. Sólo nombres con
 * forma de nombre (los otros se cuentan y no suman) y cuentas; una corrida que subieron dos máquinas cuenta una vez; sin
 * ninguna serie medida, o sin un solo veredicto en la ventana, es `null` con su motivo, nunca «cero dudas».
 *
 * Uso: node scripts/nightly/runs-review/runs-review.js run --mailbox <dir> --operations <clon de operaciones> --today <AAAA-MM-DD>
 *        [--days 7] [--no-download]
 *      node scripts/nightly/runs-review/runs-review.js migrate --operations <clon de operaciones> --today <AAAA-MM-DD> [--dry-run]
 * Salida: 0 pasada entera · 1 parcial o sin poder bajar · 2 uso.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const RULES = require('./rules.js');
const RUNS = require('../dashboard/runs.js');
const OPS = require('../../lib/operations-config.js');
const CYCLE = require('../findings/cycle.js');
const SOURCES = require('../findings/sources.js');
const NOMBRES = require('../findings/cause-names.js');

const CARPETAS = ['pending', 'promoted', 'archived'];
const DIA = /^\d{4}-\d{2}-\d{2}$/;
// Un campo que viene del volcado entra a la ficha sólo con forma de id o de fecha; si no, null.
const FORMA_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const comoId = (v) => (typeof v === 'string' && FORMA_ID.test(v) ? v : null);
// La clave de una causa: la que acepta la ficha común (sin `|`, que es el separador de causas-vistas.json)
const FORMA_CAUSA = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,119}$/;

/** El día de la ejecución por su nombre (las dos formas que sube upload-runs.js); null si no trae una fecha legible. */
function diaDelNombre(base) {
  const a = /-(\d{4}-\d{2}-\d{2})T\d{4}$/.exec(base);
  if (a) return a[1];
  const b = /-(\d{4})(\d{2})(\d{2})\d{6}-sin-cerrar$/.exec(base);
  return b ? `${b[1]}-${b[2]}-${b[3]}` : null;
}
const menosDias = (dia, n) => new Date(Date.parse(`${dia}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);

// el revisor y la regla que vienen del buzón de otra máquina: sólo con forma de nombre (sin `@`, `/` ni `:`, para que
// no entre un correo ni una ruta); uno roto no cuenta, para que dos nombres rotos distintos no sumen una duda que no existe
const FORMA_NOMBRE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const esNombre = (v) => typeof v === 'string' && FORMA_NOMBRE.test(v);
// los motivos con que vuelven unas dudas que no se midieron: el resumen sólo deja pasar éstos
const MOTIVOS_DUDAS = Object.freeze([
  /^no se pudo leer la configuración de los hallazgos \(sources\.json\)$/,
  /^la carpeta del buzón no se pudo leer$/,
  /^ninguna máquina subió su serie de hallazgos medida$/,
  /^ningún hallazgo de la ventana trae el veredicto de un verificador: no hay con qué contar$/,
  /^la pasada no llegó a leer el buzón$/,
  /^las dudas de los revisores no se pudieron contar \([A-Za-z_]{1,30}\)$/,
]);

/**
 * Las dudas repetidas de los revisores, de las series de hallazgos del buzón (las lee prune.js, la misma lectura
 * del tablero: sólo series medidas, una corrida contada una vez). Nunca tira: lo que no se pudo medir vuelve con
 * `valor: null` y un motivo fijo.
 */
function dudasDelBuzon(mailbox, today, days) {
  const sinMedir = (motivo) => ({ valor: null, motivo, maquinas: 0, sin_medir: null });
  try {
    const PRUNE = require('../dashboard/prune.js');
    const { leerUnionesDeCarpetas } = require('../dashboard/reducer.js');
    let conf;
    try { conf = PRUNE.leerConfig(path.join(__dirname, '..', 'dashboard', 'sources.json')); } catch { return sinMedir('no se pudo leer la configuración de los hallazgos (sources.json)'); }
    let viejas = new Set();
    try {
      const u = leerUnionesDeCarpetas(mailbox);
      if (u && u.estado === 'medidas') viejas = new Set([...u.carpetas].filter(([, x]) => x.estado === 'unida' || x.estado === 'compartida').map(([n]) => n));
    } catch { /* sin uniones, cada carpeta cuenta como una máquina */ }
    const acc = PRUNE.leerHallazgos({ local: null, claveLocal: null, buzon: mailbox, ventana: { desde: menosDias(today, days), hasta: today },
      fuera: { hallazgos: 0, corridas: 0 }, hoy: today, fuentes: null, maxDias: conf.max_dias_hallazgos, viejas });
    if (acc.buzonIlegible) return sinMedir('la carpeta del buzón no se pudo leer');
    if (!acc.medidas.size) return { ...sinMedir('ninguna máquina subió su serie de hallazgos medida'), sin_medir: acc.sinMedir.length };
    const sanos = acc.lista.filter((h) => esNombre(h.dueno) && esNombre(h.regla));
    const descartados = acc.lista.length - sanos.length;
    const base = { maquinas: acc.medidas.size, sin_medir: acc.sinMedir.length, nombres_descartados: descartados };
    // sin un solo veredicto en la ventana no hay con qué contar: eso no es «cero dudas»
    if (!sanos.some((h) => h.veredicto)) return { valor: null, motivo: 'ningún hallazgo de la ventana trae el veredicto de un verificador: no hay con qué contar', ...base };
    const items = sanos.map((h) => ({ fecha: h.fecha, revisor: h.dueno, regla: h.regla, disposicion: h.disposicion, veredicto: h.veredicto }));
    const REF = require('../../../skills/tycon-pipeline/scripts/lib/refutation.js');
    return { valor: REF.doubtsFromList(items, today, days), motivo: null, ...base };
  } catch (e) {
    return sinMedir(`las dudas de los revisores no se pudieron contar (${e && /^[A-Za-z_]{1,30}$/.test(String(e.constructor && e.constructor.name)) ? e.constructor.name : 'error'})`);
  }
}

/** Escribe entero o no escribe: a un temporal al lado y después el renombre (si el renombre falla, el temporal se borra). */
function escribirEntero(p, contenido) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, contenido, 'utf8');
  try { fs.renameSync(tmp, p); } catch (e) { try { fs.unlinkSync(tmp); } catch { /* ya no está */ } throw e; }
}
/** La ficha por ejecución de antes: un campo por renglón, cada valor en JSON. Se sigue escribiendo al migrarla. */
function escribirFicha(p, f) {
  const orden = ['id', 'fecha', 'maquina', 'story', 'base', 'archivada', 'cierre', 'reglas', 'sin_hilo', 'escapes_registro', 'enlace', 'enlace_sin_sitio', 'veredicto', 'vista_por_ultima_vez', 'reaparecido', 'resuelta_sola'];
  const y = ['# Ficha de la revisión nocturna de las ejecuciones. La decide quien mantiene el arnés:',
    '# promoted/ si terminó en trabajo, archived/ si no. Sin texto de la conversación, a propósito.',
    ...orden.filter((k) => f[k] !== undefined).map((k) => `${k}: ${JSON.stringify(f[k])}`), ''];
  escribirEntero(p, y.join('\n'));
}
/**
 * Una ficha leída campo por campo (la vieja o la común); `reglas` siempre es una lista. Si la ficha trae `reglas:` y no
 * es una lista de objetos (un JSON cortado, una edición a mano), `reglasRotas` (no enumerable) lo dice: esa ficha no se
 * puede migrar sin perder sus causas.
 */
function leerFicha(p) {
  const out = {};
  for (const l of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = /^([a-z_]+): (.*)$/.exec(l);
    if (!m) continue;
    try { out[m[1]] = JSON.parse(m[2]); } catch { out[m[1]] = null; }
  }
  const rotas = Object.prototype.hasOwnProperty.call(out, 'reglas') && !(Array.isArray(out.reglas) && out.reglas.every((r) => r && typeof r === 'object'));
  if (!Array.isArray(out.reglas)) out.reglas = [];
  out.reglas = out.reglas.filter((r) => r && typeof r === 'object');
  Object.defineProperty(out, 'reglasRotas', { value: rotas, enumerable: false });
  return out;
}

/** La causa de una regla (`{ regla, categoria }`): su código, o `<regla>:<categoría>`. */
const causaDe = (x) => (x.categoria === null || x.categoria === undefined ? String(x.regla) : `${x.regla}:${x.categoria}`);
/** El enlace de una ejecución de una ficha: con la dirección del sitio, o relativo sin ella. */
const enlaceDeCaso = (c, urlSitio) => `${urlSitio ? String(urlSitio).replace(/\/+$/, '') : ''}/corridas?abrir=${c.ejecucion}`;
const { NAME_RE: FORMA_DE_NOMBRE, NAME_MAX: TOPE_NOMBRE } = require('../../lib/tycon-config.js').sessionNames;
// La unión de los nombres entra en una clave de la ficha común (hasta 120 caracteres)
const TOPE_SESIONES = 120;
/**
 * Los nombres de las sesiones de una ejecución (`marker.sesiones` del volcado, que anota marker.js) como una clave: los
 * que tienen forma de nombre de sesión y no se cortaron, sin repetir, en orden de `visto`, unidos con `+`. Si la unión
 * pasa de 120 caracteres, salen los más viejos. Sin ninguno, null; un volcado sin la lista, undefined (el caso va sin la
 * clave).
 */
function sesionesDe(lista) {
  if (!Array.isArray(lista)) return undefined;
  const vistas = lista.filter((e) => e && typeof e === 'object')
    .slice().sort((a, b) => String(a.visto || '').localeCompare(String(b.visto || '')));
  const nombres = [];
  for (const e of vistas) {
    const n = e.nombre;
    if (e.cortado === true || typeof n !== 'string' || n.length > TOPE_NOMBRE || !FORMA_DE_NOMBRE.test(n)) continue;
    if (!nombres.includes(n)) nombres.push(n);
  }
  while (nombres.length && nombres.join('+').length > TOPE_SESIONES) nombres.shift();
  return nombres.length ? nombres.join('+') : null;
}
/** Una ejecución como caso de la ficha: sólo campos con forma, así su huella es la misma cada noche. */
const casoDe = ({ id, base, dia, maquina, story, sesiones }) => {
  const caso = { ejecucion: comoId(id), base: comoId(base), dia: DIA.test(String(dia || '')) ? dia : null,
    maquina: comoId(maquina), story: comoId(story) };
  const s = sesionesDe(sesiones);
  if (s !== undefined) caso.sesiones = s;
  return caso;
};
/** ¿Ninguna carpeta tiene ya un archivo con ese nombre? Uno que está y no se pudo leer no se pisa con una ficha nueva. */
const libre = (raiz, nombre) => CARPETAS.every((c) => !fs.existsSync(path.join(raiz, c, nombre)));

/**
 * Las fichas que ya hay: las por causa, por causa; las viejas (por ejecución), aparte; y cuántas no se pudieron leer.
 * Una vieja que se lee no es ilegible: la lee el lector viejo y alimenta lo «conocido». Una vieja con las reglas rotas sí.
 */
function fichasPrevias(raiz) {
  const porCausa = new Map();
  const viejas = [];
  let ilegibles = 0;
  for (const c of CARPETAS) {
    const dir = path.join(raiz, c);
    let nombres = [];
    try { nombres = fs.readdirSync(dir).filter((f) => f.endsWith('.yaml')).sort(); } catch (e) { if (e.code !== 'ENOENT') ilegibles += 1; continue; }
    for (const f of nombres) {
      const ruta = path.join(dir, f);
      let txt;
      try { txt = fs.readFileSync(ruta, 'utf8'); } catch { ilegibles += 1; continue; }
      if (SOURCES.esVieja(txt)) {
        let datos = null;
        try { datos = leerFicha(ruta); } catch { datos = null; }
        if (!datos || typeof datos.id !== 'string' || !datos.id || datos.reglasRotas) { ilegibles += 1; continue; }
        viejas.push({ carpeta: c, ruta, datos });
        continue;
      }
      let ficha;
      try { ficha = CYCLE.parsear(txt); } catch { ilegibles += 1; continue; }
      if (ficha.fuente !== 'ejecuciones') { ilegibles += 1; continue; }
      porCausa.set(ficha.causa, { carpeta: c, ruta, ficha });
    }
  }
  return { porCausa, viejas, ilegibles };
}

/**
 * La migración de las fichas por ejecución que siguen en `pending/`: `{ viejas, causas, casos, ilegibles, movidas }`.
 * Con `simular`, sólo cuenta. Sin simular, escribe primero cada ficha por causa (si ya está, le suma los casos que no
 * tenía) y recién después mueve cada vieja a `archived/` con `veredicto: "migrada"`; una migración cortada sigue la
 * noche siguiente sin duplicar (los casos se juntan por su huella). Una vieja que no se lee (o con las reglas rotas)
 * queda quieta. Una ficha por causa que está en `archived/` no se toca: sus casos de la vieja quedan en la migrada.
 */
function migrar({ ops: opsDir, today, simular = false }) {
  const raiz = path.join(opsDir, 'inbox', 'runs-review');
  const out = { viejas: 0, causas: 0, casos: 0, ilegibles: 0, movidas: 0 };
  const dir = path.join(raiz, 'pending');
  let nombres = [];
  try { nombres = fs.readdirSync(dir).filter((f) => f.endsWith('.yaml')).sort(); } catch (e) { if (e.code !== 'ENOENT') out.ilegibles += 1; return out; }
  const viejas = [];
  const grupos = new Map();
  for (const n of nombres) {
    const ruta = path.join(dir, n);
    let txt;
    try { txt = fs.readFileSync(ruta, 'utf8'); } catch { out.ilegibles += 1; continue; }
    if (!SOURCES.esVieja(txt)) continue;
    let d = null;
    try { d = leerFicha(ruta); } catch { d = null; }
    if (!d || !comoId(d.id) || d.reglasRotas) { out.ilegibles += 1; continue; }
    viejas.push({ ruta, datos: d });
    // el día del caso, armado como lo arma la pasada: del nombre del volcado, o de la hora de archivado
    const archivada = typeof d.archivada === 'string' && DIA.test(d.archivada.slice(0, 10)) ? d.archivada.slice(0, 10) : null;
    const caso = casoDe({ id: d.id, base: d.base, dia: diaDelNombre(String(d.base || '')) || archivada || d.fecha, maquina: d.maquina, story: d.story });
    const dias = [d.fecha, d.vista_por_ultima_vez].filter((x) => DIA.test(String(x || '')));
    for (const x of d.reglas) {
      if (typeof x.regla !== 'string') continue;
      const k = causaDe(x);
      if (!FORMA_CAUSA.test(k)) continue;
      const g = grupos.get(k) || { regla: x.regla, categoria: x.categoria === undefined ? null : x.categoria, casos: [], dias: new Set(), primera: null, ultima: null };
      g.casos.push(caso);
      for (const f of dias) g.dias.add(f);
      if (DIA.test(String(d.fecha || '')) && (!g.primera || d.fecha < g.primera)) g.primera = d.fecha;
      const ultima = DIA.test(String(d.vista_por_ultima_vez || '')) ? d.vista_por_ultima_vez : d.fecha;
      if (DIA.test(String(ultima || '')) && (!g.ultima || ultima > g.ultima)) g.ultima = ultima;
      grupos.set(k, g);
    }
  }
  out.viejas = viejas.length;
  out.causas = grupos.size;
  out.casos = [...grupos.values()].reduce((s, g) => s + g.casos.length, 0);
  if (simular) return out;
  const previas = fichasPrevias(raiz).porCausa;
  for (const [k, g] of grupos) {
    const primera = g.primera || today;
    const ultima = g.ultima && g.ultima >= primera ? g.ultima : primera;
    const prev = previas.get(k);
    if (prev && prev.carpeta === 'archived') continue;
    let f;
    let ruta;
    if (prev) {
      f = CYCLE.conCasos({ ...prev.ficha }, g.casos);
      if (primera < f.primera_vez) f.primera_vez = primera;
      if (ultima > f.ultima_vez) f.ultima_vez = ultima;
      f.apariciones = Math.max(f.apariciones, g.dias.size);
      ruta = prev.ruta;
    } else {
      f = CYCLE.nuevaFicha({ fuente: 'ejecuciones', causa: k, nombre: NOMBRES.nombreDe('ejecuciones', g), hoy: primera, casos: g.casos });
      f.ultima_vez = ultima;
      f.apariciones = Math.max(1, g.dias.size);
      // una ficha de esa causa que está y no se leyó no se pisa: la vieja espera en pending/ a la noche que se lea
      if (!libre(raiz, `${f.id}.yaml`)) { out.ilegibles += 1; for (const v of viejas) v.esperar = v.esperar || v.datos.reglas.some((x) => causaDe(x) === k); continue; }
      ruta = path.join(raiz, 'pending', `${f.id}.yaml`);
    }
    escribirEntero(ruta, CYCLE.serializar(f));
  }
  for (const v of viejas) {
    if (v.esperar) continue;
    escribirFicha(path.join(raiz, 'archived', path.basename(v.ruta)), { ...v.datos, veredicto: 'migrada' });
    fs.unlinkSync(v.ruta);
    out.movidas += 1;
  }
  return out;
}

/**
 * Las líneas JSON de un `.gz`: `{ lineas, rotas }`; `null` si el archivo no está; `{ lineas: null, roto: true }` si está
 * y no se puede leer (no es gzip, permisos, o descomprimido pasa de `max`).
 */
// El tope de los registros de la máquina; la conversación de una ejecución lleva el de afuera del sitio (changes.js):
// una de unos KB que abre a GB, subida con la llave de sólo crear, no se junta entera (A41)
const MAX_REGISTRO = 64 * 1024 * 1024;
const MAX_HILO = require('../dashboard/changes.js').TOPE_HILO_DESCOMPRIMIDO;
function leerJsonl(p, max) {
  let t;
  try { t = zlib.gunzipSync(fs.readFileSync(p), max ? { maxOutputLength: max } : {}).toString('utf8'); } catch (e) { return e && e.code === 'ENOENT' ? null : { lineas: null, rotas: 0, roto: true }; }
  const lineas = [];
  let rotas = 0;
  for (const l of t.split('\n')) { if (!l.trim()) continue; try { lineas.push(JSON.parse(l)); } catch { rotas += 1; } }
  return { lineas, rotas };
}
function leerRegistros(dirMaquina, cache, estado) {
  if (cache.has(dirMaquina)) return cache.get(dirMaquina);
  const r = path.join(dirMaquina, 'registros');
  let cobertura = null;
  try { cobertura = JSON.parse(fs.readFileSync(path.join(r, 'cobertura.json'), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') estado.ilegibles += 1; }
  const b = leerJsonl(path.join(r, 'bypass.log.gz'), MAX_REGISTRO);
  if (b) estado.ilegibles += b.roto ? 1 : b.rotas;
  const f = leerJsonl(path.join(r, 'frenos.jsonl.gz'), MAX_REGISTRO);
  if (f) estado.ilegibles += f.roto ? 1 : f.rotas;
  // Un registro de frenos con líneas rotas puede haber perdido una autorización: se lee como no medido.
  const out = { cobertura, bypass: b && !b.roto ? b.lineas : null, frenos: f && !f.roto && !f.rotas ? f.lineas : null };
  cache.set(dirMaquina, out);
  return out;
}
/**
 * Los registros de una ejecución que está en varias carpetas de su máquina (la vieja y la de código): los de la primera,
 * con los frenos de todas. Una carpeta sin los frenos medidos pudo perder una autorización: entonces la ejecución queda
 * sin medir. Una línea que subió a las dos carpetas cuenta una vez; dos iguales en una carpeta son dos.
 */
function registrosDeLaEjecucion(dirs, cache, estado) {
  const todos = dirs.map((d) => leerRegistros(d, cache, estado));
  if (todos.length === 1) return todos[0];
  const medidoEn = (x) => x.cobertura && x.cobertura.fuentes && x.cobertura.fuentes.frenos && x.cobertura.fuentes.frenos.estado === 'medido' && Array.isArray(x.frenos);
  if (!todos.every(medidoEn)) return { ...todos[0], frenos: null };
  const veces = new Map();
  for (const x of todos) {
    const aca = new Map();
    for (const l of x.frenos) { const k = JSON.stringify(l); aca.set(k, (aca.get(k) || 0) + 1); }
    for (const [k, n] of aca) veces.set(k, Math.max(veces.get(k) || 0, n));
  }
  const frenos = [];
  for (const [k, n] of veces) for (let i = 0; i < n; i += 1) frenos.push(JSON.parse(k));
  return { ...todos[0], frenos };
}

/** Lo que entra a la ficha de lo que devolvieron las reglas: categorías de forma cerrada, sin texto. */
function reglasParaFicha(reglas) {
  return reglas.map((r) => {
    const x = { regla: r.regla, categoria: r.categoria === null ? null : (/^[A-Za-z0-9:/._-]{1,80}$/.test(String(r.categoria)) ? r.categoria : 'otro'), cuenta: r.cuenta };
    for (const k of ['con_frase', 'con_motivo', 'pendientes', 'rojos']) if (r[k] !== undefined) x[k] = r[k];
    // los errores por clase: claves de la lista cerrada y cuentas, nada más
    if (r.errores) x.errores = { errores: r.errores, codigo: r.codigo };
    return x;
  });
}
// El estado de una bajada que no fue entera va por su código (`sin_permiso`, `parcial`…); su texto puede traer rutas.
const estadoDeBajada = (e) => (typeof e === 'string' && /^[a-z_]{1,30}$/.test(e) ? e : 'desconocido');

/** Los volcados del espejo, por carpeta de máquina: `{ ruta, carpeta }`, y cuántas carpetas no se pudieron leer. */
function volcadosDelEspejo(mailbox) {
  const out = [];
  let ilegibles = 0;
  let carpetas = [];
  try { carpetas = fs.readdirSync(mailbox, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort(); } catch { return null; }
  for (const c of carpetas) {
    let fs_ = [];
    try { fs_ = fs.readdirSync(path.join(mailbox, c)).filter((f) => f.endsWith('.json')).sort(); } catch { ilegibles += 1; continue; }
    for (const f of fs_) out.push({ ruta: path.join(mailbox, c, f), carpeta: c });
  }
  return { lista: out, ilegibles };
}

/** La clave de una causa: la regla y su categoría (`null` es la regla sola), como la escribe causas-vistas.json. */
const parDe = (x) => `${x.regla}|${x.categoria === null || x.categoria === undefined ? '' : x.categoria}`;
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Si una pasada anterior de HOY fue entera (una que se corta antes de revisar no la pisa), y si el archivo no se lee. */
function pasadaDeHoy(archivo, today) {
  let l;
  try { l = JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch (e) { return { entera: false, ilegible: !(e && e.code === 'ENOENT') }; }
  return { entera: Boolean(l && typeof l === 'object' && l.fecha === today && l.completo === true), ilegible: false };
}

/**
 * `causas-vistas.json`: la fecha de la primera vez de cada causa. Lo nuevo de hoy se decide con él y no con la pasada
 * anterior, así una pasada repetida, cortada o que no vuelve a ver una ejecución no cambia lo que es nuevo. `{ pares,
 * ilegible }`; `pares: null` si el archivo no está (la primera noche: se usan las fichas previas).
 */
function leerVistas(archivo) {
  let j;
  try { j = JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch (e) { return { pares: null, ilegible: !(e && e.code === 'ENOENT') }; }
  if (!j || typeof j !== 'object' || !j.pares || typeof j.pares !== 'object' || Array.isArray(j.pares)) return { pares: null, ilegible: true };
  const pares = {};
  for (const [k, v] of Object.entries(j.pares)) if (typeof v === 'string' && DIA.test(v)) pares[k] = v;
  return { pares, ilegible: false };
}

/** Las frases de `motivo` de last-run.json: las únicas que el resumen de la mañana imprime. */
const MOTIVOS = [
  /^la bajada del buzón no fue entera \([a-z_]{1,40}\)$/,
  /^operations\.json no se pudo leer: los enlaces van sin el sitio$/,
  /^la carpeta del buzón no se pudo leer$/,
  /^\d{1,9} archivo\(s\) o línea\(s\) ilegible\(s\)$/,
  /^la pasada se cortó por un error \([\p{L}\p{N}_ ]{1,40}\)$/u,
  /^la lista de integraciones no se leyó entera: la bandera de horas puede contar de más$/,
];

async function run(opts) {
  const { mailbox, ops: opsDir, today } = opts;
  const days = Number.isFinite(opts.days) ? opts.days : 7;
  if (!mailbox || !opsDir || !DIA.test(String(today || ''))) return { codigo: 2, motivo: 'faltan --mailbox, --operations o --today (AAAA-MM-DD)' };
  const raiz = path.join(opsDir, 'inbox', 'runs-review');
  // las decisiones confirmadas en el sitio que otra persona aprobó, antes de revisar; sólo renglones a la
  // salida de error: last-run.json conserva su forma
  for (const l of CYCLE.aplicarDecisiones({ base: opsDir, fuente: 'ejecuciones' }).lineas) process.stderr.write(`${l}\n`);
  // el ensayo de la noche (`--no-work-items`) no crea pedidos ni comenta en ninguno: lo dice una vez y la revisión sigue
  if (opts.noWorkItems) process.stderr.write('pedidos de ejecuciones: ensayo sin efectos, no se pidió ni se avisó en ningún pedido\n');
  // el pedido de trabajo de cada arreglo decidido que todavía no lo tiene
  // un error del paso no corta la revisión de la noche: se dice y la noche siguiente vuelve a pedir
  if (!opts.noWorkItems) try {
    const pedidos = await CYCLE.pedirTrabajo({ base: opsDir, fuente: 'ejecuciones', operations: path.join(opsDir, 'operations.json'), run: opts.plataforma || null, repoDir: opsDir });
    for (const l of pedidos.lineas) process.stderr.write(`${l}\n`);
  } catch (e) { process.stderr.write(`pedidos de ejecuciones: el paso falló (${(e && e.constructor && /^[A-Za-z_]{1,30}$/.test(e.constructor.name) ? e.constructor.name : 'error')}); esta noche no se pidió ninguno\n`); }
  const desde = menosDias(today, days);
  const estado = { fecha: today, completo: true, motivo: null, miradas: 0, con_fallas: 0, nuevas: 0, sin_hilo: 0, hilos_sin_hooks: 0, ilegibles: 0, causas: [],
    escapes_autorizados: 0, maquinas_sin_frenos: 0,
    dudas_revisores: { valor: null, motivo: 'la pasada no llegó a leer el buzón', maquinas: 0, sin_medir: null } };
  const previa = pasadaDeHoy(path.join(raiz, 'last-run.json'), today);
  if (previa.ilegible) estado.ilegibles += 1;
  const vistas = leerVistas(path.join(raiz, 'causas-vistas.json'));
  if (vistas.ilegible) estado.ilegibles += 1;
  const cerrar = (codigo) => {
    escribirEntero(path.join(raiz, 'last-run.json'), `${JSON.stringify(estado, null, 2)}\n`);
    return { codigo, estado };
  };
  // cortada antes de revisar: una pasada entera de hoy queda como está (lo que dijo sigue valiendo para la mañana)
  const cortadaAntes = () => (previa.entera ? { codigo: 1, estado } : cerrar(1));
  // conocida: vista antes de hoy según causas-vistas.json; un par que el archivo no tiene (la primera noche, o una ficha
  // anterior a él), si está en una ficha previa de antes de hoy (con la fecha más vieja de las que lo traen)
  const enFichasViejas = new Map();
  const causas = new Map();
  const conocida = (k) => (vistas.pares && Object.prototype.hasOwnProperty.call(vistas.pares, k) ? vistas.pares[k] < today : enFichasViejas.has(k));
  const armarCausas = () => [...causas.entries()]
    .map(([k, c]) => ({ regla: c.regla, categoria: c.categoria, ejecuciones: c.ejecuciones, nueva: !conocida(k) }))
    .sort((a, b) => b.ejecuciones - a.ejecuciones || cmp(a.regla, b.regla) || cmp(a.categoria || '', b.categoria || ''));
  // suma lo visto: los pares de las fichas viejas con su fecha y los de esta pasada con la de hoy; una fecha escrita no cambia
  const guardarVistas = () => {
    const pares = { ...(vistas.pares || {}) };
    for (const [k, f] of enFichasViejas) if (!(k in pares)) pares[k] = f;
    for (const k of causas.keys()) if (!(k in pares)) pares[k] = today;
    escribirEntero(path.join(raiz, 'causas-vistas.json'), `${JSON.stringify({ esquema: 1, pares }, null, 2)}\n`);
  };
  // la ficha de cada causa vista: una aparición más donde esté, o una nueva en pending/. Una de archived/ resuelta o
  // ignorada se reabre en pending/ (primero se escribe la nueva, después se borra la archivada); una migrada no se toca.
  let previas = { porCausa: new Map(), viejas: [], ilegibles: 0 };
  // cada causa se escribe una sola vez por pasada: si la pasada se corta después, el camino del error no la repite
  const escritas = new Set();
  // las causas que esta noche trajeron un caso que la ficha no tenía: el cruce con su pedido cerrado mira sólo ésas
  const conCasoNuevo = new Set();
  const totalDe = (f) => f.casos_total || (f.casos || []).length;
  const escribirCausas = () => {
    for (const c of causas.values()) {
      const clave = causaDe(c);
      if (!FORMA_CAUSA.test(clave) || escritas.has(clave)) continue;
      const prev = previas.porCausa.get(clave);
      if (prev && prev.carpeta === 'archived') {
        const g = CYCLE.registrarAparicion(prev.ficha, today, c.casos, c.errores);
        if (totalDe(g) > totalDe(prev.ficha)) conCasoNuevo.add(clave);
        // se reabrió esta noche: una ignorada que ya había vuelto antes guarda `reaparecio` y igual se reabre
        if (g.estado === 'reaparecio' && g.reaparecio_el === today) {
          escribirEntero(path.join(raiz, 'pending', path.basename(prev.ruta)), CYCLE.serializar(g));
          fs.unlinkSync(prev.ruta);
        }
        escritas.add(clave);
        continue;
      }
      if (prev) {
        const g = CYCLE.registrarAparicion(prev.ficha, today, c.casos, c.errores);
        if (totalDe(g) > totalDe(prev.ficha)) conCasoNuevo.add(clave);
        escribirEntero(prev.ruta, CYCLE.serializar(g));
        escritas.add(clave);
        continue;
      }
      const f = CYCLE.nuevaFicha({ fuente: 'ejecuciones', causa: clave, nombre: NOMBRES.nombreDe('ejecuciones', c), hoy: today, casos: c.casos, errores: c.errores });
      // una ficha de esa causa que está y no se pudo leer (ya contada en ilegibles) no se pisa con una nueva
      if (!libre(raiz, `${f.id}.yaml`)) { escritas.add(clave); continue; }
      escribirEntero(path.join(raiz, 'pending', `${f.id}.yaml`), CYCLE.serializar(f));
      escritas.add(clave);
      estado.nuevas += 1;
    }
  };
  // una noche sin aparecer para cada ficha de pending/ y promoted/ que la pasada entera no vio; la resuelta va a archived/
  const contarNoches = () => {
    const n = CYCLE.nochesParaResolver(path.join(opsDir, 'operations.json'));
    if (!n.ok) { process.stderr.write(`noches de ejecuciones: ${n.motivo}; esta noche no se cuenta\n`); return; }
    const vistasHoy = new Set([...causas.values()].map(causaDe));
    for (const p of previas.porCausa.values()) {
      if (p.carpeta === 'archived' || vistasHoy.has(p.ficha.causa)) continue;
      const g = CYCLE.noche({ ficha: p.ficha, presente: false, medida: true, n: n.n, hoy: today });
      if (g.estado === 'resuelta') {
        escribirEntero(path.join(raiz, 'archived', path.basename(p.ruta)), CYCLE.serializar(g));
        fs.unlinkSync(p.ruta);
      } else if (g.noche_contada !== p.ficha.noche_contada) escribirEntero(p.ruta, CYCLE.serializar(g));
    }
  };

  if (!opts.noDownload) {
    const bajar = opts.bajar || ((o) => require('../../metrics/download-runs.js').bajar(o));
    // la bajada escribe en la carpeta de --mailbox, para que esta pasada lea lo que bajó; el ambiente queda como estaba
    let r;
    // una bajada que se cae lo dice en el registro con la clase del error, nunca con su texto (puede traer rutas)
    try { r = await bajar({ hilosDesde: desde, dirBuzon: mailbox }); } catch (e) {
      process.stderr.write(`runs-review: la bajada del buzón se cayó (${(e && e.constructor && /^[A-Za-z_]{1,30}$/.test(e.constructor.name) ? e.constructor.name : 'error')})\n`);
      r = { codigo: 1, res: { completo: false, estado: 'error' } };
    }
    const res = (r && r.res) || {};
    if (!(r && r.codigo === 0 && res.completo === true)) {
      // la bajada no fue entera: no se mueve ni se escribe ninguna ficha
      estado.completo = false;
      estado.motivo = `la bajada del buzón no fue entera (${estadoDeBajada(res.estado)})`;
      return cortadaAntes();
    }
  }

  try {
    const opsJson = path.join(opsDir, 'operations.json');
    try {
      const o = OPS.load(opsJson);
      if (!o.ok && fs.existsSync(opsJson)) estado.motivo = 'operations.json no se pudo leer: los enlaces van sin el sitio';
    } catch { estado.motivo = 'operations.json no se pudo leer: los enlaces van sin el sitio'; }

    const espejo = volcadosDelEspejo(mailbox);
    if (espejo === null) { estado.completo = false; estado.motivo = 'la carpeta del buzón no se pudo leer'; return cortadaAntes(); }
    estado.dudas_revisores = dudasDelBuzon(mailbox, today, days);
    // las fichas por ejecución de antes que quedan en pending/ pasan a su causa antes de revisar
    migrar({ ops: opsDir, today });
    const lista = espejo.lista;
    estado.ilegibles += espejo.ilegibles;
    // id y máquina de cada ejecución (su sesión y su arranque), como los arma la pestaña Corridas
    const reg = RUNS.leerRegistro(null, RUNS.nombresDePasos().nombres, { buzon: mailbox, soloBuzon: true });
    const porSesion = new Map();
    for (const c of reg.corridas) {
      const marker = c._volcado ? (() => { try { return JSON.parse(fs.readFileSync(c._volcado, 'utf8')).marker; } catch { return null; } })() : null;
      if (marker && marker.sessionId) porSesion.set(RUNS.runKey(marker.sessionId, marker), { id: c.id, maquina: c.maquina });
    }
    previas = fichasPrevias(raiz);
    estado.ilegibles += previas.ilegibles;
    // las causas de antes de hoy, con su fecha más vieja: las de las fichas viejas (en cualquier carpeta: lo decidido
    // también cuenta) y la primera vez de cada ficha por causa
    const conocer = (k, fecha) => { if (!enFichasViejas.has(k) || fecha < enFichasViejas.get(k)) enFichasViejas.set(k, fecha); };
    for (const p of previas.viejas) {
      if (!DIA.test(String(p.datos.fecha || '')) || p.datos.fecha >= today) continue;
      for (const x of p.datos.reglas) if (x && typeof x.regla === 'string') conocer(parDe(x), p.datos.fecha);
    }
    for (const p of previas.porCausa.values()) {
      if (p.ficha.primera_vez >= today) continue;
      const i = p.ficha.causa.indexOf(':');
      conocer(parDe(i < 0 ? { regla: p.ficha.causa, categoria: null } : { regla: p.ficha.causa.slice(0, i), categoria: p.ficha.causa.slice(i + 1) }), p.ficha.primera_vez);
    }
    const cacheRegistros = new Map();
    // una ejecución se mira una vez aunque esté en dos carpetas de la máquina (la vieja y la de código)
    const miradas = new Set();
    // las máquinas con ejecuciones miradas y sin el registro de los frenos: con una, la cuenta de autorizados no se sabe
    const sinFrenos = new Set();
    let autorizados = 0;
    // primero se junta en qué carpetas está cada ejecución: sus registros se leen de todas las de su máquina. Que una
    // carpeta vieja es de una máquina lo dice el archivo de uniones del bajador; sin él, cada carpeta es su máquina
    const uniones = require('../dashboard/reducer.js').leerUnionesDeCarpetas(mailbox);
    const maquinaDe = (carpeta) => {
      const u = uniones.estado === 'medidas' ? uniones.carpetas.get(carpeta) : null;
      return u && u.estado === 'unida' ? u.nueva : carpeta;
    };
    const ejecuciones = [];
    const carpetasDe = new Map();
    // en cuántas máquinas aparece cada ejecución: sin las uniones medidas, una repartida no se sabe si es de una o de dos
    const gruposDe = new Map();
    let avisoUniones = false;
    for (const { ruta, carpeta } of lista) {
      let volcado;
      try { volcado = JSON.parse(fs.readFileSync(ruta, 'utf8')); } catch { volcado = null; }
      if (!volcado || typeof volcado !== 'object' || !volcado.marker || typeof volcado.marker !== 'object' || typeof volcado.marker.sessionId !== 'string') { estado.ilegibles += 1; continue; }
      const base = path.basename(ruta, '.json');
      const dia = diaDelNombre(base) || String(volcado.archivedAt || volcado.marker.startedAt || '').slice(0, 10);
      if (!DIA.test(dia) || dia < desde) continue;
      const sesion = porSesion.get(RUNS.runKey(volcado.marker.sessionId, volcado.marker)) || { id: RUNS.idEstable(carpeta, volcado.marker.sessionId), maquina: carpeta };
      const unaVez = `${sesion.id}|${comoId(base)}`;
      const grupo = `${unaVez}|${maquinaDe(carpeta)}`;
      if (!gruposDe.has(unaVez)) gruposDe.set(unaVez, new Set());
      gruposDe.get(unaVez).add(grupo);
      if (!carpetasDe.has(grupo)) carpetasDe.set(grupo, []);
      const dirs = carpetasDe.get(grupo);
      if (!dirs.includes(path.dirname(ruta))) dirs.push(path.dirname(ruta));
      ejecuciones.push({ ruta, volcado, base, dia, sesion, unaVez, grupo });
    }
    for (const { ruta, volcado, base, dia, sesion, unaVez, grupo } of ejecuciones) {
      if (miradas.has(unaVez)) continue;
      miradas.add(unaVez);
      estado.miradas += 1;
      const h = leerJsonl(ruta.replace(/\.json$/, '.hilo.jsonl.gz'), MAX_HILO);
      if (h) estado.ilegibles += h.roto ? 1 : h.rotas;
      let registros = registrosDeLaEjecucion(carpetasDe.get(grupo), cacheRegistros, estado);
      if (uniones.estado !== 'medidas' && gruposDe.get(unaVez).size > 1) {
        // la autorización puede estar en la otra carpeta, que quizás es de esta máquina: la cuenta no se sabe
        if (!avisoUniones) { avisoUniones = true; process.stderr.write(`runs-review: ${uniones.motivo}; las ejecuciones que están en varias carpetas quedan sin medir\n`); }
        registros = { ...registros, frenos: null };
      }
      const r = RULES.revisar({ volcado, lineasHilo: h && !h.roto ? h.lineas : null, registros });
      if (r.sin_hilo) estado.sin_hilo += 1; else if (r.hilo_sin_hooks) estado.hilos_sin_hooks += 1;
      if (r.escapes_autorizados === null) sinFrenos.add(maquinaDe(sesion.maquina)); else autorizados += r.escapes_autorizados;
      estado.maquinas_sin_frenos = sinFrenos.size;
      estado.escapes_autorizados = sinFrenos.size ? null : autorizados;
      if (!r.reglas.length) continue;
      estado.con_fallas += 1;
      const caso = casoDe({ id: sesion.id, base, dia, maquina: sesion.maquina, story: volcado.marker.storyId, sesiones: volcado.marker.sesiones });
      for (const x of reglasParaFicha(r.reglas)) {
        const k = parDe(x);
        if (!causas.has(k)) causas.set(k, { regla: x.regla, categoria: x.categoria, ejecuciones: 0, vista: null, casos: [], errores: [] });
        const c = causas.get(k);
        if (c.vista !== unaVez) { c.vista = unaVez; c.ejecuciones += 1; c.casos.push(caso); c.errores.push(x.errores || null); }
        else if (x.errores) {
          // otra regla de la misma ejecución que cae en esta causa: sus errores van al mismo caso
          const ult = c.errores[c.errores.length - 1] || { errores: {} };
          for (const [cl, v] of Object.entries(x.errores.errores)) ult.errores[cl] = (ult.errores[cl] || 0) + v;
          if (x.errores.codigo !== undefined) ult.codigo = x.errores.codigo;
          c.errores[c.errores.length - 1] = ult;
        }
      }
    }
    // la lista de integraciones que no se leyó entera: la cuenta de la bandera de horas puede sobrar, y se dice
    const sinHoras = RULES.horasSinMedir();
    if (sinHoras) { process.stderr.write(`runs-review: ${sinHoras}\n`); if (!estado.motivo) estado.motivo = sinHoras; }
    estado.causas = armarCausas();
    escribirCausas();
    guardarVistas();
    if (estado.ilegibles) { estado.completo = false; if (!estado.motivo) estado.motivo = `${estado.ilegibles} archivo(s) o línea(s) ilegible(s)`; }
    if (estado.completo) contarNoches();
    // el aviso a su pedido de cada ficha que volvió; como el pedido, un error no corta la noche
    if (!opts.noWorkItems) try {
      const avisos = await CYCLE.avisarQueVolvio({ base: opsDir, fuente: 'ejecuciones', operations: opsJson, hoy: today, run: opts.plataforma || null, repoDir: opsDir });
      for (const l of avisos.lineas) process.stderr.write(`${l}\n`);
    } catch (e) { process.stderr.write(`avisos de ejecuciones: el paso falló (${(e && e.constructor && /^[A-Za-z_]{1,30}$/.test(e.constructor.name) ? e.constructor.name : 'error')}); se avisa mañana\n`); }
    // y a su pedido cerrado, que la falla sigue
    if (!opts.noWorkItems) try {
      const cerrados = await CYCLE.avisarCerradoConFallaViva({ base: opsDir, fuente: 'ejecuciones', operations: opsJson, hoy: today, run: opts.plataforma || null, repoDir: opsDir, vistas: conCasoNuevo });
      for (const l of cerrados.lineas) process.stderr.write(`${l}\n`);
    } catch (e) { process.stderr.write(`pedidos cerrados de ejecuciones: el paso falló (${(e && e.constructor && /^[A-Za-z_]{1,30}$/.test(e.constructor.name) ? e.constructor.name : 'error')}); se mira mañana\n`); }
    return cerrar(estado.completo ? 0 : 1);
  } catch (e) {
    // una pasada cortada no deja el estado de ayer como si fuera de hoy
    estado.completo = false;
    estado.motivo = `la pasada se cortó por un error (${e && /^[A-Za-z0-9_]{1,40}$/.test(String(e.code)) ? e.code : 'sin código'})`;
    // cortada antes de revisar ninguna ejecución: como las demás salidas tempranas, no pisa una pasada entera de hoy
    if (!estado.miradas) return cortadaAntes();
    // las causas de lo que alcanzó a revisar: la mañana dice «parcial» con ellas, y lo nuevo no se pierde
    estado.causas = armarCausas();
    try { escribirCausas(); guardarVistas(); } catch { estado.ilegibles += 1; }
    return cerrar(1);
  }
}

function main(argv) {
  const val = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  if (argv[0] === 'migrate') {
    if (!val('--operations') || !DIA.test(String(val('--today') || ''))) { process.stderr.write('uso: runs-review.js migrate --operations <dir> --today <AAAA-MM-DD> [--dry-run]\n'); return Promise.resolve(2); }
    const r = migrar({ ops: val('--operations'), today: val('--today'), simular: argv.includes('--dry-run') });
    process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
    return Promise.resolve(r.ilegibles ? 1 : 0);
  }
  if (argv[0] !== 'run') { process.stderr.write('uso: runs-review.js run --mailbox <dir> --operations <dir> --today <AAAA-MM-DD> [--days 7] [--no-download] [--no-work-items]\n       runs-review.js migrate --operations <dir> --today <AAAA-MM-DD> [--dry-run]\n'); return Promise.resolve(2); }
  const days = val('--days') === undefined ? undefined : Number(val('--days'));
  return run({ mailbox: val('--mailbox'), ops: val('--operations'), today: val('--today'), days, noDownload: argv.includes('--no-download'), noWorkItems: argv.includes('--no-work-items') })
    .then((r) => { process.stdout.write(`${JSON.stringify(r.estado || { motivo: r.motivo }, null, 2)}\n`); return r.codigo; });
}

module.exports = { run, main, migrar, leerFicha, diaDelNombre, causaDe, enlaceDeCaso, dudasDelBuzon, MOTIVOS, MOTIVOS_DUDAS };

if (require.main === module) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => { process.stderr.write(`runs-review: ${e && e.stack ? e.stack : e}\n`); process.exitCode = 1; });
}
