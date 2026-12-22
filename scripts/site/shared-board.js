'use strict';
/*
 * shared-board.js — el tablero de la oficina guardado en el disco del sitio (historia 8.340). Lo pide una máquina aprobada
 * por `POST /live/board` (server.js verifica la firma y el permiso y llama a `atender` con quién pidió).
 *
 * Las reglas del tablero son las de la máquina: los cambios, la forma de una fila, la numeración, «Te toca» y los hechos
 * salen de scripts/tools/office/board-core.js, sin copiarlas (no board.js: ése suma el lector de sesiones de la máquina,
 * que la imagen del sitio no lleva). Lo propio del sitio:
 *   - una fila de promesas: un cambio por vez, en el orden de llegada, sin trabar el proceso (toda la E/S es asíncrona);
 *   - el disco, `SITE_DATA_DIR/board/`: `tablero.json`, `tablero-numeros.json`, `estado.json` (que hubo tablero y el último
 *     número dado: el contador nunca baja), `historia.jsonl`, `tablero-fotos.json`, `firmas-vistas.jsonl` y las copias;
 *   - quién cambió qué (la persona y la máquina de la clave, nunca las del cuerpo), la zona de la máquina en cada hora,
 *     los choques contra lo que vio la máquina y el id de cada pedido, guardado con su respuesta en el mismo archivo;
 *   - un renombre a medias no pierde el tablero: en un disco compartido por red (y en Windows) renombrar el temporal
 *     encima de un archivo abierto falla con EACCES, EPERM o EBUSY, y el destino puede quedar borrado igual. Se reintenta;
 *     si el destino ya no está, el temporal queda, su nombre y su huella van a `estado.json`, y la próxima lectura recupera
 *     ése; sin esa anotación, sólo el único temporal que no es más viejo que el contador. Sin tablero.json y con un rastro
 *     de que hubo uno, el sitio contesta «perdido», nunca «sin tablero, listo para migrar». La vista de la oficina lee en la misma fila que las escrituras, así ninguna lectura tiene el
 *     archivo abierto mientras se renombra.
 * Casos: scripts/tests/site-shared-board.test.js
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const B = require('../tools/office/board-core.js');
const { t, POR_DEFECTO } = require('./texts.js');

const DIA_MS = 24 * 3600 * 1000;
// el archivo ocupado por otro al renombrar: pasa solo en un momento, así que se reintenta
const OCUPADO = new Set(['EACCES', 'EPERM', 'EBUSY']);
// unos 300 ms en total: cada cambio retiene la fila, y el cliente corta a los 5 s
const REINTENTOS_RENOMBRE = [20, 40, 80, 160];
// el temporal que deja escribirAparte: `<archivo>.<proceso>.<8 hex>.tmp`
const TEMPORAL = /^\.\d+\.[0-9a-f]{8}\.tmp$/;
const FIRMA_VIGENTE_MS = 10 * 60 * 1000;
const HECHOS_MAX = 200;
const PEDIDO_MAX = 128;
// la hora de un hecho: desde 1970 y antes del año 9999, para que su fecha local quepa en AAAA-MM-DD en cualquier zona
// (más allá del año 9999 la fila hecha arma un realIso que su regla rechaza y el lote entero se pierde)
const FECHA_MIN_MS = 0;
const FECHA_MAX_MS = Date.UTC(9999, 0, 1);
// los pedidos que se guardan por clave para no aplicarlos dos veces: los más nuevos; una máquina no saca los de otra
const PEDIDOS_POR_CLAVE = 500;
// los descartados de un sync que van en la respuesta (y en lo guardado): los primeros, y cuántos más hubo
const DESCARTADOS_EN_RESPUESTA = 20;
// el archivo de firmas vistas se rehace cuando sus renglones pasan del doble de las vigentes más este margen
const FIRMAS_MARGEN = 64;
const CAMBIOS = ['add', 'set', 'close', 'drop', 'due', 'save', 'restore', 'sync'];
const LECTURAS = ['read', 'photos', 'hechos', 'copias'];
// la presencia del dueño entre sus máquinas: cada máquina manda la hora de la última vez que la persona escribió o
// contestó un cuadro en ella, y recibe las de las otras máquinas de la misma persona. No necesita tablero ni lleva id de
// pedido: guardar la hora más nueva es lo mismo dos veces. Sólo apaga el «ausente» de owner-away.js: nunca firma
const PRESENCIA = 'presencia';
// una hora del futuro, hasta este margen, se guarda como la del sitio; más allá, o de más de 24 h, no se guarda
const PRESENCIA_ADELANTO_MS = 5 * 60 * 1000;
// las máquinas por persona que se guardan: las más nuevas
const PRESENCIA_MAQUINAS_MAX = 20;
// la migración del tablero de una máquina (historia 8.341): sólo tiene sentido sin tablero, así que se atiende antes del
// corte por estado y no pasa por la repetición de `meta.pedidos`, que vive en un tablero que todavía no existe
const MIGRAR = ['migrar-parte', 'migrar-armar', 'migrar-confirmar'];
const MIGRACION_ID = /^[\w-]{1,64}$/;
// los topes de la migración, para que una clave aprobada no llene el disco del sitio: un tablero de verdad (500 hechos,
// un año de fotos) pesa menos de 2 MB
const MIGRACION_BYTES_MAX = 16 * 1024 * 1024;
const MIGRACION_PARTES_MAX = 400;
const MIGRACIONES_ABIERTAS_MAX = 3;
// los archivos que sube la migración, con su nombre en `board/`
const MIGRACION_ARCHIVOS = { tablero: 'tablero.json', numeros: 'tablero-numeros.json', fotos: 'tablero-fotos.json', hechos: 'tablero-hechos.json' };
// sólo las claves propias: «constructor» o «toString» se resuelven por el prototipo y no son archivos
const esArchivo = (k) => typeof k === 'string' && Object.hasOwn(MIGRACION_ARCHIVOS, k);
// el registro de hechos del sitio: los más nuevos, como el de la máquina (board-core FACTS_KEPT)
const HECHOS_GUARDADOS = 500;
const HECHO_TEXTOS = ['historia', 'titulo', 'quien', 'tarea'];

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const esObjeto = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const mismo = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);

// las respuestas: `status` HTTP y el cuerpo, con un `codigo` que la máquina distingue
const ok = (cuerpo = {}) => ({ status: 200, cuerpo: { ok: true, ...cuerpo } });
const falla = (status, codigo, motivo, extra = {}) => ({ status, cuerpo: { ok: false, codigo, motivo, ...extra } });
const regla = (reglas) => falla(422, 'regla', 'el cambio rompe una regla del tablero: no escribí nada', { reglas });
const lineasComoReglas = (lineas) => (lineas || []).map((l) => String(l).replace(/^⛔\s*/, '').replace(/^\s*·\s*/, '')).filter(Boolean);
// los estados del disco, con sus textos en la tabla del sitio (la máquina los distingue por el código)
const ESTADOS = {
  sin_disco: () => falla(409, 'sin_disco', t(POR_DEFECTO, 'tablero.sinDisco')),
  sin_tablero: () => falla(409, 'sin_tablero', t(POR_DEFECTO, 'tablero.sinTablero')),
  // con temporales en el disco, los nombra: quien repone el tablero compara el más nuevo antes de migrar una copia
  tablero_perdido: ({ temporales = [] } = {}) => falla(409, 'tablero_perdido', `${t(POR_DEFECTO, 'tablero.perdido')}${temporales.length ? ` · ${temporales.length === 1 ? 'queda 1 temporal' : `quedan ${temporales.length} temporales`} del tablero en el disco, que el sitio no eligió solo (${temporales.slice(0, 5).join(', ')}): no se migra una copia sin compararla con ellos` : ''}`, temporales.length ? { temporales } : {}),
};

/** El tablero sin lo que es sólo del sitio (`meta.pedidos`): lo que devuelve una lectura y sobre lo que se calcula la base. */
function sinPedidos(raw) {
  const meta = B.metaOf(raw);
  if (!meta || !('pedidos' in meta)) return raw;
  const { pedidos: _p, ...resto } = meta;
  const out = { ...raw, meta: resto };
  if (!Object.keys(resto).length) delete out.meta;
  return out;
}
const textoDe = (raw) => `${JSON.stringify(raw, null, 2)}\n`;
const baseDe = (raw) => B.baseOf(textoDe(sinPedidos(raw)));

/** Qué cambió de una fila a otra: `{ campo: [antes, después] }`. */
function diferencias(antes, despues) {
  const out = {};
  const a = esObjeto(antes) ? antes : {};
  const d = esObjeto(despues) ? despues : {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(d)])) if (!mismo(a[k], d[k])) out[k] = [a[k] === undefined ? null : a[k], d[k] === undefined ? null : d[k]];
  return out;
}

/** Lo que cambió fila por fila entre dos listas: `{ "T-n": { campo: [antes, después] } }`. */
function diferenciasDeFilas(antes, despues) {
  const por = (rows) => new Map((rows || []).filter(esObjeto).map((r, i) => [r.id || `(nueva ${i + 1})`, r]));
  const a = por(antes);
  const d = por(despues);
  const out = {};
  for (const id of new Set([...a.keys(), ...d.keys()])) {
    const dif = diferencias(a.get(id), d.get(id));
    if (Object.keys(dif).length) out[id] = dif;
  }
  return out;
}

