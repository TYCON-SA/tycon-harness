'use strict';
/*
 * live-hub.js — EL CENTRO DE LAS OFICINAS: recibe de cada máquina, guarda su última foto y la reparte a quien la puede ver.
 *
 * Dos puertas, cada una con su credencial:
 *   /live/machine  una máquina. El sitio le manda un desafío y ella firma `tycon-office-v1|<sitio>|<desafío>`. Está fuera del
 *                  candado de la plataforma: la alcanza cualquiera en internet, y sólo vale la firma.
 *   /live/offices  un navegador, con la cookie de la sesión del sitio y su `Origin`.
 * Una credencial de una puerta no sirve en la otra. Con el sitio cargando o frenado, las dos cierran con 1013: sin la
 * configuración leída el sitio no puede decir que una clave no existe, y un 4404 le haría armar otra a una máquina aprobada.
 *
 * La máquina de una foto la dice la clave que firmó, nunca el mensaje. Lo que llega pasa por la misma lista de campos que
 * usa la máquina (`fields.js`): un tipo raro o una forma que no corresponde cierran con 1008; un campo o un estado que el
 * sitio no conoce se ignora, porque una máquina se actualiza antes que el sitio y cortarla congelaría su oficina.
 *
 * Quién ve qué lo decide `access.js` en cada reparto, con la configuración del momento, y el filtro va antes de mandar. Las
 * fotos viven sólo en memoria: al registro van los eventos, nunca el contenido. La conversación de cada sesión (`charla`)
 * llega aparte, también sólo en memoria y con la oficina; la máquina la manda porque el `ack` de este sitio la anuncia, y
 * se entrega a pedido (`conversacion`) con la misma regla de quién ve qué.
 *
 * El sitio le manda a cada navegador un `latido` cada 25 s, cambie algo o no: una conexión que se cae en silencio (un
 * intermediario que la corta, una máquina que se duerme) no avisa, y la página la da por muerta si pasa un minuto sin
 * recibir nada. Al reconectar recibe la lista entera.
 *
 * Los topes van por quien los pide, porque /live/machine está al alcance de cualquiera: uno que abusa se frena solo. Al
 * llegar al tope del total de conexiones sin autenticar se corta la más vieja, así una máquina aprobada siempre tiene lugar
 * para firmar. Las máquinas ya conectadas no cuentan en ese carril.
 *
 * Casos: scripts/tests/site-live-hub.test.js
 */
const crypto = require('crypto');
const { WebSocketServer } = require('../tools/office/vendor/ws');
const { validRepoPath, FIELDS, CHARLA, ASIGNADOS, ASSIGNED_MAX, LINK_MAX, CAPABILITIES, CLOSE, TEXT_MAX, CHARLA_TEXT_MAX, MAX_MESSAGE_BYTES, MESSAGES, signedText, fingerprintOf, validHour } = require('../tools/office/fields.js');
const access = require('./access.js');
const session = require('./session.js');
const TABLES = require('../tools/office/tables.js');
const FORECAST = require('../tools/office/forecast.js');
const BOARD = require('../tools/office/board-core.js');

/**
 * El tablero compartido para dibujar una vez en Oficinas (historia 8.342), de lo que leyó `shared-board.js` (`vista()`)
 * y las fotos de las oficinas: una fila cuyo número ya trae una tarjeta de alguna oficina (una sesión que la hace, o la
 * foto de una máquina sin la historia, que todavía manda las filas) no se repite. Las horas, en la zona del último
 * cambio; sin zona guardada, en UTC y dicho. Las filas se agrupan por los temas que mandan las oficinas (`temasTablero`).
 */
function vistaDelTablero(leido, fotos, { nowMs = Date.now() } = {}) {
  // un disco que falla en la primera lectura dice que no pudo leer, no que no hay tablero
  if (!leido || leido.estado !== 'cargado') return TABLES.boardView({ estado: leido && (leido.estado === 'tablero_perdido' || leido.estado === 'ilegible') ? leido.estado : 'sin_tablero', nowMs });
  const reclamadas = new Set();
  for (const foto of fotos) for (const c of ((foto && foto.kanban && foto.kanban.columnas) || [])) for (const t of (c && c.tarjetas) || []) if (t) for (const n of TABLES.cardNumbers(t.numero)) reclamadas.add(n);
  const tz = leido.zona || null;
  // los temas de las filas del tablero los elige el modelo de cada oficina y viajan con su foto: el sitio no tiene modelo.
  // Si dos oficinas dicen otro tema para la misma fila, vale el de la primera
  const temas = Object.create(null);
  for (const foto of fotos) {
    const suyos = foto && foto.temasTablero;
    if (!suyos || typeof suyos !== 'object' || Array.isArray(suyos)) continue;
    for (const [clave, tema] of Object.entries(suyos)) if (typeof tema === 'string' && tema && !Object.hasOwn(temas, clave)) temas[clave] = tema;
  }
  const board = TABLES.buildBoard(leido.raw, { now: nowMs, writtenAt: leido.hora, tz: tz || 'UTC' });
  const libres = board.filas.filter((f) => !(f.numero && reclamadas.has(f.numero)));
  return TABLES.boardView({
    filas: libres,
    // la fila en firma que reclama una oficina la dice esa oficina en su «Te toca»: no se cuenta dos veces
    teToca: TABLES.tocaDelTablero(board, new Set(libres)), tocaAviso: [board.tocaAviso], hora: leido.hora, nowMs, tz, zonaUtc: !tz,
    pronostico: pronosticoDelSitio(leido, board, nowMs),
    temas,
  });
}

/**
 * El pronóstico de pendientes, una vez, con las fotos del día que guarda el sitio y las filas de ahora. Sin las fotos,
 * «sin dato» con el motivo: el tablero se dibuja igual.
 */
function pronosticoDelSitio(leido, board, nowMs) {
  try {
    const rows = board.crudas || [];
    const hoy = { ...BOARD.leftOf(rows), ...BOARD.movesOf(rows, BOARD.localDay(nowMs)) };
    const error = leido.fotosError ? `no pude leer las fotos del tablero (${leido.fotosError})` : null;
    return FORECAST.forecast({ fotos: leido.fotos || {}, error, desde: board.pronosticoDesde, rows, hoy, now: nowMs });
  } catch (e) {
    return FORECAST.forecast({ error: `no pude leer las fotos del tablero (${e.message})`, now: nowMs });
  }
}

/** Quién ve el tablero en Oficinas: quien mantiene, siempre; una persona, sólo con la perilla abierta a todos. */
function veElTablero(quien, perilla) {
  if (!quien) return false;
  return quien.rol === 'maintainer' || (quien.rol === 'person' && perilla === 'everyone');
}

