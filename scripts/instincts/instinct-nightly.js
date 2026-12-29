#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/**
 * instinct-nightly.js — LA NOCHE QUE PROPONE APRENDIZAJES PARA TODO EL EQUIPO
 *
 * Cada máquina graba lo que hace el agente (integrations/instincts/scripts/instinct-observe.js) y sube un día por vez
 * al buzón de la organización. Esta pieza la corre la noche de la organización (pipelines/operations/instinct-proposals.yml):
 * baja esos días, cuenta sin modelo lo que se repite en el equipo, deja afuera el ruido (también lo de una sola máquina
 * y lo de los repos del arnés), le pide al modelo de la noche que escriba cada propuesta en el idioma del equipo, y
 * deja un archivo por propuesta en `inbox/instincts/propuestas/<huella>.json` del repo de operaciones, que se decide en
 * la pestaña Aprendizajes del sitio. Lo que recomienda hacer con cada una va aparte, en
 * `.dashboard/instincts/recomendaciones.json`.
 *
 * El `estado` de una propuesta: `en_analisis` mientras le falta la regla o la recomendación (nadie la ve), `pendiente`
 * cuando la noche recomienda aprobarla (es lo único que muestra la pestaña), `descartada` con su motivo cuando recomienda
 * rechazarla, y `aprobada` o `rechazada` cuando la decide una persona.
 *
 * 🔴 «NO PUDE» NUNCA ES «NO HAY». Sin poder leer el buzón, sin ningún día bajado o con el perfil ilegible: no se llama
 *    al modelo, no se escribe ninguna propuesta, el informe del día dice `no_medido` con su motivo (de una lista
 *    cerrada: el texto de un error puede nombrar una máquina) y sale 1. Un conteo que no se midió es `null`, nunca 0.
 * 🔴 NADA QUE IDENTIFIQUE A UNA MÁQUINA O A UNA PERSONA en lo que se escribe: ni la carpeta, ni la sesión, ni un correo.
 *    Las máquinas se cuentan; lo que escribe el modelo y el patrón pasan por el saneado de la grabadora.
 * 🔴 LO DECIDIDO NO SE TOCA. Una aprobada o una rechazada quedan byte por byte. Una descartada tampoco vuelve, salvo que
 *    su proyecto entre a la lista de los que piden sus reglas, que lo que era de una persona ya lo repitan dos, o que lo
 *    que había dejado de repetirse antes de tener su regla se repita otra vez.
 * 🔴 UNA FALLA NUNCA DESCARTA. Con el modelo caído o una respuesta que no se entiende, la propuesta espera a otra noche.
 * 🔴 SIN EL MODELO DE LA NOCHE, NINGÚN OTRO. Si `resolveNightly` no está listo, lo nuevo espera a otra noche, sin archivo.
 *
 * El umbral: 3 veces o más. En 2 personas distintas o más es «del equipo»; en una sola, «de una persona», que va aparte
 * como «¿vale para todos?» y, si se aprueba, pasa a regla del equipo: un hábito de una persona puede servirle a todos,
 * pero lo decide alguien antes de que llegue a cada máquina. Se cuenta por persona,
 * no por máquina: la persona de una máquina es el `owner` (su correo de git) que declara su `registros/place.json` del
 * buzón; una máquina sin dueño legible cuenta como una persona y el informe la cuenta en `maquinas_sin_duenio`.
 *
 * Topes: el modelo escribe como mucho 20 propuestas por noche, primero las que esperan sin redacción y después las nuevas
 * (en tandas de 15, el tope de `buildPrompt`), y recomienda como mucho 30. Una propuesta nueva nace redactada o descartada
 * con su motivo; las demás esperan, sin archivo, a la noche siguiente.
 *
 * El informe del día cuenta aparte los candidatos que se repiten en 2 o más máquinas (`dos_o_mas_maquinas`): cuántos hay,
 * cuántos ya tenían propuesta y, por cada filtro de ruido en el orden en que se aplica, cuántos llegan y cuántos siguen.
 * Sólo números: dice en qué filtro se pierden los candidatos del equipo, para decidir el umbral sin mirar los patrones.
 *
 * Uso: node scripts/instincts/instinct-nightly.js --profile <team-profile.json> --team-repos <team-repos.json>
 *        --mailbox <carpeta del espejo> --operations <árbol de operaciones> --today <AAAA-MM-DD> [--no-push] [--json]
 *   --no-push: escribe en el disco y no guarda (la ejecución de prueba del pipeline, `efectos=false`).
 * Salida: 0 medido o apagado · 1 no medido, o el guardado no viajó · 2 uso.
 *
 * Casos: scripts/tests/instinct-nightly.test.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const O = require('./instinct-observer.js');
const { sanitize } = require(path.join(ROOT, 'integrations', 'instincts', 'scripts', 'instinct-observe.js'));

const VENTANA_DIAS = 60;          // la misma que dice buildPrompt: «in last 60d»
const DIAS_SIN_REPORTAR = 7;
const TOPE_MODELO = 20;
// las propuestas nuevas de UNA persona que el modelo revisa por noche (T-658): «¿es una buena idea aunque la haya visto una
// sola persona?». Las buenas quedan para que las revise alguien; las demás, descartadas con el porqué; las que no entran
// esperan a la noche siguiente. No pasan por la redacción del equipo, que las descartaba por ser de una sola persona
const TOPE_DE_UNA_PERSONA = 30;
// el umbral: tantas veces en la ventana. En dos personas o más es del equipo; en una sola, de una persona
const MIN_VECES = 3;
// el correo de git que declara cada máquina en su place.json: sólo para contar personas, nunca se escribe
const CORREO = /^[^\s@"<>]+@[^\s@"<>]+$/;
const TOPE_RECOMENDAR = 30;
const TANDA = 15;                 // el tope de buildPrompt
const MIN_CONFIANZA = O.MIN_CONFIDENCE; // el mismo corte que dice la consigna de buildPrompt
const PROPUESTAS = 'inbox/instincts/propuestas';
const EN_ANALISIS = 'en_analisis';
const YA_NO_ES_CANDIDATA = 'ya_no_es_candidata';
const INFORMES = '.dashboard/instincts';
const RECOMENDACIONES = `${INFORMES}/recomendaciones.json`;
// las medidas de cada propuesta (T-567): lo que cuesta el patrón, si la regla afloja un control y, en las aprobadas, si
// sirvió. Van aparte, como las recomendaciones: medir no reescribe ninguna propuesta
const MEDIDAS = `${INFORMES}/medidas.json`;
// «si sirvió»: el patrón tantos días antes y tantos después de aprobar la regla
const DIAS_EFECTO = 14;
// lo que, dicho en «qué hacer» o «cuándo aplica», afloja un control: saltearlo, forzarlo, apagarlo o borrar sin mirar.
// Se marca para que aprobarla pida un motivo; no frena
const AFLOJA_CONTROL = /--no-verify|--force\b|\bforz(ar|á|a)|\bsalte(ar|á|a)|\bskip\b|\bsin firm(ar|a)|\bsin (la )?constancia\b|\b(apag|desactiv)(ar|á|a)[^.]{0,40}\b(freno|control|prueba|revisor|gancho|hook)|\bignor(ar|á|a)[^.]{0,40}\b(freno|control|prueba|aviso|revisor)|\brm -rf\b|\bgit reset --hard\b|\b(bypass|override)\b/i;
const PROYECTOS_CON_REGLAS = 'inbox/instincts/proyectos-con-reglas.json';
const RUTAS = [PROPUESTAS, INFORMES];
const DIA_ARCHIVO = /^(\d{4}-\d{2}-\d{2})\.jsonl\.gz$/;
// los estados de la bajada (download-runs.js) con que la noche sigue, y los que la cortan
const BAJADA_ENTERA = new Set(['bajado', 'al_dia', 'medido']);
const BAJADA_A_MEDIAS = new Set(['sin_red', 'sin_permiso_a_mitad', 'parcial', 'sin_tiempo']);
// la noche sólo lee los días de instintos: sin las conversaciones ni los cambios de git, y con el tiempo del trabajo del
// pipeline (55 minutos), no los 2 de una sesión
const TOPE_BAJADA_MS = 25 * 60 * 1000;
const MOTIVOS = Object.freeze(['perfil_ilegible', 'sin_dias', 'propuestas_ilegibles', 'sync_fallo',
  'sin_az', 'sin_sesion', 'sin_permiso', 'sin_contenedor', 'servicio_fallo', 'config_rota', 'apagado', 'bajada_fallo']);