/** La respuesta de un `sync` con sus descartados: los primeros y, si hubo más, cuántos (lo guardado con el pedido tiene tope). */
function conDescartados(extra, descartados) {
  const mas = descartados.length - DESCARTADOS_EN_RESPUESTA;
  return { ...extra, descartados: descartados.slice(0, DESCARTADOS_EN_RESPUESTA), ...(mas > 0 ? { descartadosMas: mas } : {}) };
}

/** El cuerpo de un `sync`: los hechos que se pueden usar y los descartados, cada uno con su motivo. */
function hechosDe(facts) {
  const usables = [];
  const descartados = [];
  for (const [i, f] of facts.entries()) {
    const nombre = esObjeto(f) && typeof f.clave === 'string' ? f.clave.slice(0, 80) : `(hecho ${i + 1})`;
    const motivo = (() => {
      if (!esObjeto(f)) return 'no es un objeto';
      if (typeof f.clave !== 'string' || !f.clave || f.clave.length > B.TEXT_MAX) return 'la clave va como texto';
      // una hora fuera de este rango rompería el lote entero al convertirla en fecha
      if (!Number.isFinite(f.at) || f.at < FECHA_MIN_MS || f.at >= FECHA_MAX_MS) return 'la hora (at) va como milisegundos desde 1970, antes del año 9999';
      // el tipo va como texto: hasOwnProperty convierte a texto, y ['curso'] pasaría sin aplicarse nunca
      if (typeof f.tipo !== 'string' || !Object.prototype.hasOwnProperty.call(B.FACT_WEIGHT, f.tipo)) return `el tipo «${String(f.tipo).slice(0, 40)}» no es uno de ${Object.keys(B.FACT_WEIGHT).join(', ')}`;
      for (const k of HECHO_TEXTOS) if (f[k] != null && (typeof f[k] !== 'string' || f[k].length > B.TEXT_MAX)) return `${k} va como texto de hasta ${B.TEXT_MAX} caracteres`;
      if (f.pedido != null && !(esObjeto(f.pedido) && typeof f.pedido.repo === 'string' && f.pedido.repo && f.pedido.repo.length <= B.TEXT_MAX && Number.isInteger(f.pedido.numero) && f.pedido.numero > 0)) return 'el pedido va como { repo: texto, numero: entero }';
      return null;
    })();
    if (motivo) { descartados.push({ hecho: nombre, motivo }); continue; }
    const limpio = { tipo: f.tipo, clave: f.clave, at: f.at };
    for (const k of HECHO_TEXTOS) if (f[k] != null) limpio[k] = f[k];
    if (f.pedido != null) limpio.pedido = { repo: f.pedido.repo, numero: f.pedido.numero };
    usables.push(limpio);
  }
  return { usables, descartados };
}

/**
 * El tablero del sitio. `dataDir`: la carpeta de datos (`SITE_DATA_DIR`); sin ella, nada se guarda y todo contesta
 * «sin disco». `fsp`: `fs.promises`, que una prueba reemplaza para demorar o romper la escritura.
 */