const TOPES = Object.freeze({
  maquinas: 50, bytesAutenticada: MAX_MESSAGE_BYTES, bytesSinAutenticar: 2 * 1024, mensajesPorSegundo: 10,
  // un pedido firmado del tablero (/live/board): el save manda el tablero entero, y 255 filas ya pasan de 110 KB. 512 KB
  // son unas cuatro veces eso, y dejan lugar a la lectura (las filas más el título de cada número dado), que la máquina
  // corta en 1 MB. El de los mensajes de la oficina (bytesAutenticada) sigue en 64 KB
  bytesTablero: 512 * 1024,
  navegadoresPorCuenta: 5, navegadoresTotal: 200, sinAutenticarPorDireccion: 2, sinAutenticarTotal: 1000,
  // un navegador que no lee se corta antes de llenar la memoria del sitio
  bufferNavegadorBytes: 4 * 1024 * 1024,
  // las conversaciones que guarda el sitio de una oficina: no confía en el filtro de la máquina
  charlasPorOficina: 30, bytesCharlasPorOficina: 1024 * 1024,
});
// latidoNavegadorMs: el sitio le escribe a cada navegador aunque nada cambie, así la página se entera de una conexión muerta
// reconectandoMs: después de un reinicio, cuánto se ve «reconectando» una máquina que estaba (las máquinas reintentan en
// menos de 5 minutos); estabaMs: qué tan reciente tiene que ser su última conexión en disco (se escribe cada hora)
// vidaMaquinaMs: a cuánto el sitio corta una conexión de máquina para que vuelva (0 la deja abierta). Tras un despliegue, una
// plataforma como Cloud Run deja las conexiones abiertas en la instancia vieja hasta su plazo, y la oficina de la nueva queda
// vacía; la máquina reconecta en unos segundos y la conexión nueva entra a la revisión nueva (SITE_OFFICE_RECONNECT_MINUTES)
const PLAZOS = Object.freeze({ vidaMaquinaMs: 10 * 60 * 1000, saludoMs: 5000, cierreMs: 2000, repartoMs: 500, revisionMs: 60000, sinLatidoMs: 3 * 60 * 1000, fotoMs: 24 * 60 * 60 * 1000, latidoNavegadorMs: 25000, reconectandoMs: 10 * 60 * 1000, estabaMs: 2 * 60 * 60 * 1000 });
const CIERRE_MUY_GRANDE = 1009;
const CIERRE_PROBA_DESPUES = 1013;
// «el servicio se reinicia»: la máquina lo toma como un corte común y reintenta en unos segundos
const CIERRE_RENOVAR = 1012;
// el ritmo de un intermediario que corta las conexiones largas (Cloud Run con su plazo de 60 s): tantos cortes seguidos que
// no hizo el sitio, de una duración pareja (dentro de la tolerancia) y entre el mínimo y el máximo, se avisan una vez por
// hora por máquina
const RITMO = Object.freeze({ cortes: 3, minimoMs: 20000, maximoMs: 15 * 60 * 1000, tolerancia: 0.1, avisoCadaMs: 60 * 60 * 1000 });
const NONCE_BYTES = 32;

/** La dirección de quien pide: la del socket, o la última de `X-Forwarded-For` si la instalación confía en el intermediario. */
function direccionDe(req, confiar) {
  const socket = (req.socket && req.socket.remoteAddress) || 'desconocida';
  if (!confiar) return socket;
  const cab = req.headers && req.headers['x-forwarded-for'];
  const partes = String(Array.isArray(cab) ? cab.join(',') : (cab || '')).split(',').map((x) => sinPuerto(x.trim())).filter(Boolean);
  if (confiar === true) return partes.length ? partes[partes.length - 1] : socket;
  // con la lista del intermediario: el encabezado vale sólo si el pedido llega DE él (quien entra directo no puede
  // inventarse la dirección), y se toma la última entrada que no es de la lista (con dos intermediarios en fila, la
  // del de adelante no es la de quien pide)
  if (!confiar.incluye(socket)) return socket;
  for (let i = partes.length - 1; i >= 0; i--) if (!confiar.incluye(partes[i])) return partes[i];
  return socket;
}

// Una dirección sin su puerto: algunos intermediarios lo agregan (`1.2.3.4:5678`, `[2001:db8::1]:443`), y con él cada
// conexión nueva contaría aparte y el tope por dirección no frenaría a nadie
function sinPuerto(d) {
  const v6 = /^\[([^\]]+)\](?::\d+)?$/.exec(d);
  if (v6) return v6[1];
  const v4 = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(d);
  return v4 ? v4[1] : d;
}

/**
 * Lo que dice `SITE_TRUST_PROXY`: `false` (vacía o ausente: la dirección es la del socket), `true` (`1`: se cree la
 * última entrada de X-Forwarded-For venga de donde venga; sirve sólo si el puerto no se alcanza sin pasar por el
 * intermediario) o la lista de direcciones y redes del intermediario (`10.0.0.0/8,127.0.0.1`): `{ incluye(dir) }`.
 * Una entrada que no es una dirección ni una red tira, con el motivo: un sitio mal configurado no arranca.
 */
/** SITE_OFFICE_RECONNECT_MINUTES en milisegundos: vacía, 10 minutos; 0 apaga el corte; si no, un entero de 1 a 60. */
function vidaMaquinaDe(valor) {
  const v = String(valor === undefined || valor === null ? '' : valor).trim();
  if (v === '') return PLAZOS.vidaMaquinaMs;
  if (!/^\d+$/.test(v) || Number(v) > 60) throw new Error('tiene que ser un número entero de minutos, de 0 (no corta) a 60');
  return Number(v) * 60 * 1000;
}

function confianzaDe(valor) {
  const v = String(valor === undefined || valor === null ? '' : valor).trim();
  if (v === '' || v === '0') return false;
  if (v === '1') return true;
  const net = require('net');
  const lista = new net.BlockList();
  for (const e of v.split(',').map((x) => x.trim()).filter(Boolean)) {
    const [dir, bits] = e.split('/');
    const tipo = net.isIPv4(dir) ? 'ipv4' : net.isIPv6(dir) ? 'ipv6' : null;
    const max = tipo === 'ipv4' ? 32 : 128;
    if (!tipo || (bits !== undefined && !(/^\d+$/.test(bits) && Number(bits) <= max))) {
      throw new Error(`«${e}» no es una dirección ni una red (por ejemplo 10.0.0.0/8 o 127.0.0.1)`);
    }
    // una red que cubre a todos (o casi: menos de /8) dejaría que quien pide elija su dirección, peor que `1`
    if (bits !== undefined && Number(bits) < 8) {
      throw new Error(`«${e}» cubre demasiadas direcciones: poné las del intermediario (por ejemplo 10.0.0.0/8)`);
    }
    if (bits === undefined) lista.addAddress(dir, tipo);
    else lista.addSubnet(dir, Number(bits), tipo);
  }
  // una dirección IPv4 que llega como IPv6 (`::ffff:10.1.2.3`) se mira como IPv4
  const incluye = (d) => {
    const a = String(d || '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');
    const tipo = net.isIPv4(a) ? 'ipv4' : net.isIPv6(a) ? 'ipv6' : null;
    return tipo !== null && lista.check(a, tipo);
  };
  return { incluye };
}

const MALA = Symbol('forma mala');

/** Un valor según su forma: lo que se guarda, `undefined` si se ignora (un estado desconocido) o MALA. */
function valorSegun(spec, value, donde, desconocidos) {
  if (value === null) return null;
  switch (spec.form) {
    case 'text':
    case 'account':
    case 'action': return typeof value === 'string' && value.length <= TEXT_MAX ? value : MALA;
    // la dirección de un pedido: una que no es web no tira el mensaje entero, se saca (como antes, `enlaceWeb`)
    case 'link': return typeof value === 'string' && value.length <= LINK_MAX ? enlaceWeb(value) : null;
    case 'longText': return typeof value === 'string' && value.length <= CHARLA_TEXT_MAX ? value : MALA;
    case 'byName': {
      if (typeof value !== 'object' || Array.isArray(value)) return MALA;
      const out = {};
      for (const [k, v] of Object.entries(value)) {
        if (k.length > TEXT_MAX || v === null) return MALA;
        const x = valorSegun(spec.of, v, donde, desconocidos);
        if (x === MALA) return MALA;
        if (x !== undefined) out[k] = x;
      }
      return out;
    }
    case 'folder': return typeof value === 'string' && value.length <= TEXT_MAX && !/[\\/]/.test(value) ? value : MALA;
    case 'repoPath': return validRepoPath(value) ? value : MALA;
    case 'number': return Number.isFinite(value) ? value : MALA;
    case 'percent': return Number.isInteger(value) && value >= 0 && value <= 100 ? value : MALA;
    case 'count': return Number.isInteger(value) && value >= 0 ? value : MALA;
    case 'flag': return typeof value === 'boolean' ? value : MALA;
    case 'hour': return typeof value === 'string' && validHour(value) ? value : MALA;
    case 'state':
      if (typeof value !== 'string' || value.length > TEXT_MAX) return MALA;
      if (spec.values.includes(value)) return value;
      desconocidos.add(donde);
      return undefined;
    case 'list': {
      if (!Array.isArray(value)) return MALA;
      const out = [];
      for (const v of value) {
        // null vale para un campo opcional, no como elemento: la máquina no los manda, y la página recorre la lista
        if (v === null) return MALA;
        const x = valorSegun(spec.of, v, donde, desconocidos);
        if (x === MALA) return MALA;
        if (x !== undefined) out.push(x);
      }
      return out;
    }
    // una fila de tabla llega como un objeto: lo que se tapa de otro proyecto ya lo tapó la máquina
    case 'object':
    case 'tableRow': return camposSegun(spec.fields, value, donde, desconocidos);
    default: return MALA;
  }
}

