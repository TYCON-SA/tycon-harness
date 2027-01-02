'use strict';
/*
 * board-remote.js — board.js contra el tablero del sitio (historia 8.341). Con `site.url`, la clave de la máquina aprobada y
 * un sitio que contesta /live/board con tablero, el tablero vive en el sitio: cada comando va firmado (site-link.js), lo
 * último leído queda en una copia, y sin red los cambios esperan en una cola que sale sola.
 *
 * Archivos, todos en `<estado>/coordination/`, con escritura aparte y renombre:
 *   tablero-sitio.json         la copia: filas, el próximo T-n, «Te toca», los hechos y las fotos del sitio, con la hora
 *   tablero-cola.jsonl         la cola: un encabezado `{ encabezado, siguiente }` (el próximo pendiente-n, que nunca baja)
 *                              y un renglón por cambio `{ id, at, comando, campos, antes, fila, pendiente?, estado, respuesta }`
 *   tablero-cola.lock          el candado de la cola, creado en exclusiva; uno de más de 2 minutos se da por abandonado
 *   tablero-cola-nombres.json  qué T-n recibió cada pendiente-n, 7 días: quien guardó el nombre viejo lo sigue usando
 *   tablero-migrado.json       la marca de la migración, en la máquina que migró
 * El tablero local (`tablero.json` y su huella) no se escribe en modo compartido: queda como estaba.
 *
 * Una respuesta es del tablero sólo si trae el encabezado del sitio. Sin él, un 200 o una redirección de una máquina que
 * nunca trabajó en compartido es un sitio viejo (el local); cualquier otra cosa es «sin red» y va a la cola.
 *
 * Casos: scripts/tests/office-board-remote.test.js, scripts/tests/office-board-migrate.test.js
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const core = require('./board-core.js');
const F = require('./fields.js');
const SL = require('./site-link.js');
const { stateDir } = require(path.join(__dirname, '..', '..', 'setup', 'harness', 'tycon-home.js'));
const { isHeld, whileHeld } = require(path.join(__dirname, '..', '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'held-file.js'));

const DIA_MS = 24 * 3600 * 1000;
// la máquina no manda un renglón de más de 23 h: el sitio recuerda los ids 24 h y en el borde ya no sabría si lo aplicó
const VIEJO_MS = 23 * 3600 * 1000;
// cada cuánto la puerta de los pendientes vuelve a preguntarle al sitio por una copia que dice «local»: si la organización
// migró el tablero al sitio, la máquina se entera antes de anotar en su tablero local
const LOCAL_REVISAR_MS = 10 * 60 * 1000;
const CANDADO_VIEJO_MS = 2 * 60 * 1000;
const CANDADO_ESPERA_MS = 10 * 1000;
const NOMBRES_MS = 7 * DIA_MS;
const PEDIDO_MS = 5000;
// a lo sumo 5 pedidos por segundo: el sitio frena a 10 por clave
const RITMO_MS = 200;
// cada parte de la migración, medida sobre el cuerpo entero ya serializado: el tope del sitio menos 4 KB de margen
const PARTE_TOPE = F.MAX_MESSAGE_BYTES - 4 * 1024;
const REINTENTOS = 5;
const ARCHIVOS = ['tablero', 'numeros', 'fotos', 'hechos'];
const COMANDOS = new Set(['add', 'set', 'close', 'drop', 'due', 'save', 'restore', 'export', 'check', 'table', 'photo', 'backups', 'queue', 'migrate-to-site', 'sync']);
const SIN_RED = 'sin conexión con el sitio: el cambio quedó en la cola y sale cuando vuelva';

const esObjeto = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const texto = (v) => `${JSON.stringify(v, null, 2)}\n`;
const numDe = (id) => { const m = /^T-(\d+)$/.exec(String(id || '')); return m ? Number(m[1]) : null; };
const zonaLocal = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };

function files(sdir) {
  const dir = path.join(sdir, 'coordination');
  return {
    dir,
    copia: path.join(dir, 'tablero-sitio.json'),
    cola: path.join(dir, 'tablero-cola.jsonl'),
    candado: path.join(dir, 'tablero-cola.lock'),
    nombres: path.join(dir, 'tablero-cola-nombres.json'),
    migrado: path.join(dir, 'tablero-migrado.json'),
    copias: path.join(dir, 'board-backups'),
  };
}
/** Un JSON de la máquina: null si no existe; si no se puede leer o está roto, tira (no es lo mismo que «no hay»). */
function leerJson(f) {
  let t;
  try { t = fs.readFileSync(f, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Error(`${path.basename(f)} no se pudo leer (${e.code || e.message})`);
  }
  try { return JSON.parse(t); } catch (e) { throw new Error(`${path.basename(f)} está roto (${e.message})`); }
}

// ── La copia ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** La copia del tablero del sitio: lo último que se leyó, o null. */
function leerCopia(sdir) {
  const v = leerJson(files(sdir).copia);
  return esObjeto(v) ? v : null;
}
function escribirCopia(sdir, v) { core.writeAtomic(files(sdir).copia, texto({ ...v, writtenAt: Date.now() })); }
function mezclarCopia(sdir, patch) { escribirCopia(sdir, { ...(leerCopia(sdir) || {}), ...patch }); }

/** Sin red y sin esperar: el tablero vive en el sitio si la última lectura lo dijo. */
function sharedMode(sdir) {
  const c = leerCopia(sdir);
  return Boolean(c && c.compartido === true);
}

// ── La cola ─────────────────────────────────────────────────────────────────────────────────────────────────────────

function leerCola(sdir) {
  let t;
  try { t = fs.readFileSync(files(sdir).cola, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { siguiente: 1, renglones: [] };
    // una cola que no se puede leer no es una cola vacía: escribir sobre ella perdería los cambios que espera
    throw new Error(`la cola del tablero no se pudo leer (${e.code || e.message}): no la toqué`);
  }
  let siguiente = 1;
  const renglones = [];
  for (const l of t.split('\n')) {
    if (!l.trim()) continue;
    let x;
    try { x = JSON.parse(l); } catch { x = null; }
    if (esObjeto(x) && x.encabezado === true) { if (Number.isInteger(x.siguiente) && x.siguiente > 0) siguiente = x.siguiente; continue; }
    // un renglón roto no se tira: queda como está, a la vista en `queue` y en `check`, hasta que alguien lo saque
    renglones.push(esObjeto(x) ? x : { estado: 'roto', texto: l });
  }
  return { siguiente, renglones };
}
const renglonDeCola = (r) => (r.estado === 'roto' && typeof r.texto === 'string' ? r.texto : JSON.stringify(r));
const textoDeCola = (c) => `${[JSON.stringify({ encabezado: true, siguiente: c.siguiente }), ...c.renglones.map(renglonDeCola)].join('\n')}\n`;
function escribirCola(sdir, c) {
  const nuevo = textoDeCola(c);
  let viejo = null;
  try { viejo = fs.readFileSync(files(sdir).cola, 'utf8'); } catch { /* no había */ }
  if (viejo !== nuevo) core.writeAtomic(files(sdir).cola, nuevo);
}

/** Los `add` de la cola como los dibuja la vista de Oficinas: `[{ pendiente, fila, estado }]`. */
function pendientesDeCola(sdir) {
  return leerCola(sdir).renglones.filter((r) => r.comando === 'add' && r.pendiente && esObjeto(r.campos) && esObjeto(r.campos.campos))
    .map((r) => ({ pendiente: r.pendiente, fila: { ...r.campos.campos }, estado: r.estado }));
}

function leerNombres(sdir, now = Date.now()) {
  const v = leerJson(files(sdir).nombres);
  const out = {};
  if (esObjeto(v)) for (const [k, x] of Object.entries(v)) if (esObjeto(x) && typeof x.id === 'string' && Number.isFinite(x.at) && now - x.at < NOMBRES_MS) out[k] = x;
  return out;
}
const escribirNombres = (sdir, n) => core.writeAtomic(files(sdir).nombres, texto(n));

/** Corre `fn` con el candado de la cola. Uno de más de 2 minutos se da por abandonado; si no se libera, `{ ocupado }`. */
async function conCandado(sdir, fn) {
  const f = files(sdir).candado;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const hasta = Date.now() + CANDADO_ESPERA_MS;
  for (;;) {
    try { fs.closeSync(fs.openSync(f, 'wx')); break; } catch (e) {
      const tomado = isHeld(e);
      if (!tomado && e.code !== 'EEXIST') throw e;
      let viejo = false;
      // el que Windows está soltando tampoco se deja mirar: ése espera, no se reintenta en el acto
      try { viejo = Date.now() - fs.statSync(f).mtimeMs > CANDADO_VIEJO_MS; } catch (s) { if (!tomado && s.code === 'ENOENT') continue; }
      if (viejo) { try { fs.unlinkSync(f); continue; } catch { /* lo sacó otro, o no se deja sacar: espera */ } }
      if (Date.now() > hasta) { if (tomado) throw e; return { ocupado: true }; }
      await esperar(50);
    }
  }
  try { return await fn(); } finally { try { whileHeld(() => fs.unlinkSync(f)); } catch { /* ya no estaba */ } }
}

// ── El pedido ───────────────────────────────────────────────────────────────────────────────────────────────────────

function motivoDe(c) {
  const reglas = Array.isArray(c && c.reglas) ? c.reglas.map((r) => (esObjeto(r) ? `${r.fila}: ${r.regla}` : String(r))) : [];
  return [c && c.motivo ? String(c.motivo) : 'el sitio no lo dejó', ...reglas.map((r) => `   · ${r}`)].join('\n');
}

/** Qué fue la respuesta del sitio, en una clase que la máquina sabe tratar. */
function clasificar(r, { hayCopia }) {
  if (r.error) return { clase: 'sin-red', motivo: `sin conexión con el sitio (${r.error.code || r.error.message})` };
  if (!r.delTablero) {
    // la redirección del candado de la plataforma no es un sitio viejo: el sitio está, y el candado no deja pasar el tablero
    if (r.alCandado) return { clase: 'sin-red', motivo: `el sitio no contestó como tablero (${r.status} al inicio de sesión de la plataforma, sin el encabezado ${F.SITE_HEADER})` };
    // a otro dominio no se sabe: un sitio viejo que pide iniciar sesión, o un candado de otro delante (un túnel)
    if (!hayCopia && r.otroOrigen) return { clase: 'viejo', candadoPosible: true, motivo: `el sitio no contestó como tablero: redirige a otro dominio (${r.status}; un sitio viejo, o un candado delante, como el de un túnel)` };
    if (!hayCopia && (r.status === 200 || (r.status >= 300 && r.status < 400))) return { clase: 'viejo', motivo: 'el sitio no tiene tablero (es una versión vieja)' };
    return { clase: 'sin-red', motivo: `el sitio no contestó como tablero (${r.status}, sin el encabezado ${F.SITE_HEADER})` };
  }
  const c = esObjeto(r.cuerpo) ? r.cuerpo : {};
  if (r.status === 404) return { clase: 'sin-centro', motivo: 'el sitio no tiene tablero (no tiene centro de máquinas)' };
  if (r.status === 200 && c.ok === true) return { clase: 'ok', cuerpo: c };
  if (c.codigo === 'sin_tablero') return { clase: 'sin-tablero', motivo: 'el sitio no tiene tablero todavía: se migra con board.js migrate-to-site' };
  if (c.codigo === 'sin_disco') return { clase: 'sin-disco', motivo: 'el sitio no tiene disco' };
  if (c.codigo === 'tablero_perdido') return { clase: 'lost', motivo: 'el sitio perdió el tablero: corré `board.js migrate-to-site --from-copy`' };
  if (r.status === 429) return { clase: 'demasiados', retryAfter: r.retryAfter, motivo: 'el sitio pidió esperar (429)' };
  if (r.status === 401 && c.codigo === 'firma_repetida') return { clase: 'repetir', motivo: 'el sitio ya vio esa firma' };
  if (r.status === 401 || r.status === 403 || r.status === 405) {
    const armado = c.codigo === 'sin_firma' || r.status === 405 ? ' (el pedido salió mal armado desde esta máquina)' : '';
    return { clase: 'no-puede', codigo: c.codigo || null, motivo: `la máquina no puede escribir en el sitio: ${c.motivo || r.status}${armado}` };
  }
  if (r.status >= 500) return { clase: 'sin-red', retryAfter: r.retryAfter, motivo: `el sitio no pudo atender (${r.status}${c.codigo ? ` ${c.codigo}` : ''}): ${c.motivo || 'sin motivo'}` };
  return { clase: 'rechazo', codigo: c.codigo || null, cuerpo: c, motivo: motivoDe(c) };
}

/** Manda un pedido firmado; repite una vez si el sitio ya había visto la firma. */
async function pedir(sdir, site, cuerpo, { zona } = {}) {
  const full = { zona: zona || zonaLocal(), ...cuerpo };
  for (let i = 0; i < 2; i += 1) {
    let firmado;
    try { firmado = SL.signBoardRequest(sdir, site, full, Date.now()); } catch (e) { return { clase: 'no-puede', motivo: `la máquina no puede escribir en el sitio: ${e.message}` }; }
    const r = await SL.boardRequest(site, firmado.body, firmado.headers, PEDIDO_MS);
    const c = clasificar(r, { hayCopia: sharedMode(sdir) });
    if (c.clase !== 'repetir') return c;
  }
  return { clase: 'sin-red', motivo: 'el sitio rechazó la firma dos veces seguidas' };
}

/** Lo que contestó una lectura, validado (AC 4): filas con `rowShape` y `rowProblems`; null si sirve. */
function problemasDeLectura(c) {
  if (!Array.isArray(c.filas)) return ['la lectura no trae filas'];
  const prox = numDe(c.proximo);
  if (prox == null) return [`el próximo número «${String(c.proximo).slice(0, 20)}» no es un T-n`];
  const ps = [...c.filas.flatMap((r) => core.rowShape(r)), ...core.rowProblems(c.filas, { ultimo: prox - 1 })];
  if (c.teToca != null && !(Array.isArray(c.teToca) && c.teToca.every((x) => typeof x === 'string' && x.length <= core.TEXT_MAX))) ps.push({ fila: 'Te toca', regla: 'van textos' });
  return ps.length ? ps.map((p) => (esObjeto(p) ? `${p.fila}: ${p.regla}` : String(p))) : null;
}

/** Lee el tablero del sitio y, si la respuesta sirve, guarda la copia. Devuelve la clase de la lectura. */
async function leerDelSitio(sdir, site, { zona, fotos = false } = {}) {
  const r = await pedir(sdir, site, { comando: 'read' }, { zona });
  if (r.clase !== 'ok') return r;
  const c = r.cuerpo;
  const ps = problemasDeLectura(c);
  if (ps) {
    SL.appendLog(sdir, `tablero: la lectura del sitio no se guardó, no cumple las reglas: ${ps.slice(0, 5).join('; ').slice(0, 600)}`);
    return { clase: 'invalida', motivo: `la respuesta del sitio no cumple las reglas del tablero: no la guardé (${ps[0]})` };
  }
  const previa = leerCopia(sdir) || {};
  let hechos = Array.isArray(previa.hechos) ? previa.hechos : [];
  const h = await pedir(sdir, site, { comando: 'hechos' }, { zona });
  if (h.clase === 'ok' && Array.isArray(h.cuerpo.hechos)) hechos = h.cuerpo.hechos.filter(esObjeto);
  let fotosDelSitio = previa.fotos;
  if (fotos) {
    const p = await pedir(sdir, site, { comando: 'photos' }, { zona });
    if (p.clase === 'ok' && esObjeto(p.cuerpo.fotos)) fotosDelSitio = p.cuerpo.fotos;
  }
  escribirCopia(sdir, {
    compartido: true, site, hora: Date.now(), filas: c.filas, teToca: Array.isArray(c.teToca) ? c.teToca : [], base: typeof c.base === 'string' ? c.base : null,
    ...(esObjeto(c.teTocaDesde) ? { teTocaDesde: c.teTocaDesde } : {}), ...(typeof c.pronosticoDesde === 'string' ? { pronosticoDesde: c.pronosticoDesde } : {}),
    proximo: c.proximo, dados: esObjeto(c.dados) ? c.dados : {}, ultimoCambio: typeof c.ultimoCambio === 'string' ? c.ultimoCambio : null, hechos,
    ...(fotosDelSitio !== undefined ? { fotos: fotosDelSitio } : {}),
    ...(Array.isArray(c.campos) ? { campos: c.campos.filter((x) => typeof x === 'string').slice(0, 64) } : {}),
    // las que no entran se cuentan entre las que tienen la forma esperada: una entrada rota no es una oficina de más
    ...(Array.isArray(c.arneses) ? (() => { const v = arnesesValidas(c.arneses); return { arneses: v.slice(0, ARNESES_MAX), arnesesFuera: Math.max(0, v.length - ARNESES_MAX) }; })() : {}),
    ...(!Array.isArray(c.arneses) && typeof c.arnesesNoSe === 'string' ? { arnesesNoSe: true } : {}),
  });
  return r;
}

// las oficinas que se guardan de una lectura: tantas como el tope de máquinas del sitio
const ARNESES_MAX = 200;
const VERSION = /^(\d{4})\.(\d{2})\.(\d{2})\.(\d{1,4})$/;
/** La versión del arnés de cada oficina que dijo el sitio, sólo con la forma esperada: `[{ maquina, version, conectada }]`. */
const arnesesDe = (lista) => arnesesValidas(lista).slice(0, ARNESES_MAX);
function arnesesValidas(lista) {
  return lista.filter((x) => esObjeto(x) && typeof x.maquina === 'string' && x.maquina && x.maquina.length <= core.TEXT_MAX)
    .map((x) => ({ maquina: x.maquina, version: typeof x.version === 'string' && VERSION.test(x.version) ? x.version : null, conectada: x.conectada === true }));
}

/**
 * Los campos nuevos de una fila (`corto`, `falta`: T-731) que el sitio todavía no acepta: un sitio de antes rechaza la fila
 * entera con un campo que no conoce. El sitio dice cuáles acepta en cada lectura (`campos`); sin eso, ninguno nuevo.
 */
function nuevosQueNoAcepta(sdir) {
  const c = leerCopia(sdir) || {};
  const acepta = Array.isArray(c.campos) ? c.campos : [];
  return core.NEW_FIELDS.filter((k) => !acepta.includes(k));
}

/** Los campos sin los nuevos que el sitio no acepta: `{ campos, sacados }`. */
function sinLoQueNoAcepta(sdir, campos) {
  const fuera = nuevosQueNoAcepta(sdir);
  const sacados = fuera.filter((k) => Object.prototype.hasOwnProperty.call(campos, k));
  if (!sacados.length) return { campos, sacados };
  const out = { ...campos };
  for (const k of sacados) delete out[k];
  return { campos: out, sacados };
}
const avisoSacados = (sacados) => `ℹ️ el sitio todavía no acepta ${sacados.map((k) => `«${k}»`).join(' ni ')}: no lo mandé. Va cuando el sitio se actualice`;

// ── El vaciado de la cola ───────────────────────────────────────────────────────────────────────────────────────────

/**
 * Manda la cola en orden, con el candado tomado. Un renglón sale sólo con la confirmación del sitio; uno en choque o
 * rechazado arrastra a los de detrás de su misma fila. Devuelve `{ lines, corte }`: lo que imprimir y por qué se cortó.
 */
async function drain(sdir, site, { zona, now = Date.now(), pausa = esperar } = {}) {
  const estado = SL.readLinkState(sdir);
  if (estado !== 'aprobada') return { lines: [], corte: `la máquina no puede escribir en el sitio: su clave está ${estado || 'sin estado'}` };
  const r = await conCandado(sdir, async () => {
    const cola = leerCola(sdir);
    const nombres = leerNombres(sdir, now);
    const lines = [];
    const frenadas = new Map();
    const quedan = [];
    let corte = null;
    let nombresNuevos = false;
    for (const x of cola.renglones) {
      if (corte) { quedan.push(x); continue; }
      const fila = x.fila || null;
      const real = fila && nombres[fila] ? nombres[fila].id : fila;
      if (x.estado !== 'pendiente') {
        if (fila) frenadas.set(fila, x.estado);
        if (real) frenadas.set(real, x.estado);
        quedan.push(x);
        continue;
      }
      const bloqueo = (fila && frenadas.get(fila)) || (real && frenadas.get(real));
      if (bloqueo) { quedan.push({ ...x, estado: bloqueo, respuesta: { arrastrado: true, motivo: `detrás de un cambio ${bloqueo} de la misma fila` } }); continue; }
      if (now - x.at > VIEJO_MS) {
        quedan.push({ ...x, estado: 'rechazado', respuesta: { codigo: 'viejo', motivo: 'el cambio tiene más de 23 h: el sitio ya no puede saber si lo aplicó' } });
        if (fila) frenadas.set(fila, 'rechazado');
        continue;
      }
      const cuerpo = { comando: x.comando, pedido: x.id, at: x.at, ...(x.campos || {}), ...(x.antes ? { antes: x.antes } : {}) };
      if (typeof cuerpo.id === 'string' && /^pendiente-\d+$/.test(cuerpo.id)) {
        if (!nombres[cuerpo.id]) { quedan.push(x); continue; }
        cuerpo.id = nombres[cuerpo.id].id;
      }
      const res = await pedir(sdir, site, cuerpo, { zona });
      if (res.clase === 'ok') {
        if (x.comando === 'add' && x.pendiente && res.cuerpo.id) {
          nombres[x.pendiente] = { id: res.cuerpo.id, at: now };
          nombresNuevos = true;
          lines.push(`${x.pendiente} → ${res.cuerpo.id}`);
        }
        await pausa(RITMO_MS);
        continue;
      }
      if (res.clase === 'rechazo') {
        const marca = res.codigo === 'choque' ? 'en choque' : 'rechazado';
        quedan.push({ ...x, estado: marca, respuesta: res.cuerpo });
        if (fila) frenadas.set(fila, marca);
        if (real) frenadas.set(real, marca);
        lines.push(`⛔ ${x.comando} ${fila || ''} quedó ${marca} en la cola: ${String(res.motivo).split('\n')[0]}`.replace(/\s+:/, ':'));
        await pausa(RITMO_MS);
        continue;
      }
      // sin red, la clave que no puede, el sitio perdido o el 429: la cola queda como estaba para la próxima vuelta
      corte = res.motivo;
      quedan.push(x);
    }
    escribirCola(sdir, { siguiente: cola.siguiente, renglones: quedan });
    if (nombresNuevos) escribirNombres(sdir, nombres);
    return { lines, corte };
  });
  return r.ocupado ? { lines: [], corte: 'otro proceso está mandando la cola' } : r;
}

/** Suma un renglón a la cola, con el candado. */
async function encolar(sdir, base, { now = Date.now() } = {}) {
  const r = await conCandado(sdir, async () => {
    const cola = leerCola(sdir);
    const renglon = { id: crypto.randomUUID(), at: now, estado: 'pendiente', ...base };
    if (base.comando === 'add') { renglon.pendiente = `pendiente-${cola.siguiente}`; renglon.fila = renglon.pendiente; cola.siguiente += 1; }
    cola.renglones.push(renglon);
    escribirCola(sdir, cola);
    return renglon;
  });
  if (r.ocupado) throw new Error('la cola está tomada por otro proceso');
  return r;
}

/**
 * Lo que hace el reloj de la oficina cada minuto: con el tablero en el sitio y algo pendiente en la cola, lee el sitio,
 * manda la cola y vuelve a leer (lo mismo que hace cada comando antes de lo suyo). Sin nada que mandar, no consulta.
 */
async function vaciarCola(sdir, { zona, pausa } = {}) {
  if (!sharedMode(sdir)) return null;
  if (!leerCola(sdir).renglones.some((r) => r.estado === 'pendiente')) return null;
  const c = leerCopia(sdir) || {};
  if (!c.site) return null;
  return decidir(sdir, c.site, { zona: zona || zonaLocal(), now: Date.now(), pausa: pausa || esperar });
}

// ── Los hechos de la oficina ────────────────────────────────────────────────────────────────────────────────────────

/** Los hechos de las sesiones al sitio, firmados. Sin red no van a la cola: la oficina los vuelve a calcular. */
async function sync(sdir, site, facts, { zona } = {}) {
  if (SL.readLinkState(sdir) !== 'aprobada') return { ok: false, motivo: 'la máquina no puede escribir en el sitio' };
  const r = await pedir(sdir, site, { comando: 'sync', pedido: crypto.randomUUID(), facts: (facts || []).slice(0, 200) }, { zona });
  return r.clase === 'ok' ? { ok: true, movidas: r.cuerpo.movidas || 0 } : { ok: false, motivo: r.motivo };
}

// ── La migración ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Corta un texto en trozos cuyo pedido entero, ya serializado, mide menos que el tope. Nunca parte un par sustituto. */
function cortar(t, cuerpoDe) {
  const out = [];
  let pos = 0;
  const mide = (k) => Buffer.byteLength(JSON.stringify(cuerpoDe(t.slice(pos, pos + k))));
  while (pos < t.length) {
    let lo = 1;
    let hi = t.length - pos;
    if (mide(1) > PARTE_TOPE) throw new Error('el pedido de una parte no entra en el tope del sitio');
    while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (mide(mid) <= PARTE_TOPE) lo = mid; else hi = mid - 1; }
    let k = lo;
    const c = t.charCodeAt(pos + k - 1);
    if (k > 1 && c >= 0xd800 && c <= 0xdbff) k -= 1;
    out.push(t.slice(pos, pos + k));
    pos += k;
  }
  return out.length ? out : [''];
}

function leerTexto(f, defecto) { try { return fs.readFileSync(f, 'utf8'); } catch (e) { if (e.code === 'ENOENT' && defecto !== undefined) return defecto; throw e; } }

/** Lo que sube la migración: los textos de los cuatro archivos, las filas y el contador (`ultimo`, el más alto dado). */
function lotesDeMigracion(sdir, { fromCopy }) {
  if (!fromCopy) {
    const p = core.paths(sdir);
    const tablero = leerTexto(p.board);
    const raw = JSON.parse(tablero);
    if (!esObjeto(raw) || !Array.isArray(raw.pendientes)) throw new Error('el tablero local no tiene la forma de un tablero');
    const numeros = leerTexto(p.numbers, texto({ ultimo: 0, dados: {} }));
    const n = JSON.parse(numeros);
    return { textos: { tablero, numeros, fotos: leerTexto(p.photos, '{}\n'), hechos: leerTexto(p.facts, '[]\n') }, filas: raw.pendientes, ultimo: Number.isInteger(n && n.ultimo) ? n.ultimo : 0 };
  }
  const c = leerCopia(sdir);
  if (!c || !Array.isArray(c.filas)) throw new Error('esta máquina no tiene una copia del tablero del sitio (tablero-sitio.json)');
  const mayor = c.filas.reduce((m, r) => Math.max(m, numDe(r && r.id) || 0), 0);
  const ultimo = Math.max((numDe(c.proximo) || 1) - 1, mayor);
  const meta = metaDeLaCopia(c);
  const tablero = texto({ pendientes: c.filas, ...(meta ? { meta } : {}) });
  return { textos: { tablero, numeros: texto({ ultimo, dados: esObjeto(c.dados) ? c.dados : {} }), fotos: texto(esObjeto(c.fotos) ? c.fotos : {}), hechos: texto(Array.isArray(c.hechos) ? c.hechos : []) }, filas: c.filas, ultimo };
}

/** Manda un pedido de la migración: espera el `Retry-After` de un 429 y repite, hasta 5 veces. */
async function pedirMigracion(sdir, site, cuerpo, { zona, pausa }) {
  let r;
  for (let i = 0; i < REINTENTOS; i += 1) {
    r = await pedir(sdir, site, cuerpo, { zona });
    if (r.clase !== 'demasiados') return r;
    await pausa(Math.max(1, Number(r.retryAfter) || 1) * 1000);
  }
  return r;
}

async function migrar(sdir, site, { fromCopy = false, zona, pausa = esperar, now = Date.now() } = {}) {
  const lines = [];
  if (SL.readLinkState(sdir) !== 'aprobada') return { code: 2, lines: ['⛔ la migración necesita la clave de la máquina aprobada en el sitio'] };
  let lote;
  try { lote = lotesDeMigracion(sdir, { fromCopy }); } catch (e) { return { code: 2, lines: [`⛔ no pude leer lo que hay que subir: ${e.message}`] }; }
  const malas = lote.filas.flatMap((r) => core.rowShape(r));
  const sinNumero = lote.filas.filter((r) => esObjeto(r) && numDe(r.id) == null).map((r) => ({ fila: r.titulo || '(una fila)', regla: 'sin número T-n' }));
  if (malas.length || sinNumero.length) return { code: 2, lines: ['⛔ no mandé nada: estas filas no las acepta el sitio. Arreglalas en el tablero local y volvé a correr la migración', ...core.problemLines([...malas, ...sinNumero])] };
  const id = crypto.randomUUID();
  const z = zona || zonaLocal();
  const indice = Object.fromEntries(ARCHIVOS.map((a) => [a, { sha256: sha(lote.textos[a]), bytes: Buffer.byteLength(lote.textos[a]) }]));
  const trozos = [];
  for (const a of ARCHIVOS) {
    const primero = trozos.length === 0;
    const molde = (trozo) => ({ zona: z, comando: 'migrar-parte', pedido: crypto.randomUUID(), id, n: 99999, total: 99999, archivo: a, trozo, huella: '0'.repeat(64), ...(primero ? { indice } : {}) });
    for (const t of cortar(lote.textos[a], molde)) trozos.push({ archivo: a, trozo: t });
  }
  const total = trozos.length;
  for (const [i, t] of trozos.entries()) {
    const r = await pedirMigracion(sdir, site, { comando: 'migrar-parte', pedido: crypto.randomUUID(), id, n: i + 1, total, archivo: t.archivo, trozo: t.trozo, huella: sha(t.trozo), ...(i === 0 ? { indice } : {}) }, { zona: z, pausa });
    if (r.clase !== 'ok') return { code: 2, lines: [`⛔ la migración se cortó en la parte ${i + 1} de ${total}: ${r.motivo}`, 'El sitio sigue sin tablero: se repite desde el principio con board.js migrate-to-site'] };
    await pausa(RITMO_MS);
  }
  const armado = await pedirMigracion(sdir, site, { comando: 'migrar-armar', pedido: crypto.randomUUID(), id }, { zona: z, pausa });
  if (armado.clase !== 'ok') return { code: 2, lines: [`⛔ el sitio no armó el tablero: ${armado.motivo}`, 'El sitio sigue sin tablero: se repite desde el principio'] };
  // la comparación antes de confirmar: las mismas filas, los mismos T-n y un contador que no baja
  const local = lote.filas.map((r) => `${r.id}|${r.titulo}`);
  const delSitio = (Array.isArray(armado.cuerpo.filas) ? armado.cuerpo.filas : []).map((r) => `${r && r.id}|${r && r.titulo}`);
  const faltan = local.filter((x) => !delSitio.includes(x));
  const sobran = delSitio.filter((x) => !local.includes(x));
  if (faltan.length || sobran.length || local.length !== delSitio.length || !(Number(armado.cuerpo.ultimo) >= lote.ultimo)) {
    return { code: 2, lines: ['⛔ lo que armó el sitio no coincide con lo que mandé: no confirmé y el sitio sigue sin tablero', ...faltan.slice(0, 5).map((x) => `   · falta ${x.split('|')[0]}`), ...sobran.slice(0, 5).map((x) => `   · sobra ${x.split('|')[0]}`), ...(Number(armado.cuerpo.ultimo) >= lote.ultimo ? [] : [`   · el contador del sitio (T-${armado.cuerpo.ultimo}) es menor que el local (T-${lote.ultimo})`])] };
  }
  const conf = await pedirMigracion(sdir, site, { comando: 'migrar-confirmar', pedido: crypto.randomUUID(), id }, { zona: z, pausa });
  if (conf.clase !== 'ok') return { code: 2, lines: [`⛔ el sitio no confirmó la migración: ${conf.motivo}`, 'Si el sitio sigue sin tablero, se repite desde el principio'] };
  if (!fromCopy) {
    // el tablero local queda como estaba, con una copia y la marca
    const nombre = `tablero-${new Date(now).toISOString().replace(/[:.]/g, '-')}-migrado.json`;
    fs.mkdirSync(files(sdir).copias, { recursive: true });
    fs.copyFileSync(core.paths(sdir).board, path.join(files(sdir).copias, nombre));
    lines.push(`guardé una copia del tablero local en board-backups/${nombre}`);
  }
  const persona = String(conf.cuerpo.persona || 'quien migró');
  const maquina = String(conf.cuerpo.maquina || os.hostname());
  const dia = core.localDay(now, z);
  core.writeAtomic(files(sdir).migrado, texto({ marca: `migrado al sitio el ${dia}, por ${persona} desde ${maquina}`, id, site, hora: new Date(now).toISOString(), desdeLaCopia: fromCopy }));
  // la copia la deja el próximo comando: leer ahora anotaría la foto del día en el sitio, sobre las fotos recién subidas.
  // Se borra la que hay: con «local» adentro, la máquina seguiría escribiendo en su tablero local
  try { fs.unlinkSync(files(sdir).copia); } catch { /* no había */ }
  lines.unshift(`✅ el tablero quedó en el sitio: ${lote.filas.length} filas, el próximo es T-${Math.max(lote.ultimo, Number(armado.cuerpo.ultimo) || 0) + 1} (${total} partes)`);
  return { code: 0, lines };
}

// ── Los comandos en modo compartido ─────────────────────────────────────────────────────────────────────────────────

/** `campo=valor` como objeto para el sitio: `pedido=repo#12` va como `{ repo, numero }`, `orden` como número. */
function camposDe(pairs, { nueva = false } = {}) {
  const out = {};
  for (const kv of pairs) {
    const i = kv.indexOf('=');
    const k = i < 0 ? kv : kv.slice(0, i);
    const v = i < 0 ? '' : kv.slice(i + 1);
    if (!core.FIELDS.includes(k)) return { error: `no conozco el campo «${k}»: van ${core.FIELDS.join(', ')}` };
    if (k === 'pedido' && v) {
      const m = /^(.+)#(\d+)$/.exec(v);
      if (!m) return { error: 'el pedido va como repo#número' };
      out.pedido = { repo: m[1].trim(), numero: Number(m[2]) };
    } else if (k === 'orden' && v) {
      if (!Number.isFinite(Number(v))) return { error: 'el orden es un número' };
      out.orden = Number(v);
    } else out[k] = v;
  }
  if (nueva && !(typeof out.titulo === 'string' && out.titulo.trim())) return { error: 'una fila nueva lleva titulo=…' };
  if (nueva) for (const k of Object.keys(out)) if (out[k] === '') delete out[k];
  return { campos: out };
}

/** El id de una fila: un T-n, o un pendiente-n de la cola o de los que ya salieron. */
function resolverId(sdir, id, now) {
  const s = String(id || '').trim();
  // t-4 y 4 valen como T-4, igual que en el tablero local
  const t = core.taskId(s);
  if (t) return { id: t };
  if (!/^pendiente-\d+$/.test(s)) return { error: `«${s.slice(0, 30)}» no es un T-n ni un pendiente-n` };
  if (leerCola(sdir).renglones.some((r) => r.comando === 'add' && r.pendiente === s)) return { pendiente: s };
  const n = leerNombres(sdir, now)[s];
  if (n) return { id: n.id };
  return { error: `${s} no existe: no está en la cola ni entre los que ya salieron` };
}

function filaDeLaCopia(sdir, id) {
  const c = leerCopia(sdir);
  return c && Array.isArray(c.filas) ? c.filas.find((r) => esObjeto(r) && r.id === id) || null : null;
}

/** Un cambio de escritura: al sitio si hay red, a la cola si no. */
async function escribirUno(ctx, base) {
  const { sdir, site, zona, now, decision } = ctx;
  if (decision.puede === false) return { code: 2, lines: [`⛔ ${decision.motivo}`] };
  // `--no-queue`: lo que no se puede escribir ya no se deja para después
  if (base.sinCola && (!decision.enLinea || base.enCola)) return { code: 2, lines: [`⛔ ${decision.motivo || 'sin conexión con el sitio'}: no lo escribí y no quedó en la cola (--no-queue)`] };
  if (!decision.enLinea || base.enCola) {
    const resto = { ...base };
    delete resto.enCola;
    delete resto.sinCola;
    const r = await encolar(sdir, resto, { now });
    return { code: 0, lines: [`${decision.aviso || SIN_RED}${r.pendiente ? ` (${r.pendiente})` : ''}`] };
  }
  const pedido = crypto.randomUUID();
  const res = await pedir(sdir, site, { comando: base.comando, pedido, at: now, ...base.campos, ...(base.antes ? { antes: base.antes } : {}) }, { zona });
  if (res.clase === 'ok') {
    await leerDelSitio(sdir, site, { zona });
    const c = res.cuerpo;
    // el sitio no suma otra ficha de una clave que ya tiene una abierta: devuelve la que está
    const que = base.comando === 'add' && c.codigo === 'ya_estaba' ? `ℹ️ ${c.id}: ya estaba abierta con esa clave, no sumé otra`
      : base.comando === 'add' ? `✅ ${c.id}: ${base.campos.campos.titulo}` : `✅ ${base.comando}${c.id ? ` ${c.id}` : ''}${c.codigo ? ` (${c.codigo})` : ''} en el tablero del sitio`;
    return { code: 0, lines: [que] };
  }
  if ((res.clase === 'sin-red' || res.clase === 'demasiados') && base.sinCola) return { code: 2, lines: [`⛔ ${res.motivo}: no sé si el sitio lo aplicó, y no quedó en la cola (--no-queue)`] };
  if (res.clase === 'sin-red' || res.clase === 'demasiados') {
    // el renglón lleva el mismo id de pedido: si el sitio lo aplicó y sólo se cortó la respuesta, al mandar la cola lo
    // reconoce como repetido y no lo aplica dos veces
    const r = await encolar(sdir, { ...base, id: pedido }, { now });
    return { code: 0, lines: [`${SIN_RED}${r.pendiente ? ` (${r.pendiente})` : ''}`, `   (${res.motivo})`] };
  }
  return { code: 2, lines: [`⛔ ${res.motivo}`] };
}

function lineasDeCola(sdir) {
  const rs = leerCola(sdir).renglones;
  if (!rs.length) return ['la cola está vacía'];
  return rs.map((r, i) => {
    if (r.estado === 'roto') return `${i + 1} · roto · un renglón que no se puede leer: sacalo con board.js queue drop ${i + 1}`;
    const que = r.comando === 'add' ? `add ${r.pendiente} «${(r.campos && r.campos.campos && r.campos.campos.titulo) || ''}»` : r.comando === 'due' ? `due ${r.campos.accion} ${r.campos.linea}` : `${r.comando} ${r.fila}`;
    const motivo = r.respuesta && r.respuesta.motivo ? ` · ${String(r.respuesta.motivo).split('\n')[0]}` : '';
    const hora = Number.isFinite(r.at) ? new Date(r.at).toISOString().slice(0, 16).replace('T', ' ') : 'sin hora';
    return `${i + 1} · ${r.estado} · ${que} · ${hora}${motivo}`;
  });
}

async function quitarDeCola(sdir, n) {
  const r = await conCandado(sdir, async () => {
    const cola = leerCola(sdir);
    const i = Number(n) - 1;
    if (!Number.isInteger(i) || i < 0 || i >= cola.renglones.length) return { code: 2, lines: [`⛔ no hay un renglón ${n} en la cola (board.js queue los lista)`] };
    const x = cola.renglones[i];
    const fila = x.fila || null;
    const sale = new Set([i]);
    if (fila) cola.renglones.forEach((y, j) => { if (j > i && y.fila === fila) sale.add(j); });
    cola.renglones = cola.renglones.filter((_, j) => !sale.has(j));
    escribirCola(sdir, cola);
    return { code: 0, lines: [`saqué ${sale.size} renglón(es) de la cola: ${x.comando} ${fila || ''}`.trim()] };
  });
  return r.ocupado ? { code: 2, lines: ['⛔ la cola está tomada por otro proceso: probá de nuevo'] } : r;
}

// Con el tablero en el sitio, una máquina con el arnés de antes del modo compartido sigue mandando las filas del tablero
// en su foto de la oficina. `check` nombra las atrasadas con la versión que cada foto le dice al sitio (T-718); con un
// sitio que todavía no la devuelve, lo recuerda sin nombres
const ARNES_AL_DIA = 'ℹ️ con el tablero en el sitio, todas las máquinas tienen que tener el arnés al día: una con el arnés viejo sigue mandando las filas del tablero en su foto de la oficina';
// la primera versión con el tablero en el sitio: board.js escribe en él (8.341) y la foto no repite el tablero (8.342)
const VERSION_MINIMA_COMPARTIDO = '2026.12.05.49';
const partesDe = (v) => { const m = VERSION.exec(String(v || '')); return m ? m.slice(1).map(Number) : null; };
/** Si `v` es anterior a `min`; null si alguna no tiene la forma AAAA.MM.DD.N. */
function versionAnterior(v, min) {
  const a = partesDe(v);
  const b = partesDe(min);
  if (!a || !b) return null;
  for (let i = 0; i < 4; i += 1) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}
/**
 * Las líneas de `check` sobre el arnés de cada máquina, de la copia: `arneses` es lo que dijo el sitio (las oficinas que
 * ve la persona de la clave), o undefined; `noSe`, que el sitio no pudo leerlas; `fuera`, cuántas no entraron en la lista.
 */
function lineasDeArneses(arneses, { min = VERSION_MINIMA_COMPARTIDO, noSe = false, fuera = 0 } = {}) {
  if (noSe) return [ARNES_AL_DIA, 'ℹ️ el sitio no pudo leer la versión del arnés de las oficinas en esta lectura: no sé cuáles están atrasadas. Probá de nuevo; si sigue, está en el registro del sitio'];
  if (!Array.isArray(arneses)) return [ARNES_AL_DIA, 'ℹ️ el sitio todavía no dice la versión del arnés de cada máquina: no sé cuáles están atrasadas'];
  if (!arneses.length) return [ARNES_AL_DIA, 'ℹ️ no veo ninguna oficina con foto en el sitio (no hay, o la regla de visibilidad de las oficinas no te deja ver las de otras personas): no tengo máquinas que revisar'];
  const nombre = (x) => `${x.maquina}${x.version ? ` (${x.version})` : ''}${x.conectada ? '' : ', sin conexión'}`;
  const atrasadas = arneses.filter((x) => versionAnterior(x.version, min) === true);
  const sinVersion = arneses.filter((x) => !x.version);
  const lines = [];
  if (atrasadas.length) lines.push(`⚠️ ${atrasadas.length} máquina(s) con el arnés de antes del tablero compartido (anterior a ${min}): siguen mandando las filas del tablero en su foto. Hay que actualizarles el arnés: ${atrasadas.map(nombre).join(' · ')}`);
  // sin versión: un arnés de antes de que la foto la mande (las de antes de la mínima están acá, porque nunca la mandan) o
  // una máquina sin estado de instalación (un clon a mano)
  if (sinVersion.length) lines.push(`ℹ️ ${sinVersion.length} máquina(s) no mandan la versión del arnés en su foto: o tienen un arnés de antes de que la foto la mande (si es anterior a ${min}, sigue mandando las filas del tablero en su foto) o no tienen estado de instalación. Revisá su arnés: ${sinVersion.map(nombre).join(' · ')}`);
  if (!lines.length) lines.push(`✅ las ${arneses.length} máquina(s) con oficina que ves en el sitio tienen el arnés al día para el tablero compartido`);
  if (fuera > 0) lines.push(`ℹ️ y ${fuera} oficina(s) más que no entran en la lista: no las revisé`);
  return lines;
}
function lineaDeCopia(c) {
  if (!c || !Number.isFinite(c.hora)) return 'el tablero vive en el sitio';
  return `el tablero vive en el sitio (leído a las ${core.localIso(c.hora).slice(11)})`;
}

/** Los comandos con el tablero en el sitio. `decision`: `{ enLinea, puede, motivo }`. */
async function compartido(ctx, cmd, rest, flags) {
  const { sdir, site, zona, now } = ctx;
  const sinRed = () => ({ code: 2, lines: [`⛔ ${ctx.decision.motivo || 'sin conexión con el sitio'}: esto necesita el sitio y no va a la cola`] });
  if (cmd === 'add') {
    const c = camposDe(rest, { nueva: true });
    if (c.error) return { code: 2, lines: [`⛔ ${c.error}`] };
    // el título corto se pide siempre, aunque este sitio todavía no lo guarde
    const corto = core.cortoProblem(c.campos.corto, { nueva: true });
    if (corto) return { code: 2, lines: [`⛔ ${corto}`] };
    const s = sinLoQueNoAcepta(sdir, c.campos);
    const r = await escribirUno(ctx, { comando: 'add', campos: { campos: s.campos } });
    return s.sacados.length ? { ...r, lines: [...r.lines, avisoSacados(s.sacados)] } : r;
  }
  if (cmd === 'set' || cmd === 'close' || cmd === 'drop') {
    if (!rest.length) return { code: 2, lines: [`⛔ uso: ${cmd} <T-n | pendiente-n> …`] };
    if (cmd === 'drop' && !(flags.reason && String(flags.reason).trim())) return { code: 2, lines: ['⛔ uso: drop <T-n> --reason "<por qué sale>"'] };
    const r = resolverId(sdir, rest[0], now);
    if (r.error) return { code: 2, lines: [`⛔ ${r.error}`] };
    let campos = {};
    let sacadosDelSet = [];
    if (cmd === 'set') {
      const c = camposDe(rest.slice(1));
      if (c.error) return { code: 2, lines: [`⛔ ${c.error}`] };
      if (!Object.keys(c.campos).length) return { code: 2, lines: ['⛔ uso: set <T-n> campo=valor…'] };
      for (const k of core.NEW_FIELDS) {
        const v = c.campos[k];
        const p = k === 'corto' ? (v === '' ? null : core.cortoProblem(v)) : null;
        if (p) return { code: 2, lines: [`⛔ ${p}`] };
      }
      const s = sinLoQueNoAcepta(sdir, c.campos);
      if (!Object.keys(s.campos).length) return { code: 2, lines: [`⛔ ${avisoSacados(s.sacados).replace(/^ℹ️ /, '')}: no escribí nada`] };
      sacadosDelSet = s.sacados;
      campos = { campos: s.campos };
    } else if (cmd === 'close') { if (flags.real) campos = { real: flags.real }; } else campos = { motivo: flags.reason };
    const id = r.id || r.pendiente;
    const actual = r.id ? filaDeLaCopia(sdir, r.id) : null;
    let antes = null;
    if (actual && cmd === 'set') antes = Object.fromEntries(Object.keys(campos.campos).map((k) => [k, actual[k] === undefined ? null : actual[k]]));
    else if (actual) antes = { estado: actual.estado };
    // lo que leyó quien decidió el cambio manda sobre la copia de ahora: entre su lectura y ésta, otra máquina pudo
    // escribir la fila, y con la copia de ahora el sitio daría ese cambio ajeno por visto
    if (flags.seen) antes = { ...(antes || {}), ...flags.seen };
    const hecho = await escribirUno(ctx, { comando: cmd, campos: { id, ...campos }, antes, fila: id, enCola: Boolean(r.pendiente), ...(flags.noQueue ? { sinCola: true } : {}) });
    return sacadosDelSet.length ? { ...hecho, lines: [...hecho.lines, avisoSacados(sacadosDelSet)] } : hecho;
  }
  if (cmd === 'due') {
    if (!rest.length) {
      const c = leerCopia(sdir) || {};
      const t = Array.isArray(c.teToca) ? c.teToca : [];
      return { code: 0, lines: t.length ? t.map((l) => `${core.tocaId(l)} · ${l}`) : ['«Te toca» está vacío'] };
    }
    if (!['confirm', 'drop'].includes(rest[0]) || !rest[1] || rest.length !== 2) return { code: 2, lines: ['⛔ uso: due [confirm <id> | drop <id>]'] };
    return escribirUno(ctx, { comando: 'due', campos: { accion: rest[0], linea: rest[1] }, antes: null });
  }
  if (cmd === 'queue') {
    if (rest[0] === 'drop') return quitarDeCola(sdir, rest[1]);
    return { code: 0, lines: lineasDeCola(sdir) };
  }
  if (cmd === 'check') {
    const c = leerCopia(sdir);
    const lines = [ctx.decision.enLinea ? lineaDeCopia(c) : `el tablero vive en el sitio, pero ${ctx.decision.motivo}`];
    if (ctx.decision.puede === false) lines.push(`⛔ ${ctx.decision.motivo}`);
    // el modo compartido pide el arnés al día en todas las máquinas: las atrasadas, con su nombre
    lines.push(...lineasDeArneses(c ? c.arneses : undefined, { noSe: Boolean(c && c.arnesesNoSe), fuera: c && Number.isInteger(c.arnesesFuera) ? c.arnesesFuera : 0 }));
    const rs = leerCola(sdir).renglones;
    const trabados = rs.filter((r) => r.estado !== 'pendiente');
    if (rs.length) lines.push(`${rs.length} cambio(s) en la cola${trabados.length ? `, ${trabados.length} en choque o rechazados: board.js queue los lista y queue drop <n> saca uno` : ''}`);
    for (const t of trabados) lines.push(t.estado === 'roto' ? '   · roto: un renglón que no se puede leer' : `   · ${t.estado}: ${t.comando} ${t.fila || ''}`.trimEnd());
    return { code: 0, lines };
  }
  if (cmd === 'table') {
    // la tabla del dueño (T-731), del sitio si contesta; sin red, de la copia, y lo dice
    const leida = ctx.decision.enLinea ? await leerDelSitio(sdir, site, { zona }) : null;
    const c = leerCopia(sdir) || {};
    // sin copia no hay tablero que mostrar: «quedan 0» diría que está todo hecho
    if (!Array.isArray(c.filas)) return { code: 2, lines: [`⛔ no pude leer el tablero del sitio${leida && leida.motivo ? ` (${leida.motivo})` : ''} y no hay una copia: no hay nada que mostrar`] };
    const lines = core.ownerTable(rawDeLaCopia(sdir).raw.pendientes, { now, tz: zona });
    if (!leida || leida.clase !== 'ok') lines.push('', `ℹ️ ${lineaDeCopia(c)}: no pude leerlo ahora${leida && leida.motivo ? ` (${leida.motivo})` : ''}, es la última copia`);
    return { code: 0, lines };
  }
  if (cmd === 'export') {
    if (!flags.to) return { code: 2, lines: ['⛔ export va con --to <archivo aparte>'] };
    const file = path.resolve(String(flags.to));
    if (fs.existsSync(file)) return { code: 2, lines: [`⛔ ${file} ya existe: no lo piso. Exportá a otro archivo`] };
    const c = leerCopia(sdir) || {};
    const out = { pendientes: c.filas || [], meta: { ...(metaDeLaCopia(c) || {}), base: c.base } };
    try { core.writeAtomic(file, texto(out)); } catch (e) { return { code: 2, lines: [`⛔ no pude escribir ${file} (${e.code || e.message})`] }; }
    return { code: 0, lines: [`✅ exporté el tablero del sitio (${out.pendientes.length} filas) a ${file}: cambialo y guardalo con board.js save --from ${file}`] };
  }
  if (cmd === 'save' || cmd === 'restore' || cmd === 'backups' || cmd === 'photo') {
    if (!ctx.decision.enLinea) return sinRed();
    if (ctx.decision.puede === false) return { code: 2, lines: [`⛔ ${ctx.decision.motivo}`] };
    let cuerpo;
    let avisoDelSave = null;
    if (cmd === 'save') {
      if (!flags.from) return { code: 2, lines: ['⛔ save va con --from <tu archivo aparte>'] };
      let raw;
      try { raw = JSON.parse(fs.readFileSync(flags.from, 'utf8')); } catch (e) { return { code: 2, lines: [`⛔ ${flags.from} no se pudo leer (${e.code || e.message})`] }; }
      // los campos nuevos que el sitio no acepta salen de cada fila: con uno, el sitio rechazaría el tablero entero
      const fuera = nuevosQueNoAcepta(sdir);
      if (fuera.length && esObjeto(raw) && Array.isArray(raw.pendientes)) {
        const sacados = new Set();
        raw = { ...raw, pendientes: raw.pendientes.map((f) => { if (!esObjeto(f)) return f; const s = sinLoQueNoAcepta(sdir, f); s.sacados.forEach((k) => sacados.add(k)); return s.campos; }) };
        if (sacados.size) avisoDelSave = avisoSacados([...sacados]);
      }
      cuerpo = { comando: 'save', pedido: crypto.randomUUID(), at: now, tablero: raw, allowShrink: flags.allowShrink === true };
    } else if (cmd === 'restore') {
      if (rest.length !== 1) return { code: 2, lines: ['⛔ uso: restore <copia> (board.js backups las lista)'] };
      cuerpo = { comando: 'restore', pedido: crypto.randomUUID(), at: now, copia: rest[0] };
    } else cuerpo = { comando: cmd === 'backups' ? 'copias' : 'photos' };
    const r = await pedir(sdir, site, cuerpo, { zona });
    if (r.clase !== 'ok') return { code: 2, lines: [`⛔ ${r.motivo}`] };
    if (cmd === 'backups') {
      const cs = Array.isArray(r.cuerpo.copias) ? r.cuerpo.copias : [];
      return { code: 0, lines: cs.length ? cs.map((x) => `${x.nombre} — ${x.filas} filas, ${x.abiertas} abiertas, de las ${String(x.hora || '').replace('T', ' ').slice(0, 16)}`) : ['no hay copias del tablero en el sitio'] };
    }
    if (cmd === 'photo') { mezclarCopia(sdir, { fotos: esObjeto(r.cuerpo.fotos) ? r.cuerpo.fotos : {} }); return { code: 0, lines: ['anoté la foto del día en el sitio'] }; }
    await leerDelSitio(sdir, site, { zona });
    return { code: 0, lines: [`✅ ${cmd === 'save' ? 'guardé' : 'restauré'} el tablero del sitio (${r.cuerpo.filas} filas)${r.cuerpo.copia ? `; la copia de antes: ${r.cuerpo.copia}` : ''}`, ...(avisoDelSave ? [avisoDelSave] : [])] };
  }
  if (cmd === 'sync') {
    let facts = [];
    try { facts = flags.facts ? JSON.parse(fs.readFileSync(flags.facts, 'utf8')) : []; } catch (e) { return { code: 2, lines: [`⛔ ${flags.facts} no se pudo leer (${e.message})`] }; }
    const r = await sync(sdir, site, facts, { zona });
    return r.ok ? { code: 0, lines: [`moví ${r.movidas} fila(s) con los hechos, en el sitio`] } : { code: 2, lines: [`⛔ ${r.motivo}: los hechos no van a la cola`] };
  }
  return { code: 2, lines: [`⛔ el tablero vive en el sitio: «${cmd}» no se puede hacer desde acá. Para cambiar algo más, board.js export --to <archivo>, editalo y board.js save --from <archivo>`] };
}

// ── La elección y la línea de comandos ──────────────────────────────────────────────────────────────────────────────

/**
 * `site.url` de la configuración: `{ url, problema }`. Sin valor (la salida 3 de tycon-config.js), `url` vacía y sin
 * problema; una configuración rota, un error o un vencimiento son un problema: no es lo mismo que «no hay sitio».
 */
function leerSitio() {
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'lib', 'tycon-config.js'), 'get', 'site.url'], { input: '', encoding: 'utf8', timeout: 5000, windowsHide: true });
  if (r.status === 0) return { url: String(r.stdout || '').trim(), problema: null };
  if (r.status === 3) return { url: '', problema: null };
  const porque = r.error ? (r.error.code || r.error.message) : String(r.stderr || '').trim().split('\n')[0] || `salió ${r.status}`;
  return { url: '', problema: porque };
}

