'use strict';
/*
 * views.js — LAS PESTAÑAS DEL SITIO, ARMADAS EN EL SERVIDOR.
 *
 * Reciben el modelo YA FILTRADO por access.js: una vista no decide qué puede ver nadie. Cada pestaña se arma en dos
 * pasos —las filas como datos (`filas*`, `inicioDev`) y el HTML— para que las pruebas lean los números sin raspar HTML.
 *
 * REGLAS DE LA CASA:
 *   · Lee, no mide: sin la fuente, la fila dice «no medido» con su motivo; nunca la recalcula, nunca 0, nunca verde.
 *   · Lista blanca: cantidades, fechas, días, nombres de producto, proyecto y repo, números de PR y de
 *     pedido con su enlace, estados. Nunca texto libre de una fuente (títulos, diagnósticos, mensajes de los frenos):
 *     sources.js no lo copia, y todo pasa por `esc` de common.js.
 *   · Ningún <script> en línea ni nada de afuera: el CSS y el JS del sitio se sirven como archivos.
 *   · Los motivos que se ven son frases fijas de esta casa (una lista cerrada); el motivo crudo va al registro.
 *   · Ningún texto visible se escribe acá: sale de la tabla de texts.js, en el idioma del pedido
 *     (`ctx.idioma`; sin él, castellano). Las funciones de filas reciben `idioma` por el mismo motivo.
 */
const { esc, chip, umbralValido, claveDeProducto } = require('../nightly/dashboard/common.js');
const fichasDelTablero = require('./tabs/cards.js');
const { compare: compararVersiones } = require('../setup/harness/version-order.js');
const { t, TEXTOS } = require('./texts.js');
// los momentos de las páginas, en la hora de quien mira: el texto lleva una marca y layout() la cambia por <time>
const W = require('./when.js');
/** El nombre de una fuente de la noche en un idioma; una fuente que la tabla no conoce sale con su id. */
const nombreDeFuente = (id, idioma) => (Object.prototype.hasOwnProperty.call(TEXTOS, `fuente.${id}`) ? t(idioma, `fuente.${id}`) : id);
const { IDIOMAS, POR_DEFECTO, valido } = require('./language.js');
const { MOTIVOS: MOTIVOS_ULTIMA } = require('./latest-release.js');
// «parada» y la edad en el estado tienen una sola definición, la del tablero nocturno, con los días de sources.json
const { ageCounts } = require('../nightly/projects/state-age.js');

const DIA = 86400000;

const idiomaDe = (x) => valido(x && typeof x === 'object' ? x.idioma : x) || POR_DEFECTO;

/** La hora de una marca, en UTC: «AAAA-MM-DD HH:MM UTC». */
function hora(marca, idioma = POR_DEFECTO) {
  const d = new Date(typeof marca === 'number' ? marca : Date.parse(marca || ''));
  return Number.isFinite(d.getTime()) ? `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC` : t(idioma, 'vista.sinHora');
}

/** Los códigos de estado de la lista cerrada y de los propios de una fuente: su frase vive en la tabla. */
const CODIGOS = ['sin_red', 'sin_permiso', 'credencial_rechazada', 'parcial', 'cargando', 'fuente_vieja', 'sin_configurar', 'sin_foto', 'ilegible',
  'sin_buzon', 'no_corre_banco', 'sin_ayer', 'sin_dato', 'sin_donde_trabaja', 'declarados_inexistentes', 'identidad_sin_asociar', 'no_medido_noche', 'sin_rama', 'falla_git',
  'falla_interna', 'sin_paridad', 'sin_productos', 'paridad_no_medida', 'sin_clon', 'grupo_sin_comparar', 'declaracion_incompleta'];