function camposSegun(campos, source, donde, desconocidos) {
  if (source === null || typeof source !== 'object' || Array.isArray(source)) return MALA;
  const out = {};
  for (const clave of Object.keys(source)) {
    const ruta = donde ? `${donde}.${clave}` : clave;
    if (!Object.prototype.hasOwnProperty.call(campos, clave)) { desconocidos.add(ruta); continue; }
    const v = valorSegun(campos[clave], source[clave], ruta, desconocidos);
    if (v === MALA) return MALA;
    if (v !== undefined) out[clave] = v;
  }
  return out;
}

/**
 * Lo que queda de una foto después de pasarla por la lista: `{ ok: true, foto, desconocidos }` o `{ ok: false }`.
 * `desconocidos` trae las rutas de lo que se ignoró, nunca su valor.
 */
function limpiarFoto(data) {
  const desconocidos = new Set();
  const foto = camposSegun(FIELDS, data, '', desconocidos);
  if (foto === MALA) return { ok: false };
  return { ok: true, foto, desconocidos: [...desconocidos] };
}

/** La conversación de una sesión, por la forma de `CHARLA`: `{ ok: true, datos }` o `{ ok: false }`. Lo desconocido se ignora. */
function limpiarCharla(datos) {
  const datosLimpios = camposSegun(CHARLA.fields, datos, '', new Set());
  return datosLimpios === MALA ? { ok: false } : { ok: true, datos: datosLimpios };
}

// El sitio guarda lo asignado de una máquina una vez cada 30 s como mucho: los mensajes de más se descartan
const ASIGNADOS_CADA_MS = 30 * 1000;
const enlaceWeb = (s) => { try { const u = new URL(s); return u.protocol === 'http:' || u.protocol === 'https:' ? s : null; } catch { return null; } };

// las herramientas de más que se guardan de una máquina
const MAX_OTRAS = 5;

/** La lista de una herramienta, por la forma de `campos`, o null si no corresponde: con otro estado, o `medido` sin su lista. */
function limpiarLista(campos, datos) {
  const d = camposSegun(campos, datos, '', new Set());
  if (d === MALA || !['medido', 'no_medido'].includes(d.estado) || (d.estado === 'medido' && !Array.isArray(d.pedidos))) return null;
  if (Array.isArray(d.pedidos)) {
    if (d.pedidos.length > ASSIGNED_MAX) d.recortado = true;
    d.pedidos = d.pedidos.slice(0, ASSIGNED_MAX).map((p) => ({ ...p, enlace: p.enlace ? enlaceWeb(p.enlace) : null }));
  }
  return d;
}

/**
 * Lo asignado que manda una máquina, por la forma de `ASIGNADOS`: `{ ok: true, datos, malas }` o `{ ok: false }`. Además
 * de la forma, un estado que se sabe (`medido` con su lista, o `no_medido`); los enlaces que no son web se sacan. Cada una
 * de `otras` pasa por lo mismo y tiene que decir su herramienta, una vez: la que no, se saca y se cuenta en `malas`, sin
 * perder la principal.
 */
function limpiarAsignados(datos) {
  if (datos === null || typeof datos !== 'object' || Array.isArray(datos)) return { ok: false };
  const { otras, ...principal } = datos;
  const d = limpiarLista(ASIGNADOS.fields, principal);
  if (!d) return { ok: false };
  if (otras === undefined || otras === null) return { ok: true, datos: d, malas: 0 };
  const recibidas = Array.isArray(otras) ? otras : [otras];
  const vistas = new Set([d.plataforma]);
  const buenas = [];
  for (const o of recibidas.slice(0, MAX_OTRAS)) {
    const l = limpiarLista(ASIGNADOS.fields.otras.of.fields, o);
    if (!l || typeof l.plataforma !== 'string' || !l.plataforma || vistas.has(l.plataforma)) continue;
    vistas.add(l.plataforma);
    buenas.push(l);
  }
  return { ok: true, datos: buenas.length ? { ...d, otras: buenas } : d, malas: recibidas.length - buenas.length };
}

// Los nombres de la foto: una conversación se guarda sólo si su sesión está en la oficina
const nombresDe = (foto) => new Set([...((foto && foto.agents) || []).map((a) => a && a.nombre), ...((foto && foto.free) || [])].filter((n) => typeof n === 'string'));