/** Sitio o local: `{ modo: 'local'|'compartido'|'lost'|'error', enLinea, puede, motivo, lines }` ('lost': el sitio perdió el tablero). */
async function decidir(sdir, site, { zona, now, pausa }) {
  if (!site) return { modo: 'local', motivo: 'sin sitio' };
  const estado = SL.readLinkState(sdir);
  const copia = leerCopia(sdir);
  const compartida = Boolean(copia && copia.compartido === true);
  if (estado !== 'aprobada') {
    if (compartida) return { modo: 'compartido', enLinea: false, puede: false, motivo: `la máquina no puede escribir en el sitio: su clave está ${estado || 'sin estado'}` };
    return { modo: 'local', motivo: estado === 'de-baja' ? 'la máquina está de baja en el sitio' : 'la máquina espera la aprobación del sitio' };
  }
  let l = await leerDelSitio(sdir, site, { zona });
  const lines = [];
  if (l.clase === 'ok' && leerCola(sdir).renglones.some((r) => r.estado === 'pendiente')) {
    const d = await drain(sdir, site, { zona, now, pausa });
    lines.push(...d.lines);
    l = await leerDelSitio(sdir, site, { zona });
  }
  // el sitio contestó que el tablero es el local: la copia lo dice, con la hora, y sin la dirección (la dirección de una
  // copia fija el sitio con el que habla la máquina: la de una que nunca compartió saldría de site.url). Sin tablero, sin
  // centro o sin disco lo dice el propio sitio: se anota aunque no hubiera copia, porque sin ella, con la clave aprobada,
  // quien lee sin red (la puerta de los pendientes, usaElSitio) seguiría creyendo que vive en el sitio. Un sitio viejo se
  // decide sin el encabezado del sitio (puede ser un portal delante): sólo corrige una copia que ya estaba
  const marcarLocal = (siempre) => { if (copia || siempre) mezclarCopia(sdir, { compartido: false, localDesde: Date.now() }); };
  // sin red, una copia que dice local se da por revisada: sin eso, la puerta volvería a preguntar en cada pedido
  const revisadoSinRed = () => { if (copia && !compartida) mezclarCopia(sdir, { localDesde: Date.now() }); };
  // `cae`: la máquina tiene sitio y clave aprobada, le preguntó al sitio y el tablero quedó en el local. `siempre` cuando
  // algo no anda (sin conexión, el candado, la máquina que no puede escribir); `al-dia` en los estados que la guía da por
  // normales (un sitio viejo, sin centro, sin migrar, sin disco): se dice una vez por día y por motivo
  switch (l.clase) {
    case 'ok': return { modo: 'compartido', enLinea: true, puede: true, lines };
    // a otro dominio puede ser un candado (el de un túnel): eso no es un estado normal, se dice siempre. Una máquina que
    // leía el tablero del sitio no pasa sola al local: un disco vacío o sin montar contesta igual que un sitio sin migrar,
    // y el cambio quedaría donde nadie lo ve. Va a la cola, y sale cuando el sitio vuelva a tener el tablero
    case 'viejo': case 'sin-centro': case 'sin-tablero': case 'sin-disco': {
      if (compartida) {
        const motivo = `el sitio contesta «${l.clase}» y esta máquina leía el tablero de ahí: no paso sola al tablero local`;
        return { modo: 'compartido', enLinea: false, puede: true, motivo, aviso: `${motivo}; el cambio quedó en la cola y sale cuando el sitio vuelva a tener el tablero` };
      }
      marcarLocal(l.clase !== 'viejo');
      return { modo: 'local', cae: l.candadoPosible ? 'siempre' : 'al-dia', motivo: l.motivo };
    }
    case 'lost': return { modo: 'lost', motivo: l.motivo };
    case 'invalida': return { modo: 'error', motivo: l.motivo };
    case 'no-puede': if (!compartida) revisadoSinRed(); return compartida ? { modo: 'compartido', enLinea: false, puede: false, motivo: l.motivo } : { modo: 'local', cae: 'siempre', motivo: `${l.motivo}: sigo con el tablero local` };
    default: if (!compartida) revisadoSinRed(); return compartida ? { modo: 'compartido', enLinea: false, puede: true, motivo: l.motivo } : { modo: 'local', cae: 'siempre', motivo: `${l.motivo}: sigo con el tablero local` };
  }
}

