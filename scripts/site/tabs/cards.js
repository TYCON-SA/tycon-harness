'use strict';
/*
 * cards.js — las fichas del tablero nocturno que el sitio muestra con su estilo.
 *
 * Una sola cuenta: cada ficha sale del modelo que arma `colectar()` de scripts/nightly/dashboard/dashboard.js, el mismo que
 * dibuja la página del tablero. Acá no se recalcula ninguna métrica: se elige la ficha, se proyecta por LISTA BLANCA y se
 * le pone su título fijo. De cada una llegan al modelo del sitio sólo el estado, el número, su denominador, la fecha y el
 * motivo de una lista cerrada; nunca un texto de la fuente (un título o un diagnóstico puede nombrar un repo de un cliente).
 *
 * La lista `FICHAS` es la lista de las fichas del sitio: la guía la copia, una prueba la compara con las fichas que arma el
 * tablero, y `site.hidden_cards` (operations.json) oculta las que una organización no usa. Una ficha oculta no entra al
 * modelo que va a la vista.
 */
const fs = require('fs');
const path = require('path');
const { juzgar, esc, chip, DENOMINADORES } = require('../../nightly/dashboard/common.js');
const { t } = require('../texts.js');
const W = require('../when.js');

/** Las seis preguntas del tablero; la ficha dice a cuál pertenece por su posición. */
const PREGUNTAS = Object.freeze([0, 1, 2, 3, 4, 5].map((n) => t('es', `ficha.pregunta${n}`)));

const PESTANAS = Object.freeze(['arnes', 'proyectos', 'corridas']);
// las causas con nombre propio en «por qué volvió» (scripts/metrics/rework-causes.json, más la que no declaró)
const CAUSAS = Object.freeze(['defecto-propio', 'cambio-de-requisito', 'deuda-declarada', 'descubrimiento', 'sin-declarar']);

/**
 * `id` fijo (es lo que `site.hidden_cards` nombra: no se renombra), `pregunta` (posición en PREGUNTAS), `pestana`, `titulo` y
 * `paraQue` (texto fijo, el de la guía), `de` (dónde está en el modelo del tablero: panel y clave), `formato` (cómo se escribe
 * el número) y `clave` (la del umbral de sources.json que le pone color; '' si no tiene).
 */