/** Las frases en un idioma: `{ codigo: frase }`. */
const frasesEn = (idioma) => Object.fromEntries(CODIGOS.map((c) => [c, t(idioma, `frase.${c}`)]));
/** Las de siempre, en castellano (las pruebas y los demás módulos las leen así). */
const FRASES = frasesEn(POR_DEFECTO);
const fraseDeCodigo = (codigo, idioma) => (CODIGOS.includes(codigo) ? t(idioma, `frase.${codigo}`) : null);
// un motivo que es la frase castellana de su código se dice en el idioma de la página; otro motivo, tal cual
const fraseDe = (f, idioma = POR_DEFECTO) => {
  if (f && f.codigo && CODIGOS.includes(f.codigo) && (!f.motivo || f.motivo === FRASES[f.codigo])) return t(idioma, `frase.${f.codigo}`);
  return (f && f.motivo) || t(idioma, 'vista.noMedido');
};
// el día de una fuente que no se midió: el momento en que se generó su dato, en la hora de quien mira; o su día
const conFecha = (f, idioma = POR_DEFECTO) => `${fraseDe(f, idioma)}${f && f.fecha ? ` ${t(idioma, 'vista.fuenteDelParen', { fecha: W.fechaDeLaFuente(f.fecha, f.momento, idioma) })}` : ''}`;
const medida = (f) => Boolean(f && f.estado === 'medido');
const enlace = (u) => (typeof u === 'string' && /^https?:\/\//.test(u) ? u : null);

function filaMedida(clave, titulo, valor, extra = {}) { return { clave, titulo, estado: 'medido', valor, motivo: null, ...extra }; }
// una fuente sin momento de generación (los datos declarados, el buzón): dice cuándo la leyó el sitio, con su hora (y el
// día, si la lectura no es de las últimas horas) o, sin ella, el día de la lectura; nunca «de la noche del», que es el
// momento en que se generó el dato de otras fuentes. Una fuente que guarda cuándo se leyó (`propio`, el buzón) dice ese
// momento (`f.leido`) y nunca el del modelo: el modelo se arma de nuevo sobre una lectura vieja cuando la bajada falla o
// se saltea, y una lectura sin su momento guardado dice su día, o no dice cuándo, en vez de «leído <ahora>»
const LEIDO_SIN_DIA_MS = 20 * 3600000;
const leidoPorElSitio = (m, f, ahora, { propio = false } = {}) => {
  const cuando = f && Number.isFinite(f.leido) ? f.leido : propio ? null : m.generado;
  return Number.isFinite(cuando)
    ? { leido: cuando, ...(Number.isFinite(ahora) && ahora - cuando > LEIDO_SIN_DIA_MS ? { leidoConDia: true } : {}) }
    : { leidoDia: f && f.fecha ? f.fecha : null };
};
const SOLO_SEGUIMIENTO = new Set(['dependencias_rechazadas_sin_deuda']);
// una aceptada ya se decidió: su ficha pide decidir sólo si hay alguna que nadie sigue (la de su pedido cerrado sin tarea)
const ACEPTADAS_YA_DECIDIDAS = new Set(['en_su_tarea', 'decidida_sin_tarea']);
function filaNoMedida(clave, titulo, motivo) { return { clave, titulo, estado: 'no_medido', valor: null, motivo }; }

/** Cuántos de `hoy` no estaban en `ayer`. */
const nuevos = (hoy, ayer) => { const a = new Set(ayer || []); return (hoy || []).filter((x) => !a.has(x)).length; };

/** Inicio de quien mantiene: qué decidir hoy. Una fila por cosa, en este orden. */
function filasInicioMantenedor(m, { ahora = Date.now(), enlaceOperaciones = null, idioma = POR_DEFECTO, esperan = null } = {}) {
  const T = (k, v) => t(idioma, k, v);
  const cf = (f) => conFecha(f, idioma);
  const sinDato = fraseDeCodigo('sin_dato', idioma);
  const filas = [];
  const dep = m.dependencias;
  const rub = medida(dep) && dep.rubros ? dep.rubros : null;
  // las que esperan decisión, con la misma cuenta que Mantenimiento (`esperan`, de la pestaña): el número que se ve acá
  // es el de las filas que hay allá
  const tPor = T('inicio.dependencias_por_decidir');
  const porDecidir = typeof esperan === 'function' ? esperan('dependencias') : null;
  // la cuenta de Mantenimiento es la de ahora, no la de la noche: la ficha lo dice
  if (Number.isInteger(porDecidir) && porDecidir >= 0) filas.push(filaMedida('dependencias_por_decidir', tPor, porDecidir, { alMomento: true }));
  else filas.push(filaNoMedida('dependencias_por_decidir', tPor, T('inicio.porDecidirSinCuenta')));
  for (const [k, clave] of [['aceptadas_sin_resolver', 'dependencias_aceptadas_sin_resolver'], ['rechazadas_sin_deuda', 'dependencias_rechazadas_sin_deuda']]) {
    const titulo = T(`inicio.${clave}`);
    if (!rub) filas.push(filaNoMedida(clave, titulo, cf(dep)));
    else if (!Number.isFinite(rub[k])) filas.push(filaNoMedida(clave, titulo, sinDato));
    // las rechazadas sin deuda no se deciden en el sitio: cada equipo las sigue en su tarea
    else {
      const lista = k === 'aceptadas_sin_resolver' && m.decisiones && m.decisiones.estado === 'medido'
        ? require('./decisions.js').decisiones(m).filter((d) => d.fuente === 'dependencias' && d.rubro === k) : null;
      const soloSeguir = SOLO_SEGUIMIENTO.has(clave) || (lista && lista.length > 0 && lista.every((d) => ACEPTADAS_YA_DECIDIDAS.has(d.sinLugar)));
      filas.push(filaMedida(clave, titulo, rub[k], { fecha: dep.fecha, momento: dep.momento, ...(soloSeguir ? { seguimiento: true } : {}) }));
    }
  }
  const vig = m.vigilante;
  for (const k of ['pendientes', 'aceptadas_sin_story']) {
    const clave = `vigilante_${k}`;
    const titulo = T(`inicio.${clave}`);
    if (!medida(vig)) filas.push(filaNoMedida(clave, titulo, cf(vig)));
    else if (!Number.isFinite(vig[k])) filas.push(filaNoMedida(clave, titulo, sinDato));
    else filas.push(filaMedida(clave, titulo, vig[k], { fecha: vig.fecha, momento: vig.momento }));
  }
  const prs = m.prs;
  const tPrs = T('inicio.prs_trabados');
  if (!medida(prs)) filas.push(filaNoMedida('prs_trabados', tPrs, cf(prs)));
  else {
    // un PR sin fecha legible no se puede medir: se cuenta aparte, nunca se descarta (como hace la sección del resumen)
    const sinFecha = (prs.lista || []).filter((p) => !Number.isFinite(p.dias)).length;
    filas.push(filaMedida('prs_trabados', tPrs, (prs.lista || []).filter((p) => Number.isFinite(p.dias) && p.dias > 2).length, { fecha: prs.fecha, momento: prs.momento, detalle: sinFecha ? T('inicio.prsSinFecha', { n: sinFecha }) : null }));
  }
  const tCerrados = T('inicio.pedidos_cerrados_con_vivas');
  if (!rub) filas.push(filaNoMedida('pedidos_cerrados_con_vivas', tCerrados, cf(dep)));
  else if (!Number.isFinite(rub.pedidos_cerrados_con_vivas)) filas.push(filaNoMedida('pedidos_cerrados_con_vivas', tCerrados, sinDato));
  else filas.push(filaMedida('pedidos_cerrados_con_vivas', tCerrados, rub.pedidos_cerrados_con_vivas, { fecha: dep.fecha, momento: dep.momento }));
  for (const [clave, f, campo] of [['suites_rojas_nuevas', m.suites, 'rojas'], ['banco_rojos_nuevos', m.banco, 'rojos']]) {
    const titulo = T(`inicio.${clave}`);
    if (!medida(f)) filas.push(filaNoMedida(clave, titulo, cf(f)));
    else if (!f.ayer || !Array.isArray(f.ayer[campo])) filas.push(filaNoMedida(clave, titulo, fraseDeCodigo('sin_ayer', idioma)));
    else filas.push(filaMedida(clave, titulo, nuevos(f[campo], f.ayer[campo]), { fecha: f.fecha, momento: f.momento }));
  }
  const dec = m.declarados;
  const tDec = T('inicio.declarados_por_vencer');
  if (!medida(dec)) filas.push(filaNoMedida('declarados_por_vencer', tDec, cf(dec)));
  else filas.push(filaMedida('declarados_por_vencer', tDec, (dec.lista || []).filter((d) => { const x = Date.parse(`${d.review_before}T00:00:00Z`); return Number.isFinite(x) && x - ahora <= 7 * DIA; }).length, leidoPorElSitio(m, dec, ahora)));
  const tMaq = T('inicio.maquinas_sin_confirmar');
  // el sitio recién despierto todavía está leyendo lo que informan las máquinas: «cargando», no «no medido»
  if (m.corridas && m.corridas.codigo === 'cargando') filas.push({ clave: 'maquinas_sin_confirmar', titulo: tMaq, estado: 'cargando', valor: null, motivo: T('vista.cargandoMaquinas') });
  else if (!medida(m.corridas)) filas.push(filaNoMedida('maquinas_sin_confirmar', tMaq, cf(m.corridas)));
  // sin lo que informa cada máquina la cuenta no se sabe: «no medido», nunca 0
  else if (!Number.isFinite(m.maquinasSinConfirmar)) filas.push(filaNoMedida('maquinas_sin_confirmar', tMaq, T('inicio.maquinasSinInforme')));
  // la cuenta sale de la última lectura buena del buzón (su hora, `leido`), no de una foto de la noche
  else filas.push(filaMedida('maquinas_sin_confirmar', tMaq, m.maquinasSinConfirmar, leidoPorElSitio(m, m.corridas, ahora, { propio: true })));
  // las retrospectivas viven en la máquina de quien mergeó: sólo con la foto del día (`.dashboard/retros/`) hay cuenta
  const ret = m.retros;
  if (medida(ret) && Array.isArray(ret.pendientes)) filas.push(filaMedida('retrospectivas', T('inicio.retrospectivas'), ret.pendientes.length, { fecha: ret.fecha, momento: ret.momento }));
  else filas.push(filaNoMedida('retrospectivas', T('inicio.retrospectivas'), T('inicio.retrospectivasMotivo')));
  // los proyectos cuyos pedidos asignados la noche no pudo medir: a cada dev le falta lo suyo de ahí
  const sinMedir = m.pedidos && Array.isArray(m.pedidos.sin_medir) ? m.pedidos.sin_medir : [];
  if (sinMedir.length) filas.push(filaNoMedida('pedidos_asignados_sin_medir', T('inicio.loAsignado'), T('inicio.asignadoSinMedir', { proyectos: sinMedir.join(', ') })));
  // lo mismo con los repos cuyos pull requests abiertos la noche no pudo leer
  const prsSinMedir = m.prs && Array.isArray(m.prs.sin_medir) ? m.prs.sin_medir : [];
  if (prsSinMedir.length) filas.push(filaNoMedida('prs_sin_medir', T('inicio.prs_trabados'), T('inicio.prsSinMedir', { proyectos: prsSinMedir.join(', ') })));
  // dónde se decide cada cosa: lo de las colas y lo declarado, en su lista de abajo, una ficha por renglón con el enlace
  // a SU pedido (listasDeDecision; nunca la portada del repo de operaciones, donde no se ve qué decidir); lo del arnés,
  // en Arnés; los PR, en su lista de abajo, cada uno con su enlace (pueden estar en varios repos y proyectos)
  const DONDE = { prs_trabados: '#prs-trabados', suites_rojas_nuevas: '/arnes', banco_rojos_nuevos: '/arnes' };
  for (const clave of Object.keys(LISTAS_DE_DECISION)) DONDE[clave] = `#decidir-${clave}`;
  // las dependencias se deciden en Mantenimiento: una fila por ficha, con Aceptar o Rechazar
  DONDE.dependencias_por_decidir = '/mantenimiento';
  // una máquina se confirma en Configuración (Personas: de quién es y qué productos ve)
  DONDE.maquinas_sin_confirmar = '/configuracion';
  void enlaceOperaciones;
  for (const f of filas) f.enlace = DONDE[f.clave] || null;
  // las retrospectivas, en su lista de abajo: sólo hay lista con la foto de hoy
  const fRet = filas.find((f) => f.clave === 'retrospectivas');
  if (fRet && fRet.estado === 'medido') fRet.enlace = '#retros-pendientes';
  return filas;
}

// Las tarjetas de «Qué decidir hoy» que llevan a una lista de fichas: su fuente y su rubro en decisions.js
const LISTAS_DE_DECISION = Object.freeze({
  dependencias_aceptadas_sin_resolver: { fuente: 'dependencias', rubro: 'aceptadas_sin_resolver' },
  dependencias_rechazadas_sin_deuda: { fuente: 'dependencias', rubro: 'rechazadas_sin_deuda' },
  vigilante_pendientes: { fuente: 'vigilante', rubro: 'pendientes' },
  vigilante_aceptadas_sin_story: { fuente: 'vigilante', rubro: 'aceptadas_sin_story' },
  pedidos_cerrados_con_vivas: { fuente: 'dependencias', rubro: 'pedidos_cerrados_con_vivas' },
  declarados_por_vencer: { declarados: true },
});

/** Inicio de un dev: lo suyo, con cantidades. */
function inicioDev(m, { ahora = Date.now(), idioma = POR_DEFECTO } = {}) {
  const c = m.corridas || {};
  const lista = Array.isArray(c.lista) ? c.lista : [];
  const tiempos = lista.map((x) => Date.parse(x.inicio || '')).filter(Number.isFinite);
  const corridas = medida(c)
    ? { estado: 'medido', en7dias: tiempos.filter((x) => x <= ahora && ahora - x <= 7 * DIA).length, ultima: tiempos.length ? new Date(Math.max(...tiempos)).toISOString().slice(0, 10) : null, fecha: c.fecha }
    : { estado: 'no_medido', motivo: conFecha(c, idioma) };
  const lado = (f) => (medida(f) ? { estado: 'medido', fecha: f.fecha, lista: f.lista || [] } : { estado: 'no_medido', motivo: conFecha(f, idioma), lista: [] });
  const proyectos = Array.isArray(m.productos) && m.proyectos && m.proyectos.lista !== null
    ? { estado: 'medido', lista: m.productos.map((p) => p.producto) }
    : { estado: 'no_medido', motivo: fraseDe(m.proyectos, idioma), lista: [] };
  const sinMedir = m.pedidos && Array.isArray(m.pedidos.sin_medir) ? m.pedidos.sin_medir : [];
  const prsSinMedir = m.prs && Array.isArray(m.prs.sin_medir) ? m.prs.sin_medir : [];
  return { corridas, prs: { ...lado(m.prs), sin_medir: prsSinMedir }, pedidos: { ...lado(m.pedidos), sin_medir: sinMedir }, proyectos };
}

/** Las filas de Proyectos: una por producto, sin sumar dos veces lo compartido. */
function filasProyectos(m, { idioma = POR_DEFECTO } = {}) {
  const T = (k, v) => t(idioma, k, v);
  const productos = Array.isArray(m.productos) ? m.productos : [];
  // las fotos por proyecto se cruzan por el NOMBRE DEL PROYECTO (los productos nombran sus repos de código; las fotos son
  // de los repos de stories), sin distinguir mayúsculas: la foto de un repo de fuente lleva el id como lo devuelve la
  // plataforma y repos.json lo puede escribir distinto (la noche ya los compara así); una foto vieja no cuenta como al día
  const snaps = medida(m.proyectos) && Array.isArray(m.proyectos.lista) ? m.proyectos.lista : [];
  const mismo = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();
  const frescasDe = (proyecto) => snaps.filter((s) => mismo(s.proyecto, proyecto) && !s.vieja);
  // el nocturno de métricas deja foto sólo de los repos con stories del arnés: con alguna foto al día, un producto sin
  // ninguna (ni vieja) es uno cuyos repos no las usan; sin ninguna al día no se sabe si el nocturno corrió
  const hayAlDia = (m.proyectos && m.proyectos.hay_al_dia === true) || snaps.some((s) => !s.vieja);
  const viejasDe = (proyecto) => snaps.filter((s) => mismo(s.proyecto, proyecto) && s.vieja);
  const cuantos = new Map();
  for (const p of productos) for (const k of p.proyectos || []) cuantos.set(k, (cuantos.get(k) || 0) + 1);
  const dep = m.despliegues;
  const vig = m.vigilante;
  const vigilados = new Set(medida(vig) || (vig && Array.isArray(vig.productos)) ? (vig.productos || []).map(claveDeProducto) : []);
  const contar = (stories) => {
    const r = { en_curso: 0, en_revision: 0, bloqueadas: 0 };
    for (const s of stories) {
      if (s.grupo === 'en_curso') {
        r.en_curso += 1;
        if (s.canonico === 'review') r.en_revision += 1;
      } else if (s.grupo === 'bloqueado') r.bloqueadas += 1;
    }
    // paradas, sin medir y la edad salen de ageCounts; sin días válidos, «no medido», nunca un umbral de respaldo
    const c = ageCounts(stories, m.stateAgeDays);
    if (c.estado !== 'medido') return { ...r, paradas: null, sin_medir: null, edad: { estado: 'no_medido', motivo: T('proyectos.sinDiasDeEdad') } };
    const [d1, d2] = c.dias;
    return { ...r, paradas: c.paradas, sin_medir: c.sin_medir, edad: { estado: 'medido', motivo: null, d1, d2, mas_de_d1: c[`mas_de_${d1}`], mas_de_d2: c[`mas_de_${d2}`] } };
  };
  /** La paridad de un producto: sus repos en `por_ruta`, sólo cantidades, estados y motivos de lista cerrada. */
  const par = m.paridad;
  const paridadDe = (p) => {
    // sin la foto de la paridad en el modelo, lo mismo que la noche sin dejarla: nunca «no medido: no medido»
    if (!medida(par)) return { estado: 'no_medido', texto: !par || par.codigo === 'sin_paridad' || (!par.motivo && !par.codigo) ? fraseDeCodigo('sin_paridad', idioma) : T('vista.noMedidoCon', { motivo: fraseDe(par, idioma) }) };
    const rutas = new Set(p.rutas || []);
    const suyas = (par.por_ruta || []).filter((x) => rutas.has(x.ruta));
    if (!suyas.length) return { estado: 'sin_medir', texto: T('proyectos.paridadSinRepos') };
    const sinMedir = suyas.filter((x) => x.estado !== 'medido');
    const div = suyas.filter((x) => x.estado === 'medido').reduce((a, x) => a + (Number(x.divergencias) || 0), 0);
    const ven = suyas.filter((x) => x.estado === 'medido').reduce((a, x) => a + (Number(x.vencidas) || 0), 0);
    const motivos = [...new Set(sinMedir.map((x) => fraseDeCodigo(x.motivo, idioma) || x.estado.replace('_', ' ')))].join(', ');
    if (div || ven) {
      const sm = sinMedir.length ? T('proyectos.paridadYSinMedir', { n: sinMedir.length, motivos }) : '';
      return { estado: 'a_decidir', texto: `${T(div === 1 ? 'proyectos.paridadADecidirUna' : 'proyectos.paridadADecidir', { div, ven })}${T(ven === 1 ? 'proyectos.paridadVencidaUna' : 'proyectos.paridadVencidas', { ven })}${sm}` };
    }
    if (sinMedir.length) return { estado: 'sin_medir', texto: T('proyectos.paridadSinMedir', { motivos }) };
    return { estado: 'en_orden', texto: T('proyectos.paridadEnOrden') };
  };
  const filas = productos.map((p) => {
    const frescas = (p.proyectos || []).flatMap(frescasDe);
    const viejas = (p.proyectos || []).flatMap(viejasDe);
    const stories = frescas.flatMap((s) => s.stories || []);
    const compartido = Math.max(1, ...(p.proyectos || []).map((k) => cuantos.get(k) || 1));
    let vivas = null;
    if (m.dependencias && medida(m.dependencias) && m.dependencias.vivas_por_proyecto) vivas = (p.proyectos || []).reduce((a, n) => a + (Number(m.dependencias.vivas_por_proyecto[n]) || 0), 0);
    const d = medida(dep) && dep.productos ? dep.productos[p.producto] : null;
    const laMasNueva = viejas.filter((s) => s.fecha).sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0)).pop();
    const masNuevaVieja = laMasNueva ? W.fechaDeLaFuente(laMasNueva.fecha, laMasNueva.momento, idioma) : null;
    const sinStories = !frescas.length && !viejas.length && medida(m.proyectos) && hayAlDia;
    // lo que la noche no pudo leer de las fuentes: con todos sus repos sin leer, el producto queda no medido con el
    // motivo (aunque haya una foto); con algunos, se nombran
    const deFuente = Array.isArray(p.fuente_no_medida) ? p.fuente_no_medida : [];
    const fuenteEntera = deFuente.length > 0 && (p.proyectos || []).every((k) => deFuente.some((x) => x.proyecto === k));
    const fraseFuente = (codigo) => (FRASES_FUENTE.includes(codigo) ? T(`proyectos.fuente.${codigo}`) : T('proyectos.fuente.no_medido'));
    return {
      producto: p.producto,
      medido: frescas.length > 0 && !fuenteEntera,
      ...(sinStories && !fuenteEntera ? { sin_stories: true } : {}),
      ...(deFuente.length && !fuenteEntera ? { fuente_no_medida: T('proyectos.fuenteEnParte', { proyectos: deFuente.map((x) => x.proyecto).join(', ') }) } : {}),
      motivo: fuenteEntera ? T('proyectos.fuenteNoMedida', { motivo: [...new Set(deFuente.map((x) => fraseFuente(x.motivo)))].join(', ') })
        : frescas.length ? null
        : (viejas.length ? T('proyectos.fotoVieja', { fecha: masNuevaVieja || T('proyectos.sinFecha') })
          : (sinStories ? T('proyectos.sinStories') : (medida(m.proyectos) ? T('proyectos.sinFoto') : conFecha(m.proyectos, idioma)))),
      ...contar(stories),
      compartido: compartido > 1 ? compartido : null,
      // los números de cada proyecto, para que el filtro rehaga el total sin contar dos veces lo compartido
      por_proyecto: Object.fromEntries((p.proyectos || []).map((k) => { const c = contar(frescasDe(k).flatMap((s) => s.stories || [])); return [k, { en_curso: c.en_curso, paradas: c.paradas, sin_medir: c.sin_medir }]; })),
      despliegues: d ? { estado: d.estado || 'medido', staging: d.staging || null, produccion: d.produccion || null, produccion_atrasada: d.produccion_atrasada ?? null, aprobacion: d.aprobacion || null, main: d.main || null, motivo: d.estado === 'no_medido' ? motivoDeDespliegue(d.motivo, idioma) : null }
        : { estado: 'no_medido', motivo: medida(dep) ? T('proyectos.despliegueSinProducto') : conFecha(dep, idioma) },
      vigilado: medida(vig) || (vig && Array.isArray(vig.productos)) ? vigilados.has(claveDeProducto(p.producto)) : null,
      vivas,
      paridad: paridadDe(p),
    };
  });
  const unicos = [...new Set(productos.flatMap((p) => p.proyectos || []))];
  const tot = contar(unicos.flatMap(frescasDe).flatMap((s) => s.stories || []));
  return { filas, totales: { en_curso_total: tot.en_curso, paradas_total: tot.paradas, sin_medir_total: tot.sin_medir, bloqueadas_total: tot.bloqueadas, edad: tot.edad } };
}