/**
 * El aviso de una caída al tablero local, en un renglón y con el motivo. Un 401 o 403 sin el encabezado del sitio, o una
 * redirección al inicio de sesión de la plataforma, suele ser el candado delante del sitio: entonces nombra la ruta que le
 * falta dejar pasar.
 */
function lineaDeCaida(motivo) {
  const m = String(motivo);
  // la prueba sin sesión del sitio reconoce el candado de la plataforma en el mismo host; el de otro dominio, no
  const delHost = /\((401|403), sin el encabezado |\(3\d\d al inicio de sesión de la plataforma/.test(m);
  const deOtro = /un candado delante/.test(m);
  const pista = delHost ? ' · si es un candado delante del sitio, le falta dejar pasar /live/board: la receta de tu entorno trae la orden, y la prueba sin sesión del sitio (check-deploy.js --url <sitio>) lo revisa'
    : deOtro ? ' · si es un candado delante del sitio, le falta dejar pasar /live/board: la receta de tu entorno trae la orden' : '';
  return `⚠️ el tablero no va al sitio, uso el local: ${m}${pista}`;
}

/** El renglón de la caída entre las líneas de un proceso hijo, sin el signo de adelante; null si no cayó. */
function caidaDe(lines) {
  const l = (Array.isArray(lines) ? lines : []).find((x) => typeof x === 'string' && x.startsWith('⚠️ el tablero no va al sitio'));
  return l ? l.replace(/^⚠️\s*/, '') : null;
}

const AVISOS_DEL_DIA = 'tablero-aviso-caida.json';
/**
 * ¿Toca decir hoy esta caída? Una vez por día y por motivo: lo anota en `<estado>/coordination/tablero-aviso-caida.json`.
 * Si el archivo no se puede leer o escribir, se dice: callar por un archivo roto sería volver al silencio.
 */
function tocaAvisarHoy(sdir, motivo, now) {
  const f = path.join(sdir, 'coordination', AVISOS_DEL_DIA);
  const dia = core.localIso(now).slice(0, 10);
  let v = {};
  try { v = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') return true; }
  if (!esObjeto(v)) v = {};
  if (v[motivo] === dia) return false;
  const hoy = Object.fromEntries(Object.entries(v).filter(([, d]) => d === dia));
  try { core.writeAtomic(f, texto({ ...hoy, [motivo]: dia })); } catch { /* se dice igual */ }
  return true;
}

/**
 * La línea de comandos de board.js (historia 8.341): decide sitio o local y despacha. En local corre `core.main` sin
 * cambios. Opciones (las pruebas las inyectan): `site` ('' = sin sitio; sin pasarlo, `site.url` de la configuración),
 * `zona`, `now`, `pausa`, `out`, `err`, `home`.
 */
async function run(argv, opts = {}) {
  const out = opts.out || ((t) => process.stdout.write(`${t}\n`));
  const err = opts.err || ((t) => process.stderr.write(`${t}\n`));
  const home = opts.home || os.homedir();
  const now = opts.now || Date.now();
  const pausa = opts.pausa || esperar;
  const local = [...argv];
  const iSite = local.indexOf('--site');
  const siteFlag = iSite >= 0 ? local.splice(iSite, 2)[1] : null;
  // `--no-mark` es de esta capa (abajo): board-core no la conoce
  const iSinAnotar = local.indexOf('--no-mark');
  if (iSinAnotar >= 0) local.splice(iSinAnotar, 1);
  // `--no-queue` también: el tablero local no tiene cola, y board-core lo leería como un campo
  const iSinCola = local.indexOf('--no-queue');
  if (iSinCola >= 0) local.splice(iSinCola, 1);
  // `--seen <json>`: lo que quien llama leyó de la fila antes de decidir; el tablero local no lo usa
  const iVisto = local.indexOf('--seen');
  const vistoCrudo = iVisto >= 0 ? local.splice(iVisto, 2)[1] : null;
  const args = [...local];
  const take = (flag, withValue = true) => { const i = args.indexOf(flag); if (i < 0) return null; const v = withValue ? args[i + 1] : true; args.splice(i, withValue ? 2 : 1); return v; };
  const sdir = take('--state-dir') || stateDir(home);
  let visto = null;
  if (iVisto >= 0) {
    try { visto = JSON.parse(String(vistoCrudo)); } catch { visto = undefined; }
    if (!esObjeto(visto)) { err('⛔ --seen va con un objeto JSON: lo que se leyó de la fila, campo por campo'); return 2; }
  }
  const flags = { noQueue: iSinCola >= 0, seen: visto, from: take('--from'), real: take('--real'), reason: take('--reason'), to: take('--to'), facts: take('--facts'), allowShrink: take('--allow-shrink', false) === true, fromCopy: take('--from-copy', false) === true };
  take('--complete', false);
  take('--force', false);
  // `--no-mark`: lo pone el proceso hijo de las funciones exportadas (la oficina, main-check): dice la caída sin gastar
  // el aviso del día, que es de quien corre board.js a mano
  const sinAnotar = iSinAnotar >= 0;
  const [cmd, ...rest] = args;
  const imprimir = (res) => { for (const l of res.lines) (res.code === 0 ? out : err)(l); return res.code; };
  const corrLocal = (motivo, { cae = null } = {}) => {
    if (cmd === 'check' && motivo) out(`el tablero es el local: ${motivo}`);
    if (cmd === 'queue') return imprimir({ code: 0, lines: lineasDeCola(sdir) });
    if (cmd === 'migrate-to-site') return imprimir({ code: 2, lines: ['⛔ la migración necesita el sitio (site.url) y la clave de la máquina aprobada'] });
    // `--no-queue` con una máquina que trabaja con el sitio: caer al local es dejarlo para después, como la cola
    if (cae && flags.noQueue) return imprimir({ code: 2, lines: [`⛔ ${motivo || 'sin el sitio'}: no lo escribí en el tablero local (--no-queue)`] });
    const code = core.main(local, { home, out, err });
    // fuera de `check`, la caída al local se dice: en silencio, un sitio que no deja pasar /live/board pasó días sin que
    // nadie lo viera. Va después de la salida del comando, para que un error siga siendo su primer renglón
    if (cae && cmd !== 'check' && (cae === 'siempre' || sinAnotar || tocaAvisarHoy(sdir, motivo, now))) err(lineaDeCaida(motivo));
    return code;
  };
  // sin clave aprobada y sin haber trabajado en compartido no hace falta leer la configuración: es el local
  const estado = SL.readLinkState(sdir);
  const copia = leerCopia(sdir);
  let site = opts.site !== undefined ? opts.site : siteFlag;
  if (site == null) {
    if (estado !== 'aprobada' && !(copia && copia.compartido === true) && cmd !== 'check') return corrLocal(null);
    const leido = copia && copia.site ? { url: copia.site, problema: null } : leerSitio();
    site = leido.url;
    // una clave aprobada dice que hubo sitio: sin site.url, el tablero queda en el local y se dice (un error al leerlo,
    // siempre; sin valor, que puede ser a propósito, una vez por día)
    if (!site && estado === 'aprobada') {
      return corrLocal(leido.problema ? `no pude leer site.url (${leido.problema}): sigo con el tablero local` : 'la clave de la máquina está aprobada y no hay site.url: sigo con el tablero local', { cae: leido.problema ? 'siempre' : 'al-dia' });
    }
  }
  const zona = opts.zona || zonaLocal();
  if (cmd === 'migrate-to-site') {
    if (!site) return corrLocal('sin sitio');
    return imprimir(await migrar(sdir, site, { fromCopy: flags.fromCopy, zona, pausa, now }));
  }
  const decision = await decidir(sdir, site, { zona, now, pausa });
  for (const l of decision.lines || []) out(l);
  if (decision.modo === 'local') return corrLocal(decision.motivo, { cae: decision.cae || null });
  if (decision.modo === 'error') return imprimir({ code: 2, lines: [`⛔ ${decision.motivo}`] });
  if (decision.modo === 'lost') {
    if (cmd === 'queue') return imprimir({ code: 0, lines: lineasDeCola(sdir) });
    return imprimir({ code: 2, lines: [`⛔ ${decision.motivo}. Mientras tanto no se escribe ni el local ni la cola`] });
  }
  if (!COMANDOS.has(cmd)) return imprimir({ code: 2, lines: [`⛔ el tablero vive en el sitio: «${cmd || ''}» no se puede hacer desde acá. Para cambiar algo más, board.js export --to <archivo>, editalo y board.js save --from <archivo>`] });
  return imprimir(await compartido({ sdir, site, zona, now, decision }, cmd, rest, flags));
}

// ── Lo que usan los que cargan board.js sin pasar por la línea de comandos ──────────────────────────────────────────

/**
 * ¿La copia dice «local» desde hace más de LOCAL_REVISAR_MS (o sin hora), con la clave aprobada? Entonces quien lee sin
 * red le vuelve a preguntar al sitio (`porElHijo(['check'])`) antes de dar por bueno el tablero local.
 */
function localPorRevisar(sdir, now = Date.now()) {
  if (SL.readLinkState(sdir) !== 'aprobada') return false;
  const c = leerCopia(sdir);
  if (!c || c.compartido === true) return false;
  return !(Number.isFinite(c.localDesde) && now - c.localDesde >= 0 && now - c.localDesde < LOCAL_REVISAR_MS);
}

/** Si una escritura exportada va por el proceso hijo: con la copia compartida, o con la clave aprobada y sin copia. */
function usaElSitio(sdir) {
  if (sharedMode(sdir)) return true;
  return SL.readLinkState(sdir) === 'aprobada' && !leerCopia(sdir);
}

/** Corre board.js como proceso hijo (sin shell, 15 s), que decide con red. `{ code, lines }`. */
function porElHijo(sdir, argv) {
  const c = leerCopia(sdir);
  const r = spawnSync(process.execPath, [path.join(__dirname, 'board.js'), ...argv, '--state-dir', sdir, '--no-mark', ...(c && c.site ? ['--site', c.site] : [])], { encoding: 'utf8', timeout: 15000, windowsHide: true });
  const lines = `${r.stdout || ''}${r.stderr || ''}`.split('\n').filter((l) => l.trim());
  return { code: r.status == null ? 2 : r.status, lines: lines.length ? lines : [r.error ? `⛔ board.js no corrió (${r.error.message})` : '⛔ board.js no dijo nada'] };
}

/** El tablero crudo de la copia, con las filas de la cola (`pendiente-n`). */
function rawDeLaCopia(sdir) {
  const c = leerCopia(sdir) || {};
  const filas = Array.isArray(c.filas) ? c.filas : [];
  const pend = pendientesDeCola(sdir).filter((p) => p.estado === 'pendiente').map((p) => ({ ...p.fila, id: p.pendiente }));
  const meta = metaDeLaCopia(c);
  const raw = { pendientes: [...filas, ...pend], ...(meta ? { meta } : {}) };
  return { raw, text: null };
}

/** El `meta` del tablero armado desde la copia: «Te toca» con sus fechas y el inicio del pronóstico; null si no hay nada. */
function metaDeLaCopia(c) {
  const meta = {
    ...(Array.isArray(c.teToca) && c.teToca.length ? { teToca: c.teToca } : {}),
    ...(esObjeto(c.teTocaDesde) ? { teTocaDesde: c.teTocaDesde } : {}),
    ...(typeof c.pronosticoDesde === 'string' ? { pronosticoDesde: c.pronosticoDesde } : {}),
  };
  return Object.keys(meta).length ? meta : null;
}

module.exports = {
  run, decidir, lineasDeArneses, versionAnterior, arnesesDe, VERSION_MINIMA_COMPARTIDO, lineaDeCaida, caidaDe, drain, vaciarCola, sync, migrar, sharedMode, usaElSitio, localPorRevisar, porElHijo, rawDeLaCopia, metaDeLaCopia,
  leerCopia, escribirCopia, leerCola, pendientesDeCola, leerNombres, clasificar, cortar, files, PARTE_TOPE, VIEJO_MS, pedir,
};