const DEFINICIONES = [
  { id: 'contrato_v2', pregunta: 0, pestana: 'arnes', de: ['extra', 'contrato_v2'], formato: 'pct', clave: 'contrato_v2' },
  { id: 'fechas_declaradas', pregunta: 0, pestana: 'arnes', de: ['extra', 'fechas_declaradas'], formato: 'pct', clave: '' },
  { id: 'backlog', pregunta: 1, pestana: 'proyectos', de: ['extra', 'backlog'], formato: 'entero', clave: '' },
  { id: 'estados_sin_diccionario', pregunta: 1, pestana: 'proyectos', de: ['extra', 'estados_sin_diccionario'], formato: 'entero', clave: '' },
  { id: 'tiempo_por_etapa', pregunta: 1, pestana: 'proyectos', de: ['extra', 'tiempo_por_etapa'], formato: 'num1', clave: '', unidadDelValor: 'dias' },
  { id: 'edad_estado', pregunta: 1, pestana: 'proyectos', de: ['extra', 'edad_estado'], formato: 'entero', clave: '' },
  { id: 'sin_historia', pregunta: 1, pestana: 'proyectos', de: ['extra', 'sin_historia'], formato: 'pct', clave: '' },
  { id: 'dod', pregunta: 2, pestana: 'arnes', de: ['mejora', 'dod'], formato: 'pct', clave: 'dod' },
  { id: 'rework', pregunta: 2, pestana: 'arnes', de: ['mejora', 'rework'], formato: 'pct', clave: 'rework' },
  { id: 'rework_por_causa', pregunta: 2, pestana: 'arnes', de: ['extra', 'rework_por_causa'], formato: 'entero', clave: '' },
  { id: 'rework_por_mes', pregunta: 2, pestana: 'arnes', de: ['extra', 'rework_por_mes'], formato: 'entero', clave: '' },
  { id: 'rework_por_carril', pregunta: 2, pestana: 'arnes', de: ['extra', 'rework_por_carril'], formato: 'entero', clave: '' },
  { id: 'mutacion', pregunta: 3, pestana: 'arnes', de: ['local', 'mutacion'], formato: 'pct', clave: 'mutacion' },
  { id: 'cobertura_tocada_evaluo', pregunta: 3, pestana: 'arnes', de: ['local', 'cobertura_tocada'], formato: 'pct', clave: 'cobertura_tocada_evaluo' },
  { id: 'qa_guia', pregunta: 3, pestana: 'arnes', de: ['local', 'qa_guia'], formato: 'pct', clave: 'qa_guia' },
  { id: 'gates_dur', pregunta: 3, pestana: 'arnes', de: ['local', 'gates_dur'], formato: 'num1', clave: '', unidadDelValor: 'segundos' },
  { id: 'bloqueos', pregunta: 4, pestana: 'corridas', de: ['local', 'bloqueos'], formato: 'entero', clave: '' },
  { id: 'frenos', pregunta: 4, pestana: 'arnes', de: ['local', 'frenos'], formato: 'entero', clave: '' },
  { id: 'evidencia_cierre', pregunta: 4, pestana: 'arnes', de: ['local', 'evidencia_cierre'], formato: 'pct', clave: '' },
  { id: 'escapes_regla_dominante', pregunta: 4, pestana: 'arnes', de: ['local', 'escapes_dom'], expr: 'escapesDom', formato: 'pct', clave: 'escapes_regla_dominante' },
  { id: 'reglas_candidatas', pregunta: 4, pestana: 'arnes', de: ['poda', 'candidatas'], formato: 'entero', clave: '' },
  { id: 'reglas_probadas', pregunta: 4, pestana: 'arnes', de: ['poda', 'probadas'], formato: 'pct', clave: '' },
  { id: 'revisores_costo_beneficio', pregunta: 4, pestana: 'arnes', de: ['poda', 'revisores'], formato: 'entero', clave: '' },
  { id: 'corridas', pregunta: 4, pestana: 'corridas', de: ['local', 'corridas'], formato: 'num1', clave: '' },
  { id: 'pasos', pregunta: 4, pestana: 'corridas', de: ['local', 'pasos'], formato: 'redondo', clave: '' },
  { id: 'carriles', pregunta: 4, pestana: 'arnes', de: ['local', 'carriles'], formato: 'entero', clave: '' },
  { id: 'vueltas_atras', pregunta: 4, pestana: 'arnes', de: ['local', 'vueltas_atras'], formato: 'entero', clave: '' },
  { id: 'origen_freno', pregunta: 4, pestana: 'arnes', de: ['local', 'origen_freno'], formato: 'entero', clave: '' },
  { id: 'bus_factor', pregunta: 5, pestana: 'proyectos', de: ['local', 'bus_factor'], formato: 'entero', clave: 'bus_factor_productos_en_riesgo' },
  { id: 'sin_pipeline_de_prod', pregunta: 5, pestana: 'proyectos', de: ['extra', 'sin_prod'], formato: 'entero', clave: '' },
];
// el título y el para qué de cada ficha viven en la tabla de textos del sitio (`ficha.<id>.*`); acá, en castellano, como
// los copia la guía. La pantalla los pide en el idioma de la página con `tituloDe` y `paraQueDe`
const FICHAS = Object.freeze(DEFINICIONES.map((f) => Object.freeze({ ...f, titulo: t('es', `ficha.${f.id}.titulo`), paraQue: t('es', `ficha.${f.id}.paraQue`) })));

/**
 * Las fichas que la página del tablero arma con `F(...)` y que el sitio ya mostraba antes de esta lista (Inicio, Proyectos y
 * Arnés), por la expresión de su métrica en `render()`. Una ficha nueva en el tablero que no está acá ni en `FICHAS` hace
 * fallar la prueba de la lista: hay que decidir si el sitio la lleva.
 */