function crearCentro({ cfg, fuentes, llaves, sesionDe, ahora = Date.now, log = () => {}, topes = {}, plazos = {}, repartoMs, firstMaintainer = null, azar = Math.random }) {
  const T = { ...TOPES, ...topes };
  const P = { ...PLAZOS, ...(Number.isFinite(cfg && cfg.vidaMaquinaMs) ? { vidaMaquinaMs: cfg.vidaMaquinaMs } : {}), ...plazos, ...(repartoMs ? { repartoMs } : {}) };
  // autoPong apagado: contestar cada ping apila las respuestas en memoria si el otro no lee, y el protocolo no los usa
  const puerta = new WebSocketServer({ noServer: true, maxPayload: T.bytesAutenticada, autoPong: false });
  const sinAutenticar = new Set();
  const cerrandoPorDireccion = new Map();
  let cerrandoTotal = 0;
  const maquinas = new Map();    // máquina → su conexión
  const oficinas = new Map();    // máquina → { foto, version, ultimoLatido, sinConexionDesde, masNueva }
  // lo asignado de cada máquina, sólo en memoria: máquina → { persona (la confirmada al recibirlo), listas, recibido,
  // avisado }; `listas`, una por herramienta con la principal primero: { datos, buena (la última medida, si ésta falló) }
  const asignadas = new Map();
  const navegadores = new Set();
  let version = 0;
  let huboCambios = false;

  const noDisponible = () => {
    const st = fuentes.estado();
    return Boolean(st.frenado) || !(st.cargado || st.navegable);
  };
  // las conexiones que cortó el sitio: un corte suyo no cuenta para el ritmo de un intermediario
  const cortoElSitio = new WeakSet();
  const cerrar = (ws, codigo, motivo) => { cortoElSitio.add(ws); try { ws.close(codigo, motivo); } catch { /* ya cerrada */ } };
  const cortar = (ws) => { cortoElSitio.add(ws); ws.terminate(); };
  const ritmos = new Map();      // máquina → { duraciones, avisado }
  const quienEs = (ses) => access.quienPide(ses, { config: fuentes.config(), firstMaintainer });
  const reglasAhora = () => {
    const config = fuentes.config();
    return access.crearReglas({ config, modelo: fuentes.modelo ? fuentes.modelo() : {}, personas: fuentes.personas ? fuentes.personas() : null });
  };
  // sin saber quién es quién, «no sé» no es «desconfirmada»: pasa tras un reinicio, hasta leer el buzón. Una oculta sí
  // se sabe sin eso (sale de la configuración): se corta igual
  const oculta = (reglas, id) => Boolean(reglas.oculta) && reglas.oculta(id);
  const desconfirmada = (reglas, id) => oculta(reglas, id) || (reglas.quienEsQuienMedido && reglas.maquina(id).estado !== 'confirmada');
  // las máquinas que estaban conectadas antes de arrancar (lo único que sobrevive: la hora de las claves en disco); por
  // un rato se ven «reconectando» en vez de desaparecer
  // (las de la foto del arranque, cruzadas en cada reparto con las claves vigentes: una clave retirada o vencida en el
  // rato deja de contar, y una máquina que recién conectó después del arranque no entra)
  const arranque = ahora();
  const recientesDesde = () => new Set(llaves.recientes ? llaves.recientes(arranque - P.estabaMs) : []);
  const alArrancar = recientesDesde();
  const estaban = () => { const vigentes = recientesDesde(); return [...alArrancar].filter((id) => vigentes.has(id)); };
  const reconectandoAhora = () => ahora() - arranque < P.reconectandoMs;
  const visibilidadAhora = () => {
    const site = (fuentes.config() || {}).site;
    return (site && site.offices && site.offices.visibility) || 'maintainers';
  };

  /** Lo que un navegador recibe de una oficina: las marcas y de quién es, sólo para quien mantiene. */
  function oficinaPara(id, o, mantiene, reglas) {
    const marcas = [];
    if (mantiene && llaves.copiada(id)) marcas.push('clave_copiada');
    if (mantiene && o.masNueva) marcas.push('mas_nueva');
    return { id, foto: o.foto, conectada: maquinas.has(id) && o.sinConexionDesde === null, sinConexionDesde: o.sinConexionDesde, fotoDesde: o.fotoVieja ? o.fotoEn : null, marcas, ...(mantiene ? { person: reglas.maquina(id).person || null } : {}) };
  }

  function mandar(nav, msg) {
    if (nav.ws.readyState !== nav.ws.OPEN) return;
    if (nav.ws.bufferedAmount > T.bufferNavegadorBytes) { log('oficinas: un navegador no lee lo que le llega: se corta'); nav.ws.terminate(); return; }
    nav.ws.send(JSON.stringify(msg));
  }

  /** El reparto: a cada navegador, lo que puede ver y cambió, y lo que dejó de poder ver. */
  function repartir(forzado = false) {
    if (!huboCambios && !forzado) return;
    huboCambios = false;
    if (!navegadores.size) return;
    const reglas = reglasAhora();
    const perilla = visibilidadAhora();
    // las que estaban antes del reinicio y todavía no volvieron, mientras dura el rato (ni de baja, ni desconfirmadas)
    const volviendo = reconectandoAhora() ? estaban().filter((id) => !oficinas.has(id) && !llaves.deBajaSegun(id, reglas) && !desconfirmada(reglas, id)) : [];
    for (const nav of navegadores) {
      const ve = access.oficinasQueVe(nav.quien, reglas, perilla);
      const mantiene = nav.quien.rol === 'maintainer';
      const cambiadas = [];
      const fuera = [];
      const visibles = new Set();
      for (const [id, o] of oficinas) {
        if (ve(id)) {
          visibles.add(id);
          const firma = `${o.version}|${o.sinConexionDesde}|${o.fotoVieja}|${maquinas.has(id)}|${mantiene}|${mantiene && llaves.copiada(id)}|${mantiene ? reglas.maquina(id).person : ''}`;
          if (nav.vistas.get(id) !== firma) { nav.vistas.set(id, firma); cambiadas.push(oficinaPara(id, o, mantiene, reglas)); }
        }
      }
      for (const id of volviendo) {
        if (!ve(id)) continue;
        visibles.add(id);
        if (nav.vistas.get(id) !== 'reconectando') { nav.vistas.set(id, 'reconectando'); cambiadas.push({ id, reconectando: true, conectada: false, marcas: [], ...(mantiene ? { person: reglas.maquina(id).person || null } : {}) }); }
      }
      for (const id of nav.vistas.keys()) {
        if (!visibles.has(id)) { nav.vistas.delete(id); fuera.push(id); }
      }
      if (nav.entera) { nav.entera = false; mandar(nav, { type: 'oficinas', entera: true, oficinas: cambiadas, fuera: [] }); continue; }
      if (cambiadas.length || fuera.length) mandar(nav, { type: 'oficinas', oficinas: cambiadas, fuera });
    }
    repartirTablero(perilla);
  }

  // ── El tablero compartido (historia 8.342): se lee del disco al empezar y en cada cambio, se arma una vez por cambio
  // (del tablero, de lo que reclaman las oficinas o del minuto) y va en su propio mensaje, a quien lo puede ver
  let tablero = null;
  let leido = null;
  let tableroVersion = 0;
  let armado = { firma: null, vista: null };
  // cada relectura lleva su número: la que termina después de una más nueva no cuenta. Un disco que no se pudo leer no
  // pisa el último tablero leído (ya lo anotó la lectura): Oficinas sigue con ese hasta la próxima que salga bien
  let lectura = 0;
  function releerTablero() {
    if (!tablero) return;
    const esta = ++lectura;
    Promise.resolve().then(() => tablero.vista()).then((v) => {
      if (esta !== lectura) return;
      if (v && v.estado === 'ilegible' && leido && leido.estado === 'cargado') return;
      leido = v; tableroVersion += 1; huboCambios = true;
    }, (e) => log(`oficinas: no pude leer el tablero (${e && e.message ? e.message : e})`));
  }
  function usarTablero(t) {
    tablero = t || null;
    if (tablero && typeof tablero.alCambiar === 'function') tablero.alCambiar(releerTablero);
    // la versión del arnés de cada oficina va con la lectura del tablero: `board.js check` nombra las máquinas con un
    // arnés de antes del modo compartido, que siguen mandando sus filas en la foto (T-718)
    if (tablero && typeof tablero.conArneses === 'function') tablero.conArneses(arnesesDeLasOficinas);
    releerTablero();
  }
  /**
   * `[{ maquina, version, conectada }]` de las oficinas con foto que ve la persona de la clave que pide (`pide.persona`),
   * con la misma regla que la página de oficinas (`site.offices.visibility`); por nombre. `version` es null si la foto no
   * la dice.
   */
  function arnesesDeLasOficinas(pide) {
    const reglas = reglasAhora();
    const quien = pide && typeof pide.persona === 'string' && pide.persona ? quienEs({ email: pide.persona }) : { rol: 'none' };
    const ve = access.oficinasQueVe(quien, reglas, visibilidadAhora());
    return [...oficinas].filter(([maquina]) => ve(maquina)).map(([maquina, o]) => {
      const v = o.foto && o.foto.meta && typeof o.foto.meta.arnes === 'string' ? o.foto.meta.arnes : null;
      return { maquina, version: v, conectada: maquinas.has(maquina) && o.sinConexionDesde === null };
    }).sort((a, b) => (a.maquina < b.maquina ? -1 : a.maquina > b.maquina ? 1 : 0));
  }
  function repartirTablero(perilla) {
    if (!tablero || !leido) return;
    const fotos = [...oficinas.values()].map((o) => o.foto);
    const reclamadas = [...new Set(fotos.flatMap((foto) => ((foto && foto.kanban && foto.kanban.columnas) || []).flatMap((c) => ((c && c.tarjetas) || []).flatMap((x) => TABLES.cardNumbers(x && x.numero)))))].sort();
    const firma = `${tableroVersion}|${reclamadas.join(',')}|${Math.floor(ahora() / 60000)}`;
    if (armado.firma !== firma) {
      try { armado = { firma, vista: vistaDelTablero(leido, fotos, { nowMs: ahora() }) }; } catch (e) { log(`oficinas: no pude armar el tablero (${e.message})`); return; }
    }
    for (const nav of navegadores) {
      if (!veElTablero(nav.quien, perilla)) {
        if (nav.tableroFirma) { nav.tableroFirma = null; mandar(nav, { type: 'tablero', tablero: null }); }
        continue;
      }
      if (nav.tableroFirma === armado.firma) continue;
      nav.tableroFirma = armado.firma;
      mandar(nav, { type: 'tablero', tablero: armado.vista });
    }
  }

  /** Una sesión vence igual con el sitio frenado: la configuración hace falta sólo para saber qué rol tiene. */
  function revisarNavegadores(disponible) {
    for (const nav of navegadores) {
      const ses = sesionDe(nav.cookies);
      if (!ses) { cerrar(nav.ws, CLOSE.pending, 'la sesión venció'); continue; }
      if (!disponible) continue;
      const quien = quienEs(ses);
      if (quien.rol === 'none') { cerrar(nav.ws, CLOSE.revoked, 'la cuenta salió de la lista'); continue; }
      nav.quien = quien;
    }
  }

  function revisarMaquinas(disponible) {
    const reglas = disponible ? reglasAhora() : null;
    const t = ahora();
    for (const [id, conn] of maquinas) {
      if (disponible && llaves.deBajaSegun(id, reglas)) { cerrar(conn.ws, CLOSE.revoked, 'de baja'); oficinas.delete(id); huboCambios = true; continue; }
      if (disponible && desconfirmada(reglas, id)) { cerrar(conn.ws, CLOSE.revoked, 'desconfirmada'); oficinas.delete(id); huboCambios = true; continue; }
      // su clave venció mientras estaba abierta: lo que llega por una conexión abierta no vuelve a mirarla
      const clave = llaves.clave(conn.fingerprint);
      if (disponible && (!clave || clave.estado !== 'aprobada')) { cerrar(conn.ws, CLOSE.unknown, 'la clave venció'); continue; }
      // la foto queda: la máquina vuelve en segundos y la oficina no parpadea
      if (conn.vence && t >= conn.vence) { log(`oficinas: el sitio renueva la conexión de ${id}`); cerrar(conn.ws, CIERRE_RENOVAR, 'renovar la conexión'); continue; }
      const callada = t - conn.ultimoLatido >= P.sinLatidoMs;
      // sin foto no hay oficina que marcar: una conexión muda ocuparía su lugar para siempre
      if (callada && !oficinas.has(id)) {
        maquinas.delete(id);
        llaves.anotarConexion(id, false);
        cortar(conn.ws);
        log(`oficinas: ${id} sin conexión`);
        continue;
      }
      if (disponible && !callada) llaves.tocar(conn.fingerprint);
    }
    for (const [id, o] of oficinas) {
      // también la de una máquina que ya se había desconectado: su última foto no sigue a la vista
      if (disponible && !maquinas.has(id) && (desconfirmada(reglas, id) || llaves.deBajaSegun(id, reglas))) { oficinas.delete(id); huboCambios = true; continue; }
      if (o.sinConexionDesde === null && t - o.ultimoLatido >= P.sinLatidoMs) {
        o.sinConexionDesde = o.ultimoLatido;
        huboCambios = true;
        const conn = maquinas.get(id);
        if (conn) { maquinas.delete(id); llaves.anotarConexion(id, false); cortar(conn.ws); }
        log(`oficinas: ${id} sin conexión`);
      } else if (o.sinConexionDesde !== null && t - o.sinConexionDesde >= P.fotoMs) {
        oficinas.delete(id);
        huboCambios = true;
      }
    }
  }

  /** La revisión de las conexiones abiertas. Una conexión queda abierta horas: la regla se aplica igual que en cada pedido. */
  function revisar() {
    const disponible = !noDisponible();
    // un paso que falla no se lleva a los otros: el corte de una sesión vencida no depende de las claves
    const paso = (que, fn) => { try { fn(); } catch (e) { log(`oficinas: la revisión de ${que} falló (${e.message})`); } };
    if (disponible) {
      paso('las claves', () => {
        llaves.vencer(reglasAhora());
        llaves.emparejar({ huellas: fuentes.huellas ? fuentes.huellas() : null, reglas: reglasAhora(), conBuzon: conBuzon() });
      });
      // una máquina que espera su huella no espera la pasada entera del buzón: se piden sólo las huellas, sin esperar la
      // respuesta (la revisión también corta las conexiones vencidas y no puede quedar colgada de la red)
      paso('las huellas', () => {
        if (typeof fuentes.leerHuellasAPedido !== 'function' || !conBuzon()) return;
        const ctx = { huellas: fuentes.huellas ? fuentes.huellas() : null, reglas: reglasAhora(), conBuzon: true };
        if (!llaves.vista(ctx).pedidos.some((p) => p.situacion === 'esperando_huella')) return;
        Promise.resolve(fuentes.leerHuellasAPedido()).then((r) => {
          // lo leído se empareja ya, sin esperar la próxima revisión
          if (r && r.leido) paso('las claves', () => llaves.emparejar({ huellas: fuentes.huellas(), reglas: reglasAhora(), conBuzon: conBuzon() }));
        }, (e) => log(`oficinas: la lectura de huellas a pedido falló (${e && e.message ? e.message : e})`));
      });
    }
    paso('los navegadores', () => revisarNavegadores(disponible));
    paso('las máquinas', () => revisarMaquinas(disponible));
    repartir(true);
  }
  const conBuzon = () => { const site = (fuentes.config() || {}).site; return Boolean(site && site.mailbox); };

  const relojReparto = setInterval(() => { try { repartir(); } catch (e) { log(`oficinas: el reparto falló (${e.message})`); } }, P.repartoMs);
  const relojRevision = setInterval(() => { try { revisar(); } catch (e) { log(`oficinas: la revisión falló (${e.message})`); } }, P.revisionMs);
  const relojLatido = setInterval(() => { try { for (const nav of navegadores) mandar(nav, { type: 'latido' }); } catch (e) { log(`oficinas: el latido falló (${e.message})`); } }, P.latidoNavegadorMs);
  relojReparto.unref();
  relojRevision.unref();
  relojLatido.unref();
  // una baja o una aprobación desde Configuración no espera a la revisión
  llaves.alCambiar(() => {
    const reglas = reglasAhora();
    for (const [id, conn] of maquinas) if (llaves.deBajaSegun(id, reglas)) cerrar(conn.ws, CLOSE.revoked, 'de baja');
    // una clave retirada se corta en el acto, y su última foto no sigue a la vista: pudo mandarla quien la robó
    for (const [id, conn] of maquinas) {
      const clave = llaves.clave(conn.fingerprint);
      if (!clave || clave.estado !== 'aprobada') { cerrar(conn.ws, CLOSE.unknown, 'la clave ya no vale'); oficinas.delete(id); }
    }
    // la oficina de una máquina de baja no sigue a la vista con su última foto
    for (const id of oficinas.keys()) if (llaves.deBajaSegun(id, reglas)) oficinas.delete(id);
    huboCambios = true;
  });

  function soltarSinAutenticar(conn) {
    sinAutenticar.delete(conn);
    if (conn.reloj) { clearTimeout(conn.reloj); conn.reloj = null; }
  }

  function autenticar(conn, msg) {
    const { publicKey, fingerprint, signature } = msg;
    if (typeof publicKey !== 'string' || typeof signature !== 'string') return cerrar(conn.ws, CLOSE.policy, 'sin firma');
    const huella = fingerprintOf(publicKey);
    if (fingerprint !== huella) return cerrar(conn.ws, CLOSE.policy, 'la huella no coincide');
    let valida = false;
    try {
      const x = Buffer.from(publicKey, 'base64').toString('base64url');
      const clave = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });
      valida = crypto.verify(null, Buffer.from(signedText(cfg.publicUrl, conn.nonce)), clave, Buffer.from(signature, 'base64'));
    } catch { valida = false; }
    if (!valida) return cerrar(conn.ws, CLOSE.policy, 'la firma no vale');
    if (noDisponible()) return cerrar(conn.ws, CIERRE_PROBA_DESPUES, 'el sitio está cargando');
    const reglas = reglasAhora();
    const r = llaves.alConectar(huella, (maquina) => !desconfirmada(reglas, maquina) && !llaves.deBajaSegun(maquina, reglas));
    if (r.codigo !== null) return cerrar(conn.ws, r.codigo, 'sin oficina');
    const id = r.clave.maquina;
    const previa = maquinas.get(id);
    if (!previa && maquinas.size >= T.maquinas) { log(`oficinas: llegó al tope de ${T.maquinas} máquinas: ${id} no entra`); return cerrar(conn.ws, CIERRE_PROBA_DESPUES, 'tope de máquinas'); }
    if (previa) {
      log(`oficinas: una conexión nueva desplazó a la anterior de ${id}`);
      maquinas.delete(id);
      cerrar(previa.ws, CLOSE.displaced, 'otra conexión con la misma clave');
      llaves.anotarDesplazamiento(id);
    }
    soltarSinAutenticar(conn);
    conn.autenticada = true;
    conn.id = id;
    conn.fingerprint = huella;
    conn.ultimoLatido = ahora();
    conn.desde = conn.ultimoLatido;
    // con algo de azar (hasta un quinto antes), para que las máquinas que conectaron juntas no vuelvan juntas
    conn.vence = P.vidaMaquinaMs > 0 ? conn.ultimoLatido + Math.round(P.vidaMaquinaMs * (1 - 0.2 * azar())) : null;
    maquinas.set(id, conn);
    llaves.anotarConexion(id, true);
    const o = oficinas.get(id);
    if (o) { o.ultimoLatido = ahora(); o.sinConexionDesde = null; huboCambios = true; }
    // lo que este sitio entiende además de la foto: una máquina manda la conversación sólo si lo lee acá
    conn.ws.send(JSON.stringify({ type: 'ack', puede: CAPABILITIES }));
    log(`oficinas: ${id} conectó`);
    return undefined;
  }

  function latido(conn) {
    conn.ultimoLatido = ahora();
    const o = oficinas.get(conn.id);
    if (o) {
      o.ultimoLatido = conn.ultimoLatido;
      if (o.sinConexionDesde !== null) { o.sinConexionDesde = null; huboCambios = true; }
    }
  }

  function recibirFoto(conn, data) {
    const r = limpiarFoto(data);
    if (!r.ok) { log(`oficinas: ${conn.id} mandó una foto con una forma que no corresponde: se cierra`); return cerrar(conn.ws, CLOSE.policy, 'forma mala'); }
    const previa = oficinas.get(conn.id);
    const masNueva = r.desconocidos.length > 0;
    llaves.anotarMasNueva(conn.id, masNueva);
    if (masNueva && !(previa && previa.anotada)) log(`oficinas: ${conn.id} es más nueva que el sitio: se ignora lo que el sitio no conoce (${r.desconocidos.slice(0, 5).join(', ')})`);
    version += 1;
    // la conversación de una sesión que salió de la foto se va con ella
    const charlas = previa && previa.charlas ? previa.charlas : new Map();
    const nombres = nombresDe(r.foto);
    for (const s of charlas.keys()) if (!nombres.has(s)) charlas.delete(s);
    oficinas.set(conn.id, { foto: r.foto, version, ultimoLatido: ahora(), fotoEn: ahora(), fotoVieja: false, sinConexionDesde: null, masNueva, anotada: Boolean(previa && previa.anotada) || masNueva, charlas, charlasLlenas: Boolean(previa && previa.charlasLlenas) });
    huboCambios = true;
    return undefined;
  }

  /** La conversación de una sesión de la oficina de esa clave: sólo en memoria, y sólo de una sesión que está en su foto. */
  function recibirCharla(conn, msg) {
    const r = typeof msg.sesion === 'string' && msg.sesion.length <= TEXT_MAX ? limpiarCharla(msg.datos) : { ok: false };
    if (!r.ok) { log(`oficinas: ${conn.id} mandó una conversación con una forma que no corresponde: se cierra`); return cerrar(conn.ws, CLOSE.policy, 'forma mala'); }
    const o = oficinas.get(conn.id);
    // antes de su primera foto, o de una sesión que no está en ella, no se guarda: no hay dónde mostrarla
    if (!o || !nombresDe(o.foto).has(msg.sesion)) return undefined;
    // con el tope de la oficina lleno, la nueva no se guarda y queda anotado una vez; la de una sesión ya guardada se reemplaza
    const bytes = Buffer.byteLength(JSON.stringify(r.datos));
    let otras = 0;
    let total = bytes;
    for (const [s, c] of o.charlas) if (s !== msg.sesion) { otras += 1; total += c.bytes; }
    if (otras >= T.charlasPorOficina || total > T.bytesCharlasPorOficina) {
      if (!o.charlasLlenas) { o.charlasLlenas = true; log(`oficinas: ${conn.id} llenó su tope de conversaciones (${T.charlasPorOficina} o ${T.bytesCharlasPorOficina} bytes): la nueva no se guarda`); }
      return undefined;
    }
    o.charlas.set(msg.sesion, { datos: r.datos, bytes });
    return undefined;
  }

  /**
   * Lo asignado a la persona de una máquina, leído con su propio token. Se guarda sólo en memoria, por
   * máquina, con la persona confirmada de esa máquina AHORA: la persona sale de la clave que firmó, nunca del mensaje. Una
   * máquina sin persona confirmada, oculta o dada de baja no guarda nada. Al registro van la máquina, la cuenta y el
   * estado, nunca un título.
   */
  function recibirAsignados(conn, msg) {
    const r = limpiarAsignados(msg.datos);
    if (!r.ok) { log(`oficinas: ${conn.id} mandó lo asignado con una forma que no corresponde: se cierra`); return cerrar(conn.ws, CLOSE.policy, 'forma mala'); }
    const reglas = reglasAhora();
    const m = reglas.maquina(conn.id);
    if (oculta(reglas, conn.id) || m.estado !== 'confirmada' || !m.person || llaves.deBajaSegun(conn.id, reglas)) {
      log(`oficinas: asignados de ${conn.id} sin una persona confirmada: no se guarda`);
      return undefined;
    }
    const t = ahora();
    const previa = asignadas.get(conn.id);
    // al arrancar, la oficina manda la última lista que guardó y enseguida la recién leída: una vieja no tapa a la nueva
    const leidaRecien = (a) => t - Date.parse(a.listas[0].datos.medido_en) < ASIGNADOS_CADA_MS;
    if (previa && t - previa.recibido < ASIGNADOS_CADA_MS && leidaRecien(previa)) {
      if (!previa.avisado) { previa.avisado = true; log(`oficinas: asignados de ${conn.id}: llegó más de uno en 30 s; se descartan hasta que pase el plazo`); }
      return undefined;
    }
    const { otras = [], ...principal } = r.datos;
    const persona = String(m.person).trim().toLowerCase();
    const buenaDe = (l) => (l.datos.estado === 'medido' ? l.datos : l.buena);
    const antes = previa && previa.persona === persona ? previa.listas.map(buenaDe) : [];
    const listas = [principal, ...otras].map((datos) => {
      // una hora del futuro (un reloj adelantado) no puede hacerla ganarle a la noche: se baja a la de recepción
      const medido = Date.parse(datos.medido_en);
      datos.medido_en = new Date(Number.isFinite(medido) && medido <= t ? medido : t).toISOString();
      // una lectura que falló no borra la última buena de la misma herramienta, la misma máquina y la misma persona: se
      // guardan las dos, y la página muestra la buena con la línea de la falla. Se busca por la herramienta y no por el
      // lugar, que cambia si la organización elige otra; una principal que no se pudo elegir guarda la de la que era
      const deLaQueEra = antes[0] && !otras.some((o) => o.plataforma === antes[0].plataforma) ? antes[0] : null;
      const suya = datos.plataforma ? antes.find((b) => b && b.plataforma === datos.plataforma) || null : deLaQueEra;
      return { datos, buena: datos.estado === 'medido' ? null : suya };
    });
    asignadas.set(conn.id, { persona, listas, recibido: t, avisado: false });
    const cuantos = ({ datos }) => { const n = Array.isArray(datos.pedidos) ? datos.pedidos.length : 0; return `${n} ${n === 1 ? 'pedido' : 'pedidos'}, ${datos.estado}`; };
    log(`oficinas: asignados de ${conn.id}: ${listas.map(cuantos).join('; de otra herramienta, ')}`);
    if (r.malas) log(`oficinas: asignados de ${conn.id}: ${r.malas} de otra herramienta con una forma que no corresponde: se ignora`);
    return undefined;
  }

  /**
   * Las listas en vivo de quien pide, una por herramienta de cada máquina: sólo para una persona, y sólo de una máquina que hoy sigue
   * confirmada a esa misma persona (con la configuración de ahora) y que era suya cuando la mandó. Una máquina que pasó a
   * otra persona no le muestra la lista vieja a nadie. Las que no son de la herramienta del equipo llevan `deMas`.
   */
  const asignadosDe = (quien) => (quien && quien.rol === 'person' ? listasDe(quien) : []);

  /**
   * Para los turnos (work-store.js): `{ person, lists }`, el primer correo de esa persona y sus listas buenas, una o más por
   * herramienta, cada una con la hora en que se leyó. También las de quien mantiene el sitio, que trabaja sus tarjetas.
   */
  function cardListsOf(persona) {
    const quien = quienEs({ email: persona });
    return { person: quien.email, lists: listasDe(quien).filter((l) => l.estado === 'medido') };
  }

  function listasDe(quien) {
    const reglas = reglasAhora();
    const suyos = new Set((Array.isArray(quien.correos) && quien.correos.length ? quien.correos : [quien.email]).map((x) => String(x || '').trim().toLowerCase()));
    const out = [];
    for (const [id, a] of asignadas) {
      if (oculta(reglas, id) || llaves.deBajaSegun(id, reglas)) continue;
      const m = reglas.maquina(id);
      const persona = m && m.person ? String(m.person).trim().toLowerCase() : null;
      if (m.estado !== 'confirmada' || !persona || persona !== a.persona || !suyos.has(persona)) continue;
      for (const [i, { buena, datos }] of a.listas.entries()) out.push(...[buena, datos].filter(Boolean).map((l) => ({ ...JSON.parse(JSON.stringify(l)), ...(i ? { deMas: true } : {}) })));
    }
    return out;
  }

  /** Lo que ve quien pide de la conversación de una sesión, o null: no la ve, o no existe (para quien pide es lo mismo). */
  function conversacion(quien, id, sesion) {
    if (!quien || !quien.rol || quien.rol === 'none') return null;
    const o = oficinas.get(id);
    if (!o || !o.charlas || !access.oficinasQueVe(quien, reglasAhora(), visibilidadAhora())(id)) return null;
    const c = o.charlas.get(sesion);
    return c ? c.datos : null;
  }

  function alMensajeDeMaquina(conn, raw) {
    // lo que llega después del cierre, o a una conexión desplazada, no cuenta: una foto en vuelo resucitaría una oficina dada de baja
    if (conn.ws.readyState !== conn.ws.OPEN) return undefined;
    if (conn.autenticada && maquinas.get(conn.id) !== conn) return undefined;
    const tamano = raw.length;
    if (!conn.autenticada && tamano > T.bytesSinAutenticar) return cerrar(conn.ws, CIERRE_MUY_GRANDE, 'demasiado grande antes de firmar');
    const t = ahora();
    conn.mensajes = conn.mensajes.filter((x) => t - x < 1000);
    conn.mensajes.push(t);
    if (conn.mensajes.length > T.mensajesPorSegundo) { log(`oficinas: ${conn.id || 'una conexión'} pasó de ${T.mensajesPorSegundo} mensajes por segundo: se cierra`); return cerrar(conn.ws, CLOSE.policy, 'demasiados mensajes'); }
    let msg = null;
    try { msg = JSON.parse(String(raw)); } catch { /* abajo: sin tipo */ }
    const tipo = msg && typeof msg === 'object' && !Array.isArray(msg) ? msg.type : undefined;
    if (!MESSAGES.toSite.includes(tipo)) { log(`oficinas: ${conn.id || 'una conexión'} mandó un mensaje de un tipo raro: se cierra`); return cerrar(conn.ws, CLOSE.policy, 'tipo raro'); }
    if (!conn.autenticada) {
      if (tipo !== 'auth' || conn.firmo) return cerrar(conn.ws, CLOSE.policy, 'primero la firma');
      conn.firmo = true;
      return autenticar(conn, msg);
    }
    if (tipo === 'auth') return cerrar(conn.ws, CLOSE.policy, 'ya firmó');
    latido(conn);
    if (tipo === 'ping') { fotoRetenida(conn.id, msg.retenida); conn.ws.send(JSON.stringify({ type: 'pong' })); return undefined; }
    if (tipo === 'charla') return recibirCharla(conn, msg);
    if (tipo === 'asignados') return recibirAsignados(conn, msg);
    return recibirFoto(conn, msg.data);
  }

  /**
   * El latido de una máquina dice si tiene una foto que no pudo mandar (`retenida`, desde cuándo): una oficina quieta no
   * manda fotos, así que sin esto la que muestra el sitio no se distingue de una vieja. Con eso, la oficina dice de cuándo
   * es la que se ve; la próxima foto que llega, o un latido sin el dato, la saca.
   */
  function fotoRetenida(id, retenida) {
    const o = oficinas.get(id);
    if (!o) return;
    const vieja = Number.isFinite(retenida);
    if (vieja === Boolean(o.fotoVieja)) return;
    o.fotoVieja = vieja;
    huboCambios = true;
    if (vieja) log(`oficinas: ${id} tiene una foto que no pudo mandar: el sitio muestra la de antes`);
  }

  /** Lugar para una conexión sin autenticar. false: esa dirección ya tiene las suyas. */
  function hacerLugar(direccion) {
    const deEsa = [...sinAutenticar].filter((c) => c.direccion === direccion).length;
    if (deEsa >= T.sinAutenticarPorDireccion) return false;
    if (sinAutenticar.size >= T.sinAutenticarTotal) {
      log(`oficinas: llegó al tope de ${T.sinAutenticarTotal} conexiones sin autenticar: se corta la más vieja`);
      const vieja = sinAutenticar.values().next().value;
      soltarSinAutenticar(vieja);
      vieja.ws.terminate();
    }
    return true;
  }

  /**
   * Una conexión de máquina terminó: `ms` es cuánto duró, o null si la cortó el sitio (eso rompe la racha). Varios cortes
   * seguidos de la misma duración son un intermediario que corta las conexiones largas, no la red: la máquina reconecta
   * y la oficina queda unos segundos sin datos en cada vuelta.
   */
  function anotarCorte(id, ms) {
    const r = ritmos.get(id) || { duraciones: [], avisado: -Infinity };
    ritmos.set(id, r);
    if (ms === null || ms < RITMO.minimoMs || ms > RITMO.maximoMs) { r.duraciones = []; return; }
    r.duraciones = [...r.duraciones, ms].slice(-RITMO.cortes);
    if (r.duraciones.length < RITMO.cortes) return;
    const mayor = Math.max(...r.duraciones);
    if (mayor - Math.min(...r.duraciones) > mayor * RITMO.tolerancia) return;
    if (ahora() - r.avisado < RITMO.avisoCadaMs) return;
    r.avisado = ahora();
    const promedio = Math.round(r.duraciones.reduce((a, b) => a + b, 0) / r.duraciones.length / 1000);
    log(`oficinas: ⚠️ ${id} reconecta cada ~${promedio} s: algo entre la máquina y el sitio corta las conexiones largas y la oficina queda sin datos en cada corte (en Cloud Run, el plazo del servicio: --timeout=3600)`);
  }

  function abrirMaquina(ws, req) {
    if (noDisponible()) return cerrar(ws, CIERRE_PROBA_DESPUES, 'el sitio está cargando');
    const direccion = direccionDe(req, cfg.trustProxy);
    if (!hacerLugar(direccion)) { ws.terminate(); return undefined; }
    const conn = { ws, direccion, nonce: crypto.randomBytes(NONCE_BYTES).toString('base64'), autenticada: false, firmo: false, mensajes: [], reloj: null };
    sinAutenticar.add(conn);
    conn.reloj = setTimeout(() => { soltarSinAutenticar(conn); cerrar(ws, CLOSE.policy, 'sin firma a tiempo'); }, P.saludoMs);
    conn.reloj.unref();
    ws.on('message', (raw) => { try { alMensajeDeMaquina(conn, raw); } catch (e) { log(`oficinas: un mensaje de máquina falló (${e.message})`); cerrar(ws, 1011, 'error del sitio'); } });
    ws.on('close', () => {
      soltarSinAutenticar(conn);
      if (conn.autenticada) anotarCorte(conn.id, cortoElSitio.has(ws) ? null : ahora() - conn.desde);
      if (conn.id && maquinas.get(conn.id) === conn) { maquinas.delete(conn.id); llaves.anotarConexion(conn.id, false); huboCambios = true; }
    });
    ws.send(JSON.stringify({ type: 'challenge', nonce: conn.nonce }));
    return undefined;
  }

  /**
   * Un navegador que no entró. Un cierre espera que el otro lado lo conteste hasta 30 s: quien no contesta juntaría conexiones
   * sin haber iniciado sesión. Por eso cada dirección tiene su tope de cierres esperando, y el cierre un plazo corto.
   */
  function rechazarNavegador(ws, req, codigo, motivo) {
    const direccion = direccionDe(req, cfg.trustProxy);
    const deEsa = cerrandoPorDireccion.get(direccion) || 0;
    if (deEsa >= T.sinAutenticarPorDireccion || cerrandoTotal >= T.sinAutenticarTotal) { ws.terminate(); return undefined; }
    cerrandoPorDireccion.set(direccion, deEsa + 1);
    cerrandoTotal += 1;
    const plazo = setTimeout(() => ws.terminate(), P.cierreMs);
    plazo.unref();
    ws.once('close', () => {
      clearTimeout(plazo);
      cerrandoTotal -= 1;
      const quedan = cerrandoPorDireccion.get(direccion) - 1;
      if (quedan > 0) cerrandoPorDireccion.set(direccion, quedan);
      else cerrandoPorDireccion.delete(direccion);
    });
    return cerrar(ws, codigo, motivo);
  }

  function abrirNavegador(ws, req) {
    if (noDisponible()) return rechazarNavegador(ws, req, CIERRE_PROBA_DESPUES, 'el sitio está cargando');
    const cookies = session.leerCookies(req.headers.cookie);
    const ses = req.headers.origin === cfg.publicUrl ? sesionDe(cookies) : null;
    if (!ses) return rechazarNavegador(ws, req, CLOSE.pending, 'sin sesión');
    const quien = quienEs(ses);
    if (quien.rol === 'none') return cerrar(ws, CLOSE.revoked, 'sin rol');
    if (navegadores.size >= T.navegadoresTotal) { log(`oficinas: llegó al tope de ${T.navegadoresTotal} navegadores`); return cerrar(ws, CIERRE_PROBA_DESPUES, 'tope de navegadores'); }
    if ([...navegadores].filter((n) => n.quien.email === quien.email).length >= T.navegadoresPorCuenta) return cerrar(ws, CLOSE.policy, 'tope de navegadores de la cuenta');
    const nav = { ws, cookies, quien, vistas: new Map(), entera: true };
    navegadores.add(nav);
    ws.on('close', () => navegadores.delete(nav));
    // lo que un navegador manda no se lee: la página no le da órdenes al sitio
    ws.on('message', () => {});
    huboCambios = true;
    repartir(true);
    return undefined;
  }

  /** El `upgrade` del servidor. Sólo las dos puertas: otra ruta se corta. */
  function alUpgrade(req, socket, head) {
    let ruta = null;
    try { ruta = new URL(req.url, 'http://sitio.invalid').pathname; } catch { /* abajo */ }
    if (ruta !== '/live/machine' && ruta !== '/live/offices') { socket.destroy(); return; }
    puerta.handleUpgrade(req, socket, head, (ws) => {
      // antes que cualquier cierre: un cuadro inválido en una conexión que se está cerrando emite un error, y sin quien lo
      // reciba tumba el proceso del sitio
      ws.on('error', (e) => log(`oficinas: una conexión de ${ruta} falló (${e.code || 'sin código'})`));
      // los cuadros de control no pasan por el tope de mensajes: uno suelto (un intermediario) no molesta, una lluvia se corta
      let desde = 0;
      let cuenta = 0;
      const contarControl = () => {
        const t = Date.now();
        if (t - desde >= 1000) { desde = t; cuenta = 0; }
        cuenta += 1;
        if (cuenta <= T.mensajesPorSegundo) return;
        // lo que ya llegó se sigue procesando después del corte: se deja de escuchar, para avisar y cortar una sola vez
        ws.off('ping', contarControl);
        ws.off('pong', contarControl);
        log(`oficinas: una conexión de ${ruta} pasó de ${T.mensajesPorSegundo} cuadros de control por segundo: se corta`);
        ws.terminate();
      };
      ws.on('ping', contarControl);
      ws.on('pong', contarControl);
      try { (ruta === '/live/machine' ? abrirMaquina : abrirNavegador)(ws, req); }
      catch (e) { log(`oficinas: abrir una conexión de ${ruta} falló (${e.message})`); ws.terminate(); }
    });
  }

  /**
   * Quién pide al tablero compartido (`/live/board`, historia 8.340), con las reglas de `autenticar` y en su orden, sin
   * renovar el plazo de la clave: `{ maquina, persona }`, o `{ status, motivo }` (401: no se sabe quién es; 403: se sabe
   * y no puede; 503: el sitio todavía no puede saberlo). Además exige persona confirmada.
   */
  function permisoDelTablero(huella) {
    if (noDisponible()) return { status: 503, motivo: 'el sitio está cargando' };
    const reglas = reglasAhora();
    if (reglas.quienEsQuienMedido === false) return { status: 503, motivo: 'el sitio todavía no sabe quién es quién' };
    const r = llaves.permiso(huella, (maquina) => !desconfirmada(reglas, maquina) && !llaves.deBajaSegun(maquina, reglas));
    if (r.codigo === CLOSE.unknown) return { status: 401, motivo: 'clave desconocida o vencida' };
    if (r.codigo === CLOSE.pending) return { status: 403, motivo: 'clave pendiente de aprobar' };
    if (r.codigo !== null) return { status: 403, motivo: 'clave rechazada, o máquina de baja, oculta o sin confirmar' };
    const maquina = r.clave.maquina;
    const conf = maquina ? reglas.maquina(maquina) : null;
    if (!conf || conf.estado !== 'confirmada' || !conf.person) return { status: 403, motivo: 'la máquina no tiene persona confirmada' };
    return { maquina, persona: conf.person, publicKey: r.clave.publicKey };
  }

  return {
    alUpgrade, revisar, repartir, conversacion, asignadosDe, cardListsOf, permisoDelTablero, usarTablero, releerTablero, tableroLeido: () => leido,
    oficina: (id) => oficinas.get(id) || null,
    conectada: (id) => maquinas.has(id),
    /**
     * Lo que declaran las sesiones de las otras máquinas conectadas (T-2097), de su última foto: `[{ maquina, sesiones:
     * [{ sesion, archivos }] }]`, sin la de la clave que pide (`pide.maquina`) y sólo de las oficinas que ve su persona
     * (`pide.persona`), con la misma regla que la página de oficinas. Son rutas `<repo>/<ruta>` y nombres de sesión, que
     * ya pasaron por la lista de campos de la foto. Una máquina desconectada no cuenta: no se sabe qué tiene ahora.
     */
    archivosDeOtras(pide) {
      const quien = pide && typeof pide.persona === 'string' && pide.persona ? quienEs({ email: pide.persona }) : { rol: 'none' };
      const ve = access.oficinasQueVe(quien, reglasAhora(), visibilidadAhora());
      const out = [];
      for (const [id, o] of oficinas) {
        if (id === (pide && pide.maquina) || !ve(id) || !maquinas.has(id) || !o || !o.foto || !Array.isArray(o.foto.archivos) || !o.foto.archivos.length) continue;
        out.push({ maquina: id, sesiones: o.foto.archivos });
      }
      return out.sort((a, b) => (a.maquina < b.maquina ? -1 : a.maquina > b.maquina ? 1 : 0));
    },
    /**
     * Al apagarse: cada máquina recibe 1012 («el servicio se reinicia») y abre otra conexión, que una plataforma que drena
     * la instancia vieja ya manda a la nueva. Espera esos cierres hasta `cierreMs`; lo que no contestó se corta.
     */
    async detener() {
      clearInterval(relojReparto);
      clearInterval(relojRevision);
      clearInterval(relojLatido);
      for (const c of sinAutenticar) { if (c.reloj) clearTimeout(c.reloj); c.ws.terminate(); }
      const abiertas = [...maquinas.values()].map((c) => c.ws);
      const cerradas = abiertas.map((ws) => new Promise((resolve) => { ws.once('close', resolve); cerrar(ws, CIERRE_RENOVAR, 'el sitio se reinicia'); }));
      let espera;
      await Promise.race([Promise.all(cerradas), new Promise((resolve) => { espera = setTimeout(resolve, P.cierreMs); })]);
      clearTimeout(espera);
      for (const ws of abiertas) ws.terminate();
      for (const n of navegadores) n.ws.terminate();
      puerta.close();
    },
  };
}

module.exports = { crearCentro, vistaDelTablero, veElTablero, limpiarFoto, limpiarCharla, limpiarAsignados, camposSegun, direccionDe, confianzaDe, vidaMaquinaDe, TOPES, PLAZOS };