// por qué la noche recomienda rechazar, por regla: las de ruido y los motivos con que el modelo no dejó una regla útil.
// El sitio muestra su propio texto de cada clave, en el idioma de quien mira
const POR_QUE_REGLA = Object.freeze({
  conteo_sin_leccion: 'Sólo cuenta cuántas veces se usó una herramienta: no deja ninguna lección.',
  carpeta_de_trabajo: 'Viene de una carpeta de trabajo, de una temporal o del estado del arnés: no le sirve al equipo.',
  ruta_de_una_maquina: 'Depende de una ruta de una sola máquina.',
  un_solo_proyecto: 'Es una regla de un solo proyecto, y ese proyecto no pidió sus reglas.',
  sin_propuesta: 'El modelo de la noche no encontró una regla que valga la pena.',
  confianza: 'El modelo de la noche no confió lo suficiente en esta regla.',
  ya_decidida: 'Repite una regla que ya se decidió.',
  cubierta: 'Ya la cubre algo que existe en el arnés o en lo decidido.',
});
const ACCION_RECOMENDADA = Object.freeze({ approve: 'aprobar', reject: 'rechazar' });
// lo que marca un patrón como ruido sólo cuenta al principio de una palabra o de un segmento de ruta
// de una palabra: pegado a un signo del shell (una redirección, un paréntesis, un `;`, un `|` o un acento grave) también
const INICIO_DE_PALABRA = '(?:^|[\\s"\'=>(;|`])';
const INICIO_DE_SEGMENTO = '(?:^|[\\\\/\\s"\'=>(;|`])';
// la unidad de Git Bash (`/c/…`) sólo después de un blanco, una comilla o un `=`: pegada a un paréntesis o a un `|` es una
// expresión regular (`(/x/g)`, `|/a/b`)
const INICIO_DE_UNIDAD = '(?:^|[\\s"\'=])';
let carpetasDeTrabajo = null;
/** Los patrones de carpeta de trabajo. El nombre de la carpeta de Claude Code lo sabe tycon-home; se pide recién al usarlo: el sitio carga este archivo y no llama al filtro. */
function patronesDeCarpeta() {
  if (carpetasDeTrabajo) return carpetasDeTrabajo;
  const { claudeDir } = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const deClaude = path.basename(claudeDir()).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  carpetasDeTrabajo = [
    /--wt-/i,
    new RegExp(`${INICIO_DE_SEGMENTO}${deClaude}[\\\\/]worktrees[\\\\/]`, 'i'),
    new RegExp(`${INICIO_DE_SEGMENTO}${deClaude}[\\\\/](?:jobs(?:[\\\\/]|$)|jo?b?$)`, 'i'),
    /\$\{?CLAUDE_JOB_DIR\b/,
    new RegExp(`${INICIO_DE_PALABRA}(?:(?:/private)?/tmp(?:/|[\\s"'\\x60;|)>]|$)|(?:/private)?/var/folders/|\\$\\{?TMPDIR\\b)`, 'i'),
    new RegExp(`${INICIO_DE_SEGMENTO}AppData[\\\\/]Local[\\\\/]Temp(?:[\\\\/\\s]|$)`, 'i'),
    /\$\{?env:(?:TEMP|TMP)\b|%(?:TEMP|TMP)%|(?:\$\{?env:LOCALAPPDATA\}?|%LOCALAPPDATA%)[\\/]Temp(?:[\\/\s"']|$)/i,
    new RegExp(`${INICIO_DE_SEGMENTO}\\.tycon[\\\\/]state[\\\\/]`, 'i'),
    new RegExp(`${INICIO_DE_SEGMENTO}\\.advisors[\\\\/]`, 'i'),
  ];
  return carpetasDeTrabajo;
}
// distingue mayúsculas a propósito, y a `/c/` le pide un segmento de verdad: una ruta de API (`/users/42/`) o una dirección
// de awk o sed (`'/a/ {`, `'/x/d'`) no son la ruta de una máquina
const RUTA_DE_UNA_MAQUINA = new RegExp(`${INICIO_DE_PALABRA}(?:[a-zA-Z]:[\\\\/](?![\\\\/])|/(?:Users|home)/[^/\\s"']+/)|${INICIO_DE_UNIDAD}/[a-zA-Z]/(?:[^/\\s"']{2}|$)`);

const log = (m) => process.stderr.write(`[instinct-nightly] ${m}\n`);
const diasEntre = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);

/** La huella de un patrón: los primeros 10 hexadecimales del sha1 de su clave en minúscula. */
function huella(clave) {
  return crypto.createHash('sha1').update(String(clave).toLowerCase()).digest('hex').slice(0, 10);
}

// la clave de un patrón, sin distinguir mayúsculas: es la misma de la que sale su huella, así el mismo repo o resumen
// escrito con otra capitalización en otra máquina es un patrón y no dos que se pisan en el mismo archivo
const claveDe = (l) => `${l.repo}|${l.tool}|${String(l.summary || '').slice(0, 60).trim()}`.toLowerCase();

/**
 * Por qué un patrón es ruido, o null. Mira el repo y los 60 caracteres del resumen que forman la clave, ya saneados: es lo
 * que guarda la propuesta (`repo`, `patron`), así un candidato y una propuesta se juzgan igual.
 */
function motivoDeRuido({ repo, summary }) {
  const resumen = String(summary || '').slice(0, 60).trim();
  if (!resumen) return 'conteo_sin_leccion';
  if (patronesDeCarpeta().some((re) => re.test(String(repo || '')) || re.test(resumen))) return 'carpeta_de_trabajo';
  return RUTA_DE_UNA_MAQUINA.test(String(repo || '')) || RUTA_DE_UNA_MAQUINA.test(resumen) ? 'ruta_de_una_maquina' : null;
}

// Los filtros de ruido en el orden en que la noche los aplica: un candidato cae en el primero que le corresponde
const ORDEN_DEL_RUIDO = Object.freeze(['conteo_sin_leccion', 'carpeta_de_trabajo', 'ruta_de_una_maquina', 'repo_del_arnes']);
/**
 * El embudo de los candidatos de 2 o más máquinas, sólo números: cuántos hay, cuántos ya tenían propuesta y, por cada
 * filtro de ruido en orden, cuántos llegan (`antes`) y cuántos siguen (`despues`). `nuevos` es lo que queda al final.
 */
function embudoDeDos({ candidatos, ya_propuestas: ya, ruido, nuevos }) {
  let quedan = candidatos - ya;
  const filtros = {};
  for (const k of ORDEN_DEL_RUIDO) {
    const antes = quedan;
    quedan -= ruido[k];
    filtros[k] = { antes, despues: quedan };
  }
  return { candidatos, ya_propuestas: ya, filtros, nuevos };
}

// las secciones de team-repos.json que nombran un repo del arnés de la organización (no los productos)
const SECCIONES_DEL_ARNES = ['public', 'profile', 'operations', 'maintainers', 'harness_copies'];
/**
 * Lo que delata un repo del arnés en un patrón: sus nombres (los que declara team-repos.json, más el lugar del arnés en la
 * máquina y la carpeta de sus skills) y la carpeta propia del arnés instalado. Lo que se hace ahí, o con sus herramientas
 * desde otro repo, es el trabajo de quien mantiene el arnés, no una regla del equipo. Un team-repos.json que no se lee
 * deja sólo los nombres del lugar: la noche sigue.
 */
function delArnes(teamReposPath) {
  const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const nombres = new Set([TH.PLACE_NAME, TH.LEGACY_PLACE_NAME, 'agent-skills'].map((n) => n.toLowerCase()));
  let cfg = null;
  try { cfg = JSON.parse(fs.readFileSync(teamReposPath, 'utf8')); } catch (_) { log('no se pudo leer team-repos.json: los repos del arnés se reconocen sólo por el nombre de su lugar'); }
  for (const k of SECCIONES_DEL_ARNES) {
    for (const r of [].concat((cfg && cfg[k]) || [])) if (r && typeof r.repo === 'string' && r.repo.trim()) nombres.add(r.repo.trim().toLowerCase());
  }
  const alt = [...nombres].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const propia = TH.OWN_DIR_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return {
    nombres,
    resumen: new RegExp(`${INICIO_DE_SEGMENTO}(?:(?:${alt})(?=$|--|[\\\\/\\s"'\x60;|)&])|${propia}[\\\\/]harness(?:[\\\\/]|$))`, 'i'),
  };
}
const esDelArnes = (repo, resumen, arnes) => arnes.nombres.has(nombreDeProyecto(repo)) || arnes.resumen.test(String(repo || '')) || arnes.resumen.test(resumen);

/** El idioma en que el modelo redacta: el de las respuestas del equipo (`response.language`); sin uno fijo, castellano. */
const IDIOMAS = Object.freeze({ es: 'Spanish (castellano)', en: 'English' });
const idiomaDe = (perfil) => IDIOMAS[String((perfil.response && perfil.response.language) || '').toLowerCase()] || IDIOMAS.es;

/** El repo se guarda como ruta relativa: un proyecto se reconoce por su último segmento, sin el sufijo de una copia de trabajo. */
const nombreDeProyecto = (repo) => (String(repo || '').trim().split(/[\\/]/).filter(Boolean).pop() || '').toLowerCase().replace(/--wt-.*$/, '');

/**
 * Los proyectos que pidieron sus propias reglas: `{ nombres, claves }`. Sin el archivo, ninguno. Un archivo que no se
 * lee da `null` en los dos: no se sabe quién las pidió, y esa noche la regla no se aplica.
 */
function leerProyectosConReglas(ops) {
  let texto;
  try { texto = fs.readFileSync(path.join(ops, PROYECTOS_CON_REGLAS), 'utf8'); } catch (e) {
    if (e && e.code === 'ENOENT') return { nombres: [], claves: new Set() };
    log('no se pudo leer la lista de proyectos con reglas: esta noche no se aplica esa regla');
    return { nombres: null, claves: null };
  }
  let lista = null;
  try { lista = JSON.parse(texto).proyectos; } catch (_) { lista = null; }
  if (!Array.isArray(lista) || !lista.every((x) => typeof x === 'string' && x.trim())) {
    log('la lista de proyectos con reglas no tiene la forma esperada: esta noche no se aplica esa regla');
    return { nombres: null, claves: null };
  }
  return { nombres: lista, claves: new Set(lista.map(nombreDeProyecto)) };
}

const esDeOtroProyecto = (redaccion, repo, proyectos) => Boolean(proyectos.claves && redaccion)
  && String(redaccion.scope || '').trim().toLowerCase() === 'project' && !proyectos.claves.has(nombreDeProyecto(repo));

/** ¿La noche todavía la puede cambiar? Una `pendiente` también: pudo quedar así sin regla o sin recomendación. */
const abierta = (p) => p.estado === EN_ANALISIS || p.estado === 'pendiente';

/** La regla por la que la noche recomienda rechazar una propuesta abierta, o null. El orden es el de la historia: la primera que cae. */
function reglaDePendiente(p, proyectos) {
  // `rechazo_sugerido`: lo que la redacción ya contestó de una propuesta que quedó abierta
  const deLaRedaccion = p.rechazo_sugerido && Object.hasOwn(POR_QUE_REGLA, p.rechazo_sugerido.motivo);
  return motivoDeRuido({ repo: p.repo, summary: p.patron })
    || (esDeOtroProyecto(p.redaccion, p.repo, proyectos) ? 'un_solo_proyecto' : null)
    || (deLaRedaccion ? p.rechazo_sugerido.motivo : null);
}

/** El pedido de recomendación: una llamada aparte de la que redacta, porque pedirle a quien propone que se censure lo apaga. */
function promptDeRecomendacion(propuestas) {
  const bloques = propuestas.map((p, i) => [`### P${i + 1}`, `herramienta: ${p.herramienta}`, `patrón: ${p.patron}`, `repo: ${p.repo}`,
    `veces: ${p.veces}`, `máquinas: ${p.maquinas}`, `cuándo aplica: ${p.redaccion.trigger}`, `qué hacer: ${p.redaccion.action}`,
    `alcance: ${p.redaccion.scope}`, `por qué: ${p.redaccion.reasoning}`].join('\n')).join('\n\n');
  return `Sos quien revisa cada noche las propuestas de aprendizajes del equipo. Cada una es una regla que llegaría a todas las máquinas si una persona la aprueba.

Para cada propuesta, recomendá aprobarla si le sirve a cualquiera del equipo y dice algo concreto que no es obvio; recomendá rechazarla si es trivial, si depende de un caso particular o si no se entiende qué pide.

${bloques}

Contestá SÓLO con una lista YAML, una entrada por propuesta, sin nada antes ni después:

- p: <número de la propuesta>
  recommend: approve | reject
  why: <una sola frase en castellano, sin rutas, enlaces ni comillas>`;
}

/** La respuesta del pedido de recomendación: número de propuesta → `{ recommend, why }`, renglón por renglón. */
function leerRecomendaciones(texto) {
  const out = new Map();
  let actual = null;
  for (const linea of String(texto || '').split(/\r?\n/)) {
    const p = linea.match(/^\s*-\s+p:\s*["']?P?(\d+)/i);
    if (p) { actual = { recommend: '', why: '' }; out.set(Number(p[1]), actual); continue; }
    const m = actual && linea.match(/^\s+(recommend|why):\s*(.*)$/);
    if (m) actual[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

/**
 * El pedido de revisión de lo que repitió una sola persona (T-658): una regla del equipo no sale de ahí sola, pero puede
 * ser una buena idea. El modelo dice si vale que la mire alguien (`review`) o no (`drop`), con el porqué.
 */
function promptDeUnaPersona(candidatos) {
  const bloques = candidatos.map((c, i) => [`### P${i + 1}`, `herramienta: ${c.herramienta}`, `patrón: ${c.patron}`, `repo: ${c.repo}`,
    `veces: ${c.veces}`, `días: ${c.desde} a ${c.hasta}`].join('\n')).join('\n\n');
  return `Sos quien mira cada noche lo que repitió UNA SOLA persona del equipo. Cada entrada es algo que esa persona hizo varias veces con una herramienta. Si se aprueba, pasa a ser una regla para todo el equipo.

Que la haya visto una sola persona no es motivo para descartarla. Para cada entrada, decí si es una buena idea que una persona del equipo la mire para hacerla regla («review»): un error que se repite y se podría evitar, un paso que conviene automatizar o un cuidado que le sirve a cualquiera. Si es un hábito personal, algo trivial o algo que no se entiende, decí «drop».

${bloques}

Contestá SÓLO con una lista YAML, una entrada por propuesta, sin nada antes ni después:

- p: <número de la entrada>
  recommend: review | drop
  why: <una sola frase en castellano, con letras, números y puntuación simple: sin rutas, nombres de archivo, comandos, enlaces ni comillas>`;
}

/**
 * Las nuevas de una persona, revisadas por el modelo en tandas: huella → `{ tipo: 'para_revisar'|'descartada', porque }`.
 * Lo que no se revisó (sin modelo, tope, falla o respuesta ilegible) no está: espera a la noche siguiente, sin archivo.
 * `sinRevisar` cuenta esas por causa.
 */
async function revisarDeUnaPersona({ candidatos, noche, listo, sinModelo, llamar, env, limpio, sumar, fallo }) {
  const { razonSegura } = require(path.join(ROOT, 'scripts', 'nightly', 'findings', 'cycle.js'));
  const out = new Map();
  const sinRevisar = { tope: 0, fallo: 0, sin_modelo: 0, sin_llave: 0 };
  if (!listo) { sinRevisar[sinModelo] += candidatos.length; return { out, sinRevisar }; }
  const orden = [...candidatos].sort((a, b) => ((b.veces || 0) - (a.veces || 0)) || (a.huella < b.huella ? -1 : 1));
  const entran = orden.slice(0, TOPE_DE_UNA_PERSONA);
  sinRevisar.tope += orden.length - entran.length;
  for (let i = 0; i < entran.length; i += TANDA) {
    const tanda = entran.slice(i, i + TANDA);
    const r = await llamar({ prompt: promptDeUnaPersona(tanda.map((c) => ({ herramienta: c.tool, patron: limpio(c.summary), repo: limpio(c.repo), veces: c.veces, desde: c.desde, hasta: c.hasta }))), nightly: noche, env });
    // con el modelo caído no se le sigue pidiendo esa noche
    if (!r || !r.ok) { fallo((r && r.fallo) || 'red'); sinRevisar.fallo += entran.length - i; break; }
    sumar(r.tokens);
    const respuestas = leerRecomendaciones(r.texto);
    if (!respuestas.size) fallo('respuesta_ilegible');
    tanda.forEach((c, j) => {
      const v = respuestas.get(j + 1);
      const tipo = v && v.recommend === 'review' ? 'para_revisar' : v && v.recommend === 'drop' ? 'descartada' : null;
      if (!tipo) { sinRevisar.fallo++; return; }
      // un porqué que no pasa el filtro de frases no tira el veredicto: sin él, se vuelve a pedir cada noche y ocupa el tope
      out.set(c.huella, { tipo, porque: razonSegura(v.why) ? limpio(v.why) : null });
    });
  }
  return { out, sinRevisar };
}

/** Lo que la noche anterior recomendó, por huella. Si no se lee, se dice y se vuelve a pedir, dentro del tope. */
function leerRecomendacionesAnteriores(ops) {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(ops, RECOMENDACIONES), 'utf8'));
    return d && d.por_huella && typeof d.por_huella === 'object' ? d.por_huella : {};
  } catch (e) {
    if (!e || e.code !== 'ENOENT') log('las recomendaciones de la noche anterior no se pudieron leer: se vuelven a pedir');
    return {};
  }
}

/**
 * La entrada de cada pendiente: `{ recomendacion, sin_recomendacion }`. Las reglas se recalculan siempre y no gastan
 * llamadas; una recomendación del modelo vale mientras la redacción sea la misma (`de`).
 */
async function recomendarPendientes({ pendientes, anteriores, proyectos, noche, listo, sinModelo, llamar, env, today, limpio, sumar, fallo }) {
  // el filtro de frases vive con las fichas de la noche: se carga recién acá, para que el sitio no lo necesite
  const { razonSegura } = require(path.join(ROOT, 'scripts', 'nightly', 'findings', 'cycle.js'));
  const entradas = {};
  const sin = (x, motivo) => { entradas[x.huella] = { recomendacion: null, sin_recomendacion: motivo }; };
  const cola = [];
  for (const [huella, { p }] of pendientes) {
    const regla = reglaDePendiente(p, proyectos);
    if (regla) { entradas[huella] = { recomendacion: { accion: 'rechazar', por: 'regla', regla, porque: POR_QUE_REGLA[regla] }, sin_recomendacion: null }; continue; }
    if (!p.redaccion || !p.redaccion.trigger) { sin({ huella }, 'sin_redaccion'); continue; }
    const de = O.instinctHash(String(p.redaccion.trigger), String(p.redaccion.action || ''));
    const previa = anteriores[huella] && anteriores[huella].recomendacion;
    if (previa && previa.por === 'modelo' && previa.de === de) { entradas[huella] = { recomendacion: previa, sin_recomendacion: null }; continue; }
    cola.push({ huella, p, de });
  }
  cola.sort((a, b) => ((b.p.maquinas || 0) - (a.p.maquinas || 0)) || ((b.p.veces || 0) - (a.p.veces || 0)) || (a.huella < b.huella ? -1 : 1));
  if (!listo) cola.forEach((x) => sin(x, sinModelo));
  const entran = listo ? cola.slice(0, TOPE_RECOMENDAR) : [];
  if (listo) cola.slice(TOPE_RECOMENDAR).forEach((x) => sin(x, 'tope'));
  for (let i = 0; i < entran.length; i += TANDA) {
    const tanda = entran.slice(i, i + TANDA);
    // las propuestas guardadas se escribieron con el saneado de su noche: se vuelven a sanear antes de ir al modelo
    const limpia = (p) => ({ ...p, patron: limpio(p.patron), repo: limpio(p.repo), redaccion: Object.fromEntries(Object.entries(p.redaccion || {}).map(([k, v]) => [k, typeof v === 'string' ? limpio(v) : v])) });
    const r = await llamar({ prompt: promptDeRecomendacion(tanda.map((x) => limpia(x.p))), nightly: noche, env });
    // con el modelo caído no se le sigue pidiendo esa noche
    if (!r || !r.ok) { fallo((r && r.fallo) || 'red'); entran.slice(i).forEach((x) => sin(x, 'fallo')); break; }
    sumar(r.tokens);
    const respuestas = leerRecomendaciones(r.texto);
    if (!respuestas.size) fallo('respuesta_ilegible');
    tanda.forEach((x, j) => {
      const v = respuestas.get(j + 1);
      const accion = v && Object.hasOwn(ACCION_RECOMENDADA, v.recommend) && ACCION_RECOMENDADA[v.recommend];
      if (!accion || !razonSegura(v.why)) { sin(x, 'respuesta_ilegible'); return; }
      entradas[x.huella] = { recomendacion: { accion, por: 'modelo', modelo: limpio(noche.model), porque: limpio(v.why), el: today, de: x.de }, sin_recomendacion: null };
    });
  }
  return Object.fromEntries(Object.keys(entradas).sort().map((h) => [h, entradas[h]]));
}

/**
 * Lo que se repite en el equipo. `lineas`: `{ maquina, persona, dia, repo, tool, summary, ts, status }`, con la máquina
 * y la persona ya resueltas (sin `persona`, la máquina cuenta como una). Candidato: ≥3 veces; `alcance: 'equipo'` en ≥2
 * personas, `'persona'` en una. Orden: las del equipo, más personas, más máquinas, más veces, y la clave.
 */
function findTeamCandidates(lineas) {
  const grupos = new Map();
  for (const l of lineas) {
    const clave = claveDe(l);
    if (!grupos.has(clave)) grupos.set(clave, { clave, repo: l.repo, tool: l.tool, summary: String(l.summary || '').slice(0, 60).trim(), items: [], maquinas: new Set(), personas: new Set(), desde: l.dia, hasta: l.dia });
    const g = grupos.get(clave);
    g.items.push(l);
    g.maquinas.add(l.maquina);
    g.personas.add(l.persona || `maquina:${l.maquina}`);
    if (l.dia < g.desde) g.desde = l.dia;
    if (l.dia > g.hasta) g.hasta = l.dia;
  }
  const out = [];
  for (const g of grupos.values()) {
    const veces = g.items.length;
    const maquinas = g.maquinas.size;
    const personas = g.personas.size;
    if (veces < MIN_VECES) continue;
    const alcance = personas >= 2 ? 'equipo' : 'persona';
    out.push({ clave: g.clave, huella: huella(g.clave), repo: g.repo, tool: g.tool, summary: g.summary, veces, maquinas, personas, alcance, desde: g.desde, hasta: g.hasta, items: g.items });
  }
  const delEquipo = (c) => (c.alcance === 'equipo' ? 0 : 1);
  out.sort((a, b) => (delEquipo(a) - delEquipo(b)) || (b.personas - a.personas) || (b.maquinas - a.maquinas) || (b.veces - a.veces) || (a.clave < b.clave ? -1 : a.clave > b.clave ? 1 : 0));
  return out;
}

const sumarDias = (dia, n) => new Date(Date.parse(`${dia}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/**
 * Las medidas de cada propuesta, sin modelo (T-567), por huella:
 *   · `costo`: en la ventana de la noche, cuántas veces apareció el patrón, cuántas terminaron en error y en cuántos días
 *     de trabajo (máquina y día) se repitió;
 *   · `afloja`: si «cuándo aplica» o «qué hacer» afloja un control (`AFLOJA_CONTROL`), con la palabra que lo marcó;
 *   · `efecto` (sólo en las aprobadas): el patrón DIAS_EFECTO días antes y DIAS_EFECTO después de la fecha de la decisión.
 *     `midiendo` mientras no pasaron, `fuera_de_ventana` si el «antes» cae fuera de lo que la noche lee, `sin_fecha` si
 *     la decisión no la trae. La fecha es la de la decisión, no la de llegada a cada máquina: el «después» incluye los días
 *     en que el pedido del perfil todavía no había entrado.
 * `lineas` ya saneadas (`leerEspejo`), `propuestas` el Map de `leerPropuestas`. Un conteo sin datos de la noche no es 0:
 * quien llama no lo pide si no leyó el espejo.
 */
function medirPropuestas({ lineas, propuestas, today, ventanaDias = VENTANA_DIAS }) {
  const porHuella = new Map();
  for (const l of lineas || []) {
    const h = huella(claveDe(l));
    if (!porHuella.has(h)) porHuella.set(h, []);
    porHuella.get(h).push(l);
  }
  const inicioVentana = sumarDias(today, -ventanaDias);
  const contar = (ls) => ({ veces: ls.length, errores: ls.filter((l) => l.status === 'error').length,
    dias: new Set(ls.map((l) => `${l.maquina}|${l.dia}`)).size });
  const out = {};
  for (const [h, { p }] of propuestas || new Map()) {
    if (!p || p.estado === 'ilegible' || p.estado === 'descartada') continue;
    const ls = porHuella.get(h) || [];
    const r = p.redaccion || {};
    const texto = `${r.trigger || ''} ${r.action || ''}`;
    const m = AFLOJA_CONTROL.exec(texto);
    const e = { costo: contar(ls), afloja: m ? { si: true, palabra: m[0].slice(0, 40) } : { si: false } };
    if (p.estado === 'aprobada') {
      const el = p.decision && typeof p.decision.el === 'string' ? p.decision.el.slice(0, 10) : null;
      if (!el || !/^\d{4}-\d{2}-\d{2}$/.test(el)) e.efecto = { estado: 'sin_fecha' };
      else {
        const desde = sumarDias(el, -DIAS_EFECTO);
        const hasta = sumarDias(el, DIAS_EFECTO);
        if (desde < inicioVentana) e.efecto = { estado: 'fuera_de_ventana', desde: el };
        else if (hasta > today) e.efecto = { estado: 'midiendo', desde: el, faltan: Math.round((Date.parse(hasta) - Date.parse(today)) / 86400000) };
        else {
          e.efecto = { estado: 'medido', desde: el, dias: DIAS_EFECTO,
            antes: contar(ls.filter((l) => l.dia >= desde && l.dia < el)), despues: contar(ls.filter((l) => l.dia >= el && l.dia < hasta)) };
        }
      }
    }
    out[h] = e;
  }
  return Object.fromEntries(Object.keys(out).sort().map((h) => [h, out[h]]));
}

/**
 * Las uniones de carpetas del espejo (`.carpetas-de-maquina.json`, de download-runs.js): una vieja unida cuenta como su
 * nueva; una compartida, sola. Sin el archivo, `null` (cada carpeta cuenta sola y el informe lo dice).
 */
function leerUniones(espejo) {
  let u;
  try { u = JSON.parse(fs.readFileSync(path.join(espejo, '.carpetas-de-maquina.json'), 'utf8')); } catch (_) { return null; }
  const carpetas = u && u.carpetas && typeof u.carpetas === 'object' ? u.carpetas : {};
  const a = {};
  let unidas = 0;
  let compartidas = 0;
  for (const [vieja, x] of Object.entries(carpetas)) {
    if (x && x.estado === 'unida' && typeof x.nueva === 'string') { a[vieja] = x.nueva; unidas++; } else if (x && x.estado === 'compartida') compartidas++;
  }
  return { a, resumen: { unidas, compartidas } };
}

// lo más que se abre un día de instintos de una máquina: el tope de los registros (changes.js, TOPE_JSON_DESCOMPRIMIDO)
const TOPE_DIA = 64 * 1024 * 1024;
/** Los días de instintos del espejo: las líneas de la ventana, lo que no contó y el último día de cada máquina. */
function leerEspejo(espejo, hoy) {
  const uniones = leerUniones(espejo);
  const maquinaDe = (c) => (uniones && uniones.a[c]) || c;
  const r = { lineas: [], ilegibles: 0, dias_ilegibles: 0, sin_repo: 0, dias: 0, maquinas: new Set(), personas: new Set(), maquinas_sin_duenio: 0, ultimo: new Map(), uniones: uniones ? uniones.resumen : 'no_medidas' };
  let carpetas = [];
  try { carpetas = fs.readdirSync(espejo, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch (_) { carpetas = []; }
  // una máquina que cambió de carpeta vuelve a subir sus días a la nueva: un día de una máquina se lee una sola vez, y
  // la carpeta nueva (la que es la máquina) va primero
  const propia = (c) => (maquinaDe(c) === c ? 0 : 1);
  // la persona de cada máquina: el dueño que declara su place.json (la carpeta nueva primero, después una vieja unida).
  // Se guarda una huella del correo, nunca el correo
  const personaDe = new Map();
  for (const c of carpetas.slice().sort((a, b) => (propia(a) - propia(b)) || (a < b ? -1 : a > b ? 1 : 0))) {
    const m = maquinaDe(c);
    if (personaDe.has(m)) continue;
    let owner = null;
    try { owner = JSON.parse(fs.readFileSync(path.join(espejo, c, 'registros', 'place.json'), 'utf8')).owner; } catch (_) { owner = null; }
    if (typeof owner === 'string' && CORREO.test(owner.trim())) personaDe.set(m, `persona:${crypto.createHash('sha256').update(owner.trim().toLowerCase()).digest('hex').slice(0, 16)}`);
  }
  const leidos = new Set();
  for (const c of carpetas.sort((a, b) => (propia(a) - propia(b)) || (a < b ? -1 : a > b ? 1 : 0))) {
    let archivos;
    try { archivos = fs.readdirSync(path.join(espejo, c, 'instincts')); } catch (_) { continue; }
    const m = maquinaDe(c);
    for (const f of archivos.sort()) {
      const dm = DIA_ARCHIVO.exec(f);
      if (!dm) continue;
      const dia = dm[1];
      const atras = diasEntre(dia, hoy);
      if (atras < 0) continue;
      if (!r.ultimo.has(m) || r.ultimo.get(m) < dia) r.ultimo.set(m, dia);
      if (atras >= VENTANA_DIAS || leidos.has(`${m}|${dia}`)) continue;
      leidos.add(`${m}|${dia}`);
      r.dias++;
      if (!r.maquinas.has(m)) {
        r.personas.add(personaDe.get(m) || `maquina:${m}`);
        if (!personaDe.has(m)) r.maquinas_sin_duenio++;
      }
      r.maquinas.add(m);
      let texto;
      // un día entero que no se lee no es «no hubo nada ese día»: la lectura queda a medias
      // con tope: un día de unos KB que abre a GB (subido con la llave de sólo crear) no se junta entero (A41)
      try { texto = zlib.gunzipSync(fs.readFileSync(path.join(espejo, c, 'instincts', f)), { maxOutputLength: TOPE_DIA }).toString('utf8'); } catch (_) { r.dias_ilegibles++; continue; }
      for (const cruda of texto.split('\n')) {
        if (!cruda.trim()) continue;
        let l;
        try { l = JSON.parse(cruda); } catch (_) { r.ilegibles++; continue; }
        if (!l || typeof l !== 'object') { r.ilegibles++; continue; }
        if (!l.repo || typeof l.repo !== 'string') { r.sin_repo++; continue; }
        // el resumen pasa por el saneado antes de todo: la clave del grupo, el patrón y lo que va al modelo salen de él
        // cortado y en minúscula, y un día subido antes de un arreglo del saneado puede traer un secreto
        r.lineas.push({ maquina: m, persona: personaDe.get(m) || `maquina:${m}`, dia, repo: l.repo, tool: String(l.tool || ''), summary: l.summary == null ? '' : sanitize(String(l.summary), null), ts: l.ts, status: l.status });
      }
    }
  }
  return r;
}

/** Las propuestas que ya están en el repo de operaciones: huella → { p, archivo }. `null` si la carpeta no se lee. */
function leerPropuestas(dir) {
  const out = new Map();
  let archivos;
  try { archivos = fs.readdirSync(dir); } catch (e) { return e && e.code === 'ENOENT' ? out : null; }
  for (const f of archivos) {
    const m = /^([0-9a-f]{10})\.json$/.exec(f);
    if (!m) continue;
    let p;
    try { p = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (_) { p = { estado: 'ilegible' }; }
    out.set(m[1], { p, archivo: path.join(dir, f) });
  }
  return out;
}

/**
 * ¿El modelo contestó la lista vacía? Un «[]» solo en su renglón, suelto o dentro de un bloque cercado (yaml, yml o json,
 * con una frase antes o no): la misma lectura que `extractYamlArray`, que primero saca el bloque cercado.
 */
function respuestaVacia(texto) {
  const bloque = String(texto || '').match(/```[a-z]*\s*\n([\s\S]*?)```/i);
  return /^\s*\[\]\s*$/m.test(bloque ? bloque[1] : String(texto || ''));
}

/** El candidato en la forma que leen `buildPrompt` y la revisión del observador. */
// la clave y los resúmenes vienen de líneas ya saneadas al leerlas; se vuelven a pasar por si alguien llama con otras
const paraElModelo = (c, limpio) => ({ key: limpio(c.clave), count: c.veces, items: c.items.map((l) => ({ ts: l.ts, status: l.status, summary: limpio(l.summary) })) });

function escribirJson(archivo, datos) {
  fs.mkdirSync(path.dirname(archivo), { recursive: true });
  const tmp = `${archivo}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(datos, null, 2)}\n`);
  fs.renameSync(tmp, archivo);
}

/**
 * El archivo de una propuesta decidida, tal como queda en `inbox/instincts/propuestas/<huella>.json`: la propuesta con
 * su `estado` (`aprobada` o `rechazada`) y su `decision` (`{ por, el, texto, pedido[, motivo] }` o `{ por, el, motivo }`). Lo
 * escribe el sitio (pestaña Aprendizajes) con esta misma función, así lo que decide el sitio y lo que lee la noche no se
 * separan. Un estado que no es una decisión tira.
 */
function archivoDecidido(propuesta, { estado, por, el, texto = null, motivo = null, pedido = null } = {}) {
  if (estado !== 'aprobada' && estado !== 'rechazada') throw new Error(`archivoDecidido: estado «${estado}» no es una decisión`);
  // una aprobada lleva motivo sólo si lo pidió una regla que afloja un control (T-567)
  const decision = estado === 'aprobada' ? { por, el, texto, pedido, ...(motivo ? { motivo } : {}) } : { por, el, motivo };
  return `${JSON.stringify({ ...propuesta, estado, decision }, null, 2)}\n`;
}

function informeVacio(fecha) {
  return { fecha, estado: null, motivo: null, parcial: false, uniones: null, maquinas: null, maquinas_sin_reportar: null,
    personas: null, maquinas_sin_duenio: null, de_una_persona: null, dos_o_mas_maquinas: null, candidatos: null, ya_propuestas: null, nuevas: null, en_espera: null, en_espera_por: null, con_redaccion: null, sin_redaccion: null, sin_completar: null,
    descartadas: null, filtradas: null, recomendadas: null, sin_recomendacion: null, pendientes_total: null, ilegibles: null, dias_ilegibles: null, sin_repo: null, propuestas_ilegibles: null,
    modelo: null, revision: null, tokens: null };
}

/** El ambiente del proceso que guarda: el de la noche sin las llaves del modelo, que guardar no usa. */
function ambienteDelQueGuarda(env) {
  const { NIGHTLY_SECRETS, NIGHTLY_MODEL_KEY } = require(path.join(ROOT, 'scripts', 'lib', 'nightly-model.js'));
  const llaves = new Set([NIGHTLY_MODEL_KEY, ...Object.values(NIGHTLY_SECRETS)]);
  return Object.fromEntries(Object.entries(env || {}).filter(([k]) => !llaves.has(k)));
}

function guardarConPush({ ops, rutas, mensaje, today }) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'ci', 'push-nightly-data.js'), 'save', '--repo', ops, '--message', mensaje,
    '--today', today, '--require-daily', `${INFORMES}/instintos-{day}.json`, '--', ...rutas], { windowsHide: true, cwd: ops, stdio: ['ignore', 'inherit', 'inherit'], env: ambienteDelQueGuarda(process.env) });
  return { ok: r.status === 0 };
}

function sincronizarConPush({ ops, rutas }) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'ci', 'push-nightly-data.js'), 'sync', '--repo', ops, '--', ...rutas], { windowsHide: true, cwd: ops, stdio: ['ignore', 'inherit', 'inherit'], env: ambienteDelQueGuarda(process.env) });
  return { ok: r.status === 0 };
}

/**
 * La noche entera. opts: profile · teamRepos · mailbox · ops · today · noPush · home (para el saneado) · env · deps
 * (`bajar`, `resolveNightly`, `llamar`, `guardar`, `sincronizar`: las pruebas pasan las suyas). `{ codigo, informe }`.
 */
async function correrNoche(opts) {
  const { ops, today, noPush = false, env = process.env } = opts;
  const home = opts.home || os.homedir();
  const deps = opts.deps || {};
  const bajar = deps.bajar || ((o) => require(path.join(ROOT, 'scripts', 'metrics', 'download-runs.js')).bajar(o));
  const resolver = deps.resolveNightly || ((o) => require(path.join(ROOT, 'scripts', 'lib', 'nightly-model.js')).resolveNightly(o));
  const llamar = deps.llamar || ((o) => require('./instinct-model.js').llamar(o));
  const guardar = deps.guardar || ((o) => guardarConPush({ ops, today, ...o }));
  const sincronizar = deps.sincronizar || ((rutas) => sincronizarConPush({ ops, rutas }));
  const dirPropuestas = path.join(ops, PROPUESTAS);
  const lugares = [path.join(ops, 'inbox', 'instincts')];
  const informe = informeVacio(today);

  const terminar = (codigo) => {
    escribirJson(path.join(ops, INFORMES, `instintos-${today}.json`), informe);
    if (!noPush) {
      const g = guardar({ rutas: RUTAS, mensaje: `chore(aprendizajes): propuestas de ${today} [nocturno]`, requireDaily: `${INFORMES}/instintos-{day}.json` });
      if (!g || !g.ok) { log('el guardado en el repo de operaciones NO viajó'); return { codigo: 1, informe }; }
    }
    return { codigo, informe };
  };
  const noMedido = (motivo) => { informe.estado = 'no_medido'; informe.motivo = MOTIVOS.includes(motivo) ? motivo : 'bajada_fallo'; return terminar(1); };

  // lo más nuevo de main antes de mirar qué ya está propuesto
  if (!noPush) {
    const s = sincronizar(RUTAS);
    if (!s || !s.ok) return noMedido('sync_fallo');
  }

  let perfil;
  try { perfil = JSON.parse(fs.readFileSync(opts.profile, 'utf8')); } catch (_) { return noMedido('perfil_ilegible'); }
  if (!perfil || typeof perfil !== 'object') return noMedido('perfil_ilegible');
  if (!(perfil.integrations && perfil.integrations.instincts === true)) { informe.estado = 'apagado'; return terminar(0); }

  // la bajada se decide por su estado, no por el código de salida (download-runs.js sale 0 también sin az)
  let bajada;
  try { bajada = await bajar({ instintos: true, sinHilos: true, budgetMs: TOPE_BAJADA_MS, dirBuzon: opts.mailbox, log }); } catch (_) { bajada = null; }
  const res = (bajada && bajada.res) || {};
  const entera = BAJADA_ENTERA.has(res.estado);
  if (!entera && !BAJADA_A_MEDIAS.has(res.estado)) return noMedido(res.estado || 'bajada_fallo');
  informe.parcial = !entera || res.completo === false;

  const espejo = leerEspejo(opts.mailbox, today);
  if (!espejo.dias) return noMedido('sin_dias');
  const existentes = leerPropuestas(dirPropuestas);
  if (!existentes) return noMedido('propuestas_ilegibles');

  informe.uniones = espejo.uniones;
  informe.maquinas = espejo.maquinas.size;
  informe.personas = espejo.personas.size;
  informe.maquinas_sin_duenio = espejo.maquinas_sin_duenio;
  informe.maquinas_sin_reportar = [...espejo.ultimo.values()].filter((d) => diasEntre(d, today) > DIAS_SIN_REPORTAR).length;
  informe.ilegibles = espejo.ilegibles;
  informe.dias_ilegibles = espejo.dias_ilegibles;
  if (espejo.dias_ilegibles) informe.parcial = true;
  informe.sin_repo = espejo.sin_repo;
  // una propuesta que no se lee bloquea su huella: se cuenta, para que alguien la mire
  informe.propuestas_ilegibles = [...existentes.values()].filter((x) => x.p.estado === 'ilegible').length;

  const limpio = (t) => (t == null ? null : sanitize(String(t), home));
  const proyectos = leerProyectosConReglas(ops);
  const filtradas = { conteo_sin_leccion: 0, carpeta_de_trabajo: 0, ruta_de_una_maquina: 0, un_solo_proyecto: proyectos.claves ? 0 : null, repo_del_arnes: 0 };
  const arnes = delArnes(opts.teamRepos);
  const candidatos = findTeamCandidates(espejo.lineas);
  const nuevos = [];
  const aCompletar = [];
  let yaPropuestas = 0;
  // los candidatos que se repiten en 2 o más máquinas, contados aparte para ver en qué filtro se pierden
  const deDos = { candidatos: 0, ya_propuestas: 0, ruido: Object.fromEntries(ORDEN_DEL_RUIDO.map((k) => [k, 0])), nuevos: 0 };
  const antes = new Map([...existentes].map(([h, x]) => [h, x.p.estado]));
  for (const c of candidatos) {
    let e = existentes.get(c.huella);
    // lo que la noche descartó cuando era de una persona se vuelve a mirar si ahora lo repite el equipo (T-658); lo que
    // había dejado de repetirse, si se repite otra vez
    if (e && e.p.estado === 'descartada' && ((c.alcance === 'equipo' && e.p.alcance === 'persona') || e.p.motivo_corto === YA_NO_ES_CANDIDATA)) { existentes.delete(c.huella); e = undefined; }
    const enDos = c.maquinas >= 2;
    if (enDos) deDos.candidatos++;
    // se juzga lo que guardaría la propuesta: lo filtrado no ocupa lugar en el tope ni queda en espera
    const ruido = motivoDeRuido({ repo: limpio(c.repo), summary: limpio(c.summary) })
      || (esDelArnes(limpio(c.repo), String(limpio(c.summary) || '').slice(0, 60).trim(), arnes) ? 'repo_del_arnes' : null);
    if (!e) {
      if (ruido) filtradas[ruido]++; else nuevos.push(c);
      if (enDos) { if (ruido) deDos.ruido[ruido]++; else deDos.nuevos++; }
      continue;
    }
    yaPropuestas++;
    if (enDos) deDos.ya_propuestas++;
    if (abierta(e.p) && e.p.redaccion == null && !ruido && !e.p.rechazo_sugerido) aCompletar.push({ c, marcada: Boolean(e.p.para_revisar) });
  }
  // primero lo que ya espera sin redacción, después lo nuevo del equipo y al final lo de una persona que quedó
  // para revisar (T-658): son hasta 30 por noche y no le quitan el cupo de redacción al equipo. Lo nuevo de una persona va
  // a su revisión propia, con su tope
  const nuevosDeUna = nuevos.filter((c) => c.alcance === 'persona');
  const elegibles = [...aCompletar.filter((x) => !x.marcada).map((x) => x.c), ...nuevos.filter((c) => c.alcance !== 'persona'), ...aCompletar.filter((x) => x.marcada).map((x) => x.c)];

  // el modelo de la noche, o ninguno
  let noche;
  try { noche = resolver({ orgConfig: opts.teamRepos, env }); } catch (_) { noche = { ok: false, status: 'unreadable' }; }
  const listo = !!(noche && noche.ok);
  informe.modelo = listo ? { provider: noche.provider, model: noche.model, estado: 'ok' }
    : { provider: (noche && noche.provider) || null, model: (noche && noche.model) || null, estado: (noche && noche.status) || 'unreadable' };
  const sinModelo = listo ? null : (noche && noche.status === 'no-secret' ? 'sin_llave' : 'sin_modelo');
  const aRedactar = listo ? elegibles.slice(0, TOPE_MODELO) : [];

  // lo ya decidido, por el hash de siempre: lo de antes del sitio y lo que el sitio decidió
  const decididos = O.existingHashes({ lugares });
  for (const { p } of existentes.values()) {
    if ((p.estado === 'aprobada' || p.estado === 'rechazada') && p.redaccion && p.redaccion.trigger) decididos.add(O.instinctHash(String(p.redaccion.trigger), String(p.redaccion.action || '')));
  }

  const resultado = new Map();   // huella → { tipo: 'redactada' | 'descartada' | 'sin', … }
  const tokens = { entrada: 0, salida: 0, informados: false };
  const sumar = (t) => {
    if (!t) return;
    tokens.informados = true;
    tokens.entrada += Number(t.entrada) || 0;
    tokens.salida += Number(t.salida) || 0;
  };
  const aceptadas = [];
  const fallos = {};   // código de la lista cerrada de instinct-model.js → cuántas llamadas fallaron así
  const fallo = (codigo) => { fallos[codigo] = (fallos[codigo] || 0) + 1; };
  for (let i = 0; i < aRedactar.length; i += TANDA) {
    const tanda = aRedactar.slice(i, i + TANDA);
    const r = await llamar({ prompt: O.buildPrompt(tanda.map((c) => paraElModelo(c, limpio)), espejo.lineas.length, { proyectosConReglas: proyectos.nombres || undefined, idioma: idiomaDe(perfil) }), nightly: noche, env });
    if (!r || !r.ok) { fallo((r && r.fallo) || 'red'); for (const c of tanda) resultado.set(c.huella, { tipo: 'sin', causa: 'fallo' }); continue; }
    sumar(r.tokens);
    const texto = String(r.texto || '');
    const items = O.extractYamlArray(texto);
    const porIndice = new Map();
    let rotas = 0;   // entradas que no se pueden usar: no se sabe qué quiso decir el modelo de los que faltan
    for (const inst of items) {
      const k = Number(inst.candidate_index);
      if (!(Number.isInteger(k) && k >= 1 && k <= tanda.length && inst.trigger && inst.action && Number.isFinite(parseFloat(inst.confidence)))) rotas++;
      else if (!porIndice.has(k)) porIndice.set(k, inst);
    }
    // una respuesta sin ninguna propuesta que se pueda usar no es «el modelo no propuso nada» (eso es un «[]» explícito):
    // es un fallo, y la tanda se vuelve a pedir otra noche en vez de quedar descartada para siempre
    if (!porIndice.size && !(items.length === 0 && respuestaVacia(texto))) {
      fallo('respuesta_ilegible');
      for (const c of tanda) resultado.set(c.huella, { tipo: 'sin', causa: 'fallo' });
      continue;
    }
    if (rotas) fallo('respuesta_ilegible');
    tanda.forEach((c, j) => {
      const inst = porIndice.get(j + 1);
      if (!inst) { resultado.set(c.huella, rotas ? { tipo: 'sin', causa: 'fallo' } : { tipo: 'descartada', motivo: 'sin_propuesta' }); return; }
      const conf = parseFloat(inst.confidence);
      if (!(conf >= MIN_CONFIANZA)) { resultado.set(c.huella, { tipo: 'descartada', motivo: 'confianza', inst }); return; }
      const hash = O.instinctHash(String(inst.trigger), String(inst.action));
      if (decididos.has(hash)) { resultado.set(c.huella, { tipo: 'descartada', motivo: 'ya_decidida', inst, hash }); return; }
      resultado.set(c.huella, { tipo: 'redactada', inst });
      aceptadas.push({ c, inst });
    });
  }

  // una sola revisión contra lo ya decidido y el catálogo del arnés; si falla o no se entiende, lo propuesto sigue
  if (aceptadas.length) {
    const insts = aceptadas.map((a, k) => ({ ...a.inst, candidate_index: k + 1 }));
    const rev = O.promptDeRevision(insts, aceptadas.map((a) => paraElModelo(a.c, limpio)), noche.provider, { lugares, propuestas: dirPropuestas });
    informe.revision = rev.prompt ? 'fallo' : 'sin_revision';
    if (rev.prompt) {
      const r = await llamar({ prompt: rev.prompt, nightly: noche, env });
      const veredictos = r && r.ok ? O.leerRevision(r.texto, insts.length) : null;
      if (r && r.ok) sumar(r.tokens);
      // una respuesta sin ningún veredicto no revisó nada: cuenta como fallo, igual que una llamada caída
      if (veredictos && veredictos.size) {
        informe.revision = 'ok';
        aceptadas.forEach((a, k) => {
          const v = veredictos.get(k + 1);
          const d = v ? O.decidirDescarte(v, rev, k) : null;
          if (d && d.cita) resultado.set(a.c.huella, { tipo: 'descartada', motivo: 'cubierta', inst: a.inst, cita: d.cita });
        });
      } else {
        fallo(r && r.ok ? 'respuesta_ilegible' : (r && r.fallo) || 'red');
        log('la revisión contra lo que ya existe falló: lo propuesto sigue sin revisar');
      }
    }
  }

  // todo lo que escribe el modelo pasa por el saneado, también los campos cortos
  const redaccionDe = (inst) => ({
    trigger: limpio(inst.trigger), action: limpio(inst.action), domain: limpio(inst.domain), scope: limpio(inst.scope),
    confidence: parseFloat(inst.confidence), reasoning: limpio(inst.reasoning || ''), tycon_artifact_suggestion: limpio(inst.tycon_artifact_suggestion),
  });
  // una propuesta nueva nace redactada o descartada con su motivo: `sin_redaccion` queda en 0 y lo que no se pudo redactar
  // espera sin archivo, contado por causa. Las pendientes viejas que no se pudieron completar se cuentan aparte
  const sinRedaccion = { tope: 0, fallo: 0, sin_modelo: 0, sin_llave: 0 };
  const sinCompletar = { tope: 0, fallo: 0, sin_modelo: 0, sin_llave: 0 };
  const enEsperaPor = { tope: 0, fallo: 0, sin_modelo: 0, sin_llave: 0 };
  let conRedaccion = 0;
  for (const c of elegibles) {
    let r = resultado.get(c.huella) || { tipo: 'sin', causa: sinModelo || 'tope' };
    const previa = existentes.get(c.huella);
    if (r.tipo === 'sin') {
      (previa ? sinCompletar : enEsperaPor)[r.causa]++;
      continue;   // una pendiente sin redacción sigue como estaba, y una nueva espera a otra noche
    }
    if (r.tipo === 'redactada' && esDeOtroProyecto(r.inst, c.repo, proyectos)) {
      r = { tipo: 'descartada', motivo: 'un_solo_proyecto', inst: r.inst };
      filtradas.un_solo_proyecto++;
    }
    const descartada = r.tipo === 'descartada';
    const p = {
      huella: c.huella, estado: descartada ? 'descartada' : EN_ANALISIS, herramienta: c.tool, repo: limpio(c.repo),
      patron: limpio(c.summary), veces: c.veces, maquinas: c.maquinas, personas: c.personas, alcance: c.alcance, desde: c.desde, hasta: c.hasta,
      propuesta_el: previa && previa.p.propuesta_el ? previa.p.propuesta_el : today,
      redaccion: r.inst ? redaccionDe(r.inst) : null,
      sin_redaccion: null,
      modelo: { provider: noche.provider, model: noche.model },
      decision: null,
      // la marca de la revisión de una persona sigue mientras la propuesta espera a alguien
      ...(previa && previa.p.para_revisar && c.alcance === 'persona' ? { para_revisar: previa.p.para_revisar } : {}),
    };
    if (descartada) {
      p.motivo_corto = r.motivo;
      if (r.cita) p.cita = r.cita;
      if (r.hash) p.hash_coincide = r.hash;
    } else conRedaccion++;
    escribirJson(path.join(dirPropuestas, `${c.huella}.json`), p);
  }

  // lo nuevo de una persona (T-658): el modelo dice si vale que lo mire alguien. Lo bueno queda en análisis, con
  // `para_revisar`, y la noche siguiente lo redacta; lo demás, descartado con el porqué: lo miró el modelo, no se archiva
  // sin mirar
  const deUna = await revisarDeUnaPersona({ candidatos: nuevosDeUna, noche, listo, sinModelo, llamar, env, limpio, sumar, fallo });
  let deUnaParaRevisar = 0;
  let deUnaDescartadas = 0;
  for (const c of nuevosDeUna) {
    const r = deUna.out.get(c.huella);
    if (!r) continue;
    const marcada = r.tipo === 'para_revisar';
    const p = {
      huella: c.huella, estado: marcada ? EN_ANALISIS : 'descartada', herramienta: c.tool, repo: limpio(c.repo),
      patron: limpio(c.summary), veces: c.veces, maquinas: c.maquinas, personas: c.personas, alcance: c.alcance, desde: c.desde, hasta: c.hasta,
      propuesta_el: today, redaccion: null, sin_redaccion: null, modelo: { provider: noche.provider, model: noche.model }, decision: null,
      ...(marcada ? { para_revisar: { porque: r.porque, el: today } } : { motivo_corto: 'una_persona', porque: r.porque }),
    };
    if (marcada) deUnaParaRevisar++; else deUnaDescartadas++;
    escribirJson(path.join(dirPropuestas, `${c.huella}.json`), p);
  }
  for (const [k, n] of Object.entries(deUna.sinRevisar)) enEsperaPor[k] += n;
  const deUnaEnEspera = Object.values(deUna.sinRevisar).reduce((a, b) => a + b, 0);

  const esperanRegla = new Set(aCompletar.map((x) => x.c.huella));
  for (const [huella, { p, archivo }] of existentes) {
    // sin regla y sin ser ya candidata (dejó de repetirse, o es de un repo del arnés), nadie se la va a escribir: se
    // descarta. Con el buzón a medias no se sabe, y espera
    if (abierta(p) && p.redaccion == null && !esperanRegla.has(huella) && !informe.parcial && !reglaDePendiente(p, proyectos)) {
      escribirJson(archivo, { ...p, estado: 'descartada', motivo_corto: YA_NO_ES_CANDIDATA, porque: 'Dejó de repetirse, o es trabajo sobre el arnés, antes de tener su regla.' });
    }
    // un proyecto que entró a la lista recupera lo que la noche le había descartado por esa regla
    if (p.estado !== 'descartada' || p.motivo_corto !== 'un_solo_proyecto' || !proyectos.claves || !proyectos.claves.has(nombreDeProyecto(p.repo))) continue;
    escribirJson(archivo, { ...p, estado: EN_ANALISIS, motivo_corto: undefined, porque: undefined });
  }

  const despues = leerPropuestas(dirPropuestas) || new Map();
  const abiertas = [...despues].filter(([, x]) => abierta(x.p));
  const porHuella = await recomendarPendientes({ pendientes: abiertas, anteriores: leerRecomendacionesAnteriores(ops), proyectos, noche, listo, sinModelo, llamar, env, today, limpio, sumar, fallo });
  escribirJson(path.join(ops, RECOMENDACIONES), { fecha: today, por_huella: porHuella });
  // a la persona le llega sólo lo que la noche recomienda aprobar; lo que recomienda rechazar se descarta con su motivo, y
  // lo que se quedó sin recomendación espera
  for (const [huella, x] of abiertas) {
    const r = porHuella[huella].recomendacion;
    const estado = !r ? EN_ANALISIS : r.accion === ACCION_RECOMENDADA.approve ? 'pendiente' : 'descartada';
    if (estado === x.p.estado) continue;
    x.p = { ...x.p, estado, ...(estado === 'descartada' ? { motivo_corto: r.regla || 'modelo', porque: r.porque } : {}) };
    escribirJson(x.archivo, x.p);
  }
  // las nuevas de esta noche son las que terminó de analizar: las que le llegan a la persona y las que descartó
  const cuantas = (estado) => [...despues].filter(([h, x]) => x.p.estado === estado && antes.get(h) !== estado).length;
  const descartadas = cuantas('descartada');
  // las medidas (T-567): de todas las propuestas que se deciden o se decidieron, con lo que la noche leyó del espejo
  escribirJson(path.join(ops, MEDIDAS), { fecha: today, ventana_dias: VENTANA_DIAS, dias_efecto: DIAS_EFECTO,
    por_huella: medirPropuestas({ lineas: espejo.lineas, propuestas: despues, today }) });
  const recomendadas = { regla: 0, modelo: 0 };
  const sinRecomendacion = { fallo: 0, sin_modelo: 0, sin_llave: 0, tope: 0, sin_redaccion: 0, respuesta_ilegible: 0 };
  for (const e of Object.values(porHuella)) {
    if (e.recomendacion) recomendadas[e.recomendacion.por]++; else sinRecomendacion[e.sin_recomendacion]++;
  }
  Object.assign(informe, {
    estado: 'medido', motivo: null, candidatos: candidatos.length, ya_propuestas: yaPropuestas, nuevas: cuantas('pendiente') + descartadas,
    en_espera: Object.values(enEsperaPor).reduce((a, b) => a + b, 0), en_espera_por: enEsperaPor, con_redaccion: conRedaccion,
    sin_redaccion: sinRedaccion, sin_completar: sinCompletar, descartadas, filtradas, recomendadas, sin_recomendacion: sinRecomendacion,
    pendientes_total: abiertas.filter(([, x]) => x.p.estado === 'pendiente').length, de_una_persona: { para_revisar: deUnaParaRevisar, descartadas: deUnaDescartadas, en_espera: deUnaEnEspera },
    dos_o_mas_maquinas: embudoDeDos(deDos),
    tokens: tokens.informados ? { entrada: tokens.entrada, salida: tokens.salida } : null,
  });
  if (listo) informe.modelo.fallos = fallos;
  return terminar(0);
}

function parseArgs(argv) {
  const a = { noPush: false, json: false };
  const claves = { '--profile': 'profile', '--team-repos': 'teamRepos', '--mailbox': 'mailbox', '--operations': 'ops', '--today': 'today' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--no-push') a.noPush = true;
    else if (argv[i] === '--json') a.json = true;
    else if (claves[argv[i]]) a[claves[argv[i]]] = argv[++i];
    else return { error: `opción desconocida: ${argv[i]}` };
  }
  for (const k of ['profile', 'teamRepos', 'mailbox', 'ops', 'today']) if (!a[k]) return { error: `falta --${k === 'teamRepos' ? 'team-repos' : k}` };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.today)) return { error: '--today tiene que ser AAAA-MM-DD' };
  return a;
}

module.exports = { correrNoche, ambienteDelQueGuarda, findTeamCandidates, TOPE_DE_UNA_PERSONA, MIN_VECES, huella, leerEspejo, archivoDecidido, motivoDeRuido, MOTIVOS, RUTAS, PROPUESTAS, RECOMENDACIONES, MIN_CONFIANZA,
  MEDIDAS, DIAS_EFECTO, AFLOJA_CONTROL, medirPropuestas };

if (require.main === module) {
  const a = parseArgs(process.argv.slice(2));
  if (a.error) {
    process.stderr.write(`instinct-nightly: ${a.error}\nUso: node scripts/instincts/instinct-nightly.js --profile <team-profile.json> --team-repos <team-repos.json> --mailbox <espejo> --operations <árbol> --today <AAAA-MM-DD> [--no-push] [--json]\n`);
    process.exit(2);
  }
  correrNoche({ ...a, ops: path.resolve(a.ops), mailbox: path.resolve(a.mailbox) }).then(({ codigo, informe }) => {
    if (a.json) process.stdout.write(`${JSON.stringify(informe, null, 2)}\n`);
    else process.stdout.write(`aprendizajes ${informe.fecha}: ${informe.estado}${informe.motivo ? ` (${informe.motivo})` : ''}`
      + `${informe.estado === 'medido' ? ` · ${informe.nuevas} nuevas, ${informe.con_redaccion} con redacción, ${informe.en_espera} en espera` : ''}\n`);
    process.exitCode = codigo;
  }, (e) => {
    process.stderr.write(`instinct-nightly: error inesperado: ${String((e && e.message) || e).split('\n')[0].slice(0, 200)}\n`);
    process.exitCode = 1;
  });
}