const YA_EN_EL_SITIO = Object.freeze(['E.en_curso', 'dInc', 'X.banco_rojos', 'X.suites', 'E.despliegues', 'E.vigilados']);

/**
 * Las fichas del tablero que sólo se pueden medir en el disco de cada máquina: el sitio se arma con la foto de la noche,
 * donde salen siempre «no aplica», así que no las lleva. Siguen en el tablero que cada máquina genera para sí.
 */
const SOLO_EN_LA_MAQUINA = Object.freeze(['L.costo_dueno']);

const PREFIJO_DE_PANEL = Object.freeze({ extra: 'E', local: 'L', mejora: 'M', encuentra: 'X', poda: 'P' });

/** La expresión con que `render()` del tablero nombra la métrica de la ficha. */
function exprDelTablero(def) {
  if (def.expr) return def.expr;
  return `${PREFIJO_DE_PANEL[def.de[0]]}.${def.de[1]}`;
}

// `calculo_caido`: el cálculo común del tablero tiró, y ninguna ficha se pudo saber (no es una foto ilegible)
// `examen_inutilizable`: el examen del banco no se puede usar; `sin_deuda_pipelines`: falta la deuda declarada de
// pipelines y no hay despliegues declarados; `sin_declarar`: la organización no declaró de dónde sale el dato
const MOTIVOS = Object.freeze(['sin_foto', 'vieja', 'sin_buzon', 'solo_en_la_maquina', 'ilegible', 'sin_datos', 'calculo_caido', 'examen_inutilizable', 'sin_deuda_pipelines', 'sin_declarar']);
// el motivo que se arregla en Configuración lleva ahí
const ENLACE_MOTIVO = Object.freeze({ sin_deuda_pipelines: '/configuracion#seccion-despliegues' });