/** Los motivos de una fuente de la noche que tienen su frase (los del contrato de la capa de plataforma). */
const FRASES_FUENTE = ['rechazado', 'sin_credencial', 'red', 'no_encontrado', 'no_soportado', 'no_medido'];

/** Por qué no se midió un despliegue (o su aprobación), en llano: nunca el código crudo. */
const motivoDeDespliegue = (codigo, idioma) => (codigo === 'sin_declarar' ? t(idioma, 'proyectos.desp.sinDeclarar') : (fraseDeCodigo(codigo, idioma) || t(idioma, 'proyectos.desp.noLeido')));
const APROBACIONES = ['pendiente', 'vencida', 'no_aprobada', 'ninguna'];

/** Arnés: una línea por pieza. */
function filasArnes(m, { ahora = Date.now(), version = null, ultima = null, idioma = POR_DEFECTO } = {}) {
  const T = (k, v) => t(idioma, k, v);
  const cf = (f) => conFecha(f, idioma);
  const lineas = [];
  for (const s of (m.sources && Array.isArray(m.sources.lista) ? m.sources.lista : [])) {
    lineas.push({ clave: `fuente:${s.id}`, titulo: T('arnes.fuente', { id: nombreDeFuente(s.id, idioma) }), estado: s.estado, texto: s.estado === 'medido' ? T('arnes.alDia', { fecha: W.fechaDeLaFuente(s.fecha, s.momento, idioma) }) : cf(s) });
  }
  // banco, suites y examen los deja el proceso de la noche del tablero: una foto vieja lo nombra
  const sinMedir = (f) => `${cf(f)}${f && f.codigo === 'fuente_vieja' ? ` · ${T('arnes.laDejaElTablero')}` : ''}`;
  const b = m.banco;
  // el banco, como las suites: con la foto de ayer dice cuántos rojos son nuevos desde anoche (el mismo número que Inicio)
  const textoDelBanco = () => {
    const n = (b.rojos || []).length;
    const uno = n === 1 ? 'Uno' : '';
    const base = T(Number.isFinite(b.total) ? `arnes.bancoRojosDe${uno}` : `arnes.bancoRojos${uno}`, { n, total: b.total, fecha: W.fechaDeLaFuente(b.fecha, b.momento, idioma) });
    if (!b.ayer || !Array.isArray(b.ayer.rojos)) return base;
    const nuevas = nuevos(b.rojos || [], b.ayer.rojos);
    return `${T(nuevas === 1 ? 'arnes.bancoNuevoUno' : 'arnes.bancoNuevos', { n: nuevas })}, ${base}`;
  };
  lineas.push({ clave: 'banco', titulo: T('arnes.banco'), estado: medida(b) ? 'medido' : 'no_medido', texto: medida(b) ? textoDelBanco() : sinMedir(b) });
  const s = m.suites;
  if (medida(s)) {
    // con la foto de ayer, las nuevas desde anoche (el mismo número que Inicio) y la lista con las nuevas marcadas
    const rojas = Array.isArray(s.rojas) ? s.rojas : [];
    const ayer = s.ayer && Array.isArray(s.ayer.rojas) ? new Set(s.ayer.rojas) : null;
    const v = { rojas: rojas.length, sinMedir: Number(s.sin_medir) || 0, total: s.total };
    lineas.push({ clave: 'suites', titulo: T('arnes.suites'), estado: 'medido', texto: ayer && rojas.length ? T('arnes.suitesNuevas', { ...v, n: nuevos(rojas, s.ayer.rojas) }) : T('arnes.suitesRojas', v),
      lista: rojas.map((nombre) => ({ nombre, nueva: Boolean(ayer && !ayer.has(nombre)) })) });
  } else lineas.push({ clave: 'suites', titulo: T('arnes.suites'), estado: 'no_medido', texto: sinMedir(s) });
  const e = m.examen;
  lineas.push({ clave: 'examen', titulo: T('arnes.examen'), estado: medida(e) ? 'medido' : 'no_medido', texto: medida(e) ? `${T(Number(e.fallos) === 1 ? 'arnes.examenFallos1' : 'arnes.examenFallos', { fecha: W.fechaDeLaFuente(e.fecha, e.momento, idioma), n: Number(e.fallos) || 0 })}${e.completo === false ? T('arnes.examenIncompleto') : ''}` : sinMedir(e) });
  const tb = m.tablero;
  const sello = medida(tb) && tb.sello ? tb.sello : null;
  lineas.push({ clave: 'sello', titulo: T('arnes.sello'), estado: sello ? 'medido' : 'no_medido', texto: sello ? `${W.marcaSiTieneHora(sello.generado, 'fecha') || String(sello.generado || '').slice(0, 10)} · ${T(sello.completo ? 'arnes.completa' : 'arnes.incompleta')}` : cf(tb) });
  lineas.push({ clave: 'version', titulo: T('arnes.version'), estado: version ? 'medido' : 'no_medido', texto: version || T('arnes.sinVersion') });
  // la última publicada: nunca «al día» sin haber mirado
  if (ultima) {
    // contra qué se compara (el canal estable) y cuándo se miró; la fecha es la de la imagen armada, no la de la
    // versión, y sin la hora en que se miró no se dice nada de cuándo
    if (ultima.estado === 'medido') {
      // las dos fechas viajan como marcas que layout() cambia por <time>, en la hora de quien mira; sin la hora en que
      // se miró, la frase no la nombra
      lineas.push({ clave: 'ultima', titulo: T('arnes.ultima'), estado: 'medido', texto: T('arnes.ultimaMirada', { version: ultima.version,
        armada: ultima.creada ? T('arnes.ultimaArmada', { fecha: W.marcaSiTieneHora(ultima.creada, 'fecha') }) : '',
        mirada: Number.isFinite(ultima.mirado) ? T('arnes.ultimaMiradaA', { hora: W.marca(ultima.mirado, 'hora') }) : '' }) });
    }
    else {
      // el motivo es de la lista cerrada de latest-release.js: se dice en el idioma de la página
      const i = MOTIVOS_ULTIMA.indexOf(ultima.motivo);
      const motivo = i >= 0 ? T(`arnes.motivoUltima${i}`) : ultima.motivo;
      lineas.push({ clave: 'ultima', titulo: T('arnes.ultima'), estado: 'no_medido', texto: ultima.estado === 'no_pudo' ? T('arnes.ultimaNoPudo', { motivo }) : T('arnes.ultimaSinMirar') });
    }
  }
  void ahora;
  return lineas;
}

// ── HTML ─────────────────────────────────────────────────────────────────────────────────────────────────────────
function tile(f, idioma) {
  const T = (k, v) => t(idioma, k, v);
  // el enlace dice adónde lleva: una lista de esta página (cada renglón con su enlace), Arnés (sólo se mira) o la pestaña donde se decide
  const pie = f.enlace ? `<div class="t-foot"><a href="${esc(f.enlace)}">${esc(T(f.enlace.startsWith('#') ? 'vista.verLaLista' : f.enlace === '/arnes' ? 'vista.verEnArnes' : 'vista.dondeSeDecide'))}</a></div>` : '';
  if (f.estado === 'cargando') return `<div class="tile cargando">${chip('', T('vista.cargando'))}<div class="t-label">${esc(f.titulo)}</div><div class="t-den">${esc(f.motivo)}</div>${pie}</div>`;
  if (f.estado !== 'medido') return `<div class="tile blind">${chip('blind', T('vista.noMedido'))}<div class="t-label">${esc(f.titulo)}</div><div class="t-val">${esc(T('vista.falta'))}</div><div class="t-den">${esc(f.motivo || T('vista.noMedido'))}</div>${pie}</div>`;
  // lo que sólo se sigue no lleva el rombo ni el amarillo de lo que hay que decidir: el estado neutro, con su propia marca
  const est = f.valor > 0 ? (f.seguimiento ? 'neutro' : 'warn') : 'ok';
  // de cuándo es la cuenta: al momento (la de Mantenimiento), leída recién (las máquinas) o de la noche
  const cuando = f.alMomento ? T('vista.alMomento') : Number.isFinite(f.leido) ? T('vista.leido', { hora: W.marca(f.leido, f.leidoConDia ? 'fechaHora' : 'hora') }) : f.leidoDia ? T('vista.leidoEl', { fecha: W.fechaDeLaFuente(f.leidoDia, null, idioma) }) : f.fecha ? T('vista.deLaNocheDel', { fecha: W.fechaDeLaFuente(f.fecha, f.momento, idioma) }) : null;
  return `<div class="tile ${est}">${chip(est, T(f.valor > 0 ? (f.seguimiento ? 'vista.seguimiento' : 'vista.decidir') : 'vista.nada'))}<div class="t-label">${esc(f.titulo)}</div><div class="t-val">${esc(f.valor)}</div>${cuando ? `<div class="t-den">${esc(cuando)}</div>` : ''}${f.detalle ? `<div class="t-den">${esc(f.detalle)}</div>` : ''}${pie}</div>`;
}