function crearTableroCompartido({ dataDir = null, ahora = Date.now, log = () => {}, fsp = fs.promises, pedidosPorClave = PEDIDOS_POR_CLAVE } = {}) {
  const dir = dataDir ? path.join(dataDir, 'board') : null;
  const f = dir ? {
    tablero: path.join(dir, 'tablero.json'), numeros: path.join(dir, 'tablero-numeros.json'), estado: path.join(dir, 'estado.json'),
    historia: path.join(dir, 'historia.jsonl'), fotos: path.join(dir, 'tablero-fotos.json'), firmas: path.join(dir, 'firmas-vistas.jsonl'),
    copias: path.join(dir, 'board-backups'), hechos: path.join(dir, 'tablero-hechos.json'), migracion: path.join(dir, 'migracion.json'),
    presencias: path.join(dir, 'presencias.json'),
  } : null;

  // un cambio por vez: cada pedido espera al anterior, sin trabar el proceso
  let cola = Promise.resolve();
  const enFila = (fn) => { const p = cola.then(fn, fn); cola = p.catch(() => {}); return p; };

  async function leerTexto(file) {
    try { return await fsp.readFile(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  }
  async function leerJson(file) {
    const t = await leerTexto(file);
    if (t == null) return { valor: null, texto: null };
    try { return { valor: JSON.parse(t), texto: t }; } catch (e) { throw new Error(`${path.basename(file)} está roto (${e.message})`); }
  }
  /** ¿Está el archivo en el disco? Un error que no es «no está» no se toma por «no está». */
  async function existe(file) {
    try { await fsp.stat(file); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
  }
  /**
   * Escribe aparte y renombra. El renombre ocupado se reintenta; uno que se hizo aunque avisó un error se ve en el
   * reintento (el temporal ya no está y el destino tiene el texto nuevo) y cuenta como hecho. Con `conservar` (el
   * tablero, el único que la lectura recupera), si igual falla y el destino no está o no se sabe, el temporal queda y el
   * error lo dice (`temporal`); si no, el temporal se borra.
   */
  async function escribirAparte(file, texto, { conservar = false } = {}) {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    // como los demás temporales del sitio: el número de proceso se repite entre réplicas que comparten el disco
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      await fsp.writeFile(tmp, texto);
    } catch (e) {
      try { await fsp.unlink(tmp); } catch { /* ya no está */ }
      throw e;
    }
    for (let i = 0; ; i++) {
      try { await fsp.rename(tmp, file); return; } catch (e) {
        if (e.code === 'ENOENT' && i > 0) {
          try { if (!(await existe(tmp)) && (await leerTexto(file)) === texto) return; } catch { /* sin saberlo, sigue como falla */ }
        }
        if (OCUPADO.has(e.code) && i < REINTENTOS_RENOMBRE.length) { await new Promise((r) => setTimeout(r, REINTENTOS_RENOMBRE[i])); continue; }
        let sigue = true;
        if (conservar) { try { sigue = await existe(file); } catch { sigue = false; } }
        if (!sigue) { e.temporal = path.basename(tmp); throw e; }
        try { await fsp.unlink(tmp); } catch { /* ya no está */ }
        throw e;
      }
    }
  }

  const huellaDe = (texto) => crypto.createHash('sha256').update(texto).digest('hex');
  const esTemporalDelTablero = (n) => typeof n === 'string' && n.startsWith(path.basename(f.tablero)) && TEMPORAL.test(n.slice(path.basename(f.tablero).length));

  /** Los temporales del tablero que hay en la carpeta. */
  async function temporalesDelTablero() {
    try { return (await fsp.readdir(dir)).filter(esTemporalDelTablero); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  }

  /**
   * El temporal que `guardar` anotó en `estado.json` al fallar el renombre, si sigue con su misma huella. Si el disco
   * tampoco dejó anotarlo (el mismo EACCES puede borrar estado.json), el único temporal que hay, si es un tablero y
   * su fila más alta no es menor que el contador del sitio: uno viejo, o uno entre varios, traería un tablero viejo.
   */
  async function temporalQueSirve(estado, temporales) {
    const anotado = esObjeto(estado) && esObjeto(estado.temporal) ? estado.temporal : null;
    if (anotado && esTemporalDelTablero(anotado.nombre) && typeof anotado.huella === 'string') {
      const texto = await leerTexto(path.join(dir, anotado.nombre));
      if (texto != null && huellaDe(texto) === anotado.huella) return anotado.nombre;
    }
    if (temporales.length !== 1) return null;
    let raw;
    try { raw = JSON.parse(await leerTexto(path.join(dir, temporales[0]))); } catch { return null; }
    if (!esObjeto(raw) || !Array.isArray(raw.pendientes)) return null;
    const alta = raw.pendientes.reduce((m, r) => Math.max(m, esObjeto(r) ? Number(String(r.id).slice(2)) || 0 : 0), 0);
    const nums = (await leerJson(f.numeros)).valor;
    const contador = Math.max(esObjeto(estado) && Number.isInteger(estado.ultimo) ? estado.ultimo : 0, esObjeto(nums) && Number.isInteger(nums.ultimo) ? nums.ultimo : 0);
    if (alta < contador) return null;
    // y no es de antes del último cambio que entró: cada cambio guardado se anota en la historia después de su tablero, y
    // uno que falla no la toca. Un temporal más viejo que la historia (un borrado que falló) traería un tablero viejo
    const hora = async (p) => { try { return (await fsp.stat(p)).mtimeMs; } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
    const deLaHistoria = await hora(f.historia);
    const delTemporal = await hora(path.join(dir, temporales[0]));
    return deLaHistoria == null || (delTemporal != null && delTemporal >= deLaHistoria) ? temporales[0] : null;
  }

  /** Sin tablero.json, el temporal que sirve se renombra a tablero.json y queda en la historia. Devuelve su nombre, o null. */
  async function recuperarDelTemporal(estado, temporales) {
    const nombre = await temporalQueSirve(estado, temporales);
    if (!nombre) return null;
    await fsp.rename(path.join(dir, nombre), f.tablero);
    const { temporal: _t, ...resto } = esObjeto(estado) ? estado : {};
    try { await escribirAparte(f.estado, `${JSON.stringify({ ...resto, hubo: true, hora: ahora() })}\n`); } catch (e) { log(`tablero: no anoté el estado (${e.code || e.message})`); }
    try { await fsp.appendFile(f.historia, `${JSON.stringify({ hora: new Date(ahora()).toISOString(), comando: 'recuperado', fila: null, temporal: nombre })}\n`); } catch (e) { log(`tablero: no anoté la historia (${e.code || e.message})`); }
    log(`tablero: recuperé tablero.json del temporal ${nombre}`);
    return nombre;
  }

  /** Borra los temporales del tablero que quedaron de antes: con tablero.json escrito, ninguno sirve. */
  async function borrarTemporalesViejos() {
    let nombres;
    try { nombres = await temporalesDelTablero(); } catch { return; }
    for (const n of nombres) { try { await fsp.unlink(path.join(dir, n)); } catch { /* lo saca la próxima */ } }
  }

  /**
   * Sin tablero.json: «perdido» si hubo uno, o si queda un rastro (el contador, la historia, la marca de la migración o
   * un temporal) aunque el disco haya borrado estado.json; «sin tablero, listo para migrar» sólo en una carpeta limpia,
   * porque migrar desde una máquina con un tablero viejo pisaría el del sitio. Un rastro que no se puede mirar no es
   * «no hay rastro»: el error sube.
   */
  async function sinTableroJson(estado, temporales) {
    const rastro = (estado && estado.hubo) || temporales.length > 0 || (await existe(f.numeros)) || (await existe(f.historia)) || (await existe(f.migracion));
    return rastro ? { estado: 'tablero_perdido', temporales } : { estado: 'sin_tablero' };
  }

  /** Lo que hay en el disco: el estado del tablero, el tablero, el contador y la hora de su archivo. */
  async function leerTodo() {
    const estado = (await leerJson(f.estado)).valor;
    let tablero = await leerJson(f.tablero);
    if (tablero.valor == null) {
      const temporales = await temporalesDelTablero();
      if (await recuperarDelTemporal(estado, temporales)) tablero = await leerJson(f.tablero);
      else return sinTableroJson(estado, temporales);
    }
    const raw = tablero.valor;
    if (!esObjeto(raw) || (raw.pendientes != null && !Array.isArray(raw.pendientes))) throw new Error('el tablero no tiene la forma de un tablero');
    const nums = await leerJson(f.numeros);
    const n = esObjeto(nums.valor) ? nums.valor : {};
    const delEstado = estado && Number.isInteger(estado.ultimo) ? estado.ultimo : 0;
    const numbers = { ultimo: Math.max(Number.isInteger(n.ultimo) && n.ultimo >= 0 ? n.ultimo : 0, delEstado), dados: esObjeto(n.dados) ? n.dados : {} };
    let writtenAt = null;
    try { writtenAt = (await fsp.stat(f.tablero)).mtimeMs; } catch { /* sin hora */ }
    return { estado: 'cargado', raw: { ...raw, pendientes: raw.pendientes || [] }, texto: tablero.texto, numbers, numerosTexto: nums.texto, info: esObjeto(estado) ? estado : {}, writtenAt };
  }

  async function anotarFoto(rows, tz) {
    try {
      const prev = (await leerJson(f.fotos)).valor;
      const next = B.photoOf(prev, rows, ahora(), { tz });
      if (next) await escribirAparte(f.fotos, `${JSON.stringify(next, null, 2)}\n`);
    } catch (e) { log(`tablero: no anoté la foto del día (${e.code || e.message})`); }
  }

  async function copiar(texto) {
    await fsp.mkdir(f.copias, { recursive: true });
    const nombre = `tablero-${new Date(ahora()).toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}.json`;
    await fsp.writeFile(path.join(f.copias, nombre), texto, { flag: 'wx' });
    const todas = (await fsp.readdir(f.copias)).filter((x) => B.BACKUP_NAME.test(x)).sort();
    for (const vieja of todas.slice(0, Math.max(0, todas.length - B.BACKUPS_KEPT))) { try { await fsp.unlink(path.join(f.copias, vieja)); } catch { /* la saca la próxima */ } }
    return nombre;
  }

  /**
   * Los pedidos de las últimas 24 h, con este agregado. De cada clave quedan los `pedidosPorClave` más nuevos: el archivo
   * del tablero se lee y se reescribe entero en cada pedido, y una máquina no puede sacar los pedidos de otra.
   */
  function pedidosCon(raw, clave, respuesta) {
    const meta = B.metaOf(raw) || {};
    const t = ahora();
    const previos = esObjeto(meta.pedidos) ? meta.pedidos : {};
    const vigentes = Object.entries(previos).filter(([, v]) => esObjeto(v) && Number.isFinite(v.at) && t - v.at < DIA_MS);
    if (clave) vigentes.push([clave, { at: t, respuesta }]);
    const porClave = new Map();
    for (const [k, v] of vigentes) {
      const huella = k.slice(0, k.indexOf(':'));
      if (!porClave.has(huella)) porClave.set(huella, []);
      porClave.get(huella).push([k, v]);
    }
    const quedan = [];
    for (const lista of porClave.values()) quedan.push(...lista.sort((a, b) => a[1].at - b[1].at).slice(-pedidosPorClave));
    return Object.fromEntries(quedan);
  }

  /**
   * Escribe: el contador, el tablero (con el pedido y su respuesta adentro), el estado, la historia y la foto. Si el tablero
   * no se escribe y el disco tiene el de antes, el contador vuelve: esos números no se gastan. Si el disco tiene otro, o el
   * cambio quedó en un temporal, no vuelve: sus números pueden estar en el tablero.
   */
  async function guardar(todo, { saved, numbers, respuesta, clavePedido, historia, tz, copia = false }) {
    let final;
    try {
      // la copia antes que nada: su nombre va en la respuesta que queda guardada con el pedido
      if (copia && todo.texto != null) respuesta.cuerpo.copia = await copiar(todo.texto);
      final = { ...saved, meta: { ...(B.metaOf(saved) || {}), pedidos: pedidosCon(saved, clavePedido, respuesta) } };
      if (numbers) await escribirAparte(f.numeros, `${JSON.stringify(numbers, null, 2)}\n`);
      const texto = textoDe(final);
      try {
        await escribirAparte(f.tablero, texto, { conservar: true });
      } catch (e) {
        if (e.temporal) {
          // el temporal anotado es el único que la lectura recupera
          try { await escribirAparte(f.estado, `${JSON.stringify({ ...todo.info, hubo: true, temporal: { nombre: e.temporal, huella: huellaDe(texto) } })}\n`); } catch (x) { log(`tablero: no anoté el temporal en el estado (${x.code || x.message})`); }
        } else {
          try { e.igual = (await leerTexto(f.tablero)) === todo.texto; } catch { e.igual = false; }
          if (numbers && e.igual) {
            try { if (todo.numerosTexto == null) await fsp.unlink(f.numeros); else await escribirAparte(f.numeros, todo.numerosTexto); } catch { /* el contador del estado lo cubre */ }
          }
        }
        throw e;
      }
      await borrarTemporalesViejos();
    } catch (e) {
      log(`tablero: no pude escribir (${e.code || e.message})${e.temporal ? `; tablero.json no está y quedó el temporal ${e.temporal}` : ''}`);
      // «quedó como estaba» sólo si se ve: el tablero del disco es el de antes del cambio
      if (e.temporal) return falla(500, 'disco', `no pude escribir el tablero (${e.code || e.message}): el disco borró tablero.json y el cambio quedó en un temporal, que el sitio recupera en la próxima lectura`);
      return falla(500, 'disco', e.igual ? `no pude escribir el tablero (${e.code || e.message}): quedó como estaba` : `no pude escribir el tablero (${e.code || e.message}): no sé cómo quedó; leelo antes de repetir el cambio`);
    }
    const ultimo = numbers ? numbers.ultimo : todo.numbers.ultimo;
    // la zona de la máquina que lo cambió: la vista de Oficinas dice las horas en esa zona (historia 8.342)
    const { temporal: _t, ...info } = todo.info;
    try { await escribirAparte(f.estado, `${JSON.stringify({ ...info, hubo: true, ultimo: Math.max(ultimo, todo.numbers.ultimo), hora: ahora(), ...(B.validZone(tz) ? { zona: tz } : {}) })}\n`); } catch (e) { log(`tablero: no anoté el estado (${e.code || e.message})`); }
    if (historia) {
      // el cambio ya quedó: si la historia no se anota, la respuesta lo dice, para que la máquina no lo dé por auditado
      try { await fsp.appendFile(f.historia, `${JSON.stringify({ hora: new Date(ahora()).toISOString(), zona: tz, ...historia })}\n`); } catch (e) {
        log(`tablero: no anoté la historia (${e.code || e.message})`);
        respuesta = { ...respuesta, cuerpo: { ...respuesta.cuerpo, historia: false } };
      }
    }
    await anotarFoto(final.pendientes, tz);
    avisarCambio();
    return respuesta;
  }

  // quien dibuja el tablero (el centro de las oficinas) se entera de cada cambio guardado; un aviso que falla no
  // deshace el cambio
  const alCambiarFns = new Set();
  function avisarCambio() {
    for (const fn of alCambiarFns) { try { fn(); } catch (e) { log(`tablero: el aviso de cambio falló (${e.message})`); } }
  }

  /**
   * Lo que se dibuja del tablero, sin efectos (no anota la foto del día, como `leer`): `{ estado }` sin tablero o con el
   * tablero perdido; si no, `{ estado: 'cargado', raw, hora, zona }`, con la hora y la zona del último cambio (`zona`
   * null en un estado de antes de la historia 8.342). Si el disco falla, `{ estado: 'ilegible', motivo }`.
   */
  async function vista() {
    if (!f) return { estado: 'sin_tablero' };
    // en la fila de las escrituras: una lectura con el archivo abierto hace fallar el renombre en el disco compartido
    return enFila(vistaAhora);
  }
  async function vistaAhora() {
    try {
      const todo = await leerTodo();
      if (todo.estado !== 'cargado') return { estado: todo.estado };
      const hora = Number.isFinite(todo.info.hora) ? todo.info.hora : todo.writtenAt;
      // las fotos del día alimentan el pronóstico; si no se leen, el pronóstico lo dice y el tablero se dibuja igual
      let fotos = null;
      let fotosError = null;
      try { fotos = (await leerJson(f.fotos)).valor || {}; } catch (e) { fotosError = e.code || e.message; }
      return { estado: 'cargado', raw: sinPedidos(todo.raw), hora: Number.isFinite(hora) ? hora : null, zona: B.validZone(todo.info.zona) ? todo.info.zona : null, fotos, fotosError };
    } catch (e) {
      log(`tablero: no pude leer el tablero para dibujarlo (${e.code || e.message})`);
      return { estado: 'ilegible', motivo: e.code || e.message };
    }
  }

  /**
   * Suma entradas al registro de hechos del sitio (`board/tablero-hechos.json`, los 500 más nuevos), con la máquina que
   * las mandó. El cambio ya quedó: un registro que no se escribe se anota en el log y no deshace nada.
   */
  async function anotarHechos(entradas, quien) {
    if (!entradas.length) return;
    try {
      let previos = [];
      try { const v = (await leerJson(f.hechos)).valor; if (Array.isArray(v)) previos = v; } catch (e) { log(`tablero: el registro de hechos estaba roto, empiezo otro (${e.message})`); }
      const anotado = new Date(ahora()).toISOString();
      const nuevas = entradas.map((x) => ({ ...x, anotado, maquina: quien.maquina }));
      await escribirAparte(f.hechos, `${JSON.stringify([...previos, ...nuevas].slice(-HECHOS_GUARDADOS), null, 2)}\n`);
    } catch (e) { log(`tablero: no anoté los hechos (${e.code || e.message})`); }
  }

  /** La lectura `hechos`: el registro del sitio, los 500 más nuevos. */
  async function leerHechos() {
    try {
      const v = (await leerJson(f.hechos)).valor;
      return ok({ hechos: Array.isArray(v) ? v.slice(-HECHOS_GUARDADOS) : [] });
    } catch (e) { return falla(500, 'disco', `no pude leer el registro de hechos (${e.code || e.message})`); }
  }

  /** La lectura `copias`: las copias del tablero del sitio, la más nueva primero, como `backups` de la máquina. */
  async function leerCopias(tz) {
    let nombres;
    try { nombres = (await fsp.readdir(f.copias)).filter((x) => B.BACKUP_NAME.test(x)); } catch (e) {
      if (e.code === 'ENOENT') return ok({ copias: [] });
      return falla(500, 'disco', `no pude leer las copias (${e.code || e.message})`);
    }
    const copias = [];
    for (const nombre of nombres) {
      let at = 0;
      let pend = null;
      try {
        const file = path.join(f.copias, nombre);
        at = (await fsp.stat(file)).mtimeMs;
        const v = JSON.parse(await fsp.readFile(file, 'utf8'));
        if (esObjeto(v) && Array.isArray(v.pendientes)) pend = v.pendientes;
      } catch { /* se lista como ilegible */ }
      copias.push({ nombre, at, filas: pend ? pend.length : null, abiertas: pend ? pend.filter((p) => esObjeto(p) && p.estado !== 'hecho').length : null, hora: at ? B.localIso(at, tz) : null });
    }
    copias.sort((a, b) => b.at - a.at || b.nombre.localeCompare(a.nombre));
    return ok({ copias: copias.map(({ at: _a, ...resto }) => resto) });
  }

  // ── La migración (historia 8.341): los bytes de los archivos de una máquina, en partes, armados aparte y confirmados ──

  const carpetaDe = (id) => path.join(dir, `migracion-${id}`);

  /** Las migraciones sin terminar de más de 24 h, por la hora en que llegó su primera parte, se borran. */
  async function limpiarMigraciones() {
    let nombres = [];
    try { nombres = await fsp.readdir(dir); } catch { return; }
    for (const n of nombres) {
      if (!n.startsWith('migracion-')) continue;
      const carpeta = path.join(dir, n);
      try {
        let at = null;
        try { at = JSON.parse(await fsp.readFile(path.join(carpeta, 'inicio.json'), 'utf8')).at; } catch { at = (await fsp.stat(carpeta)).mtimeMs; }
        if (Number.isFinite(at) && ahora() - at > DIA_MS) await fsp.rm(carpeta, { recursive: true, force: true });
      } catch { /* la borra la próxima */ }
    }
  }

  /** Quién migró y cuándo, de la marca; null sin marca. */
  async function marcaDeMigracion() {
    try { const v = (await leerJson(f.migracion)).valor; return esObjeto(v) ? v : null; } catch { return null; }
  }
  async function yaMigrado() {
    const m = await marcaDeMigracion();
    const quien = m ? `: lo migró ${m.persona} desde ${m.maquina} el ${String(m.hora || '').slice(0, 10)}` : '';
    return falla(409, 'ya_migrado', `el sitio ya tiene tablero${quien}. No se pisa: los cambios van con board.js contra el sitio`);
  }
  async function hayTablero() {
    try { await fsp.access(f.tablero); return true; } catch { return false; }
  }

  const esHuella = (v) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
  function indiceProblema(indice) {
    if (!esObjeto(indice)) return 'la primera parte trae el índice de los archivos';
    if (!indice.tablero) return 'el índice trae el tablero';
    for (const [k, v] of Object.entries(indice)) {
      if (!esArchivo(k)) return `el índice trae un archivo que no conozco («${String(k).slice(0, 20)}»)`;
      if (!esObjeto(v) || !esHuella(v.sha256) || !Number.isInteger(v.bytes) || v.bytes < 0) return `el índice de ${k} va como { sha256, bytes }`;
    }
    return null;
  }

  const demasiado = (que) => falla(413, 'migracion_grande', `${que} pasa${que.startsWith('las ') ? 'n' : ''} del tope de ${MIGRACION_BYTES_MAX / (1024 * 1024)} MB de una migración: no la tomé`);
  async function migracionesAbiertas() {
    return (await fsp.readdir(dir)).filter((x) => x.startsWith('migracion-')).length;
  }
  /** Los bytes que ya ocupa una migración en el disco. */
  async function bytesDe(carpeta) {
    let total = 0;
    for (const x of await fsp.readdir(carpeta)) { try { total += (await fsp.stat(path.join(carpeta, x))).size; } catch { /* se fue */ } }
    return total;
  }

  /**
   * Una migración nueva de una clave deja de lado las que esa misma clave empezó y no terminó: la máquina que repite
   * «desde el principio» (AC 13 y 14) no queda frenada por sus propios intentos, y una sola clave no ocupa todas las
   * migraciones abiertas del sitio.
   */
  async function soltarLasDe(huellaDeQuien, salvo) {
    let nombres = [];
    try { nombres = await fsp.readdir(dir); } catch { return; }
    for (const n of nombres) {
      if (!n.startsWith('migracion-') || path.join(dir, n) === salvo) continue;
      const carpeta = path.join(dir, n);
      try {
        const de = JSON.parse(await fsp.readFile(path.join(carpeta, 'inicio.json'), 'utf8')).huella;
        if (de && de === huellaDeQuien) await fsp.rm(carpeta, { recursive: true, force: true });
      } catch { /* sin dueño legible: la borra el vencimiento de las 24 h */ }
    }
  }

  async function migrarParte(cuerpo, quien = {}) {
    const { id, n, total, archivo, trozo, huella } = cuerpo;
    if (typeof id !== 'string' || !MIGRACION_ID.test(id)) return regla(['la migración va con su id: letras, números y guiones']);
    if (!Number.isInteger(total) || total < 1 || total > MIGRACION_PARTES_MAX || !Number.isInteger(n) || n < 1 || n > total) return regla([`la parte va con n y total, enteros, n de 1 a total (hasta ${MIGRACION_PARTES_MAX})`]);
    if (!esArchivo(archivo)) return regla([`la parte va con archivo: ${Object.keys(MIGRACION_ARCHIVOS).join(', ')}`]);
    if (typeof trozo !== 'string') return regla(['la parte va con su trozo de texto']);
    if (huella !== sha(trozo)) return falla(422, 'huella', `la huella de la parte ${n} no coincide con su contenido: llegó cambiada. Se repite la migración desde el principio`);
    if (n === 1) {
      const p = indiceProblema(cuerpo.indice);
      if (p) return regla([p]);
      const declarados = Object.values(cuerpo.indice).reduce((s, v) => s + v.bytes, 0);
      if (declarados > MIGRACION_BYTES_MAX) return demasiado(`el tablero que llega pesa ${declarados} bytes`);
    }
    if (await hayTablero()) return yaMigrado();
    await limpiarMigraciones();
    const carpeta = carpetaDe(id);
    let existe = true;
    try { await fsp.access(carpeta); } catch { existe = false; }
    if (!existe && esHuella(quien.huella)) await soltarLasDe(quien.huella, carpeta);
    if (!existe && (await migracionesAbiertas()) >= MIGRACIONES_ABIERTAS_MAX) return falla(429, 'migraciones_abiertas', `ya hay ${MIGRACIONES_ABIERTAS_MAX} migraciones sin terminar en el sitio: se borran solas a las 24 h`);
    if (existe && (await bytesDe(carpeta)) + Buffer.byteLength(trozo) > MIGRACION_BYTES_MAX) return demasiado('las partes recibidas');
    await fsp.mkdir(carpeta, { recursive: true });
    const inicio = path.join(carpeta, 'inicio.json');
    try { await fsp.writeFile(inicio, JSON.stringify({ at: ahora(), ...(esHuella(quien.huella) ? { huella: quien.huella } : {}) }), { flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    await escribirAparte(path.join(carpeta, `parte-${n}.json`), JSON.stringify({ n, total, archivo, trozo, huella, ...(n === 1 ? { indice: cuerpo.indice } : {}) }));
    return ok({ n, total });
  }

  /** Los archivos de la migración juntados y validados, sin escribir nada; `{ problema }` si algo falta o no pasa. */
  /**
   * Lo que el sitio acepta en el `meta` de un tablero que llega entero (save, migración): «Te toca» como textos, sus
   * fechas como un mapa de textos y el inicio del pronóstico como un día que existe. Lo que no pasa dejaría a todas las
   * máquinas sin poder leer el tablero.
   */
  function problemasDeMeta(meta) {
    if (meta == null) return [];
    if (!esObjeto(meta)) return ['el meta del tablero va como un objeto'];
    const ps = [];
    if (meta.teToca != null && !(Array.isArray(meta.teToca) && meta.teToca.every((x) => typeof x === 'string' && x.length <= B.TEXT_MAX))) ps.push(`«Te toca» va como una lista de textos de hasta ${B.TEXT_MAX} letras`);
    if (meta.teTocaDesde != null && !(esObjeto(meta.teTocaDesde) && Object.values(meta.teTocaDesde).every((x) => typeof x === 'string'))) ps.push('las fechas de «Te toca» van como un mapa de textos');
    if (meta.pronosticoDesde != null) { const p = B.metaProblem('pronosticoDesde', meta.pronosticoDesde); if (p) ps.push(p.split('. ')[0]); }
    return ps;
  }

  async function juntar(id) {
    const carpeta = carpetaDe(id);
    const leerParte = async (n) => { try { return JSON.parse(await fsp.readFile(path.join(carpeta, `parte-${n}.json`), 'utf8')); } catch { return null; } };
    const primera = await leerParte(1);
    if (!primera) return { problema: falla(409, 'incompleta', 'falta la parte 1: se repite la migración desde el principio') };
    const textos = {};
    for (let i = 1; i <= primera.total; i += 1) {
      const p = i === 1 ? primera : await leerParte(i);
      if (!p || p.total !== primera.total) return { problema: falla(409, 'incompleta', `falta la parte ${i} de ${primera.total}: se repite la migración desde el principio`) };
      textos[p.archivo] = (textos[p.archivo] || '') + p.trozo;
    }
    const indice = primera.indice;
    for (const k of Object.keys(textos)) if (!Object.hasOwn(indice, k)) return { problema: regla([`llegó ${k} y el índice no lo nombra`]) };
    for (const [k, v] of Object.entries(indice)) {
      const t = textos[k] == null ? '' : textos[k];
      if (sha(t) !== v.sha256 || Buffer.byteLength(t) !== v.bytes) return { problema: falla(422, 'huella', `${MIGRACION_ARCHIVOS[k]} armado no coincide con su huella: se repite la migración desde el principio`) };
    }
    // se valida sin cambiar nada: lo que se escribe son estos mismos bytes
    const parse = (k, defecto) => { if (textos[k] == null) return defecto; try { return JSON.parse(textos[k]); } catch { return undefined; } };
    const raw = parse('tablero');
    if (!esObjeto(raw) || !Array.isArray(raw.pendientes)) return { problema: regla(['el tablero no tiene la forma de un tablero']) };
    const meta = problemasDeMeta(raw.meta);
    if (meta.length) return { problema: regla(meta) };
    const nums = parse('numeros', { ultimo: 0, dados: {} });
    if (!esObjeto(nums) || !Number.isInteger(nums.ultimo) || nums.ultimo < 0) return { problema: regla(['tablero-numeros.json no trae el último número dado']) };
    if (textos.fotos != null && !esObjeto(parse('fotos'))) return { problema: regla(['tablero-fotos.json no es un mapa por día']) };
    if (textos.hechos != null && !Array.isArray(parse('hechos'))) return { problema: regla(['tablero-hechos.json no es una lista']) };
    const filas = raw.pendientes;
    const sinNumero = filas.filter((r) => !esObjeto(r) || !/^T-\d+$/.test(String(r.id || ''))).map((r) => ({ fila: esObjeto(r) && r.titulo ? String(r.titulo).slice(0, 80) : '(una fila)', regla: 'sin número T-n' }));
    const ps = [...sinNumero, ...filas.filter(esObjeto).flatMap((r) => B.rowShape(r)), ...B.rowProblems(filas, { ultimo: nums.ultimo, dados: esObjeto(nums.dados) ? nums.dados : {} })];
    if (ps.length) return { problema: regla(ps) };
    const mayor = filas.reduce((m, r) => Math.max(m, Number(String(r.id).slice(2)) || 0), 0);
    if (nums.ultimo < mayor) return { problema: regla([`el contador (T-${nums.ultimo}) es menor que la fila más alta (T-${mayor})`]) };
    const estado = (await leerJson(f.estado)).valor;
    // el contador del disco también: sin estado.json (el disco lo borró), es lo que dice hasta dónde llegó el tablero
    let delDisco = null;
    try { delDisco = (await leerJson(f.numeros)).valor; } catch { /* roto: lo cubre el estado */ }
    const delSitio = Math.max(esObjeto(estado) && Number.isInteger(estado.ultimo) ? estado.ultimo : 0, esObjeto(delDisco) && Number.isInteger(delDisco.ultimo) ? delDisco.ultimo : 0);
    if (nums.ultimo < delSitio) return { problema: regla([`el contador que llega (T-${nums.ultimo}) es menor que el último que dio el sitio (T-${delSitio}): los números no bajan`]) };
    return { textos, filas, ultimo: nums.ultimo, estado: esObjeto(estado) ? estado : {} };
  }

  async function migrarArmar(cuerpo) {
    if (typeof cuerpo.id !== 'string' || !MIGRACION_ID.test(cuerpo.id)) return regla(['la migración va con su id']);
    if (await hayTablero()) return yaMigrado();
    await limpiarMigraciones();
    const j = await juntar(cuerpo.id);
    if (j.problema) return j.problema;
    const carpeta = carpetaDe(cuerpo.id);
    for (const [k, t] of Object.entries(j.textos)) await escribirAparte(path.join(carpeta, `armado-${k}`), t);
    const huella = sha(j.textos.tablero);
    await escribirAparte(path.join(carpeta, 'armado.json'), JSON.stringify({ huella, ultimo: j.ultimo, archivos: Object.keys(j.textos) }));
    return ok({ huella, ultimo: j.ultimo, filas: j.filas.map((r) => ({ id: r.id, titulo: r.titulo })) });
  }

  async function migrarConfirmar(cuerpo, quien) {
    if (typeof cuerpo.id !== 'string' || !MIGRACION_ID.test(cuerpo.id)) return regla(['la migración va con su id']);
    const marca = await marcaDeMigracion();
    // la misma confirmación repetida, con la misma clave, contesta lo mismo
    if (marca && marca.id === cuerpo.id && marca.clave === quien.huella && esObjeto(marca.respuesta)) return marca.respuesta;
    if (await hayTablero()) return yaMigrado();
    const carpeta = carpetaDe(cuerpo.id);
    let armado;
    try { armado = JSON.parse(await fsp.readFile(path.join(carpeta, 'armado.json'), 'utf8')); } catch { return falla(409, 'sin_armar', 'la migración no está armada: se repite desde el principio'); }
    const j = await juntar(cuerpo.id);
    if (j.problema) return j.problema;
    if (sha(j.textos.tablero) !== armado.huella) return falla(409, 'sin_armar', 'lo armado cambió: se repite la migración desde el principio');
    // el tablero último: el sitio decide por ese archivo si hay tablero, así que uno cortado a mitad sigue «sin tablero»
    for (const k of ['numeros', 'fotos', 'hechos', 'tablero']) {
      if (!j.textos[k] && j.textos[k] !== '') continue;
      try { await fsp.rename(path.join(carpeta, `armado-${k}`), path.join(dir, MIGRACION_ARCHIVOS[k])); } catch (e) {
        log(`tablero: la migración no pudo pasar ${k} (${e.code || e.message})`);
        return falla(500, 'disco', `no pude pasar ${MIGRACION_ARCHIVOS[k]} (${e.code || e.message}): el sitio sigue sin tablero, se repite la migración`);
      }
    }
    // un temporal de antes de la migración ya no sirve: si el tablero se perdiera otra vez, no tiene que parecer el bueno
    await borrarTemporalesViejos();
    const hora = new Date(ahora()).toISOString();
    const ultimo = Math.max(j.ultimo, Number.isInteger(j.estado.ultimo) ? j.estado.ultimo : 0);
    try { await escribirAparte(f.estado, `${JSON.stringify({ ...j.estado, hubo: true, ultimo, hora: ahora(), ...(B.validZone(cuerpo.zona) ? { zona: cuerpo.zona } : {}) })}\n`); } catch (e) { log(`tablero: no anoté el estado (${e.code || e.message})`); }
    const respuesta = ok({ persona: quien.persona, maquina: quien.maquina, hora, filas: j.filas.length, ultimo });
    try { await escribirAparte(f.migracion, `${JSON.stringify({ id: cuerpo.id, clave: quien.huella, persona: quien.persona, maquina: quien.maquina, hora, huella: armado.huella, respuesta }, null, 2)}\n`); } catch (e) { log(`tablero: no anoté la marca de la migración (${e.code || e.message})`); }
    try { await fsp.rm(carpeta, { recursive: true, force: true }); } catch { /* la borra la limpieza */ }
    try { await fsp.appendFile(f.historia, `${JSON.stringify({ hora, zona: cuerpo.zona, persona: quien.persona, maquina: quien.maquina, comando: 'migrar-confirmar', fila: null, filas: j.filas.length })}\n`); } catch (e) { log(`tablero: no anoté la historia (${e.code || e.message})`); }
    avisarCambio();
    return respuesta;
  }

  const migraciones = { 'migrar-parte': migrarParte, 'migrar-armar': migrarArmar, 'migrar-confirmar': migrarConfirmar };

  /** Un cambio que no cambia filas (ya estaba, ya no estaba): se anota sólo el pedido, así repetirlo contesta lo mismo. */
  const soloPedido = (todo, respuesta, clavePedido, tz) => guardar(todo, { saved: todo.raw, numbers: null, respuesta, clavePedido, historia: null, tz });

  function choque(motivo, ahoraFila) {
    return falla(409, 'choque', motivo, { ahora: ahoraFila === undefined ? null : ahoraFila });
  }

  /** Lo que vio la máquina (`antes`) contra lo de ahora: null si coincide; si no, el choque. */
  function choqueDeAntes(fila, antes) {
    if (!esObjeto(antes)) return null;
    for (const [k, v] of Object.entries(antes)) if (!mismo(fila[k], v)) return choque(`la fila ${fila.id} cambió desde que la viste (${k})`, fila);
    return null;
  }

  /**
   * Aplica un cambio puro de board.js al tablero leído y lo guarda. `cambio(raw, numbers)` devuelve lo que devuelven las
   * funciones de board.js; `luego(prep)` arma la respuesta y la historia con lo preparado.
   */
  async function aplicar(todo, cuerpo, quien, { cambio, luego, tope = false, allowShrink = false, copia = false, alNada = null }) {
    const tz = cuerpo.zona;
    let prep;
    try {
      prep = B.prepare({ raw: todo.raw, text: todo.texto }, todo.numbers, cambio, { now: ahora(), writtenAt: todo.writtenAt, recuperar: false, tz, tope, allowShrink });
    } catch (e) { return regla([e.message]); }
    if (prep.code != null) {
      if (prep.nada && alNada) return alNada();
      return regla(prep.problems || lineasComoReglas(prep.lines));
    }
    const { respuesta, historia } = luego(prep);
    return guardar(todo, { saved: prep.saved, numbers: prep.numbers.numbers, respuesta, clavePedido: `${quien.huella}:${cuerpo.pedido}`, historia: { persona: quien.persona, maquina: quien.maquina, comando: cuerpo.comando, ...historia }, tz, copia });
  }

  /** El tema y la clave de una ficha de la puerta de los pendientes (tema «pendiente/<tipo>», título «<clave> · <título>»), o null. */
  const clavePendiente = (c) => {
    if (!esObjeto(c) || typeof c.tema !== 'string' || !c.tema.startsWith('pendiente/') || typeof c.titulo !== 'string') return null;
    const i = c.titulo.indexOf(' · ');
    return i > 0 ? [c.tema, c.titulo.slice(0, i)] : null;
  };
  const filaPorId = (raw, id) => raw.pendientes.find((r) => esObjeto(r) && r.id === B.taskId(id)) || null;
  const formaDe = (rows) => rows.flatMap((r) => B.rowShape(r));

  /** Un cambio de una fila (`set`, `close`, `drop`) con su choque. */
  async function deUnaFila(todo, cuerpo, quien, hacer) {
    const actual = filaPorId(todo.raw, cuerpo.id);
    if (!actual) return choque(`no hay una fila ${B.taskId(cuerpo.id) || String(cuerpo.id).slice(0, 20)} en el tablero: otra sesión la sacó`, null);
    const c = choqueDeAntes(actual, cuerpo.antes);
    if (c) return c;
    if (cuerpo.comando === 'close' && actual.estado === 'hecho') return soloPedido(todo, ok({ codigo: 'ya_estaba', id: actual.id }), `${quien.huella}:${cuerpo.pedido}`, cuerpo.zona);
    const antes = { ...actual };
    return aplicar(todo, cuerpo, quien, {
      cambio: (raw) => hacer(raw),
      luego: (prep) => {
        const despues = prep.rows.find((r) => r.id === antes.id) || null;
        return { respuesta: ok({ id: antes.id }), historia: { fila: antes.id, campos: diferencias(antes, despues) } };
      },
    });
  }

  const comandos = {
    async add(todo, cuerpo, quien) {
      if (!esObjeto(cuerpo.campos)) return regla(['add va con campos, un objeto']);
      if ('ultimoHecho' in cuerpo.campos) return regla(['ultimoHecho lo escribe sólo el sync del sitio']);
      const forma = B.rowShape(cuerpo.campos);
      if (forma.length) return regla(forma);
      // una ficha de la puerta de los pendientes no se suma dos veces: la máquina mira si la clave está y después la da
      // de alta, en dos pasos, y dos máquinas a la vez la ven libre las dos. Acá los cambios entran de a uno: con una
      // abierta del mismo tema y la misma clave, se devuelve su número. La respuesta queda guardada con el pedido, así
      // un alta que sale de la cola de una máquina recibe ese mismo número
      const clave = clavePendiente(cuerpo.campos);
      const igual = clave && cuerpo.campos.estado !== 'hecho' ? todo.raw.pendientes.find((r) => esObjeto(r) && r.estado !== 'hecho' && mismo(clavePendiente(r), clave)) : null;
      if (igual) return soloPedido(todo, ok({ codigo: 'ya_estaba', id: igual.id }), `${quien.huella}:${cuerpo.pedido}`, cuerpo.zona);
      let nueva = null;
      return aplicar(todo, cuerpo, quien, {
        cambio: (raw) => { const r = B.changes.add(raw, cuerpo.campos, { now: ahora(), tz: cuerpo.zona, pideCorto: false }); nueva = r.row || null; return r; },
        luego: () => ({ respuesta: ok({ id: nueva.id }), historia: { fila: nueva.id, campos: diferencias({}, nueva) } }),
      });
    },
    set(todo, cuerpo, quien) {
      if (!esObjeto(cuerpo.campos)) return regla(['set va con campos, un objeto']);
      if ('ultimoHecho' in cuerpo.campos) return regla(['ultimoHecho lo escribe sólo el sync del sitio']);
      // un campo vacío lo saca, igual que en el tablero local: la forma se mira sólo en lo que queda con valor
      const conValor = Object.fromEntries(Object.entries(cuerpo.campos).filter(([, v]) => v !== ''));
      const forma = B.rowShape(conValor);
      if (forma.length) return regla(forma);
      return deUnaFila(todo, cuerpo, quien, (raw) => B.changes.set(raw, cuerpo.id, cuerpo.campos));
    },
    close(todo, cuerpo, quien) {
      if (cuerpo.real != null && !(typeof cuerpo.real === 'string' && B.validLocalHour(cuerpo.real, cuerpo.zona))) return regla(['real va como AAAA-MM-DDTHH:MM, con una hora que exista']);
      return deUnaFila(todo, cuerpo, quien, (raw) => B.changes.close(raw, cuerpo.id, { real: cuerpo.real || null, now: ahora(), tz: cuerpo.zona }));
    },
    async drop(todo, cuerpo, quien) {
      if (typeof cuerpo.motivo !== 'string' || !cuerpo.motivo.trim() || cuerpo.motivo.length > B.TEXT_MAX) return regla(['drop va con motivo: por qué sale']);
      const fila = filaPorId(todo.raw, cuerpo.id);
      const r = await deUnaFila(todo, cuerpo, quien, (raw) => B.changes.drop(raw, cuerpo.id));
      // como la máquina: la fila que sale sin terminar queda en el registro de hechos, con su motivo
      if (r.status === 200 && fila) await anotarHechos([{ id: fila.id, tipo: 'descartada', clave: `descartada:${fila.id}`, titulo: typeof fila.titulo === 'string' ? fila.titulo : '', motivo: cuerpo.motivo, hora: B.localIso(ahora(), cuerpo.zona) }], quien);
      return r;
    },
    due(todo, cuerpo, quien) {
      const linea = typeof cuerpo.linea === 'string' ? cuerpo.linea : '';
      if (cuerpo.accion !== 'confirm' && cuerpo.accion !== 'drop') return regla(['due va con accion: confirm o drop']);
      const clave = B.tocaKeys(todo.raw).find((k) => B.tocaId(k) === linea) || null;
      if (!clave) {
        if (cuerpo.accion === 'confirm') return choque(`no hay una línea ${linea.slice(0, 12)} en «Te toca»: otra sesión la sacó`, null);
        return soloPedido(todo, ok({ codigo: 'ya_no_estaba' }), `${quien.huella}:${cuerpo.pedido}`, cuerpo.zona);
      }
      const antes = (B.metaOf(todo.raw) || {});
      return aplicar(todo, cuerpo, quien, {
        cambio: (raw) => (cuerpo.accion === 'confirm' ? B.changes.dueConfirm(raw, linea) : B.changes.dueDrop(raw, linea)),
        luego: (prep) => ({ respuesta: ok({ linea }), historia: { fila: null, linea, campos: diferencias({ teToca: antes.teToca, teTocaDesde: antes.teTocaDesde }, { teToca: (prep.saved.meta || {}).teToca, teTocaDesde: (prep.saved.meta || {}).teTocaDesde }) } }),
      });
    },
    save(todo, cuerpo, quien) {
      const t = cuerpo.tablero;
      if (!esObjeto(t) || !Array.isArray(t.pendientes)) return regla(['save va con tablero: un objeto con pendientes, una lista']);
      const meta = esObjeto(t.meta) ? t.meta : {};
      if (typeof meta.base !== 'string' || meta.base !== baseDe(todo.raw)) {
        const cambiaron = Object.keys(diferenciasDeFilas(todo.raw.pendientes, t.pendientes)).filter((id) => /^T-/.test(id));
        return falla(409, 'base_vieja', 'el tablero cambió desde que lo leíste: no escribí nada. Leelo de nuevo y pasale tus cambios', { cambiaron });
      }
      const forma = [...formaDe(t.pendientes), ...problemasDeMeta(t.meta)];
      if (forma.length) return regla(forma);
      // el ultimoHecho de cada fila es el del sitio, nunca el del cuerpo; los pedidos, los del sitio
      const delSitio = new Map(todo.raw.pendientes.filter(esObjeto).map((r) => [r.id, r.ultimoHecho]));
      const filas = t.pendientes.map((r) => {
        const { ultimoHecho: _u, ...resto } = r;
        const u = resto.id ? delSitio.get(resto.id) : undefined;
        return u ? { ...resto, ultimoHecho: u } : resto;
      });
      const { base: _b, pedidos: _p, ...otros } = meta;
      const limpio = { ...t, pendientes: filas, meta: { ...otros, pedidos: (B.metaOf(todo.raw) || {}).pedidos } };
      const antes = todo.raw.pendientes;
      return aplicar(todo, cuerpo, quien, {
        cambio: () => ({ raw: limpio }),
        tope: true,
        allowShrink: cuerpo.allowShrink === true,
        copia: true,
        luego: (prep) => ({ respuesta: ok({ filas: prep.rows.length }), historia: { fila: null, filas: diferenciasDeFilas(antes, prep.rows) } }),
      });
    },
    async restore(todo, cuerpo, quien) {
      const nombre = typeof cuerpo.copia === 'string' ? cuerpo.copia : '';
      if (!B.BACKUP_NAME.test(nombre) || path.basename(nombre) !== nombre) return regla([`«${nombre.slice(0, 80)}» no es el nombre de una copia`]);
      let raw;
      try { raw = JSON.parse(await fsp.readFile(path.join(f.copias, nombre), 'utf8')); } catch (e) { return regla([`la copia ${nombre} no se pudo leer (${e.code || e.message})`]); }
      if (!esObjeto(raw) || !Array.isArray(raw.pendientes)) return regla([`la copia ${nombre} no es un tablero`]);
      const forma = formaDe(raw.pendientes);
      if (forma.length) return regla(forma);
      const restaurado = { ...raw, meta: { ...(B.metaOf(sinPedidos(raw)) || {}), pedidos: (B.metaOf(todo.raw) || {}).pedidos } };
      const antes = todo.raw.pendientes;
      return aplicar(todo, cuerpo, quien, {
        cambio: () => ({ raw: restaurado, keepDates: true }),
        copia: true,
        luego: (prep) => ({ respuesta: ok({ filas: prep.rows.length }), historia: { fila: null, copia: nombre, filas: diferenciasDeFilas(antes, prep.rows) } }),
      });
    },
    async sync(todo, cuerpo, quien) {
      if (!Array.isArray(cuerpo.facts)) return regla(['sync va con facts, una lista']);
      if (cuerpo.facts.length > HECHOS_MAX) return regla([`sync va con hasta ${HECHOS_MAX} hechos`]);
      const { usables, descartados } = hechosDe(cuerpo.facts);
      const antes = todo.raw.pendientes.map((r) => (esObjeto(r) ? { ...r, ...(esObjeto(r.ultimoHecho) ? { ultimoHecho: { ...r.ultimoHecho } } : {}) } : r));
      let movidas = 0;
      let aplicados = [];
      const nada = () => soloPedido(todo, ok(conDescartados({ codigo: 'sin_hechos_nuevos', movidas: 0 }, descartados)), `${quien.huella}:${cuerpo.pedido}`, cuerpo.zona);
      if (!usables.length) return nada();
      const r = await aplicar(todo, cuerpo, quien, {
        cambio: (raw, numbers) => {
          // `complete` del cuerpo no se usa: con la máquina, la ausencia mueve sólo las filas de la que manda
          const out = B.factsChange(raw, usables, { maquina: quien.maquina, now: ahora(), tz: cuerpo.zona });
          if (out.code != null) return { code: 1, nada: true };
          // una fila nueva que arma un hecho pasa por las reglas antes de escribirse; si no pasa, sale ese hecho
          for (const { r, f: hecho } of out.applied) {
            if (r.id) continue;
            const ps = [...B.rowShape(r), ...B.rowProblems([r], numbers)];
            if (!ps.length) continue;
            out.raw.pendientes = out.raw.pendientes.filter((x) => x !== r);
            descartados.push({ hecho: hecho.clave.slice(0, 80), motivo: ps.map((p) => p.regla).join('; ') });
          }
          aplicados = out.applied.filter(({ r }) => out.raw.pendientes.includes(r));
          movidas = aplicados.length;
          if (!movidas) return { code: 1, nada: true };
          return { raw: out.raw };
        },
        alNada: nada,
        luego: (prep) => ({ respuesta: ok(conDescartados({ movidas }, descartados)), historia: { fila: null, filas: diferenciasDeFilas(antes, prep.rows) } }),
      });
      // el registro de hechos del sitio (historia 8.341): lo aplicado, con la forma del de la máquina y quién lo mandó
      if (r.status === 200 && movidas > 0) await anotarHechos(aplicados.map(({ r: fila, f: hecho }) => ({ id: fila.id || null, tipo: hecho.tipo, clave: hecho.clave, hora: B.localIso(hecho.at, cuerpo.zona) })), quien);
      return r;
    },
  };

  /** La lectura: las filas, «Te toca», la base, el próximo número y la hora del último cambio; anota la foto del día. */
  async function leer(todo, tz, quien = null) {
    const raw = sinPedidos(todo.raw);
    await anotarFoto(todo.raw.pendientes, tz);
    const meta = B.metaOf(raw) || {};
    const hora = Number.isFinite(todo.info.hora) ? todo.info.hora : todo.writtenAt;
    // las fechas de «Te toca» y el inicio del pronóstico viajan con la lectura: sin ellas la copia no vence las líneas
    const extra = {
      ...(meta.teTocaDesde && typeof meta.teTocaDesde === 'object' && !Array.isArray(meta.teTocaDesde) ? { teTocaDesde: meta.teTocaDesde } : {}),
      ...(typeof meta.pronosticoDesde === 'string' ? { pronosticoDesde: meta.pronosticoDesde } : {}),
    };
    return ok({ filas: raw.pendientes, teToca: Array.isArray(meta.teToca) ? meta.teToca : [], ...extra, base: baseDe(todo.raw), proximo: `T-${todo.numbers.ultimo + 1}`, dados: todo.numbers.dados, ultimoCambio: Number.isFinite(hora) ? new Date(hora).toISOString() : null, campos: B.FIELDS, ...arnesesParaLeer(quien) });
  }

  // la versión del arnés de cada oficina que ve la persona de la clave, de quien las tiene (el centro de las oficinas:
  // live-hub.js): `board.js check` nombra con ella las máquinas atrasadas (T-718). Sin centro, la lectura sale sin ella
  // (como la de un sitio de antes); si el centro falla, lo dice `arnesesNoSe`, para que check no lo tome por un sitio viejo
  let arneses = null;
  const ARNESES_NO_SE = 'el sitio no pudo leer las oficinas';
  function arnesesParaLeer(quien) {
    if (!arneses) return {};
    try {
      const l = arneses(quien);
      if (Array.isArray(l)) return { arneses: l };
      log('tablero: las versiones de las oficinas no vinieron como una lista');
    } catch (e) { log(`tablero: no pude leer las versiones de las oficinas (${e.message})`); }
    return { arnesesNoSe: ARNESES_NO_SE };
  }

  /**
   * La presencia de la persona de la clave: guarda `cuerpo.at` (ms) como la hora de la máquina de la clave, si es
   * más nueva que la guardada, y devuelve las horas de las máquinas de esa misma persona, nunca las de otra. La persona y
   * la máquina son las de la clave, nunca las del cuerpo. Sin `at`, sólo lee; con `ausente: true`, borra la de esa máquina.
   */
  async function presencia(cuerpo, quien) {
    const persona = String(quien.persona || '');
    const maquina = String(quien.maquina || '');
    if (!persona || !maquina) return falla(403, 'sin_persona', 'la clave no tiene persona ni máquina confirmadas');
    if (cuerpo.at != null && !Number.isFinite(cuerpo.at)) return regla(['la presencia va con `at`, la hora en milisegundos']);
    let todas;
    try { todas = (await leerJson(f.presencias)).valor; } catch (e) { log(`tablero: el registro de presencias estaba roto, empiezo otro (${e.message})`); todas = null; }
    if (!esObjeto(todas)) todas = {};
    const t = ahora();
    const previas = esObjeto(todas[persona]) && Object.hasOwn(todas, persona) ? todas[persona] : {};
    const mias = Object.fromEntries(Object.entries(previas).filter(([, at]) => Number.isFinite(at) && t - at < DIA_MS));
    let cambio = Object.keys(mias).length !== Object.keys(previas).length;
    // «me fui»: la máquina puso la marca de ausente y su hora deja de contar
    if (cuerpo.ausente === true) { if (Object.hasOwn(mias, maquina)) { delete mias[maquina]; cambio = true; } } else if (Number.isFinite(cuerpo.at) && cuerpo.at <= t + PRESENCIA_ADELANTO_MS && t - cuerpo.at < DIA_MS) {
      const at = Math.min(cuerpo.at, t);
      if (!(Object.hasOwn(mias, maquina) && mias[maquina] >= at)) { mias[maquina] = at; cambio = true; }
    }
    const lista = Object.entries(mias).sort((a, b) => b[1] - a[1]).slice(0, PRESENCIA_MAQUINAS_MAX);
    if (cambio) {
      try { await escribirAparte(f.presencias, `${JSON.stringify({ ...todas, [persona]: Object.fromEntries(lista) }, null, 2)}\n`); } catch (e) {
        log(`tablero: no anoté la presencia (${e.code || e.message})`);
        return falla(500, 'disco', `no pude anotar la presencia (${e.code || e.message})`);
      }
    }
    return ok({ yo: maquina, presencias: lista.map(([m, at]) => ({ maquina: m, at })) });
  }

  /**
   * Atiende un pedido ya firmado. `quien`: `{ persona, maquina, huella }` de la clave que firmó (nunca del cuerpo).
   * Devuelve `{ status, cuerpo }`.
   */
  function atender(cuerpo, quien) {
    if (!esObjeto(cuerpo)) return Promise.resolve(regla(['el pedido va como un objeto']));
    const comando = cuerpo.comando;
    if (!CAMBIOS.includes(comando) && !LECTURAS.includes(comando) && !MIGRAR.includes(comando) && comando !== PRESENCIA) return Promise.resolve(regla([`no conozco el comando «${String(comando).slice(0, 40)}»: van ${[...LECTURAS, ...CAMBIOS, ...MIGRAR, PRESENCIA].join(', ')}`]));
    if (!B.validZone(cuerpo.zona)) return Promise.resolve(regla([`la zona «${String(cuerpo.zona == null ? '' : cuerpo.zona).slice(0, 64)}» no existe: va el nombre de la zona de la máquina, como America/Argentina/Buenos_Aires`]));
    if (!dir) return Promise.resolve(ESTADOS.sin_disco());
    const esCambio = CAMBIOS.includes(comando) || MIGRAR.includes(comando);
    if (esCambio && (typeof cuerpo.pedido !== 'string' || !cuerpo.pedido || cuerpo.pedido.length > PEDIDO_MAX)) return Promise.resolve(falla(400, 'pedido_sin_id', 'un cambio lleva su id (pedido), para no aplicarlo dos veces'));
    // un cambio de más de 24 h: el sitio ya no recuerda si lo aplicó, así que no lo aplica (historia 8.341)
    if (CAMBIOS.includes(comando) && Number.isFinite(cuerpo.at) && ahora() - cuerpo.at > DIA_MS) return Promise.resolve(falla(409, 'viejo', 'el cambio tiene más de 24 h: el sitio ya no puede saber si lo aplicó, así que no lo aplicó'));
    // la presencia no necesita tablero: va antes del corte por estado
    if (comando === PRESENCIA) {
      return enFila(async () => {
        try { return await presencia(cuerpo, quien); } catch (e) {
          log(`tablero: la presencia falló (${e.code || e.message})`);
          return falla(500, 'disco', `no pude atender la presencia (${e.code || e.message})`);
        }
      });
    }
    // la migración va antes del corte por estado: sólo tiene sentido sin tablero
    if (MIGRAR.includes(comando)) {
      return enFila(async () => {
        try {
          await fsp.mkdir(dir, { recursive: true });
          return await migraciones[comando](cuerpo, quien);
        } catch (e) {
          log(`tablero: la migración falló (${e.code || e.message})`);
          return falla(500, 'disco', `la migración no pudo escribir (${e.code || e.message}): se repite desde el principio`);
        }
      });
    }
    return enFila(async () => {
      let todo;
      try { todo = await leerTodo(); } catch (e) {
        log(`tablero: no pude leer el tablero (${e.code || e.message})`);
        return falla(500, 'disco', `no pude leer el tablero (${e.code || e.message})`);
      }
      if (todo.estado !== 'cargado') return ESTADOS[todo.estado](todo);
      if (comando === 'read') return leer(todo, cuerpo.zona, quien);
      if (comando === 'photos') {
        await anotarFoto(todo.raw.pendientes, cuerpo.zona);
        try { return ok({ fotos: (await leerJson(f.fotos)).valor || {} }); } catch (e) { return falla(500, 'disco', `no pude leer las fotos (${e.code || e.message})`); }
      }
      if (comando === 'hechos') return leerHechos();
      if (comando === 'copias') return leerCopias(cuerpo.zona);
      const guardado = (B.metaOf(todo.raw) || {}).pedidos;
      const previo = esObjeto(guardado) ? guardado[`${quien.huella}:${cuerpo.pedido}`] : null;
      if (esObjeto(previo) && Number.isFinite(previo.at) && ahora() - previo.at < DIA_MS && esObjeto(previo.respuesta)) return previo.respuesta;
      return comandos[comando](todo, cuerpo, quien);
    });
  }

  // ── Las firmas vistas: una firma vale una vez en 10 minutos, también tras un reinicio ──
  // Sin poder leer o anotar una firma, el sitio no atiende (`codigo: 'firmas'`, 503): sin esa constancia, una firma
  // capturada se podría repetir. El archivo se rehace sin las vencidas al cargarlo y cuando sus renglones pasan del doble
  // de las vigentes más un margen, sin esperar un reinicio.
  let vistas = null;
  let renglones = 0;
  let colaFirmas = Promise.resolve();
  const sinAnotar = (motivo) => Object.assign(new Error(motivo), { codigo: 'firmas' });
  async function rehacerVistas() {
    try {
      await escribirAparte(f.firmas, [...vistas].map(([x, at]) => `${JSON.stringify({ f: x, at })}\n`).join(''));
      renglones = vistas.size;
    } catch (e) { log(`tablero: no pude limpiar las firmas vistas (${e.code || e.message})`); }
  }
  async function cargarVistas() {
    const m = new Map();
    if (!f) { vistas = m; return; }
    const t = ahora();
    let texto = null;
    try { texto = await fsp.readFile(f.firmas, 'utf8'); } catch (e) {
      if (e.code !== 'ENOENT') {
        log(`tablero: no pude leer las firmas vistas (${e.code || e.message})`);
        throw sinAnotar(`no pude leer las firmas vistas (${e.code || e.message})`);
      }
    }
    let total = 0;
    for (const l of String(texto || '').split('\n')) {
      if (!l) continue;
      total += 1;
      try { const x = JSON.parse(l); if (typeof x.f === 'string' && Number.isFinite(x.at) && t - x.at < FIRMA_VIGENTE_MS) m.set(x.f, x.at); } catch { /* renglón roto */ }
    }
    vistas = m;
    renglones = total;
    if (total > m.size) await rehacerVistas();
  }
  /** Si la firma ya se vio en los últimos 10 minutos; si no, la anota. Rechaza con `codigo: 'firmas'` si no puede. */
  function yaVista(firma) {
    const p = colaFirmas.then(async () => {
      if (!vistas) await cargarVistas();
      const t = ahora();
      for (const [x, at] of vistas) if (t - at >= FIRMA_VIGENTE_MS) vistas.delete(x);
      const h = sha(String(firma));
      if (vistas.has(h)) return true;
      if (f) {
        try { await fsp.mkdir(dir, { recursive: true }); await fsp.appendFile(f.firmas, `${JSON.stringify({ f: h, at: t })}\n`); } catch (e) {
          log(`tablero: no anoté la firma vista (${e.code || e.message})`);
          throw sinAnotar(`no pude anotar la firma (${e.code || e.message})`);
        }
        renglones += 1;
      }
      vistas.set(h, t);
      if (f && renglones > 2 * vistas.size + FIRMAS_MARGEN) await rehacerVistas();
      return false;
    });
    colaFirmas = p.catch(() => {});
    return p;
  }

  return { atender, yaVista, vista, alCambiar: (fn) => { alCambiarFns.add(fn); }, conArneses: (fn) => { arneses = typeof fn === 'function' ? fn : null; }, conDisco: Boolean(dir) };
}

module.exports = { crearTableroCompartido, sinPedidos, baseDe, hechosDe };