/** El motivo del tablero es texto libre; el sitio manda sólo uno de la lista cerrada. */
function motivoCerrado(texto) {
  const t = String(texto || '');
  if (MOTIVOS.includes(t)) return t;
  if (/sin medición desde/i.test(t)) return 'vieja';
  if (/examen del banco/i.test(t)) return 'examen_inutilizable';
  if (/deuda declarada de pipelines|pipeline-debt/i.test(t)) return 'sin_deuda_pipelines';
  if (/no hay ningún archivo|no se pudo leer la carpeta|no está la carpeta|no está declarada|sin_foto/i.test(t)) return 'sin_foto';
  if (/disco de cada máquina|no aplica en el nocturno|esta máquina/i.test(t)) return 'solo_en_la_maquina';
  if (/buzón|depósito/i.test(t)) return 'sin_buzon';
  if (/ilegible|no tiene la forma|no se pudo cargar|no pudo cargar/i.test(t)) return 'ilegible';
  return 'sin_datos';
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const fechaCorta = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
// si la métrica trae un instante (no sólo un día), ése es el momento en que se generó: la ficha lo dice en la hora de
// quien mira, en vez de cortarlo al día en UTC
const momentoDe = (v) => W.momentoDeLaFoto({ ts: v });
// el denominador viaja como su código (`den.<código>` en la tabla de textos); uno que el tablero no lista, no viaja
const CODIGO_DEN = new Map(Object.entries(DENOMINADORES).map(([k, v]) => [v, k]));
const codigoDen = (v) => (typeof v === 'string' && CODIGO_DEN.has(v) ? CODIGO_DEN.get(v) : null);

/**
 * Una ficha para el sitio: sólo lo de la lista blanca. `m` es la métrica del tablero (medida / noMedida).
 * `nivel` es el color que le da sources.json (ok / warn / bad), o '' si no tiene juicio.
 */
function proyectar(def, m, cfg) {
  const base = { id: def.id, pregunta: def.pregunta, pestana: def.pestana, formato: def.formato, ...(def.unidadDelValor ? { unidadDelValor: def.unidadDelValor } : {}) };
  if (!m || typeof m !== 'object' || m.estado !== 'medido') {
    return { ...base, estado: 'no_medido', nivel: '', valor: null, medidos: null, total: null, den: null, fecha: fechaCorta(m && m.fecha), momento: momentoDe(m && (m.momento || m.fecha)), motivo: motivoCerrado(m && m.motivo) };
  }
  if (num(m.valor) === null) {
    return { ...base, estado: 'no_medido', nivel: '', valor: null, medidos: null, total: null, den: null, fecha: fechaCorta(m.fecha), momento: momentoDe(m.momento || m.fecha), motivo: 'sin_datos' };
  }
  const nivel = juzgar(cfg || {}, def.clave, m);
  return {
    ...base,
    estado: m.prov === 'declarada' ? 'declarado' : 'medido',
    nivel: nivel === 'ok' || nivel === 'warn' || nivel === 'bad' ? nivel : '',
    valor: num(m.valor), medidos: num(m.medidos), total: num(m.total),
    den: codigoDen(m.den_etiqueta), unidad: m.unidad === 'ratio' ? 'ratio' : 'conteo',
    fecha: fechaCorta(m.fecha), momento: momentoDe(m.momento || m.fecha), motivo: null,
    // de cuántos días habla «empezadas que llevan más de N días», y la cuenta de cada causa de «Por qué volvió»: sólo
    // números y las claves del vocabulario cerrado de causas
    ...(def.id === 'edad_estado' && m.edad && Array.isArray(m.edad.dias) && num(m.edad.dias[0]) !== null ? { umbralDias: num(m.edad.dias[0]) } : {}),
    ...(def.id === 'rework_por_causa' && Array.isArray(m.barras)
      ? { causas: m.barras.filter((b) => b && typeof b.clave === 'string' && /^[a-z][a-z-]{0,39}$/.test(b.clave) && num(b.n) !== null).slice(0, 12).map((b) => ({ clave: b.clave, n: num(b.n) }))
        // las que el tablero cuenta aparte, fuera del vocabulario: una sola cuenta, sin sus claves
        .concat(fueraDelVocabulario(m.fuera_de_vocabulario)) }
      : {}),
    // lo entregado y lo rehecho de cada mes de «lo rehecho al lado de lo entregado»: el mes con su forma, sólo números y
    // las claves con la forma de las de «por qué volvió»; lo que no cumple, no viaja
    ...(def.id === 'rework_por_mes' && Array.isArray(m.filas) ? { meses: mesesDelSitio(m.filas) } : {}),
    // qué cuenta su número: las rehechas sin la deuda declarada (que la lista sí muestra), en los meses de la serie
    ...(def.id === 'rework_por_mes' && Array.isArray(m.filas) ? { cuenta: { clave: 'rehechas_sin_deuda', meses: mesesDelSitio(m.filas).length } } : {}),
    // el desglose de las fichas que preguntan una comparación (frenaron contra saltearon, por carril, vuelve menos o
    // no): sólo números y las claves de la lista de cada ficha, en el orden de la lista
    ...(PARTES[def.id] && Array.isArray(m.partes) ? { partes: partesDelSitio(def.id, m.partes) } : {}),
    // las filas de «revisores para revisar»: sólo el nombre del revisor y sus cuentas, por lista blanca
    ...(def.id === 'revisores_costo_beneficio' && Array.isArray(m.filas) ? { filas: filasDeRevisores(m.filas) } : {}),
  };
}

/** Un número o `null` (una cuenta que no se midió); cualquier otra cosa no tiene la forma. */
const numONulo = (v) => v === null || num(v) !== null;
/**
 * Las filas de la ficha de revisores por lista blanca: a lo sumo 40, cada una con el nombre del revisor (`^[a-z0-9-]+$`),
 * sus corridas (un número), sus cuentas (número o null) y las dos marcas (booleanos). Lo que no cumple, no viaja; un
 * campo de más (una sesión, una ruta) tampoco.
 */
function filasDeRevisores(filas) {
  return filas
    .filter((f) => f && typeof f.revisor === 'string' && /^[a-z0-9-]+$/.test(f.revisor) && num(f.corridas) !== null
      && ['pct_aplicados', 'tokens_mediana', 'minutos_mediana', 'revisadas', 'con_defecto'].every((k) => numONulo(f[k]))
      && typeof f.base === 'boolean' && typeof f.propuesta === 'boolean')
    .slice(0, 40)
    .map((f) => ({ revisor: f.revisor, corridas: f.corridas, pct_aplicados: f.pct_aplicados, tokens_mediana: f.tokens_mediana,
      minutos_mediana: f.minutos_mediana, revisadas: f.revisadas, con_defecto: f.con_defecto, base: f.base, propuesta: f.propuesta }));
}

// las partes que cada ficha puede traer, en el orden en que se muestran
const PARTES = Object.freeze({
  frenos: ['frenaron', 'saltearon', 'avisaron'],
  carriles: ['pipeline', 'adhoc', 'ninguno'],
  rework_por_carril: ['vuelve_menos', 'no_vuelve_menos'],
});
/** Las partes de una ficha por lista blanca: la clave de su lista y un número; lo demás no viaja. */
function partesDelSitio(id, partes) {
  const lista = PARTES[id];
  return lista.map((clave) => partes.find((x) => x && x.clave === clave && num(x.n) !== null)).filter(Boolean).map((x) => ({ clave: x.clave, n: num(x.n) }));
}

/** Las filas de «lo rehecho al lado de lo entregado» por lista blanca: a lo sumo siete meses bien formados. */
function mesesDelSitio(filas) {
  return filas
    .filter((f) => f && typeof f.mes === 'string' && /^\d{4}-\d{2}$/.test(f.mes) && num(f.entregadas) !== null && num(f.sin_declarar) !== null)
    .slice(0, 7)
    .map((f) => ({
      mes: f.mes, en_curso: f.en_curso === true, entregadas: num(f.entregadas),
      causas: (Array.isArray(f.causas) ? f.causas : []).filter((c) => c && typeof c.clave === 'string' && /^[a-z][a-z-]{0,39}$/.test(c.clave) && num(c.n) !== null)
        .slice(0, 12).map((c) => ({ clave: c.clave, n: num(c.n) }))
        // las de una causa fuera del vocabulario (un número en el tablero) van como una causa más, como en rework_por_causa
        .concat(num(f.fuera_de_vocabulario) > 0 ? [{ clave: 'fuera-del-vocabulario', n: num(f.fuera_de_vocabulario) }] : []),
      sin_declarar: num(f.sin_declarar),
    }));
}

/** La suma de las causas fuera del vocabulario (`[[clave, n], …]` del tablero) como una causa más, o ninguna. */
function fueraDelVocabulario(lista) {
  const n = (Array.isArray(lista) ? lista : []).reduce((a, x) => a + (Array.isArray(x) && num(x[1]) !== null ? num(x[1]) : 0), 0);
  return n > 0 ? [{ clave: 'fuera-del-vocabulario', n }] : [];
}

/** Lo de `de` dentro de los paneles del tablero, sin romper si el panel falta. */
function delPanel(paneles, de) {
  const panel = paneles && paneles[de[0]];
  return panel && typeof panel === 'object' ? panel[de[1]] : undefined;
}

/**
 * El modelo de las fichas del sitio. `ocultas` es `site.hidden_cards`: esas no se arman ni entran al modelo (el cálculo
 * común del tablero corre entero porque se comparte con la página, pero ninguna ficha oculta llega a la vista).
 * Devuelve `{ lista, ocultas }`: las fichas visibles y cuántas se ocultaron.
 */
function modeloDeFichas(paneles, { cfg = {}, ocultas = [] } = {}) {
  const fuera = new Set(Array.isArray(ocultas) ? ocultas : []);
  const lista = [];
  let n = 0;
  for (const def of FICHAS) {
    if (fuera.has(def.id)) { n += 1; continue; }
    lista.push(proyectar(def, delPanel(paneles, def.de), cfg));
  }
  return { lista, ocultas: n };
}

/** Todas las fichas visibles como no medidas con un motivo cerrado (el cálculo no corrió o se cayó). */
function fichasNoMedidas(ocultas = [], motivo = 'calculo_caido') {
  const fuera = new Set(Array.isArray(ocultas) ? ocultas : []);
  return { lista: FICHAS.filter((f) => !fuera.has(f.id)).map((f) => proyectar(f, { estado: 'no_medido', motivo }, {})), ocultas: FICHAS.filter((f) => fuera.has(f.id)).length };
}

/**
 * Las fichas del sitio a partir de la copia de operaciones (`clon`) y el espejo del buzón: llama al MISMO `colectar()` del
 * tablero nocturno, en su modo de noche (el sitio, igual que el agente de la noche, no es una máquina del equipo). Si el
 * cálculo falla, cada ficha sale «no medida» con el motivo `calculo_caido` y el detalle va a `log`.
 */
function fichasDelClon({ clon, dirBuzon = null, buzonLeido = false, ocultas = [], ahora = Date.now(), log = () => {} }) {
  const fuera = new Set(Array.isArray(ocultas) ? ocultas : []);
  if (fuera.size >= FICHAS.length && FICHAS.every((f) => fuera.has(f.id))) return { lista: [], ocultas: FICHAS.length };
  try {
    const dashboard = require('../../nightly/dashboard/dashboard.js');
    // sources.json de la copia de operaciones si se lee; si no, el del arnés (la misma regla que el resto del sitio)
    let config;
    const propio = path.join(clon, 'scripts', 'nightly', 'dashboard', 'sources.json');
    try { JSON.parse(fs.readFileSync(propio, 'utf8')); config = propio; } catch (e) {
      config = undefined;
      log(`el sources.json de la copia de operaciones no se pudo leer (${(e && e.code) || (e && e.name) || 'error'}): las fichas usan el del arnés`);
    }
    // el examen y los casos del banco que trae la copia de operaciones, si los trae (la poda de reglas; la imagen del sitio
    // no trae los del arnés); sin ellos, el camino de siempre. Un enlace de la copia no lleva a leer fuera de ella: ni el
    // archivo, ni una carpeta de más arriba (la ruta real queda adentro), ni un caso de la carpeta (todos archivos comunes)
    const banco = path.join(clon, 'scripts', 'controls-bench');
    const delBanco = (rel, carpeta) => {
      const p = path.join(banco, rel);
      try {
        const s = fs.lstatSync(p);
        if (carpeta ? !s.isDirectory() : !s.isFile()) return undefined;
        const raiz = fs.realpathSync(clon);
        const real = fs.realpathSync(p);
        if (real !== path.join(raiz, path.relative(clon, p))) { log(`${path.relative(clon, p)} de la copia de operaciones pasa por un enlace: la poda usa el del arnés`); return undefined; }
        if (carpeta && fs.readdirSync(p, { withFileTypes: true }).some((e) => !e.isFile())) { log(`${path.relative(clon, p)} de la copia de operaciones trae algo que no es un archivo común: la poda usa los del arnés`); return undefined; }
        return p;
      } catch (e) {
        // que no esté es lo normal; cualquier otra falla se anota y se sigue con el camino de siempre
        if (e && e.code !== 'ENOENT') log(`${path.relative(clon, p)} de la copia de operaciones no se pudo mirar (${e.code || e.name || 'error'}): la poda usa el del arnés`);
        return undefined;
      }
    };
    const d = dashboard.colectar({
      dir: path.join(clon, '.dashboard'), raiz: clon, nocturno: true, config, ahora,
      examen: delBanco('ultimo-examen.json', false), casos: delBanco(path.join('cases', 'advisors'), true),
      hoy: new Date(ahora).toISOString().slice(0, 10),
      mailbox: dirBuzon || undefined,
      estadoBuzon: buzonLeido && dirBuzon ? { estado: 'leido' } : { estado: 'no_leido', motivo: 'el sitio no tiene el depósito de ejecuciones' },
    });
    return modeloDeFichas(d.paneles, { cfg: d.cfg, ocultas });
  } catch (e) {
    log(`las fichas del tablero no se pudieron calcular (${(e && e.code) || (e && e.name) || 'error'}): salen no medidas`);
    return fichasNoMedidas(ocultas);
  }
}

/** La frase de cada motivo de la lista cerrada, en castellano (la de cada idioma, en la tabla: `ficha.motivo.*`). */
const FRASES_MOTIVO = Object.freeze(Object.fromEntries(MOTIVOS.map((m) => [m, t('es', `ficha.motivo.${m}`)])));
const PALABRA = Object.freeze({ ok: 'bien', warn: 'atencion', bad: 'rojo', '': 'medido' });

/** El título y el para qué de una ficha, en un idioma (para la pantalla de Configuración). */
const tituloDe = (id, idioma = 'es') => (FICHAS.some((x) => x.id === id) ? t(idioma, `ficha.${id}.titulo`) : id);
const paraQueDe = (id, idioma = 'es') => (FICHAS.some((x) => x.id === id) ? t(idioma, `ficha.${id}.paraQue`) : '');

/** Una ficha como la del tablero, con el estilo del sitio, en el idioma de la página. */
function tile(f, idioma = 'es') {
  const T = (k, v) => t(idioma, k, v);
  const titulo = tituloDe(f.id, idioma);
  if (f.estado === 'no_medido') {
    const motivo = T(`ficha.motivo.${MOTIVOS.includes(f.motivo) ? f.motivo : 'sin_datos'}`);
    return `<div class="tile blind" data-ficha="${esc(f.id)}">${chip('blind', T('fichas.noMedido'))}<div class="t-label">${esc(titulo)}</div><div class="t-val">${esc(T('fichas.falta'))}</div><div class="t-den">${esc(motivo)}${f.fecha ? ` ${esc(T('fichas.fuenteDelParen', { fecha: W.fechaDeLaFuente(f.fecha, f.momento, idioma) }))}` : ''}</div>${ENLACE_MOTIVO[f.motivo] ? `<a class="t-link" href="${ENLACE_MOTIVO[f.motivo]}">${esc(T('ficha.motivo.irAConfiguracion'))}</a>` : ''}</div>`;
  }
  const est = f.estado === 'declarado' ? 'decl' : f.nivel;
  // el denominador llega como su código y sale en el idioma de la página
  const etiq = f.den ? ` ${esc(T(`den.${f.den}`))}` : '';
  const de = (a, b) => esc(T('fichas.de', { medidos: a, total: b }));
  // una ficha cuyo número es una cuenta con nombre dice qué cuenta, en vez de un «n=» que no dice de qué
  const cuenta = f.cuenta && f.cuenta.clave === 'rehechas_sin_deuda' && Number.isInteger(f.cuenta.meses)
    ? esc(T(f.cuenta.meses === 1 ? 'fichas.cuenta.rehechas_sin_deuda1' : 'fichas.cuenta.rehechas_sin_deuda', { meses: f.cuenta.meses })) : null;
  const den = cuenta || (f.unidad === 'ratio' ? `${de(f.medidos, f.total)}${etiq}` : `n=${f.total && f.total !== f.medidos ? de(f.medidos, f.total) : esc(f.medidos)}${etiq}`);
  // el número con su unidad («6,4 días», «1 segundo»); el singular sale del número que se muestra, ya redondeado
  const valor = formatear(f, idioma);
  const unidad = f.unidadDelValor ? ` ${T(`fichas.unidad.${f.unidadDelValor}${valor === '1' ? '1' : ''}`)}` : '';
  const extra = (Number.isFinite(f.umbralDias) ? `<div class="t-den">${esc(T(f.umbralDias === 1 ? 'fichas.masDeUnDia' : 'fichas.masDeDias', { d: f.umbralDias }))}</div>` : '')
    + (Array.isArray(f.partes) && f.partes.length ? `<div class="t-den">${esc(f.partes.map((x) => T(`fichas.parte.${f.id}.${x.clave}`, { n: x.n })).join(' · '))}</div>` : '')
    + (Array.isArray(f.causas) && f.causas.length ? `<div class="t-den">${esc(f.causas.map((c) => `${T(CAUSAS.includes(c.clave) ? `fichas.causa.${c.clave}` : 'fichas.causa.otra')} ${c.n}`).join(' · '))}</div>` : '')
    // una línea por mes: las entregadas y cada causa de lo rehecho, con su nombre en el idioma de la página
    + (Array.isArray(f.meses) ? f.meses.map((x) => `<div class="t-den">${esc(T(x.en_curso ? 'fichas.mes.filaEnCurso' : 'fichas.mes.fila', {
      mes: x.mes, n: x.entregadas,
      rehechas: x.causas.map((c) => `${T(CAUSAS.includes(c.clave) ? `fichas.causa.${c.clave}` : 'fichas.causa.otra')} ${c.n}`)
        .concat(`${T('fichas.causa.sin-declarar')} ${x.sin_declarar}`).join(' · '),
    }))}</div>`).join('') : '');
  return `<div class="tile ${est}" data-ficha="${esc(f.id)}">${chip(est, T(f.estado === 'declarado' ? 'fichas.declarado' : `fichas.${PALABRA[f.nivel] || 'medido'}`))}<div class="t-label">${esc(titulo)}</div><div class="t-val">${esc(valor + unidad)}</div><div class="t-den">${den}</div>${extra}${f.fecha ? `<div class="t-den">${esc(T('fichas.fuenteDel', { fecha: W.fechaDeLaFuente(f.fecha, f.momento, idioma) }))}</div>` : ''}</div>`;
}

/** Las fichas de una pestaña, en una grilla por pregunta (o en una sola, sin título, si `sinPreguntas`). */
function seccionesDe(model, pestana, opciones = {}) {
  // el tercer argumento es el idioma, o las opciones con `idioma`
  const { sinPreguntas = false, idioma = 'es' } = typeof opciones === 'string' ? { idioma: opciones } : (opciones || {});
  const mias = ((model && model.lista) || []).filter((f) => f.pestana === pestana);
  if (!mias.length) return [];
  const grilla = (fs) => `<div class="grid">${fs.map((f) => tile(f, idioma)).join('')}</div>`;
  if (sinPreguntas) return [{ titulo: null, html: grilla(mias) }];
  return PREGUNTAS.map((titulo, n) => ({ titulo: t(idioma, `ficha.pregunta${n}`), fichas: mias.filter((f) => f.pregunta === n) }))
    .filter((g) => g.fichas.length)
    .map((g) => ({ titulo: g.titulo, html: grilla(g.fichas) }));
}

/** La línea que dice cuántas fichas se ocultaron desde Configuración (vacía si ninguna). */
function avisoDeOcultas(model, idioma = 'es') {
  const n = model && Number.isInteger(model.ocultas) ? model.ocultas : 0;
  return n > 0 ? t(idioma, n === 1 ? 'fichas.ocultaUna' : 'fichas.ocultas', { n }) : '';
}

// el separador decimal de cada idioma: coma en castellano, punto en inglés
const FORMATOS = Object.freeze({
  pct: (x) => `${(x * 100).toFixed(0)}%`,
  num1: (x, idioma) => { const s = (Math.round(x * 10) / 10).toString(); return idioma === 'en' ? s : s.replace('.', ','); },
  entero: (x) => String(x),
  redondo: (x) => String(Math.round(x)),
});

/** El número de una ficha tal como se lee. */
function formatear(f, idioma = 'es') {
  if (!f || f.estado === 'no_medido' || f.valor === null) return null;
  return (FORMATOS[f.formato] || FORMATOS.entero)(f.valor, idioma);
}

module.exports = { fichasNoMedidas, fichasDelClon, tile, seccionesDe, avisoDeOcultas, tituloDe, paraQueDe, FRASES_MOTIVO, FICHAS, PREGUNTAS, PESTANAS, YA_EN_EL_SITIO, SOLO_EN_LA_MAQUINA, exprDelTablero, MOTIVOS, motivoCerrado, proyectar, modeloDeFichas, formatear };