function banda(texto) { return `<div class="banda">${esc(texto)}</div>`; }

/** ¿La última publicada es mayor que la del sitio? Sólo con las dos versiones con forma de número publicado. */
function hayVersionNueva(ultima, version) {
  if (!ultima || ultima.estado !== 'medido' || !version) return false;
  return compararVersiones(ultima.version, version) === 1;
}

/**
 * El cartel de versión nueva: sólo para quienes mantienen (el servidor no le pasa `ultima` a nadie más),
 * con lo que hay que hacer según el modo. El enlace a la receta sale del repo que declara la imagen (su etiqueta
 * `source`): sin ella, el texto sin enlace. La receta, en la guía del idioma de la página.
 */
function cartelVersionNueva(ctx) {
  if (!ctx || !hayVersionNueva(ctx.ultima, ctx.version)) return '';
  const idioma = idiomaDe(ctx);
  const T = (k, v) => t(idioma, k, v);
  const u = ctx.ultima;
  const que = esc(T('cartel.versionNueva', { nueva: u.version, tuya: ctx.version }));
  // es un aviso, no un error: la caja de `.banda` es la de lo que está roto
  if (ctx.modoActualizacion === 'auto') return `<div class="aviso">${que}${esc(T('cartel.seInstalaSola'))}${botonActualizarAhora(ctx)}</div>`;
  const guia = idioma === 'en' ? 'organization-site.en.md#how-it-keeps-itself-up-to-date' : 'organization-site.md#c%C3%B3mo-se-mantiene-al-d%C3%ADa';
  const receta = u.fuente ? `<a href="${esc(`${u.fuente}/blob/main/guides/${guia}`)}">${esc(T('cartel.laReceta'))}</a>` : esc(T('cartel.laRecetaSinEnlace'));
  return `<div class="aviso">${que}${esc(T('cartel.comoSeActualiza'))}${receta}</div>`;
}

/**
 * «Actualizar ahora», al lado del aviso del automático: sólo en el Inicio, sólo para quien mantiene (el servidor no le
 * pasa `actualizarAhora` a nadie más) y sin una corrida en curso. Un formulario: anda sin JavaScript.
 */
function botonActualizarAhora(ctx) {
  const a = ctx && ctx.actualizarAhora;
  if (!a || ctx.activa !== 'inicio' || (a.estado && a.estado.estado === 'en_curso')) return '';
  const tok = ctx.sesion && typeof ctx.sesion.tok === 'string' ? ctx.sesion.tok : '';
  return ` <form class="actualizar-ahora" method="post" action="/actualizar-ahora"><input type="hidden" name="tok" value="${esc(tok)}"><button type="submit">${esc(t(idiomaDe(ctx), 'cartel.actualizarAhora'))}</button></form>`;
}

/** Cómo va lo último que se lanzó con «Actualizar ahora» (de las últimas 24 horas), en el Inicio de quien mantiene. */
function resultadoActualizarAhora(ctx) {
  const a = ctx && ctx.actualizarAhora;
  const e = a && a.estado;
  if (!e || ctx.activa !== 'inicio') return '';
  const idioma = idiomaDe(ctx);
  const T = (k, v) => t(idioma, k, v);
  const v = { quien: e.quien || '', hora: hora(e.desde, idioma) };
  const clave = { en_curso: 'actualizar.enCurso', bien: 'actualizar.bien', mal: 'actualizar.mal', cancelada: 'actualizar.cancelada' }[e.estado];
  const texto = clave ? T(clave, v) : T('actualizar.noSeLanzo', { ...v, motivo: T(`actualizar.motivo.${['sin_permiso', 'no_existe', 'sin_identidad'].includes(e.motivo) ? e.motivo : 'sin_respuesta'}`) });
  const enlace = e.enlace && /^https:\/\//.test(e.enlace) ? ` <a href="${esc(e.enlace)}">${esc(T('actualizar.verEjecucion'))}</a>` : '';
  return `<div class="${e.estado === 'mal' || e.estado === 'no_se_lanzo' ? 'banda' : 'aviso'}" role="status">${esc(texto)}${enlace}</div>`;
}

/** El selector de tema: lo atiende site.js (sin él, la página queda con el tema del sistema). */
function selectorDeTema(idioma) {
  const T = (k) => esc(t(idioma, k));
  return `<div class="theme" role="group" aria-label="${T('barra.tema')}"><button type="button" data-tema="auto" aria-pressed="true">${T('barra.temaAuto')}</button><button type="button" data-tema="light" aria-pressed="false">${T('barra.temaClaro')}</button><button type="button" data-tema="dark" aria-pressed="false">${T('barra.temaOscuro')}</button></div>`;
}

// el nombre de cada idioma en el selector, escrito en su propio idioma (igual en las dos páginas)
const NOMBRE_DEL_IDIOMA = { es: 'Español', en: 'English' };

/**
 * El selector de idioma: un formulario que postea a /idioma con el elegido y la página a la que
 * volver. Anda sin JavaScript; el actual va marcado con `aria-pressed`.
 */
function selectorDeIdioma(idioma, volver) {
  const botones = IDIOMAS.map((i) => `<button type="submit" name="idioma" value="${i}" lang="${i}" aria-pressed="${i === idioma}">${NOMBRE_DEL_IDIOMA[i]}</button>`).join('');
  return `<form class="idioma" method="post" action="/idioma" aria-label="${esc(t(idioma, 'barra.idioma'))}"><input type="hidden" name="volver" value="${esc(volver || '/')}">${botones}</form>`;
}

/** La ruta a la que vuelve el selector: la de la página, si es una ruta propia. */
function rutaDe(ctx) {
  const u = ctx && ctx.url;
  const r = u && typeof u.pathname === 'string' ? `${u.pathname}${u.search || ''}` : (ctx && typeof ctx.ruta === 'string' ? ctx.ruta : '/');
  return /^\/(?![/\\])/.test(r) ? r : '/';
}

/** El armazón de toda página: el menú al costado (arriba en teléfono) y el encabezado con su bajada (`lede`, opcional). */
function layout(ctx, titulo, cuerpo, lede = null) {
  const idioma = idiomaDe(ctx);
  const T = (k, v) => t(idioma, k, v);
  const quien = ctx && ctx.quien;
  // `ctx.recargar` (segundos): la página se recarga sola (una de carga). Es una etiqueta meta, no un script: la política del
  // sitio no deja scripts en línea
  const recargar = ctx && Number.isInteger(ctx.recargar) && ctx.recargar > 0 ? `<meta http-equiv="refresh" content="${ctx.recargar}">` : '';
  const pest = (ctx && ctx.pestanas) || [];
  const nav = pest.length ? `<nav class="tabs" aria-label="${esc(T('barra.pestanas'))}">${pest.map((p, i) => `<a href="${esc(p.path)}"${ctx.activa === p.id ? ' class="activa" aria-current="page"' : ''}><span class="ix">${String(i + 1).padStart(2, '0')}</span>${esc(p.titulo)}</a>`).join('')}</nav>` : '';
  // la cuenta con la que entró (una persona con varios correos ve cuál usó)
  const cuenta = quien ? quien.correoDeIngreso || quien.email : '';
  const tokSesion = ctx && ctx.sesion && typeof ctx.sesion.tok === 'string' ? ctx.sesion.tok : '';
  const sesion = cuenta ? `<form class="salir" method="post" action="/auth/logout"><span>${esc(cuenta)}</span> <input type="hidden" name="tok" value="${esc(tokSesion)}"> <button type="submit">${esc(T('barra.salir'))}</button></form>` : '';
  const bandas = [
    ctx && ctx.bandaConfig ? banda(T('banda.config', { desde: W.marca(ctx.bandaConfig.desde) || hora(ctx.bandaConfig.desde, idioma), motivo: ctx.bandaConfig.motivo })) : '',
    ctx && ctx.bandaRefresco ? banda(T('banda.refresco', { desde: W.marca(ctx.bandaRefresco.desde) || hora(ctx.bandaRefresco.desde, idioma), motivo: fraseDeCodigo(ctx.bandaRefresco.estado, idioma) || ctx.bandaRefresco.estado })) : '',
    ctx && ctx.avisoVariable ? banda(T('banda.variable')) : '',
    ctx && ctx.avisoEtiqueta ? banda(T('banda.etiqueta')) : '',
    ctx && ctx.avisoSesiones ? banda(T('banda.sesiones')) : '',
    cartelVersionNueva(ctx),
    resultadoActualizarAhora(ctx),
  ].join('');
  // la barra de arriba: la marca de la organización (su logo, o su nombre), el producto y quién entró
  const m = (ctx && ctx.marca) || {};
  const org = m.logo ? `<img class="logo${m.oscuro === 'keep' ? '' : ' invierte'}" src="/marca/logo" alt="${esc(m.nombre || T('barra.laOrganizacion'))}">` : m.nombre ? `<span class="org">${esc(m.nombre)}</span>` : '';
  const barra = `<header class="barra">${org}${org ? '<span class="sep" aria-hidden="true"></span>' : ''}<span class="producto">${esc(T('barra.producto'))}</span><span class="lema">${esc(T('barra.lema'))}</span><span class="esp"></span>${sesion}</header>`;
  // el pie: la versión que corre, su licencia, sus créditos y de quién es el sitio
  const pie = `<footer class="pie"><span>${esc(T('barra.producto'))}${ctx && ctx.version ? ` v${esc(ctx.version)}` : ''}</span><a href="/licencia">${esc(T('pie.licencia'))}</a><a href="/creditos">${esc(T('pie.creditos'))}</a><span class="esp"></span>${m.nombre ? `<span>© ${esc(m.nombre)}</span>` : ''}</footer>`;
  const pieLateral = `<div class="side-foot"><span class="lab-tema">${esc(T('barra.tema'))}</span>${selectorDeTema(idioma)}<span class="lab-tema">${esc(T('barra.idioma'))}</span>${selectorDeIdioma(idioma, rutaDe(ctx))}</div>`;
  return W.conMomentos(`<!doctype html><html lang="${idioma}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${recargar}<title>${esc(titulo)} · ${esc(T('barra.lema'))}</title><link rel="stylesheet" href="/static/site.css"><script src="/static/site.js"></script></head><body>${barra}<div class="shell"><aside class="side">${nav}${pieLateral}</aside><main><header class="s-head"><div><h1>${esc(titulo)}</h1>${lede ? `<p>${esc(lede)}</p>` : ''}</div></header>${bandas}${cuerpo}${pie}</main></div></body></html>`);
}

function seccion(titulo, html, aparte = null, id = null) { return `<section class="q"${id ? ` id="${esc(id)}"` : ''}><div class="q-head"><h2>${esc(titulo)}</h2>${aparte ? `<span class="aside">${esc(aparte)}</span>` : ''}</div>${html}</section>`; }

/**
 * Un renglón de las listas de Inicio, siempre con dos partes para que la grilla no lo corra de columna: el enlace (o un
 * marcador vacío en su lugar) y el texto. `marca` y `texto` ya vienen escapados.
 */
const renglonDeLista = (marca, texto) => `<li>${marca || '<span class="li-marca"></span>'}<span>${texto}</span></li>`;
/** «1 día» y «N días». */
const dias = (n, idioma) => t(idioma, n === 1 ? 'vista.dia' : 'vista.dias', { n });

// el número con su enlace (o, sin enlace, con el texto) y el resto del renglón: [enlace | null, texto], ya escapados
const conNumeroDe = (u, numero, resto) => (enlace(u) ? [`<a href="${esc(u)}">${numero}</a>`, resto] : [null, `${numero} ${resto}`]);
/**
 * El nombre que manda para el proyecto de la plataforma de un pull request: el producto declarado en la lista de
 * productos (repos.json), el mismo que usan Proyectos y Ejecuciones. Cruza primero por proyecto y repo exactos; si no,
 * por el proyecto, cuando lo declara un único producto. Sin cruce, el proyecto tal cual: no se inventa un producto.
 */
function nombradorDeProductos(productos) {
  const porRepo = new Map(), porProyecto = new Map();
  const k = (x) => String(x || '').trim().toLowerCase();
  const unico = (mapa, clave, producto) => mapa.set(clave, !mapa.has(clave) || mapa.get(clave) === producto ? producto : null);
  for (const p of Array.isArray(productos) ? productos : []) {
    if (!p || typeof p.producto !== 'string' || !p.producto.trim()) continue;
    for (const proy of Array.isArray(p.proyectos) ? p.proyectos : []) unico(porProyecto, k(proy), p.producto);
    for (const r of Array.isArray(p.repos) ? p.repos : []) unico(porRepo, k(r), p.producto);
  }
  return (proyecto, repo) => (proyecto && (porRepo.get(`${k(proyecto)}/${k(repo)}`) || porProyecto.get(k(proyecto)))) || proyecto;
}

/** El renglón de un pull request de la persona: «Producto / repo · N días» (el producto declarado, como lo ve quien mantiene). */
function renglonDePr(p, idioma = POR_DEFECTO, nombrar = (x) => x) {
  const donde = [nombrar(p.proyecto, p.repo), p.repo].filter(Boolean).map(esc).join(' / ');
  return conNumeroDe(p.enlace, `#${esc(p.numero)}`, [donde, esc(dias(p.dias, idioma))].filter(Boolean).join(' · '));
}
// los tipos y estados de las plataformas que se conocen, por su nombre en minúsculas (castellano o inglés); uno que no se
// conoce va como lo dice la plataforma
const TIPOS_DE_PLATAFORMA = { bug: 'bug', task: 'tarea', tarea: 'tarea', 'user story': 'historia', 'product backlog item': 'historia', issue: 'tarea', epic: 'epica', feature: 'funcion' };
const ESTADOS_DE_PLATAFORMA = { new: 'nuevo', nuevo: 'nuevo', active: 'activo', activo: 'activo', resolved: 'resuelto', closed: 'cerrado', removed: 'quitado', 'to do': 'porhacer', doing: 'enCurso', done: 'hecho', committed: 'enCurso', approved: 'aprobado', open: 'activo' };
const deLaPlataforma = (mapa, prefijo, valor, idioma) => {
  const k = typeof valor === 'string' ? mapa[valor.trim().toLowerCase()] : null;
  return k ? t(idioma, `${prefijo}.${k}`) : String(valor || '');
};
/**
 * El renglón de una tarea asignada: «título · tipo · estado · N días», con el tipo y el estado en el idioma del sitio. Los
 * días van sólo si la herramienta los da. Adelante, si se pasa, el nombre de la `herramienta`. Al final, si la marcaron
 * con la etiqueta «Agente», en qué herramienta.
 */
function renglonDePedido(p, idioma = POR_DEFECTO, herramienta = null) {
  const deCual = String(herramienta || '').trim();
  const partes = [deCual ? `<b>${esc(deCual)}</b>` : null, p.titulo ? esc(p.titulo) : null,
    esc(deLaPlataforma(TIPOS_DE_PLATAFORMA, 'plataforma.tipo', p.tipo, idioma)) || null,
    esc(deLaPlataforma(ESTADOS_DE_PLATAFORMA, 'plataforma.estado', p.estado, idioma)) || null, Number.isFinite(p.dias) ? esc(dias(p.dias, idioma)) : null].filter(Boolean);
  if (p.dependencias) partes.push(`<b>${esc(t(idioma, 'inicio.dependencias'))}</b>`);
  if (p.agente === true) partes.push(`<b>${esc(t(idioma, 'inicio.marcada', { herramienta: nombreDeHerramienta(p.plataforma) }))}</b>`);
  return conNumeroDe(p.enlace, `#${esc(p.id)}`, partes.join(' · '));
}

/** La lista de los PR abiertos hace más de 2 días (y los sin fecha), a donde lleva su ficha del Inicio de quien mantiene. */
function prsTrabados(prs, idioma, nombrar = (x) => x) {
  const T = (k, v) => t(idioma, k, v);
  const titulo = T('inicio.prs_trabados');
  if (!medida(prs)) return seccion(titulo, `<p class="q-note">${esc(conFecha(prs, idioma))}</p>`, null, 'prs-trabados');
  const lista = (prs.lista || []).filter((p) => !Number.isFinite(p.dias) || p.dias > 2).sort((a, b) => (Number.isFinite(b.dias) ? b.dias : -1) - (Number.isFinite(a.dias) ? a.dias : -1));
  const fila = (p) => renglonDeLista(enlace(p.enlace) ? `<a href="${esc(p.enlace)}">#${esc(p.numero)}</a>` : null, `${enlace(p.enlace) ? '' : `#${esc(p.numero)} · `}${esc(nombrar(p.proyecto, p.repo))} / ${esc(p.repo)} · ${esc(Number.isFinite(p.dias) ? dias(p.dias, idioma) : T('vista.sinFecha'))}`);
  return seccion(titulo, lista.length ? `<ul class="lista dos">${lista.map(fila).join('')}</ul>` : `<p class="q-note">${esc(T('vista.ninguno'))}</p>`, T('vista.deLaNocheDel', { fecha: W.fechaDeLaFuente(prs.fecha, prs.momento, idioma) }), 'prs-trabados');
}

/**
 * La lista de las retrospectivas pendientes de la foto de hoy, a donde lleva su ficha: cada una con su repo, su merge y
 * sus días, y cómo se hace (en la máquina de quien mergeó). Sin la foto de hoy, nada: la ficha ya dice por qué.
 */
function retrosPendientes(ret, idioma) {
  if (!medida(ret) || !Array.isArray(ret.pendientes)) return '';
  const T = (k, v) => t(idioma, k, v);
  const lista = [...ret.pendientes].sort((a, b) => (Number.isFinite(b.dias) ? b.dias : -1) - (Number.isFinite(a.dias) ? a.dias : -1));
  const fila = (r) => renglonDeLista(null, [esc(r.repo), r.merge ? `merge ${esc(r.merge)}` : null, Number.isFinite(r.dias) ? esc(dias(r.dias, idioma)) : null].filter(Boolean).join(' · '));
  const cuerpo = `<p class="q-note">${esc(T('inicio.retrosComo'))}</p>` + (lista.length ? `<ul class="lista dos">${lista.map(fila).join('')}</ul>` : `<p class="q-note">${esc(T('vista.ninguno'))}</p>`);
  return seccion(T('inicio.retrospectivas'), cuerpo, T('vista.deLaNocheDel', { fecha: W.fechaDeLaFuente(ret.fecha, ret.momento, idioma) }), 'retros-pendientes');
}

/**
 * Las listas a las que llevan las tarjetas de «Qué decidir hoy»: una sección por tarjeta (`#decidir-<clave>`), una
 * ficha por renglón con el enlace a su pedido o el motivo por el que no lo tiene (decisions.js). Lo declarado se decide
 * en un archivo de cada repo, no en un pedido: la sección lo dice y lista los que vencen.
 */
function listasDeDecision(m, { enlaceOperaciones = null, remotoOperaciones = null, ahora = Date.now(), idioma = POR_DEFECTO } = {}) {
  const T = (k, v) => t(idioma, k, v);
  const DEC = require('./decisions.js');
  const todas = DEC.decisiones(m, { operationsRepo: enlaceOperaciones, remoto: remotoOperaciones });
  const medidas = m.decisiones && m.decisiones.estado === 'medido';
  // las listas de dependencias, del vigilante y de tareas son femeninas («Ninguna.»); la de datos declarados, no
  const ul = (items, vacia = 'vista.ninguna') => (items.length ? `<ul class="lista dos">${items.join('')}</ul>` : `<p class="q-note">${esc(T(vacia))}</p>`);
  const out = [];
  for (const [clave, def] of Object.entries(LISTAS_DE_DECISION)) {
    const titulo = T(`inicio.${clave}`);
    if (def.declarados) {
      const dec = m.declarados;
      const vencen = medida(dec) ? (dec.lista || []).filter((d) => { const x = Date.parse(`${d.review_before}T00:00:00Z`); return Number.isFinite(x) && x - ahora <= 7 * DIA; }) : [];
      const cuerpo = medida(dec)
        ? `<p class="q-note">${esc(T('decidir.declaradosDonde'))}</p>${ul(vencen.map((d) => renglonDeLista(null, `${esc(d.id)} · ${esc(T(Date.parse(`${d.review_before}T00:00:00Z`) < ahora ? 'decidir.vencio' : 'decidir.vence', { fecha: d.review_before }))}`)), 'vista.ninguno')}`
        : `<p class="q-note">${esc(conFecha(dec, idioma))}</p>`;
      out.push(seccion(titulo, cuerpo, null, `decidir-${clave}`));
      continue;
    }
    if (!medidas) { out.push(seccion(titulo, `<p class="q-note">${esc(conFecha(m.decisiones, idioma))}</p>`, null, `decidir-${clave}`)); continue; }
    const suyas = todas.filter((d) => d.fuente === def.fuente && d.rubro === def.rubro);
    // la gravedad y las noches que lleva, para que se entienda el orden de la lista
    const gravedadYNoches = (d) => {
      const gravedad = DEC.gravedadNormal(d.severidad);
      const noches = Number.isInteger(d.noches) ? (d.noches === 1 ? T('decidir.unaNoche') : T('decidir.noches', { n: d.noches })) : null;
      return [gravedad ? T(`decidir.gravedad.${gravedad}`) : null, noches].filter(Boolean);
    };
    // todas las listas con la misma forma: el seguimiento adelante, después el id de la ficha, el paquete y sus noches
    const fila = (d) => {
      const nombre = [esc(d.id), d.titulo ? esc(d.titulo) : null, ...gravedadYNoches(d).map(esc)].filter(Boolean).join(' · ');
      return d.enlace && enlace(d.enlace)
        ? renglonDeLista(`<a href="${esc(d.enlace)}">${esc(T('decidir.pedido', { n: d.pr }))}</a>`, nombre)
        : d.sinLugar === 'en_su_tarea' && d.tareas && d.tareas.length ? renglonDeLista(`<a href="/mantenimiento">${esc(DEC.fraseSinLugar('en_su_tareaN', idioma, { tareas: d.tareas.join(', ') }))}</a>`, nombre)
        : d.sinLugar === 'en_su_tarea' || d.sinLugar === 'en_mantenimiento' || d.sinLugar === 'decidida_sin_tarea' ? renglonDeLista(`<a href="/mantenimiento">${esc(DEC.fraseSinLugar(d.sinLugar, idioma))}</a>`, nombre)
          : renglonDeLista(null, `${nombre} · ${esc(DEC.fraseSinLugar(d.sinLugar, idioma, { n: d.pr, tarea: d.tarea, proyecto: d.proyecto || '—' }))}`);
    };
    out.push(seccion(titulo, ul(suyas.map(fila)), T('vista.deLaNocheDel', { fecha: W.fechaDeLaFuente(m.decisiones.fecha, m.decisiones.momento, idioma) }), `decidir-${clave}`));
  }
  return out.join('');
}

/** El nombre de una herramienta como lo dice el manifiesto de su conector; sin conector, el que mandó la máquina. */
function nombreDeHerramienta(plataforma) {
  let m = null;
  try { m = require('../lib/integrations.js').find(plataforma, { kind: 'platform' }); } catch { /* sin conectores, el nombre que llegó */ }
  return m ? m.label : plataforma;
}

/** Si hay más de una herramienta: la organización agregó otra (`deMas`), o las listas en vivo y las tareas que se ven son de dos. */
const variasHerramientas = (vivas, tareas = []) => vivas.some((v) => v.deMas) || new Set([...vivas, ...tareas].map((x) => x.plataforma).filter(Boolean)).size > 1;

/**
 * La falla de una máquina que no supo cuál es la herramienta del equipo (llega sin `plataforma`), si no está ya en
 * `fallas`: la lista de otra herramienta leída a la misma hora, o después, no la tapa. Sí la tapa una lista de la del
 * equipo leída más tarde.
 */
function sinElegir(vivas, fallas) {
  if (fallas.some((f) => !f.plataforma)) return [];
  const cuando = (v) => Date.parse(v.medido_en) || 0;
  const delEquipo = vivas.filter((v) => !v.deMas);
  const leida = Math.max(-Infinity, ...delEquipo.filter((v) => v.estado === 'medido').map(cuando));
  return delEquipo.filter((v) => !v.plataforma && v.estado === 'no_medido' && cuando(v) > leida).sort((a, b) => cuando(b) - cuando(a)).slice(0, 1);
}

/**
 * Las líneas de debajo de «Lo que tenés asignado» cuando hay listas en vivo (`vivas`): de dónde sale cada parte («al día
 * hace N min, desde tu máquina» o «de la noche del dd/mm»), la lectura de la máquina que falló, con su hora y su motivo, y
 * la cuenta de la plataforma que no es de la persona. Con más de una herramienta, cada línea dice de cuál es, y si le falta
 * una parte.
 */
function lineasDeAsignado(j, ahora = Date.now(), idioma = POR_DEFECTO, vivas = []) {
  const T = (k, v) => t(idioma, k, v);
  const out = [];
  const varias = variasHerramientas(vivas);
  const fallas = [...(j.fallas || []), ...(varias ? sinElegir(vivas, j.fallas || []) : [])];
  const deUna = (o, min) => {
    const falta = vivas.some((v) => v.plataforma === o.plataforma && v.medido_en === o.medido_en && v.recortado === true);
    return `${T('inicio.asignadoDeHerramienta', { herramienta: nombreDeHerramienta(o.plataforma), min })}${falta ? ` ${T('inicio.asignadoCortado')}` : ''}`;
  };
  for (const o of j.origenes || []) {
    const min = Math.max(0, Math.round((ahora - Date.parse(o.medido_en)) / 60000));
    if (o.tipo === 'maquina') out.push(varias ? deUna(o, min) : T('inicio.asignadoDeTuMaquina', { min }));
    else if (o.tipo === 'noche') out.push(T('inicio.asignadoDeLaNoche', { fecha: W.fechaDeLaFuente(o.fecha, o.momento, idioma) }));
  }
  for (const f of fallas) {
    const deCual = varias ? { herramienta: f.plataforma ? nombreDeHerramienta(f.plataforma) : T('inicio.herramientaDelEquipo') } : null;
    out.push(T(deCual ? 'inicio.asignadoFalloDeHerramienta' : 'inicio.asignadoFallo', { ...deCual, hora: hora(f.medido_en, idioma), motivo: f.motivo || 'no_medido' }));
  }
  for (const c of j.cuentas || []) out.push(T('inicio.asignadoOtraCuenta', { cuenta: c }));
  return out;
}

function paginaInicio(ctx) {
  const idioma = idiomaDe(ctx);
  const T = (k, v) => t(idioma, k, v);
  const m = ctx.modelo || {};
  if (ctx.quien.rol === 'maintainer') {
    const filas = filasInicioMantenedor(m, { ahora: ctx.ahora, enlaceOperaciones: ctx.enlaceOperaciones, idioma, esperan: ctx.esperan });
    // mientras alguna ficha carga, la página se recarga sola
    return layout(filas.some((f) => f.estado === 'cargando') ? { ...ctx, recargar: 10 } : ctx, T('pestana.inicio'), seccion(T('inicio.queDecidir'), `<div class="grid">${filas.map((f) => tile(f, idioma)).join('')}</div>`, T('inicio.cadaFicha')) + prsTrabados(m.prs, idioma, nombradorDeProductos(m.productos)) + retrosPendientes(m.retros, idioma) + listasDeDecision(m, { enlaceOperaciones: ctx.enlaceOperaciones, remotoOperaciones: ctx.remotoOperaciones, ahora: ctx.ahora, idioma }), T('inicio.ledeMantiene'));
  }
  const d = inicioDev(m, { ahora: ctx.ahora, idioma });
  const corridasPestana = (ctx.pestanas || []).some((p) => p.id === 'corridas');
  const filaNo = (titulo, motivo) => `<div class="tile blind">${chip('blind', T('vista.noMedido'))}<div class="t-label">${esc(titulo)}</div><div class="t-den">${esc(motivo)}</div></div>`;
  const corr = d.corridas.estado === 'medido'
    ? `<div class="tile">${chip('', T('inicio.tuyas'))}<div class="t-label">${esc(T('inicio.tusCorridas'))}</div><div class="t-val">${esc(T('inicio.corridasEn7', { n: d.corridas.en7dias }))}</div><div class="t-den">${esc(d.corridas.ultima ? T('inicio.laUltima', { fecha: d.corridas.ultima }) : T('inicio.ningunaTodavia'))}</div>${corridasPestana ? `<div class="t-foot"><a href="/corridas">${esc(T('inicio.verEnCorridas'))}</a></div>` : ''}</div>`
    : filaNo(T('inicio.tusCorridas'), d.corridas.motivo);
  // cada renglón: el enlace (o el marcador vacío) y el texto; sin enlace, el número va con el texto
  const lista = (items, fmt) => (items.length ? `<ul class="lista dos">${items.map((x) => renglonDeLista(...fmt(x))).join('')}</ul>` : `<p class="q-note">${esc(T('vista.ninguno'))}</p>`);
  const prs = d.prs.estado === 'medido' ? lista(d.prs.lista, (p) => renglonDePr(p, idioma, nombradorDeProductos(m.productos))) : filaNo(T('inicio.tusPrs'), d.prs.motivo);
  // con más de una herramienta, cada tarea dice de cuál es: dos pueden tener el mismo número
  const listaDeTareas = (items, enVivo = []) => {
    const nombres = new Map(variasHerramientas(enVivo, items) ? [...new Set(items.map((p) => p.plataforma))].map((x) => [x, nombreDeHerramienta(x)]) : []);
    return lista(items, (p) => renglonDePedido(p, idioma, nombres.get(p.plataforma)));
  };
  const ped = d.pedidos.estado === 'medido' ? listaDeTareas(d.pedidos.lista) : filaNo(T('inicio.loAsignado'), d.pedidos.motivo);
  const proy = d.proyectos.estado === 'medido' ? lista(d.proyectos.lista, (p) => [null, esc(p)]) : filaNo(T('inicio.tusProyectos'), d.proyectos.motivo);
  const sinMedirAsignado = Array.isArray(d.pedidos.sin_medir) && d.pedidos.sin_medir.length ? `<p class="q-note">${esc(T('inicio.asignadoSinMedir', { proyectos: d.pedidos.sin_medir.join(', ') }))}</p>` : '';
  // con listas en vivo de sus máquinas, lo de la noche se junta con ellas y la línea fija del atraso
  // deja lugar a la de cada origen; sin ellas, lo de siempre
  const vivas = Array.isArray(ctx.asignadosEnVivo) ? ctx.asignadosEnVivo : [];
  let asignado = `${ped}${sinMedirAsignado}<p class="q-note">${esc(T('inicio.asignadoAtraso'))}</p>`;
  if (vivas.length) {
    const j = require('./access.js').juntarAsignados({ noche: m.pedidos, vivas, identidades: ctx.identidades });
    const cuerpo = j.estado === 'medido' ? listaDeTareas(j.lista, vivas) : filaNo(T('inicio.loAsignado'), d.pedidos.motivo || T('vista.noMedido'));
    asignado = `${cuerpo}${sinMedirAsignado}${lineasDeAsignado(j, ctx.ahora, idioma, vivas).map((l) => `<p class="q-note">${esc(l)}</p>`).join('')}`;
  }
  return layout(ctx, T('pestana.inicio'), [
    seccion(T('inicio.tusCorridas'), `<div class="grid">${corr}</div>`),
    seccion(T('inicio.tusPrs'), `${prs}${d.prs.sin_medir.length ? `<p class="q-note">${esc(T('inicio.prsSinMedir', { proyectos: d.prs.sin_medir.join(', ') }))}</p>` : ''}`),
    seccion(T('inicio.loAsignado'), asignado),
    seccion(T('inicio.tusProyectos'), proy),
  ].join(''), T('inicio.ledePersona'));
}

/**
 * Las estimaciones de cada producto, de las fotos por proyecto: una fila por repo de historias y épica (el id de una
 * épica sólo la nombra dentro de su repo) y el total del producto. Un repo sin registro dice «sin estimaciones»; una
 * foto vieja, o anterior a las estimaciones, «no medido»: no se midió. Devuelve `[{ producto, repos: [{ repo, estado,
 * texto, ilegibles, filas }], total }]`.
 */
function filasEstimaciones(m, { idioma = POR_DEFECTO } = {}) {
  const T = (k, v) => t(idioma, k, v);
  const productos = Array.isArray(m.productos) ? m.productos : [];
  const snaps = medida(m.proyectos) && Array.isArray(m.proyectos.lista) ? m.proyectos.lista : [];
  const redondo = (n) => Math.round(n * 100) / 100;
  return productos.map((p) => {
    const suyas = snaps.filter((s) => (p.proyectos || []).includes(s.proyecto));
    const repos = suyas.map((s) => {
      const e = s.estimaciones;
      if (s.vieja) return { repo: s.repo, estado: 'no_medido', texto: T('vista.noMedidoCon', { motivo: T('proyectos.est.fotoVieja', { fecha: s.fecha ? W.fechaDeLaFuente(s.fecha, s.momento, idioma) : T('proyectos.sinFecha') }) }), ilegibles: 0, filas: [] };
      if (!e) return { repo: s.repo, estado: 'no_medido', texto: T('vista.noMedidoCon', { motivo: T('proyectos.est.fotoAnterior') }), ilegibles: 0, filas: [] };
      if (e.estado === 'no_medido') return { repo: s.repo, estado: 'no_medido', texto: T('vista.noMedidoCon', { motivo: e.motivo || T('vista.noMedido') }), ilegibles: 0, filas: [] };
      const filas = (s.epicas || []).filter((x) => x && x.estimacion).map((x) => ({ epica: x.id, titulo: x.titulo || null, ...x.estimacion }));
      if (e.estado === 'sin_registro' || !filas.length) return { repo: s.repo, estado: 'sin_estimaciones', texto: T('proyectos.est.sinEstimaciones'), ilegibles: e.ilegibles || 0, filas: [] };
      return { repo: s.repo, estado: 'medido', texto: null, ilegibles: e.ilegibles || 0, filas };
    });
    const filas = repos.flatMap((r) => r.filas);
    let total = null;
    if (filas.length) {
      const unidades = [...new Set(filas.map((f) => f.unidad))];
      const suma = (vals) => { const v = vals.filter((x) => x !== null && x !== undefined); return v.length ? redondo(v.reduce((a, b) => a + b, 0)) : null; };
      // lo real del producto es parcial si alguna épica sigue abierta: se suma lo que hay y se dice
      const real = suma(filas.map((f) => f.real && f.real.suma));
      const parcial = (vals) => vals.some((x) => x === null || x === undefined);
      if (unidades.length === 1 && unidades[0]) {
        const conRango = filas.filter((f) => f.rango);
        total = { unidad: unidades[0], min: suma(conRango.map((f) => f.rango.min)), max: suma(conRango.map((f) => f.rango.max)), plan: suma(filas.map((f) => f.suma_plan)), vigente: suma(filas.map((f) => f.suma_vigente)), real,
          parciales: { rango: conRango.length < filas.length, plan: parcial(filas.map((f) => f.suma_plan)), vigente: parcial(filas.map((f) => f.suma_vigente)) } };
      } else if (filas.every((f) => f.en_horas)) {
        total = { unidad: 'hours', min: suma(filas.map((f) => f.en_horas.min)), max: suma(filas.map((f) => f.en_horas.max)), plan: suma(filas.map((f) => f.en_horas.plan)), vigente: suma(filas.map((f) => f.en_horas.vigente)), real,
          parciales: { rango: parcial(filas.map((f) => f.en_horas.min)), plan: parcial(filas.map((f) => f.en_horas.plan)), vigente: parcial(filas.map((f) => f.en_horas.vigente)) } };
      } else {
        // alguna no pasa a horas (puntos sin tasa): las sumas de lo vigente por unidad, sin un total inventado
        const porUnidad = {};
        for (const f of filas) {
          if (f.unidad && f.suma_vigente !== null) porUnidad[f.unidad] = redondo((porUnidad[f.unidad] || 0) + f.suma_vigente);
          for (const [u, v] of Object.entries(f.sumas_por_unidad || {})) porUnidad[u] = redondo((porUnidad[u] || 0) + v);
        }
        // una épica que no suma nada (sólo un rango, sin historias estimadas) deja la suma parcial
        total = { unidad: null, por_unidad: porUnidad, real, parciales: { vigente: filas.some((f) => f.suma_vigente === null && !Object.keys(f.sumas_por_unidad || {}).length) } };
      }
      total.parciales.real = filas.some((f) => !f.real || !f.real.cerrada);
      // un repo del producto que no se midió deja todo el total parcial: faltan sus épicas
      total.faltaUnRepo = repos.some((r) => r.estado === 'no_medido');
      if (total.faltaUnRepo) for (const k of ['rango', 'plan', 'vigente', 'real']) total.parciales[k] = true;
    }
    return { producto: p.producto, repos, total, sin_fotos: !suyas.length };
  });
}

function paginaProyectos(ctx) {
  const idioma = idiomaDe(ctx);
  const T = (k, v) => t(idioma, k, v);
  const titulo = T('pestana.proyectos');
  const m = ctx.modelo || {};
  // las fichas de la organización del tablero nocturno, en una grilla arriba de la tabla; no dependen de la lista de
  // productos. Sólo las trae el modelo de quien mantiene: el de una persona no tiene `fichas`, y su página no cambia
  const [grilla] = fichasDelTablero.seccionesDe(m.fichas, 'proyectos', { sinPreguntas: true, idioma });
  const fichas = m.fichas === null
    ? `<p class="q-note" id="fichas-calculando">${esc(T('fichas.calculando'))}</p>`
    : (grilla ? `<div id="fichas-proyectos">${seccion(T('proyectos.fichas'), grilla.html)}</div>` : '');
  if (m.proyectos && m.proyectos.lista === null) return layout(ctx, titulo, fichas + seccion(titulo, `<p class="q-note">${esc(fraseDe(m.proyectos, idioma))}</p>`));
  // sin repos.json (o ilegible) no se sabe qué productos hay: «no medido», nunca «ningún producto»
  if (m.productosFuente && m.productosFuente.estado === 'no_medido') return layout(ctx, titulo, fichas + seccion(titulo, `<p class="q-note">${esc(T('proyectos.sinLista', { motivo: fraseDe(m.productosFuente, idioma) }))}</p>`));
  const { filas, totales } = filasProyectos(m, { idioma });
  const noMedido = (motivo) => esc(T('vista.noMedidoCon', { motivo }));
  const celdaDep = (d) => {
    if (d.estado === 'no_medido') return `<td class="nm" colspan="3">${noMedido(d.motivo)}</td>`;
    // la fecha no parte renglón: en una columna angosta se partiría en dos
    const fecha = (x) => (x && x.fecha ? `<span class="fecha">${esc(W.marcaSiTieneHora(x.fecha, 'fecha') || String(x.fecha).slice(0, 10))}</span>` : '—');
    const atraso = d.produccion ? T('proyectos.atrasoSinComparar') : T('proyectos.atrasoSinProduccion');
    const prod = `${fecha(d.produccion)}${d.produccion_atrasada === true ? ` · <b>${esc(T('proyectos.atrasada'))}</b>` : (d.produccion_atrasada === null ? ` · ${esc(atraso)}` : '')}`;
    const ea = d.aprobacion && typeof d.aprobacion === 'object' ? d.aprobacion.estado : d.aprobacion;
    const apr = !ea ? '—' : esc(APROBACIONES.includes(ea) ? T(`proyectos.aprob.${ea}`) : T('proyectos.aprob.sinMedir', { motivo: motivoDeDespliegue(d.aprobacion && d.aprobacion.motivo, idioma) }));
    return `<td>${fecha(d.staging)}</td><td>${prod}</td><td>${apr}${d.main === 'roto' ? ` · <b>${esc(T('proyectos.mainRoto'))}</b>` : ''}</td>`;
  };
  const filasHtml = filas.map((f) => `<tr data-producto="${esc(f.producto)}" data-por-proyecto="${esc(JSON.stringify(f.por_proyecto || {}))}"><th scope="row">${esc(f.producto)}${f.compartido ? ` <span class="nota">${esc(T('proyectos.compartido', { n: f.compartido }))}</span>` : ''}${f.fuente_no_medida ? ` <span class="nota nm">${esc(f.fuente_no_medida)}</span>` : ''}</th>${f.medido
    ? `<td>${esc(T('proyectos.enCursoCelda', { n: f.en_curso, revision: f.en_revision }))}</td>${f.edad.estado === 'medido'
      ? `<td>${esc(T('proyectos.paradasCelda', { paradas: f.paradas, conFecha: f.en_curso - f.sin_medir, sinMedir: f.sin_medir }))}</td><td>${esc(T('proyectos.edadCelda', { d1: f.edad.d1, d2: f.edad.d2, n1: f.edad.mas_de_d1, n2: f.edad.mas_de_d2 }))}</td>`
      : `<td class="nm" colspan="2">${noMedido(f.edad.motivo)}</td>`}<td>${f.bloqueadas}</td>`
    : `<td class="nm" colspan="4">${f.sin_stories ? esc(f.motivo) : noMedido(f.motivo)}</td>`}${celdaDep(f.despliegues)}<td>${esc(f.vigilado === null ? T('vista.noMedido') : T(f.vigilado ? 'vista.si' : 'vista.no'))}</td><td>${f.vivas === null ? esc(T('vista.noMedido')) : esc(f.vivas)}</td><td${f.paridad.estado === 'no_medido' ? ' class="nm"' : ''}>${esc(f.paridad.texto)}</td></tr>`).join('');
  // el encabezado nombra los días de la configuración; sin ellos, sin número
  const d1 = totales.edad.estado === 'medido' ? totales.edad.d1 : null;
  const cab = ['producto', 'enCurso', d1 === null ? 'paradasSinDias' : 'paradas', 'edad', 'bloqueadas', 'enPrueba', 'enProduccion', 'aprobacion', 'vigilado', 'vivas', 'paridad'].map((k) => `<th>${esc(T(`proyectos.col.${k}`, { dias: d1 }))}</th>`).join('');
  const tabla = `<label class="filtro">${esc(T('proyectos.filtrar'))} <input type="search" data-filtro="proyectos"></label><div class="card tbl-wrap"><table class="tabla" id="proyectos"><thead><tr>${cab}</tr></thead><tbody>${filasHtml}</tbody></table></div>`;
  // el total lleva la plantilla del filtrado: el navegador la llena con las filas que quedan
  const sinDias = totales.paradas_total === null;
  const pie = `<p class="q-note" id="proyectos-totales" data-plantilla="${esc(T(sinDias ? 'proyectos.totalesFiltradoSinDias' : 'proyectos.totalesFiltrado'))}">${esc(sinDias
    ? T('proyectos.totalesSinDias', { enCurso: totales.en_curso_total, motivo: totales.edad.motivo })
    : T('proyectos.totales', { enCurso: totales.en_curso_total, paradas: totales.paradas_total, sinMedir: totales.sin_medir_total }))}</p><p class="q-note">${esc(T('proyectos.vivasCuentan'))}</p>`;
  return layout(ctx, titulo, fichas + seccion(T('proyectos.comoVa'), filas.length ? tabla + pie : `<p class="q-note">${esc(T('proyectos.ninguno'))}</p>`) + seccionEstimaciones(m, idioma), T('proyectos.lede'));
}

/** La sección «Estimaciones» de Proyectos: por producto, una fila por repo y épica, y el total del producto. */
function seccionEstimaciones(m, idioma) {
  const T = (k, v) => t(idioma, k, v);
  const productos = filasEstimaciones(m, { idioma });
  if (!productos.length) return '';
  const U = { hours: T('proyectos.est.u.hours'), days: T('proyectos.est.u.days'), points: T('proyectos.est.u.points') };
  const con = (v, u) => (v === null || v === undefined ? '—' : `${v} ${U[u] || ''}`.trim());
  const rango = (min, max, u) => (min === null || min === undefined || max === null || max === undefined ? T('proyectos.est.sinRango') : `${min}–${max} ${U[u] || ''}`.trim());
  const porUnidad = (o) => Object.entries(o || {}).map(([u, v]) => con(v, u)).join(' · ') || '—';
  const vigente = (f) => {
    const marca = f.fuera === 'encima' ? T('proyectos.est.encima', { por: con(f.por, f.unidad) }) : (f.fuera === 'debajo' ? T('proyectos.est.debajo', { por: con(f.por, f.unidad) }) : null);
    const valor = f.unidad ? con(f.suma_vigente, f.unidad) : porUnidad(f.sumas_por_unidad);
    return `${esc(valor)}${marca ? ` · <b>${esc(marca)}</b>` : ''}${f.motivo ? ` <span class="nota">${esc(f.motivo)}</span>` : ''}`;
  };
  const real = (r) => {
    if (!r) return '—';
    if (r.cerrada) return esc(con(r.suma, 'hours'));
    return esc(`${r.suma === null ? '—' : con(r.suma, 'hours')} · ${T('proyectos.est.abierta', { n: r.faltan === null ? '?' : r.faltan })}`);
  };
  const cab = [T('proyectos.est.col.producto'), T('proyectos.est.col.repoYEpica'), T('proyectos.est.col.rango'), T('proyectos.est.col.plan'), T('proyectos.est.col.vigente'), T('proyectos.est.col.real')].map((x) => `<th>${esc(x)}</th>`).join('');
  const filas = [];
  for (const p of productos) {
    if (p.sin_fotos) { filas.push(`<tr data-producto="${esc(p.producto)}"><th scope="row">${esc(p.producto)}</th><td class="nm" colspan="5">${esc(T('vista.noMedidoCon', { motivo: T('proyectos.sinFoto') }))}</td></tr>`); continue; }
    for (const r of p.repos) {
      const ileg = r.ilegibles ? ` <span class="nota">${esc(T(r.ilegibles === 1 ? 'proyectos.est.ilegibles1' : 'proyectos.est.ilegibles', { n: r.ilegibles }))}</span>` : '';
      if (!r.filas.length) { filas.push(`<tr data-producto="${esc(p.producto)}"><th scope="row">${esc(p.producto)}</th><td>${esc(`${p.producto} · ${r.repo}`)}</td><td${r.estado === 'no_medido' ? ' class="nm"' : ''} colspan="4">${esc(r.texto)}${ileg}</td></tr>`); continue; }
      r.filas.forEach((f, i) => {
        const nombre = `${p.producto} · ${r.repo} · ${T('proyectos.est.epica', { id: f.epica })}${f.titulo ? ` — ${f.titulo}` : ''}`;
        const u = f.unidad || (f.rango && f.rango.unidad);
        filas.push(`<tr data-producto="${esc(p.producto)}"><th scope="row">${esc(p.producto)}</th><td>${esc(nombre)}${i === 0 ? ileg : ''}</td><td>${esc(f.rango ? rango(f.rango.min, f.rango.max, f.unidad ? f.unidad : f.rango.unidad) : T('proyectos.est.sinRango'))}</td><td>${esc(f.unidad ? con(f.suma_plan, u) : '—')}</td><td>${vigente(f)}</td><td>${real(f.real)}</td></tr>`);
      });
    }
    if (p.total) {
      const tt = p.total;
      // una suma a la que le falta alguna épica lo dice: un total parcial no se lee como completo
      const marca = (texto, falta, motivo = 'proyectos.est.parcial') => (falta && texto !== '—' ? `${texto} ${T(motivo)}` : texto);
      // lo real es parcial porque alguna épica sigue abierta; sólo un repo sin medir deja afuera épicas
      const motivoReal = tt.faltaUnRepo ? 'proyectos.est.parcial' : 'proyectos.est.parcialAbierta';
      const celdas = tt.unidad
        ? `<td>${esc(marca(rango(tt.min, tt.max, tt.unidad), tt.parciales.rango && tt.min !== null))}</td><td>${esc(marca(con(tt.plan, tt.unidad), tt.parciales.plan))}</td><td>${esc(marca(con(tt.vigente, tt.unidad), tt.parciales.vigente))}</td>`
        : `<td colspan="3">${esc(marca(T('proyectos.est.porUnidad', { sumas: porUnidad(tt.por_unidad) }), tt.parciales.vigente))}</td>`;
      filas.push(`<tr class="total" data-producto="${esc(p.producto)}"><th scope="row">${esc(p.producto)}</th><td><b>${esc(T('proyectos.est.totalDelProducto'))}</b></td>${celdas}<td>${esc(marca(tt.real === null ? '—' : con(tt.real, 'hours'), tt.parciales.real, motivoReal))}</td></tr>`);
    }
  }
  const tabla = `<div class="card tbl-wrap"><table class="tabla" id="tabla-estimaciones"><thead><tr>${cab}</tr></thead><tbody>${filas.join('')}</tbody></table></div>`;
  return seccion(T('proyectos.estimaciones'), `<p class="q-note">${esc(T('proyectos.est.lede'))}</p>${tabla}`, null, 'estimaciones');
}

function paginaArnes(ctx) {
  const idioma = idiomaDe(ctx);
  const T = (k, v) => t(idioma, k, v);
  const lineas = filasArnes(ctx.modelo || {}, { ahora: ctx.ahora, version: ctx.version, ultima: ctx.ultima, idioma });
  // las suites rojas, una por renglón, con las nuevas marcadas
  const subLista = (l) => (l.lista && l.lista.length ? `<details class="sub"><summary>${esc(T('arnes.verCuales'))}</summary><ul>${l.lista.map((x) => (x.nueva ? `<li class="nueva">${esc(x.nombre)} <b>${esc(T('arnes.nueva'))}</b></li>` : `<li>${esc(x.nombre)}</li>`)).join('')}</ul></details>` : '');
  const li = lineas.map((l) => `<li class="${l.estado === 'medido' ? '' : 'nm'}"><span class="pieza">${esc(l.titulo)}</span><span class="estado">${esc(l.texto)}${subLista(l)}</span><span class="marca">${l.estado === 'medido' ? `<span class="pill">${esc(T('vista.medido'))}</span>` : `<span class="pill nm">${esc(T('vista.noMedido'))}</span>`}</span></li>`).join('');
  // las fichas del tablero nocturno, por pregunta; sin el modelo de fichas (una prueba que no las pide) no hay nada
  const m = ctx.modelo || {};
  const porPregunta = fichasDelTablero.seccionesDe(m.fichas, 'arnes', idioma).map((s) => seccion(s.titulo, s.html)).join('');
  const ocultas = fichasDelTablero.avisoDeOcultas(m.fichas, idioma);
  // `null`: el sitio todavía no las calculó (el primer refresco); aparecen solas
  const calculando = m.fichas === null ? `<p class="q-note" id="fichas-calculando">${esc(T('fichas.calculando'))}</p>` : '';
  const fichas = calculando + porPregunta + (ocultas ? `<p class="q-note" id="fichas-ocultas">${esc(ocultas)}</p>` : '');
  return layout(ctx, T('pestana.arnes'), seccion(T('arnes.comoEsta'), `<ul class="lista">${li}</ul>`) + fichas, T('arnes.lede'));
}

/** Lo mismo que Inicio, como datos (para /api/inicio). */
// sale como JSON, sin pasar por layout(): las marcas de momento quedan como su texto en UTC
function inicioJson(ctx) { return W.sinMarcas(inicioJsonCrudo(ctx)); }
function inicioJsonCrudo(ctx) {
  const idioma = idiomaDe(ctx);
  if (ctx.quien.rol === 'maintainer') return { rol: 'maintainer', filas: filasInicioMantenedor(ctx.modelo || {}, { ahora: ctx.ahora, enlaceOperaciones: ctx.enlaceOperaciones, idioma, esperan: ctx.esperan }) };
  const d = inicioDev(ctx.modelo || {}, { ahora: ctx.ahora, idioma });
  const vivas = Array.isArray(ctx.asignadosEnVivo) ? ctx.asignadosEnVivo : [];
  if (vivas.length) {
    // con listas en vivo de sus máquinas, lo mismo que dibuja la página: lo juntado y las líneas de origen
    const j = require('./access.js').juntarAsignados({ noche: (ctx.modelo || {}).pedidos, vivas, identidades: ctx.identidades });
    d.pedidos = { estado: j.estado, ...(j.estado === 'medido' ? {} : { motivo: d.pedidos.motivo }), lista: j.estado === 'medido' ? j.lista : [], sin_medir: d.pedidos.sin_medir, lineas: lineasDeAsignado(j, ctx.ahora, idioma, vivas) };
  }
  return { rol: 'person', ...d };
}

function paginaSimple(titulo, texto, ctx = {}) { return layout(ctx, titulo, `<p class="lede">${esc(texto)}</p>`); }
// la entrada de un proveedor con más de una puerta (la de los invitados del directorio). Sólo direcciones del
// propio sitio: `id` elige la vía
const paginaEntrar = (vias, ctx = {}) => layout(ctx, t(idiomaDe(ctx), 'entrar.titulo'), `<ul class="lista">${vias.map((v) => `<li><a href="/auth/login${v.id ? `?via=${encodeURIComponent(v.id)}` : ''}">${esc(v.texto)}</a></li>`).join('')}</ul>`,
  t(idiomaDe(ctx), 'entrar.lede'));
// un ingreso rechazado, con la frase del proveedor y, si la hay, por dónde seguir (una dirección del propio sitio)
const paginaNoEntro = (pantalla, enlace, ctx = {}) => layout(ctx, t(idiomaDe(ctx), 'noEntro.titulo'), `<p class="lede">${esc(pantalla)}</p>${enlace && /^\/[^/\\]/.test(enlace.href) ? `<p><a href="${esc(enlace.href)}">${esc(enlace.texto)}</a></p>` : ''}`);
// quien pasó el proveedor y no está en la lista del sitio: con qué cuenta entró, a quién
// pedírselo (sin nombrar a nadie: no ve ningún dato) y cómo entrar con otra
const paginaSinRol = (ctx) => {
  const idioma = idiomaDe(ctx);
  const T = (k, v) => t(idioma, k, v);
  const cuenta = ctx.quien ? ctx.quien.correoDeIngreso || ctx.quien.email : '';
  return layout({ quien: ctx.quien, sesion: ctx.sesion, idioma, url: ctx.url }, T('sinRol.titulo'), [
    `<p class="lede">${esc(T('sinRol.entraste', { cuenta }))}</p>`,
    `<p>${esc(T('sinRol.pedile'))}</p>`,
    `<p>${esc(T('sinRol.otraAntes'))}<a href="/auth/login?otra=1">${esc(T('sinRol.otraEnlace'))}</a>${esc(T('sinRol.otraDespues'))}</p>`,
  ].join(''));
};
// la vuelta de Salir: no redirige sola (con una sola puerta, entrar de nuevo sería automático) y ofrece las entradas:
// con más de una puerta (`ctx.vias`), cada puerta en vez de «Entrar de nuevo»
const paginaSaliste = (ctx = {}) => {
  const idioma = idiomaDe(ctx);
  const entradas = Array.isArray(ctx.vias) && ctx.vias.length > 1
    ? ctx.vias.map((v) => `<li><a href="/auth/login${v.id ? `?via=${encodeURIComponent(v.id)}` : ''}">${esc(v.texto)}</a></li>`).join('')
    : `<li><a href="/auth/login">${esc(t(idioma, 'saliste.entrarDeNuevo'))}</a></li>`;
  return layout({ idioma, url: ctx.url }, t(idioma, 'saliste.titulo'), [
    `<p class="lede">${esc(t(idioma, 'saliste.texto'))}</p>`,
    ctx.sinInvalidar ? `<p class="q-note">${esc(t(idioma, 'saliste.sinInvalidar'))}</p>` : '',
    `<ul class="lista">${entradas}<li><a href="/auth/login?otra=1">${esc(t(idioma, 'saliste.otraCuenta'))}</a></li></ul>`,
  ].join(''));
};
const paginaSinMantenedores = (ctx) => layout({ quien: ctx.quien, sesion: ctx.sesion, idioma: idiomaDe(ctx), url: ctx.url }, t(idiomaDe(ctx), 'sinMantenedores.titulo'), `<p class="lede">${esc(t(idiomaDe(ctx), 'sinMantenedores.texto'))}</p>`);
const paginaFrenado = ({ desde, idioma = POR_DEFECTO, url = null }) => layout({ idioma, url }, t(idioma, 'frenado.titulo'), `<p class="lede">${esc(t(idioma, 'frenado.texto', { desde: W.marca(desde) || hora(desde, idioma) }))}</p>`);
// se recarga sola cada 5 segundos hasta que el sitio tenga lo que necesita
const paginaCargando = (ctx = {}) => layout({ ...ctx, recargar: 5 }, t(idiomaDe(ctx), 'cargando.titulo'), `<p class="lede">${esc(t(idiomaDe(ctx), 'cargando.texto'))}</p>`);

module.exports = {
  renglonDePr, renglonDePedido, nombradorDeProductos,
  hora, FRASES, frasesEn, fraseDe, conFecha, filasInicioMantenedor, inicioDev, filasProyectos, filasEstimaciones, filasArnes,
  paginaInicio, paginaProyectos, paginaArnes, inicioJson, listasDeDecision,
  paginaSimple, paginaEntrar, paginaNoEntro, paginaSinRol, paginaSaliste, paginaSinMantenedores, paginaFrenado, paginaCargando, layout, umbralValido,
  idiomaDe, selectorDeIdioma,
};
