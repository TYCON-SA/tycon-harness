'use strict';
/*
 * org-config.js — EL NÚCLEO COMÚN DE LA CONFIGURACIÓN DE LA ORGANIZACIÓN.
 *
 * Qué resuelve: la configuración de una organización vive en tres archivos de dos repos —`team-repos.json` del perfil
 * del equipo, `operations.json` y `scripts/nightly/dashboard/sources.json` del repo de operaciones— más la lista de
 * paridad (`scripts/ci/product-parity.json`, también en operaciones). Dos pantallas los muestran por secciones: la
 * página local (`harness.js team-config`, scripts/setup/harness/team-config.js) y la pestaña Configuración del sitio
 * (scripts/site/tabs/config.js). Las dos sólo cambian el transporte; lo que es común vive acá:
 *   · LAS SECCIONES: qué parte de qué archivo, de qué repo, con qué lector y con qué identificador corto de rama.
 *   · LOS LECTORES: cada sección se valida con el `parse` del MISMO lector que usa el arnés (team-repos.js,
 *     operations-config.js, la lectura de las declaradas que exporta check-product-parity.js). Acá no hay un
 *     validador propio: `thresholdsParse` sólo recorre `thresholds` y llama a `umbralValido` de common.js.
 *   · REVISAR: aplicar el borrador de una sección sobre el archivo tal como está (el resto queda byte por byte)
 *     y validar el archivo entero.
 *   · La regla de la capa del equipo (`TEAM_REPOS_SINCE`, y `MERGE_SUITES_SINCE` y `MODELS_SINCE` para las claves que
 *     llegaron después), la plataforma del remoto, el formato con que se escribe.
 *   · La tabla de versiones por máquina y la vista de paridad por producto, que no editan nada.
 *   · EL CÓDIGO DE PANTALLA (`pantalla()`): el JS que la pestaña sirve como `/static/config.js`, sin nada en línea.
 *
 * Este archivo viaja en la imagen del sitio y en la copia fija del programa: no carga nada de `scripts/lib/` por ruta
 * relativa al cargar; los lectores se piden al árbol que se le pasa (`loadReader`) o se inyectan. No nombra ninguna
 * configuración de máquina ni ningún valor de una organización. Casos: scripts/tests/site-config.test.js.
 */
const fs = require('fs');
const path = require('path');

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
// Un comentario en un archivo de la organización: la clave empieza con «_» (`_comment`, `_note`, `__doc`) y su valor es
// texto. Vale donde las claves son nombres de campos; donde son datos (productos, personas) se sigue mirando «__», para no
// tapar un nombre. Un «_» solo con forma de secreto, o que guarda un objeto, se revisa como cualquier clave; «__» sigue
// siendo comentario con cualquier valor.
const esComentario = (k, v) => k.startsWith('__') || (k.startsWith('_') && !/token|secret|sas|password|passwd|pwd|key|credential/i.test(k) && (typeof v === 'string' || (Array.isArray(v) && v.every((s) => typeof s === 'string'))));
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/** Cómo queda escrito un archivo: dos espacios y un salto final (lo que espera el diff de quien revisa el pedido). */
const formatJson = (data) => `${JSON.stringify(data, null, 2)}\n`;

/**
 * Las secciones. `archivo` es la ruta en el repo; `repo` 'perfil' u 'operaciones'; `lector` el archivo de scripts/lib
 * (o de scripts/ci) que la valida; `claves` las claves del archivo que la sección edita (null = el archivo entero);
 * `idCorto` el identificador de la rama del pedido; `necesita` claves que el lector tiene que conocer para que
 * esta versión del arnés «sepa leer» la sección (una versión anterior a la que la crea no las trae).
 */
// los mensajes de este archivo viven en la tabla del sitio (scripts/site/texts.js, `org.*`); acá se arman en castellano
// y el sitio los dice en el idioma de cada pedido
const M = (clave, valores) => require('../site/texts.js').t('es', clave, valores);

const SECCIONES = Object.freeze([
  Object.freeze({ id: 'repos', titulo: 'Dónde vive cada repo', archivo: 'team-repos.json', repo: 'perfil', lector: 'team-repos.js', claves: null, idCorto: 'repos', necesita: [] }),
  Object.freeze({ id: 'responsables', titulo: 'A quién se asignan avisos y pedidos', archivo: 'operations.json', repo: 'operaciones', lector: 'operations-config.js', claves: ['owners', 'reviewers'], idCorto: 'operations', necesita: ['owners'] }),
  Object.freeze({ id: 'despliegues', titulo: 'Despliegues por producto', archivo: 'operations.json', repo: 'operaciones', lector: 'operations-config.js', claves: ['deployments'], idCorto: 'operations', necesita: ['deployments'] }),
  Object.freeze({ id: 'canal', titulo: 'El canal del aviso', archivo: 'operations.json', repo: 'operaciones', lector: 'operations-config.js', claves: ['notify'], idCorto: 'operations', necesita: ['notify'] }),
  Object.freeze({ id: 'personas', titulo: 'Personas y máquinas', archivo: 'operations.json', repo: 'operaciones', lector: 'operations-config.js', claves: ['people'], idCorto: 'operations', necesita: ['people'] }),
  Object.freeze({ id: 'sitio', titulo: 'El sitio: los que mantienen, el buzón, el refresco, la dirección', archivo: 'operations.json', repo: 'operaciones', lector: 'operations-config.js', claves: ['site'], idCorto: 'operations', necesita: ['site'] }),
  Object.freeze({ id: 'umbrales', titulo: 'Umbrales', archivo: 'scripts/nightly/dashboard/sources.json', repo: 'operaciones', lector: 'thresholds', claves: ['thresholds'], idCorto: 'thresholds', necesita: [] }),
  Object.freeze({ id: 'paridad', titulo: 'Paridad: las diferencias declaradas', archivo: 'scripts/ci/product-parity.json', repo: 'operaciones', lector: 'check-product-parity.js', claves: ['diferencias_declaradas'], idCorto: 'parity', necesita: [] }),
  // qué paquetes activa la organización (`packs.default`: all, none o una lista). El perfil se llama team-profile.json; un
  // repo del perfil que usa el nombre anterior del archivo se lee y se propone con ése (`archivoViejo`)
  Object.freeze({ id: 'paquetes', titulo: 'Paquetes', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['packs'], idCorto: 'profile', necesita: ['packs'] }),
  // lo que cambia la experiencia de cada dev, en el perfil del equipo, validado por el mismo lector de la
  // máquina. `rutas` (opcional): las hojas que la sección cambia dentro de sus `claves`; lo demás de esas claves queda
  // como estaba (Telegram, de cada máquina, no se edita desde la sección de integraciones).
  // si la organización usa una sesión que reenvía el ok de un dev (approvals.relay_session; vale sólo desde el perfil;
  // cuál sesión es, se designa en cada máquina)
  Object.freeze({ id: 'aprobaciones', titulo: 'Quién reenvía el ok de un dev', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['approvals'], rutas: Object.freeze(['approvals.relay_session', 'approvals.delegated_signing', 'approvals.owner_only', 'approvals.delegated_machines', 'approvals.levels', 'approvals.local_commit']), idCorto: 'profile', necesita: ['approvals'] }),
  // la dirección del sitio que abre el comando de barra org-site en cada máquina (site.url; vale sólo desde el perfil)
  Object.freeze({ id: 'direccionSitio', titulo: 'La dirección del sitio en cada máquina', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['site'], rutas: Object.freeze(['site.url']), idCorto: 'profile', necesita: ['site'] }),
  Object.freeze({ id: 'pruebaAMano', titulo: 'Prueba a mano de cada criterio', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['qa'], rutas: Object.freeze(['qa.manual_check']), idCorto: 'profile', necesita: ['qa'] }),
  // los frenos y medidores de todas las máquinas (switches): un freno sólo se enciende desde acá (apagarlo es de cada
  // máquina, con su variable); un medidor se enciende o se apaga. La variable puesta en una máquina gana
  Object.freeze({ id: 'interruptores', titulo: 'Frenos y medidores', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['switches'], idCorto: 'profile', necesita: ['switches'] }),
  Object.freeze({ id: 'coordinacion', titulo: 'Las sesiones de cada máquina', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['coordination'], rutas: Object.freeze(['coordination.max_working', 'coordination.session_names', 'coordination.max_passes', 'coordination.pass_min_free_pct']), idCorto: 'profile', necesita: ['coordination'] }),
  // los topes de archivos del camino corto (short_path; valen sólo desde el perfil, dentro de su máximo). `noSeAplicaSola`:
  // un cambio de esta sección nunca se completa solo con «los cambios de un mantenedor se aplican solos»: lo aprueba una
  // persona que no sea quien lo propone (scripts/site/tabs/config.js lo calcula en el servidor con esta lista)
  Object.freeze({ id: 'caminoCorto', titulo: 'Los topes del camino corto', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['short_path'], rutas: Object.freeze(['short_path.coordinator_max_files', 'short_path.max_files']), idCorto: 'profile', necesita: ['short_path'], noSeAplicaSola: true }),
  // cuándo la oficina de /office dice que una sesión que trabaja está callada
  Object.freeze({ id: 'oficina', titulo: 'La oficina de /office', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['office'], rutas: Object.freeze(['office.quiet_minutes']), idCorto: 'profile', necesita: ['office'] }),
  // lo asignado en vivo desde la máquina de cada dev (assigned): si está prendido y cada cuántos minutos se lee
  Object.freeze({ id: 'asignados', titulo: 'Lo asignado en vivo', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['assigned'], rutas: Object.freeze(['assigned.live', 'assigned.every_minutes']), idCorto: 'profile', necesita: ['assigned'] }),
  // lo que la máquina limpia sola y cuándo avisa que el disco se llena (maintenance). Con el orden de siempre: la
  // variable o la configuración de una máquina pisan al perfil, porque cuánto aguanta depende de la máquina
  Object.freeze({ id: 'mantenimiento', titulo: 'Lo que la máquina limpia sola', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['maintenance'], rutas: Object.freeze(['maintenance.worktree_idle_hours', 'maintenance.temp_days', 'maintenance.disk_warn_percent']), idCorto: 'profile', necesita: ['maintenance'] }),
  // el pipeline: si una ejecución ofrece cortar la sesión en sus puntos de control (pipeline.cut_session) y si escribe su
  // comentario vivo en el pedido y la tarjeta (pipeline.status_comment). Con el orden
  // de siempre: la variable o la máquina ganan al perfil
  Object.freeze({ id: 'pipeline', titulo: 'El pipeline', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['pipeline'], rutas: Object.freeze(['pipeline.cut_session', 'pipeline.status_comment']), idCorto: 'profile', necesita: ['pipeline'] }),
  // cómo se pone al día el freno de producción de cada máquina (guard.update): con la contraseña de su persona
  // o solo, con la versión publicada; vale sólo desde el perfil, y cada máquina instala el permiso con su contraseña
  Object.freeze({ id: 'frenoProduccion', titulo: 'Cómo se actualiza el freno de producción', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['guard'], rutas: Object.freeze(['guard.update']), idCorto: 'profile', necesita: ['guard'] }),
  Object.freeze({ id: 'respuesta', titulo: 'Cómo contesta el agente', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['response'], idCorto: 'profile', necesita: ['response'] }),
  Object.freeze({ id: 'integraciones', titulo: 'Integraciones', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['integrations'], rutas: Object.freeze(['integrations.timeTracking', 'integrations.notify', 'integrations.clockify', 'integrations.engram', 'integrations.mailbox', 'integrations.codex', 'integrations.nightly', 'integrations.codegraph']), idCorto: 'profile', necesita: ['integrations'] }),
  Object.freeze({ id: 'ado', titulo: 'Azure DevOps', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['ado'], rutas: Object.freeze(['ado.org']), idCorto: 'profile', necesita: ['ado'] }),
  Object.freeze({ id: 'actualizacion', titulo: 'Cómo se actualizan las máquinas', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['update'], rutas: Object.freeze(['update.channel', 'update.apply']), idCorto: 'profile', necesita: ['update'] }),
  Object.freeze({ id: 'instalacion', titulo: 'Perfil de instalación', archivo: 'team-profile.json', archivoViejo: 'perfil-equipo.json', repo: 'perfil', lector: 'harness-config', claves: ['install'], rutas: Object.freeze(['install.profile']), idCorto: 'profile', necesita: ['install'] }),
  // las conversaciones de las corridas: el interruptor del sitio, en operations.json
  // la marca de la organización en el sitio (el nombre, el logo del repo de operaciones y qué hacer con él en oscuro)
  Object.freeze({ id: 'organizacion', titulo: 'La organización', archivo: 'operations.json', repo: 'operaciones', lector: 'operations-config.js', claves: ['site'], rutas: Object.freeze(['site.brand.name', 'site.brand.logo', 'site.brand.dark']), idCorto: 'operations', necesita: ['site'] }),
  Object.freeze({ id: 'hilos', titulo: 'Conversaciones de las ejecuciones', archivo: 'operations.json', repo: 'operaciones', lector: 'operations-config.js', claves: ['site'], rutas: Object.freeze(['site.mailbox.threads']), idCorto: 'operations', necesita: ['site'] }),
  // el interruptor de la organización: con `true`, «Proponer» aprueba y completa el pedido con la identidad del sitio si
  // las políticas de main lo dejan. Cuenta el valor de main, nunca el del cambio que se propone (scripts/site/tabs/config.js)
  Object.freeze({ id: 'aplicar', titulo: 'Los cambios de quien mantiene el sitio', archivo: 'operations.json', repo: 'operaciones', lector: 'operations-config.js', claves: ['site'], rutas: Object.freeze(['site.auto_apply']), idCorto: 'operations', necesita: ['site'] }),
  // las fichas del tablero nocturno que el sitio no muestra (la lista es la de scripts/site/tabs/cards.js)
  Object.freeze({ id: 'fichas', titulo: 'Fichas que muestra el sitio', archivo: 'operations.json', repo: 'operaciones', lector: 'operations-config.js', claves: ['site'], rutas: Object.freeze(['site.hidden_cards']), idCorto: 'operations', necesita: ['site'] }),
  // el pedido de trabajo de una vulnerabilidad: su tipo, los campos fijos y los de cada gravedad. Un lector
  // que no conoce `work_items` deja la sección en «todavía no sabe leer»
  Object.freeze({ id: 'pedidos', titulo: 'Pedidos de trabajo', archivo: 'operations.json', repo: 'operaciones', lector: 'operations-config.js', claves: ['work_items'], idCorto: 'operations', necesita: ['work_items'] }),
  // cómo se mantiene al día el sitio: «automático» o «sólo aviso», en la misma pestaña que el sitio
  Object.freeze({ id: 'aldia', titulo: 'Cómo se actualiza el sitio', archivo: 'operations.json', repo: 'operaciones', lector: 'operations-config.js', claves: ['site'], rutas: Object.freeze(['site.update']), idCorto: 'operations', necesita: ['site'] }),
  // dos partes de team-repos.json con su propia sección: dónde corren las suites al mergear y el
  // modelo de cada trabajo del pipeline. Un lector anterior no las conoce: la sección dice «no sabe leer».
  // Comparten el identificador de rama con «repos»: un pedido abierto sobre el archivo frena los otros (un pedido por archivo)
  Object.freeze({ id: 'suites', titulo: 'Dónde corren las suites completas al mergear', archivo: 'team-repos.json', repo: 'perfil', lector: 'team-repos.js', claves: ['merge_suites'], idCorto: 'repos', necesita: ['merge_suites'] }),
  Object.freeze({ id: 'modelos', titulo: 'Modelos de cada trabajo del pipeline', archivo: 'team-repos.json', repo: 'perfil', lector: 'team-repos.js', claves: ['models'], idCorto: 'repos', necesita: ['models'] }),
  // el plazo del aviso de espera: cuántos minutos espera una corrida a una persona antes de avisar
  Object.freeze({ id: 'espera', titulo: 'Aviso de espera', archivo: 'team-repos.json', repo: 'perfil', lector: 'team-repos.js', claves: ['wait_notice'], idCorto: 'repos', necesita: ['wait_notice'] }),
  // el umbral del aviso de contexto: cuántos tokens lleva una sesión antes de recomendar /clear o una sesión nueva
  Object.freeze({ id: 'contexto', titulo: 'Aviso de contexto', archivo: 'team-repos.json', repo: 'perfil', lector: 'team-repos.js', claves: ['context_notice'], idCorto: 'repos', necesita: ['context_notice'] }),
  // la revisión de la semana: si corre y sus dos topes (dólares por ejecución y caracteres de material)
  Object.freeze({ id: 'revisionSemanal', titulo: 'Revisión de la semana', archivo: 'team-repos.json', repo: 'perfil', lector: 'team-repos.js', claves: ['weekly_review'], idCorto: 'repos', necesita: ['weekly_review'] }),
  // la política del pase adversarial de la organización: always o auto, sin off (saltearlo lo firma el dueño)
  Object.freeze({ id: 'paseAdversarial', titulo: 'Revisión a fondo', archivo: 'team-repos.json', repo: 'perfil', lector: 'team-repos.js', claves: ['deep_review'], idCorto: 'repos', necesita: ['deep_review'] }),
  // la revisión automática del plan: cuándo corre, quién aprueba, el dueño ausente y las lentes
  Object.freeze({ id: 'revisionDelPlan', titulo: 'Revisión del plan', archivo: 'team-repos.json', repo: 'perfil', lector: 'team-repos.js', claves: ['plan_review'], idCorto: 'repos', necesita: ['plan_review'] }),
  // con qué corre la revisión del plan y la del código: el revisor, el orden de respaldo, el comando propio y los verificadores
  Object.freeze({ id: 'conQueRevisa', titulo: 'Con qué corre la revisión', archivo: 'team-repos.json', repo: 'perfil', lector: 'team-repos.js', claves: ['review_runner'], idCorto: 'repos', necesita: ['review_runner'] }),
  // el umbral de cobertura de las líneas nuevas: el control de pruebas avisa por debajo de este porcentaje
  Object.freeze({ id: 'cobertura', titulo: 'Cobertura de las pruebas', archivo: 'team-repos.json', repo: 'perfil', lector: 'team-repos.js', claves: ['coverage'], idCorto: 'repos', necesita: ['coverage'] }),
  // el tope de vueltas de revisores de una story y los prefijos de reglas que cuentan como seguridad o datos
  Object.freeze({ id: 'revision', titulo: 'Vueltas de revisores', archivo: 'team-repos.json', repo: 'perfil', lector: 'team-repos.js', claves: ['review'], idCorto: 'repos', necesita: ['review'] }),
  // la unidad en que estima la organización (horas, días o puntos) y sus tasas a horas
  Object.freeze({ id: 'estimaciones', titulo: 'Estimaciones', archivo: 'team-repos.json', repo: 'perfil', lector: 'team-repos.js', claves: ['estimates'], idCorto: 'repos', necesita: ['estimates'] }),
  // la tecnología de la organización: terminaciones que también son código, herramientas de prueba y las reglas
  Object.freeze({ id: 'tecnologia', titulo: 'Tu tecnología', archivo: 'team-repos.json', repo: 'perfil', lector: 'team-repos.js', claves: ['stack'], idCorto: 'repos', necesita: ['stack'] }),
  // los modos de trabajo: se cambian desde su página, que usa las rutas de esta pestaña; acá, su estado y el enlace
  Object.freeze({ id: 'modos', titulo: 'Modos de trabajo', archivo: 'team-repos.json', repo: 'perfil', lector: 'team-repos.js', claves: ['work_modes'], idCorto: 'repos', necesita: ['work_modes'] }),
]);
const seccionPorId = (id) => SECCIONES.find((s) => s.id === id) || null;

/** El lector de una sección, del árbol del arnés; `null` si esta versión no lo trae. `lectores` (inyectados) manda. */
function loadReader(tree, nombre, lectores) {
  if (lectores && Object.prototype.hasOwnProperty.call(lectores, nombre)) return lectores[nombre];
  if (nombre === 'thresholds') return { parse: (t, o) => thresholdsParse(t, o) };
  // el lector de la configuración del arnés (el perfil del equipo): lo ubica pack-pieces.js, que lo carga a su lado
  if (nombre === 'harness-config') {
    const f = path.join(tree, 'scripts', 'lib', 'pack-pieces.js');
    if (!fs.existsSync(f)) return null;
    const r = require(f).configReader();
    return r && typeof r.parse === 'function' ? r : null;
  }
  const carpeta = nombre === 'check-product-parity.js' ? 'ci' : 'lib';
  const f = path.join(tree, 'scripts', carpeta, nombre);
  if (!fs.existsSync(f)) return null;
  const r = require(f);
  if (nombre === 'check-product-parity.js') return r && typeof r.leerDeclaradas === 'function' ? r : null;
  // el perfil del equipo valida el buzón de un conector con los conectores de este árbol (el lector no los carga solo)
  if (nombre === 'operations-config.js') { try { require(path.join(tree, 'scripts', 'lib', 'integrations.js')).giveMailboxConnectors(r); } catch (_) { /* sin integraciones, el lector solo */ } }
  return r && typeof r.parse === 'function' ? r : null;
}

/** ¿El lector de esta versión conoce las claves que la sección edita? (`KEYS` del lector; sin lista, se confía.) */
function lectorSabe(lector, seccion) {
  if (!lector) return false;
  if (seccion.lector === 'check-product-parity.js') return typeof lector.leerDeclaradas === 'function';
  if (!seccion.necesita.length || !Array.isArray(lector.KEYS)) return true;
  if (!seccion.necesita.every((k) => lector.KEYS.includes(k))) return false;
  // una sección sobre una hoja de `site` pide además que el lector conozca esa hoja: si no, un lector viejo
  // daría por buena una sección sobre una clave que rechaza, y el sitio se frenaría al leer el archivo
  for (const ruta of seccion.rutas || []) {
    const [arriba, hoja] = ruta.split('.');
    if (arriba === 'site' && hoja && Array.isArray(lector.SITE_KEYS) && !lector.SITE_KEYS.includes(hoja)) return false;
  }
  return true;
}

// ── la plataforma del remoto ─────────────────────────────────────────────────────────────────────────────────────
/** La plataforma y la dirección del repo, leídas de la dirección del remoto. */
function remoteOf(url) {
  const u = String(url || '').trim();
  let m = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(u);
  if (m) return { platform: 'github', org: m[1], repo: m[2], web: `https://github.com/${m[1]}/${m[2]}` };
  m = /dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/]+?)\/?$/.exec(u.replace(/\/\/[^@/]+@/, '//'))
    || /([^./@]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/]+)\/_git\/([^/]+?)\/?$/.exec(u.replace(/\/\/[^@/]+@/, '//'));
  if (m) return { platform: 'azure', org: m[1], project: decodeURIComponent(m[2]), repo: decodeURIComponent(m[3]), web: `https://dev.azure.com/${m[1]}/${m[2]}/_git/${m[3]}` };
  return { platform: null, web: null };
}

// ── la capa del equipo ───────────────────────────────────────────────────────────────────────────────────────────
/**
 * 🔴 La primera versión del arnés cuya lista cerrada de la capa admite `team-repos.json` (scripts/setup/harness/team.js).
 * Una máquina con una versión anterior rechaza la capa ENTERA si el perfil trae ese archivo. Por eso un cambio a
 * `team-repos.json` se propone SÓLO si el `team-layer.json` del perfil pide al menos esta versión (`requires.harness`).
 */
const TEAM_REPOS_SINCE = '2026.10.13.10';
/**
 * 🔴 Las claves de `team-repos.json` que llegaron después del archivo, con la primera versión cuyo lector las conoce (la
 * etiqueta del merge que las trajo): `merge_suites` y `models`. Una máquina con un lector
 * anterior ve una clave desconocida y rechaza la capa entera; por eso, con una de ellas en el archivo propuesto, el
 * perfil tiene que pedir al menos su versión, y con varias, la mayor.
 */
const MERGE_SUITES_SINCE = '2026.10.16.3';
const MODELS_SINCE = '2026.10.16.10';
// `wait_notice`: la etiqueta del merge que lo trajo al lector
const WAIT_NOTICE_SINCE = '2026.10.17.8';
// `wait_notice.enabled` (la organización apaga el aviso de espera): un lector anterior la ve como clave desconocida y
// descarta la sección. Provisoria hasta la etiqueta del merge que la trae al lector: frena de más, no de menos
const WAIT_NOTICE_ENABLED_SINCE = '2026.10.30.1';
// `wait_notice.owner_minutes` (el plazo del dueño cuando la espera ya le llegó a la coordinadora): igual que `enabled`,
// un lector anterior la ve como clave desconocida. Provisoria hasta la etiqueta del merge que la trae al lector
const WAIT_NOTICE_OWNER_SINCE = '2026.11.01.1';
// `wait_notice.peer_owner_minutes` (el plazo del dueño cuando la sesión espera a otra sesión): igual que `owner_minutes`.
// Provisoria hasta la etiqueta del merge que la trae al lector
const WAIT_NOTICE_PEER_SINCE = '2026.11.01.2';
// `coverage`: la etiqueta del merge que lo trajo al lector
const COVERAGE_SINCE = '2026.10.17.45';
// `review`: la etiqueta del merge que lo trajo al lector
const REVIEW_SINCE = '2026.10.20.43';
// `stack`: la etiqueta del merge que trajo `stack.rules` al lector (las terminaciones y las herramientas llegaron antes;
// se pide la versión que lee la clave entera)
const STACK_SINCE = '2026.10.19.11';
// los niveles de modelo: un lector anterior acepta `models` sólo con los nombres de Claude y, con un nivel
// adentro, descarta toda la configuración de modelos (techo incluido). Se pide sólo si el archivo trae algún nivel; con
// nombres, sigue MODELS_SINCE. Es la etiqueta del merge que trajo los niveles al lector
const MODEL_LEVELS_SINCE = '2026.10.21.9';
// `models.codex_reviewers` («inherit»): un lector anterior la ve como clave desconocida y descarta toda la configuración
// de modelos. Se pide sólo si el archivo la trae. Provisoria hasta la etiqueta del merge que la trae al lector
const CODEX_REVIEWERS_SINCE = '2026.10.22.22';
// los modelos por proveedor (`models.providers`, `allowed`, `nightly`): un lector anterior los ve como claves
// desconocidas y descarta toda la configuración de modelos (techo incluido). Se pide sólo si el archivo trae alguna.
// Provisoria hasta la etiqueta del merge que los trae al lector: está puesta para frenar de más, no de menos
const MODEL_PROVIDERS_SINCE = '2026.10.22.48';
const CLAVES_DE_PROVEEDORES = Object.freeze(['providers', 'allowed', 'nightly']);
// `models.nightly.access` (la elección del equipo para la noche, historia 4.15): un lector anterior ve la forma nueva
// como claves desconocidas y descarta toda la configuración de modelos. Se pide sólo si el archivo la trae; la forma vieja
// pide lo de antes. Provisoria hasta la etiqueta del merge que la trae al lector: está puesta para frenar de más
const NIGHTLY_ACCESS_SINCE = '2026.12.04.99';
// `estimates`: un lector anterior la ve como clave desconocida y descarta el archivo entero. Provisoria hasta la etiqueta
// del merge que la trae al lector: está puesta para frenar de más, no de menos
const ESTIMATES_SINCE = '2026.10.23.40';
// `context_notice` y `deep_review`: un lector anterior las ve como claves desconocidas y descarta el archivo entero.
// Provisorias hasta la etiqueta del merge que las trae al lector: están puestas para frenar de más, no de menos
const CONTEXT_NOTICE_SINCE = '2026.11.01.30';
const DEEP_REVIEW_SINCE = '2026.11.01.30';
// `weekly_review`: la etiqueta del merge que la trajo al lector
const WEEKLY_REVIEW_SINCE = '2026.10.19.20';
// `story_index`: un lector anterior la ve como clave desconocida y descarta el archivo entero. Provisoria hasta la
// etiqueta del merge que la trae al lector: está puesta para frenar de más, no de menos
const STORY_INDEX_SINCE = '2026.11.06.40';
// Las revisiones automáticas: `review_runner` y `plan_review` (secciones nuevas), las claves de la matriz del código en
// `deep_review` y `review.blocking_severity`. Un lector anterior las ve como claves desconocidas y descarta la sección o
// el archivo. Provisorias hasta la etiqueta del merge que las trae al lector: están puestas para frenar de más, no de menos
const REVIEW_RUNNER_SINCE = '2026.11.07.1';
const PLAN_REVIEW_SINCE = '2026.11.07.1';
const DEEP_REVIEW_MATRIX_SINCE = '2026.11.07.1';
const REVIEW_SEVERITY_SINCE = '2026.11.07.1';
// `work_modes` (los modos de trabajo): un lector anterior la ve como clave desconocida y descarta el archivo
// entero. Provisoria hasta la etiqueta del merge que la trae al lector: está puesta para frenar de más, no de menos
const WORK_MODES_SINCE = '2026.12.06.99';
// `work_rules` y `work_rules_factory_baseline` (las reglas que suman controles): lo mismo que `work_modes`. Provisoria
// hasta la etiqueta del merge que las trae al lector
const WORK_RULES_SINCE = '2026.12.11.99';
// `modes_in_cloud` (los modos de trabajo en la nube de Claude): lo mismo que `work_modes`
const MODES_IN_CLOUD_SINCE = '2026.12.30.4';
const CLAVES_DE_LA_MATRIZ = Object.freeze(['delicate', 'small_max_files', 'small_routine_day', 'small_routine_owner_away', 'large_routine']);
const CLAVES_CON_VERSION = Object.freeze([['review_runner', REVIEW_RUNNER_SINCE], ['plan_review', PLAN_REVIEW_SINCE], ['merge_suites', MERGE_SUITES_SINCE], ['models', MODELS_SINCE], ['wait_notice', WAIT_NOTICE_SINCE], ['coverage', COVERAGE_SINCE], ['review', REVIEW_SINCE], ['stack', STACK_SINCE], ['estimates', ESTIMATES_SINCE], ['context_notice', CONTEXT_NOTICE_SINCE], ['deep_review', DEEP_REVIEW_SINCE], ['weekly_review', WEEKLY_REVIEW_SINCE], ['story_index', STORY_INDEX_SINCE], ['work_modes', WORK_MODES_SINCE], ['work_rules', WORK_RULES_SINCE], ['work_rules_factory_baseline', WORK_RULES_SINCE], ['modes_in_cloud', MODES_IN_CLOUD_SINCE]]);
/** La versión que tiene que pedir el perfil para este `team-repos.json` (sin archivo, la de siempre), y las claves por las que la pide. */
function versionQuePide(doc) {
  let version = TEAM_REPOS_SINCE; const claves = [];
  for (const [k, min] of CLAVES_CON_VERSION) {
    if (!isObject(doc) || doc[k] === undefined) continue;
    claves.push(k);
    if (!versionAtLeast(version, min)) version = min;
  }
  if (isObject(doc) && conNivelDeModelo(doc.models) && !versionAtLeast(version, MODEL_LEVELS_SINCE)) version = MODEL_LEVELS_SINCE;
  if (isObject(doc) && isObject(doc.models) && doc.models.codex_reviewers !== undefined && !versionAtLeast(version, CODEX_REVIEWERS_SINCE)) version = CODEX_REVIEWERS_SINCE;
  if (isObject(doc) && isObject(doc.models) && CLAVES_DE_PROVEEDORES.some((k) => doc.models[k] !== undefined) && !versionAtLeast(version, MODEL_PROVIDERS_SINCE)) version = MODEL_PROVIDERS_SINCE;
  if (isObject(doc) && isObject(doc.models) && isObject(doc.models.nightly) && doc.models.nightly.access !== undefined && !versionAtLeast(version, NIGHTLY_ACCESS_SINCE)) version = NIGHTLY_ACCESS_SINCE;
  if (isObject(doc) && isObject(doc.wait_notice) && doc.wait_notice.enabled !== undefined && !versionAtLeast(version, WAIT_NOTICE_ENABLED_SINCE)) version = WAIT_NOTICE_ENABLED_SINCE;
  if (isObject(doc) && isObject(doc.wait_notice) && doc.wait_notice.owner_minutes !== undefined && !versionAtLeast(version, WAIT_NOTICE_OWNER_SINCE)) version = WAIT_NOTICE_OWNER_SINCE;
  if (isObject(doc) && isObject(doc.wait_notice) && doc.wait_notice.peer_owner_minutes !== undefined && !versionAtLeast(version, WAIT_NOTICE_PEER_SINCE)) version = WAIT_NOTICE_PEER_SINCE;
  if (isObject(doc) && isObject(doc.deep_review) && CLAVES_DE_LA_MATRIZ.some((k) => doc.deep_review[k] !== undefined) && !versionAtLeast(version, DEEP_REVIEW_MATRIX_SINCE)) version = DEEP_REVIEW_MATRIX_SINCE;
  if (isObject(doc) && isObject(doc.review) && doc.review.blocking_severity !== undefined && !versionAtLeast(version, REVIEW_SEVERITY_SINCE)) version = REVIEW_SEVERITY_SINCE;
  return { version, claves };
}
/** ¿`models` trae algún nivel (en cualquier clave, también adentro de un objeto)? Un comentario («_…») no cuenta. */
function conNivelDeModelo(v) {
  if (typeof v === 'string') return require('./team-repos.js').MODEL_LEVELS.includes(v);
  return isObject(v) && Object.entries(v).some(([k, x]) => !k.startsWith('_') && conNivelDeModelo(x));
}
/**
 * `models` con cada nombre de Claude pasado a su nivel, con el lector del árbol (`MODEL_NAMES` y `MODEL_LEVELS`, en el
 * mismo orden): lo que la pantalla muestra y propone. Un lector sin niveles lo deja como está.
 */
function modelosEnNiveles(v, lector, top = true) {
  if (!lector || !Array.isArray(lector.MODEL_LEVELS) || !Array.isArray(lector.MODEL_NAMES)) return v;
  if (typeof v === 'string') return lector.MODEL_NAMES.includes(v) ? lector.MODEL_LEVELS[lector.MODEL_NAMES.indexOf(v)] : v;
  if (!isObject(v)) return v;
  // las tablas por proveedor, la lista de permitidos y la noche traen nombres de modelos de cada proveedor: no se tocan
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'fable_question' || k.startsWith('_') || (top && CLAVES_DE_PROVEEDORES.includes(k)) ? x : modelosEnNiveles(x, lector, false)]));
}
/**
 * Lo que la pantalla necesita de cada proveedor, del árbol que sirve el sitio: `{ porDefecto, secretos,
 * noche, motivo }`. `porDefecto.<proveedor>.<nivel>` = el modelo sin tabla cargada (con el traductor de models.js del
 * árbol: Anthropic fija, OpenAI de build/equivalences.json, Ollama y Cursor «inherit»); `secretos` = el nombre de la
 * llave de cada proveedor de la noche (scripts/lib/nightly-model.js). Un árbol sin esas piezas trae `motivo`.
 */
function proveedoresDe(tree) {
  const out = { porDefecto: null, secretos: null, noche: null, motivo: null, combos: null, llaveUnica: null };
  const archivo = buscarModelsJs(tree);
  if (!archivo) { out.motivo = M('org.sinModelosDeHoy'); return out; }
  try {
    const Mod = require(archivo);
    if (typeof Mod.resolveProviderModel !== 'function' || !Array.isArray(Mod.PROVIDERS)) { out.motivo = M('org.sinModelosDeHoy'); return out; }
    // las equivalencias que no se pudieron leer dejan la tabla de OpenAI sin valores de hoy: el motivo se dice
    const e = equivalenciasDe(tree);
    if (e.motivo) out.motivo = e.motivo;
    out.porDefecto = Object.fromEntries(Mod.PROVIDERS.map((p) => [p, Object.fromEntries(Mod.LEVELS.map((n) => [n, Mod.resolveProviderModel({ org: null, provider: p, level: n, equivalences: e.equivalencias || {} }).model]))]));
  } catch (e) { out.motivo = M('org.skillsIlegibles', { codigo: (e && e.code) || 'error' }); return out; }
  const nm = path.join(String(tree), 'scripts', 'lib', 'nightly-model.js');
  try {
    const NM = require(nm);
    out.secretos = { ...NM.NIGHTLY_SECRETS };
    out.noche = Object.keys(NM.NIGHTLY_SECRETS);
    // historia 4.15: la elección del equipo (forma, proveedor y modelo). Un árbol anterior no trae la tabla: la fila vieja
    if (NM.NIGHTLY_COMBOS && NM.NIGHTLY_MODEL_KEY) {
      out.combos = Object.fromEntries(Object.entries(NM.NIGHTLY_COMBOS).map(([p, formas]) => [p, Object.fromEntries(Object.entries(formas).map(([a, c]) => [a, c.status]))]));
      out.llaveUnica = NM.NIGHTLY_MODEL_KEY;
      // la dirección de fábrica de Ollama local: la pantalla no lleva direcciones escritas
      out.direccionLocal = NM.OLLAMA_LOCAL || null;
    }
  } catch (e) {
    // un árbol anterior sin la pieza no trae la llave de la noche; una pieza que está y no carga, se dice
    out.secretos = null;
    // (la primera línea nombra el archivo que falta; las siguientes, la cadena de quién lo pidió)
    if (!(e && e.code === 'MODULE_NOT_FOUND' && String(e.message).split('\n')[0].includes(nm))) out.motivo = M('org.modelsNoCarga', { archivo: 'scripts/lib/nightly-model.js', error: String((e && e.message) || e).split('\n')[0] });
  }
  return out;
}
/**
 * Las equivalencias de Codex del árbol que sirve el sitio (`build/equivalences.json → models`, por modelo de Claude):
 * la línea chica debajo de cada nivel. `{ equivalencias, motivo }`: sin el archivo o sin la clave, `equivalencias: null`
 * y la pantalla dice «sin equivalencia»; un archivo que está y no se pudo leer trae además el `motivo`, que la pantalla
 * muestra («no pude leer» nunca se ve igual que «no hay»).
 */
function equivalenciasDe(tree) {
  const f = path.join(String(tree), 'build', 'equivalences.json');
  let texto;
  try { texto = fs.readFileSync(f, 'utf8'); } catch (e) {
    return { equivalencias: null, motivo: e && e.code === 'ENOENT' ? null : M('org.equivalenciasIlegibles', { error: (e && e.code) || String(e) }) };
  }
  try {
    const j = JSON.parse(texto);
    return { equivalencias: isObject(j) && isObject(j.models) ? j.models : null, motivo: null };
  } catch (e) { return { equivalencias: null, motivo: M('org.equivalenciasIlegibles', { error: String((e && e.message) || e).split('\n')[0] }) }; }
}
const versionParts = (v) => { const m = /^(\d{4})\.(\d{1,2})\.(\d{1,2})\.(\d+)$/.exec(String(v || '').trim()); return m ? m.slice(1).map(Number) : null; };
const versionAtLeast = (v, min) => {
  const a = versionParts(v); const b = versionParts(min);
  if (!a || !b) return false;
  for (let i = 0; i < 4; i += 1) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};
/**
 * `null` si el perfil (el texto de su team-layer.json) ya pide una versión que admite team-repos.json; si no, el motivo
 * en llano. Es la parte COMÚN del texto: cada transporte suma su cola (la página local, «El archivo quedó guardado en
 * tu clon»; el sitio, nada: no hay clon de la persona).
 */
function profileGateProblem(layerText, doc) {
  let decl;
  try { decl = JSON.parse(String(layerText)); } catch (e) {
    return M('org.capaIlegible', { error: (e && e.message) || e });
  }
  const req = String(((decl || {}).requires || {}).harness || '');
  const m = /^>=\s*(\S+)$/.exec(req.trim());
  const { version, claves } = versionQuePide(doc);
  if (m && versionAtLeast(m[1], version)) return null;
  if (claves.length) return M('org.capaPideRepos', { req: req || M('org.nada'), version, claves: claves.join(' ni ') });
  return M('org.capaSinRepos', { req: req || M('org.nada'), version: TEAM_REPOS_SINCE });
}

/**
 * 🔴 La primera versión del arnés cuyo lector conoce `response` en el perfil del equipo (la etiqueta del merge
 * que la trajo). Una máquina con un lector anterior ve una clave desconocida y rechaza el perfil ENTERO; por eso, con
 * `response` en el perfil propuesto, el perfil tiene que pedir al menos esta versión.
 */
const RESPONSE_SINCE = '2026.10.17.9';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `approvals`. Es la etiqueta del merge que la trae: se
 * fija con la etiqueta real al entrar a main (la pone el merge), y el pedido al perfil del equipo que declara la clave
 * sube `requires.harness` a esa versión. Una máquina anterior no aplica esa capa y sigue con la que tenía.
 */
const APPROVALS_SINCE = '2026.10.20.3';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `qa` (la marca a mano de cada criterio): la etiqueta del merge que la
 * trajo. El pedido al perfil del equipo que declara la clave sube `requires.harness` a esa versión.
 */
const QA_SINCE = '2026.10.20.39';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `guard` y `approvals.delegated_signing`: la etiqueta del merge que
 * las trae, como QA_SINCE.
 */
const GUARD_SINCE = '2026.10.22.46';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `coordination` (el tope de sesiones trabajando a la vez): la
 * etiqueta del merge que la trae, como QA_SINCE.
 */
const COORDINATION_SINCE = '2026.10.25.25';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `switches` (los frenos y medidores de la organización).
 * Provisoria hasta la etiqueta del merge que la trae: una versión que todavía no existe, para que el sitio frene de más
 * (no deje proponer la clave) en vez de dejar que una máquina anterior rechace el perfil entero.
 */
const SWITCHES_SINCE = '2026.10.30.1';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `approvals.delegated_signing` en lista y
 * `approvals.delegated_machines`: la etiqueta del merge que las trae, como GUARD_SINCE. El sitio no deja proponer una
 * lista a una capa que pide menos: una máquina con un lector anterior la leería como un valor roto y perdería la firma
 * delegada que ya tenía.
 */
const DELEGATED_LIST_SINCE = '2026.10.24.14';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `approvals.owner_only` y los ids del catálogo de firmas en
 * `approvals.delegated_signing` (`escape:trust-ran`): la etiqueta del merge que los trae, como DELEGATED_LIST_SINCE. Un
 * lector anterior leería esa clave o ese id como un valor roto.
 */
const OWNER_ONLY_SINCE = '2026.10.27.7';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `approvals.levels`: la etiqueta del merge que lo trae, como
 * OWNER_ONLY_SINCE. Un lector anterior la leería como una clave desconocida, y una clave rota de `approvals` deja sin
 * ninguna firma delegada.
 */
const LEVELS_SINCE = '2026.10.30.30';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `site` en el perfil del equipo (la dirección del sitio que abre el
 * comando de barra org-site). Provisoria hasta la etiqueta del merge que la trae: una versión que todavía no existe, para
 * que el sitio frene de más en vez de dejar que una máquina anterior rechace el perfil entero.
 */
const SITE_SINCE = '2026.10.31.99';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `coordination.session_names` (con qué nombres abre la coordinadora
 * las sesiones nuevas): la etiqueta del merge que la trae, como LEVELS_SINCE.
 */
const SESSION_NAMES_SINCE = '2026.11.02.3';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `coordination.max_passes` y `coordination.pass_min_free_pct` (cuántos
 * pases adversariales a la vez y con cuánta memoria libre se da uno más, T-977 y T-978). Provisoria hasta la etiqueta del
 * merge que las trae, como ASSIGNED_SINCE: una versión que todavía no existe, para que el sitio frene de más en vez de
 * dejar que una máquina anterior rechace el perfil entero.
 */
const PASSES_SINCE = '2026.12.12.99';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `office` en el perfil del equipo (`office.quiet_minutes`, cuándo
 * la oficina de /office dice que una sesión está callada): la etiqueta del merge que la trae. Una máquina anterior ve
 * una clave desconocida y rechaza el perfil entero.
 */
const OFFICE_SINCE = '2026.11.02.10';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `short_path` en el perfil del equipo (los topes del camino corto).
 * Provisoria hasta la etiqueta del merge que la trae, como SITE_SINCE: una versión que todavía no existe, para que el
 * sitio frene de más en vez de dejar que una máquina anterior rechace el perfil entero.
 */
const SHORT_PATH_SINCE = '2026.11.08.99';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `assigned` en el perfil del equipo (lo asignado en vivo desde la
 * máquina de cada dev). Provisoria hasta la etiqueta del merge que la trae, como SHORT_PATH_SINCE: una versión que
 * todavía no existe, para que el sitio frene de más en vez de dejar que una máquina anterior rechace el perfil entero.
 */
const ASSIGNED_SINCE = '2026.12.05.99';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `assigned.also` (de qué otras herramientas lee cada máquina lo
 * asignado). Provisoria hasta la etiqueta del merge que la trae, como ASSIGNED_SINCE.
 */
const ASSIGNED_ALSO_SINCE = '2027.01.31.99';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `pull_requests` en el perfil del equipo (las cuentas del equipo del
 * freno de pull requests de afuera). Provisoria hasta la etiqueta del merge que la trae, como SHORT_PATH_SINCE.
 */
const PULL_REQUESTS_SINCE = '2026.11.20.99';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `maintenance` en el perfil del equipo (las horas de quietud del
 * barrido de carpetas de trabajo). Provisoria hasta la etiqueta del merge que la trae, como PULL_REQUESTS_SINCE.
 */
const MAINTENANCE_SINCE = '2026.11.24.99';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `pipeline` en el perfil del equipo con sus dos claves
 * (`pipeline.cut_session`, el corte de la sesión en los puntos de control, y `pipeline.status_comment`, el comentario
 * vivo de la ejecución, T-539): una anterior rechazaría el perfil entero por la clave que no conoce. Provisoria hasta la
 * etiqueta del merge que trae la segunda, como MAINTENANCE_SINCE.
 */
const PIPELINE_SINCE = '2026.12.05.99';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `engram` y `context_budget` en el perfil del equipo (el proyecto
 * global de engram y las preferencias del medidor de contexto, T-410). Provisoria hasta la etiqueta del merge que la
 * trae, como PULL_REQUESTS_SINCE: una versión que todavía no existe, para que el sitio frene de más.
 */
const ENGRAM_SINCE = '2026.12.04.99';
const CONTEXT_BUDGET_SINCE = '2026.12.04.99';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `approvals.signature_list` (la lista de lo que espera a la persona):
 * la etiqueta del merge que la trae, como LEVELS_SINCE. Un lector anterior la leería como una clave desconocida, y una
 * clave rota de `approvals` deja sin ninguna firma delegada.
 */
const SIGNATURE_LIST_SINCE = '2026.11.02.38';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `approvals.local_commit` (quién firma el commit de una corrida).
 * Provisoria hasta la etiqueta del merge que la trae, como PULL_REQUESTS_SINCE: una versión que todavía no existe, para
 * que el sitio frene de más. Un lector anterior la leería como una clave desconocida, y una clave rota de `approvals`
 * deja sin ninguna firma delegada.
 */
const LOCAL_COMMIT_SINCE = '2026.11.22.99';
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `integrations.timeTracking` (la etiqueta del merge que trajo ese
 * lector). El selector de la herramienta de horas saca la llave vieja `integrations.clockify` del perfil: una máquina
 * anterior no entiende la clave nueva y se quedaría sin Clockify en silencio. Por eso el pedido que la cambia sube
 * también `requires.harness` de team-layer.json a esta versión (`timeTrackingLayer`), y esa máquina sigue con la capa de
 * antes hasta actualizarse.
 */
const TIME_TRACKING_SINCE = '2026.10.21.15';
/** Si el pedido cambia `integrations.<clave>` del perfil. */
const cambiaIntegracion = (clave) => ({ actual, doc }) => {
  const de = (x) => (isObject(x) && isObject(x.integrations) ? x.integrations[clave] : undefined);
  return de(doc) !== undefined && canonico(de(doc)) !== canonico(de(actual));
};
const cambiaHoras = cambiaIntegracion('timeTracking');
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `integrations.notify` (los canales de aviso): la etiqueta del merge
 * que trajo ese lector. Una máquina anterior rechazaría el perfil entero con la clave nueva.
 */
const NOTIFY_SINCE = '2026.10.21.52';
const cambiaAvisos = cambiaIntegracion('notify');
/**
 * 🔴 La primera versión del arnés cuyo lector conoce `integrations.platform` (la plataforma del equipo por área). Una
 * máquina anterior rechazaría el perfil entero con la clave nueva. Es la etiqueta del merge que trajo el lector.
 */
const PLATFORM_SINCE = '2026.10.22.42';
const cambiaPlataforma = cambiaIntegracion('platform');
/** La versión que tiene que pedir la capa para el pedido: la mayor de las claves nuevas que cambia, o null. */
function versionDeLaCapa({ actual, doc }) {
  const piden = [[cambiaHoras, TIME_TRACKING_SINCE], [cambiaAvisos, NOTIFY_SINCE], [cambiaPlataforma, PLATFORM_SINCE]].filter(([cambia]) => cambia({ actual, doc })).map(([, v]) => v);
  return piden.reduce((max, v) => (max === null || versionAtLeast(v, max) ? v : max), null);
}
/** Si el pedido cambia una clave del perfil que sólo leen las versiones nuevas (y por eso sube la capa). */
const cambiaLaCapa = ({ actual, doc }) => versionDeLaCapa({ actual, doc }) !== null;
/**
 * El team-layer.json que acompaña a un pedido que cambia `integrations.timeTracking`, `integrations.notify` o `integrations.platform`:
 * `{ archivo, contenido }` con `requires.harness` en la versión que lee lo que cambia (`versionDeLaCapa`); null si el
 * pedido no las cambia, si la capa ya pide eso o más, o si el perfil no tiene capa (`layerText` null: sin su declaración
 * ninguna máquina aplica el perfil, así que no hay versión que subir); `{ problema }` si la capa no se puede leer o su
 * `requires.harness` no tiene la forma `>= x` (no se pisa a ciegas).
 */
function timeTrackingLayer({ layerText, actual, doc }) {
  const minima = versionDeLaCapa({ actual, doc });
  if (minima === null) return null;
  return capaConMinima(layerText, minima);
}
/**
 * 🔴 La primera versión del arnés que escribe los bloques de un paquete (`packs/<p>/claude-md-blocks/`) en el CLAUDE.md
 * de la máquina: la etiqueta más vieja que trae el merge de los bloques de paquete (`43b4ac2b`). Una máquina anterior no
 * conoce esa carpeta del paquete y rechaza la capa entera. Por eso un pedido que escribe un bloque de paquete en el
 * perfil (la pestaña Aprendizajes del sitio) sube `requires.harness` a esta versión si la capa pide una anterior.
 */
const PACK_BLOCKS_SINCE = '2026.10.17.19';
/** El team-layer.json que acompaña a un pedido que escribe un bloque de paquete: como `timeTrackingLayer`, con `PACK_BLOCKS_SINCE`. */
const packBlocksLayer = (layerText) => capaConMinima(layerText, PACK_BLOCKS_SINCE);
/** La capa con `requires.harness` en `>= minima`: null si ya lo pide (o no hay capa); `{ problema }` si no se lee. */
function capaConMinima(layerText, minima) {
  if (layerText === null || layerText === undefined) return null;
  let decl;
  // con la marca de orden de bytes, como la lee la máquina (team.js validateDeclaration)
  try { decl = JSON.parse(String(layerText).replace(/^﻿/, '')); } catch (e) {
    return { problema: M('org.capaIlegible', { error: (e && e.message) || e }) };
  }
  if (!isObject(decl)) return { problema: M('org.capaIlegible', { error: 'team-layer.json no es un objeto' }) };
  const pide = String((decl.requires || {}).harness || '').trim();
  const m = /^>=\s*(\S+)$/.exec(pide);
  if (m && versionAtLeast(m[1], minima)) return null;
  if (pide && !m) return { problema: M('org.capaIlegible', { error: `requires.harness dice «${pide}», no «>= versión»` }) };
  const nueva = { ...decl, requires: { ...(isObject(decl.requires) ? decl.requires : {}), harness: `>= ${minima}` } };
  return { archivo: 'team-layer.json', contenido: formatJson(nueva) };
}
/**
 * Las claves del perfil que el pedido cambia y que sólo lee una versión del arnés en adelante: `[[clave, versión,
 * mensaje]]`. Con `actual` (el archivo de hoy), sólo lo que el pedido CAMBIA; sin él, todo lo que trae el archivo.
 */
function pedidasDelPerfil({ doc, actual }) {
  const cambia = (k) => !isObject(actual) || canonico(actual[k]) !== canonico(isObject(doc) ? doc[k] : undefined);
  // las claves del perfil que una versión anterior no sabe leer, con la versión que las lee y su mensaje
  const pedidas = [['response', RESPONSE_SINCE, 'org.capaSinResponse'], ['approvals', APPROVALS_SINCE, 'org.capaSinApprovals'], ['qa', QA_SINCE, 'org.capaSinQa'], ['guard', GUARD_SINCE, 'org.capaSinGuard'], ['coordination', COORDINATION_SINCE, 'org.capaSinCoordination'], ['switches', SWITCHES_SINCE, 'org.capaSinSwitches'], ['site', SITE_SINCE, 'org.capaSinSite'], ['office', OFFICE_SINCE, 'org.capaSinOffice'], ['short_path', SHORT_PATH_SINCE, 'org.capaSinShortPath'], ['pull_requests', PULL_REQUESTS_SINCE, 'org.capaSinPullRequests'], ['maintenance', MAINTENANCE_SINCE, 'org.capaSinMaintenance'], ['engram', ENGRAM_SINCE, 'org.capaSinEngram'], ['context_budget', CONTEXT_BUDGET_SINCE, 'org.capaSinContextBudget'], ['pipeline', PIPELINE_SINCE, 'org.capaSinPipeline'], ['assigned', ASSIGNED_SINCE, 'org.capaSinAssigned']]
    .filter(([k]) => isObject(doc) && doc[k] !== undefined && cambia(k));
  // una clave nueva dentro de una sección que ya se leía: la pide sólo si el pedido la trae
  const firma = isObject(doc) && isObject(doc.approvals) ? doc.approvals.delegated_signing : undefined;
  const firmaAntes = isObject(actual) && isObject(actual.approvals) ? actual.approvals.delegated_signing : undefined;
  if (firma !== undefined && (!isObject(actual) || canonico(firma) !== canonico(firmaAntes))) {
    // lo que lee el lector de una sola opción (`off` o `refresh-after-main`, sueltos) pide su versión; una lista o
    // cualquier otro valor, la del lector que conoce el vocabulario entero: se decide por el valor, no por la forma
    // un id del catálogo que no es uno de los grupos de antes, la del lector que conoce el catálogo
    const deLa888 = firma === 'off' || firma === 'refresh-after-main';
    const grupos = ['off', ...require('./signatures.js').groupNames()];
    const conIds = (Array.isArray(firma) ? firma : [firma]).some((v) => !grupos.includes(typeof v === 'string' ? v.trim() : v));
    if (conIds) pedidas.push(['approvals.delegated_signing', OWNER_ONLY_SINCE, 'org.capaSinSoloDelDueno']);
    else pedidas.push(deLa888 ? ['approvals.delegated_signing', GUARD_SINCE, 'org.capaSinGuard'] : ['approvals.delegated_signing', DELEGATED_LIST_SINCE, 'org.capaSinListaDeFirmas']);
  }
  const soloDueno = isObject(doc) && isObject(doc.approvals) ? doc.approvals.owner_only : undefined;
  const soloDuenoAntes = isObject(actual) && isObject(actual.approvals) ? actual.approvals.owner_only : undefined;
  if (soloDueno !== undefined && (!isObject(actual) || canonico(soloDueno) !== canonico(soloDuenoAntes))) pedidas.push(['approvals.owner_only', OWNER_ONLY_SINCE, 'org.capaSinSoloDelDueno']);
  const niveles = isObject(doc) && isObject(doc.approvals) ? doc.approvals.levels : undefined;
  const nivelesAntes = isObject(actual) && isObject(actual.approvals) ? actual.approvals.levels : undefined;
  if (niveles !== undefined && (!isObject(actual) || canonico(niveles) !== canonico(nivelesAntes))) pedidas.push(['approvals.levels', LEVELS_SINCE, 'org.capaSinNiveles']);
  const lista = isObject(doc) && isObject(doc.approvals) ? doc.approvals.signature_list : undefined;
  const listaAntes = isObject(actual) && isObject(actual.approvals) ? actual.approvals.signature_list : undefined;
  if (lista !== undefined && (!isObject(actual) || canonico(lista) !== canonico(listaAntes))) pedidas.push(['approvals.signature_list', SIGNATURE_LIST_SINCE, 'org.capaSinListaDeEspera']);
  const commitLocal = isObject(doc) && isObject(doc.approvals) ? doc.approvals.local_commit : undefined;
  const commitLocalAntes = isObject(actual) && isObject(actual.approvals) ? actual.approvals.local_commit : undefined;
  if (commitLocal !== undefined && (!isObject(actual) || canonico(commitLocal) !== canonico(commitLocalAntes))) pedidas.push(['approvals.local_commit', LOCAL_COMMIT_SINCE, 'org.capaSinCommitLocal']);
  const nombres = isObject(doc) && isObject(doc.coordination) ? doc.coordination.session_names : undefined;
  const nombresAntes = isObject(actual) && isObject(actual.coordination) ? actual.coordination.session_names : undefined;
  if (nombres !== undefined && (!isObject(actual) || canonico(nombres) !== canonico(nombresAntes))) pedidas.push(['coordination.session_names', SESSION_NAMES_SINCE, 'org.capaSinNombresDeSesion']);
  for (const clave of ['max_passes', 'pass_min_free_pct']) {
    const nuevo = isObject(doc) && isObject(doc.coordination) ? doc.coordination[clave] : undefined;
    const antes = isObject(actual) && isObject(actual.coordination) ? actual.coordination[clave] : undefined;
    if (nuevo !== undefined && (!isObject(actual) || canonico(nuevo) !== canonico(antes))) pedidas.push([`coordination.${clave}`, PASSES_SINCE, 'org.capaSinPases']);
  }
  const deMas = isObject(doc) && isObject(doc.assigned) ? doc.assigned.also : undefined;
  const deMasAntes = isObject(actual) && isObject(actual.assigned) ? actual.assigned.also : undefined;
  if (deMas !== undefined && (!isObject(actual) || canonico(deMas) !== canonico(deMasAntes))) pedidas.push(['assigned.also', ASSIGNED_ALSO_SINCE, 'org.capaSinAssignedAlso']);
  const maquinas = isObject(doc) && isObject(doc.approvals) ? doc.approvals.delegated_machines : undefined;
  const maquinasAntes = isObject(actual) && isObject(actual.approvals) ? actual.approvals.delegated_machines : undefined;
  if (maquinas !== undefined && (!isObject(actual) || canonico(maquinas) !== canonico(maquinasAntes))) pedidas.push(['approvals.delegated_machines', DELEGATED_LIST_SINCE, 'org.capaSinListaDeFirmas']);
  return pedidas;
}
/**
 * Todas las claves que el pedido cambia y que piden una versión del arnés: las del perfil (`pedidasDelPerfil`) y las de
 * Integraciones (`integrations.timeTracking`, `notify`, `platform`). `[[clave, versión]]`.
 */
function clavesQuePidenVersion({ actual, doc }) {
  const deIntegraciones = [['integrations.timeTracking', cambiaHoras, TIME_TRACKING_SINCE], ['integrations.notify', cambiaAvisos, NOTIFY_SINCE], ['integrations.platform', cambiaPlataforma, PLATFORM_SINCE]]
    .filter(([, cambia]) => cambia({ actual, doc })).map(([clave, , v]) => [clave, v]);
  return [...pedidasDelPerfil({ doc, actual }).map(([clave, v]) => [clave, v]), ...deIntegraciones];
}
/**
 * El team-layer.json que acompaña a un pedido del perfil que cambia una clave que pide una versión del arnés (decisión 5).
 * V es la mayor de las versiones que piden las claves que cambian. Sube `requires.harness` a `>= V` en el mismo pedido
 * sólo si todas las máquinas activas (con noticias en los últimos SIN_NOTICIAS_DIAS días, por el día de su registro)
 * tienen V o una más nueva: se compara la versión de cada máquina con V, no su estado contra la imagen del sitio.
 *   · null — el pedido no cambia ninguna de esas claves, la capa ya pide V o más, o el perfil no tiene capa
 *     (`layerText` null: sin su declaración ninguna máquina aplica el perfil).
 *   · `{ archivo, contenido, version, clave, aviso }` — la capa nueva, con lo demás igual, y lo que la pantalla dice antes
 *     de confirmar.
 *   · `{ problema }` — la capa no se lee o no dice «>= versión» (no se pisa a ciegas); una máquina activa está debajo
 *     de V o no se pudo leer su versión (se nombra con su persona y su versión); o no se sabe qué versión tienen las
 *     máquinas: sin la versión de la imagen, sin poder leer el buzón (`maquinas` null, con `maquinasMotivo`), sin
 *     máquinas, o ninguna activa.
 * `maquinas`: las filas de `versionesDeMaquinas`.
 */
function capaQueSube({ layerText, actual, doc, maquinas, maquinasMotivo = null, versionImagen, ahora = Date.now() }) {
  const pide = clavesQuePidenVersion({ actual, doc });
  if (!pide.length || layerText === null || layerText === undefined) return null;
  let decl;
  // con la marca de orden de bytes, como la lee la máquina (team.js validateDeclaration)
  try { decl = JSON.parse(String(layerText).replace(/^﻿/, '')); } catch (e) {
    return { problema: M('org.capaIlegible', { error: (e && e.message) || e }) };
  }
  if (!isObject(decl)) return { problema: M('org.capaIlegible', { error: 'team-layer.json no es un objeto' }) };
  const req = String((isObject(decl.requires) ? decl.requires : {}).harness || '').trim();
  // la forma que lee la máquina (team.js REQUIRES_RE): otra cosa es una capa ilegible, y una capa ilegible no se pisa
  const m = /^>=\s*(\d{4}\.\d{2}\.\d{2}\.\d+)$/.exec(req);
  if (req && !m) return { problema: M('org.capaIlegible', { error: `requires.harness dice «${req}», no «>= versión»` }) };
  const [clave, version] = pide.reduce((max, x) => (max === null || versionAtLeast(x[1], max[1]) ? x : max), null);
  if (m && versionAtLeast(m[1], version)) return null;
  const sinSaber = (motivo) => M('org.capaSinSaberVersiones', { motivo });
  if (!versionImagen) return { problema: sinSaber(M('org.imagenSinVersion')) };
  if (!Array.isArray(maquinas)) return { problema: sinSaber(maquinasMotivo || M('org.sinMaquinasEnElBuzon')) };
  if (!maquinas.length) return { problema: sinSaber(M('org.sinMaquinasEnElBuzon')) };
  const limite = ahora - SIN_NOTICIAS_DIAS * 86400000;
  const activa = (f) => typeof f.dia === 'string' && Date.parse(`${f.dia}T00:00:00Z`) >= limite;
  const activas = maquinas.filter(activa);
  const afuera = maquinas.filter((f) => !activa(f));
  const quedanAfuera = afuera.length ? ` ${M('pantalla.capaQuedanAfuera', { n: afuera.length, lista: afuera.map((f) => f.maquina).join(', ') })}` : '';
  if (!activas.length) return { problema: `${sinSaber(M('org.sinMaquinasActivas'))}${quedanAfuera}` };
  const atrasadas = activas.filter((f) => !versionParts(f.version) || !versionAtLeast(f.version, version));
  if (atrasadas.length) {
    const lista = atrasadas.map((f) => `${f.maquina} (${f.persona || '?'}, ${versionParts(f.version) ? f.version : M('org.versionIlegible')})`).join(', ');
    return { problema: `${M('org.capaMaquinasAtrasadas', { version, clave, lista })}${quedanAfuera}` };
  }
  const nueva = { ...decl, requires: { ...(isObject(decl.requires) ? decl.requires : {}), harness: `>= ${version}` } };
  return { archivo: 'team-layer.json', contenido: formatJson(nueva), version, clave, aviso: `${M('pantalla.capaSube', { version, clave, n: activas.length })}${quedanAfuera}` };
}
/**
 * La dirección del sitio que vale: la del perfil (`team-profile.json`, `site.url`) y, si el perfil no la tiene o no
 * llegó, la de operations.json, que queda de respaldo (decisión 3). `{ url, de: 'perfil' | 'operaciones' | null,
 * distintas }`: `distintas` dice que las dos están y no son la misma.
 */
function direccionDelSitio({ perfil, operaciones }) {
  const de = (d) => (isObject(d) && isObject(d.site) && typeof d.site.url === 'string' && d.site.url.trim() ? d.site.url.trim() : null);
  const p = de(perfil);
  const o = de(operaciones);
  if (p) return { url: p, de: 'perfil', distintas: Boolean(o) && o !== p };
  if (o) return { url: o, de: 'operaciones', distintas: false };
  return { url: null, de: null, distintas: false };
}
/**
 * Un team-profile.json leído como lo lee la máquina (también con la marca de orden de bytes): el documento, o null si
 * no está o no se puede leer. Lo usan los procesos de la noche y team-config para la dirección del sitio.
 */
function leerPerfil(ruta) {
  return estadoDelPerfil(ruta).doc;
}
/** Lo mismo, diciendo por qué no hay documento: `{ doc, ilegible }` (`ilegible`: el archivo está y no se pudo leer). */
function estadoDelPerfil(ruta) {
  let texto;
  try { texto = fs.readFileSync(ruta, 'utf8'); } catch (e) { return { doc: null, ilegible: !(e && e.code === 'ENOENT') }; }
  try { return { doc: JSON.parse(texto.replace(/^﻿/, '')), ilegible: false }; } catch { return { doc: null, ilegible: true }; }
}
/**
 * El origen de una dirección (esquema, máquina y puerto), sin usuario, clave, camino ni parámetros: lo que se puede
 * mostrar en un aviso que va a los canales. Una dirección que no se puede leer se dice como tal, sin copiarla.
 */
function origenDe(url) {
  try { const u = new URL(String(url)); return `${u.protocol}//${u.host}`; } catch { return '(una dirección que no se puede leer)'; }
}
/** Los nombres de la lista propia, de un nombre por renglón: cada renglón recortado (también el `\r`), sin los vacíos. */
function nombresDeLaLista(texto) {
  return String(texto == null ? '' : texto).split(/\r\n|\r|\n/).map((n) => n.trim()).filter(Boolean);
}
/**
 * `null` si un `team-profile.json` así lo leen todas las máquinas que pide el perfil; si no, el motivo en llano. Junta
 * las dos reglas del perfil: una LISTA de paquetes pide la versión del sitio (`packsListGateProblem`) y `response` pide
 * `RESPONSE_SINCE`. Las otras claves las lee cualquier versión que admite la capa.
 */
function teamProfileGateProblem({ layerText, versionImagen, doc, actual }) {
  // con el archivo actual, sólo frena lo que el pedido CAMBIA: una lista de paquetes o un `response` que ya están en el
  // perfil no traban la edición de otra sección; sin él, todo lo que trae el archivo (pedidasDelPerfil)
  const cambia = (k) => !isObject(actual) || canonico(actual[k]) !== canonico(isObject(doc) ? doc[k] : undefined);
  const paquetes = cambia('packs') ? packsListGateProblem({ layerText, versionImagen, valor: isObject(doc) && isObject(doc.packs) ? doc.packs.default : undefined }) : null;
  if (paquetes) return paquetes;
  const pedidas = pedidasDelPerfil({ doc, actual });
  if (!pedidas.length) return null;
  let decl;
  // con la marca de orden de bytes, como la lee la máquina
  try { decl = JSON.parse(String(layerText).replace(/^﻿/, '')); } catch (e) {
    return M('org.capaIlegible', { error: (e && e.message) || e });
  }
  const req = String(((decl || {}).requires || {}).harness || '');
  const m = /^>=\s*(\S+)$/.exec(req.trim());
  for (const [, version, mensaje] of pedidas) {
    if (!(m && versionAtLeast(m[1], version))) return M(mensaje, { req: req || M('org.nada'), version });
  }
  return null;
}

/**
 * `null` si el valor de `packs.default` que se propone lo leen todas las máquinas del perfil; si no, el motivo. `all` y
 * `none` los lee cualquier versión. Una LISTA la lee sólo un arnés que la conoce: el perfil tiene que pedir
 * (`requires.harness` de team-layer.json) al menos la versión del sitio, que sí la conoce. Sin la versión del sitio no se
 * puede saber: no se propone.
 */
function packsListGateProblem({ layerText, versionImagen, valor }) {
  if (!Array.isArray(valor)) return null;
  if (!versionImagen) return M('org.sinVersionSitio');
  let decl;
  try { decl = JSON.parse(String(layerText)); } catch (e) {
    return M('org.capaIlegible', { error: (e && e.message) || e });
  }
  const req = String(((decl || {}).requires || {}).harness || '');
  const m = /^>=\s*(\S+)$/.exec(req.trim());
  if (m && versionAtLeast(m[1], versionImagen)) return null;
  return M('org.listaDePaquetes', { req: req || M('org.nada'), version: versionImagen });
}

// ── los umbrales ─────────────────────────────────────────────────────────────────────────────────────────────────
/** `umbralValido` de common.js, pedida al árbol o inyectada; sin árbol, la misma regla (es de cuatro líneas, y se prueba igual). */
function umbralValidoDe(opts) {
  if (opts && typeof opts.umbralValido === 'function') return opts.umbralValido;
  if (opts && opts.tree) {
    try { const c = require(path.join(opts.tree, 'scripts', 'nightly', 'dashboard', 'common.js')); if (typeof c.umbralValido === 'function') return c.umbralValido; } catch { /* abajo */ }
  }
  return (u) => {
    if (!u || typeof u !== 'object') return false;
    if (u.direction === 'mayor_es_mejor') return Number.isFinite(u.ok_min) && Number.isFinite(u.bad_max);
    if (u.direction === 'menor_es_mejor') return Number.isFinite(u.ok_max) && Number.isFinite(u.bad_min);
    return false;
  };
}

/**
 * El lector de la sección Umbrales: un envoltorio sobre `umbralValido`, con problemas por ruta
 * `thresholds.<clave>`. Precondición: el archivo está en el formato que escribe el arnés (`formatJson`); si no, la
 * sección es sólo de lectura (`soloLectura: true`), porque reescribirlo cambiaría el archivo entero. Una clave que el
 * arnés (`opts.arnes.thresholds`) no conoce es un problema; una que el archivo ya trae y el arnés ya no usa es un aviso
 * (`avisos`), sin bloquear. `{ ok, data: thresholds, problems, avisos, soloLectura }`.
 */
function thresholdsParse(text, opts = {}) {
  let doc;
  try { doc = JSON.parse(String(text)); } catch (e) {
    return { ok: false, data: null, problems: [{ path: '', message: M('org.noEsJsonValido', { error: String((e && e.message) || e).split('\n')[0] }) }], avisos: [], soloLectura: true };
  }
  if (!isObject(doc)) return { ok: false, data: null, problems: [{ path: '', message: M('org.tieneQueSerObjeto') }], avisos: [], soloLectura: true };
  if (formatJson(doc) !== String(text)) return { ok: false, data: null, problems: [{ path: '', message: M('org.formatoDelArnes') }], avisos: [], soloLectura: true };
  const th = doc.thresholds === undefined ? {} : doc.thresholds;
  if (!isObject(th)) return { ok: false, data: null, problems: [{ path: 'thresholds', message: M('org.umbralesObjeto') }], avisos: [], soloLectura: false };
  const valido = umbralValidoDe(opts);
  const conocidas = opts.arnes && isObject(opts.arnes.thresholds) ? Object.keys(opts.arnes.thresholds) : null;
  const problems = []; const avisos = [];
  for (const [k, u] of Object.entries(th)) {
    if (esComentario(k, u)) continue;
    if (conocidas && !conocidas.includes(k)) {
      // una fila que YA estaba en el archivo y el arnés dejó de usar no bloquea; una que se agrega, sí
      if ((opts.previas || Object.keys(th)).includes(k)) { avisos.push({ path: `thresholds.${k}`, message: M('org.claveQueNoSeUsa') }); continue; }
      problems.push({ path: `thresholds.${k}`, message: M('org.claveDesconocida') });
      continue;
    }
    if (!valido(u)) { problems.push({ path: `thresholds.${k}`, message: M('org.faltaSentido') }); continue; }
    // con el verde del lado del rojo, el tablero pintaría un número de dos colores a la vez
    if (u.direction === 'menor_es_mejor' && !(u.ok_max < u.bad_min)) problems.push({ path: `thresholds.${k}`, message: M('org.menorEsMejor') });
    if (u.direction === 'mayor_es_mejor' && !(u.ok_min > u.bad_max)) problems.push({ path: `thresholds.${k}`, message: M('org.mayorEsMejor') });
  }
  return { ok: problems.length === 0, data: problems.length ? null : th, problems, avisos, soloLectura: false };
}

// ── revisar: aplicar el borrador de una sección y validar el archivo entero ──────────────────────────────────────
const DIA = /^(\d{4})-(\d{2})-(\d{2})$/;
const diaValido = (v) => { const m = typeof v === 'string' ? DIA.exec(v) : null; if (!m) return false; const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]; };
const unAnioDespues = (hoy) => { const d = new Date(`${hoy}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 1); return d.toISOString().slice(0, 10); };

/** El documento con el borrador de la sección aplicado: sólo cambian sus claves; lo demás queda como estaba. */
function aplicarSeccion(doc, seccion, borrador) {
  const base = isObject(doc) ? clone(doc) : {};
  if (seccion.claves === null) {
    // el archivo entero, pero los comentarios del archivo se conservan si el borrador no los trae
    const out = clone(isObject(borrador) ? borrador : {});
    for (const k of Object.keys(base)) if (esComentario(k, base[k]) && out[k] === undefined) out[k] = base[k];
    return out;
  }
  const b = isObject(borrador) ? borrador : {};
  if (seccion.rutas) {
    // sólo esas hojas: lo demás de la clave queda como estaba; una hoja que el borrador no trae se saca, y el objeto que
    // queda vacío por eso, también (no se escribe un `{}` que el archivo no tenía)
    for (const ruta of rutasDe(seccion)) {
      const partes = ruta.split('.');
      const valor = partes.reduce((o, k) => (isObject(o) ? o[k] : undefined), b);
      const cadena = [base];
      for (const k of partes.slice(0, -1)) {
        const padre = cadena[cadena.length - 1];
        if (!isObject(padre[k])) { if (valor === undefined) break; padre[k] = {}; }
        cadena.push(padre[k]);
      }
      if (cadena.length !== partes.length) continue;
      const hoja = partes[partes.length - 1];
      if (valor === undefined) delete cadena[cadena.length - 1][hoja]; else cadena[cadena.length - 1][hoja] = clone(valor);
      for (let i = cadena.length - 1; i > 0; i -= 1) { if (Object.keys(cadena[i]).length) break; delete cadena[i - 1][partes[i - 1]]; }
    }
    return base;
  }
  for (const k of seccion.claves) { if (b[k] === undefined) delete base[k]; else base[k] = clone(b[k]); }
  return base;
}

/**
 * Las hojas que un archivo propuesto cambia contra el actual DENTRO de las claves de la sección pero fuera de sus `rutas`
 * (lo que «Proponer» rechaza). Sin `rutas`, ninguna: la sección es dueña de sus claves enteras.
 */
/**
 * Las hojas del perfil que pide cada herramienta de horas del árbol (`integrations.<n>`, la de su ajuste `url` del
 * perfil): son de la sección Integraciones, como la herramienta misma. Salen de los manifiestos, no de una lista
 * escrita acá. Sin la biblioteca, o si no se pueden leer los manifiestos, ninguna: esas hojas quedan como ajenas a la
 * sección (el pedido que las toca no se propone, nunca se escribe a ciegas) y el motivo lo dice la pantalla de la
 * sección, que lee la misma biblioteca (`extras.horasProblemas`).
 */
function rutasDeHoras() {
  try {
    const INT = require(path.join(__dirname, 'integrations.js'));
    return INT.listManifests().manifests.filter((m) => m.kind === 'timeTracking' && m.settings.some((s) => s.from === 'profile' && s.key === `integrations.${m.name}.url`)).map((m) => `integrations.${m.name}`);
  } catch { return []; }
}
/**
 * Lo que la sección Aprobaciones necesita y el perfil no trae: el catálogo de firmas (`signatures.js`),
 * sus grupos de antes, y las huellas que el buzón de corridas vio, una por huella con la primera carpeta que la trae.
 * `informados` es lo de `people.leerCorreosInformados`; sin él, ninguna huella y `buzonMedido: false`. Sin el catálogo,
 * `firmas: []` con su motivo: la pantalla lo dice y no ofrece nada.
 * Con `{ lector, approvals }`, `rechazadas` dice, por lista, qué valor guardado rechaza el lector (su `validarTipo`,
 * no una copia de la regla) y por qué: la pantalla pone una fila con el error y «Quitar» por cada uno. Sin lector,
 * `rechazadas: null` y la pantalla no marca nada: el lector lo juzga al revisar.
 */
function extrasDeAprobaciones(informados, { lector, approvals } = {}) {
  let firmas = []; let grupos = {}; let niveles = []; let firmasMotivo = null;
  try {
    const SIG = require(path.join(__dirname, 'signatures.js'));
    // `covers`: lo que la firma alcanza por delegación (sin lo que la delegación no firma), para medir su nivel con lo
    // que suba el perfil
    // `grupo`: las formas que cubren lo mismo (el guion y su frase de escape) son una sola firma y van en una fila;
    // `kind` dice cómo se pide cada una
    firmas = SIG.SIGNATURES.map((f) => ({ id: f.id, kind: f.kind, grupo: f.covers.join(','), approves: f.approves, otherSession: f.otherSession, porDefecto: (SIG.DELEGADAS_POR_DEFECTO || []).includes(f.id), covers: f.covers.filter((c) => !SIG.NOT_DELEGATED.includes(c)) }));
    niveles = SIG.LEVELS.map((l) => ({ id: l.id, level: l.level, approves: l.approves }));
    grupos = Object.fromEntries(Object.entries(SIG.GROUPS).map(([g, ids]) => [g, [...ids]]));
  } catch (e) { firmasMotivo = (e && (e.code || e.message)) || 'error'; }
  // La huella y la carpeta las manda cada máquina: dos carpetas con la misma huella se muestran como choque (una
  // puede estar copiando la de otra) y no se ofrecen para agregar; el nombre propuesto es la carpeta en la forma que
  // acepta el lector. Las que informaron sin huella se cuentan con su motivo.
  const vistas = isObject(informados) && isObject(informados.maquinas) ? informados.maquinas : {};
  const porHuella = new Map();
  const sinHuella = [];
  for (const carpeta of Object.keys(vistas).sort()) {
    const v = isObject(vistas[carpeta]) ? vistas[carpeta] : {};
    const id = v.machine_id;
    if (typeof id === 'string' && /^[0-9a-f]{16}$/.test(id)) {
      if (!porHuella.has(id)) porHuella.set(id, []);
      porHuella.get(id).push(carpeta);
    } else if (v.estado === 'informa' || v.estado === 'no_informa') {
      sinHuella.push({ carpeta, motivo: typeof v.machine_id_motivo === 'string' ? v.machine_id_motivo : null });
    }
  }
  const maquinas = [...porHuella].map(([id, carpetas]) => ({
    id, carpeta: carpetas[0], nombre: nombreDeMaquina(carpetas[0]), ...(carpetas.length > 1 ? { choque: carpetas } : {}),
  }));
  return { firmas, grupos, niveles, ...(firmasMotivo ? { firmasMotivo } : {}), maquinas, sinHuella, buzonMedido: isObject(informados) && !informados.no_medido, rechazadas: rechazadasPorElLector(lector, approvals) };
}
/**
 * Por lista de firmas, cada valor guardado que el lector rechaza solo, con su motivo: { delegated_signing: { v: motivo },
 * owner_only: {…} }. Si cada valor vale solo pero la lista entera no («off» junto a otro), `enteras[lista]` trae la lista
 * juzgada y los valores que, quitados, dejan una lista que el lector acepta.
 */
function rechazadasPorElLector(lector, approvals) {
  const tipos = lector && typeof lector.validarTipo === 'function' && isObject(lector.VOCABULARIO) && isObject(lector.VOCABULARIO.approvals) ? lector.VOCABULARIO.approvals : null;
  if (!tipos) return null;
  const out = { enteras: {} };
  for (const clave of ['delegated_signing', 'owner_only']) {
    out[clave] = {};
    const v = isObject(approvals) ? approvals[clave] : undefined;
    if (v === undefined || v === '' || !tipos[clave]) continue;
    const lista = Array.isArray(v) ? v : [v];
    let cat = null;
    try { cat = require('./signatures.js'); } catch (_) { /* sin catálogo, el motivo del lector */ }
    for (const x of lista) {
      if (cat && typeof cat.isRetired === 'function' && typeof x === 'string' && cat.isRetired(x.trim())) {
        out[clave][String(x)] = `esa firma ya no existe y no hace nada (${cat.RETIRED[x.trim()]}): se puede quitar`;
        continue;
      }
      const motivo = lector.validarTipo(tipos[clave], [x]);
      if (motivo) out[clave][String(x)] = motivo;
    }
    if (Object.keys(out[clave]).length || lista.length < 2 || !lector.validarTipo(tipos[clave], lista)) continue;
    out.enteras[clave] = {
      lista: lista.map(String),
      quitar: lista.filter((x, i) => !lector.validarTipo(tipos[clave], lista.filter((_, j) => j !== i))).map(String),
    };
  }
  return out;
}
/** La carpeta como nombre de máquina en la forma que pide el lector de la configuración (hasta 40, letras, números, ` ._()-`). */
function nombreDeMaquina(carpeta) {
  return String(carpeta || '').replace(/[^\p{L}\p{N} ._()-]/gu, '').trim().slice(0, 40).trim();
}
/** Las hojas que cambia una sección: las suyas y, en Integraciones, las que piden las herramientas de horas. */
const rutasDe = (seccion) => (seccion.id === 'integraciones' ? [...seccion.rutas, ...rutasDeHoras()] : seccion.rutas);
function hojasAjenas(seccion, actual, doc) {
  if (!seccion || !seccion.rutas) return [];
  const out = [];
  const rutas = rutasDe(seccion);
  const mirar = (a, b, p) => {
    if (rutas.includes(p)) return;   // una hoja de la sección: puede cambiar
    // un objeto contra otro (o contra nada: la sección lo puede crear o sacar por sus hojas) se mira hoja por hoja
    if ((isObject(a) || a === undefined) && (isObject(b) || b === undefined) && (isObject(a) || isObject(b))) {
      const oa = isObject(a) ? a : {}; const ob = isObject(b) ? b : {};
      for (const k of new Set([...Object.keys(oa), ...Object.keys(ob)])) mirar(oa[k], ob[k], `${p}.${k}`);
      return;
    }
    if (canonico(a) !== canonico(b)) out.push(p);
  };
  for (const k of seccion.claves) mirar(isObject(actual) ? actual[k] : undefined, isObject(doc) ? doc[k] : undefined, k);
  return out;
}

/**
 * Los umbrales del borrador con los comentarios del archivo que el borrador no trae: los del bloque y los de cada fila
 * que sigue. El borrador reemplaza el bloque entero; la pantalla no muestra los comentarios, así que no los manda.
 */
function conComentarios(previo, borrador) {
  if (!isObject(previo)) return borrador;
  const out = clone(borrador);
  for (const [k, v] of Object.entries(previo)) {
    if (esComentario(k, v)) { if (out[k] === undefined) out[k] = clone(v); continue; }
    if (!isObject(v) || !isObject(out[k])) continue;
    for (const [c, nota] of Object.entries(v)) if (esComentario(c, nota) && out[k][c] === undefined) out[k][c] = clone(nota);
  }
  return out;
}

/** Las claves del borrador que la sección no edita (una clave que no tiene campo en la pantalla va arriba). */
function clavesAjenas(seccion, borrador) {
  if (!isObject(borrador) || seccion.claves === null) return [];
  return Object.keys(borrador).filter((k) => !seccion.claves.includes(k) && !esComentario(k, borrador[k]));
}

/** El texto de un archivo como objeto, o null. */
// con la marca de orden de bytes, como la lee la máquina (team.js): el pedido la saca, y la diferencia la cuenta como forma
const docDe = (text) => { if (text === null || text === undefined) return null; try { const v = JSON.parse(String(text).replace(/^﻿/, '')); return isObject(v) ? v : null; } catch { return null; } };

/**
 * Revisar un cambio: `{ ok, problems: [{ path, message, sinCampo? }], texto, aviso?, avisos? }`.
 * `texto` es el archivo entero tal como se propondría (dos espacios y salto final) si validó. `texto` de entrada es el
 * archivo actual (null si no existe todavía). Los `lectores` van por nombre de archivo (`operations-config.js`…).
 */
function revisar({ seccion, texto, borrador, lectores = {}, arnes = null, hoy = null, tree = null, umbralValido = null }) {
  const s = typeof seccion === 'string' ? seccionPorId(seccion) : seccion;
  if (!s) return { ok: false, problems: [{ path: '', message: M('org.seccionDesconocida'), sinCampo: true }], texto: null };
  const actual = docDe(texto);
  if (texto !== null && texto !== undefined && actual === null) return { ok: false, problems: [{ path: '', message: M('org.noEsObjeto', { archivo: s.archivo }), sinCampo: true }], texto: null };

  if (s.id === 'umbrales') {
    const previas = actual && isObject(actual.thresholds) ? Object.keys(actual.thresholds) : [];
    const base = texto === null || texto === undefined ? { sources: [], thresholds: {} } : actual;
    const salida = formatJson(aplicarSeccion(base, s, { thresholds: conComentarios(base.thresholds, isObject(borrador) ? borrador : {}) }));
    const r = thresholdsParse(salida, { arnes, previas, tree, umbralValido });
    return { ok: r.ok, problems: r.problems, avisos: r.avisos, texto: r.ok ? salida : null, soloLectura: r.soloLectura };
  }

  if (s.id === 'paridad') {
    const lector = lectores['check-product-parity.js'] || loadReader(tree || '', 'check-product-parity.js', lectores);
    if (!lector) return { ok: false, problems: [{ path: '', message: M('org.noLeeDeclaradas'), sinCampo: true }], texto: null };
    if (!actual) return { ok: false, problems: [{ path: '', message: M('org.paridadSinLista'), sinCampo: true }], texto: null };
    const dia = hoy || new Date().toISOString().slice(0, 10);
    const b = isObject(borrador) ? borrador : {};
    const lista = Array.isArray(actual.diferencias_declaradas) ? actual.diferencias_declaradas : [];
    // la misma diferencia declarada en varios grupos se renueva o se cierra de una vez (`grupos`); `grupo` es uno solo
    const grupos = Array.isArray(b.grupos) && b.grupos.length ? [...new Set(b.grupos)] : [b.grupo];
    const indices = [];
    for (const g of grupos) {
      const j = lista.findIndex((d) => isObject(d) && d.grupo === g && d.rasgo === b.rasgo);
      if (j < 0) return { ok: false, problems: [{ path: 'diferencias_declaradas', message: M('org.sinDeclarada', { cual: `${g}/${b.rasgo}` }), sinCampo: true }], texto: null };
      indices.push(j);
    }
    const i = indices[0];
    const nueva = clone(actual);
    let aviso = null;
    if (b.accion === 'close') {
      for (const j of [...indices].sort((x, y) => y - x)) nueva.diferencias_declaradas.splice(j, 1);
      aviso = M('org.avisoRenovar');
    } else if (b.accion === 'renew') {
      const problems = [];
      if (!diaValido(b.revision)) problems.push({ path: `diferencias_declaradas.${i}.revision`, message: M('org.fechaForma') });
      else if (b.revision <= dia) problems.push({ path: `diferencias_declaradas.${i}.revision`, message: M('org.fechaPosterior', { dia }) });
      else if (b.revision > unAnioDespues(dia)) problems.push({ path: `diferencias_declaradas.${i}.revision`, message: M('org.fechaUnAnio', { dia: unAnioDespues(dia) }) });
      if (typeof b.motivo !== 'string' || !b.motivo.trim()) problems.push({ path: `diferencias_declaradas.${i}.motivo`, message: M('org.motivoObligatorio') });
      if (problems.length) return { ok: false, problems, texto: null };
      for (const j of indices) nueva.diferencias_declaradas[j] = { ...nueva.diferencias_declaradas[j], motivo: b.motivo.trim(), fecha: dia, revision: b.revision };
    } else return { ok: false, problems: [{ path: '', message: M('org.accionRenovar'), sinCampo: true }], texto: null };
    // la validación es la del control: la misma lectura que juzga de noche
    const r = lector.leerDeclaradas(nueva, dia);
    if (r.problemas && r.problemas.length) return { ok: false, problems: r.problemas.map((p) => ({ path: p.path || 'diferencias_declaradas', message: p.message })), texto: null };
    return { ok: true, problems: [], texto: formatJson(nueva), aviso };
  }

  const lector = lectores[s.lector] || loadReader(tree || '', s.lector, lectores);
  if (!lectorSabe(lector, s)) return { ok: false, problems: [{ path: '', message: M('org.noLee', { que: `${s.archivo}${s.claves ? ` → ${s.claves.join(', ')}` : ''}` }), sinCampo: true }], texto: null };
  const ajenas = clavesAjenas(s, borrador);
  // un archivo que todavía no existe nace con lo mínimo que su lector pide (el perfil del equipo, vacío)
  const base = actual || (s.archivo === 'operations.json' ? { version: 1, owners: { default: '' } } : s.archivo === 'team-profile.json' ? {} : { version: 1 });
  let doc = aplicarSeccion(base, s, borrador);
  // lo que el borrador trae fuera de la sección se pone igual: el lector lo rechaza con su ruta, y eso va arriba
  for (const k of ajenas) doc[k] = clone(borrador[k]);
  const salida = formatJson(doc);
  const r = lector.parse(salida);
  const problems = [...(r.problems || []), ...problemasDeSeccion(s, r, actual, doc), ...problemasDelTope(s, lector, doc)].map((p) => ({ ...p, sinCampo: ajenas.some((k) => p.path === k || String(p.path).startsWith(`${k}.`)) || p.path === '' }));
  return { ok: Boolean(r.ok) && problems.length === 0, problems, texto: r.ok && problems.length === 0 ? salida : null };
}

/**
 * Los problemas que el lector da aparte, sin anular el archivo (`sectionProblems`: hoy, los de `models`), que tocan
 * a esta sección: los de sus claves; en la sección del archivo entero, los de una clave que el
 * archivo propuesto cambia contra el actual (`actual` null: todas). Sin esto, un modelo mal escrito se propondría,
 * porque el lector dice «válido».
 */
function problemasDeSeccion(seccion, r, actual, doc) {
  const sp = r && isObject(r.sectionProblems) ? r.sectionProblems : {};
  const out = [];
  for (const [k, ps] of Object.entries(sp)) {
    const toca = seccion.claves ? seccion.claves.includes(k) : (!isObject(actual) || canonico(actual[k]) !== canonico(isObject(doc) ? doc[k] : undefined));
    if (toca && Array.isArray(ps)) out.push(...ps);
  }
  return out;
}

/**
 * Los trabajos de la sección de modelos declarados por encima del tope obligatorio: problemas para el sitio,
 * que no deja proponerlos. Los da el lector del árbol (`modelsAboveCeiling`); uno anterior que no la trae, ninguno.
 */
function problemasDelTope(seccion, lector, doc) {
  if (!seccion || seccion.id !== 'modelos' || !lector || typeof lector.modelsAboveCeiling !== 'function' || !isObject(doc)) return [];
  return [...lector.modelsAboveCeiling(doc.models), ...problemasDeProveedores(lector, doc.models)];
}
/**
 * Lo que el sitio no deja proponer de los modelos por proveedor, como el tope: un modelo fuera de la lista
 * de permitidos (`modelsOutsideAllowed` del lector) y una noche de Ollama sin modelo cargado para su nivel (en la noche
 * «inherit» no vale). Ninguno de los dos anula la configuración en las máquinas: lo frena sólo el sitio.
 */
const T_PROVEEDOR = Object.freeze({ ollama: 'Ollama', openai: 'OpenAI' });
function problemasDeProveedores(lector, models) {
  if (!isObject(models)) return [];
  const out = typeof lector.modelsOutsideAllowed === 'function' ? [...lector.modelsOutsideAllowed(models)] : [];
  const noche = models.nightly;
  // la forma nueva trae su modelo (el lector la frena sin él), pero con el tope baja al de su tabla en el nivel del tope:
  // sin ese modelo («inherit» no vale de noche), la noche no corre, y el sitio no deja proponerlo
  if (isObject(noche) && noche.access !== undefined && noche.provider !== 'anthropic' && typeof lector.nightlyLevel === 'function' && Array.isArray(lector.MODEL_LEVELS) && !out.some((p) => p.path === 'models.nightly')) {
    const tabla = isObject(models.providers) && isObject(models.providers[noche.provider]) ? models.providers[noche.provider] : {};
    const propio = lector.MODEL_LEVELS.find((n) => tabla[n] === noche.model);
    const nivel = lector.nightlyLevel(models);
    const m = nivel ? tabla[nivel] : undefined;
    if (propio && nivel && nivel !== propio && (typeof m !== 'string' || !m || m === 'inherit')) {
      out.push({ path: 'models.nightly', message: M('org.nocheSinModelo', { proveedor: T_PROVEEDOR[noche.provider] || noche.provider, nivel }) });
    }
  }
  // la forma vieja lo busca en la tabla de su nivel
  if (isObject(noche) && noche.access === undefined && noche.provider === 'ollama' && !out.some((p) => p.path === 'models.nightly')) {
    // el nivel con que va a correr: recortado al tope, como lo recorta la noche
    const nivel = typeof lector.nightlyLevel === 'function' ? lector.nightlyLevel(models) : (noche.level === undefined ? 'economy' : noche.level);
    const tabla = isObject(models.providers) && isObject(models.providers.ollama) ? models.providers.ollama : {};
    const m = tabla[nivel];
    if (typeof m !== 'string' || !m || m === 'inherit') out.push({ path: 'models.nightly', message: M('org.nocheSinModelo', { proveedor: 'Ollama', nivel }) });
  }
  return out;
}

/**
 * Qué pasa con las suites de un repo sin pipeline, por regla: `{ <regla>: 'machine' | 'server-if-any-check' }`
 * del lector del árbol, para la pantalla (corre en el navegador y no carga el lector); `null` con un lector anterior.
 */
function sinPipelinePorRegla(lector) {
  if (!lector || typeof lector.suitesWithoutPipeline !== 'function' || !Array.isArray(lector.MERGE_RULES)) return null;
  return Object.fromEntries(lector.MERGE_RULES.map((r) => [r, lector.suitesWithoutPipeline(r)]));
}

/**
 * Qué hace cada regla, por regla: `{ <regla>: 'server-if-required' | 'machine-always' | 'server-only' }` del lector del
 * árbol, para la línea debajo de cada selector de la pantalla; `null` con un lector anterior (y la pantalla no la pone).
 */
function queHacePorRegla(lector) {
  if (!lector || typeof lector.suitesWithRule !== 'function' || !Array.isArray(lector.MERGE_RULES)) return null;
  return Object.fromEntries(lector.MERGE_RULES.map((r) => [r, lector.suitesWithRule(r)]));
}

/** El valor como texto con las claves ordenadas: el orden en que vienen no es un cambio. */
function canonico(v) {
  if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`;
  if (isObject(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonico(v[k])}`).join(',')}}`;
  return JSON.stringify(v === undefined ? null : v);
}

/**
 * Los modelos de hoy, sin configuración: `DEFAULTS` de `scripts/lib/models.js` del skill del pipeline, en el árbol (el
 * único skill que lo trae; se busca por el archivo para no nombrar el skill acá). `null` si el árbol no lo trae.
 * `motivoDeHoy(tree)` dice por qué no están: «no pude leer» nunca se muestra igual que «no hay».
 */
/** La ruta del `models.js` del skill del pipeline en el árbol (el primero que lo trae), o null. */
function buscarModelsJs(tree) {
  if (!tree) return null;
  let skills = [];
  try { skills = fs.readdirSync(path.join(String(tree), 'skills')).sort(); } catch (_) { return null; }
  for (const n of skills) {
    const f = path.join(String(tree), 'skills', n, 'scripts', 'lib', 'models.js');
    if (fs.existsSync(f)) return f;
  }
  return null;
}
/**
 * La unidad de las estimaciones que leen hoy las máquinas: `estimates` del `team-repos.json` del árbol, con el
 * `estimates.js` del sitio (sin archivo, los valores de fábrica). `{ hoy, motivo }`: si no se lee, `hoy` es null y el
 * motivo lo dice; nunca los de fábrica callados.
 */
function estimacionesDeHoy(tree) {
  if (!tree) return { hoy: null, motivo: M('org.sinArbol') };
  const E = require(path.join(__dirname, 'estimates.js'));
  const archivo = path.join(String(tree), 'team-repos.json');
  try {
    return { hoy: fs.existsSync(archivo) ? E.orgEstimates(archivo) : { ...E.DEFAULTS }, motivo: null };
  } catch (e) {
    return { hoy: null, motivo: M('org.estimacionesIlegibles', { error: String((e && e.message) || e).split('\n')[0] }) };
  }
}
function modelosDeHoy(tree) { return buscarModelosDeHoy(tree).hoy; }
function motivoDeHoy(tree) { return buscarModelosDeHoy(tree).motivo; }
function buscarModelosDeHoy(tree) {
  if (!tree) return { hoy: null, motivo: M('org.sinArbol') };
  let skills = [];
  try { skills = fs.readdirSync(path.join(String(tree), 'skills')).sort(); } catch (e) {
    return { hoy: null, motivo: e && e.code === 'ENOENT' ? M('org.sinSkills') : M('org.skillsIlegibles', { codigo: (e && e.code) || 'error' }) };
  }
  let motivo = M('org.sinModelosDeHoy');
  for (const n of skills) {
    const f = path.join(String(tree), 'skills', n, 'scripts', 'lib', 'models.js');
    if (!fs.existsSync(f)) continue;
    try {
      const m = require(f);
      if (isObject(m.DEFAULTS) && Array.isArray(m.MODELS)) return { hoy: clone(m.DEFAULTS), motivo: null };
      motivo = M('org.modelsSinValores', { archivo: `skills/${n}/scripts/lib/models.js` });
    } catch (e) { motivo = M('org.modelsNoCarga', { archivo: `skills/${n}/scripts/lib/models.js`, error: String((e && e.message) || e).split('\n')[0] }); }
  }
  return { hoy: null, motivo };
}

// ── las versiones de cada máquina ────────────────────────────────────────────────────────────────────────
const SIN_NOTICIAS_DIAS = 14;
const CARPETA_CON_FECHA = /^v(\d{4})(\d{2})(\d{2})T\d{6}\d{3}Z$/;
/** El instante del nombre de una carpeta con fecha (`vAAAAMMDDTHHMMSSmmmZ`), en ISO; uno que no se lee da null. */
function momentoDeCarpeta(nombre) {
  const d = /^v(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z$/.exec(nombre || '');
  if (!d) return null;
  const ms = Date.UTC(+d[1], +d[2] - 1, +d[3], +d[4], +d[5], +d[6], +d[7]);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === `${d[1]}-${d[2]}-${d[3]}` ? new Date(ms).toISOString() : null;
}
/**
 * Del espejo del buzón (`<espejo>/<máquina>/registros[/v<AAAAMMDDTHHMMSSmmmZ>]/place.json`), una fila por máquina:
 * `{ maquina, version, dia, diaTexto, estado: 'al_dia' | 'atrasada' | 'sin_noticias' | 'no_medido', texto }`. La
 * referencia es la versión de la imagen del sitio; sin ella, todas «no medido». Sin red.
 * El día: el de la carpeta con fecha; con el place.json suelto (la forma que deja el buzón), su `day` si es una fecha
 * real y no posterior a mañana; si no, la fecha del archivo. Una carpeta vieja que `.carpetas-de-maquina.json` (la
 * unión que deja el bajador) declara `unida` a su carpeta nueva no es otra fila; sin ese archivo, cada carpeta cuenta.
 * `ocultas` (un Set de `people.hidden_machines`): no arman fila, ni su carpeta vieja unida. Como estas filas son las que
 * `capaQueSube` mira, una oculta tampoco frena subir la versión mínima del arnés: no es parte del equipo.
 */
function versionesDeMaquinas({ espejo, versionImagen, ahora = Date.now(), personas = null, ocultas = null }) {
  let maquinas = [];
  try { maquinas = fs.readdirSync(espejo, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name).sort(); } catch { return []; }
  // vieja → nueva; la vieja sale de la tabla sólo si su nueva tiene fila (abajo)
  let unidas = new Map();
  try {
    const u = JSON.parse(fs.readFileSync(path.join(espejo, '.carpetas-de-maquina.json'), 'utf8'));
    const c = u && isObject(u.carpetas) ? u.carpetas : {};
    unidas = new Map(Object.keys(c).filter((k) => isObject(c[k]) && c[k].estado === 'unida' && typeof c[k].nueva === 'string' && maquinas.includes(c[k].nueva)).map((k) => [k, c[k].nueva]));
  } catch { /* sin el archivo, o ilegible: sin uniones, cada carpeta es una fila (se ve, repetida; no desaparece ninguna) */ }
  const manana = new Date(ahora + 86400000).toISOString().slice(0, 10);
  // `{ dia, delArchivo }`: el `day` que declara la máquina, o la fecha del archivo (la de la bajada, no la de la máquina:
  // se muestra como tal)
  const diaDe = (doc, ruta) => {
    const d = doc && typeof doc.day === 'string' ? doc.day : '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d && d <= manana) return { dia: d, delArchivo: false };
    try { return { dia: new Date(fs.lstatSync(ruta).mtimeMs).toISOString().slice(0, 10), delArchivo: true }; } catch { return { dia: null, delArchivo: false }; }
  };
  // un enlace del espejo no se sigue: lo que se lee queda adentro
  const esArchivo = (p) => { try { return fs.lstatSync(p).isFile(); } catch { return false; } };
  const out = [];
  for (const m of maquinas) {
    if (ocultas && (ocultas.has(m) || (unidas.has(m) && ocultas.has(unidas.get(m))))) continue;
    const reg = path.join(espejo, m, 'registros');
    try { if (fs.lstatSync(reg).isSymbolicLink()) continue; } catch { /* sin registros: lo dice el listado de abajo */ }
    let carpetas = [];
    try { carpetas = fs.readdirSync(reg).filter((n) => CARPETA_CON_FECHA.test(n) && esArchivo(path.join(reg, n, 'place.json'))).sort(); } catch (e) {
      // sin registros no es una máquina; con registros que no se pueden leer, sí: sale «no medido», no desaparece
      if (e && e.code !== 'ENOENT') { out.push({ maquina: m, persona: personas && personas[m] ? personas[m] : null, version: null, dia: null, diaTexto: M('org.sinFecha'), estado: 'no_medido', texto: M('org.registrosIlegibles', { codigo: e.code || 'error' }) }); continue; }
    }
    // `momento`: el instante de la noticia (el del nombre de la carpeta, o la fecha del archivo); el día que declara la
    // máquina es un día del calendario, sin instante
    let ruta = null; let dia = null; let momento = null;
    if (carpetas.length) { const c = carpetas[carpetas.length - 1]; ruta = path.join(reg, c, 'place.json'); const d = CARPETA_CON_FECHA.exec(c); dia = `${d[1]}-${d[2]}-${d[3]}`; momento = momentoDeCarpeta(c); }
    else if (esArchivo(path.join(reg, 'place.json'))) ruta = path.join(reg, 'place.json');
    if (!ruta) continue;
    let doc = null;
    try { doc = JSON.parse(fs.readFileSync(ruta, 'utf8')); } catch { doc = null; }
    let delArchivo = false;
    if (!dia) ({ dia, delArchivo } = diaDe(doc, ruta));
    if (delArchivo) { try { momento = new Date(fs.lstatSync(ruta).mtimeMs).toISOString(); } catch { momento = null; } }
    // la versión viene de otra máquina: acotada (la pantalla la dibuja como texto)
    const version = doc && isObject(doc.install) && typeof doc.install.version === 'string' ? doc.install.version.slice(0, 40) : null;
    const persona = personas && typeof personas === 'object' && personas[m] ? personas[m] : null;
    const fila = { maquina: m, persona, version, dia, momento, diaTexto: dia ? (delArchivo ? M('org.diaSegunElArchivo', { dia }) : dia) : M('org.sinFecha'), estado: 'no_medido', texto: '' };
    if (!versionImagen) { fila.estado = 'no_medido'; fila.texto = M('org.imagenSinVersion'); }
    else if (!doc) { fila.texto = M('org.placeIlegible'); }
    else if (!version) { fila.texto = M('org.placeSinVersion'); }
    else if (dia && (Date.parse(`${dia}T00:00:00Z`) < ahora - SIN_NOTICIAS_DIAS * 86400000)) { fila.estado = 'sin_noticias'; fila.texto = M('org.sinNoticias', { dia }); }
    else if (versionAtLeast(version, versionImagen)) { fila.estado = 'al_dia'; fila.texto = M('org.alDia', { version: versionImagen }); }
    else if (versionParts(version)) { fila.estado = 'atrasada'; fila.texto = M('org.atrasada', { version: versionImagen }); }
    else { fila.texto = M('org.sinFormaDeVersion', { version }); }
    out.push(fila);
  }
  const conFila = new Set(out.map((f) => f.maquina));
  return out.filter((f) => !(unidas.has(f.maquina) && conFila.has(unidas.get(f.maquina))));
}

// ── la paridad por producto ──────────────────────────────────────────────────────────────────────────────
/**
 * La vista de la sección Paridad: por producto de la lista, agrupado por su grupo, los rasgos en que queda del lado
 * distinto, los declarados que lo amparan y los vencidos. `lista` es product-parity.json (o null); `resultado`, el
 * archivo de hoy (o null). La definición (grupos y rasgos) se muestra y no se edita.
 */
function paridadPorProducto({ lista, resultado, hoy, resultadoIlegible = false }) {
  if (!isObject(lista)) return { estado: 'sin_lista', texto: M('org.paridadSinLista'), productos: [], definicion: null };
  if (typeof lista.sin_productos === 'string' && lista.sin_productos.trim()) return { estado: 'sin_productos', texto: M('org.paridadSinProductos', { motivo: lista.sin_productos.trim() }), productos: [], definicion: null };
  const grupos = isObject(lista.grupos) ? lista.grupos : {};
  const definicion = { grupos: clone(grupos), rasgos: Array.isArray(lista.rasgos) ? clone(lista.rasgos) : [] };
  const porProducto = new Map();
  const rutaDe = new Map();   // ruta → { producto, grupo }
  // una entrada sin `producto` se cuenta por su ruta: con una sola así, lo que se cuenta son repos, no productos
  let unidad = 'productos';
  for (const [grupo, def] of Object.entries(grupos)) {
    const repos = Array.isArray(def) ? def : (isObject(def) && Array.isArray(def.repos) ? def.repos : []);
    for (const r of repos) {
      if (!isObject(r) || typeof r.ruta !== 'string') continue;
      const conProducto = typeof r.producto === 'string' && r.producto;
      const producto = conProducto ? r.producto : r.ruta;
      if (!conProducto) unidad = 'repos';
      if (!porProducto.has(producto)) porProducto.set(producto, { producto, grupos: new Set(), rutas: new Set(), faltan: [], tiene: [], declaradas: [], vencidas: [] });
      const p = porProducto.get(producto); p.grupos.add(grupo); p.rutas.add(r.ruta);
      // el control nombra cada repo en divergencias[] por su producto, o «producto (ruta)» si el grupo lo repite
      // (nombresDelGrupo de check-product-parity.js): se busca por los tres nombres
      for (const k of [r.ruta, producto, `${producto} (${r.ruta})`]) if (!rutaDe.has(`${grupo}\u0000${k}`)) rutaDe.set(`${grupo}\u0000${k}`, { producto, grupo });
    }
  }
  const estado = resultadoIlegible ? 'resultado_ilegible' : !isObject(resultado) ? 'sin_resultado' : (resultado.fecha && hoy && resultado.fecha !== hoy ? 'sin_resultado' : (resultado.estado || 'no_medido'));
  if (isObject(resultado) && estado !== 'sin_resultado') {
    for (const d of (Array.isArray(resultado.divergencias) ? resultado.divergencias : [])) {
      if (!isObject(d)) continue;
      const tienen = Array.isArray(d.tienen) ? d.tienen : []; const noTienen = Array.isArray(d.no_tienen) ? d.no_tienen : [];
      const item = { grupo: d.grupo, rasgo: d.rasgo, que: d.que || d.rasgo };
      // el lado distinto: lo que le falta cuando está en no_tienen y no son la mayoría los que tampoco lo tienen; lo que
      // tiene cuando la mayoría no. Con empate no hay mayoría: los dos lados se muestran
      const de = (nombre) => rutaDe.get(`${d.grupo}\u0000${nombre}`);
      for (const n of noTienen) { const x = de(n); if (x && tienen.length >= noTienen.length) porProducto.get(x.producto).faltan.push(item); }
      for (const n of tienen) { const x = de(n); if (x && tienen.length <= noTienen.length) porProducto.get(x.producto).tiene.push(item); }
    }
    const aplicar = (lista2, campo) => {
      for (const d of (Array.isArray(lista2) ? lista2 : [])) {
        if (!isObject(d)) continue;
        for (const p of porProducto.values()) if (p.grupos.has(d.grupo)) p[campo].push({ grupo: d.grupo, rasgo: d.rasgo, revision: d.revision || null });
      }
    };
    aplicar(resultado.declaradas, 'declaradas'); aplicar(resultado.vencidas, 'vencidas');
  }
  const textos = { medido: M('org.paridadMedido'), parcial: M('org.paridadParcial'), no_medido: M('org.paridadNoMedido'), sin_productos: M('org.paridadSinProductosCorto'), sin_resultado: M('org.paridadSinResultado'), resultado_ilegible: M('org.paridadIlegible') };
  return {
    estado, texto: textos[estado] || estado, fecha: isObject(resultado) ? resultado.fecha || null : null, definicion, unidad,
    productos: [...porProducto.values()].map((p) => ({ ...p, grupos: [...p.grupos], rutas: [...p.rutas] })),
    declaradas: Array.isArray(lista.diferencias_declaradas) ? clone(lista.diferencias_declaradas) : [],
  };
}

// ── el pedido ────────────────────────────────────────────────────────────────────────────────────────────────────
const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const ramaDePropuesta = (idCorto, now = new Date()) => `team-config/${idCorto}-${stamp(now)}`;
const tituloDePropuesta = (archivo) => `Configuración de la organización: ${archivo}`;
const cuerpoDePropuesta = (secciones, quien) => `Secciones cambiadas: ${(secciones || []).join(', ') || '(sin nombrar)'}. Pedido por ${quien} desde el sitio.`;

// ── la diferencia por renglones ──────────────────────────────────────────────────────────────────────────────────
// Por encima de este producto de renglones (medio de antes × medio de después) no se busca la subsecuencia común: el
// medio entero se marca como cambiado, así un archivo enorme nunca cuelga la página.
const TOPE_DE_CELDAS = 4000000;

/** Los renglones de un texto; el salto final no abre un renglón vacío. */
function renglonesDe(texto) {
  const t = String(texto == null ? '' : texto);
  if (t === '') return [];
  const l = t.split('\n');
  if (l[l.length - 1] === '') l.pop();
  return l;
}

/** La versión de un texto como la da git (`git hash-object`): con eso se sabe si la base que manda la página es la que dice. */
function versionDeTexto(texto, largo = 40) {
  const cuerpo = Buffer.from(String(texto), 'utf8');
  const algoritmo = largo === 64 ? 'sha256' : 'sha1';
  return require('crypto').createHash(algoritmo).update(Buffer.concat([Buffer.from(`blob ${cuerpo.length}\0`), cuerpo])).digest('hex');
}

/**
 * Lo propuesto sobre una base vieja, puesto encima de lo actual, hoja por hoja (la ruta de cada valor; una lista o un
 * objeto vacío cuenta como un valor). Lo mío son las hojas que cambian de `base` a `mio`; lo de afuera, de `base` a
 * `actual`. Se pisan si la misma ruta, o una que la contiene, cambia en los dos con valores distintos. Devuelve
 * `{ doc, conflictos: [{ camino, ruta, tuyo, ahora }] }`: `doc` es lo actual con todo lo mío encima (también en los
 * choques: lo escrito no se pierde) y cada choque trae la ruta más corta con los dos valores (`undefined` = sacado).
 */
// cada clave se escribe como propia (también `__proto__`, `constructor` o `prototype`, que pueden ser el nombre de una
// máquina o de un producto): con `=`, `__proto__` cambiaría el prototipo del objeto en vez de guardar el valor
const ponerPropia = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
function reaplicar({ base, mio, actual }) {
  const hojas = (v, camino, out) => {
    if (isObject(v) && Object.keys(v).length) for (const k of Object.keys(v)) hojas(v[k], [...camino, k], out);
    else out.set(JSON.stringify(camino), camino);
    return out;
  };
  const en = (doc, camino) => camino.reduce((o, k) => (isObject(o) && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined), doc);
  // un valor sacado no es lo mismo que un null: `canonico` los iguala, la mezcla no
  const firma = (v) => (v === undefined ? '(ausente)' : canonico(v));
  /** El tramo más corto de `camino` que en `doc` no existe (lo que se sacó entero); `camino` si existe todo. */
  const ausente = (doc, camino) => { for (let i = 1; i <= camino.length; i += 1) if (en(doc, camino.slice(0, i)) === undefined) return camino.slice(0, i); return camino; };
  // lo que alguien sacó entero cuenta como un cambio en lo que sacó, no hoja por hoja: así choca con lo que otro sumó
  // adentro, en vez de borrarlo en silencio
  const cambios = (a, b) => {
    const todas = new Map([...hojas(a, [], new Map()), ...hojas(b, [], new Map())]);
    const out = new Map();
    // la ruta raíz (`[]`) sale sólo de un documento vacío: no es una hoja
    for (const c of todas.values()) {
      if (!c.length || firma(en(a, c)) === firma(en(b, c))) continue;
      const camino = ausente(b, c);
      out.set(JSON.stringify(camino), camino);
    }
    return [...out.values()];
  };
  const mios = cambios(base, mio);
  const suyos = cambios(base, actual);
  const contiene = (corto, largo) => corto.length <= largo.length && corto.every((k, i) => k === largo[i]);
  const choques = new Map();
  for (const m of mios) {
    for (const s of suyos) {
      if (!contiene(m, s) && !contiene(s, m)) continue;
      const camino = m.length <= s.length ? m : s;
      if (firma(en(mio, camino)) === firma(en(actual, camino))) continue;
      choques.set(JSON.stringify(camino), camino);
    }
  }
  // un choque que cae dentro de otro más corto se dice una vez, en el más corto
  const caminos = [...choques.values()].filter((c, _, todos) => !todos.some((o) => o !== c && o.length < c.length && contiene(o, c)));
  const doc = isObject(actual) ? clone(actual) : {};
  for (const camino of [...mios].sort((a, b) => a.length - b.length)) {
    const valor = en(mio, camino);
    let o = doc;
    for (const k of camino.slice(0, -1)) {
      const hijo = Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined;
      if (!isObject(hijo)) { if (valor === undefined) { o = null; break; } ponerPropia(o, k, {}); }
      o = o[k];
    }
    if (!o) continue;
    const hoja = camino[camino.length - 1];
    if (valor === undefined) delete o[hoja]; else ponerPropia(o, hoja, clone(valor));
  }
  const conflictos = caminos.map((camino) => ({ camino, ruta: camino.join('.'), tuyo: clone(en(mio, camino)), ahora: clone(en(actual, camino)) }));
  return { doc, conflictos };
}

/**
 * La diferencia entre dos textos, por renglones y sin librerías: una lista de tramos que la pantalla dibuja.
 *   · `{ renglones: [{ tipo: 'igual' | 'sale' | 'entra', linea, a, b }] }` — un tramo: cada cambio con `contexto`
 *     renglones iguales alrededor. `a` es el número (desde 1) del renglón en `antes` y `b` en `despues`; el que sale
 *     no tiene `b` y el que entra no tiene `a` (null).
 *   · `{ iguales: N }` — entre dos tramos, los N renglones iguales que se saltan.
 * Dos textos iguales dan una lista vacía. Se recorta primero lo igual del principio y del final; del medio se saca la
 * subsecuencia común más larga, salvo que pase de TOPE_DE_CELDAS: entonces todo el medio cuenta como cambiado.
 * Va escrita en ES5 simple para poder viajar tal cual dentro del código de pantalla.
 */
function diferencia(antes, despues, contexto) {
  var ctx = contexto === undefined ? 3 : contexto;
  var A = renglonesDe(antes);
  var B = renglonesDe(despues);
  var ini = 0;
  while (ini < A.length && ini < B.length && A[ini] === B[ini]) ini += 1;
  var finA = A.length;
  var finB = B.length;
  while (finA > ini && finB > ini && A[finA - 1] === B[finB - 1]) { finA -= 1; finB -= 1; }
  if (ini === A.length && ini === B.length) return [];
  var na = finA - ini;
  var nb = finB - ini;
  // las filas del resultado, en orden: [tipo, índice en A o -1, índice en B o -1]
  var filas = [];
  var i;
  var j;
  for (i = 0; i < ini; i += 1) filas.push(['igual', i, i]);
  if (na * nb > TOPE_DE_CELDAS) {
    for (i = 0; i < na; i += 1) filas.push(['sale', ini + i, -1]);
    for (j = 0; j < nb; j += 1) filas.push(['entra', -1, ini + j]);
  } else {
    // largo[i][j]: la subsecuencia común más larga de A[ini+i..] y B[ini+j..]
    var ancho = nb + 1;
    var largo = new Uint32Array((na + 1) * ancho);
    for (i = na - 1; i >= 0; i -= 1) {
      for (j = nb - 1; j >= 0; j -= 1) {
        largo[i * ancho + j] = A[ini + i] === B[ini + j] ? largo[(i + 1) * ancho + j + 1] + 1 : Math.max(largo[(i + 1) * ancho + j], largo[i * ancho + j + 1]);
      }
    }
    i = 0; j = 0;
    while (i < na && j < nb) {
      if (A[ini + i] === B[ini + j]) { filas.push(['igual', ini + i, ini + j]); i += 1; j += 1; }
      else if (largo[(i + 1) * ancho + j] >= largo[i * ancho + j + 1]) { filas.push(['sale', ini + i, -1]); i += 1; }
      else { filas.push(['entra', -1, ini + j]); j += 1; }
    }
    while (i < na) { filas.push(['sale', ini + i, -1]); i += 1; }
    while (j < nb) { filas.push(['entra', -1, ini + j]); j += 1; }
  }
  for (i = finA; i < A.length; i += 1) filas.push(['igual', i, finB + (i - finA)]);
  // los tramos: cada renglón que cambia arrastra `ctx` de cada lado; lo que queda entre dos tramos se cuenta
  var cerca = [];
  var k;
  for (k = 0; k < filas.length; k += 1) cerca.push(false);
  for (k = 0; k < filas.length; k += 1) {
    if (filas[k][0] === 'igual') continue;
    for (j = Math.max(0, k - ctx); j <= Math.min(filas.length - 1, k + ctx); j += 1) cerca[j] = true;
  }
  var out = [];
  var tramo = null;
  var saltados = 0;
  for (k = 0; k < filas.length; k += 1) {
    if (!cerca[k]) { saltados += 1; continue; }
    if (!tramo) {
      if (saltados > 0 && out.length) out.push({ iguales: saltados });
      tramo = { renglones: [] };
      out.push(tramo);
    } else if (saltados > 0) {
      out.push({ iguales: saltados });
      tramo = { renglones: [] };
      out.push(tramo);
    }
    saltados = 0;
    var f = filas[k];
    tramo.renglones.push({ tipo: f[0], linea: f[1] >= 0 && f[0] !== 'entra' ? A[f[1]] : B[f[2]], a: f[1] >= 0 ? f[1] + 1 : null, b: f[2] >= 0 ? f[2] + 1 : null });
  }
  return out;
}

/**
 * La diferencia de un archivo JSON por valor, no por forma (decisión 7): `{ tramos, forma }`. Las dos versiones pasan
 * por el formato del sitio (`formatJson`) antes de comparar, así que `tramos` (como los de `diferencia`) trae sólo los
 * renglones cuyo valor cambia; en cada par de renglones que sale y entra, `marca: [desde, hasta]` es lo que cambió
 * dentro del renglón. `forma` son los renglones del archivo de hoy que cambian sólo de forma al escribirlo en ese
 * formato (finales de Windows y la marca de orden de bytes incluidos): el pedido igual lo reescribe así. Un archivo de
 * hoy que no es JSON se compara renglón a renglón, como siempre, con `forma` 0.
 */
function diferenciaDeJson(antes, despues, contexto) {
  let doc;
  try { doc = JSON.parse(String(antes == null ? '' : antes).replace(/^﻿/, '')); } catch { return { tramos: diferencia(antes, despues, contexto), forma: 0 }; }
  const enFormato = formatJson(doc);
  const forma = enFormato === antes ? 0 : diferencia(antes, enFormato, 0).flatMap((t) => t.renglones || []).filter((r) => r.tipo === 'sale').length;
  const tramos = diferencia(enFormato, despues, contexto);
  // cada bloque de renglones que salen se empareja con el de los que entran a continuación, renglón por renglón
  for (const t of tramos) {
    const rs = t.renglones || [];
    for (let i = 0; i < rs.length;) {
      if (rs[i].tipo !== 'sale') { i += 1; continue; }
      let j = i;
      while (j < rs.length && rs[j].tipo === 'sale') j += 1;
      let k = j;
      while (k < rs.length && rs[k].tipo === 'entra') k += 1;
      for (let p = 0; p < Math.min(j - i, k - j); p += 1) marcar(rs[i + p], rs[j + p]);
      i = k;
    }
  }
  return { tramos, forma };
}
/** Marca lo que cambió dentro de dos renglones parecidos: lo que no comparten entre el principio y el final. */
function marcar(sale, entra) {
  const a = sale.linea;
  const b = entra.linea;
  let ini = 0;
  while (ini < a.length && ini < b.length && a[ini] === b[ini]) ini += 1;
  let finA = a.length;
  let finB = b.length;
  while (finA > ini && finB > ini && a[finA - 1] === b[finB - 1]) { finA -= 1; finB -= 1; }
  // la marca no parte un carácter de dos unidades (un emoji): empieza antes de su mitad alta y termina después de la baja
  const alta = (c) => c >= 0xD800 && c <= 0xDBFF;
  const baja = (c) => c >= 0xDC00 && c <= 0xDFFF;
  if (ini > 0 && alta(a.charCodeAt(ini - 1))) ini -= 1;
  if (finA < a.length && baja(a.charCodeAt(finA))) finA += 1;
  if (finB < b.length && baja(b.charCodeAt(finB))) finB += 1;
  sale.marca = [ini, finA];
  entra.marca = [ini, finB];
}

// ── las claves del advisors.yaml de cada repo de producto ────────────────────────────────────────────────────────
/**
 * Lo que la sección por repo deja editar del `advisors.yaml` de un repo de producto (scripts/lib/repo-config-readers.js). Cada clave se describe acá
 * y la pantalla la dibuja desde su descripción: sumar una clave es sumar una entrada, no una pantalla.
 *   · `clave`: la clave de primer nivel del archivo; `titulo`: cómo se llama en la pantalla.
 *   · `lector`: el archivo del árbol del arnés que la lee (o el nombre de uno inyectado en `lectores`). Exporta
 *     `leerClave(texto)` → `{ presente, ilegible, valor, problemas: [{ fila, motivo }] }`, `revisarValor(valor)` →
 *     `{ generales: [motivo], filas: [[motivo]] }`, `escribirClave(valor)` → el bloque con su salto final y, si sabe,
 *     `podridasDelValor(valor, archivos, hoy)` → `[{ fila, motivo }]`. Es el MISMO lector que usa el arnés.
 *   · `forma`: `modo` (un campo con `opciones`) y `lista` (el campo de la lista y sus `columnas`, cada una con `campo`,
 *     `tipo` texto | opcion | fecha, `opciones` y `opcional`).
 */
const CLAVES_DEL_REPO = Object.freeze([
  Object.freeze({
    clave: 'deprecated', titulo: 'Código deprecado', lector: 'deprecated',
    forma: Object.freeze({
      modo: Object.freeze({ campo: 'edit', opciones: Object.freeze(['warn', 'block']) }),
      lista: Object.freeze({ campo: 'paths', columnas: Object.freeze([
        Object.freeze({ campo: 'path', tipo: 'texto' }),
        Object.freeze({ campo: 'level', tipo: 'opcion', opciones: Object.freeze(['frozen', 'dead']) }),
        Object.freeze({ campo: 'reason', tipo: 'texto' }),
        Object.freeze({ campo: 'review_by', tipo: 'fecha', opcional: true }),
      ]) }),
    }),
  }),
]);

/**
 * El lector de una clave del repo: el inyectado manda; si no, el que resuelve `scripts/lib/repo-config-readers.js` del
 * árbol por su nombre. null si esta versión no lo trae.
 */
function lectorDeClave(tree, descriptor, lectores) {
  if (lectores && Object.prototype.hasOwnProperty.call(lectores, descriptor.lector)) return lectores[descriptor.lector];
  const f = path.join(tree, 'scripts', 'lib', 'repo-config-readers.js');
  if (!fs.existsSync(f)) return null;
  const r = require(f).lectorDeClave(descriptor.lector);
  return r && typeof r.leerClave === 'function' && typeof r.escribirClave === 'function' && typeof r.revisarValor === 'function' ? r : null;
}

/**
 * Cambia SÓLO el bloque de primer nivel `clave:` de un texto YAML: lo de antes y lo de después (otras claves,
 * comentarios, líneas en blanco, el fin de línea) queda byte por byte. El bloque termina en su último renglón con
 * sangría; los comentarios y blancos que lo siguen son de lo que viene. Sin la clave, el bloque va al final; sin
 * archivo, es el archivo. `{ texto }`, o `{ ilegible }` si la clave está escrita en otra forma (`clave: {}`). PURA.
 */
function reemplazarBloque(texto, clave, bloque) {
  if (texto === null || texto === undefined || texto === '') return { texto: bloque };
  // cada renglón con su propio fin de línea: un archivo con finales mezclados queda igual fuera del bloque
  const renglones = [];
  const rx = /([^\r\n]*)(\r\n|\n|$)/g;
  let m;
  while ((m = rx.exec(texto)) && (m[0] !== '' || rx.lastIndex < texto.length)) { renglones.push({ l: m[1], fin: m[2] }); if (!m[2]) break; }
  const nuevo = bloque.replace(/\n$/, '').split('\n');
  const cabeza = new RegExp(`^${clave.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:(.*)$`);
  const i = renglones.findIndex((r) => cabeza.test(r.l));
  const unir = (lista) => lista.map((r) => r.l + r.fin).join('');
  if (i < 0) {
    const eol = (renglones.find((r) => r.fin) || { fin: '\n' }).fin;
    const base = texto.endsWith('\n') ? texto : `${texto}${eol}`;
    return { texto: `${base}${eol}${nuevo.join(eol)}${eol}` };
  }
  if (!/^\s*(#.*)?$/.test(cabeza.exec(renglones[i].l)[1])) return { ilegible: `la clave \`${clave}\` está escrita en una forma que la pantalla no reescribe: cambiala a mano` };
  let fin = i + 1;
  for (let j = i + 1; j < renglones.length; j++) {
    if (/^\S/.test(renglones[j].l) && !/^#/.test(renglones[j].l)) break;
    if (/^\s+\S/.test(renglones[j].l) && !/^\s+#/.test(renglones[j].l)) fin = j + 1;
  }
  // el bloque nuevo usa el fin de línea de su cabeza; su último renglón, el del último renglón que reemplaza
  const eol = renglones[i].fin || '\n';
  const ultimo = renglones[fin - 1].fin;
  const bloqueNuevo = nuevo.map((l, k) => l + (k === nuevo.length - 1 ? ultimo : eol)).join('');
  return { texto: unir(renglones.slice(0, i)) + bloqueNuevo + unir(renglones.slice(fin)) };
}

/**
 * Revisa lo que se va a proponer de una clave: el lector fila por fila, y después el archivo entero como quedaría,
 * leído de nuevo con el mismo lector (que se lea igual que lo que se escribió). `{ ok, generales, filas, texto }`. PURA.
 */
function revisarClaveDelRepo({ descriptor, lector, texto, valor }) {
  const r = lector.revisarValor(valor);
  const generales = [...r.generales];
  const filas = r.filas;
  if (generales.length || filas.some((f) => f.length)) return { ok: false, generales, filas, texto: null };
  const bloque = lector.escribirClave(valor);
  const reemplazo = reemplazarBloque(texto, descriptor.clave, bloque);
  if (reemplazo.ilegible) return { ok: false, generales: [reemplazo.ilegible], filas, texto: null };
  // el archivo entero, releído, tiene que decir lo mismo que el bloque solo: así nada del resto del archivo se mete en
  // la clave (lo que el lector normaliza, como `./` al principio de una ruta, se normaliza igual en los dos)
  const vuelta = lector.leerClave(reemplazo.texto);
  const solo = lector.leerClave(bloque);
  if (vuelta.ilegible || vuelta.problemas.length || canonicoDeValor(vuelta.valor) !== canonicoDeValor(solo.valor)) {
    return { ok: false, generales: [`lo escrito no se vuelve a leer igual${vuelta.ilegible ? ` (${vuelta.ilegible})` : ''}: no se propone`], filas, texto: null };
  }
  return { ok: true, generales, filas, texto: reemplazo.texto };
}
// un valor como se compara: las claves en orden y sin los campos opcionales vacíos
function canonicoDeValor(v) {
  const ordenado = (x) => (Array.isArray(x) ? x.map(ordenado) : (x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().filter((k) => x[k] !== '' && x[k] !== undefined).map((k) => [k, ordenado(x[k])])) : x));
  return JSON.stringify(ordenado(v));
}

/** El identificador de un repo de producto en las rutas y en la carpeta de su clon: legible y sin choques. */
function idDeRepo(e) {
  const partes = [e.platform, e.org, e.project || '', e.repo].map((x) => String(x || ''));
  const legible = partes.filter(Boolean).join('-').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  const huella = require('crypto').createHash('sha256').update(partes.join('\0').toLowerCase()).digest('hex').slice(0, 8);
  return `${legible}-${huella}`;
}

/** La dirección https de un repo de producto, armada desde su identidad (la de team-repos.json o la de dependencias). */
function urlDeRepo(e) {
  if (e.platform === 'github') return `https://github.com/${encodeURIComponent(e.org)}/${encodeURIComponent(e.repo)}`;
  if (e.platform === 'azure' && e.project) return `https://dev.azure.com/${encodeURIComponent(e.org)}/${encodeURIComponent(e.project)}/_git/${encodeURIComponent(e.repo)}`;
  return null;
}

/**
 * Un momento de un texto que manda el servidor, en la hora y el idioma de quien mira: cambia el pedazo `utc` (lo que el
 * texto dice en UTC) por `iso` con el formateador del sitio (site.js lo trae en la página). Sin el formateador, sin el
 * instante o sin el pedazo, el texto queda como vino. `zona` fija la zona (UTC para un día del calendario, que no se pasa
 * de zona); `formatear` sólo lo pasa la prueba. Corre en el navegador: el guion de la pantalla la lleva adentro, tal cual.
 */
function momentoEnElTexto(texto, utc, iso, forma, idioma, zona, formatear) {
  /* global horaLocalDelSitio */
  if (typeof texto !== 'string' || !utc || !iso || texto.indexOf(utc) < 0) return texto;
  var f = typeof formatear === 'function' ? formatear : (typeof horaLocalDelSitio === 'function' ? horaLocalDelSitio : null);
  var local = f ? f(iso, forma, idioma, zona) : null;
  return local === null || local === undefined ? texto : texto.split(utc).join(local);
}

// ── el código de pantalla ────────────────────────────────────────────────────────────────────────────────────────
/**
 * El JS de la pestaña Configuración, servido por el sitio como `/static/config.js`: un solo archivo, sin nada de
 * afuera, con `textContent` siempre (lo que trae un archivo —un nombre, un motivo del lector— no puede volverse
 * marcado). Lee el token de doble envío del `<meta name="site-token">` que arma el servidor y lo manda en cada
 * escritura en `X-Site-Token`. Habla con /api/config (leer), /api/config/revisar, /api/config/stages y
 * /api/config/proponer. «Descargar el archivo» no es una ruta: arma la descarga con el texto que «Revisar» devolvió.
 */
function pantalla(idioma = 'es') {
  // los textos de la pantalla, en el idioma pedido: la tabla del sitio, `pantalla.*`. La página local
  // (harness.js team-config) la pide sin idioma y sale en castellano, como siempre
  const { textosCon } = require('../site/texts.js');
  const textos = JSON.stringify(textosCon(idioma, 'pantalla.')).replace(/</g, '\\u003c');
  // los campos que fija el pedido (título, etiquetas, asignación, gravedad…): el lector los rechaza, así que no se ofrecen
  const reservados = JSON.stringify([...require('./operations-config.js').WORK_ITEM_RESERVED]);
  // los frenos y medidores, con la variable con que cada máquina los cambia: del lector del perfil (el mismo que ubica
  // loadReader), para no repetirlos acá. Un lector sin ellos deja la sección sin selectores
  const lectorPerfil = require('./pack-pieces.js').configReader();
  const interruptores = JSON.stringify(Object.entries((lectorPerfil && lectorPerfil.SWITCHES) || {}).map(([k, sw]) => [k, sw.variable, sw.factory, sw.brake]));
  // los temas de fábrica de los nombres de sesión, del mismo lector; uno sin ellos deja sólo «como hoy»
  const temas = JSON.stringify((lectorPerfil && typeof lectorPerfil.temasDeSesion === 'function' && lectorPerfil.temasDeSesion()) || {}).replace(/</g, '\\u003c');
  // el ayudante común de los botones que le piden algo al servidor (scripts/site/busy.js)
  const trabajandoJs = require('../site/busy.js').TRABAJANDO;
  return String.raw`'use strict';
// config.js — la pestaña Configuración del sitio de la organización (story 2.29). Lo sirve scripts/lib/org-config.js.
// Sólo usa setAttribute, appendChild, addEventListener, textContent y replaceChildren: las pruebas lo corren sobre un
// documento mínimo con eso nada más (lo del navegador —location, history, closest, scrollIntoView— se mira antes de usar).
(function () {
  // cada texto visible sale de TX, que el servidor arma en el idioma de la página; una clave que falta se ve como clave
  var TX = ${textos};
  // el idioma de la página: elige el de cada pieza de lo que instala el arnés; el resto ya viene en TX
  var IDIOMA = ${JSON.stringify(idioma === 'en' ? 'en' : 'es')};
  function T(k, v) {
    var s = Object.prototype.hasOwnProperty.call(TX, k.slice(9)) ? TX[k.slice(9)] : k;
    return v ? s.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, function (m, n) { return Object.prototype.hasOwnProperty.call(v, n) ? String(v[n]) : m; }) : s;
  }
  ${momentoEnElTexto.toString()}
  var meta = document.querySelector('meta[name="site-token"]');
  var TOKEN = meta ? meta.getAttribute('content') : '';
  var app = document.getElementById('config-app');
  if (!app) return;
${trabajandoJs}
  // la pantalla se vuelve a dibujar entera: cada botón que trabaja lleva su clave en «data-trabaja» y toma su estado al dibujarse
  TRABAJO.sigue = T('pantalla.sigueTrabajando');
  TRABAJO.alCambiar = function () { render(); };
  var SOLO_LECTURA = false;
  var CONTROLES = { input: true, select: true, textarea: true, button: true };
  function el(tag, attrs) {
    var e = document.createElement(tag); attrs = attrs || {};
    // un atributo sin valor no se pone: setAttribute('disabled', undefined) igual deshabilita
    Object.keys(attrs).forEach(function (k) { var v = attrs[k]; if (v === undefined || v === null) return; if (k === 'text') e.textContent = v; else if (k.indexOf('on') === 0) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v); });
    // dentro del editor de una sección de sólo lectura, nada se puede tocar: campos, selectores y botones nacen apagados
    if (SOLO_LECTURA && CONTROLES[tag]) e.setAttribute('disabled', 'disabled');
    for (var i = 2; i < arguments.length; i++) if (arguments[i]) e.appendChild(arguments[i]);
    if (tag === 'button' && attrs['data-trabaja']) {
      pintarTrabajo(e, attrs['data-trabaja']);
      // lo que falló y la acción no dice en su lugar, al lado del botón
      var falla = fallaDeTrabajo(attrs['data-trabaja']);
      if (falla) { var junto = document.createElement('span'); junto.setAttribute('class', 'con-motivo'); junto.appendChild(e); junto.appendChild(el('span', { class: 'trabajando-motivo', role: 'status', 'data-motivo': 'trabajando', text: falla })); return junto; }
    }
    return e;
  }
  /** Un botón que le pide algo al servidor: trabaja con «clave» y dice «trabajandoTexto» mientras tanto. */
  function botonQueTrabaja(clave, trabajandoTexto, attrs, accion, opciones) {
    var a = {}; Object.keys(attrs).forEach(function (k) { a[k] = attrs[k]; });
    a.type = 'button'; a['data-trabaja'] = clave;
    a.onclick = function () { trabajando(clave, trabajandoTexto, accion, opciones); };
    return el('button', a);
  }
  function api(ruta, cuerpo) {
    var o = { method: cuerpo ? 'POST' : 'GET', headers: {}, credentials: 'same-origin' };
    if (cuerpo) { o.headers['Content-Type'] = 'application/json'; o.headers['X-Site-Token'] = TOKEN; o.body = JSON.stringify(cuerpo); }
    // siempre termina con un mensaje (un cuerpo JSON que no es un objeto, como null, cuenta como un cuerpo sin mensaje): un pedido cortado no deja la nota en «proponiendo…» para siempre. Un rechazo sin
    // mensaje (un cuerpo vacío o que no es JSON: lo que está delante del sitio, o una versión vieja) dice qué hacer según
    // su estado, nunca «respuesta N» suelto
    var llano = function (status) {
      if (status === 401) return T('pantalla.laSesionVencioOSe');
      // el sitio manda su motivo en cada 403: uno sin motivo lo dio lo que está delante (el inicio de sesión de la nube)
      if (status === 403) return T('pantalla.elPedidoLoRechazoLo');
      if (status === 503) return T('pantalla.elSitioEstaCargandoO');
      return T('pantalla.elSitioContestoConUn') + status + ')';
    };
    // «sinRespuesta» marca lo que no vino del sitio (la red caída, un cuerpo que no es JSON, un 5xx sin su mensaje): quien
    // propuso consulta entonces si el pedido se abrió antes de dar el error. «pista» dice que el mensaje ya trae el consejo
    return fetch('/api/config' + ruta, o).then(function (r) { return r.json().then(function (j) { if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, sinRespuesta: true, message: llano(r.status) }; if (r.status >= 500 && j && !j.message) j.sinRespuesta = true; if (r.status >= 400 && j && !j.message) j.message = llano(r.status); return j; }, function () { return { ok: false, sinRespuesta: true, message: llano(r.status) }; }); })
      .catch(function (e) { return { ok: false, sinRespuesta: true, pista: true, message: T('pantalla.noPudeHablarConEl') + (e && e.message ? e.message : T('pantalla.sinRespuesta')) + T('pantalla.siEstabasProponiendoRecargaY') }; });
  }
  var copia = function (v) { return JSON.parse(JSON.stringify(v)); };
  // bases: la versión de cada sección sobre la que se carga ({ texto, oid }); conflictos: los valores que se pisaron con
  // un cambio de afuera; recuperar: lo que quedó guardado de antes de recargar, hasta que la persona elige
  // abiertos: el texto con que se abrió cada bloque de texto de una sección (por sección y clave): «Ver qué cambió»
  // compara contra él aunque la pantalla se vuelva a dibujar con el borrador
  // «fila»: la máquina de «Por confirmar» cuyo «Confirmar» está en curso ({ maquina, persona }); mientras tanto, la nota
  // y la propuesta de la sección Personas se dibujan en su renglón y no al pie
  // soltar: cómo avisarle al botón de «Confirmar y proponer» de cada sección que la propuesta terminó. pendientes: el
  // pedido abierto de cada sección que todavía no entró a main ({ numero, enlace, marca, borrador, base })
  var S = { pestana: null, secciones: [], borradores: {}, originales: {}, problemas: {}, avisos: {}, notas: {}, textos: {}, extras: null, diferencias: {}, resumenes: {}, marcas: {}, proponiendo: {}, terminadas: {}, bases: {}, conflictos: {}, recuperar: {}, abiertos: {}, fila: null, soltar: {}, pendientes: {}, formas: {} };
  function olvidarAbiertos(id) { Object.keys(S.abiertos).forEach(function (k) { if (k.indexOf(id + '\u0000') === 0) delete S.abiertos[k]; }); }
  // cuánto espera la página antes de cada consulta por el pedido de una propuesta cortada; la prueba pasa los suyos
  var ESPERAS = typeof esperasConsulta !== 'undefined' && esperasConsulta ? esperasConsulta : [2000, 5000, 10000];
  // con el pedido abierto, cada cuánto pregunta si ya entró y cuántas veces (10 s, hasta 10 minutos); la prueba pasa los suyos
  var SEGUIR = typeof seguimientoPedido !== 'undefined' && seguimientoPedido ? seguimientoPedido : { cada: 10000, vueltas: 60 };
  // cuánto se espera la respuesta de «Proponer» antes de preguntar por la marca si el pedido ya se abrió (las pruebas lo achican)
  var ESPERA_RESPUESTA = typeof esperaRespuesta !== 'undefined' && esperaRespuesta ? esperaRespuesta : 20000;

  // ── lo cargado sin proponer, por sección, en sessionStorage (vive lo que la pestaña) ──
  // todo acceso puede fallar (navegador privado, almacén bloqueado o lleno): entonces la página sigue sin guardarlo y no
  // dice nada, porque no hay nada que la persona pueda hacer
  var PREFIJO = 'configuracion-del-sitio:';
  function almacen() { try { return typeof sessionStorage !== 'undefined' && sessionStorage ? sessionStorage : null; } catch (e) { return null; } }
  function guardadoDe(id) {
    try { var a = almacen(); var t = a ? a.getItem(PREFIJO + id) : null; var v = t ? JSON.parse(t) : null; return v && typeof v === 'object' && 'borrador' in v ? v : null; } catch (e) { return null; }
  }
  function guardar(id, v) { try { var a = almacen(); if (a) a.setItem(PREFIJO + id, JSON.stringify(v)); } catch (e) { return; } }
  function olvidar(id) { try { var a = almacen(); if (a) a.removeItem(PREFIJO + id); } catch (e) { return; } }
  /** El valor como texto con las claves ordenadas: sacar un campo y volver a ponerlo cambia el orden, no el valor. */
  function canonDe(v) {
    if (Array.isArray(v)) return '[' + v.map(canonDe).join(',') + ']';
    if (esObjeto(v)) return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + canonDe(v[k]); }).join(',') + '}';
    return JSON.stringify(v === undefined ? null : v);
  }
  function mismo(a, b) { return canonDe(a) === canonDe(b); }
  function cambiada(id) { return !mismo(S.borradores[id], S.originales[id]); }
  function guardarBorradores() {
    S.secciones.forEach(function (s) {
      // lo guardado de antes de recargar espera que la persona elija: no se pisa
      if (S.recuperar[s.id] || !S.bases[s.id]) return;
      if (cambiada(s.id)) guardar(s.id, { oid: S.bases[s.id].oid, base: S.bases[s.id].texto, borrador: S.borradores[s.id], original: S.originales[s.id] });
      else olvidar(s.id);
    });
  }
  /** La base de la sección: la versión sobre la que se cargó lo que hay en sus campos. */
  function baseDe(s) { return S.bases[s.id] || { texto: s.texto, oid: s.oid }; }
  /** Lo que el servidor dice que es la versión de hoy de la sección: la base nueva y su borrador sin tocar. */
  function ponerBase(s, sec) {
    S.bases[s.id] = { texto: sec.texto === undefined ? null : sec.texto, oid: sec.oid === undefined ? null : sec.oid };
    S.originales[s.id] = copia(sec.borrador === undefined ? {} : sec.borrador);
    olvidarAbiertos(s.id);
  }

  // ── la pestaña oculta no pregunta: lo pendiente espera a que vuelva a verse ──
  var alVerse = [];
  function oculta() { return document.hidden === true; }
  function cuandoSeVea(fn) { if (oculta()) alVerse.push(fn); else fn(); }
  if (document.addEventListener) document.addEventListener('visibilitychange', function () { if (oculta()) return; var l = alVerse; alVerse = []; l.forEach(function (f) { f(); }); });
  /** Un setTimeout que no retiene al proceso cuando la página corre en una prueba de Node. */
  function despues(ms, fn) { var t = setTimeout(fn, ms); if (t && t.unref) t.unref(); return t; }
  /** La marca de una propuesta: 16 bytes al azar, en 32 caracteres hexadecimales en minúscula. */
  function nuevaMarca() {
    var b = [], i;
    if (typeof crypto !== 'undefined' && crypto && crypto.getRandomValues) { var a = new Uint8Array(16); crypto.getRandomValues(a); for (i = 0; i < 16; i++) b.push(a[i]); }
    else for (i = 0; i < 16; i++) b.push(Math.floor(Math.random() * 256));
    return b.map(function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('');
  }

  // ── lo que ve la persona de cada sección: el nombre llano, para qué sirve, y en qué bloque va ──
  var PLANO = {
    organizacion: { t: T('pantalla.laOrganizacion'), d: T('pantalla.elNombreYElLogo'), corto: T('pantalla.laOrganizacion') },
    sitio: { t: T('pantalla.quienEntraAlSitio'), d: T('pantalla.laListaDeQuienEntra'), corto: T('pantalla.quienEntraAlSitio') },
    personas: { t: T('pantalla.personasYMaquinas'), d: T('pantalla.cadaMaquinaQueMandaCorridas'), corto: T('pantalla.personasYMaquinas') },
    responsables: { t: T('pantalla.aQuienLeLleganLos'), d: T('pantalla.cuandoAlgoDeLaNoche'), corto: T('pantalla.responsables') },
    repos: { t: T('pantalla.dondeViveCadaRepo'), d: T('pantalla.llegaATodasLasMaquinas'), corto: T('pantalla.repos') },
    despliegues: { t: T('pantalla.desplieguesDeCadaProducto'), d: T('pantalla.conEstoElSitioSabe'), corto: T('pantalla.despliegues') },
    canal: { t: T('pantalla.dondeLlegaElResumenDe'), d: T('pantalla.elCanalDondeLaNoche'), corto: T('pantalla.avisoDiario') },
    umbrales: { t: T('pantalla.umbralesCuandoAlgoSePinta'), d: T('pantalla.elTableroColoreaCadaNumero'), corto: T('pantalla.umbrales') },
    suites: { t: T('pantalla.dondeCorrenLasPruebasCompletas'), d: T('pantalla.llegaATodasLasMaquinas2'), corto: T('pantalla.pruebasAlMergear') },
    modelos: { t: T('pantalla.queModeloUsaCadaTrabajo'), d: T('pantalla.llegaATodasLasMaquinas3'), corto: T('pantalla.modelos') },
    paridad: { t: T('pantalla.diferenciasAceptadasEntreProductos'), d: T('pantalla.cadaNocheSeComparanLos'), corto: T('pantalla.diferenciasEntreProductos') },
    espera: { t: T('pantalla.avisoDeEspera'), d: T('pantalla.llegaATodasLasMaquinas4'), corto: T('pantalla.avisoDeEspera') },
    cobertura: { t: T('pantalla.coberturaDeLasPruebas'), d: T('pantalla.llegaATodasLasMaquinas5'), corto: T('pantalla.coberturaDeLasPruebas') },
    revision: { t: T('pantalla.vueltasDeRevisores'), d: T('pantalla.vueltasDeRevisoresAyuda'), corto: T('pantalla.vueltasDeRevisores') },
    contexto: { t: T('pantalla.avisoDeContexto'), d: T('pantalla.avisoDeContextoAyuda'), corto: T('pantalla.avisoDeContexto') },
    revisionSemanal: { t: T('pantalla.revisionSemanal'), d: T('pantalla.revisionSemanalAyuda'), corto: T('pantalla.revisionSemanal') },
    paseAdversarial: { t: T('pantalla.paseAdversarialTitulo'), d: T('pantalla.paseAdversarialAyuda'), corto: T('pantalla.paseAdversarialTitulo') },
    revisionDelPlan: { t: T('pantalla.revisionDelPlanTitulo'), d: T('pantalla.revisionDelPlanAyuda'), corto: T('pantalla.revisionDelPlanTitulo') },
    conQueRevisa: { t: T('pantalla.conQueRevisaTitulo'), d: T('pantalla.conQueRevisaAyuda'), corto: T('pantalla.conQueRevisaTitulo') },
    estimaciones: { t: T('pantalla.estimaciones'), d: T('pantalla.estimacionesAyuda'), corto: T('pantalla.estimaciones') },
    tecnologia: { t: T('pantalla.tecTuTecnologia'), d: T('pantalla.tecLlegaATodasLasMaquinas'), corto: T('pantalla.tecTuTecnologia') },
    modos: { t: T('pantalla.modosTitulo'), d: T('pantalla.modosAyuda'), corto: T('pantalla.modosTitulo') },
    respuesta: { t: T('pantalla.comoContestaClaude'), d: T('pantalla.elIdiomaElEstiloY'), corto: T('pantalla.comoContestaClaude') },
    aprobaciones: { t: T('pantalla.quienReenviaElOkTitulo'), d: T('pantalla.quienReenviaElOkDescripcion'), corto: T('pantalla.quienReenviaElOkTitulo') },
    direccionSitio: { t: T('pantalla.direccionSitioTitulo'), d: T('pantalla.direccionSitioDescripcion'), corto: T('pantalla.direccionSitioTitulo') },
    pruebaAMano: { t: T('pantalla.pruebaAManoTitulo'), d: T('pantalla.pruebaAManoDescripcion'), corto: T('pantalla.pruebaAManoTitulo') },
    interruptores: { t: T('pantalla.interruptoresTitulo'), d: T('pantalla.interruptoresDescripcion'), corto: T('pantalla.interruptoresTitulo') },
    coordinacion: { t: T('pantalla.coordinacionTitulo'), d: T('pantalla.coordinacionDescripcion'), corto: T('pantalla.coordinacionTitulo') },
    oficina: { t: T('pantalla.oficinaTitulo'), d: T('pantalla.oficinaDescripcion'), corto: T('pantalla.oficinaTitulo') },
    asignados: { t: T('pantalla.asignadosTitulo'), d: T('pantalla.asignadosDescripcion'), corto: T('pantalla.asignadosTitulo') },
    mantenimiento: { t: T('pantalla.mantenimientoTitulo'), d: T('pantalla.mantenimientoDescripcion'), corto: T('pantalla.mantenimientoTitulo') },
    pipeline: { t: T('pantalla.pipelineTitulo'), d: T('pantalla.pipelineDescripcion'), corto: T('pantalla.pipelineTitulo') },
    caminoCorto: { t: T('pantalla.caminoCortoTitulo'), d: T('pantalla.caminoCortoDescripcion'), corto: T('pantalla.caminoCortoTitulo') },
    frenoProduccion: { t: T('pantalla.frenoProduccionTitulo'), d: T('pantalla.frenoProduccionDescripcion'), corto: T('pantalla.frenoProduccionTitulo') },
    integraciones: { t: T('pantalla.integraciones'), d: T('pantalla.queServiciosUsaCadaMaquina'), corto: T('pantalla.integraciones') },
    ado: { t: 'Azure DevOps', d: T('pantalla.laOrganizacionDeLaPlataforma', { plataforma: 'Azure DevOps' }), corto: 'Azure DevOps' },
    actualizacion: { t: T('pantalla.comoSeActualizanLasMaquinas'), d: T('pantalla.queVersionTomaCadaMaquina'), corto: T('pantalla.actualizacion') },
    paquetes: { t: T('pantalla.paquetesDeLaOrganizacion'), d: T('pantalla.quePaquetesDelArnesRevisores'), corto: T('pantalla.paquetes') },
    instalacion: { t: T('pantalla.perfilDeInstalacion'), d: T('pantalla.cuantoInstalaElArnesEn'), corto: T('pantalla.instalacion') },
    hilos: { t: T('pantalla.conversacionesDeLasCorridas'), d: T('pantalla.siElSitioBajaTambien'), corto: T('pantalla.conversaciones') },
    fichas: { t: T('pantalla.fichasQueMuestraElSitio'), d: T('pantalla.lasFichasDelTablero'), corto: T('pantalla.fichas') },
    pedidos: { t: T('pantalla.pedidosDeTrabajo'), d: T('pantalla.pedidosDeTrabajoAyuda'), corto: T('pantalla.pedidosDeTrabajo') },
    aplicar: { t: T('pantalla.losCambiosDeUnMantenedor'), d: T('pantalla.siUnCambioQuePropone'), corto: T('pantalla.losCambiosDeUnMantenedor') },
    aldia: { t: T('pantalla.comoSeActualizaElSitio'), d: T('pantalla.siElSitioSePone'), corto: T('pantalla.actualizacionDelSitio') },
  };
  // las pestañas, por tema: [id, nombre, secciones, tablas para mirar]. Se ve una por vez; el resumen de arriba, en todas
  var PESTANAS = [['quien', T('pantalla.quienPuedeQue'), ['sitio', 'personas', 'responsables', 'aprobaciones', 'aplicar'], []], ['repos', T('pantalla.repos'), ['repos', 'despliegues', 'paridad', 'tecnologia', 'pedidos'], ['productos']], ['modelos', T('pantalla.modelosYTopes'), ['respuesta', 'modelos', 'estimaciones', 'caminoCorto', 'coordinacion', 'oficina', 'asignados', 'mantenimiento', 'umbrales'], []], ['merge', T('pantalla.reglasDeMerge'), ['modos', 'pipeline', 'suites', 'cobertura', 'revision', 'revisionSemanal', 'pruebaAMano', 'interruptores', 'paseAdversarial', 'revisionDelPlan', 'conQueRevisa'], []], ['credenciales', T('pantalla.credenciales'), ['integraciones', 'ado', 'frenoProduccion'], []], ['avisos', T('pantalla.avisosYLaNoche'), ['canal', 'espera', 'contexto', 'fichas', 'hilos'], []], ['instalacion', T('pantalla.elSitioYLaInstalacion'), ['organizacion', 'direccionSitio', 'aldia', 'actualizacion', 'instalacion', 'paquetes'], ['contenido', 'versiones']]];
  // las pestañas de antes, para que un enlace guardado siga abriendo la que hoy tiene lo suyo
  var PESTANA_VIEJA = { personas: 'quien', claude: 'modelos' };
  /** La pestaña de un ancla (#pestana-x, #seccion-x o una tabla para mirar); null si no es de ninguna. */
  function pestanaDe(ancla) {
    var id = String(ancla || '').replace(/^#/, '');
    var hit = null;
    if (id.indexOf('pestana-') === 0 && PESTANA_VIEJA[id.slice(8)]) id = 'pestana-' + PESTANA_VIEJA[id.slice(8)];
    PESTANAS.forEach(function (p) { if (hit) return; if (id === 'pestana-' + p[0] || p[2].some(function (x) { return id === 'seccion-' + x; }) || p[3].indexOf(id) >= 0) hit = p[0]; });
    // una sección que esta pantalla no conoce va a la última pestaña, donde se muestra
    if (!hit && id.indexOf('seccion-') === 0 && S.secciones.some(function (s) { return 'seccion-' + s.id === id; })) hit = PESTANAS[PESTANAS.length - 1][0];
    return hit;
  }
  var REPO_DE = { operaciones: T('pantalla.elRepoDeOperaciones'), perfil: T('pantalla.elRepoDelEquipo') };
  function plano(s) { return PLANO[s.id] || { t: s.titulo, d: '', corto: s.titulo }; }
  function bloqueada(s) { return s.estado === 'no_reader' || s.estado === 'ilegible' || s.estado === 'no_configurado' || s.estado === 'bajando'; }
  /** El estado de una sección en una palabra: [clase, texto]. */
  function estadoDe(s) {
    if (s.estado === 'ilegible') return ['bad', T('pantalla.hayQueArreglarlaAMano')];
    if (s.estado === 'no_reader') return ['nm', T('pantalla.todaviaNoDisponible')];
    if (s.estado === 'no_configurado') return ['nm', s.falta ? T('pantalla.falta') + s.falta : T('pantalla.sinConfigurar')];
    if (s.estado === 'bajando') return ['nm', T('pantalla.bajandoElRepoDelEquipo')];
    if (s.soloLectura) return ['nm', T('pantalla.soloParaMirar')];
    var n = (S.problemas[s.id] || []).length;
    if (n) return ['warn', n + T('pantalla.paraCorregir')];
    // «al día» es lo que tiene main: lo propuesto en un pedido abierto todavía no lo está (decisión 4)
    if (S.pendientes[s.id]) return ['warn', T('pantalla.propuestoSinEntrar', { n: S.pendientes[s.id].numero })];
    if (S.textos[s.id]) return ['ok', T('pantalla.revisada')];
    if (s.estado === 'nuevo') return ['nm', T('pantalla.seCreaAlProponer')];
    if (s.id === 'personas' && s.extras && (s.extras.porConfirmar || []).length) return ['warn', s.extras.porConfirmar.length + T('pantalla.porConfirmar')];
    return ['ok', T('pantalla.alDia')];
  }
  // ── los mensajes de los lectores, en castellano llano: la ruta con nombres de la pantalla y sin claves del archivo ──
  var PALABRAS = {
    site: T('pantalla.elSitio'), maintainers: T('pantalla.quienMantieneElSitio'), mailbox: T('pantalla.dondeDejanSusCorridas'), provider: T('pantalla.servicio'), account: T('pantalla.cuenta'), container: T('pantalla.carpeta'), threads: T('pantalla.conversaciones2'), refresh_minutes: T('pantalla.cadaCuantoSeActualiza'), url: T('pantalla.direccion'),
    people: T('pantalla.palabraPersonas'), machines: T('pantalla.maquinas'), projects: T('pantalla.proyectos'), person: T('pantalla.persona'), reported_sha256: T('pantalla.correoInformado'), confirmed_by: T('pantalla.confirmadaPor'), confirmed_on: T('pantalla.confirmadaEl'), add: T('pantalla.suma'), remove: T('pantalla.saca'),
    owners: T('pantalla.palabraResponsables'), reviewers: T('pantalla.revisores'), default: T('pantalla.porDefecto'), by_project: T('pantalla.porProyecto'), dependencies: T('pantalla.dependencias'), watcher: T('pantalla.vigilante'),
    deployments: T('pantalla.palabraDespliegues'), products: T('pantalla.palabraProductos'), staging: T('pantalla.prueba'), production: T('pantalla.produccion'), pipeline: T('pantalla.pipeline'), stages: T('pantalla.pasos'), environment: T('pantalla.entorno'), workflow: T('pantalla.workflow'),
    work_items: T('pantalla.pedidosDeTrabajo'), type: T('pantalla.pedidosTipo'), fixed_fields: T('pantalla.pedidosCamposFijos'), by_severity: T('pantalla.pedidosPorGravedad'),
    notify: T('pantalla.avisoDiario2'), channel: T('pantalla.palabraCanal'), thresholds: T('pantalla.palabraUmbrales'), direction: T('pantalla.mejorSiEs'), ok_min: T('pantalla.verdeDesde'), ok_max: T('pantalla.verdeHasta'), bad_max: T('pantalla.rojoHasta'), bad_min: T('pantalla.rojoDesde'),
    merge_suites: T('pantalla.pruebasAlMergear2'), rule: T('pantalla.regla'), full_tests_pipeline: T('pantalla.pipelineDeLasPruebasCompletas'), models: T('pantalla.palabraModelos'), mandatory_ceiling: T('pantalla.techoObligatorio'), ceiling: T('pantalla.techo'), reviewer: T('pantalla.revisor'), reviewers_reloop: T('pantalla.revisoresDeLaSegundaVuelta'), adversarial: T('pantalla.paseAdversarial'), helpers: T('pantalla.ayudantes'), session: T('pantalla.sesion'), model: T('pantalla.modelo'), heavy: T('pantalla.pesado'), fable_question: T('pantalla.preguntaAntesDeUsarFable'), low: T('pantalla.liviano'), normal: T('pantalla.normal'), codex_reviewers: T('pantalla.losRevisoresEnCodex'),
    wait_notice: T('pantalla.avisoDeEspera2'), minutes: T('pantalla.minutos'), owner_minutes: T('pantalla.minutosAlDueno'), peer_owner_minutes: T('pantalla.minutosAlDuenoOtraSesion'), coverage: T('pantalla.coberturaDeLasPruebas2'), min_touched_lines_pct: T('pantalla.porcentajeMinimoDeLasLineas'), review: T('pantalla.vueltasDeRevisores2'), max_rounds: T('pantalla.topeDeVueltas'), context_notice: T('pantalla.avisoDeContexto2'), tokens: T('pantalla.tokens'), deep_review: T('pantalla.paseAdversarial'), weekly_review: T('pantalla.revisionSemanal'), budget_usd: T('pantalla.revisionSemanalTope'), 'weekly_review.max_chars': T('pantalla.revisionSemanalMaterial'), 'weekly_review.enabled': T('pantalla.revisionSemanalCampo'), 'wait_notice.enabled': T('pantalla.esperaEncendido'), estimates: T('pantalla.estimaciones2'), unit: T('pantalla.unidadDeLasEstimaciones2'), hours_per_day: T('pantalla.horasPorDia2'), hours_per_point: T('pantalla.horasPorPunto2'), blocking_prefixes: T('pantalla.prefijosDeSeguridadODatos'), public: T('pantalla.repoPublico'), profile: T('pantalla.repoDelEquipo'), operations: T('pantalla.repoDeOperaciones'), org: T('pantalla.organizacion'), project: T('pantalla.proyecto'), repo: T('pantalla.repo'), repos: T('pantalla.palabraRepos'), platform: T('pantalla.plataforma'),
    // las hojas de «Cómo contesta Claude» y «Cómo se actualizan»: con el nombre de su campo, también en un valor que se pisó
    style: T('pantalla.estilo'), language: T('pantalla.idioma'), max_chars: T('pantalla.largoMaximoDeProsaEn').split(' (')[0], apply: T('pantalla.comoSeAplica'),
    stack: T('pantalla.tecTuTecnologia2'), code_extensions: T('pantalla.tecTerminaciones'), test_runners: T('pantalla.tecHerramientasDePrueba'), rules: T('pantalla.tecReglas'), test_names: T('pantalla.tecEstiloDeNombres2'), screen_test: T('pantalla.tecPantallasConPrueba'), ui_language: T('pantalla.tecIdiomaDeLaApp2'), name: T('pantalla.tecNombre2'), detect: T('pantalla.tecArchivoQueLaDetecta2'), command: T('pantalla.tecComando2'), results: T('pantalla.tecReporte'), format: T('pantalla.tecFormato'), path: T('pantalla.tecRuta'),
    response: T('pantalla.comoContestaClaude2'), integrations: T('pantalla.palabraIntegraciones'), ado: 'Azure DevOps', update: T('pantalla.actualizacion2'), install: T('pantalla.instalacion2'), packs: T('pantalla.palabraPaquetes'), diferencias_declaradas: T('pantalla.diferenciasDeclaradas'), version: T('pantalla.version'),
  };
  /** La ruta de un problema con los nombres de la pantalla: «personas › máquinas › «mac-1»»; un número es la fila. */
  function rutaLlana(ruta) {
    if (!ruta) return '';
    // una hoja que se llama igual en dos claves se nombra con su ruta de dos partes (weekly_review.max_chars)
    var partes = String(ruta).split('.');
    // sólo las claves propias de la tabla: una clave que se llama como un método («constructor») no toma el heredado
    var de = function (k) { return Object.prototype.hasOwnProperty.call(PALABRAS, k) ? PALABRAS[k] : null; };
    return partes.map(function (p, i) { return /^\d+$/.test(p) ? T('pantalla.fila') + (Number(p) + 1) : (i && de(partes[i - 1] + '.' + p)) || de(p) || '«' + p + '»'; }).join(' › ');
  }
  // [patrón, frase]: los mensajes que nombran claves del archivo, dichos con las palabras de la pantalla
  var FRASES = [
    [/^clave desconocida( \(secciones válidas:.*)?$/, T('pantalla.elArnesNoConoceEste')],
    [/^falta$/, T('pantalla.faltaCompletarlo')],
    [/^tiene que ser (un objeto|una lista)\b.*$/, T('pantalla.estaEscritoConUnaForma')],
    [/^tiene que ser true o false.*$/, T('pantalla.tieneQueSerSiO')],
    [/^un techo sin «mandatory_ceiling: true» no limita nada$/, T('pantalla.unTechoQueNoEs')],
    [/^con techo obligatorio falta «ceiling»$/, T('pantalla.conElTechoObligatorioFalta')],
    [/^este repo ya tiene una entrada en merge_suites\.repos$/, T('pantalla.esteRepoYaEstaEn')],
    [/^tiene que traer rule o full_tests_pipeline.*$/, T('pantalla.tieneQueDecirLaRegla')],
    [/^(«[^»]*») está en add y en remove: va en una sola$/, T('pantalla.1EstaParaSumarY')],
    [/^tiene que declarar staging, production o los dos$/, T('pantalla.tieneQueTenerElPaso')],
    [/^sólo va en staging: (.*)$/, T('pantalla.soloVaEnElPaso')],
    [/^tiene que ser «ask» o «never»(.*)$/, T('pantalla.tieneQueSerPreguntarO')],
    [/^pasa el tope obligatorio \(([a-z]+)\)$/, T('pantalla.pasaElTopeObligatorio')],
  ];
  function mensajeLlano(m) {
    var t = String(m == null ? '' : m);
    for (var i = 0; i < FRASES.length; i++) if (FRASES[i][0].test(t)) return t.replace(FRASES[i][0], FRASES[i][1]);
    return t;
  }
  /** Los problemas o avisos de un lector, con el mensaje llano y la ruta con nombres (la ruta original queda para ubicarlos). */
  function llanos(lista) { return (lista || []).map(function (x) { var y = {}; Object.keys(x).forEach(function (k) { y[k] = x[k]; }); y.message = mensajeLlano(x.message); y.donde = rutaLlana(x.path); return y; }); }
  /** Un aviso con una frase llana arriba y el motivo exacto del arnés, plegado, abajo. */
  function aviso(clase, titulo, detalle) {
    var box = el('div', { class: 'msg ' + clase }, el('b', { text: titulo }));
    if (detalle) box.appendChild(el('details', { class: 'mas-info' }, el('summary', { text: T('pantalla.detalle') }), el('span', { text: detalle })));
    return box;
  }

  // lo que ya se dibujó junto a un campo: los editores de suites y modelos listan al final lo que quedó sin lugar
  var MOSTRADOS = [];
  function problemasEn(lista, p) { var r = (lista || []).filter(function (x) { return x.path === p; }); MOSTRADOS = MOSTRADOS.concat(r); return r; }
  function esObjeto(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  // los problemas de la clave que ningún campo mostró (una clave desconocida, un techo sin techo obligatorio, un repo
  // repetido) y el texto de la clave entera: sin eso, la sección diría «para corregir» sin decir qué ni dejar sacarlo
  function restoYTexto(s, d, pr, clave, titulo) {
    var box = el('div', { class: 'pila' });
    box.appendChild(el('details', { class: 'mas-info' }, el('summary', { text: T('pantalla.editarComoTexto') }), editorGenerico(s, d, pr, clave, titulo)));
    (pr || []).filter(function (x) { return !x.sinCampo && (x.path === clave || String(x.path).indexOf(clave + '.') === 0) && MOSTRADOS.indexOf(x) < 0; })
      .forEach(function (x) { box.appendChild(el('div', { class: 'err', text: x.donde + ': ' + x.message })); });
    return box;
  }
  // los campos numéricos: lo que es un número va como número; lo demás, tal cual, para que el lector diga «es "abc"»
  // (con Number, un texto daba NaN, el archivo escribía null y el aviso decía «es null» en vez de qué corregir)
  function numOTexto(v) { return /^\s*-?\d+(\.\d+)?\s*$/.test(v) ? Number(v) : v; }
  function campo(label, valor, onInput, p, problemas, attrs) {
    var mios = problemasEn(problemas, p);
    var input = el('input', Object.assign({ value: valor == null ? '' : String(valor), oninput: function (e) { onInput(e.target.value); }, 'data-path': p, 'aria-label': label }, attrs || {}));
    if (mios.length) input.setAttribute('class', 'bad');
    var box = el('div', { class: 'campo' }, label ? el('label', { text: label }) : null, input);
    mios.forEach(function (x) { box.appendChild(el('div', { class: 'err', text: x.message })); });
    return box;
  }
  /** Un valor que no se edita en su renglón, como texto y con los problemas de su ruta debajo. */
  function nombreFijo(texto, p, problemas) {
    var box = el('div', { class: 'campo' }, el('span', { class: 'nombre-fijo', text: texto }));
    problemasEn(problemas, p).forEach(function (x) { box.appendChild(el('div', { class: 'err', text: x.message })); });
    return box;
  }
  function quitar(onclick) { return el('button', { class: 'sec', type: 'button', text: '✕', title: T('pantalla.quitar'), 'aria-label': T('pantalla.quitar'), onclick: onclick }); }
  // «vacio»: qué dice la lista sin nada (de fábrica, «Nadie todavía»)
  function listaDeTextos(titulo, ayuda, lista, set, p, problemas, nombre, agregar, vacio) {
    var box = el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: titulo }), ayuda ? el('p', { class: 'sub-d', text: ayuda }) : null);
    if (!(lista || []).length) box.appendChild(el('p', { class: 'muted', text: vacio || T('pantalla.nadieTodavia') }));
    (lista || []).forEach(function (v, i) {
      box.appendChild(el('div', { class: 'fila quitar' }, campo('', v, function (nv) { lista[i] = nv; set(lista); }, p + '.' + i, problemas, { placeholder: nombre }), quitar(function () { lista.splice(i, 1); set(lista); render(); })));
    });
    box.appendChild(el('button', { class: 'mas', type: 'button', text: '+ ' + (agregar || T('pantalla.agregar')), onclick: function () { lista.push(''); set(lista); render(); } }));
    problemasEn(problemas, p).forEach(function (x) { box.appendChild(el('div', { class: 'err', text: x.message })); });
    return box;
  }
  function repoFila(titulo, ayuda, repo, set, p, problemas) {
    // sin plataforma declarada no se muestra ninguna: la pantalla no adivina Azure ni GitHub
    var r = repo || { platform: '', org: '', project: '', repo: '' };
    var plat = el('select', { 'data-path': p + '.platform', 'aria-label': T('pantalla.donde'), onchange: function (e) { var v = e.target.value; var nr = { platform: v, org: r.org || '', repo: r.repo || '' }; if (v === 'azure') nr.project = r.project || ''; set(nr); render(); } },
      el('option', { value: '', text: T('pantalla.elegiDondeVive') }), el('option', { value: 'azure', text: 'Azure DevOps' }), el('option', { value: 'github', text: T('pantalla.github') }));
    plat.value = r.platform === 'github' || r.platform === 'azure' ? r.platform : '';
    var upd = function (k) { return function (v) { r[k] = v; set(r); }; };
    return el('div', { class: 'fila repo' }, el('div', { class: 'k', text: titulo }, el('small', { text: ayuda })), el('div', { class: 'campo' }, el('label', { text: T('pantalla.donde') }), plat),
      campo(T('pantalla.organizacion2'), r.org, upd('org'), p + '.org', problemas), r.platform === 'github' ? campo(T('pantalla.proyecto2'), '', function () {}, p + '.project', problemas, { disabled: 'disabled', placeholder: T('pantalla.noAplicaEnGithub') }) : campo(T('pantalla.proyecto2'), r.project, upd('project'), p + '.project', problemas), campo(T('pantalla.repo2'), r.repo, upd('repo'), p + '.repo', problemas));
  }

  // ── los editores por sección ──
  var REPO_SLOTS = [['public', T('pantalla.elArnes'), T('pantalla.elQueSeInstala')], ['profile', T('pantalla.elDelEquipo'), T('pantalla.llegaACadaMaquina')], ['operations', T('pantalla.operaciones'), T('pantalla.loDeLaNocheNo')], ['maintainers', T('pantalla.mantenimiento'), T('pantalla.opcional')]];
  function editorRepos(s, d, pr) {
    var box = el('div', {});
    REPO_SLOTS.forEach(function (par) { var k = par[0]; if (k === 'maintainers' && !d[k]) { box.appendChild(el('button', { class: 'mas', type: 'button', text: T('pantalla.agregarElRepoDeMantenimiento'), onclick: function () { d[k] = { platform: '', org: '', project: '', repo: '' }; render(); } })); return; } box.appendChild(repoFila(par[1], par[2], d[k], function (v) { d[k] = v; }, k, pr)); });
    return box;
  }
  function editorResponsables(s, d, pr) {
    d.owners = d.owners || { default: '' }; d.reviewers = d.reviewers || {};
    var box = el('div', { class: 'pila' }, campo(T('pantalla.responsablePorDefectoSuUsuario'), d.owners.default, function (v) { d.owners.default = v; }, 'owners.default', pr));
    var byp = d.owners.by_project || {};
    var sub = el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.responsablePorProyecto') }), el('p', { class: 'sub-d', text: T('pantalla.opcionalUnProyectoQueNo') }));
    // el nombre del proyecto no se edita: se ve como texto, no como un campo apagado que no se lee
    Object.keys(byp).forEach(function (name) { sub.appendChild(el('div', { class: 'fila quitar3' }, nombreFijo(name, 'owners.by_project', pr), campo('', byp[name], function (v) { byp[name] = v; }, 'owners.by_project.' + name, pr, { placeholder: T('pantalla.usuario') }), quitar(function () { delete byp[name]; if (!Object.keys(byp).length) delete d.owners.by_project; render(); }))); });
    var np = el('input', { placeholder: T('pantalla.nombreDelProyecto'), 'aria-label': T('pantalla.proyectoNuevo') });
    sub.appendChild(el('div', { class: 'fila quitar' }, np, el('button', { class: 'sec', type: 'button', text: T('pantalla.agregarProyecto'), onclick: function () { var v = np.value.trim(); if (!v) return; d.owners.by_project = d.owners.by_project || {}; d.owners.by_project[v] = ''; render(); } })));
    box.appendChild(sub);
    box.appendChild(listaDeTextos(T('pantalla.revisanLosPedidosDeDependencias'), T('pantalla.revisanDependenciasAyuda'), d.reviewers.dependencies = d.reviewers.dependencies || [], function (l) { d.reviewers.dependencies = l; }, 'reviewers.dependencies', pr, T('pantalla.usuario'), T('pantalla.agregarPersona'), T('pantalla.nadieVaAlResponsable')));
    box.appendChild(listaDeTextos(T('pantalla.revisanLosHallazgosDelVigilante'), T('pantalla.revisanVigilanteAyuda'), d.reviewers.watcher = d.reviewers.watcher || [], function (l) { d.reviewers.watcher = l; }, 'reviewers.watcher', pr, T('pantalla.usuario'), T('pantalla.agregarPersona'), T('pantalla.nadieVaAlResponsable')));
    return box;
  }
  // quién entra al sitio y con qué rol: una tabla con un renglón por persona: el rol, sus
  // correos como etiquetas con su ✕ y un + para sumar otro, y el ✕ que quita a la persona. Sólo cambia cómo se ve: cada
  // entrada sigue siendo { role, emails[] }
  var CORREO_A_ENFOCAR = null;
  // «Invitar a alguien»: lo escrito, si está mandando y la respuesta del sitio; y la de cada «Revocar»
  var INVITAR = { correo: '', productos: '', enviando: false, nota: null };
  var REVOCADOS = {};
  // lo escrito en un campo; el documento de las pruebas sólo tiene el atributo
  function textoDelCampo(c) { return c.value !== undefined && c.value !== null ? c.value : (c.attrs ? c.attrs.value : ''); }
  /** El alta de alguien de afuera del directorio, como pedido: la invitación sale cuando el pedido se aprueba. */
  function bloqueInvitar(inv) {
    var caja = el('div', { class: 'sub invitar' }, el('p', { class: 'sub-t', text: T('pantalla.invitarAlguien') }));
    if (!inv.boton) { caja.appendChild(el('p', { class: 'sub-d', text: inv.texto || '' })); return caja; }
    if (inv.permiso && !inv.permiso.ok) {
      var falta = aviso('warn', T('pantalla.faltaPermisoInvitar'), inv.permiso.texto || '');
      if (inv.permiso.comando) falta.appendChild(el('pre', { text: inv.permiso.comando }));
      caja.appendChild(falta);
      return caja;
    }
    caja.appendChild(el('p', { class: 'sub-d', text: T('pantalla.invitarAyuda') }));
    var correo = el('input', { type: 'email', value: INVITAR.correo, placeholder: T('pantalla.correo'), 'aria-label': T('pantalla.correoAInvitar'), oninput: function (ev) { INVITAR.correo = ev.target.value; } });
    var productos = el('input', { class: 'productos', value: INVITAR.productos, placeholder: T('pantalla.productosSeparados'), 'aria-label': T('pantalla.productosDeLaPersona'), oninput: function (ev) { INVITAR.productos = ev.target.value; } });
    var boton = botonQueTrabaja('invitar', T('pantalla.invitando'), { text: T('pantalla.invitar') }, function () { return invitar(textoDelCampo(correo), textoDelCampo(productos)); }, { muestraSuError: true });
    caja.appendChild(el('div', { class: 'bar' }, correo, productos, boton));
    var n = INVITAR.nota;
    if (n) {
      var nota = el('div', { class: 'msg ' + (n.ok ? 'ok' : 'bad'), role: 'status' }, el('b', { text: n.text || '' }));
      if (n.enlace) nota.appendChild(el('a', { href: n.enlace, text: T('pantalla.verElPedidoDeCambio') }));
      if (n.aviso) nota.appendChild(el('p', { text: n.aviso }));
      if (n.comando) nota.appendChild(el('pre', { text: n.comando }));
      caja.appendChild(nota);
    }
    return caja;
  }
  function invitar(correo, productos) {
    if (INVITAR.enviando) return Promise.resolve(null);
    INVITAR.correo = correo; INVITAR.productos = productos; INVITAR.enviando = true; INVITAR.nota = null; render();
    var lista = String(productos || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    return api('/invitar', { correo: correo, productos: lista, marca: nuevaMarca() }).then(function (r) {
      INVITAR.enviando = false;
      INVITAR.nota = { ok: !!r.ok, text: r.ok ? r.message : (mensajeLlano(r.message) || T('pantalla.hayQueCorregirLoMarcado')), enlace: r.enlace || null, aviso: r.aviso || null, comando: r.comando || null };
      if (r.ok) { INVITAR.correo = ''; INVITAR.productos = ''; }
      render();
    });
  }
  function revocar(correo) {
    if (REVOCADOS[correo] && REVOCADOS[correo].enviando) return Promise.resolve(null);
    REVOCADOS[correo] = { enviando: true }; render();
    return api('/revocar', { correo: correo, marca: nuevaMarca() }).then(function (r) {
      REVOCADOS[correo] = { ok: !!r.ok, text: r.ok ? r.message : (mensajeLlano(r.message) || T('pantalla.hayQueCorregirLoMarcado')), enlace: r.enlace || null, portal: r.portal || null };
      render();
    });
  }
  /** Al lado de un correo invitado: su estado, «Revocar» y lo que contestó el sitio. */
  function estadoDeInvitado(correo, inv) {
    var e = inv && inv.estados ? inv.estados[String(correo).trim().toLowerCase()] : null;
    if (!e) return null;
    var caja = el('span', { class: 'invitado', 'data-estado': e.estado }, el('span', { class: 'dato', text: e.texto }));
    var rv = REVOCADOS[String(correo).trim().toLowerCase()];
    var clave = String(correo).trim().toLowerCase();
    if (!rv || rv.enviando) caja.appendChild(botonQueTrabaja('revocar:' + clave, T('pantalla.proponiendoBoton'), { class: 'sec', text: T('pantalla.revocar'), title: T('pantalla.revocar') + ' ' + correo }, function () { return revocar(clave); }, { muestraSuError: true }));
    else {
      var nota = el('span', { class: 'msg ' + (rv.ok ? 'ok' : 'bad'), role: 'status' }, el('b', { text: rv.text }));
      if (rv.enlace) nota.appendChild(el('a', { href: rv.enlace, text: T('pantalla.verElPedidoDeCambio') }));
      if (rv.portal) nota.appendChild(el('a', { href: rv.portal, text: T('pantalla.verEnElPortal') }));
      caja.appendChild(nota);
    }
    return caja;
  }
  function editorAcceso(site, pr, ex) {
    var box = el('div', { class: 'pila' });
    if (ex.inicioDeSesion) box.appendChild(el('p', { class: 'sub-d', text: T('pantalla.conQueSeEntra') + ex.inicioDeSesion.texto + T('pantalla.estoSeCambiaEnLa') }));
    if (ex.migracion) box.appendChild(aviso('warn', T('pantalla.laListaTodaviaNoEsta'), ex.migracion));
    box.appendChild(el('p', { class: 'sub-d', text: T('pantalla.nadieEntraSiNoEsta') }));
    if (ex.invitaciones) box.appendChild(bloqueInvitar(ex.invitaciones));
    var acc = site.access = site.access || [];
    var tabla = el('div', { class: 'personas', role: 'table', 'aria-label': T('pantalla.lasPersonas') },
      el('div', { class: 'h', role: 'row' }, el('span', { role: 'columnheader', text: T('pantalla.rol') }), el('span', { role: 'columnheader', text: T('pantalla.correos') }), el('span', { role: 'columnheader' })));
    acc.forEach(function (e, i) {
      var p = 'site.access.' + i;
      // todo problema de la persona va en su renglón, también el de una clave que la tabla no dibuja
      var mios = (pr || []).filter(function (x) { return x.path === p || String(x.path).indexOf(p + '.') === 0; });
      MOSTRADOS = MOSTRADOS.concat(mios);
      var quitarPersona = el('div', { class: 'acc', role: 'cell' }, el('button', { class: 'quitar-persona', type: 'button', text: '✕', title: T('pantalla.quitarPersona'), 'aria-label': T('pantalla.quitarPersona'), onclick: function () { acc.splice(i, 1); render(); } }));
      var conAvisos = function (fila, propios) {
        var errores = el('div', { class: 'err-fila', role: 'cell' });
        propios.forEach(function (texto) { errores.appendChild(el('div', { class: 'err', text: texto })); });
        fila.appendChild(errores);
      };
      // una entrada que no es una persona se ve con su aviso y se puede quitar: dibujarla no la cambia
      if (!esObjeto(e)) {
        var rara = el('div', { class: 'persona con-error', role: 'row' }, el('div', { class: 'rol', role: 'cell' }), el('div', { class: 'correos', role: 'cell' }, el('span', { class: 'muted', text: JSON.stringify(e) })), quitarPersona);
        conAvisos(rara, [T('pantalla.entradaNoEsPersona')].concat(mios.map(function (x) { return x.message; })));
        tabla.appendChild(rara);
        return;
      }
      if (e.emails == null) e.emails = [];
      var con = function (ruta) { return mios.some(function (x) { return x.path === ruta; }); };
      var fila = el('div', { class: 'persona' + (mios.length || !Array.isArray(e.emails) ? ' con-error' : ''), role: 'row' });
      var rol = el('select', { 'aria-label': T('pantalla.rol'), 'data-path': p + '.role', class: con(p + '.role') ? 'bad' : undefined, onchange: function (ev) { e.role = ev.target.value; } },
        el('option', { value: 'maintainer', text: T('pantalla.mantieneElSitio') }), el('option', { value: 'dev', text: T('pantalla.dev') }));
      rol.value = e.role == null ? '' : String(e.role);
      fila.appendChild(el('div', { class: 'rol', role: 'cell' }, rol));
      var correos = el('div', { class: 'correos', role: 'cell' });
      // correos que no son una lista: se muestran tal cual, con su aviso; el + los reemplaza por una lista nueva
      if (!Array.isArray(e.emails)) correos.appendChild(el('span', { class: 'muted', text: JSON.stringify(e.emails) }));
      (Array.isArray(e.emails) ? e.emails : []).forEach(function (m, j) {
        var ruta = p + '.emails.' + j;
        if (m === '') {
          // el correo recién sumado: se guarda al tipear, sin redibujar (así no se pierde el clic en «Revisar cambios»)
          var nuevo = el('input', { class: 'nuevo' + (con(ruta) ? ' bad' : ''), type: 'email', value: '', placeholder: T('pantalla.correo'), 'aria-label': T('pantalla.agregarCorreoUno'), 'data-path': ruta,
            oninput: function (ev) { e.emails[j] = ev.target.value; },
            onkeydown: function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); CORREO_A_ENFOCAR = null; render(); } } });
          correos.appendChild(nuevo);
          if (CORREO_A_ENFOCAR === ruta) { CORREO_A_ENFOCAR = null; setTimeout(function () { if (nuevo.focus) nuevo.focus(); }, 0); }
          return;
        }
        correos.appendChild(el('span', { class: 'correo' + (con(ruta) ? ' bad' : ''), title: m, 'data-path': ruta }, el('span', { text: m }),
          el('button', { class: 'chip-x', type: 'button', text: '✕', title: T('pantalla.quitarCorreo') + ' ' + m, 'aria-label': T('pantalla.quitarCorreo') + ' ' + m, onclick: function () { e.emails.splice(j, 1); render(); } })));
        var invitado = estadoDeInvitado(m, ex.invitaciones);
        if (invitado) correos.appendChild(invitado);
      });
      correos.appendChild(el('button', { class: 'sumar', type: 'button', text: '+', title: T('pantalla.agregarCorreoUno'), 'aria-label': T('pantalla.agregarCorreoUno'), onclick: function () { if (!Array.isArray(e.emails)) e.emails = []; e.emails.push(''); CORREO_A_ENFOCAR = p + '.emails.' + (e.emails.length - 1); render(); } }));
      fila.appendChild(correos);
      fila.appendChild(quitarPersona);
      var avisos = Array.isArray(e.emails) ? [] : [T('pantalla.correosNoSonLista')];
      mios.forEach(function (x) {
        // con su correo adelante, salvo que el mensaje ya lo nombre (el del servidor: «x» no es un correo)
        var j = /\.emails\.(\d+)$/.exec(String(x.path));
        var escrito = j && Array.isArray(e.emails) ? e.emails[j[1]] : null;
        var nombra = typeof escrito === 'string' && escrito !== '' && String(x.message).indexOf(escrito) >= 0;
        avisos.push((j && Array.isArray(e.emails) && !nombra ? (escrito || T('pantalla.correo')) + ': ' : '') + x.message);
      });
      if (avisos.length) conAvisos(fila, avisos);
      tabla.appendChild(fila);
    });
    if (acc.length) box.appendChild(tabla);
    else box.appendChild(el('p', { class: 'muted', text: T('pantalla.nadieTodavia') }));
    box.appendChild(el('button', { class: 'mas', type: 'button', text: T('pantalla.agregarPersona2'), onclick: function () { acc.push({ role: 'dev', emails: [''] }); CORREO_A_ENFOCAR = 'site.access.' + (acc.length - 1) + '.emails.0'; render(); } }));
    problemasEn(pr, 'site.access').forEach(function (x) { box.appendChild(el('div', { class: 'err', text: x.message })); });
    return box;
  }
  function editorSitio(s, d, pr) {
    d.site = d.site || {};
    var site = d.site;
    var ex = s.extras || {};
    var lista = el('div', { class: 'pila' });
    if (ex.conAcceso) { delete site.maintainers; lista.appendChild(editorAcceso(site, pr, ex)); }
    else {
      var mant = listaDeTextos(T('pantalla.lasPersonas'), null, site.maintainers = site.maintainers || [], function (l) { site.maintainers = l; }, 'site.maintainers', pr, T('pantalla.correo'), T('pantalla.agregarPersona'));
      mant.setAttribute('class', 'pila');
      lista.appendChild(mant);
    }
    var refresco = el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.cadaCuantoSeActualizaEl') }), el('p', { class: 'sub-d', text: T('pantalla.queReleeElSitio') }), campo(T('pantalla.minutosEntre5Y120'), site.refresh_minutes, function (v) { site.refresh_minutes = v === '' ? undefined : numOTexto(v); }, 'site.refresh_minutes', pr, { inputmode: 'numeric' }), el('p', { class: 'sub-d', text: T('pantalla.siNoLoDeclarasQuinceMinutos') }));
    // sin valor escrito vale el de fábrica: elegirlo saca la clave, no la escribe
    lista.appendChild(el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.quienVeLasOficinas') }),
      selector(T('pantalla.oficinasLasVen'), (site.offices && site.offices.visibility) || 'maintainers', [['maintainers', T('pantalla.oficinasMantiene')], ['everyone', T('pantalla.oficinasTodos')]], function (v) {
        if (v === 'maintainers') delete site.offices; else site.offices = { visibility: v };
      }, 'site.offices.visibility', pr)));
    // lo que no hace falta tocar: plegado, con su motivo en el título
    var avanzado = el('details', { class: 'mas-info avanzado' }, el('summary', { text: T('pantalla.avanzadoNoHaceFalta') }));
    lista.appendChild(avanzado);
    avanzado.appendChild(refresco);
    // la dirección del sitio se edita en un solo lugar, «La dirección del sitio en cada máquina» (el perfil): la de
    // operations.json queda de respaldo para la noche y no se ofrece acá (decisión 3)
    var mb = site.mailbox || {};
    var buzon = el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.dondeDejanSusCorridasLas') }), el('p', { class: 'sub-d', text: T('pantalla.lasContrasenasNoVanAca') }));
    var f = el('div', { class: 'fila' });
    var servicios = (s.extras && s.extras.servicios) || null;
    // el nombre y los campos de cada servicio vienen del lector (los de un conector, de su manifiesto); sin ellos, Azure
    var SERVICIO = Object.assign({ 'azure-blob': 'Azure Blob Storage' }, (s.extras && s.extras.nombres) || {});
    var CAMPOS = Object.assign({ 'azure-blob': ['account', 'container'] }, (s.extras && s.extras.campos) || {});
    var ETIQUETA = { account: T('pantalla.cuenta2'), container: T('pantalla.carpeta2'), bucket: T('pantalla.bucket') };
    // los campos del servicio guardado; al elegir otro, se dibujan los del nuevo
    var camposDe = el('div', { class: 'fila' });
    var dibujarCampos = function (servicio) {
      while (camposDe.firstChild) camposDe.removeChild(camposDe.firstChild);
      (CAMPOS[servicio] || CAMPOS['azure-blob']).forEach(function (k) {
        camposDe.appendChild(campo(ETIQUETA[k] || k, mb[k], function (v) { site.mailbox = site.mailbox || {}; site.mailbox[k] = v; }, 'site.mailbox.' + k, pr));
      });
    };
    var ponerServicio = function (v) {
      site.mailbox = site.mailbox || {};
      if (v === '') delete site.mailbox.provider; else site.mailbox.provider = v;
      // los campos de otro servicio no quedan en el buzón: serían claves que el nuevo no conoce
      var suyos = CAMPOS[v] || CAMPOS['azure-blob'];
      Object.keys(CAMPOS).forEach(function (x) { CAMPOS[x].forEach(function (k) { if (suyos.indexOf(k) < 0) delete site.mailbox[k]; }); });
      dibujarCampos(v);
    };
    if (servicios) f.appendChild(selector(T('pantalla.servicio2'), mb.provider, [['', T('pantalla.elegiElServicio')]].concat(servicios.map(function (x) { return [x, SERVICIO[x] || x]; })), ponerServicio, 'site.mailbox.provider', pr));
    else f.appendChild(campo(T('pantalla.servicio2'), mb.provider, function (v) { site.mailbox = site.mailbox || {}; site.mailbox.provider = v; }, 'site.mailbox.provider', pr));
    f.appendChild(camposDe);
    dibujarCampos(mb.provider);
    buzon.appendChild(f);
    avanzado.appendChild(buzon);
    if (s.avisoLista) lista.appendChild(el('div', { class: 'aviso', text: s.avisoLista }));
    return lista;
  }
  // el canal del resumen de la mañana: un selector y, para el correo, remitente y destinatarios. El destino (el chat,
  // la dirección del canal, la contraseña del correo) es un secreto y nunca se pide acá
  function editorCanal(s, d, pr) {
    var n = esObjeto(d.notify) ? d.notify : {};
    var canal = n.channel || (n.mail_from !== undefined || n.mail_to !== undefined ? 'mail' : '');
    var box = el('div', { class: 'pila' }, selector(T('pantalla.porDondeLlegaElResumen'), canal, [['', T('pantalla.canalNinguno')], ['telegram', 'Telegram'], ['slack', 'Slack'], ['teams', 'Teams'], ['mail', T('pantalla.canalCorreo')]], function (v) {
      if (!v) { delete d.notify; render(); return; }
      var m = esObjeto(d.notify) ? d.notify : {};
      d.notify = v === 'mail' ? { channel: 'mail', mail_from: m.mail_from, mail_to: m.mail_to } : { channel: v };
      if (d.notify.mail_from === undefined) delete d.notify.mail_from;
      if (d.notify.mail_to === undefined) delete d.notify.mail_to;
      render();
    }, 'notify.channel', pr));
    if (canal === 'mail') {
      var poner = function (k) { return function (v) { v = String(v).trim(); if (!esObjeto(d.notify)) d.notify = { channel: 'mail' }; if (v) d.notify[k] = v; else delete d.notify[k]; }; };
      box.appendChild(el('div', { class: 'fila' },
        campo(T('pantalla.correoRemitente'), n.mail_from, poner('mail_from'), 'notify.mail_from', pr, { type: 'email', placeholder: 'avisos@acme.example' }),
        campo(T('pantalla.correoDestinatarios'), n.mail_to, poner('mail_to'), 'notify.mail_to', pr, { placeholder: 'ana@acme.example, beto@acme.example' })));
    }
    box.appendChild(el('p', { class: 'muted', text: canal ? T('pantalla.canalElDestinoNoVaAca') : T('pantalla.canalSinNadaNoLlega') }));
    box.appendChild(restoYTexto(s, d, pr, 'notify', T('pantalla.elCanalComoTexto')));
    return box;
  }
  function editorGenerico(s, d, pr, clave, titulo) {
    // una sección sin formulario propio: se edita como texto de esa parte
    var ta = el('textarea', { rows: '8', spellcheck: 'false', 'aria-label': titulo, 'data-path': clave, oninput: function (e) { try { d[clave] = JSON.parse(e.target.value); S.notas[s.id] = null; } catch (err) { S.notas[s.id] = { ok: false, text: T('pantalla.elTextoNoEstaBien') + err.message }; } } });
    ta.value = JSON.stringify(d[clave] === undefined ? {} : d[clave], null, 2);
    var box = el('div', { class: 'pila' }, ta);
    // el editor de texto largo del sitio: «Ver qué cambió» contra el texto con que se abrió la sección (no contra el
    // borrador con que se vuelve a dibujar), sin vista previa (es JSON)
    var abierto = s.id + '\u0000' + clave;
    if (!Object.prototype.hasOwnProperty.call(S.abiertos, abierto)) S.abiertos[abierto] = ta.value;
    if (typeof window !== 'undefined' && window && window.LongTextEditor) window.LongTextEditor.montar(ta, { vistaPrevia: false, queCambio: true, original: S.abiertos[abierto], textos: {
      escribir: T('pantalla.lte.escribir'), vistaPrevia: T('pantalla.lte.vistaPrevia'), buscar: T('pantalla.lte.buscar'), buscarQue: T('pantalla.lte.buscarQue'),
      siguiente: T('pantalla.lte.siguiente'), unaVez: T('pantalla.lte.unaVez'), vecesN: T('pantalla.lte.vecesN'), queCambio: T('pantalla.lte.queCambio'),
      sinCambios: T('pantalla.lte.sinCambios'), ampliar: T('pantalla.lte.ampliar'), volver: T('pantalla.lte.volver') } });
    problemasEn(pr, clave).forEach(function (x) { box.appendChild(el('div', { class: 'err', text: x.message })); });
    return box;
  }
  // cada entrada con el nombre de sus pasos tal como los muestra el pipeline; el identificador, si no se sabe el nombre
  function textoDeEntradas(lista) {
    return (lista || []).map(function (e) {
      if (!e || typeof e !== 'object') return String(e);
      if (e.environment) return e.environment + (e.repo ? ' (' + e.repo + ')' : '');
      var nombres = pasosDe(e.pipeline);
      var pipe = e.pipeline ? String(e.pipeline).replace(/^[^/]+\//, '') : '';
      return (e.stages || []).map(function (id) { return nombres[id] || id; }).join(', ') + (pipe ? T('pantalla.pipeline2') + pipe + ')' : '');
    }).join(' · ') || '—';
  }
  // «Agregar un producto» de Despliegues: lo escrito y la última respuesta de «Ver sus pasos» (pasos)
  var DESPLIEGUE = { producto: '', pipeline: '', nombre: '', pasos: null };
  function editorDespliegues(s, d, pr) {
    var box = el('div', { class: 'pila' });
    var prods = d.deployments && d.deployments.products && typeof d.deployments.products === 'object' ? d.deployments.products : {};
    var nombres = Object.keys(prods).filter(function (k) { return k.indexOf('__') !== 0; });
    if (!nombres.length) box.appendChild(el('p', { class: 'muted', text: T('pantalla.ningunProductoTodavia') }));
    nombres.forEach(function (n) {
      var p = prods[n] || {};
      box.appendChild(el('div', { class: 'despliegue' }, el('div', {}, el('div', { class: 'lab', text: T('pantalla.producto') }), el('div', { class: 'prod', text: n })),
        el('div', {}, el('div', { class: 'lab', text: T('pantalla.prueba2') }), el('div', { text: textoDeEntradas(p.staging) })),
        el('div', {}, el('div', { class: 'lab', text: T('pantalla.produccion2') }), el('div', { text: textoDeEntradas(p.production) }))));
    });
    // lo escrito y lo que contestó «Ver sus pasos» viven en DESPLIEGUE: la pantalla se vuelve a dibujar mientras pregunta
    var producto = el('input', { value: DESPLIEGUE.producto || undefined, placeholder: T('pantalla.nombreDelProducto'), 'aria-label': T('pantalla.producto'), oninput: function (e) { DESPLIEGUE.producto = e.target.value; } });
    var sel = el('input', { value: DESPLIEGUE.pipeline || undefined, placeholder: T('pantalla.numeroDelPipelineODueno'), 'aria-label': T('pantalla.pipeline3'), oninput: function (e) { DESPLIEGUE.pipeline = e.target.value; } });
    var nombrePipeline = el('input', { value: DESPLIEGUE.nombre || undefined, placeholder: T('pantalla.proyectoNombreDelPipeline', { plataforma: 'Azure' }), 'aria-label': T('pantalla.nombreDelPipeline'), oninput: function (e) { DESPLIEGUE.nombre = e.target.value; } });
    var nota = el('div', {});
    // el producto puede vivir en otro proyecto que el de operaciones: el campo arranca en el de operaciones y, al
    // cambiarlo, la lista trae los pipelines de ese proyecto. Con la lista, el pipeline se elige por su nombre y completa
    // los dos campos de abajo
    var ex = s.extras || {};
    var proyecto = S.proyectoDelProducto || ex.proyecto || '';
    var campoProyecto = ex.plataforma === 'azure' ? el('div', { class: 'campo' }, el('label', { text: T('pantalla.proyectoDelProducto') }), el('input', { value: proyecto, 'aria-label': T('pantalla.proyectoDelProducto'), 'data-path': 'deployments.proyectoDelProducto', onchange: function (e) {
      S.proyectoDelProducto = String(e.target.value).trim();
      render();
    } })) : null;
    var lista = ex.plataforma === 'azure' ? listaDePipelines(pipelinesDe(ex.org, proyecto)) : null;
    var eleccion = lista ? selector(T('pantalla.pipeline3'), '', [['', T('pantalla.elegiElPipeline')]].concat(lista.map(function (x) { return [String(x.id), x.nombre]; })), function (v) {
      var x = lista.filter(function (y) { return String(y.id) === v; })[0];
      sel.value = x ? proyecto + '/' + x.id : ''; nombrePipeline.value = x ? proyecto + '/' + x.nombre : '';
      DESPLIEGUE.pipeline = sel.value; DESPLIEGUE.nombre = nombrePipeline.value;
    }, 'deployments.pipeline', pr) : null;
    var verPasos = botonQueTrabaja('pasos:' + s.id, T('pantalla.abriendo'), { class: 'sec', text: T('pantalla.verSusPasos') }, function () {
      DESPLIEGUE.producto = valorDe(producto); DESPLIEGUE.pipeline = valorDe(sel); DESPLIEGUE.nombre = valorDe(nombrePipeline);
      return api('/stages', { pipeline: DESPLIEGUE.pipeline }).then(function (r) { DESPLIEGUE.pasos = r; return r; });
    }, { muestraSuError: true });
    var vistos = DESPLIEGUE.pasos;
    if (vistos && !vistos.ok) nota.appendChild(el('div', { class: 'err', text: vistos.message }));
    else if (vistos) {
      var ul = el('ul', { class: 'renglones' });
      (vistos.propuestos || []).forEach(function (st) { ul.appendChild(el('li', {}, el('span', { class: 'quien', text: st.nombre || st.identificador }), el('span', { class: 'dato', text: st.nombre ? st.identificador : '' }), el('span', { class: 'acc' }, el('button', { class: 'sec', type: 'button', text: T('pantalla.esLaPrueba'), onclick: function () { confirmarStage(d, valorDe(producto), valorDe(sel), valorDe(nombrePipeline), 'staging', st.identificador); } }), el('button', { class: 'sec', type: 'button', text: T('pantalla.esProduccion'), onclick: function () { confirmarStage(d, valorDe(producto), valorDe(sel), valorDe(nombrePipeline), 'production', st.identificador); } })))); });
      nota.appendChild(el('p', { class: 'muted', text: T('pantalla.nadaSeGuardaHastaQue') }));
      nota.appendChild(ul);
    }
    var agregar = el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.agregarUnProducto') }), el('p', { class: 'sub-d', text: T('pantalla.elegisElPipelineYEl') }),
      campoProyecto,
      eleccion,
      el('div', { class: 'fila' }, producto, lista ? el('details', { class: 'mas-info' }, el('summary', { text: T('pantalla.escribirloAMano') }), sel, nombrePipeline) : sel, lista ? null : nombrePipeline, verPasos), nota);
    box.appendChild(agregar);
    box.appendChild(el('details', { class: 'mas-info' }, el('summary', { text: T('pantalla.editarComoTexto') }), editorGenerico(s, d, pr, 'deployments', T('pantalla.desplieguesComoTexto'))));
    return box;
  }
  // confirmar un stage arma la entrada en la forma del lector de la 2.22: Azure { pipeline, stages: [id] }; GitHub { repo, environment }
  function confirmarStage(d, producto, pipeline, nombre, lado, id) {
    if (!producto) return;
    d.deployments = d.deployments || {}; var esGithub = /\//.test(pipeline) && !/^\d+$/.test(pipeline);
    d.deployments.provider = d.deployments.provider || (esGithub ? 'github' : 'azure');
    var prods = d.deployments.products = d.deployments.products || {}; var p = prods[producto] = prods[producto] || {}; var lista = p[lado] = p[lado] || [];
    if (esGithub) lista.push({ repo: pipeline, environment: id });
    else { var ent = lista.filter(function (e) { return e.pipeline === nombre; })[0]; if (ent) { if (ent.stages.indexOf(id) < 0) ent.stages.push(id); } else lista.push({ pipeline: nombre, stages: [id] }); }
    render();
  }
  // lo escrito en un campo; el documento de las pruebas sólo tiene el atributo
  function valorDe(campo) { return campo.value !== undefined && campo.value !== null ? campo.value : (campo.attrs ? campo.attrs.value : ''); }
  /** «Confirmar» de una máquina: revisa y, si está bien, deja en su renglón la confirmación del pedido. */
  function confirmarMaquina(s, d, maquina, persona) {
    if (S.proponiendo[s.id]) return;
    S.fila = { maquina: maquina, persona: String(persona || '') };
    S.notas[s.id] = null;
    return revisarSeccion(s, { accion: 'confirm', maquina: maquina, person: persona, people: d.people }).then(function (r) {
      if (!r || !r.ok || !S.fila || S.fila.maquina !== maquina) return;
      S.marcas[s.id] = nuevaMarca();
      S.notas[s.id] = { confirmar: true, ok: true, text: T('pantalla.estoAbreUnPedidoMaquina', { maquina: maquina, persona: String(persona || '').trim().toLowerCase() }) };
      render();
    });
  }
  /** «No es del equipo», «Ocultar» y «Mostrar» de una máquina: revisa y deja en su renglón el pedido, como «Confirmar». */
  function ocultarMaquina(s, d, maquina, accion) {
    if (S.proponiendo[s.id]) return;
    S.fila = { maquina: maquina, persona: '' };
    S.notas[s.id] = null;
    return revisarSeccion(s, { accion: accion, maquina: maquina, people: d.people }).then(function (r) {
      if (!r || !r.ok || !S.fila || S.fila.maquina !== maquina) return;
      S.marcas[s.id] = nuevaMarca();
      S.notas[s.id] = { confirmar: true, ok: true, text: T(accion === 'show' ? 'pantalla.estoAbreUnPedidoMostrar' : 'pantalla.estoAbreUnPedidoOcultar', { maquina: maquina }) };
      render();
    });
  }
  /** Lo de la confirmación en curso, para su renglón: la propuesta con su botón, «proponiendo…», o el resultado. */
  function resultadoDeLaFila(s) {
    var caja = el('div', { class: 'fila-resultado', role: 'status' });
    var n = S.notas[s.id];
    if (!n) return caja;
    var proponiendo = !!S.proponiendo[s.id];
    if (n.text && !proponiendo) {
      var nota = el('div', { class: 'msg ' + (n.ok ? 'ok' : 'bad') }, el('b', { text: n.text }));
      if (n.enlace) nota.appendChild(el('a', { href: n.enlace, text: T('pantalla.verElPedidoDeCambio') }));
      caja.appendChild(nota);
    }
    if (!n.ok) (S.problemas[s.id] || []).forEach(function (x) { caja.appendChild(el('div', { class: 'err', text: (x.donde ? x.donde + ': ' : '') + x.message })); });
    if (proponiendo) caja.appendChild(el('div', { class: 'msg ok' }, el('b', { text: T('pantalla.proponiendo') })));
    if (n.confirmar) caja.appendChild(el('div', { class: 'bar' }, botonQueTrabaja('proponer:' + s.id, T('pantalla.proponiendoBoton'), { text: T('pantalla.confirmarYProponer'), disabled: proponiendo ? 'disabled' : undefined }, function () { return confirmarPropuesta(s); }, { muestraSuError: true }), el('button', { class: 'sec', type: 'button', text: T('pantalla.cancelar'), disabled: proponiendo ? 'disabled' : undefined, onclick: function () { S.notas[s.id] = null; S.fila = null; render(); } })));
    return caja;
  }
  // La oficina de cada máquina: se aprueba, se rechaza y se da de baja en el disco del sitio, sin abrir un pedido
  var OFICINAS = { enviando: null, nota: null };
  function accionDeOficina(s, cuerpo) {
    if (OFICINAS.enviando) return Promise.resolve(null);
    OFICINAS.enviando = cuerpo.fingerprint || cuerpo.maquina; OFICINAS.nota = null; render();
    return api('/oficinas', cuerpo).then(function (r) {
      OFICINAS.enviando = null;
      if (r.oficinas && s.extras) s.extras.oficinas = r.oficinas;
      if (!r.ok) OFICINAS.nota = mensajeLlano(r.message) || T('pantalla.hayQueCorregirLoMarcado');
      render();
    });
  }
  function tablaDeOficinas(columnas, filas) {
    var cuerpo = el('tbody', {});
    filas.forEach(function (f) {
      var tr = el('tr', {});
      f.forEach(function (c) { tr.appendChild(typeof c === 'string' ? el('td', { text: c }) : el('td', {}, c)); });
      cuerpo.appendChild(tr);
    });
    var cabecera = el('tr', {});
    columnas.forEach(function (c) { cabecera.appendChild(el('th', { text: c })); });
    return el('table', { class: 'tabla' }, el('thead', {}, cabecera), cuerpo);
  }
  function bloqueOficinas(s, of) {
    var caja = el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.oficinaDeCadaMaquina') }), el('p', { class: 'sub-d', text: T('pantalla.oficinaDeCadaMaquinaAyuda') }));
    // una acción por vez: mientras una trabaja, las demás quedan apagadas y sólo la tocada dice «Guardando…»
    var boton = function (texto, cuerpo) { return botonQueTrabaja('oficina:' + cuerpo.accion + ':' + (cuerpo.fingerprint || cuerpo.maquina), T('pantalla.guardando'), { text: texto, disabled: OFICINAS.enviando ? 'disabled' : undefined }, function () { return accionDeOficina(s, cuerpo); }, { muestraSuError: true }); };
    if (!of.conBuzon) caja.appendChild(aviso('warn', T('pantalla.oficinaSinBuzon'), ''));
    if (of.sinDisco) caja.appendChild(aviso('warn', T('pantalla.oficinaSinDisco'), ''));
    if (of.noGuarda) caja.appendChild(aviso('warn', T('pantalla.oficinaNoGuarda'), ''));
    if (OFICINAS.nota) caja.appendChild(el('div', { class: 'err', text: OFICINAS.nota }));
    caja.appendChild(el('p', { class: 'sub-t', text: T('pantalla.oficinaPedidos') }));
    if (!of.pedidos.length) caja.appendChild(el('p', { class: 'muted', text: T('pantalla.oficinaSinPedidos') }));
    else {
      var QUE_FALTA = { listo: 'pantalla.oficinaListo', esperando_huella: 'pantalla.oficinaEsperando', conflicto: 'pantalla.oficinaConflicto', dos_maquinas: 'pantalla.oficinaDosMaquinas', carpeta_llena: 'pantalla.oficinaLlena', sin_buzon: 'pantalla.oficinaSinBuzonFila', sin_leer: 'pantalla.oficinaSinLeer' };
      caja.appendChild(tablaDeOficinas([T('pantalla.oficinaMaquina'), T('pantalla.oficinaDeQuien'), T('pantalla.oficinaHuella'), T('pantalla.oficinaQueFalta'), T('pantalla.oficinaQueHacer')], of.pedidos.map(function (p) {
        var acciones = el('span', { class: 'acc' });
        if (p.situacion === 'listo') acciones.appendChild(boton(T('pantalla.oficinaAprobar'), { accion: 'approve', fingerprint: p.fingerprint }));
        if (p.situacion === 'conflicto') acciones.appendChild(boton(T('pantalla.oficinaLaVioElDev'), { accion: 'confirm', fingerprint: p.fingerprint }));
        acciones.appendChild(boton(T('pantalla.oficinaRechazar'), { accion: 'reject', fingerprint: p.fingerprint }));
        var maquina = p.situacion === 'dos_maquinas' ? (p.maquinas || []).join(T('pantalla.oficinaYotra')) : (p.maquina || T('pantalla.oficinaDiceLlamarse') + '«' + p.nombre + '»');
        var dueno = p.situacion === 'dos_maquinas' ? T('pantalla.oficinaDosSubieron') : (p.person || T('pantalla.oficinaNoSeSabe'));
        // la huella puede estar ya en el buzón y faltar sólo la relectura: se dice a qué hora vuelve a mirar
        var falta = T(QUE_FALTA[p.situacion] || 'pantalla.oficinaEsperando');
        if (p.situacion === 'esperando_huella' && typeof of.proximaLectura === 'number') {
          var d = new Date(of.proximaLectura);
          falta += ' · ' + T('pantalla.oficinaProximaLectura', { hora: String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') });
        }
        return [maquina, dueno, p.huella, falta, acciones];
      })));
    }
    if (of.maquinas.length) {
      caja.appendChild(el('p', { class: 'sub-t', text: T('pantalla.oficinaConOficina') }));
      caja.appendChild(tablaDeOficinas([T('pantalla.oficinaMaquina'), T('pantalla.oficinaDeQuien'), T('pantalla.oficinaUltimaConexion'), T('pantalla.oficinaComoEsta'), T('pantalla.oficinaQueHacer')], of.maquinas.map(function (m) {
        var acciones = el('span', { class: 'acc' });
        if (m.deBaja) acciones.appendChild(boton(T('pantalla.oficinaReactivar'), { accion: 'reactivate', maquina: m.maquina }));
        else acciones.appendChild(boton(T('pantalla.oficinaBaja'), { accion: 'disable', maquina: m.maquina }));
        if (m.fingerprint) acciones.appendChild(boton(T('pantalla.oficinaRetirarClave'), { accion: 'revoke', maquina: m.maquina }));
        if (m.copiada) acciones.appendChild(boton(T('pantalla.oficinaBorrarMarca'), { accion: 'clear_mark', maquina: m.maquina }));
        var como = m.deBaja ? T('pantalla.oficinaDeBaja') : m.copiada ? T('pantalla.oficinaCopiada') : m.masNueva ? T('pantalla.oficinaMasNueva') : T('pantalla.oficinaAprobada');
        var cuando = m.conectada ? T('pantalla.oficinaConectada') : (m.ultimaConexion ? new Date(m.ultimaConexion).toLocaleString() : T('pantalla.oficinaNunca'));
        return [m.maquina, m.person || T('pantalla.oficinaNoSeSabe'), cuando, como, acciones];
      })));
    }
    return caja;
  }
  function editorPersonas(s, d, pr) {
    d.people = d.people || {};
    var box = el('div', { class: 'pila' });
    var ex = (s.extras || {});
    if (ex.vencido) box.appendChild(aviso('bad', T('pantalla.laListaDePersonasEsta'), ex.vencido));
    if (ex.ultimoBueno) box.appendChild(aviso('warn', T('pantalla.seMuestraLaUltimaVersion'), momentoEnElTexto(ex.ultimoBueno, ex.ultimoBuenoHoraUtc, ex.ultimoBuenoDesde, 'fechaHora', IDIOMA)));
    var pc = el('ul', { class: 'renglones' });
    var enCurso = S.fila;
    var sigue = enCurso && (ex.porConfirmar || []).some(function (m) { return m.maquina === enCurso.maquina; });
    (ex.porConfirmar || []).forEach(function (m) {
      var mia = enCurso && enCurso.maquina === m.maquina;
      var persona = el('input', { value: mia ? enCurso.persona : (m.correo || ''), placeholder: T('pantalla.correoDeLaPersona'), 'aria-label': T('pantalla.correoDeLaPersona2') });
      var li = el('li', {}, el('span', { class: 'quien', text: m.maquina }), el('span', { class: 'dato', text: (m.correo ? T('pantalla.diceSerDe') + m.correo : T('pantalla.noDiceDeQuienEs')) + T('pantalla.ultimaNoticia') + (m.dia ? momentoEnElTexto(m.dia, m.dia, m.dia + 'T12:00:00Z', 'fecha', IDIOMA, 'UTC') : T('pantalla.sinFecha')) + ' · ' + (m.corridas == null ? T('pantalla.corridasSinContar') : m.corridas + (m.corridas === 1 ? T('pantalla.unaCorrida') : T('pantalla.corridas'))) }),
        el('span', { class: 'acc' }, persona, botonQueTrabaja('confirmar:' + m.maquina, T('pantalla.revisando'), { text: T('pantalla.confirmar') }, function () { return confirmarMaquina(s, d, m.maquina, valorDe(persona)); }, { muestraSuError: true }),
          botonQueTrabaja('no-es:' + m.maquina, T('pantalla.revisando'), { class: 'sec', text: T('pantalla.noEsDelEquipo') }, function () { return ocultarMaquina(s, d, m.maquina, 'not_team'); }, { muestraSuError: true })));
      if (mia) li.appendChild(resultadoDeLaFila(s));
      pc.appendChild(li);
    });
    // la máquina ya no está por confirmar (el pedido entró y se releyó): su resultado queda arriba de la lista
    if (enCurso && !sigue) box.appendChild(resultadoDeLaFila(s));
    box.appendChild(el('div', {}, el('p', { class: 'sub-t', text: T('pantalla.porConfirmar2') }), (ex.porConfirmar || []).length ? pc : el('p', { class: 'muted', text: T('pantalla.ninguna') })));
    // las que nunca dieron señales (sin place.json, sin fecha, sin corridas): suelen ser laboratorios o pruebas que
    // escribieron en el buzón; se nombran, sin ofrecer confirmarlas
    if ((ex.sinActividad || []).length) {
      var sa = el('ul', { class: 'renglones' });
      ex.sinActividad.forEach(function (m) { sa.appendChild(el('li', {}, el('span', { class: 'quien', text: m.maquina }), el('span', { class: 'dato', text: T('pantalla.sinCorridasSinFechaY') }))); });
      box.appendChild(el('div', {}, el('p', { class: 'sub-t', text: T('pantalla.sinActividad') + ex.sinActividad.length + ')' }),
        el('p', { class: 'muted', text: T('pantalla.carpetasDelBuzonQueNunca') }), sa));
    }
    // las ocultas: no se ven en ningún lado del sitio; «Mostrar» las devuelve (la confirmada, confirmada)
    var ocultas = ex.ocultas || [];
    var deOcultas = {};
    ocultas.forEach(function (m) { deOcultas[m.maquina] = true; });
    if (ocultas.length) {
      var ol = el('ul', { class: 'renglones' });
      ocultas.forEach(function (m) {
        var oli = el('li', {}, el('span', { class: 'quien', text: m.maquina }),
          el('span', { class: 'dato', text: T(m.razon === 'not_team' ? 'pantalla.noEsDelEquipoDato' : 'pantalla.ocultaDato') + T('pantalla.ocultadaPor') + (m.por || T('pantalla.sinDato')) + T('pantalla.el') + (m.el ? momentoEnElTexto(m.el, m.el, m.el + 'T12:00:00Z', 'fecha', IDIOMA, 'UTC') : T('pantalla.sinFecha')) }),
          el('span', { class: 'acc' }, botonQueTrabaja('mostrar:' + m.maquina, T('pantalla.revisando'), { class: 'sec', text: T('pantalla.mostrar') }, function () { return ocultarMaquina(s, d, m.maquina, 'show'); }, { muestraSuError: true })));
        ol.appendChild(oli);
      });
      box.appendChild(el('div', {}, el('p', { class: 'sub-t', text: T('pantalla.ocultas') + ocultas.length + ')' }), ol));
    }
    if (ex.oficinas) box.appendChild(bloqueOficinas(s, ex.oficinas));
    var machines = d.people.machines || {};
    var conf = el('ul', { class: 'renglones' });
    Object.keys(machines).forEach(function (m) {
      var e = machines[m] || {};
      if (deOcultas[m]) return;
      var li = el('li', {}, el('span', { class: 'quien', text: m }), el('span', { class: 'dato', text: T('pantalla.de') + (e.person || T('pantalla.sinPersona')) + T('pantalla.confirmadaPor2') + (e.confirmed_by || T('pantalla.sinDato')) + T('pantalla.el') + (e.confirmed_on || T('pantalla.sinFecha')) }),
        el('span', { class: 'acc' }, botonQueTrabaja('ocultar:' + m, T('pantalla.revisando'), { class: 'sec', text: T('pantalla.ocultar') }, function () { return ocultarMaquina(s, d, m, 'hide'); }, { muestraSuError: true }), quitar(function () { delete machines[m]; if (!Object.keys(machines).length) delete d.people.machines; render(); })));
      problemasEn(pr, 'people.machines.' + m).concat(problemasEn(pr, 'people.machines.' + m + '.confirmed_on')).forEach(function (x) { li.appendChild(el('span', { class: 'err', text: x.message })); });
      conf.appendChild(li);
    });
    box.appendChild(el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.confirmadas') }), Object.keys(machines).length ? conf : el('p', { class: 'muted', text: T('pantalla.ninguna') })));
    // Lo que ve cada persona es sólo lo declarado (add). Los «quitados» (remove) de antes ya no hacen nada: se avisa
    // una vez y salen del borrador, así el próximo Proponer los limpia del archivo.
    var proyectos = d.people.projects || {};
    Object.keys(proyectos).forEach(function (k) {
      var f = proyectos[k];
      if (!f || typeof f !== 'object' || f.remove === undefined) return;
      ex.quitadosViejos = true;
      delete f.remove;
      if (!Object.keys(f).length) delete proyectos[k];
    });
    var donde = el('ul', { class: 'renglones' });
    (ex.personas || []).forEach(function (p) {
      // la clave que ya tiene en el archivo (otro de sus correos, o con mayúsculas); sin ninguna, su primer correo
      var clave = p.clave || p.correo;
      var fix = (d.people.projects || {})[clave] || {};
      var declarados = Array.isArray(fix.add) ? fix.add : [];
      var deLaPersona = function () { d.people.projects = d.people.projects || {}; var f = d.people.projects[clave] = d.people.projects[clave] || {}; f.add = Array.isArray(f.add) ? f.add : []; return f; };
      var agregar = el('input', { placeholder: T('pantalla.producto2'), 'aria-label': T('pantalla.producto') });
      var acciones = el('span', { class: 'acc' });
      // cada producto, una etiqueta con su propia ×: con dos productos, dos «Quitar» iguales no decían cuál sacaban
      var etiquetas = el('span', { class: 'chips-prod' });
      declarados.forEach(function (prod) {
        etiquetas.appendChild(el('span', { class: 'chip-prod' }, el('span', { text: prod }), el('button', { class: 'x', type: 'button', text: '×', title: T('pantalla.quitar') + ' ' + prod, 'data-producto': prod, 'aria-label': T('pantalla.quitar') + ' ' + prod, onclick: function () { var f = deLaPersona(); f.add = f.add.filter(function (x) { return x !== prod; }); if (!f.add.length) delete d.people.projects[clave]; render(); } })));
      });
      (p.sugeridos || []).filter(function (s2) { return declarados.indexOf(s2) < 0; }).forEach(function (prod) {
        acciones.appendChild(el('span', { class: 'dato', text: T('pantalla.sugerido') + prod }));
        acciones.appendChild(el('button', { class: 'sec', type: 'button', text: T('pantalla.aceptar'), 'data-producto': prod, onclick: function () { var f = deLaPersona(); if (f.add.indexOf(prod) < 0) f.add.push(prod); render(); } }));
      });
      acciones.appendChild(agregar);
      acciones.appendChild(el('button', { class: 'sec', type: 'button', text: T('pantalla.agregar'), onclick: function () { var v = agregar.value.trim(); if (!v) return; var f = deLaPersona(); if (f.add.indexOf(v) < 0) f.add.push(v); render(); } }));
      var queVe = declarados.length ? el('span', { class: 'dato' }, el('span', { text: T('pantalla.ve') }), etiquetas) : el('span', { class: 'dato', text: T('pantalla.todaviaNoVeNingun') });
      if (p.caida) queVe.appendChild(el('span', { text: T('pantalla.susMaquinasNoMandanNoticias') }));
      if ((p.comparteCon || []).length) queVe.appendChild(el('span', { class: 'warn', text: T('pantalla.puedeSerLaMismaPersona', { correos: p.comparteCon.join(', ') }) }));
      donde.appendChild(el('li', {}, el('span', { class: 'quien', text: p.correo }), queVe, acciones));
    });
    var sub = el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.enQueProyectosTrabajaCada') }), el('p', { class: 'sub-d', text: T('pantalla.mantenedoresVenTodo') }), el('p', { class: 'sub-d', text: T('pantalla.elSitioLoDeduceDe') }));
    if (ex.quitadosViejos) sub.appendChild(aviso('warn', T('pantalla.quitadosViejos'), T('pantalla.quitadosViejosDetalle')));
    sub.appendChild((ex.personas || []).length ? donde : el('p', { class: 'muted', text: T('pantalla.nadieTodavia') }));
    box.appendChild(sub);
    return box;
  }
  // los nombres de los umbrales, como los titula el tablero; uno que no está acá se muestra con su clave
  var UMBRAL = {
    dod: T('pantalla.cierresQueDejaronPruebaDe'), rework: T('pantalla.storiesQueVuelvenConUn'), mutacion: T('pantalla.puntajeDeMutacionDeLas'),
    cobertura_tocada_evaluo: T('pantalla.corridasQueMidieronLaCobertura'), qa_guia: T('pantalla.cierresConLaGuiaPara'), estilo: T('pantalla.respuestasDentroDelLargoPedido'),
    bloqueo: T('pantalla.turnosSinPasosLargosQue'), vigilados: T('pantalla.productosConSuProduccionVigilada'), bus_factor_productos_en_riesgo: T('pantalla.productosQueHizoCasiUna'),
    escapes_regla_dominante: T('pantalla.escapesConcentradosEnUnaSola'), banco_rojos: T('pantalla.casosRojosDelBancoDe'), suites_rojas: T('pantalla.suitesDelArnesEnRojo'),
    deps_hallazgos: T('pantalla.hallazgosDeDependencias'), contrato_v2: T('pantalla.registrosPorMergeConEl'), corridas_al_final: T('pantalla.corridasQueLleganAlUltimo'),
  };
  var CANTIDADES = { bus_factor_productos_en_riesgo: 1, banco_rojos: 1, suites_rojas: 1, deps_hallazgos: 1 };
  function editorUmbrales(s, d, pr) {
    var conLimite = Object.keys(d).filter(function (k) { return k.charAt(0) !== '_' && d[k] && typeof d[k] === 'object'; });
    var box = el('div', {}, conLimite.length ? el('div', { class: 'thr h' }, el('span', { text: T('pantalla.numero') }), el('span', { text: T('pantalla.mejorSiEs2') }), el('span', { text: T('pantalla.verde') }), el('span', { text: T('pantalla.rojo') })) : el('p', { class: 'muted', text: T('pantalla.umbralesNinguno') }));
    Object.keys(d).forEach(function (k) {
      if (k.charAt(0) === '_' || !d[k] || typeof d[k] !== 'object') return;
      var u = d[k];
      var mayor = u.direction !== 'menor_es_mejor';
      var verde = mayor ? 'ok_min' : 'ok_max'; var rojo = mayor ? 'bad_max' : 'bad_min';
      var dir = el('select', { 'aria-label': T('pantalla.mejorSiEs2'), 'data-path': 'thresholds.' + k + '.direction', onchange: function (e) {
        // cambiar el sentido mueve los dos números a sus claves del otro sentido
        var nuevo = e.target.value; if (nuevo === u.direction) return;
        var a = u[verde], b = u[rojo]; delete u[verde]; delete u[rojo]; u.direction = nuevo;
        if (nuevo === 'menor_es_mejor') { if (a !== undefined) u.ok_max = a; if (b !== undefined) u.bad_min = b; } else { if (a !== undefined) u.ok_min = a; if (b !== undefined) u.bad_max = b; }
        render();
      } }, el('option', { value: 'mayor_es_mejor', text: T('pantalla.masAlto') }), el('option', { value: 'menor_es_mejor', text: T('pantalla.masBajo') }));
      dir.value = mayor ? 'mayor_es_mejor' : 'menor_es_mejor';
      var num = function (c, etiqueta) { var mios = problemasEn(pr, 'thresholds.' + k + '.' + c); var i = el('input', { value: u[c] == null ? '' : String(u[c]), inputmode: 'decimal', 'aria-label': etiqueta, 'data-path': 'thresholds.' + k + '.' + c, oninput: function (e) { var v = e.target.value; if (v === '') delete u[c]; else u[c] = numOTexto(v); } }); if (mios.length) i.setAttribute('class', 'bad'); return i; };
      var fila = el('div', { class: 'thr' }, el('span', { text: UMBRAL[k] || k.replace(/_/g, ' ') }, el('span', { class: 'hint', text: CANTIDADES[k] ? T('pantalla.unaCantidad') : T('pantalla.unaProporcion05Es') })), dir,
        num(verde, mayor ? T('pantalla.verdeDesde2') : T('pantalla.verdeHasta2')), num(rojo, mayor ? T('pantalla.rojoHasta2') : T('pantalla.rojoDesde2')));
      pr.filter(function (x) { return x.path === 'thresholds.' + k || String(x.path).indexOf('thresholds.' + k + '.') === 0; }).forEach(function (x) { fila.appendChild(el('div', { class: 'err', text: x.message })); });
      (S.avisos[s.id] || []).filter(function (a) { return a.path === 'thresholds.' + k; }).forEach(function (a) { fila.appendChild(el('div', { class: 'aviso', text: a.message })); });
      box.appendChild(fila);
    });
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.siEsMejorMasAlto') }));
    return box;
  }
  function editorParidad(s, d, pr) {
    var box = el('div', { class: 'pila' });
    var v = s.vista || {};
    // cada rasgo con su descripción de la lista («que»); sin ella, la clave con espacios
    var QUE = {}; ((v.definicion && v.definicion.rasgos) || []).forEach(function (r) { if (r && r.id) QUE[r.id] = r.que || r.id; });
    function queDe(rasgo) { return QUE[rasgo] || String(rasgo || '').replace(/-/g, ' '); }
    function lista(xs, fmt, nada) { var vistos = {}; var out = []; (xs || []).forEach(function (x) { var t = fmt(x); if (!vistos[t]) { vistos[t] = true; out.push(t); } }); return out.join('; ') || nada; }
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.comparacionDeHoy') + (v.texto || T('pantalla.noMedida')) + (v.fecha ? ' (' + v.fecha + ')' : '') }));
    // sólo los productos con algo para mirar; los que coinciden (salvo lo aceptado) van en una línea
    var conAlgo = (v.productos || []).filter(function (p) { return (p.faltan || []).length || (p.tiene || []).length || (p.vencidas || []).length; });
    var enOrden = (v.productos || []).length - conAlgo.length;
    var porRepo = v.unidad === 'repos';
    // una diferencia vista desde los dos lados (a uno le falta, otro la tiene) es una sola: se cuentan los rasgos
    var difs = {}; conAlgo.forEach(function (p) { (p.faltan || []).concat(p.tiene || [], p.vencidas || []).forEach(function (x) { if (x && x.rasgo) difs[x.rasgo] = true; }); });
    var nDif = Object.keys(difs).length || conAlgo.length;
    if ((v.productos || []).length) box.appendChild(el('div', { class: 'msg ' + (conAlgo.length ? 'warn' : 'ok') }, el('b', { text: conAlgo.length ? T(nDif === 1 ? 'pantalla.paridadUnaDif' : 'pantalla.paridadNDif', { n: nDif, m: conAlgo.length, unidad: T(porRepo ? (conAlgo.length === 1 ? 'pantalla.paridadRepo' : 'pantalla.paridadRepos') : (conAlgo.length === 1 ? 'pantalla.paridadProducto' : 'pantalla.paridadProductos')) }) + (enOrden ? T('pantalla.losOtros') + enOrden + T('pantalla.coincidenConLosDemas') : '') + '.' : T('pantalla.los') + enOrden + T(porRepo ? 'pantalla.reposCoincidenConLosDemas' : 'pantalla.productosCoincidenConLosDemas') })));
    var prods = el('ul', { class: 'renglones' });
    conAlgo.forEach(function (p) {
      prods.appendChild(el('li', {}, el('span', { class: 'quien', text: T('pantalla.paridadQuien', { producto: p.producto, grupos: p.grupos.join(', ') }) }),
        el('span', { class: 'dato', text: T('pantalla.leFalta') + lista(p.faltan, function (x) { return QUE[x.rasgo] || x.que || queDe(x.rasgo); }, T('pantalla.nada2')) + T('pantalla.haceAlgoQueLosDemas') + lista(p.tiene, function (x) { return QUE[x.rasgo] || x.que || queDe(x.rasgo); }, T('pantalla.nada2')) + T('pantalla.aceptadas') + lista(p.declaradas, function (x) { return queDe(x.rasgo) + T('pantalla.hasta') + x.revision + ')'; }, T('pantalla.ninguna2')) + T('pantalla.vencidas') + lista(p.vencidas, function (x) { return queDe(x.rasgo) + ' (' + x.revision + ')'; }, T('pantalla.ninguna2')) })));
    });
    if (conAlgo.length) box.appendChild(prods);
    // la misma diferencia declarada en varios grupos va en un solo renglón; Renovar y Cerrar actúan sobre todos sus grupos
    var porRasgo = {}; var orden = [];
    (v.declaradas || []).forEach(function (x) { if (!x || !x.rasgo) return; if (!porRasgo[x.rasgo]) { porRasgo[x.rasgo] = []; orden.push(x.rasgo); } porRasgo[x.rasgo].push(x); });
    var dcl = el('ul', { class: 'renglones' });
    orden.forEach(function (rasgo) {
      var xs = porRasgo[rasgo]; var grupos = xs.map(function (x) { return x.grupo; });
      var fechas = lista(xs, function (x) { return x.revision || T('pantalla.sinFecha'); }, T('pantalla.sinFecha'));
      var motivos = lista(xs, function (x) { return x.motivo || T('pantalla.sinMotivo'); }, T('pantalla.sinMotivo'));
      var fecha = el('input', { placeholder: 'AAAA-MM-DD', 'aria-label': T('pantalla.volverAMirarEl') }); var motivo = el('input', { placeholder: T('pantalla.porQueSigueValiendo'), 'aria-label': T('pantalla.porQue') });
      dcl.appendChild(el('li', {}, el('span', { class: 'quien', text: queDe(rasgo) }), el('span', { class: 'dato' }, el('span', { text: T('pantalla.en') + grupos.join(' y ') + T('pantalla.volverAMirarEl2') + fechas }), el('details', { class: 'mas-info' }, el('summary', { text: T('pantalla.porQue') }), el('span', { text: motivos }))), el('span', { class: 'acc' }, fecha, motivo,
        botonQueTrabaja('renovar:' + rasgo, T('pantalla.revisando'), { class: 'sec', text: T('pantalla.renovar') }, function () { return revisarSeccion(s, { accion: 'renew', grupos: grupos, grupo: grupos[0], rasgo: rasgo, revision: fecha.value, motivo: motivo.value }); }, { muestraSuError: true }),
        botonQueTrabaja('cerrar:' + rasgo, T('pantalla.revisando'), { class: 'sec', text: T('pantalla.cerrar') }, function () { return revisarSeccion(s, { accion: 'close', grupos: grupos, grupo: grupos[0], rasgo: rasgo }); }, { muestraSuError: true }))));
    });
    box.appendChild(el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.lasDiferenciasAceptadas') }), orden.length ? dcl : el('p', { class: 'muted', text: T('pantalla.ninguna') })));
    if (v.definicion) {
      var t = el('table', { class: 'tabla' }, el('thead', {}, el('tr', {}, el('th', { text: T('pantalla.queSeCompara') }))));
      var tb = el('tbody', {});
      ((v.definicion.rasgos) || []).forEach(function (r) { if (r && r.id) tb.appendChild(el('tr', {}, el('td', { text: queDe(r.id) }))); });
      t.appendChild(tb);
      box.appendChild(el('details', { class: 'mas-info' }, el('summary', { text: T('pantalla.queSeComparaSeCambia') }), el('div', { class: 'tbl-wrap' }, t)));
    }
    return box;
  }
  function editorPaquetes(s, d, pr) {
    var box = el('div', {});
    var ex = s.extras || {};   // los paquetes de la versión del sitio y los que activa el valor de hoy
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.losPaquetesSumanRevisoresY') + ((ex.activos || []).join(', ') || T('pantalla.ninguno')) + '.' }));
    // sin paquetes instalados, cualquier opción activa lo mismo: nada. La frase lo dice según lo elegido
    if (!(ex.instalados || []).length) box.appendChild(el('p', { class: 'muted', text: d.packs && d.packs.default !== undefined ? T('pantalla.paquetesNingunoInstaladoDaLoMismo') : T('pantalla.paquetesNingunoInstalado') }));
    d.packs = d.packs || {};
    var actual = Array.isArray(d.packs.default) ? d.packs.default.join(', ') : (d.packs.default || '');
    var val = d.packs.default;
    var modo = val === undefined ? '' : val === 'all' || val === 'none' ? val : 'some';
    box.appendChild(selector(T('pantalla.quePaquetesSeActivan'), modo, [['', T('pantalla.sinDeclararNinguno')], ['all', (ex.instalados || []).length ? T('pantalla.todosLosInstalados') : T('pantalla.todosLosInstaladosHoyNinguno')], ['none', T('pantalla.ninguno')], ['some', T('pantalla.soloLosQueMarco')]], function (v) {
      if (!v) delete d.packs.default; else if (v === 'some') d.packs.default = Array.isArray(val) ? val : []; else d.packs.default = v;
      render();
    }, 'packs.default', pr));
    if (modo === 'some') {
      var marcados = Array.isArray(val) ? val : [];
      var lista = el('div', { class: 'pila' });
      // un paquete marcado que esta versión no trae se muestra igual, para poder sacarlo
      (ex.instalados || []).concat(marcados.filter(function (n) { return (ex.instalados || []).indexOf(n) < 0; })).forEach(function (n) {
        var c = el('input', { type: 'checkbox', 'aria-label': n, 'data-path': 'packs.default', onchange: function (e) {
          var l = Array.isArray(d.packs.default) ? d.packs.default : [];
          d.packs.default = e.target.checked ? l.concat([n]) : l.filter(function (x) { return x !== n; });
        } });
        c.checked = marcados.indexOf(n) >= 0;
        lista.appendChild(el('label', {}, c, el('span', { text: ' ' + n + ((ex.instalados || []).indexOf(n) < 0 ? T('pantalla.estaVersionNoLoTrae') : '') })));
      });
      box.appendChild(lista);
    }
    return box;
  }
  // un selector con «sin declarar» primero: elegirlo saca la clave del archivo
  function selector(label, valor, opciones, onChange, p, problemas) {
    var sel = el('select', { 'aria-label': label, 'data-path': p, onchange: function (e) { onChange(e.target.value); } });
    opciones.forEach(function (o) { sel.appendChild(el('option', { value: o[0], text: o[1] })); });
    sel.value = valor == null ? '' : String(valor);
    var mios = problemasEn(problemas, p);
    if (mios.length) sel.setAttribute('class', 'bad');
    var box = el('div', { class: 'campo' }, label ? el('label', { text: label }) : null, sel);
    mios.forEach(function (x) { box.appendChild(el('div', { class: 'err', text: x.message })); });
    return box;
  }
  // ── story 2.31: las secciones del perfil que cambian la experiencia de cada dev ──
  // pone o saca (valor vacío) una hoja; el objeto que queda vacío también se saca: no se propone un «{}» que no estaba
  function hoja(d, clave, k, v) {
    if (v === '' || v === undefined || v === null) { if (esObjeto(d[clave])) { delete d[clave][k]; if (!Object.keys(d[clave]).length) delete d[clave]; } return; }
    if (!esObjeto(d[clave])) d[clave] = {};
    d[clave][k] = v;
  }
  var ESTILOS = [['executive', T('pantalla.ejecutivoLaConclusionPrimeroY')], ['detailed', T('pantalla.detalladoLaConclusionPrimeroY')], ['neutral', T('pantalla.neutroClaroYAlPunto')]];
  function editorRespuesta(s, d, pr) {
    var r = d.response || {}; var ex = s.extras || {}; var vg = ex.vigente || {}; var og = ex.origen || {};
    var box = el('div', { class: 'pila' });
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.hoy') + (hayTexto('estiloCorto_' + vg.style) ? TX['estiloCorto_' + vg.style] : vg.style) + ' · ' + ({ es: T('pantalla.castellano'), en: T('pantalla.ingles'), auto: T('pantalla.idiomaDeLaPersona') }[vg.language] || vg.language) + ' · ' + vg.max_chars + T('pantalla.caracteres') + (og.style === 'perfil' ? T('pantalla.delPerfil') : T('pantalla.porDefecto')) + ')' }));
    box.appendChild(selector(T('pantalla.idioma'), r.language, [['', T('pantalla.sinDeclararIdiomaDeLaPersona')], ['auto', T('pantalla.idiomaDeLaPersona')], ['es', T('pantalla.castellano')], ['en', T('pantalla.ingles')]], function (v) { hoja(d, 'response', 'language', v); }, 'response.language', pr));
    box.appendChild(selector(T('pantalla.estilo'), r.style, [['', T('pantalla.sinDeclararNeutro')]].concat(ESTILOS), function (v) { hoja(d, 'response', 'style', v); }, 'response.style', pr));
    box.appendChild(campo(T('pantalla.largoMaximoDeProsaEn'), r.max_chars, function (v) { hoja(d, 'response', 'max_chars', v === '' ? '' : numOTexto(v)); }, 'response.max_chars', pr, { inputmode: 'numeric' }));
    return box;
  }
  var INTEGRACIONES = [['engram', T('pantalla.memoriaEntreSesionesEngram')], ['mailbox', T('pantalla.buzonDeCorridasCadaMaquina')], ['codex', T('pantalla.codexElArnesTambienSe')], ['nightly', T('pantalla.procesosDeLaNocheDel')], ['codegraph', T('pantalla.codegraphIndiceDeCodigo')]];
  // «Nombre: qué hace» → el nombre en negrita; sin dos puntos, todo es el nombre
  function queDe(texto) {
    var dos = texto.indexOf(': ');
    return el('div', { class: 'que', role: 'cell' }, el('b', { text: dos < 0 ? texto : texto.slice(0, dos) }), dos < 0 ? null : el('span', { text: texto.slice(dos) }));
  }
  // la herramienta de horas que se ve elegida: la clave nueva, o la llave vieja de Clockify (prendida = Clockify, apagada = ninguna)
  function horasElegida(i) {
    // como la lee la máquina: recortada y en minúsculas; vacía, vale la llave vieja
    var v = typeof i.timeTracking === 'string' ? i.timeTracking.trim().toLowerCase() : '';
    if (v) return v;
    if (i.clockify === true) return 'clockify';
    if (i.clockify === false) return 'none';
    return '';
  }
  // story 2.59: un renglón por integración, el nombre y su descripción a la izquierda y un selector corto a la derecha
  // el primero es la herramienta de horas, con las que traen los manifiestos del árbol (extras.horas)
  function editorIntegraciones(s, d, pr) {
    var i = d.integrations || {};
    var horas = ((s.extras || {}).horas) || [];
    var box = el('div', { class: 'pila' });
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.telegramSeConfigura') }));
    var t = tabla('integ', T('pantalla.integraciones'));
    var elegida = horasElegida(i);
    var opcionesHoras = [['', T('pantalla.sinDeclararNinguno')], ['none', T('pantalla.ningunaHerramienta')]].concat(horas.map(function (h) { return [h.name, h.label]; }));
    // la que el perfil ya tiene y este sitio no ofrece (otra versión, o su manifiesto roto) se muestra igual, dicha
    if (elegida && !opcionesHoras.some(function (o) { return o[0] === elegida; })) opcionesHoras.push([elegida, T('pantalla.herramientaQueNoOfrece', { herramienta: elegida })]);
    ((s.extras || {}).horasProblemas || []).forEach(function (m) { box.appendChild(el('p', { class: 'err', text: m })); });
    // elegir una saca la llave vieja: el perfil queda con una sola fuente de verdad (el pedido sube la versión que lo lee)
    var ch = corto(T('pantalla.registroDeHoras'), elegida, opcionesHoras, function (v) { hoja(d, 'integrations', 'clockify', undefined); hoja(d, 'integrations', 'timeTracking', v); render(); }, 'integrations.timeTracking', pr);
    t.appendChild(renglon([queDe(T('pantalla.registroDeHoras')), el('div', { class: 'sel', role: 'cell' }, ch.sel)], ch.mios));
    // los canales de aviso: sin declarar es lo de antes (Telegram); «ninguno» es la lista vacía; si no, los tildados
    var av = esObjeto(i.notify) ? i.notify : null;
    var canalesAv = av && Array.isArray(av.channels) ? av.channels : null;
    var modoAv = canalesAv === null ? '' : canalesAv.length ? 'elegir' : 'none';
    var deAvisos = function () { if (!esObjeto(d.integrations)) d.integrations = {}; if (!esObjeto(d.integrations.notify)) d.integrations.notify = {}; return d.integrations.notify; };
    var sinCorreo = function (o) { if (!Array.isArray(o.channels) || o.channels.indexOf('mail') < 0) { delete o.mail_host; delete o.mail_port; } };
    var ca = corto(T('pantalla.avisos'), modoAv, [['', T('pantalla.avisosSinDeclarar')], ['none', T('pantalla.avisosNinguno')], ['elegir', T('pantalla.avisosElegir')]], function (v) {
      var o = deAvisos();
      if (v === '') delete o.channels; else if (v === 'none') o.channels = []; else if (!Array.isArray(o.channels) || !o.channels.length) o.channels = ['telegram'];
      sinCorreo(o);
      if (!Object.keys(o).length) hoja(d, 'integrations', 'notify', undefined);
      render();
    }, 'integrations.notify.channels', pr);
    t.appendChild(renglon([queDe(T('pantalla.avisos')), el('div', { class: 'sel', role: 'cell' }, ca.sel)], ca.mios));
    INTEGRACIONES.forEach(function (par) {
      var k = par[0];
      var opciones = [['', T('pantalla.sinDeclararApagada')], ['true', T('pantalla.prendida2')], ['false', T('pantalla.apagada2')]].concat(k === 'codex' ? [['detect', T('pantalla.siEstaInstalado')]] : []);
      var p = 'integrations.' + k;
      var c = corto(par[1], i[k] === undefined ? '' : String(i[k]), opciones, function (v) { hoja(d, 'integrations', k, v === 'true' ? true : v === 'false' ? false : v); }, p, pr);
      t.appendChild(renglon([queDe(par[1]), el('div', { class: 'sel', role: 'cell' }, c.sel)], c.mios));
    });
    // la plataforma del equipo (integrations.platform): la de todo lo que no es de un repo y, aparte si hace falta, la de
    // los pedidos de trabajo y la de la cola. Sin elegir no se muestra ninguna: la pantalla no adivina
    var plataformas = ((s.extras || {}).plataformas) || [];
    var pl = esObjeto(i.platform) ? i.platform : {};
    var ponerArea = function (area, v) {
      if (!esObjeto(d.integrations)) d.integrations = {};
      var actual = esObjeto(d.integrations.platform) ? d.integrations.platform : {};
      if (v) actual[area] = v; else delete actual[area];
      if (Object.keys(actual).length) d.integrations.platform = actual; else delete d.integrations.platform;
      render();
    };
    [['default', T('pantalla.plataformaDelEquipo'), T('pantalla.plataformaSinElegir')], ['workItems', T('pantalla.plataformaPedidosDeTrabajo'), T('pantalla.plataformaIgualQueLaDelEquipo')], ['queue', T('pantalla.plataformaLaCola'), T('pantalla.plataformaIgualQueLaDelEquipo')]].forEach(function (a) {
      // sólo los conectores que pueden atender esta área (el servidor lo dice por las operaciones de cada manifiesto)
      var aptas = plataformas.filter(function (x) { return !Array.isArray(x.areas) || x.areas.indexOf(a[0]) >= 0; });
      var ops = [['', a[2]]].concat(aptas.map(function (x) { return [x.name, x.label]; }));
      if (pl[a[0]] && !ops.some(function (o) { return o[0] === pl[a[0]]; })) ops.push([pl[a[0]], T('pantalla.herramientaQueNoOfrece', { herramienta: pl[a[0]] })]);
      var c = corto(a[1], pl[a[0]], ops, function (v) { ponerArea(a[0], v); }, 'integrations.platform.' + a[0], pr);
      t.appendChild(renglon([queDe(a[1]), el('div', { class: 'sel', role: 'cell' }, c.sel)], c.mios));
    });
    box.appendChild(t);
    // la elegida, si pide la URL de su instancia (la de la organización) y un token (el de cada persona, en su máquina)
    var h = horas.filter(function (x) { return x.name === elegida; })[0];
    if (h && h.url) {
      var propio = esObjeto(i[h.name]) ? i[h.name] : {};
      box.appendChild(campo(T('pantalla.urlDeLaInstancia', { herramienta: h.label }), propio.url, function (v) {
        var o = esObjeto(d.integrations && d.integrations[h.name]) ? d.integrations[h.name] : {};
        if (v === '') delete o.url; else o.url = v;
        hoja(d, 'integrations', h.name, Object.keys(o).length ? o : undefined);
      }, 'integrations.' + h.name + '.url', pr));
    }
    if (h && h.token) box.appendChild(el('p', { class: 'muted', text: T('pantalla.tokenEnCadaMaquina', { herramienta: h.label, comando: h.token }) }));
    if (elegida) box.appendChild(el('p', { class: 'muted', text: T('pantalla.registroDeHorasSubeLaCapa') }));
    // los canales elegidos, para tildar; con el correo, su servidor. Ninguna credencial: cada una va en su máquina o en
    // las variables secretas de la noche, y la pantalla dice cuál
    if (canalesAv && canalesAv.length) {
      var lista = el('div', { class: 'pila' });
      CANALES_AVISO.concat(canalesAv.filter(function (c) { return !CANALES_AVISO.some(function (p) { return p[0] === c; }); }).map(function (c) { return [c, c]; })).forEach(function (par) {
        var c = el('input', { type: 'checkbox', 'aria-label': par[1], 'data-path': 'integrations.notify.channels.' + par[0], onchange: function (e) {
          var o = deAvisos();
          var l = (Array.isArray(o.channels) ? o.channels : []).filter(function (x) { return x !== par[0]; });
          o.channels = e.target.checked ? l.concat([par[0]]) : l;
          sinCorreo(o);
          render();
        } });
        c.checked = canalesAv.indexOf(par[0]) >= 0;
        lista.appendChild(el('label', {}, c, el('span', { text: ' ' + par[1] })));
      });
      box.appendChild(lista);
      if (canalesAv.indexOf('mail') >= 0) {
        box.appendChild(campo(T('pantalla.servidorDeCorreo'), av.mail_host, function (v) { var o = deAvisos(); if (v === '') delete o.mail_host; else o.mail_host = v; }, 'integrations.notify.mail_host', pr));
        box.appendChild(campo(T('pantalla.puertoDelCorreo'), av.mail_port, function (v) { var o = deAvisos(); if (v === '') delete o.mail_port; else o.mail_port = numOTexto(v); }, 'integrations.notify.mail_port', pr, { inputmode: 'numeric' }));
      }
      box.appendChild(el('p', { class: 'muted', text: T('pantalla.avisosSinCredenciales') }));
      box.appendChild(el('details', { class: 'mas-info' }, el('summary', { text: T('pantalla.detalleTecnico') }), el('p', { class: 'muted', text: T('pantalla.avisosCredenciales') })));
    }
    if (modoAv !== '') box.appendChild(el('p', { class: 'muted', text: T('pantalla.avisosSubeLaCapa') }));
    return box;
  }
  var CANALES_AVISO = [['telegram', 'Telegram'], ['slack', 'Slack'], ['teams', 'Teams'], ['mail', T('pantalla.canalCorreo')]];
  // ── story 2.59: las tablas de renglones de Modelos, Repos e Integraciones ──
  // cada renglón es «contents» en la hoja: sus celdas caen en la grilla de la tabla y en teléfono bajan a dos líneas
  function tabla(clase, titulo, columnas) {
    var t = el('div', { class: 'tabla2 ' + clase, role: 'table', 'aria-label': titulo });
    if (columnas) { var h = el('div', { class: 'h', role: 'row' }); columnas.forEach(function (c) { h.appendChild(el('span', { role: 'columnheader', text: c })); }); t.appendChild(h); }
    return t;
  }
  // un selector corto: lo declarado se ve en negrita; con un problema en su ruta, en rojo (sus mensajes los dibuja el renglón)
  function corto(label, valor, opciones, onChange, p, problemas) {
    var mios = problemasEn(problemas, p);
    var sel = el('select', { class: 'corto' + (valor ? ' declarado' : '') + (mios.length ? ' bad' : ''), 'aria-label': label, 'data-path': p, onchange: function (e) { onChange(e.target.value); } });
    opciones.forEach(function (o) { sel.appendChild(el('option', { value: o[0], text: o[1] })); });
    sel.value = valor == null ? '' : String(valor);
    return { sel: sel, mios: mios };
  }
  // un renglón: sus celdas y, debajo, los mensajes de sus problemas
  function renglon(celdas, mios, clase) {
    var fila = el('div', { class: 'r' + (clase ? ' ' + clase : '') + (mios.length ? ' mal' : ''), role: 'row' });
    celdas.forEach(function (c) { fila.appendChild(c); });
    mios.forEach(function (x) { fila.appendChild(el('div', { class: 'err err-fila', text: x.message })); });
    return fila;
  }
  function editorAprobaciones(s, d, pr) {
    // sí o no, y con «sí» el nombre del rol (el que ya tenga, o «coordinadora»): es el valor que se guarda, y la frase que
    // designa la sesión en cada máquina lo nombra
    var rol = (d.approvals || {}).relay_session;
    var box = el('div', { class: 'pila' }, selector(T('pantalla.quienReenviaElOk'), rol ? 'si' : '', [['', T('pantalla.quienReenviaElOkNo')], ['si', T('pantalla.quienReenviaElOkSi')]], function (x) { hoja(d, 'approvals', 'relay_session', x === 'si' ? (rol || 'coordinadora') : ''); render(); }, 'approvals.relay_session', pr));
    var ayuda = el('p', { class: 'muted', text: T('pantalla.quienReenviaElOkAyuda', { nombre: rol || 'coordinadora' }) });
    // sin volver a dibujar mientras se escribe (se perdería el foco): la ayuda se actualiza en el lugar
    if (rol) box.appendChild(campo(T('pantalla.quienReenviaElOkComoLaLlaman'), rol, function (v) {
      var nombre = String(v).trim() || 'coordinadora';
      hoja(d, 'approvals', 'relay_session', nombre);
      ayuda.textContent = T('pantalla.quienReenviaElOkAyuda', { nombre: nombre });
    }, 'approvals.relay_session.nombre', pr, { placeholder: T('pantalla.quienReenviaElOkEjemplo') }));
    box.appendChild(ayuda);
    // quién firma el commit de una corrida: el agente (sin valor, de fábrica) o la coordinadora, con su ok de guardar
    var commitLocal = (d.approvals || {}).local_commit;
    box.appendChild(selector(T('pantalla.commitLocal'), commitLocal === 'coordinator' ? 'coordinator' : 'agent', [['agent', T('pantalla.commitLocalAgente')], ['coordinator', T('pantalla.commitLocalCoordinadora')]], function (x) {
      // el agente es lo de fábrica: elegirlo saca la clave, salvo que el perfil ya lo dijera escrito
      hoja(d, 'approvals', 'local_commit', x === 'coordinator' ? 'coordinator' : (commitLocal === 'agent' ? 'agent' : ''));
      render();
    }, 'approvals.local_commit', pr));
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.commitLocalAyuda') }));
    // quién firma cada cosa (story 8.116): una fila por firma del catálogo, que va a la ventana del dueño (de fábrica),
    // se delega a la sesión que reenvía, o es sólo del dueño. Lo sólo del dueño no se ofrece para delegar (pasa primero
    // por la ventana), ni lo que no se firma desde la pestaña de otra sesión
    var ap = d.approvals || {};
    var ex = s.extras || {};
    var CAT = ex.firmas || [];
    var GRUPOS = ex.grupos || {};
    var orden = CAT.map(function (f) { return f.id; });
    var firma = ap.delegated_signing;
    // lo que el perfil ya delega, como lista; off, sin valor o la lista con off sola es ninguna. Un grupo de antes
    // (escape-phrases) cuenta por sus firmas, y se abre recién cuando se toca una de ellas
    var firmas = (Array.isArray(firma) ? firma : (typeof firma === 'string' && firma ? [firma] : [])).filter(function (v) { return v !== 'off'; });
    var abre = function (v) { return GRUPOS[v] ? GRUPOS[v].slice() : [v]; };
    var posDe = function (v) { return orden.indexOf(abre(v)[0]); };
    var delegadas = [];
    firmas.forEach(function (v) { abre(v).forEach(function (id) { if (delegadas.indexOf(id) < 0) delegadas.push(id); }); });
    var soloDueno = Array.isArray(ap.owner_only) ? ap.owner_only : [];
    // el nivel que rige: el mayor entre la tabla (signatures.js, LEVELS) y lo que sube el perfil (approvals.levels). La
    // coordinadora firma sola sólo la rutina: una firma que por lo que cubre llega a 2 o más no se ofrece para delegar
    var NIVELES = ex.niveles || [];
    var subidos = ap.levels && typeof ap.levels === 'object' && !Array.isArray(ap.levels) ? ap.levels : {};
    var efectivo = function (id, sub) { var l = NIVELES.filter(function (x) { return x.id === id; })[0]; if (!l) return 3; var n = (sub || subidos)[id]; return typeof n === 'number' && n > l.level ? n : l.level; };
    var nivelDelegado = function (f, sub) { return Math.max.apply(null, (f.covers || [f.id]).map(function (c) { return efectivo(c, sub); })); };
    // agrega en el orden del catálogo sin mover lo que ya estaba: prender y apagar deja el mismo archivo
    function enSuLugar(lista, id) {
      var i = 0;
      while (i < lista.length && posDe(lista[i]) < orden.indexOf(id)) i += 1;
      lista.splice(i, 0, id);
    }
    function ponerDelegada(id, si) {
      var lista = [];
      firmas.forEach(function (v) {
        if (si || abre(v).indexOf(id) < 0) { lista.push(v); return; }
        abre(v).forEach(function (x) { if (x !== id && lista.indexOf(x) < 0) lista.push(x); });
      });
      if (si) enSuLugar(lista, id);
      // una sola firma, como siempre, va suelta; la lista que ya era lista sigue siéndolo
      hoja(d, 'approvals', 'delegated_signing', !lista.length ? '' : (lista.length === 1 && (!Array.isArray(firma) || !firmas.length) ? lista[0] : lista));
    }
    function ponerSoloDueno(id, si) {
      var lista = soloDueno.filter(function (x) { return x !== id; });
      if (si) enSuLugar(lista, id);
      hoja(d, 'approvals', 'owner_only', lista.length ? lista : '');
    }
    box.appendChild(el('p', { class: 'sub-t', text: T('pantalla.firmasTitulo') }));
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.firmasAyuda') }));
    [['firmaVentana', 'firmaVentanaCosto'], ['firmaDelegadaOpcion', 'firmaDelegadaOpcionCosto'], ['firmaSoloDueno', 'firmaSoloDuenoCosto']].forEach(function (par) {
      box.appendChild(el('p', { class: 'muted' }, el('strong', { text: T('pantalla.' + par[0]) + ': ' }), el('span', { text: T('pantalla.' + par[1]) })));
    });
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.firmaDelegadaAviso') }));
    problemasEn(pr, 'approvals.delegated_signing').concat(problemasEn(pr, 'approvals.owner_only'), problemasEn(pr, 'approvals.levels')).forEach(function (x) { box.appendChild(el('p', { class: 'err', text: x.message })); });
    if (!CAT.length) box.appendChild(el('p', { class: 'err', text: ex.firmasMotivo ? T('pantalla.firmasSinCatalogoPor', { motivo: ex.firmasMotivo }) : T('pantalla.firmasSinCatalogo') }));
    else {
      box.appendChild(matrizCorta());
      // el nivel va en la misma tabla (story 2.79, AC 71): qué es cada nivel y quién lo firma, arriba de la tabla
      box.appendChild(el('p', { class: 'sub-d' }, el('strong', { text: T('pantalla.nivelesTitulo') + ': ' }), el('span', { text: T('pantalla.nivelesAyuda') })));
      box.appendChild(el('p', { class: 'muted', text: T('pantalla.nivelesQuienFirma') }));
      var t = tabla('firmas', T('pantalla.firmasTitulo'), [T('pantalla.firmasColFirma'), T('pantalla.nivelesColNivel'), T('pantalla.firmasColQuien')]);
      var queDe = function (f) { var q = T('pantalla.firmaQue.' + f.id); return q === 'pantalla.firmaQue.' + f.id ? f.approves : q; };
      var nivelQue = function (id) { var q = T('pantalla.nivelQue.' + id); if (q !== 'pantalla.nivelQue.' + id) return q; var l = NIVELES.filter(function (x) { return x.id === id; })[0]; return l ? l.approves : id; };
      // subir el nivel de lo que cubre «id» (approvals.levels): el selector empieza en el nivel de la tabla, así que sólo
      // deja subir, y volver al de la tabla saca el id del perfil. Lo delegado que deja de ser rutina sale de la lista en el
      // mismo cambio, como hace el lector al leerlo; el resto queda en su forma
      function cambiarNivel(id, base, x) {
        var n = numOTexto(x);
        var nuevo = {};
        Object.keys(subidos).forEach(function (k) { if (k !== id) nuevo[k] = subidos[k]; });
        if (n > base) nuevo[id] = n;
        hoja(d, 'approvals', 'levels', Object.keys(nuevo).length ? nuevo : '');
        var porId = {}; CAT.forEach(function (f) { porId[f.id] = f; });
        var quedan = []; var salio = false;
        firmas.forEach(function (v) {
          var ids = abre(v);
          var malos = ids.filter(function (k) { return porId[k] && nivelDelegado(porId[k], nuevo) >= 2; });
          if (!malos.length) { quedan.push(v); return; }
          salio = true;
          ids.forEach(function (k) { if (malos.indexOf(k) < 0 && quedan.indexOf(k) < 0) quedan.push(k); });
        });
        if (salio) hoja(d, 'approvals', 'delegated_signing', quedan.length ? quedan : '');
        render();
      }
      // la celda del nivel: un selector por cada cosa que cubre la fila, con todo lo que cubre (también lo que nunca se
      // delega, que igual se puede subir). Con una sola cosa, el selector se llama como la fila: la firma tiene un solo
      // nombre; con varias, cada una dice qué es
      function celdaDeNivel(ids, nombreDeLaFila) {
        var celda = el('div', { class: 'nivel', role: 'cell' });
        var mios = [];
        ids.forEach(function (id) {
          var l = NIVELES.filter(function (x) { return x.id === id; })[0];
          if (!l) return;
          var opciones = [1, 2, 3].filter(function (n) { return n >= l.level; }).map(function (n) { return [String(n), T('pantalla.nivel' + n)]; });
          var solo = ids.length === 1;
          var c = corto(solo ? nombreDeLaFila : nivelQue(id), String(efectivo(id)), opciones, function (x) { cambiarNivel(id, l.level, x); }, 'approvals.nivel.' + id, pr);
          mios = mios.concat(c.mios);
          celda.appendChild(solo ? c.sel : el('div', { class: 'forma' }, el('span', { class: 'muted', text: nivelQue(id) }), c.sel));
        });
        return { celda: celda, mios: mios };
      }
      // una fila por firma: sus formas (el guion y la frase del freno que cubren lo mismo) adentro, cada una con cómo se
      // pide y su propio selector, porque cada forma se delega o se reserva por separado
      var grupos = [];
      CAT.forEach(function (f) {
        var g = f.grupo || f.id;
        var ya = grupos.filter(function (x) { return x.clave === g; })[0];
        if (ya) ya.formas.push(f); else grupos.push({ clave: g, formas: [f] });
      });
      // por nivel, como la matriz: cada firma en el bloque del mayor nivel de sus formas, y cada bloque con su frase
      grupos.forEach(function (g) { g.nivel = Math.max.apply(null, g.formas.map(function (f) { return nivelDelegado(f); })); });
      // lo que la tabla de niveles cubre y ninguna firma del catálogo (la emergencia): su fila, sólo con el nivel
      var cubiertos = [];
      grupos.forEach(function (g) { g.clave.split(',').forEach(function (c) { cubiertos.push(c); }); });
      NIVELES.forEach(function (l) { if (cubiertos.indexOf(l.id) < 0) grupos.push({ clave: l.id, suelto: true, formas: [], nivel: efectivo(l.id) }); });
      // las firmas retiradas (ya no apagan nada) van juntas en un renglón al final; una con un valor guardado conserva su
      // fila, para poder quitarlo
      var esRetirada = function (f) { return /\(retirada/.test(String(f.approves || '')); };
      var guardada = function (f) { return soloDueno.indexOf(f.id) >= 0 || delegadas.indexOf(f.id) >= 0; };
      var retiradas = grupos.filter(function (g) { return !g.suelto && g.formas.length && g.formas.every(esRetirada) && !g.formas.some(guardada); });
      var bloque = 0;
      grupos.filter(function (g) { return retiradas.indexOf(g) < 0; }).sort(function (a, b) { return a.nivel - b.nivel; }).forEach(function (g) {
        if (g.nivel !== bloque) {
          bloque = g.nivel;
          t.appendChild(el('div', { class: 'r nivel-cab', role: 'row', 'data-nivel-bloque': String(bloque) }, el('div', { class: 'nivel-t', role: 'cell' }, el('b', { text: T('pantalla.firmasNivel' + bloque) }), el('span', { class: 'muted', text: T('pantalla.firmasNivel' + bloque + 'Frase') }))));
        }
        if (g.suelto) {
          var sn = celdaDeNivel([g.clave], nivelQue(g.clave));
          var suelta = renglon([el('div', { class: 'que', role: 'cell' }, el('b', { text: nivelQue(g.clave) })), sn.celda, el('div', { class: 'formas', role: 'cell' })], sn.mios);
          suelta.setAttribute('data-nivel-suelto', g.clave);
          t.appendChild(suelta);
          return;
        }
        var cabeza = g.formas.filter(function (f) { return f.id === g.clave; })[0] || g.formas[0];
        var formas = el('div', { class: 'formas', role: 'cell' });
        var mios = [];
        g.formas.forEach(function (f) {
          var rutina = nivelDelegado(f) === 1;
          // una delegada que ya no es rutina el lector la saca de la delegación: se muestra a la ventana, con su nivel
          var estado = soloDueno.indexOf(f.id) >= 0 ? 'dueno' : (delegadas.indexOf(f.id) >= 0 && rutina ? 'delegada' : '');
          var delegable = rutina && (estado === 'delegada' || (estado === '' && f.otherSession === 'yes'));
          // las que la coordinadora firma de fábrica (T-949): sin elegir nada van a ella; «Sólo del dueño» las devuelve, y
          // un nivel que el perfil sube también (lo mide la delegación con el nivel de la tabla)
          // owner_only de la firma alcanza también a sus formas (lost-run veta lost-run:particion, como la delegación)
          var madreSoloDueno = f.id.indexOf(':') > 0 && soloDueno.indexOf(f.id.split(':')[0]) >= 0;
          var deFabrica = f.porDefecto === true && estado !== 'dueno' && !madreSoloDueno && nivelDelegado(f) === nivelDelegado(f, {});
          var opciones = (deFabrica ? [['', T('pantalla.firmaCoordinadoraDeFabrica')]].concat(estado === 'delegada' ? [['delegada', T('pantalla.firmaDelegadaOpcion')]] : [])
            : [['', T('pantalla.firmaVentana')]].concat(delegable ? [['delegada', T('pantalla.firmaDelegadaOpcion')]] : [])).concat([['dueno', T('pantalla.firmaSoloDueno')]]);
          var como = T(f.kind === 'freno' ? 'pantalla.firmaComoFrase' : 'pantalla.firmaComoGuion');
          // dos formas del mismo tipo en la misma firma se distinguen por lo que aprueba cada una, sin el paréntesis del
          // final, que a veces nombra otra firma por su id (nunca un id a la vista)
          if (f !== cabeza && g.formas.filter(function (o) { return o.kind === f.kind; }).length > 1 && queDe(f) !== queDe(cabeza)) como = String(queDe(f)).replace(/\s*\([^)]*\)\s*$/, '') + ' — ' + como;
          var c = corto(queDe(f) + ' · ' + como, estado, opciones, function (x) {
            if ((x === 'delegada') !== (estado === 'delegada')) ponerDelegada(f.id, x === 'delegada');
            if ((x === 'dueno') !== (estado === 'dueno')) ponerSoloDueno(f.id, x === 'dueno');
            render();
          }, 'approvals.firma.' + f.id, pr);
          mios = mios.concat(c.mios);
          // una delegada que no se corre desde otra sesión no dice «no se puede delegar» al lado de «Delegada»: dice que no rinde.
          // «Pasala a la ventana para delegarla» sólo en la rutina, y el nivel sólo si no es el de su bloque
          var nota = estado === 'dueno' ? (rutina ? T('pantalla.firmaSoloDuenoNoSeDelega') : '') : (!rutina ? (nivelDelegado(f) !== g.nivel ? T('pantalla.firmaNoRutina', { nivel: nivelDelegado(f) }) : '') : (f.otherSession !== 'yes' ? T(estado === 'delegada' ? 'pantalla.firmaDelegadaNoDesdeOtraSesion' : 'pantalla.firmaNoDesdeOtraSesion') : ''));
          if (deFabrica) nota = '';
          formas.appendChild(el('div', { class: 'forma' }, el('span', { class: 'muted', text: como + (nota ? ' · ' + nota : '') }), c.sel));
        });
        var cn = celdaDeNivel(g.clave.split(','), queDe(cabeza));
        var fila = renglon([el('div', { class: 'que', role: 'cell' }, el('b', { text: queDe(cabeza) })), cn.celda, formas], cn.mios.concat(mios));
        fila.setAttribute('data-firma-grupo', g.clave);
        t.appendChild(fila);
      });
      if (retiradas.length) {
        var nombres = retiradas.map(function (g) { return String(queDe(g.formas[0])).replace(/\s*\([^)]*\)\s*$/, ''); }).join(' · ');
        t.appendChild(el('div', { class: 'r', role: 'row', 'data-firma-retiradas': String(retiradas.length) }, el('div', { class: 'que', role: 'cell' }, el('b', { text: T('pantalla.firmasRetiradas') })), el('div', { class: 'muted', role: 'cell', text: nombres })));
      }
      // lo guardado que el lector rechaza en su lista (su veredicto, que manda el servidor): su fila, con el error y cómo
      // quitarlo. «off» o un grupo valen en las delegadas y no en sólo del dueño, donde tumban la lista entera
      var rech = ex.rechazadas || {};
      var rechazada = function (lista, v) { return Object.prototype.hasOwnProperty.call(rech[lista] || {}, String(v)); };
      // «Quitar» saca el valor sólo de la lista donde el lector lo rechaza: un grupo vale en las delegadas aunque sobre
      // en sólo del dueño
      var raras = [];
      firmas.forEach(function (v) { if (rechazada('delegated_signing', v) && raras.indexOf(v) < 0) raras.push(v); });
      soloDueno.forEach(function (v) { if (rechazada('owner_only', v) && raras.indexOf(v) < 0) raras.push(v); });
      raras.forEach(function (v) {
        var fila = renglon([el('div', { class: 'que', role: 'cell' }, el('p', { class: 'err', text: T('pantalla.firmaDesconocida', { valor: String(v) }) })), el('div', { class: 'sel', role: 'cell' }, el('button', { class: 'sec', type: 'button', text: T('pantalla.quitar'), onclick: function () {
          var quedan = firmas.filter(function (x) { return x !== v || !rechazada('delegated_signing', x); });
          if (quedan.length !== firmas.length) hoja(d, 'approvals', 'delegated_signing', !quedan.length ? '' : (quedan.length === 1 && !Array.isArray(firma) ? quedan[0] : quedan));
          var sigue = soloDueno.filter(function (x) { return x !== v || !rechazada('owner_only', x); });
          if (sigue.length !== soloDueno.length) hoja(d, 'approvals', 'owner_only', sigue.length ? sigue : '');
          render();
        } }))], []);
        fila.setAttribute('data-firma-desconocida', String(v));
        t.appendChild(fila);
      });
      // la lista que el lector rechaza entera aunque cada valor valga solo: su fila, mientras la lista siga siendo la
      // que juzgó, con un botón por cada valor que, quitado, la deja aceptable
      ['delegated_signing', 'owner_only'].forEach(function (clave) {
        var e = (rech.enteras || {})[clave];
        var cruda = ap[clave];
        var hoy = (Array.isArray(cruda) ? cruda : (cruda === undefined || cruda === '' ? [] : [cruda])).map(String);
        if (!e || JSON.stringify(hoy) !== JSON.stringify(e.lista)) return;
        var botones = e.quitar.map(function (v) {
          return el('button', { class: 'sec', type: 'button', 'data-quitar': v, text: T('pantalla.quitar') + ' «' + v + '»', onclick: function () {
            var resto = hoy.filter(function (x) { return x !== v; });
            hoja(d, 'approvals', clave, resto.length ? resto : '');
            render();
          } });
        });
        var fila = renglon([el('div', { class: 'que', role: 'cell' }, el('p', { class: 'err', text: T('pantalla.firmaListaRechazada', { valores: e.lista.join(', ') }) })), el.apply(null, ['div', { class: 'sel', role: 'cell' }].concat(botones))], []);
        fila.setAttribute('data-firma-lista', clave);
        t.appendChild(fila);
      });
      box.appendChild(t);
    }
    if (delegadas.indexOf('refresh-after-main') >= 0) box.appendChild(el('p', { class: 'muted', text: T('pantalla.firmaDelegadaCosto') }));
    if (delegadas.length && !rol) box.appendChild(el('p', { class: 'err', text: T('pantalla.firmaDelegadaSinSesion') }));
    box.appendChild(editorMaquinasDelegadas(ap, ex, d, pr, delegadas.length > 0));
    return box;
  }
  // la matriz «¿Quién firma? En corto» de la guía del sitio, arriba de la lista: quién firma cada cosa según haya o no
  // coordinadora y estés o no. Sus celdas son las de la guía, y la prueba las compara
  var CORTO = [
    ['guardar', 'vos', 'espera', 'coordinadora', 'coordinadora', 'noAplica'],
    ['otraRevision', 'vos', 'espera', 'coordinadora', 'coordinadora', 'noAplica'],
    ['plan', 'propiaPlanEstas', 'propiaPlanNoEstas', 'coordinadoraPlan', 'coordinadoraPlan', 'revisionObligatoria'],
    ['planDelicado', 'vos', 'espera', 'vos', 'espera', 'revisionAvisa'],
    ['saltear', 'vos', 'espera', 'vos', 'espera', 'noAplica'],
    ['imposible', 'vos', 'espera', 'vos', 'espera', 'noAplica'],
    ['aMano', 'vos', 'espera', 'vos', 'espera', 'noAplica'],
    ['emergencia', 'terminal', 'espera', 'terminal', 'espera', 'noAplica'],
  ];
  function matrizCorta() {
    var C = function (k) { return T('pantalla.corto.' + k); };
    var m = el('div', { class: 'matriz', role: 'table', 'aria-label': C('titulo'), 'data-matriz': 'corta' });
    var h = el('div', { class: 'r h', role: 'row' });
    [0, 1, 2, 3, 4, 5].forEach(function (i) { h.appendChild(el('span', { role: 'columnheader', text: C('col' + i) })); });
    m.appendChild(h);
    CORTO.forEach(function (f) {
      var r = el('div', { class: 'r', role: 'row' }, el('span', { role: 'rowheader', text: C(f[0]) }));
      f.slice(1).forEach(function (k) { r.appendChild(el('span', { role: 'cell', text: C(k) })); });
      m.appendChild(r);
    });
    return el('div', { class: 'sub matriz-caja' }, el('p', { class: 'sub-t', text: C('titulo') }), el('p', { class: 'muted', text: C('intro') }), el('div', { class: 'matriz-scroll' }, m), el('p', { class: 'muted', text: C('nota') }));
  }
  // en qué máquinas vale lo delegado (approvals.delegated_machines): de fábrica, en ninguna. Las que el buzón de corridas
  // vio con su huella se agregan con un botón; otra, escribiendo su huella
  var NUEVA_MAQUINA = { id: '', label: '' };
  function editorMaquinasDelegadas(ap, ex, d, pr, hayDelegadas) {
    var lista = Array.isArray(ap.delegated_machines) ? ap.delegated_machines.slice() : [];
    var poner = function (l) { hoja(d, 'approvals', 'delegated_machines', l.length ? l : ''); };
    var box = el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.maquinasTitulo') }), el('p', { class: 'sub-d', text: T('pantalla.maquinasAyuda') }));
    problemasEn(pr, 'approvals.delegated_machines').forEach(function (x) { box.appendChild(el('p', { class: 'err', text: x.message })); });
    if (!lista.length) box.appendChild(el('p', { class: hayDelegadas ? 'err' : 'muted', text: hayDelegadas ? T('pantalla.maquinasNingunaConDelegadas') : T('pantalla.maquinasNinguna') }));
    lista.forEach(function (m, i) {
      // el nombre se cambia sin volver a dibujar (se perdería el foco)
      box.appendChild(el('div', { class: 'fila quitar' }, campo(m && m.id ? m.id : '', m && m.label, function (v) { var l = lista.slice(); l[i] = { id: m.id, label: v }; lista = l; poner(l); }, 'approvals.delegated_machines.' + i, pr, { placeholder: T('pantalla.maquinasNombre') }), quitar(function () { lista.splice(i, 1); poner(lista); render(); })));
    });
    var vistas = (ex.maquinas || []).filter(function (m) { return !lista.some(function (x) { return x && x.id === m.id; }); });
    if (vistas.length) {
      box.appendChild(el('p', { class: 'muted', text: T('pantalla.maquinasVistas') }));
      vistas.forEach(function (m) {
        // una huella que mandan dos carpetas no se agrega con un clic: una puede estar copiando la de otra
        if (m.choque) { box.appendChild(el('p', { class: 'err', text: T('pantalla.maquinasChoque', { huella: m.id, carpetas: m.choque.join(', ') }) })); return; }
        box.appendChild(el('div', { class: 'fila' }, el('span', { text: m.carpeta + ' · ' + m.id + ' ' }), el('button', { class: 'sec', type: 'button', text: T('pantalla.maquinasAgregar'), onclick: function () { poner(lista.concat([{ id: m.id, label: m.nombre || m.id }])); render(); } })));
      });
    } else box.appendChild(el('p', { class: 'muted', text: ex.buzonMedido ? T('pantalla.maquinasSinVistas') : T('pantalla.maquinasSinBuzon') }));
    if ((ex.sinHuella || []).length) {
      box.appendChild(el('p', { class: 'muted', text: T('pantalla.maquinasSinHuella') }));
      ex.sinHuella.forEach(function (m) { box.appendChild(el('p', { class: 'muted', text: m.carpeta + ': ' + (m.motivo || T('pantalla.maquinasSinHuellaVieja')) })); });
    }
    box.appendChild(el('div', { class: 'fila' },
      campo(T('pantalla.maquinasHuella'), NUEVA_MAQUINA.id, function (v) { NUEVA_MAQUINA.id = v; }, 'approvals.delegated_machines.nueva.id', pr, { placeholder: 'abcdefabcdefabcd' }),
      campo(T('pantalla.maquinasNombre'), NUEVA_MAQUINA.label, function (v) { NUEVA_MAQUINA.label = v; }, 'approvals.delegated_machines.nueva.label', pr),
      el('button', { class: 'sec', type: 'button', text: T('pantalla.maquinasAgregarPorHuella'), onclick: function () {
        // la forma la juzga el lector al revisar: acá sólo se pide que haya algo escrito
        var id = String(NUEVA_MAQUINA.id).trim(); var label = String(NUEVA_MAQUINA.label).trim();
        if (!id || !label) return;
        poner(lista.concat([{ id: id, label: label }]));
        NUEVA_MAQUINA = { id: '', label: '' };
        render();
      } })));
    return box;
  }
  function editorFrenoProduccion(s, d, pr) {
    // dos valores, cada uno con su costo debajo, en llano: quien elige tiene que entender qué acepta (decisión 17)
    var v = (d.guard || {}).update;
    var box = el('div', { class: 'pila' }, selector(T('pantalla.frenoProduccion'), v === 'auto' ? 'auto' : '', [['', T('pantalla.frenoProduccionPassword')], ['auto', T('pantalla.frenoProduccionAuto')]], function (x) { hoja(d, 'guard', 'update', x); }, 'guard.update', pr));
    box.appendChild(el('p', { class: 'muted' }, el('strong', { text: T('pantalla.frenoProduccionPassword') + ': ' }), el('span', { text: T('pantalla.frenoProduccionPasswordCosto') })));
    box.appendChild(el('p', { class: 'muted' }, el('strong', { text: T('pantalla.frenoProduccionAuto') + ': ' }), el('span', { text: T('pantalla.frenoProduccionAutoCosto') })));
    return box;
  }
  function editorDireccionSitio(s, d, pr) {
    var box = el('div', { class: 'pila' }, campo(T('pantalla.laDireccionDelSitio'), (d.site || {}).url, function (v) { hoja(d, 'site', 'url', v); }, 'site.url', pr));
    // la dirección que operations.json todavía declara y el perfil no: se dice, con el valor para copiarlo
    var ops = esObjeto(S.originales.sitio) && esObjeto(S.originales.sitio.site) ? S.originales.sitio.site.url : null;
    var propia = esObjeto(S.originales[s.id]) && esObjeto(S.originales[s.id].site) ? S.originales[s.id].site.url : null;
    if (typeof ops === 'string' && ops.trim() && !(typeof propia === 'string' && propia.trim())) box.appendChild(aviso('warn', T('pantalla.direccionSoloEnOperaciones', { url: ops.trim() }), ''));
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.direccionSitioAyuda') }));
    return box;
  }
  function editorPruebaAMano(s, d, pr) {
    var v = (d.qa || {}).manual_check;
    var box = el('div', { class: 'pila' }, selector(T('pantalla.pruebaAMano'), v === 'required' ? 'required' : '', [['', T('pantalla.pruebaAManoNo')], ['required', T('pantalla.pruebaAManoSi')]], function (x) { hoja(d, 'qa', 'manual_check', x); }, 'qa.manual_check', pr));
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.pruebaAManoAyuda') }));
    return box;
  }
  // los frenos y medidores (switches): un freno se deja como viene de fábrica o se enciende para todas las máquinas
  // —apagarlo no se ofrece: es de cada máquina, con su variable—; un medidor, además, se apaga. Debajo, qué hace cada uno
  // [clave, variable, fábrica, es freno], del lector
  var INTERRUPTORES = ${interruptores};
  var TEMAS = ${temas};
  var FRENOS = INTERRUPTORES.filter(function (x) { return x[3]; });
  var MEDIDORES = INTERRUPTORES.filter(function (x) { return !x[3]; });
  function editorInterruptores(s, d, pr) {
    var w = esObjeto(d.switches) ? d.switches : {};
    var box = el('div', { class: 'pila' });
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.interruptoresFrenos') }));
    FRENOS.forEach(function (f) {
      var v = w[f[0]];
      var fabrica = f[2] === 'on' ? T('pantalla.interruptoresDeFabricaEncendido') : T('pantalla.interruptoresDeFabricaApagado');
      // un valor escrito a mano que no es «on» (un «off») se muestra tal cual, y el revisor lo nombra
      var ops = [['', fabrica], ['on', T('pantalla.interruptoresEncendidoParaTodas')]];
      if (v !== undefined && v !== 'on') ops.push([String(v), String(v)]);
      box.appendChild(selector(T('pantalla.interruptor.' + f[0]), v === undefined ? '' : v, ops, function (x) { hoja(d, 'switches', f[0], x); }, 'switches.' + f[0], pr));
      box.appendChild(el('p', { class: 'muted', text: T('pantalla.interruptorAyuda.' + f[0]) + ' ' + T('pantalla.interruptoresApagarEnLaMaquina', { variable: f[1] }) }));
    });
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.interruptoresMedidores') }));
    MEDIDORES.forEach(function (m) {
      var v = w[m[0]];
      var ops = [['', T('pantalla.interruptoresDeFabricaEncendido')], ['on', T('pantalla.interruptoresEncendidoParaTodas')], ['off', T('pantalla.interruptoresApagadoParaTodas')]];
      if (v !== undefined && v !== 'on' && v !== 'off') ops.push([String(v), String(v)]);
      box.appendChild(selector(T('pantalla.interruptor.' + m[0]), v === undefined ? '' : v, ops, function (x) { hoja(d, 'switches', m[0], x); }, 'switches.' + m[0], pr));
      // uno sin variable (la sombra del riesgo) lo cambia cada máquina en su archivo de configuración
      var gana = m[1] ? T('pantalla.interruptoresLaMaquinaGana', { variable: m[1] }) : T('pantalla.interruptoresLaMaquinaSinVariable', { clave: 'switches.' + m[0] });
      box.appendChild(el('p', { class: 'muted', text: T('pantalla.interruptorAyuda.' + m[0]) + ' ' + gana }));
    });
    return box;
  }
  function editorCoordinacion(s, d, pr) {
    var box = el('div', { class: 'pila' }, campo(T('pantalla.coordinacionTope'), (d.coordination || {}).max_working, function (v) { hoja(d, 'coordination', 'max_working', v === '' ? '' : numOTexto(v)); }, 'coordination.max_working', pr, { inputmode: 'numeric' }));
    // los nombres de las sesiones nuevas: como hoy, un tema de fábrica o una lista propia escrita acá (un nombre por
    // renglón), que valida el mismo lector de la máquina al revisar. La lista de cada dev en su máquina sigue ganando
    var v = (d.coordination || {}).session_names;
    if (typeof v === 'string') v = v.trim().toLowerCase();
    var propia = Array.isArray(v);
    // la lista del perfil (lo de main) vuelve si se elige otra cosa y después «Lista propia» otra vez
    var orig = esObjeto(S.originales[s.id]) && esObjeto(S.originales[s.id].coordination) ? S.originales[s.id].coordination.session_names : undefined;
    var original = Array.isArray(orig) ? orig.slice() : [];
    var ops = [['', T('pantalla.nombresComoHoy')]].concat(Object.keys(TEMAS).map(function (id) { return [id, T('pantalla.nombresTema.' + id)]; }));
    if (!propia && v !== undefined && v !== '' && !TEMAS[v]) ops.push([String(v), String(v)]);
    ops.push(['__propia', T('pantalla.nombresListaPropiaOpcion')]);
    var muestra = el('p', { class: 'muted' });
    function ejemplo(x) {
      var nombres = x === '__propia' ? (d.coordination || {}).session_names : TEMAS[x];
      if (!Array.isArray(nombres) || !nombres.length) { muestra.textContent = T('pantalla.nombresEjemploComoHoy'); return; }
      var primeros = nombres.slice(0, 5).join(', ') + (nombres.length > 5 ? ', …' : '');
      muestra.textContent = T('pantalla.nombresEjemplo', { primeros: primeros, n: nombres.length, siguen: nombres.slice(0, 2).map(function (n) { return n + '-2'; }).join(', ') });
    }
    var sub = el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.nombresTitulo') }), el('p', { class: 'sub-d', text: T('pantalla.nombresAyuda') }),
      selector(T('pantalla.nombresDeDonde'), propia ? '__propia' : (v === undefined ? '' : v), ops, function (x) {
        hoja(d, 'coordination', 'session_names', x === '__propia' ? original.slice() : x);
        // el campo de la lista aparece o se va
        if ((x === '__propia') !== propia) render(); else ejemplo(x);
      }, 'coordination.session_names', pr));
    if (propia) {
      // un nombre por renglón: cada renglón recortado (también el fin de renglón de Windows), sin los vacíos
      sub.appendChild(el('div', { class: 'campo' }, el('label', { text: T('pantalla.nombresUnoPorRenglon') }),
        el('textarea', { rows: '6', 'data-path': 'coordination.session_names.lista', 'aria-label': T('pantalla.nombresUnoPorRenglon'), text: v.join('\n'), oninput: function (e) {
          hoja(d, 'coordination', 'session_names', String(e.target.value || '').split(/\r\n|\r|\n/).map(function (n) { return n.trim(); }).filter(function (n) { return n; }));
          ejemplo('__propia');
        } })));
    }
    sub.appendChild(muestra);
    ejemplo(propia ? '__propia' : v);
    box.appendChild(sub);
    // los pases adversariales a la vez (T-977, T-978): el tope (vacío, por la memoria de cada máquina) y el piso de memoria
    // libre para dar uno más. Cada máquina los pisa con los suyos
    box.appendChild(el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.pasesTitulo') }), el('p', { class: 'sub-d', text: T('pantalla.pasesAyuda') }),
      campo(T('pantalla.pasesTope'), (d.coordination || {}).max_passes, function (x) { hoja(d, 'coordination', 'max_passes', x === '' ? '' : numOTexto(x)); }, 'coordination.max_passes', pr, { inputmode: 'numeric' }),
      campo(T('pantalla.pasesPiso'), (d.coordination || {}).pass_min_free_pct, function (x) { hoja(d, 'coordination', 'pass_min_free_pct', x === '' ? '' : numOTexto(x)); }, 'coordination.pass_min_free_pct', pr, { inputmode: 'numeric' })));
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.coordinacionAyuda') }));
    return box;
  }
  // los dos topes del camino corto: un campo por tope, con su valor por defecto y su máximo; vacío saca la clave. El
  // máximo y el cruce entre los dos los valida el mismo lector de la máquina al revisar
  function editorCaminoCorto(s, d, pr) {
    var sp = d.short_path || {};
    var box = el('div', { class: 'pila' },
      campo(T('pantalla.caminoCortoDelegado'), sp.coordinator_max_files, function (v) { hoja(d, 'short_path', 'coordinator_max_files', v === '' ? '' : numOTexto(v)); }, 'short_path.coordinator_max_files', pr, { inputmode: 'numeric' }),
      campo(T('pantalla.caminoCortoMaximo'), sp.max_files, function (v) { hoja(d, 'short_path', 'max_files', v === '' ? '' : numOTexto(v)); }, 'short_path.max_files', pr, { inputmode: 'numeric' }));
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.caminoCortoAyuda') }));
    box.appendChild(aviso('warn', T('pantalla.caminoCortoNoSeAplicaSola')));
    return box;
  }
  function editorOficina(s, d, pr) {
    var box = el('div', { class: 'pila' }, campo(T('pantalla.oficinaCallada'), (d.office || {}).quiet_minutes, function (v) { hoja(d, 'office', 'quiet_minutes', v === '' ? '' : numOTexto(v)); }, 'office.quiet_minutes', pr, { inputmode: 'numeric' }));
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.oficinaAyuda') }));
    return box;
  }
  // lo asignado en vivo: si está prendido (sin declarar vale on) y cada cuántos minutos lo lee cada máquina
  function editorAsignados(s, d, pr) {
    var a = d.assigned || {};
    var box = el('div', { class: 'pila' },
      selector(T('pantalla.asignadosEnVivo'), a.live, [['', T('pantalla.asignadosSinDeclarar')], ['on', T('pantalla.asignadosOn')], ['off', T('pantalla.asignadosOff')]], function (v) { hoja(d, 'assigned', 'live', v); }, 'assigned.live', pr),
      campo(T('pantalla.asignadosCada'), a.every_minutes, function (v) { hoja(d, 'assigned', 'every_minutes', v === '' ? '' : numOTexto(v)); }, 'assigned.every_minutes', pr, { inputmode: 'numeric' }));
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.asignadosAyuda') }));
    return box;
  }
  // las tres claves de lo que la máquina limpia sola: un campo por clave; vacío saca la clave y vale el de fábrica. Los
  // rangos los valida el mismo lector de la máquina al revisar
  function editorMantenimiento(s, d, pr) {
    var m = d.maintenance || {};
    var box = el('div', { class: 'pila' },
      campo(T('pantalla.mantenimientoHoras'), m.worktree_idle_hours, function (v) { hoja(d, 'maintenance', 'worktree_idle_hours', v === '' ? '' : numOTexto(v)); }, 'maintenance.worktree_idle_hours', pr, { inputmode: 'numeric' }),
      campo(T('pantalla.mantenimientoDias'), m.temp_days, function (v) { hoja(d, 'maintenance', 'temp_days', v === '' ? '' : numOTexto(v)); }, 'maintenance.temp_days', pr, { inputmode: 'numeric' }),
      campo(T('pantalla.mantenimientoDisco'), m.disk_warn_percent, function (v) { hoja(d, 'maintenance', 'disk_warn_percent', v === '' ? '' : numOTexto(v)); }, 'maintenance.disk_warn_percent', pr, { inputmode: 'numeric' }));
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.mantenimientoAyuda') }));
    return box;
  }
  // el corte de la sesión en los puntos de control: «sin declarar» saca la clave y vale off, el de fábrica; el comentario
  // vivo de la ejecución: «sin declarar» vale on, el de fábrica
  function editorPipeline(s, d, pr) {
    var p = d.pipeline || {};
    var box = el('div', { class: 'pila' },
      selector(T('pantalla.pipelineCorte'), p.cut_session, [['', T('pantalla.pipelineCorteSinDeclarar')], ['off', T('pantalla.pipelineCorteOff')], ['on', T('pantalla.pipelineCorteOn')]], function (v) { hoja(d, 'pipeline', 'cut_session', v); }, 'pipeline.cut_session', pr),
      selector(T('pantalla.pipelineComentario'), p.status_comment, [['', T('pantalla.pipelineComentarioSinDeclarar')], ['on', T('pantalla.pipelineComentarioOn')], ['off', T('pantalla.pipelineComentarioOff')]], function (v) { hoja(d, 'pipeline', 'status_comment', v); }, 'pipeline.status_comment', pr));
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.pipelineAyuda') }));
    return box;
  }
  function editorAdo(s, d, pr) {
    var ex = s.extras || {};
    var box = el('div', { class: 'pila' }, campo(T('pantalla.laOrganizacionSuDireccionEn', { plataforma: 'Azure DevOps' }), (d.ado || {}).org, function (v) { hoja(d, 'ado', 'org', v); }, 'ado.org', pr));
    // de dónde sale cada dato: nombres de archivos que sólo le sirven a quien mantiene el arnés
    if (ex.proyecto || ex.pedidos) box.appendChild(el('details', { class: 'mas-info' }, el('summary', { text: T('pantalla.detalleTecnico') }),
      ex.proyecto ? el('p', { class: 'muted', text: T('pantalla.elProyecto') + ex.proyecto + '.' }) : null,
      ex.pedidos ? el('p', { class: 'muted', text: T('pantalla.losPedidosDeTrabajo') + ex.pedidos + '.' }) : null));
    return box;
  }
  function editorActualizacion(s, d, pr) {
    var u = d.update || {};
    return el('div', { class: 'pila' },
      selector(T('pantalla.queVersionTomaCadaMaquina2'), u.channel, [['', T('pantalla.sinDeclararEstable')], ['latest', T('pantalla.laUltimaCadaMaquinaToma')], ['stable', T('pantalla.estableSoloLasVersionesMarcadas')]], function (v) { hoja(d, 'update', 'channel', v); }, 'update.channel', pr),
      selector(T('pantalla.comoSeAplica'), u.apply, [['', T('pantalla.sinDeclararPreguntando')], ['auto', T('pantalla.solaLaMaquinaSeActualiza')], ['ask', T('pantalla.preguntandoLaMaquinaAvisaY')]], function (v) { hoja(d, 'update', 'apply', v); }, 'update.apply', pr));
  }
  function editorInstalacion(s, d, pr) {
    var ex = (s.extras || {}).perfiles || {};
    var box = el('div', { class: 'pila' }, selector(T('pantalla.cuantoInstalaElArnes'), (d.install || {}).profile, [['', T('pantalla.sinDeclararCompleto')], ['full', T('pantalla.completo')], ['minimal', T('pantalla.minimo')]], function (v) { hoja(d, 'install', 'profile', v); }, 'install.profile', pr));
    if (ex.motivo) box.appendChild(aviso('bad', T('pantalla.noSePudoLeerQue'), ex.motivo));
    var min = ex.minimal || []; var full = ex.full || [];
    var clave = function (f) { return f.title + '\u0000' + f.does; };
    var enMin = {}; min.forEach(function (f) { enMin[clave(f)] = true; });
    var suma = full.filter(function (f) { return !enMin[clave(f)]; });
    // las dos listas, plegadas; a la vista, cuántas son y tres ejemplos de lo que se pierde con el mínimo
    var ejemplos = suma.slice(0, 3).map(function (f) { return dePieza(f, 'title'); }).filter(Boolean);
    if (suma.length) box.appendChild(el('p', { class: 'muted', text: T('pantalla.instalacionQueSePierde', { n: suma.length, total: min.length + suma.length }) + (ejemplos.length ? T('pantalla.instalacionPorEjemplo') + ejemplos.join(' · ') + '.' : '') }));
    box.appendChild(el('details', { class: 'mas-info' }, el('summary', { text: T('pantalla.elMinimoTrae', { n: min.length }) }), porGrupo(min)));
    box.appendChild(el('details', { class: 'mas-info' }, el('summary', { text: T('pantalla.elCompletoSumaEstas', { n: suma.length }) }), porGrupo(suma)));
    return box;
  }
  // los grupos de lo que instala el arnés, en el orden en que se muestran; uno que la pantalla no conoce va al final
  var GRUPOS = [['safety', T('pantalla.frenosDeSeguridad')], ['assistant', T('pantalla.comoContestaYTrabajaEl')], ['notices', T('pantalla.avisosAlArrancarYAl')], ['pipeline', T('pantalla.revisoresYPipeline')],
    ['memory', T('pantalla.memoriaEntreSesiones')], ['time', T('pantalla.registroDeTiempo')], ['install', T('pantalla.instalacionYActualizacion')], ['codex', T('pantalla.codex')]];
  /** Un texto de una pieza en el idioma de la página: el inglés de «en» si la página está en inglés y la pieza lo trae. */
  function dePieza(f, k) { return IDIOMA !== 'es' && f.en && f.en[k] ? f.en[k] : f[k]; }
  /** Si viene prendida o apagada y dónde se cambia: lo de la organización, en Configuración; lo de una máquina, se dice. */
  function dondeSeCambia(f) {
    var pestana = function (idSeccion) { var t = PESTANAS.filter(function (p) { return p[2].indexOf(idSeccion) >= 0; })[0]; return t ? t[1] + ' → ' : ''; };
    var base = f.default === 'off' ? T('pantalla.vieneApagado') : String(f.when || '').indexOf('integration:') === 0 ? T('pantalla.vieneConSuIntegracion') : T('pantalla.vienePrendido');
    if (f.site_section) return base + T('pantalla.seCambiaEnConfiguracion') + pestana(f.site_section) + (PLANO[f.site_section] ? PLANO[f.site_section].t : f.site_section) + '.';
    var resto = f.switch ? T('pantalla.soloEnTuMaquinaCon') + dePieza(f, 'switch') + '.' : T('pantalla.esParteDelArnesNo');
    var pend = f.site_pending ? T('pantalla.pendienteQueSePuedaCambiar') + ((PESTANAS.filter(function (p) { return p[0] === f.site_pending; })[0] || [])[1] || f.site_pending) + '.' : '';
    return base + resto + pend;
  }
  function porGrupo(lista) {
    var cont = el('div', { class: 'pila' });
    var conocidos = GRUPOS.map(function (g) { return g[0]; });
    GRUPOS.concat([[null, T('pantalla.otras')]]).forEach(function (g) {
      var xs = lista.filter(function (f) { return g[0] ? f.group === g[0] : conocidos.indexOf(f.group) < 0; });
      if (!xs.length) return;
      var ul = el('ul', { class: 'efectos' });
      xs.forEach(function (f) { ul.appendChild(el('li', {}, el('details', {}, el('summary', { text: dePieza(f, 'title') }), el('p', { text: dePieza(f, 'does') }), el('p', { class: 'muted', text: dondeSeCambia(f) })))); });
      cont.appendChild(el('details', { class: 'grupo' }, el('summary', { text: g[1] + ' (' + xs.length + ')' }), ul));
    });
    if (!lista.length) cont.appendChild(el('p', { class: 'muted', text: T('pantalla.nada') }));
    return cont;
  }
  // la marca: nombre, logo (una ruta del repo de operaciones) y qué hacer con el logo en el tema oscuro
  function editorOrganizacion(s, d, pr) {
    var b = esObjeto(d.site) && esObjeto(d.site.brand) ? d.site.brand : {};
    var poner = function (k, v) {
      if (v === '' || v == null) { if (esObjeto(d.site) && esObjeto(d.site.brand)) { delete d.site.brand[k]; if (!Object.keys(d.site.brand).length) delete d.site.brand; } return; }
      if (!esObjeto(d.site)) d.site = {};
      if (!esObjeto(d.site.brand)) d.site.brand = {};
      d.site.brand[k] = v;
    };
    var box = el('div', { class: 'pila' },
      campo(T('pantalla.elNombreDeLaOrganizacion'), b.name, function (v) { poner('name', String(v).trim()); }, 'site.brand.name', pr, { placeholder: T('pantalla.comoQueresQueSeLea') }),
      campo(T('pantalla.elLogoSuRutaEn'), b.logo, function (v) { poner('logo', String(v).trim()); }, 'site.brand.logo', pr, { placeholder: T('pantalla.marcaLogoPng') }),
      selector(T('pantalla.enElTemaOscuro'), b.dark, [['', T('pantalla.sinDeclararInvertirlo')], ['invert', T('pantalla.invertirloParaUnLogoOscuro')], ['keep', T('pantalla.dejarloComoEstaParaUn')]], function (v) { poner('dark', v); }, 'site.brand.dark', pr));
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.elArchivoDelLogoEntra') }));
    if (b.logo) box.appendChild(el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.asiSeVeHoy') }), el('img', { class: 'logo logo-previa' + (b.dark === 'keep' ? '' : ' invierte'), src: '/marca/logo', alt: b.name || T('pantalla.elLogoDeLaOrganizacion') })));
    return box;
  }
  function editorHilos(s, d, pr) {
    var mb = (d.site || {}).mailbox || {};
    return el('div', { class: 'pila' }, selector(T('pantalla.bajarLasConversaciones'), mb.threads === undefined ? '' : String(mb.threads), [['', T('pantalla.hilosDeFabrica')], ['true', T('pantalla.siBajaTambienLoQue')], ['false', T('pantalla.noSoloLosNumerosDe')]], function (v) {
      if (!esObjeto(d.site)) d.site = {};
      if (v === '') { if (esObjeto(d.site.mailbox)) delete d.site.mailbox.threads; return; }
      if (!esObjeto(d.site.mailbox)) d.site.mailbox = {};
      d.site.mailbox.threads = v === 'true';
    }, 'site.mailbox.threads', pr));
  }
  function editorAplicar(s, d, pr) {
    var st = d.site || {};
    return el('div', { class: 'pila' }, selector(T('pantalla.losCambiosDeQuienMantiene'), st.auto_apply === undefined ? '' : String(st.auto_apply), [['', T('pantalla.aplicarDeFabrica')], ['false', T('pantalla.noQuedaElPedidoPara')], ['true', T('pantalla.siSeAplicanSolosEl')]], function (v) {
      if (!esObjeto(d.site)) d.site = {};
      if (v === '') { delete d.site.auto_apply; return; }
      d.site.auto_apply = v === 'true';
    }, 'site.auto_apply', pr), el('p', { class: 'muted', text: T('pantalla.quedaEscritoQuienPidioCada') }));
  }
  // una casilla por ficha; tildada = se muestra. Lo destildado es site.hidden_cards, en el orden de la lista.
  function editorFichas(s, d, pr) {
    var ex = s.extras || {};
    var todas = Array.isArray(ex.fichas) ? ex.fichas : [];
    var ocultas = ((d.site || {}).hidden_cards || []).slice();
    var box = el('div', { class: 'pila' });
    if (!todas.length) { box.appendChild(el('p', { class: 'muted', text: T('pantalla.sinListaDeFichas') })); return box; }
    var grupos = [['arnes', T('pantalla.enArnes')], ['proyectos', T('pantalla.enProyectos')], ['corridas', T('pantalla.enCorridas')]];
    grupos.forEach(function (g) {
      var fs = todas.filter(function (f) { return f.pestana === g[0]; });
      if (!fs.length) return;
      // cada grupo plegado: todas vienen marcadas y casi nadie las toca
      var grupo = el('details', { class: 'mas-info fichas-grupo' }, el('summary', { text: g[1] + ' · ' + T('pantalla.fichasDelGrupo', { n: fs.length, visibles: fs.filter(function (f) { return ocultas.indexOf(f.id) < 0; }).length }) }));
      box.appendChild(grupo);
      fs.forEach(function (f) {
        var c = el('input', { type: 'checkbox', 'aria-label': f.titulo, 'data-path': 'site.hidden_cards.' + f.id, onchange: function (e) {
          var ya = ((d.site || {}).hidden_cards || []).filter(function (x) { return x !== f.id; });
          if (!e.target.checked) ya.push(f.id);
          var orden = todas.map(function (x) { return x.id; });
          ya = ya.filter(function (x) { return orden.indexOf(x) >= 0; }).sort(function (a, b) { return orden.indexOf(a) - orden.indexOf(b); }).concat(ya.filter(function (x) { return orden.indexOf(x) < 0; }));
          if (!esObjeto(d.site)) d.site = {};
          if (ya.length) d.site.hidden_cards = ya; else { delete d.site.hidden_cards; if (!Object.keys(d.site).length) delete d.site; }
        } });
        c.checked = ocultas.indexOf(f.id) < 0;
        // el nombre en llano; al lado, cómo se llama en el tablero, para encontrarla ahí
        var llano = Object.prototype.hasOwnProperty.call(TX, 'fichaLlana.' + f.id) ? TX['fichaLlana.' + f.id] : f.titulo;
        // cada ficha en su renglón: un <label> solo no corta, y seguidas se leían como un párrafo
        grupo.appendChild(el('div', { class: 'ficha-renglon' }, el('label', {}, c, el('span', { text: ' ' + llano }), llano !== f.titulo ? el('span', { class: 'muted', text: ' — ' + T('pantalla.fichaEnElTablero', { titulo: f.titulo }) }) : el('span', { class: 'muted', text: ' — ' + f.paraQue }))));
      });
    });
    var raras = ocultas.filter(function (id) { return !todas.some(function (f) { return f.id === id; }); });
    if (raras.length) box.appendChild(el('p', { class: 'muted', text: T('pantalla.fichasOcultasDesconocidas', { ids: raras.join(', ') }) }));
    return box;
  }

  function editorActualizacionSitio(s, d, pr) {
    var st = d.site || {};
    return el('div', { class: 'pila' }, selector(T('pantalla.comoSeActualizaElSitio'), st.update === undefined ? '' : String(st.update), [['', T('pantalla.sinDeclararSoloAviso')], ['auto', T('pantalla.automaticoElNocturnoInstalaLa')], ['notice', T('pantalla.soloAvisoElSitioDice')]], function (v) {
      if (!esObjeto(d.site)) d.site = {};
      if (v === '') { delete d.site.update; return; }
      d.site.update = v;
    }, 'site.update', pr), el('p', { class: 'muted', text: T('pantalla.elAutomaticoPideElNocturno') }));
  }
  // lo que trae la organización en el repo del equipo (AC 17): se mira y se abre en el repo, no se edita acá
  function tablaDeContenido(filas) {
    var sec = el('section', { class: 'card form-block', id: 'contenido' }, el('div', { class: 'fb-head' }, el('div', {}, el('h4', { text: T('pantalla.loQueTraeLaOrganizacion') }), el('p', { class: 'reach', text: T('pantalla.skillsRevisoresGuiasDeAlta') }))));
    if (!filas || !filas.length) { sec.appendChild(el('p', { class: 'muted', text: filas ? T('pantalla.nadaQueMostrar') : T('pantalla.elRepoDelEquipoTodavia') })); return sec; }
    var tabla = el('table', { class: 'tabla' }); var thead = el('thead', {}); var tr = el('tr', {});
    [T('pantalla.queEs'), T('pantalla.dondeEsta')].forEach(function (t) { tr.appendChild(el('th', { text: t })); }); thead.appendChild(tr); tabla.appendChild(thead);
    var tbody = el('tbody', {});
    filas.forEach(function (f) { var ruta = f.enlace ? el('a', { href: f.enlace, text: f.ruta }) : el('span', { text: f.ruta }); tbody.appendChild(el('tr', {}, el('td', { text: f.tipo }), el('td', {}, ruta))); });
    tabla.appendChild(tbody); sec.appendChild(el('div', { class: 'tbl-wrap' }, tabla));
    return sec;
  }
  // ── los nombres en lugar de los números: los pipelines de un proyecto y los nombres de los pasos, pedidos una vez ──
  var PIPES = {}; var PASOS = {};
  // los tipos de pedido y los campos de cada tipo, pedidos una vez por página y por destino: { estado: 'cargando' | 'listo', r }.
  // Con organización y proyecto se leen de ese proyecto; sin ellos, de los proyectos de los productos
  var TIPOS_PEDIDO = {}; var CAMPOS_PEDIDO = {};
  function claveDeDestino(destino) { return destino ? destino.org + '\u0000' + destino.project : ''; }
  function tiposDePedidoLeidos(destino) {
    var k = claveDeDestino(destino);
    if (!TIPOS_PEDIDO[k]) { TIPOS_PEDIDO[k] = { estado: 'cargando' }; api('/tipos-de-pedido', destino ? { org: destino.org, project: destino.project } : {}).then(function (r) { TIPOS_PEDIDO[k] = { estado: 'listo', r: r }; render(); }); }
    return TIPOS_PEDIDO[k];
  }
  function camposDeTipoLeidos(tipo, destino) {
    var k = tipo + '\u0000' + claveDeDestino(destino);
    var cuerpo = destino ? { tipo: tipo, org: destino.org, project: destino.project } : { tipo: tipo };
    if (!CAMPOS_PEDIDO[k]) { CAMPOS_PEDIDO[k] = { estado: 'cargando' }; api('/campos-de-pedido', cuerpo).then(function (r) { CAMPOS_PEDIDO[k] = { estado: 'listo', r: r }; render(); }); }
    return CAMPOS_PEDIDO[k];
  }
  /** Los pipelines de un proyecto de Azure DevOps: null sin organización o proyecto; { estado: 'cargando' | 'listo', r }. */
  function pipelinesDe(org, proyecto) {
    if (!org || !proyecto) return null;
    var k = org + '\u0000' + proyecto;
    if (!PIPES[k]) { PIPES[k] = { estado: 'cargando' }; api('/pipelines', { org: org, project: proyecto }).then(function (r) { PIPES[k] = { estado: 'listo', r: r }; render(); }); }
    return PIPES[k];
  }
  function listaDePipelines(L) { return L && L.estado === 'listo' && L.r && L.r.ok && Array.isArray(L.r.pipelines) ? L.r.pipelines : null; }
  /** Los nombres de los pasos de un pipeline guardado («proyecto/nombre»): {} mientras no se sepan. */
  function pasosDe(pipeline) {
    if (!pipeline) return {};
    if (!PASOS[pipeline]) { PASOS[pipeline] = { nombres: {} }; api('/pasos', { pipeline: pipeline }).then(function (r) { if (r && r.ok && r.nombres && typeof r.nombres === 'object') { PASOS[pipeline] = { nombres: r.nombres }; render(); } }); }
    return PASOS[pipeline].nombres;
  }
  // el pipeline de pruebas completas de un repo: en Azure se elige de la lista del proyecto por su nombre y se guarda su
  // número; sin la lista, se escribe el número y la pantalla dice por qué. En GitHub es el nombre del control obligatorio
  function campoPipeline(e, p, pr) {
    var r = e.repo || {};
    var escribir = function (v) { var t = String(v).trim(); if (!t) delete e.full_tests_pipeline; else e.full_tests_pipeline = /^\d+$/.test(t) && r.platform === 'azure' ? Number(t) : t; };
    if (r.platform !== 'azure') return campo(T('pantalla.controlObligatorioDeLasPruebas'), e.full_tests_pipeline, escribir, p, pr, { placeholder: T('pantalla.elNombreDelControlEn') });
    var L = pipelinesDe(r.org, r.project);
    var lista = listaDePipelines(L);
    var actual = e.full_tests_pipeline;
    if (lista) {
      var porNombre = lista.filter(function (x) { return x.nombre === actual; })[0];
      var valor = actual == null ? '' : porNombre ? String(porNombre.id) : String(actual);
      var opciones = [['', T('pantalla.ninguno')]].concat(lista.map(function (x) { return [String(x.id), x.nombre + (x.carpeta ? ' · ' + x.carpeta : '')]; }));
      if (valor && !lista.some(function (x) { return String(x.id) === valor; })) opciones.push([valor, (typeof actual === 'number' ? T('pantalla.elPipeline') + actual : actual) + T('pantalla.noEstaEnElProyecto')]);
      return selector(T('pantalla.pipelineDePruebasCompletas'), valor, opciones, function (v) { if (!v) delete e.full_tests_pipeline; else e.full_tests_pipeline = /^\d+$/.test(v) ? Number(v) : v; }, p, pr);
    }
    var box = campo(T('pantalla.pipelineDePruebasCompletasSu'), actual, escribir, p, pr, { placeholder: T('pantalla.numeroDelPipeline'), inputmode: 'numeric' });
    if (!L) box.appendChild(el('p', { class: 'muted', text: T('pantalla.completaLaOrganizacionYEl') }));
    else if (L.estado === 'cargando') box.appendChild(el('p', { class: 'muted', text: T('pantalla.buscandoLosPipelinesDelProyecto') }));
    else box.appendChild(el('div', { class: 'aviso', text: (L.r && L.r.message) || T('pantalla.noSePudoTraerLa') }));
    return box;
  }
  var REGLAS = [['automatico', T('pantalla.automaticoElServidorSiLa')], ['siempre-en-la-maquina', T('pantalla.siempreEnLaMaquina')], ['confiar-en-el-servidor', T('pantalla.confiarEnElServidor')]];
  var REGLAS_CORTAS = [['automatico', T('pantalla.automatico2')], ['siempre-en-la-maquina', T('pantalla.siempreEnLaMaquina')], ['confiar-en-el-servidor', T('pantalla.confiarEnElServidor')]];
  // los repos abiertos con ✎, por su lugar en la lista; sacar uno los cierra a todos (los lugares se corren)
  var ABIERTOS = {};
  // las pruebas completas de un repo: su pipeline; sin pipeline, qué pasa con la regla que le toca (la suya; si no, la
  // de la organización; si no, automático), con la respuesta del lector que el servidor manda en «sinPipeline»
  function pruebasDe(e, r, ms, sp) {
    var pl = e.full_tests_pipeline;
    var regla = e.rule != null ? e.rule : ms.default != null ? ms.default : 'automatico';
    if (pl != null && pl !== '') {
      var lista = typeof pl === 'number' ? listaDePipelines(pipelinesDe(r.org, r.project)) : null;
      var nombre = lista && lista.filter(function (x) { return String(x.id) === String(pl); })[0];
      // con «siempre en la máquina» el merge no mira el pipeline: se muestra atenuado y con su nota
      return { declarado: true, noUsado: regla === 'siempre-en-la-maquina', texto: nombre ? nombre.nombre : typeof pl === 'number' ? T('pantalla.elPipeline') + pl : String(pl) };
    }
    var que = sp && sp[regla];
    return { declarado: false, texto: que === 'machine' ? T('pantalla.correnEnLaMaquinaDelDev') : que === 'server-if-any-check' ? T('pantalla.elServidorSiLaRama') : T('pantalla.sinPipeline') };
  }
  // story 2.59.2: qué hace la regla elegida, con la respuesta del lector que el servidor manda en «queHace» (como la nota
  // «sin pipeline»). La organización sin declarar es automático. Un repo sin regla propia dice qué hace la de la
  // organización (story 2.61.3): «como la organización: …», con la regla de arriba de ese momento. Sin esa respuesta (un
  // lector anterior), o con un valor que la pantalla no conoce, ninguna línea
  var QUE_HACE = { 'server-if-required': 'pantalla.queHaceAutomatico', 'machine-always': 'pantalla.queHaceSiempre', 'server-only': 'pantalla.queHaceConfiar' };
  function textoQueHace(regla, qh) {
    var k = QUE_HACE[qh[regla == null || regla === '' ? 'automatico' : regla]];
    return k ? T(k) : null;
  }
  function queHace(regla, qh, deRepo, deLaOrg) {
    if (!qh) return null;
    var vacia = regla == null || regla === '';
    var texto = vacia && deRepo ? textoQueHace(deLaOrg, qh) : textoQueHace(regla, qh);
    if (!texto) return null;
    return el('span', { class: 'que-hace', text: vacia && deRepo ? T('pantalla.comoLaOrganizacion', { queHace: texto }) : texto });
  }
  function editorSuites(s, d, pr) {
    MOSTRADOS = [];
    var box = el('div', { class: 'pila' });
    // con otra forma (no es un objeto, repos no es una lista, una entrada no es un objeto) se edita sólo como texto
    if ('merge_suites' in d && (!esObjeto(d.merge_suites) || (d.merge_suites.repos !== undefined && (!Array.isArray(d.merge_suites.repos) || d.merge_suites.repos.some(function (e) { return !esObjeto(e); }))))) {
      box.appendChild(el('p', { class: 'muted', text: T('pantalla.estaParteDelArchivoNo') }));
      box.appendChild(restoYTexto(s, d, pr, 'merge_suites', T('pantalla.lasSuitesAlMergearComo')));
      return box;
    }
    d.merge_suites = d.merge_suites || {};
    var ms = d.merge_suites;
    var qh = s.extras && s.extras.queHace;
    var deOrg = selector(T('pantalla.laReglaDeLaOrganizacion'), ms.default, [['', T('pantalla.sinDeclararAutomatico')]].concat(REGLAS), function (v) { if (v) ms.default = v; else delete ms.default; render(); }, 'merge_suites.default', pr);
    var lineaOrg = queHace(ms.default, qh, false);
    if (lineaOrg) deOrg.appendChild(lineaOrg);
    box.appendChild(deOrg);
    var sub = el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.porRepo') }), el('p', { class: 'sub-d', text: T('pantalla.cadaRepoUsaLaRegla') }));
    ms.repos = ms.repos || [];
    if (!ms.repos.length) sub.appendChild(el('p', { class: 'muted', text: T('pantalla.ningunRepoTodavia') }));
    // story 2.59: un renglón por repo (dónde, el repo entero, la regla, las pruebas completas, ✎ y ✕); ✎ abre los campos
    // debajo. Se abre solo un repo con un problema en su ruta o sin organización o nombre (el recién agregado)
    var t = tabla('repos', T('pantalla.porRepo'), ms.repos.length ? [T('pantalla.donde'), T('pantalla.repo2'), T('pantalla.regla2'), T('pantalla.pruebasCompletas'), ''] : null);
    var sp = s.extras && s.extras.sinPipeline;
    ms.repos.forEach(function (e, i) {
      var at = 'merge_suites.repos.' + i;
      var r = esObjeto(e.repo) ? e.repo : {};
      var gh = r.platform === 'github';
      var texto = [r.org, gh ? null : r.project, r.repo].filter(function (x) { return x != null && x !== ''; }).join(' / ');
      var suyos = (pr || []).filter(function (x) { return x.path === at || String(x.path).indexOf(at + '.') === 0; });
      var abierto = ABIERTOS[i] === true || suyos.length > 0 || !r.org || !r.repo;
      var regla = corto(T('pantalla.regla2') + ' · ' + texto, e.rule, [['', T('pantalla.laDeLaOrganizacion')]].concat(REGLAS_CORTAS), function (v) { if (v) e.rule = v; else delete e.rule; render(); }, at + '.rule', pr);
      var pc = pruebasDe(e, r, ms, sp);
      var editar = el('button', { class: 'editar', type: 'button', text: '✎', title: T('pantalla.editarElRepo'), 'aria-label': T('pantalla.editarElRepo') + ' ' + texto, 'aria-expanded': abierto ? 'true' : 'false', onclick: function () { ABIERTOS[i] = !abierto; render(); } });
      var sacar = el('button', { class: 'quitar-fila', type: 'button', text: '✕', title: T('pantalla.quitarElRepo'), 'aria-label': T('pantalla.quitarElRepo') + ' ' + texto, onclick: function () { ms.repos.splice(i, 1); ABIERTOS = {}; render(); } });
      var celdas = [el('div', { class: 'donde', role: 'cell' }, el('span', { class: 'ic', role: 'img', title: gh ? 'GitHub' : 'Azure DevOps', 'aria-label': gh ? 'GitHub' : 'Azure DevOps', text: gh ? 'GH' : 'Az' })),
        el('div', { class: 'repo-t', role: 'cell', title: texto, text: texto }), el('div', { class: 'regla', role: 'cell' }, regla.sel, queHace(e.rule, qh, true, ms.default)),
        pc.noUsado
          ? el('div', { class: 'pc', role: 'cell', title: pc.texto + ' · ' + T('pantalla.noSeUsaConEstaRegla') }, el('span', { class: 'ignorado', text: pc.texto }), el('span', { class: 'nota', text: T('pantalla.noSeUsaConEstaRegla') }))
          : el('div', { class: 'pc' + (pc.declarado ? '' : ' vacio'), role: 'cell', title: pc.texto, text: pc.texto }), el('div', { class: 'acc', role: 'cell' }, editar, sacar)];
      // los campos se arman antes que los mensajes del renglón: los que se dibujan junto a su campo no se repiten abajo
      if (abierto) celdas.push(el('div', { class: 'edit' }, repoFila(T('pantalla.repoNumero') + (i + 1), '', e.repo, function (v) { e.repo = v; }, at + '.repo', pr),
        campoPipeline(e, at + '.full_tests_pipeline', pr), el('div', { class: 'listo' }, el('button', { class: 'sec', type: 'button', text: T('pantalla.listo'), onclick: function () { ABIERTOS[i] = false; render(); } }))));
      var resto = suyos.filter(function (x) { return MOSTRADOS.indexOf(x) < 0 || regla.mios.indexOf(x) >= 0; });
      MOSTRADOS = MOSTRADOS.concat(resto);
      t.appendChild(renglon(celdas, resto.map(function (x) { return { message: (x.donde && regla.mios.indexOf(x) < 0 ? x.donde + ': ' : '') + x.message }; }), abierto ? 'abierto' : ''));
    });
    sub.appendChild(t);
    sub.appendChild(el('button', { class: 'mas', type: 'button', text: T('pantalla.agregarRepo'), onclick: function () { ms.repos.push({ repo: { platform: '', org: '', project: '', repo: '' }, rule: 'automatico' }); ABIERTOS[ms.repos.length - 1] = true; render(); } }));
    box.appendChild(sub);
    problemasEn(pr, 'merge_suites.repos').forEach(function (x) { box.appendChild(el('div', { class: 'err', text: x.message })); });
    box.appendChild(restoYTexto(s, d, pr, 'merge_suites', T('pantalla.lasSuitesAlMergearComo')));
    return box;
  }
  // la pantalla habla en niveles (copia de LEVELS de models.js, en el orden de MODELOS: cada nivel es el modelo
  // de su posición). Lo guardado con un nombre se muestra y se propone como su nivel
  var MODELOS = ['haiku', 'sonnet', 'opus', 'fable'];
  var NIVELES = ['economy', 'balanced', 'strong', 'max'];
  function nivelDe(v) { var i = MODELOS.indexOf(v); return i >= 0 ? NIVELES[i] : v; }
  function modeloDe(v) { var i = NIVELES.indexOf(v); return i >= 0 ? MODELOS[i] : (MODELOS.indexOf(v) >= 0 ? v : null); }
  function nombreNivel(v) { return NIVELES.indexOf(nivelDe(v)) >= 0 ? T('pantalla.nivel.' + nivelDe(v)) : v; }
  function enNiveles(v) {
    if (typeof v === 'string') return nivelDe(v);
    if (!esObjeto(v)) return v;
    Object.keys(v).forEach(function (k) { if (k !== 'fable_question' && k.charAt(0) !== '_') v[k] = enNiveles(v[k]); });
    return v;
  }
  // el nombre llano de cada revisor, por su identificador sin el prefijo de quien lo publica; uno que no está acá se
  // muestra con su identificador
  var REVISOR = {
    'ac-coverage-checker': T('pantalla.queCadaCriterioDeLa'), 'deferral-tracker': T('pantalla.loQueLaStoryDejo'),
    'dod-runtime-checker': T('pantalla.queSeProboAndandoNo'), 'e2e-realness-checker': T('pantalla.queLasPruebasDePunta'),
    'plugin-security-basics': T('pantalla.seguridadBasicaDelCambio'), 'plugin-tests-coverage': T('pantalla.queLasPruebasCubranLo'),
    'retrospective-capturer': T('pantalla.loAprendidoDespuesDeCada'), 'signed-scope-audit': T('pantalla.elPlanContraLoFirmado'),
    'silent-failure-hunter': T('pantalla.fallasQuePasanEnSilencio'), 'spec-first-checker': T('pantalla.queNoSeHagaMas'),
    'story-validator': T('pantalla.queLaStoryEsteCompleta'), 'llm-cost-reviewer': T('pantalla.costoDelUsoDeModelos'),
    'i18n-hardcoded-text-reviewer': T('pantalla.textosEscritosFijosDondeVa'),
    'plugin-dotnet-conventions': T('pantalla.convencionesDeLosBackendsNet'), 'plugin-react-conventions': T('pantalla.convencionesDeLosFormulariosReact'),
    'plugin-nextjs-conventions': T('pantalla.convencionesDeNextJs'), 'sibling-pattern-reviewer': T('pantalla.queSigaLoQueYa'),
    'feature-wiring-checker': T('pantalla.queLoHechoEsteConectado'),
  };
  function nombreRevisor(id) { var n = REVISOR[id] || REVISOR[String(id).slice(String(id).indexOf('-') + 1)]; return n || id; }
  // story 2.59: tres tablas (revisores; pase adversarial; ayudantes y sesión), un renglón por trabajo: el trabajo, su
  // valor por defecto y un selector corto. Los revisores en particular son renglones de la tabla de revisores; el tope,
  // un renglón al pie. Un trabajo por encima del tope llega como problema de su ruta y su renglón se ve en rojo
  function editorModelos(s, d, pr) {
    MOSTRADOS = [];
    var hoy = (s.extras && s.extras.hoy) || null;
    var box = el('div', { class: 'pila' });
    if ('models' in d && !esObjeto(d.models)) {
      box.appendChild(el('p', { class: 'muted', text: T('pantalla.estaParteDelArchivoNo') }));
      box.appendChild(restoYTexto(s, d, pr, 'models', T('pantalla.losModelosComoTexto')));
      return box;
    }
    // las tablas por proveedor, los permitidos y la noche traen nombres de modelos de cada proveedor: no pasan a niveles
    // (se convierte en su lugar, clave por clave: el archivo propuesto conserva el orden de las claves)
    if (!esObjeto(d.models)) d.models = {};
    Object.keys(d.models).forEach(function (k) { if (['providers', 'allowed', 'nightly'].indexOf(k) < 0 && k !== 'fable_question' && k.charAt(0) !== '_') d.models[k] = enNiveles(d.models[k]); });
    var m = d.models;
    var equiv = (s.extras && s.extras.equivalencias) || null;
    // story 2.73: lo que el servidor sabe de cada proveedor (el modelo de cada nivel sin tabla, la llave de la noche)
    var prov = (s.extras && s.extras.proveedores) || {};
    var porDefecto = prov.porDefecto || null;
    var PROVEEDORES = ['anthropic', 'openai', 'ollama', 'cursor'];
    function tablaDelProveedor(p) { return esObjeto(m.providers) && esObjeto(m.providers[p]) ? m.providers[p] : {}; }
    function permitidosDe(p) { return esObjeto(m.allowed) && Array.isArray(m.allowed[p]) ? m.allowed[p] : []; }
    function mostrarModelo(v) { return !v || v === 'inherit' ? T('pantalla.elDelDev') : v; }
    // la línea chica debajo de un selector: a qué modelo equivale el nivel en cada proveedor (sin nivel, ninguna)
    var motivoEquiv = (s.extras && s.extras.motivoEquivalencias) || null;
    function lineaEquiv(v) {
      var mod = modeloDe(v);
      if (!mod) return '';
      var nivel = nivelDe(mod);
      var deOpenai = tablaDelProveedor('openai')[nivel];
      var openai = typeof deOpenai === 'string' && deOpenai ? mostrarModelo(deOpenai)
        : equiv && Object.prototype.hasOwnProperty.call(equiv, mod) && equiv[mod] ? equiv[mod] : (motivoEquiv || T('pantalla.sinEquivalenciaCodex'));
      return T('pantalla.equivalenciaDelNivel', { anthropic: mod, openai: openai, ollama: mostrarModelo(tablaDelProveedor('ollama')[nivel]), cursor: mostrarModelo(tablaDelProveedor('cursor')[nivel]) });
    }
    if (!hoy) box.appendChild(el('p', { class: 'muted', text: T('pantalla.noSeLosModelosDe') + ((s.extras && s.extras.motivoHoy) || T('pantalla.sinMotivo')) + T('pantalla.sinDeclararUsaLosDe') }));
    var DE_MODELOS = [['', T('pantalla.elPorDefecto')]].concat(NIVELES.map(function (x) { return [x, T('pantalla.nivel.' + x)]; }));
    function de(obj, k) { return obj && typeof obj === 'object' ? obj[k] : undefined; }
    function cabeza(titulo) { box.appendChild(el('p', { class: 'sub-t', text: titulo })); return tabla('modelos', titulo, [T('pantalla.trabajo'), T('pantalla.porDefecto2'), T('pantalla.tuOrganizacionUsa')]); }
    // pone o saca una hoja de models («sub»: dentro de un objeto, que sale si queda vacío)
    function poner(k, sub, v) {
      if (!sub) { if (v) m[k] = v; else delete m[k]; return; }
      m[k] = esObjeto(m[k]) ? m[k] : {};
      if (v) m[k][sub] = v; else { delete m[k][sub]; if (!Object.keys(m[k]).length) delete m[k]; }
    }
    // un renglón de modelo: «que» es el contenido de la primera celda; «quitarlo», la ✕ de un revisor en particular
    // «h» es el valor por defecto como viene (un modelo); con «conEquiv», el renglón lleva la línea de equivalencias:
    // «true» la calcula del valor elegido, y un nivel la deja fija en ese nivel (un renglón que no elige modelo)
    // «base»: el nivel que el trabajo tomaría sin valor propio; elegir ése no cambia nada, y el renglón lo dice
    // «origen»: de dónde sale el valor de hoy, en una línea chica debajo
    function fila(t, que, label, k, sub, opciones, h, quitarlo, conEquiv, base, origen) {
      var p = 'models.' + k + (sub ? '.' + sub : '');
      var fijo = typeof conEquiv === 'string' ? conEquiv : null;
      var linea = conEquiv ? el('small', { class: 'equiv muted' }) : null;
      var igual = base ? el('small', { class: 'igual muted', 'data-igual': '' }) : null;
      var pintar = function (v) {
        if (linea) linea.textContent = lineaEquiv(fijo || v || h);
        if (igual) igual.textContent = v && nivelDe(v) === nivelDe(base) ? T('pantalla.noCambiaNadaPodesQuitarlo') : '';
      };
      var c = corto(label, sub ? de(m[k], sub) : m[k], opciones, function (v) { poner(k, sub, v); pintar(v); }, p, pr);
      pintar(sub ? de(m[k], sub) : m[k]);
      var acc = el('div', { class: 'acc', role: 'cell' }, c.sel);
      if (linea) acc.appendChild(linea);
      if (igual) acc.appendChild(igual);
      if (quitarlo) acc.appendChild(el('button', { class: 'quitar-fila', type: 'button', text: '✕', title: T('pantalla.quitarEsteRevisor'), 'aria-label': T('pantalla.quitarEsteRevisor') + ': ' + label, onclick: quitarlo }));
      var celda = el('div', { class: 'que', role: 'cell' });
      [].concat(que).forEach(function (n) { celda.appendChild(n); });
      var hoyCelda = el('div', { class: 'hoy', role: 'cell', text: h == null ? '—' : (conEquiv === true ? nombreNivel(h) : h) });
      if (origen) hoyCelda.appendChild(el('small', { class: 'glosa origen', text: origen }));
      return t.appendChild(renglon([celda, hoyCelda, acc], c.mios));
    }
    // «glosa»: qué es ese trabajo, en una línea, al lado de su nombre
    function trabajo(t, label, k, sub, glosa) { fila(t, [el('span', { text: label }), glosa ? el('small', { class: 'glosa', text: glosa }) : null].filter(Boolean), label, k, sub, DE_MODELOS, sub ? de(de(hoy, k), sub) : de(hoy, k), null, true); }

    var rev = cabeza(T('pantalla.losRevisoresNivelGeneral'));
    trabajo(rev, T('pantalla.primeraVuelta'), 'reviewers', null, T('pantalla.glosa.primeraVuelta'));
    trabajo(rev, T('pantalla.lasVueltasSiguientes'), 'reviewers_reloop', null, T('pantalla.glosa.vueltasSiguientes'));
    box.appendChild(rev);
    // cada revisor instalado, en su renglón y agrupado por paquete: el nivel que usa hoy y de dónde sale, el modelo real
    // y su desplegable. Sin valor propio, un revisor toma la primera vuelta de la organización; si no hay, el suyo de
    // fábrica (el de models.js o el «model:» de su archivo), y si no tiene, la primera vuelta de fábrica
    var rv = esObjeto(m.reviewer) ? m.reviewer : null;
    if (m.reviewer !== undefined && !rv) box.appendChild(editorGenerico(s, m, pr, 'reviewer', T('pantalla.revisorYModeloComoTexto')));
    else {
      // un paquete que nombra dos veces al mismo revisor: se muestra y se cuenta una, con su aviso
      var grupos = ((s.extras && s.extras.porPaquete) || []).map(function (g) {
        var vistos = {}; var dobles = []; var revisores = [];
        (g.revisores || []).forEach(function (r) { if (vistos[r.id]) { if (dobles.indexOf(r.id) < 0) dobles.push(r.id); } else { vistos[r.id] = true; revisores.push(r); } });
        return { paquete: g.paquete, propios: !!g.propios, ilegible: !!g.ilegible, revisores: revisores, dobles: dobles };
      });
      if (!grupos.length) grupos = [{ paquete: null, revisores: ((s.extras && s.extras.revisores) || []).map(function (id) { return { id: id, fabrica: null }; }) }];
      // un revisor que la organización declaró y esta versión no trae se ve igual, para poder sacarlo
      var conocidos = {}; grupos.forEach(function (g) { g.revisores.forEach(function (r) { conocidos[r.id] = true; }); });
      var sueltos = Object.keys(rv || {}).filter(function (id) { return !conocidos[id]; });
      if (sueltos.length) grupos.push({ paquete: null, sueltos: true, revisores: sueltos.map(function (id) { return { id: id, fabrica: null }; }) });
      var cambiados = Object.keys(rv || {}).length;
      var total = grupos.reduce(function (n, g) { return n + g.revisores.length; }, 0);
      box.appendChild(el('p', { class: 'sub-t', text: T('pantalla.cadaRevisor') }));
      box.appendChild(el('p', { class: 'sub-d', text: (cambiados ? T('pantalla.cadaRevisorCambiados', { n: cambiados, total: total }) : T('pantalla.cadaRevisorNinguno', { total: total })) + ' ' + T('pantalla.cadaRevisorCuando') }));
      // la lista, plegada: casi nadie la toca. Se abre sola con algo cambiado o con un problema que mostrar
      var lista = el('details', { class: 'mas-info lista-revisores' }, el('summary', { text: T('pantalla.verLosRevisores', { total: total }) }));
      if (cambiados || problemasEn(pr, 'models.reviewer').length || (pr || []).some(function (x) { return String(x.path).indexOf('models.reviewer.') === 0; })) lista.setAttribute('open', 'open');
      box.appendChild(lista);
      var renglones = [];
      if (total > 8) lista.appendChild(el('input', { type: 'search', class: 'buscar-revisor', placeholder: T('pantalla.buscarRevisor'), 'aria-label': T('pantalla.buscarRevisor'), oninput: function (e) {
        var q = String(e.target.value || '').toLowerCase().trim();
        renglones.forEach(function (x) { x.fila.hidden = !!q && x.texto.indexOf(q) < 0; });
      } }));
      grupos.forEach(function (g) {
        var t = tabla('modelos revisores', g.paquete || T('pantalla.revisoresDelArnes'), [T('pantalla.revisor2'), T('pantalla.usaHoy'), T('pantalla.cambiarloA')]);
        // lo cambiado por la organización, primero
        g.revisores.sort(function (x, y) { return (rv && y.id in rv ? 1 : 0) - (rv && x.id in rv ? 1 : 0); });
        g.revisores.forEach(function (r) {
          var id = r.id;
          var nombre = nombreRevisor(id);
          var propio = rv && rv[id];
          var deFabrica = de(de(hoy, 'reviewer'), id) || r.fabrica;
          var base = m.reviewers || deFabrica || de(hoy, 'reviewers');
          var origen = m.reviewers ? T('pantalla.origenVueltaOrg') : deFabrica ? T('pantalla.origenFabricaPropio') : r.ilegible ? T('pantalla.origenIlegible') : T('pantalla.origenVuelta');
          var opciones = [['', T(!m.reviewers && deFabrica ? 'pantalla.elSuyoSinCambiar' : 'pantalla.igualQueSuVuelta', { nivel: nombreNivel(base) })]].concat(NIVELES.map(function (x) { return [x, T('pantalla.nivel.' + x)]; }));
          var que = [el('span', { text: nombre })];
          que.push(el('small', { class: 'glosa', text: nombre !== id ? id : T(g.propios || g.sueltos ? 'pantalla.revisorSinNombre' : g.paquete ? 'pantalla.revisorDelPaqueteSinNombre' : 'pantalla.revisorDelArnesSinNombre') }));
          if ((g.dobles || []).indexOf(id) >= 0) que.push(el('small', { class: 'glosa', text: T('pantalla.revisorNombradoDosVeces') }));
          var f = fila(t, que, nombre, 'reviewer', id, opciones, propio || base, null, true, base, propio ? T('pantalla.origenOrg') : origen);
          if (propio) f.setAttribute('class', (f.getAttribute ? f.getAttribute('class') : f.attrs.class) + ' cambiado');
          renglones.push({ fila: f, texto: (nombre + ' ' + id).toLowerCase() });
        });
        lista.appendChild(el('p', { class: 'sub-d paquete-t', text: g.paquete ? T('pantalla.delPaquete', { paquete: g.paquete }) : g.sueltos ? T('pantalla.revisoresQueNoTraeEstaVersion') : g.propios ? T('pantalla.revisoresDeTuOrganizacion') : T('pantalla.revisoresDelArnes') }));
        if (g.ilegible) lista.appendChild(el('p', { class: 'err', text: T('pantalla.paqueteIlegible') }));
        else lista.appendChild(t);
      });
    }
    problemasEn(pr, 'models.reviewer').forEach(function (x) { box.appendChild(el('div', { class: 'err', text: x.message })); });

    var adv = cabeza(T('pantalla.elPaseAdversarial'));
    trabajo(adv, T('pantalla.unaStoryNormal'), 'adversarial', 'model', T('pantalla.glosa.adversarial'));
    trabajo(adv, T('pantalla.unaStoryPesada'), 'adversarial', 'heavy', T('pantalla.glosa.historiaPesada'));
    trabajo(adv, T('pantalla.unaHistoriaAntesDeProgramar'), 'adversarial', 'story', T('pantalla.glosa.historiaAntesDeProgramar'));
    box.appendChild(adv);

    var ayu = cabeza(T('pantalla.losAyudantesYLaSesion'));
    trabajo(ayu, T('pantalla.losAyudantes'), 'helpers', null, T('pantalla.glosa.ayudantes'));
    trabajo(ayu, T('pantalla.sesionStoryLiviana'), 'session', 'low', T('pantalla.glosa.sesion'));
    trabajo(ayu, T('pantalla.sesionStoryNormal'), 'session', 'normal');
    trabajo(ayu, T('pantalla.sesionStoryPesada'), 'session', 'heavy');
    box.appendChild(ayu);

    // los revisores en Codex: el equivalente de cada nivel (como hoy) o el modelo de cada máquina («inherit»), para
    // Codex sobre otro proveedor (Ollama), donde el modelo de OpenAI no existe. Sin la clave, nada cambia
    var cdx = cabeza(T('pantalla.losRevisoresEnCodex'));
    fila(cdx, el('span', { text: T('pantalla.losRevisoresEnCodex') }), T('pantalla.losRevisoresEnCodex'), 'codex_reviewers', null,
      [['', T('pantalla.elEquivalenteDeCadaNivel')], ['inherit', T('pantalla.elModeloDeCadaMaquina')]], T('pantalla.elEquivalenteDeCadaNivel'), null, false);
    box.appendChild(cdx);

    // story 2.73: qué modelo es cada nivel en cada proveedor. Anthropic es fija (sus alias); OpenAI trae los de hoy;
    // Ollama y Cursor, «el del dev». Una celda es texto libre: vacía, el de por defecto. Debajo, la lista de permitidos
    // del proveedor (también las sugerencias de sus celdas)
    function ponerCelda(p, n, v) {
      v = String(v == null ? '' : v).trim();
      m.providers = esObjeto(m.providers) ? m.providers : {};
      var t = esObjeto(m.providers[p]) ? m.providers[p] : (m.providers[p] = {});
      if (v) t[n] = v; else delete t[n];
      if (!Object.keys(t).length) delete m.providers[p];
      if (!Object.keys(m.providers).length) delete m.providers;
    }
    function ponerPermitidos(p, v) {
      var lista = String(v == null ? '' : v).split(',').map(function (x) { return x.trim(); }).filter(Boolean);
      m.allowed = esObjeto(m.allowed) ? m.allowed : {};
      if (lista.length) m.allowed[p] = lista; else delete m.allowed[p];
      if (!Object.keys(m.allowed).length) delete m.allowed;
    }
    box.appendChild(el('p', { class: 'sub-t', text: T('pantalla.porProveedor') }));
    box.appendChild(el('p', { class: 'sub-d', text: T('pantalla.porProveedorAyuda') }));
    PROVEEDORES.forEach(function (p) {
      var nombreP = T('pantalla.proveedor.' + p);
      var t = tabla('modelos proveedores', nombreP, [T('pantalla.columnaNivel'), T('pantalla.porDefecto2'), T('pantalla.tuOrganizacionUsa')]);
      t.setAttribute('data-proveedor', p);
      // el nombre del proveedor arriba de su tabla: sin él, sólo la primera quedaba asociada a uno
      box.appendChild(el('p', { class: 'sub-t prov-t', text: nombreP }));
      var permitidos = permitidosDe(p);
      var listaId = 'permitidos-' + p;
      NIVELES.forEach(function (n) {
        var ruta = 'models.providers.' + p + '.' + n;
        var mios = problemasEn(pr, ruta);
        var hoyTxt = porDefecto && porDefecto[p] ? mostrarModelo(porDefecto[p][n]) : '—';
        var acc = el('div', { class: 'acc', role: 'cell' });
        if (p === 'anthropic') acc.appendChild(el('span', { class: 'muted', text: hoyTxt }));
        else {
          var attrs = { value: tablaDelProveedor(p)[n] || '', 'aria-label': nombreP + ' · ' + T('pantalla.nivel.' + n), 'data-path': ruta, placeholder: hoyTxt, oninput: function (e) { ponerCelda(p, n, e.target.value); } };
          if (permitidos.length) attrs.list = listaId;
          var inp = el('input', attrs);
          if (mios.length) inp.setAttribute('class', 'bad');
          acc.appendChild(inp);
        }
        t.appendChild(renglon([el('div', { class: 'que', role: 'cell', text: nombreNivel(n) }), el('div', { class: 'hoy', role: 'cell', text: hoyTxt }), acc], mios));
      });
      box.appendChild(t);
      if (p === 'anthropic') box.appendChild(el('p', { class: 'muted', text: T('pantalla.anthropicFija') }));
      // «no pude leer» no se ve igual que «no hay»: sin las equivalencias, la tabla de OpenAI dice por qué está vacía
      if (p === 'openai' && prov.motivo) box.appendChild(el('p', { class: 'err', text: prov.motivo }));
      if (p === 'cursor') box.appendChild(el('p', { class: 'muted', text: T('pantalla.cursorNoSeAplica') }));
      if (permitidos.length) {
        var dl = el('datalist', { id: listaId });
        permitidos.forEach(function (x) { dl.appendChild(el('option', { value: x })); });
        box.appendChild(dl);
      }
      box.appendChild(campo(T('pantalla.permitidos') + ' · ' + nombreP, permitidos.join(', '), function (v) { ponerPermitidos(p, v); }, 'models.allowed.' + p, pr, { placeholder: T('pantalla.permitidosAyuda') }));
    });

    // el proceso de la noche: su proveedor y su nivel; el modelo sale de la misma tabla. Sin modelo para ese nivel, el
    // servidor no deja proponer (en la noche «inherit» no vale)
    var secretos = prov.secretos || {};
    var tn = tabla('modelos noche', T('pantalla.elProcesoDeLaNoche'), [T('pantalla.trabajo'), T('pantalla.nocheProveedor'), T('pantalla.columnaNivel')]);
    var lineaNoche = el('small', { class: 'glosa noche-hoy' });
    function pintarNoche() {
      var n0 = esObjeto(m.nightly) ? m.nightly : null;
      if (!n0 || !n0.provider) { lineaNoche.textContent = T('pantalla.nocheSinConfigurar'); return; }
      var nivel = n0.level || 'economy';
      // con el tope obligatorio, el nivel con que va a correr (como lo recorta la noche)
      var tope = m.mandatory_ceiling === true ? NIVELES.indexOf(nivelDe(m.ceiling)) : -1;
      if (tope >= 0 && NIVELES.indexOf(nivel) > tope) nivel = NIVELES[tope];
      var mod = n0.provider === 'anthropic' ? modeloDe(nivel) : tablaDelProveedor(n0.provider)[nivel];
      var hoyN = mod && mod !== 'inherit' ? T('pantalla.nocheHoy', { modelo: mod }) : T('pantalla.nocheSinModelo');
      lineaNoche.textContent = hoyN + (secretos[n0.provider] ? ' · ' + T('pantalla.nocheLlave', { variable: secretos[n0.provider] }) : '');
    }
    // historia 4.15: la elección del equipo para toda la noche — forma, proveedor y modelo (y la dirección, con local).
    // Una configuración vieja ({ provider, level }) se muestra como su equivalente y se reescribe recién al cambiar algo.
    // Las combinaciones que no se hacen quedan deshabilitadas, con su motivo
    function filaNocheEleccion() {
      var combos = prov.combos;
      var llave = prov.llaveUnica;
      var n0 = esObjeto(m.nightly) ? m.nightly : null;
      var vieja = !!(n0 && n0.access === undefined && n0.provider);
      var tope = m.mandatory_ceiling === true ? NIVELES.indexOf(nivelDe(m.ceiling)) : -1;
      var modeloViejo = function () {
        var nivel = n0.level || 'economy';
        if (tope >= 0 && NIVELES.indexOf(nivel) > tope) nivel = NIVELES[tope];
        return n0.provider === 'anthropic' ? modeloDe(nivel) : tablaDelProveedor(n0.provider)[nivel];
      };
      var ve = !n0 ? { access: '', provider: '', model: '' } : vieja ? { access: 'api_key', provider: n0.provider, model: modeloViejo() || '' } : { access: n0.access || '', provider: n0.provider || '', model: n0.model || '', url: n0.url };
      var ok = function (p, a) { return !!(combos[p] && combos[p][a] === 'ok'); };
      var delTope = function (p) { var t = tablaDelProveedor(p); var x = t[tope >= 0 ? NIVELES[0] : 'economy'] || t.economy; return typeof x === 'string' && x !== 'inherit' ? x : (permitidosDe(p)[0] || ''); };
      // la elección se escribe siempre con sus claves en orden; sin forma, sin modelo de noche
      function poner(c) {
        if (!c.access) { delete m.nightly; render(); return; }
        var n = { access: c.access, provider: c.provider };
        if (c.model) n.model = c.model;
        if (c.access === 'local' && c.url) n.url = c.url;
        m.nightly = n;
        render();
      }
      var tn = tabla('modelos noche', T('pantalla.elProcesoDeLaNoche'), [T('pantalla.trabajo'), T('pantalla.nocheForma'), T('pantalla.nocheProveedor'), T('pantalla.nocheModelo')]);
      var linea = el('small', { class: 'glosa noche-hoy' });
      if (!ve.access) linea.textContent = T('pantalla.nocheSinConfigurar');
      else {
        var partes = [ve.model ? T('pantalla.nocheHoy', { modelo: ve.model }) : T('pantalla.nocheSinModelo')];
        if (ve.access === 'local') partes.push(T('pantalla.nocheLocalSinLlave', { url: ve.url || prov.direccionLocal || '' }));
        else if (ve.access === 'subscription') partes.push(T('pantalla.nocheTokenSuscripcion', { variable: llave }));
        else partes.push(T('pantalla.nocheLlaveUnica', { variable: llave }));
        if (vieja) partes.push(T('pantalla.nocheFormaVieja', { variable: llave }));
        linea.textContent = partes.join(' · ');
      }
      var formas = ['subscription', 'api_key', 'local'];
      var selA = corto(T('pantalla.nocheForma'), ve.access, [['', T('pantalla.nocheSinForma')]].concat(formas.map(function (a) { return [a, T('pantalla.nocheAcceso.' + a)]; })), function (a) {
        if (!a) { poner({}); return; }
        var p = ok(ve.provider, a) ? ve.provider : Object.keys(combos).filter(function (x) { return ok(x, a); })[0];
        var mod = p === ve.provider ? ve.model : (p === 'anthropic' ? 'haiku' : delTope(p));
        poner({ access: a, provider: p, model: mod, url: ve.url });
      }, 'models.nightly.access', pr);
      var selP = corto(T('pantalla.nocheProveedor'), ve.provider, [], function (p) {
        poner({ access: ve.access, provider: p, model: p === ve.provider ? ve.model : (p === 'anthropic' ? 'haiku' : delTope(p)), url: ve.url });
      }, 'models.nightly.provider', pr);
      Object.keys(combos).forEach(function (p) {
        var bien = ok(p, ve.access);
        var o = el('option', { value: p, text: T('pantalla.proveedor.' + p) + (bien || !ve.access ? '' : ' — ' + T('pantalla.nocheCombo.' + p + '.' + ve.access)) });
        if (!bien) o.setAttribute('disabled', 'disabled');
        selP.sel.appendChild(o);
      });
      selP.sel.value = ve.provider;
      if (!ve.access) selP.sel.setAttribute('disabled', 'disabled');
      var celdaModelo = el('div', { class: 'acc', role: 'cell' });
      var misModelo = problemasEn(pr, 'models.nightly.model');
      if (ve.provider === 'anthropic') {
        // los apodos de Anthropic: los que pasan el tope o no están en la lista de permitidos, deshabilitados
        var permitidos = permitidosDe('anthropic');
        var selM = corto(T('pantalla.nocheModelo'), ve.model, [], function (v) { poner({ access: ve.access, provider: ve.provider, model: v, url: ve.url }); }, 'models.nightly.model', pr);
        MODELOS.forEach(function (x, i) {
          var o = el('option', { value: x, text: x + ' (' + nombreNivel(NIVELES[i]) + ')' });
          if ((tope >= 0 && i > tope) || (permitidos.length && permitidos.indexOf(x) < 0)) o.setAttribute('disabled', 'disabled');
          selM.sel.appendChild(o);
        });
        selM.sel.value = ve.model;
        celdaModelo.appendChild(selM.sel);
      } else if (ve.provider) {
        // OpenAI y Ollama: el nombre del modelo, con sugerencias de su tabla y de su lista de permitidos
        var sugeridos = permitidosDe(ve.provider).concat(NIVELES.map(function (n) { return tablaDelProveedor(ve.provider)[n]; }).filter(function (x) { return typeof x === 'string' && x !== 'inherit'; }));
        var listaNoche = 'noche-modelos-' + ve.provider;
        var fijar = function (e) { poner({ access: ve.access, provider: ve.provider, model: String(e.target.value || '').trim(), url: ve.url }); };
        var inp = el('input', { 'aria-label': T('pantalla.nocheModelo'), 'data-path': 'models.nightly.model', list: listaNoche, onchange: fijar });
        inp.value = ve.model;
        if (misModelo.length) inp.setAttribute('class', 'bad');
        celdaModelo.appendChild(inp);
        var dl = el('datalist', { id: listaNoche });
        sugeridos.filter(function (x, i) { return sugeridos.indexOf(x) === i; }).forEach(function (x) { dl.appendChild(el('option', { value: x })); });
        celdaModelo.appendChild(dl);
      }
      if (ve.access === 'local') {
        // la dirección se escribe sin volver a dibujar la fila (se pierde el foco); el texto de abajo se pone al día
        var dir = el('input', { 'aria-label': T('pantalla.nocheDireccion'), 'data-path': 'models.nightly.url', placeholder: prov.direccionLocal || '', oninput: function (e) {
          var v = String(e.target.value || '').trim();
          ve.url = v || undefined;
          if (esObjeto(m.nightly)) { if (v) m.nightly.url = v; else delete m.nightly.url; }
        } });
        dir.value = ve.url || '';
        celdaModelo.appendChild(dir);
      }
      tn.appendChild(renglon([el('div', { class: 'que', role: 'cell' }, el('span', { text: T('pantalla.elProcesoDeLaNoche') }), linea),
        el('div', { class: 'acc', role: 'cell' }, selA.sel), el('div', { class: 'acc', role: 'cell' }, selP.sel), celdaModelo],
        problemasEn(pr, 'models.nightly').concat(selA.mios, selP.mios, misModelo, problemasEn(pr, 'models.nightly.url'))));
      box.appendChild(tn);
    }
    var noche = esObjeto(m.nightly) ? m.nightly : null;
    if (prov.combos) filaNocheEleccion();
    else {
      var deNoche = [['', T('pantalla.nocheSinProveedor')]].concat((prov.noche || ['anthropic', 'ollama']).map(function (x) { return [x, T('pantalla.proveedor.' + x)]; }));
      var selP = corto(T('pantalla.nocheProveedor'), noche ? noche.provider : '', deNoche, function (v) {
        if (!v) delete m.nightly;
        else { m.nightly = esObjeto(m.nightly) ? m.nightly : {}; m.nightly.provider = v; if (!m.nightly.level) m.nightly.level = 'economy'; }
        pintarNoche();
      }, 'models.nightly.provider', pr);
      var selN = corto(T('pantalla.columnaNivel'), noche && noche.level ? noche.level : 'economy', NIVELES.map(function (x) { return [x, T('pantalla.nivel.' + x)]; }), function (v) { if (esObjeto(m.nightly)) m.nightly.level = v; pintarNoche(); }, 'models.nightly.level', pr);
      pintarNoche();
      tn.appendChild(renglon([el('div', { class: 'que', role: 'cell' }, el('span', { text: T('pantalla.elProcesoDeLaNoche') }), lineaNoche),
        el('div', { class: 'acc', role: 'cell' }, selP.sel), el('div', { class: 'acc', role: 'cell' }, selN.sel)], problemasEn(pr, 'models.nightly').concat(selP.mios, selN.mios)));
      box.appendChild(tn);
    }

    // el tope obligatorio, un renglón al pie: la casilla, «ningún trabajo pasa de» y el modelo
    var techo = el('input', { type: 'checkbox', 'aria-label': T('pantalla.topeObligatorio'), 'data-path': 'models.mandatory_ceiling', onchange: function (e) { if (e.target.checked) m.mandatory_ceiling = true; else { delete m.mandatory_ceiling; delete m.ceiling; } render(); } });
    techo.checked = m.mandatory_ceiling === true;
    var lineaTope = el('small', { class: 'equiv muted', text: lineaEquiv(m.ceiling) });
    var c = corto(T('pantalla.topeObligatorio'), m.ceiling, [['', T('pantalla.elegiUno')]].concat(NIVELES.map(function (x) { return [x, T('pantalla.nivel.' + x)]; })), function (v) { if (v) m.ceiling = v; else delete m.ceiling; lineaTope.textContent = lineaEquiv(v); }, 'models.ceiling', pr);
    if (m.mandatory_ceiling !== true) c.sel.setAttribute('disabled', 'disabled');
    var tope = el('div', { class: 'tope' }, el('label', {}, techo, el('b', { text: ' ' + T('pantalla.topeObligatorio') + ':' })), el('span', { text: T('pantalla.ningunTrabajoPasaDe2') }), c.sel,
      lineaTope, el('span', { class: 'muted', text: T('pantalla.loPagaLaOrganizacionNingun') }));
    c.mios.concat(problemasEn(pr, 'models.mandatory_ceiling')).forEach(function (x) { tope.appendChild(el('div', { class: 'err', text: x.message })); });
    box.appendChild(tope);
    box.appendChild(restoYTexto(s, d, pr, 'models', T('pantalla.losModelosComoTexto')));
    return box;
  }
  // el plazo del aviso de espera (story 7.20): minutos enteros de 1 a 120; vacío, el de siempre (5). Si el aviso corre no
  // se elige acá: nace apagado y lo prende cada máquina con su variable, que el instalador pide para registrarlo; una
  // opción de la organización no tendría a quién apagar (T-1336). Un «enabled» ya escrito en el perfil queda como está
  function editorEspera(s, d, pr) {
    var w = esObjeto(d.wait_notice) ? d.wait_notice : {};
    var box = el('div', { class: 'pila' });
    box.appendChild(el('p', { class: 'muted', text: T('pantalla.esperaLaMaquinaGana') }));
    box.appendChild(campo(T('pantalla.minutosQueEsperaUnaCorrida'), w.minutes, function (v) {
      if (v === '') { if (esObjeto(d.wait_notice)) { delete d.wait_notice.minutes; if (!Object.keys(d.wait_notice).length) delete d.wait_notice; } return; }
      if (!esObjeto(d.wait_notice)) d.wait_notice = {};
      d.wait_notice.minutes = numOTexto(v);
    }, 'wait_notice.minutes', pr, { inputmode: 'numeric', placeholder: T('pantalla.esperaDeFabrica') }));
    // con una coordinadora designada y viva, la espera le llega a ella al primer plazo y al dueño a éste: 1 a 120, vacío 30
    box.appendChild(campo(T('pantalla.minutosHastaElDueno'), w.owner_minutes, function (v) {
      if (v === '') { if (esObjeto(d.wait_notice)) { delete d.wait_notice.owner_minutes; if (!Object.keys(d.wait_notice).length) delete d.wait_notice; } return; }
      if (!esObjeto(d.wait_notice)) d.wait_notice = {};
      d.wait_notice.owner_minutes = numOTexto(v);
    }, 'wait_notice.owner_minutes', pr, { inputmode: 'numeric', placeholder: T('pantalla.esperaDelDuenoDeFabrica') }));
    // la espera de otra sesión (un turno pedido a la coordinadora) le llega a ella y al dueño recién a éste: 1 a 480, vacío 120
    box.appendChild(campo(T('pantalla.minutosHastaElDuenoOtraSesion'), w.peer_owner_minutes, function (v) {
      if (v === '') { if (esObjeto(d.wait_notice)) { delete d.wait_notice.peer_owner_minutes; if (!Object.keys(d.wait_notice).length) delete d.wait_notice; } return; }
      if (!esObjeto(d.wait_notice)) d.wait_notice = {};
      d.wait_notice.peer_owner_minutes = numOTexto(v);
    }, 'wait_notice.peer_owner_minutes', pr, { inputmode: 'numeric', placeholder: T('pantalla.esperaDeOtraSesionDeFabrica') }));
    return box;
  }
  // los pedidos de vulnerabilidades, según la maqueta que aprobó el dueño: arriba el tipo y los campos fijos, abajo una
  // sola tabla con una fila por campo y una columna por gravedad. Con las listas que leyó el sitio, cada campo se ve con
  // su nombre para personas y cada valor se elige; sin ellas se escribe, y lo valida el lector al revisar. Los
  // comentarios «_…» del archivo se conservan y no se muestran
  var GRAVEDADES = [['critical', T('pantalla.gravedadCritica')], ['high', T('pantalla.gravedadAlta')], ['moderate', T('pantalla.gravedadMedia')], ['low', T('pantalla.gravedadBaja')]];
  // la raíz de la primera palabra, sin tildes ni la vocal del final: «Alto» y «Alta» son la misma gravedad. Este texto
  // es un String.raw: la clase lleva UNA barra, que el navegador lee como el escape de las marcas de tilde
  function raizDeGravedad(texto) {
    var m = /[a-z]+/.exec(String(texto).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase());
    return m ? m[0].replace(/[aoe]$/, '') : '';
  }
  // los valores guardados se escriben en el idioma del proceso, no en el de quien mira: cada gravedad se reconoce por su
  // nombre en los dos
  var NOMBRES_DE_GRAVEDAD = { critical: ['Crítica', 'Critical'], high: ['Alta', 'High'], moderate: ['Media', 'Moderate'], low: ['Baja', 'Low'] };
  /** El nombre de la otra gravedad que nombra un valor guardado en la gravedad g, o null si no nombra ninguna o nombra la suya. */
  function gravedadCruzada(g, valor) {
    if (typeof valor !== 'string' || !valor.trim()) return null;
    var r = raizDeGravedad(valor);
    if (!r) return null;
    var otra = GRAVEDADES.filter(function (x) { return NOMBRES_DE_GRAVEDAD[x[0]].some(function (n) { return raizDeGravedad(n) === r; }); })[0];
    return otra && otra[0] !== g ? otra[1] : null;
  }
  // lo último que se quitó, para deshacerlo antes de guardar: { d, campo, volver }. Vale para el borrador en que se quitó
  var PEDIDOS_QUITADO = null;
  var RESERVADOS = ${reservados};
  function esComentarioDePedido(k) { return k.charAt(0) === '_'; }
  // los campos del tipo que se pueden configurar: los que fija el pedido no se ofrecen
  function configurables(catalogo) { return (catalogo || []).filter(function (c) { return RESERVADOS.indexOf(String(c.referencia).toLowerCase()) < 0; }); }
  // la etiqueta de un valor, sin el símbolo de adelante («🔴 Crítico (21-25)» se lee «Crítico (21-25)»): sólo símbolos,
  // emojis y espacios; un signo o una puntuación («-1», «(ninguno)») quedan. Lo que se guarda es el valor tal cual, que
  // es el que acepta la plataforma. Un valor que es sólo un símbolo se muestra entero
  function sinSimbolo(v) { var t = String(v); var r = t.replace(/^[\p{So}\p{Sk}\p{Cf}\p{M}\s]+/u, ''); return r || t; }
  // las etiquetas de una lista: si dos valores se leerían igual sin su símbolo, van enteros
  function etiquetasDe(lista) {
    var limpias = lista.map(sinSimbolo);
    return limpias.map(function (l, i) { return limpias.indexOf(l) !== limpias.lastIndexOf(l) ? lista[i] : l; });
  }
  // un valor elegido o escrito: es número sólo si el número se escribe igual («5»); «007» o «1.10» quedan como texto
  function valorExacto(v) { var n = numOTexto(v); return typeof n === 'number' && String(n) === v ? n : v; }
  // el control de un valor: un desplegable con los valores permitidos, o un campo de texto si el campo no tiene valores
  // fijos. Un valor guardado que no está en la lista se ofrece igual, elegido: no se cambia sin que nadie lo vea. «—»
  // deja el valor vacío: en la tabla saca el campo de esa gravedad; en un campo fijo sólo aparece mientras está vacío
  function valorDePedido(etiqueta, valor, valores, set, p, pr, vaciable) {
    var mios = problemasEn(pr, p);
    var actual = valor == null ? '' : String(valor);
    var control;
    if (valores && valores.length) {
      var lista = valores.map(String);
      if (actual !== '' && lista.indexOf(actual) < 0) lista = [actual].concat(lista);
      var etiquetas = etiquetasDe(lista);
      control = el('select', { 'aria-label': etiqueta, 'data-path': p, onchange: function (e) { set(valorExacto(e.target.value)); } });
      if (actual === '' || vaciable) control.appendChild(el('option', { value: '', text: '—', selected: actual === '' ? 'selected' : null }));
      lista.forEach(function (v, i) { control.appendChild(el('option', { value: v, text: etiquetas[i], selected: v === actual ? 'selected' : null })); });
      control.value = actual;
    } else control = el('input', { value: actual, 'aria-label': etiqueta, 'data-path': p, oninput: function (e) { set(valorExacto(e.target.value)); } });
    if (mios.length) control.setAttribute('class', 'bad');
    var box = el('div', { class: 'celda' }, control);
    mios.forEach(function (x) { box.appendChild(el('div', { class: 'err', text: x.message })); });
    return box;
  }
  // la ✕ chica: quita el campo y deja «Quitaste <campo>. Deshacer». Deshacer vuelve los pedidos a como estaban, en el
  // mismo orden; cualquier otro cambio en el medio lo apaga (si no, pisaría lo nuevo sin avisar)
  function quitarDePedido(d, nombre, sacar) {
    return el('button', { class: 'quitar-fila', type: 'button', text: '✕', title: T('pantalla.quitar'), 'aria-label': T('pantalla.pedidosQuitarCampo', { campo: nombre }), onclick: function () {
      var antes = esObjeto(d.work_items) ? JSON.parse(JSON.stringify(d.work_items)) : undefined;
      PEDIDOS_QUITADO = null; sacar();
      PEDIDOS_QUITADO = { d: d, campo: nombre, antes: antes, nodo: null };
      render();
    } });
  }
  // un cambio de los pedidos: el deshacer que había ya no vale
  function apagarDeshacer(d) { var q = PEDIDOS_QUITADO; if (!q || q.d !== d) return; PEDIDOS_QUITADO = null; if (q.nodo) q.nodo.setAttribute('hidden', 'hidden'); }
  // un mapa con un nombre cambiado, en el mismo lugar
  function renombrado(m, viejo, nuevo) { var out = {}; Object.keys(m).forEach(function (k) { out[k === viejo ? nuevo : k] = m[k]; }); return out; }
  // un nombre que todavía no está en el mapa, para el campo recién agregado: se escribe después
  function nombreLibre(usado) { var n = ''; while (usado(n)) n += ' '; return n; }
  // sin la lista de la organización, un campo se nombra por la última parte de su referencia («Custom.Impacto» → «Impacto»)
  function nombreDeCampo(c, k) { return c ? c.nombre : (k.split('.').pop() || k); }
  function camposFijos(d, w, limpiar, porRef, catalogo, pr) {
    var m = esObjeto(d.work_items) && esObjeto(d.work_items.fixed_fields) ? d.work_items.fixed_fields : {};
    var fijos = function () { var x = w(); if (!esObjeto(x.fixed_fields)) x.fixed_fields = {}; return x.fixed_fields; };
    var out = [];
    Object.keys(m).filter(function (k) { return !esComentarioDePedido(k); }).forEach(function (k) {
      var c = porRef[k];
      var nombre = nombreDeCampo(c, k);
      var set = function (v) { fijos()[k] = v; limpiar(); };
      var aviso = el('div', { class: 'err', 'data-path': 'work_items.fijos.' + k + '.repetido' });
      // un campo recién agregado, sin lista, todavía no tiene nombre: se escribe la referencia
      var titulo = k.trim() ? el('label', { text: nombre }, el('span', { class: 'nota', text: T('pantalla.pedidosIgualParaTodas') }))
        : el('input', { class: 'ref', value: '', placeholder: 'Microsoft.VSTS.Common.Priority', 'aria-label': T('pantalla.pedidosCampo'), 'data-path': 'work_items.fijos.' + k, onchange: function (e) { var v = e.target.value.trim(); if (!v) return; if (Object.prototype.hasOwnProperty.call(fijos(), v)) { aviso.textContent = T('pantalla.pedidosCampoRepetido'); return; } w().fixed_fields = renombrado(fijos(), k, v); render(); } });
      out.push(el('div', { class: 'fijo' }, el('div', { class: 'campo' }, titulo, valorDePedido(nombre, m[k], c ? c.valores : null, set, 'work_items.fixed_fields.' + k, pr), aviso),
        quitarDePedido(d, nombre, function () { delete fijos()[k]; limpiar(); })));
    });
    var agregar = function (k) { fijos()[k] = ''; limpiar(); render(); };
    if (catalogo) {
      var sel = el('select', { class: 'mas', 'aria-label': '+ ' + T('pantalla.pedidosCampoFijo'), 'data-path': 'work_items.fijos.nuevo', onchange: function (e) { if (e.target.value) agregar(e.target.value); } }, el('option', { value: '', text: '+ ' + T('pantalla.pedidosCampoFijo') }));
      configurables(catalogo).forEach(function (c) { if (!Object.prototype.hasOwnProperty.call(m, c.referencia)) sel.appendChild(el('option', { value: c.referencia, text: c.nombre })); });
      out.push(sel);
    } else out.push(el('button', { class: 'mas', type: 'button', text: '+ ' + T('pantalla.pedidosCampoFijo'), onclick: function () { agregar(nombreLibre(function (n) { return Object.prototype.hasOwnProperty.call(m, n); })); } }));
    problemasEn(pr, 'work_items.fixed_fields').forEach(function (x) { out.push(el('div', { class: 'err', text: x.message })); });
    return out;
  }
  function tablaPorGravedad(d, w, limpiar, porRef, catalogo, tipo, pr) {
    var bs = function () { return esObjeto(d.work_items) && esObjeto(d.work_items.by_severity) ? d.work_items.by_severity : {}; };
    var gs = bs();
    var filas = [];
    GRAVEDADES.forEach(function (g) { if (esObjeto(gs[g[0]])) Object.keys(gs[g[0]]).forEach(function (k) { if (!esComentarioDePedido(k) && filas.indexOf(k) < 0) filas.push(k); }); });
    var poner = function (g, k, v) { var x = w(); if (!esObjeto(x.by_severity)) x.by_severity = {}; if (!esObjeto(x.by_severity[g])) x.by_severity[g] = {}; x.by_severity[g][k] = v; limpiar(); };
    var sacar = function (g, k) { var x = bs(); if (!esObjeto(x[g]) || !Object.prototype.hasOwnProperty.call(x[g], k)) return; delete x[g][k]; if (!Object.keys(x[g]).length) delete x[g]; if (!Object.keys(x).length) delete d.work_items.by_severity; limpiar(); };
    var tiene = function (k) { var x = bs(); return GRAVEDADES.some(function (g) { return esObjeto(x[g[0]]) && Object.prototype.hasOwnProperty.call(x[g[0]], k); }); };
    var t = tabla('pedidos', T('pantalla.pedidosPorGravedad'), [T('pantalla.pedidosCampo')].concat(GRAVEDADES.map(function (g) { return g[1]; })).concat(['']));
    filas.forEach(function (k) {
      var c = porRef[k];
      var nombre = nombreDeCampo(c, k);
      var ref = { k: k };
      var aviso = el('div', { class: 'err', 'data-path': 'work_items.campos.' + k + '.repetido' });
      // sin la lista, el campo es su referencia y se escribe; renombrarlo lo cambia en las cuatro gravedades, y un nombre
      // que ya tiene otra fila no se aplica (pisaría sus valores): se dice junto al campo
      var celdaNombre = c ? el('div', { class: 'nombre' }, el('strong', { text: c.nombre }), el('small', { class: 'ref', text: k }))
        : el('div', { class: 'nombre' }, el('input', { class: 'ref', value: k, placeholder: 'Microsoft.VSTS.Common.Priority', 'aria-label': T('pantalla.pedidosCampo'), 'data-path': 'work_items.campos.' + k, oninput: function (e) {
          var v = e.target.value;
          if (v !== ref.k && tiene(v)) { aviso.textContent = T('pantalla.pedidosCampoRepetido'); return; }
          var x = bs(); GRAVEDADES.forEach(function (g) { if (esObjeto(x[g[0]])) x[g[0]] = renombrado(x[g[0]], ref.k, v); });
          ref.k = v; aviso.textContent = ''; limpiar();
        } }), aviso);
      var celdas = [celdaNombre];
      GRAVEDADES.forEach(function (g) {
        var m = esObjeto(gs[g[0]]) ? gs[g[0]] : {};
        var celda = valorDePedido(nombre + ', ' + g[1], m[k], c ? c.valores : null, function (v) { if (v === '') sacar(g[0], ref.k); else poner(g[0], ref.k, v); }, 'work_items.by_severity.' + g[0] + '.' + k, pr, true);
        // un valor que nombra otra gravedad («Crítica» guardada como «Alto») se avisa en su celda; no se corrige solo
        var otra = gravedadCruzada(g[0], m[k]);
        if (otra) celda.appendChild(el('div', { class: 'err', 'data-path': 'work_items.by_severity.' + g[0] + '.' + k + '.gravedad', text: T('pantalla.pedidosGravedadCruzada', { valor: String(m[k]), otra: otra }) }));
        celdas.push(celda);
      });
      celdas.push(el('div', { class: 'acc' }, quitarDePedido(d, nombre, function () { GRAVEDADES.forEach(function (g) { sacar(g[0], ref.k); }); })));
      var fila = renglon(celdas, [], null); fila.setAttribute('data-fila', k);
      t.appendChild(fila);
    });
    // «+ campo»: con la lista, los campos del tipo que todavía no están; sin ella, una fila nueva para escribir
    var agregar = function (k) { GRAVEDADES.forEach(function (g) { poner(g[0], k, ''); }); render(); };
    var nuevo;
    if (catalogo) {
      nuevo = el('select', { class: 'mas', 'aria-label': '+ ' + T('pantalla.pedidosAgregarCampo'), 'data-path': 'work_items.campos.nuevo', onchange: function (e) { if (e.target.value) agregar(e.target.value); } }, el('option', { value: '', text: T('pantalla.pedidosElegiCampo', { tipo: tipo }) }));
      configurables(catalogo).forEach(function (c) { if (filas.indexOf(c.referencia) < 0) nuevo.appendChild(el('option', { value: c.referencia, text: c.nombre })); });
      nuevo = el('div', { class: 'nuevo' }, el('span', { text: '+ ' + T('pantalla.pedidosAgregarCampo') }), nuevo);
    } else nuevo = el('div', { class: 'nuevo' }, el('button', { class: 'mas', type: 'button', text: '+ ' + T('pantalla.pedidosAgregarCampo'), onclick: function () { agregar(nombreLibre(tiene)); } }));
    t.appendChild(renglon([nuevo], [], 'agregar'));
    return t;
  }
  function editorPedidos(s, d, pr) {
    var w = function () { if (!esObjeto(d.work_items)) d.work_items = {}; return d.work_items; };
    // una parte que queda vacía se saca: no se propone un «{}». Cada cambio pasa por acá, y apaga el deshacer anterior
    var limpiar = function () { apagarDeshacer(d); var x = d.work_items; if (!esObjeto(x)) return; ['fixed_fields', 'by_severity'].forEach(function (k) { if (esObjeto(x[k]) && !Object.keys(x[k]).length) delete x[k]; }); if (!Object.keys(x).length) delete d.work_items; };
    var actual = esObjeto(d.work_items) ? d.work_items : {};
    var box = el('div', { class: 'pila' });
    // a dónde van los pedidos de la noche: sin organización o proyecto, la sección dice cuál falta
    var texto = function (k) { var x = esObjeto(d.work_items) ? d.work_items[k] : undefined; return typeof x === 'string' ? x.trim() : ''; };
    var destinoDe = function () { return texto('org') && texto('project') ? { org: texto('org'), project: texto('project') } : null; };
    var faltaDe = function () { return texto('org') && texto('project') ? null : !texto('org') && !texto('project') ? 'pantalla.pedidosFaltanLosDos' : !texto('org') ? 'pantalla.pedidosFaltaOrganizacion' : 'pantalla.pedidosFaltaProyecto'; };
    var destino = destinoDe();
    var aviso = faltaDe() ? el('p', { class: 'aviso-destino', role: 'status', 'data-path': 'work_items.destino', text: T(faltaDe()) }) : null;
    if (aviso) box.appendChild(aviso);
    var L = tiposDePedidoLeidos(destino);
    var tipos = L.estado === 'listo' && L.r && L.r.ok && Array.isArray(L.r.tipos) ? L.r.tipos : null;
    var C = tipos && typeof actual.type === 'string' && tipos.indexOf(actual.type) >= 0 ? camposDeTipoLeidos(actual.type, destino) : null;
    var catalogo = C && C.estado === 'listo' && C.r && C.r.ok && Array.isArray(C.r.campos) ? C.r.campos : null;
    var porRef = {}; (catalogo || []).forEach(function (c) { porRef[c.referencia] = c; });
    // sin la lista se escribe a mano, como siempre; la pantalla dice por qué no hay lista
    var sinLista = L.estado === 'listo' && !tipos ? T('pantalla.pedidosSinLista', { motivo: (L.r && L.r.message) || T('pantalla.pedidosSinRespuesta') })
      : C && C.estado === 'listo' && !catalogo ? T('pantalla.pedidosSinCamposLeidos', { motivo: (C.r && C.r.message) || T('pantalla.pedidosSinRespuesta') }) : null;
    if (sinLista) box.appendChild(el('div', { class: 'aviso-listas', role: 'status', 'data-path': 'work_items.lista' }, el('span', { class: 'ic', 'aria-hidden': 'true', text: '!' }), el('span', { text: sinLista })));
    if (tipos && L.r.sinLeer && L.r.sinLeer.length) box.appendChild(el('p', { class: 'muted', 'data-path': 'work_items.lista', text: T('pantalla.pedidosListaParcial', { proyectos: L.r.sinLeer.map(function (x) { return x.proyecto; }).join(', ') }) }));
    var q = PEDIDOS_QUITADO && PEDIDOS_QUITADO.d === d ? PEDIDOS_QUITADO : null;
    if (q) {
      q.nodo = el('div', { class: 'deshacer', role: 'status' }, el('span', { text: T('pantalla.pedidosQuitaste', { campo: q.campo }) }), el('button', { class: 'sec', type: 'button', text: T('pantalla.pedidosDeshacer'), onclick: function () {
        // un deshacer apagado por otro cambio no vuelve nada: el aviso ya no se ve
        if (PEDIDOS_QUITADO !== q) return;
        PEDIDOS_QUITADO = null;
        if (q.antes === undefined) delete d.work_items; else d.work_items = q.antes;
        render();
      } }));
      box.appendChild(q.nodo);
    }
    // arriba: el tipo y los campos fijos, que van en todos los pedidos
    var setTipo = function (v) { if (v === '') { if (esObjeto(d.work_items)) delete d.work_items.type; } else w().type = v; limpiar(); };
    var controlTipo;
    if (tipos) {
      var lista = actual.type && tipos.indexOf(actual.type) < 0 ? [actual.type].concat(tipos) : tipos;
      var sel = el('select', { 'aria-label': T('pantalla.pedidosTipo'), 'data-path': 'work_items.type', onchange: function (e) { setTipo(e.target.value); render(); } }, el('option', { value: '', text: T('pantalla.pedidosTipoEjemplo'), selected: actual.type ? null : 'selected' }));
      lista.forEach(function (v) { sel.appendChild(el('option', { value: v, text: v, selected: v === actual.type ? 'selected' : null })); });
      sel.value = actual.type || '';
      var mios = problemasEn(pr, 'work_items.type');
      if (mios.length) sel.setAttribute('class', 'bad');
      controlTipo = el('div', { class: 'campo' }, el('label', { text: T('pantalla.pedidosTipo') }), sel);
      mios.forEach(function (x) { controlTipo.appendChild(el('div', { class: 'err', text: x.message })); });
    } else controlTipo = campo(T('pantalla.pedidosTipo'), actual.type, setTipo, 'work_items.type', pr, { placeholder: T('pantalla.pedidosTipoEjemplo'), onchange: function () { render(); } });
    // la organización y el proyecto, arriba del tipo; uno vacío se saca del borrador. El aviso de lo que falta cambia al
    // escribir, sin volver a pintar (pintar al salir del campo se comería el foco o el clic siguiente); cambiar de destino
    // vuelve a leer los tipos, y la pantalla se pinta cuando llega la respuesta
    var setDestino = function (k) { return function (v) {
      if (v.trim() === '') { if (esObjeto(d.work_items)) delete d.work_items[k]; } else w()[k] = v.trim();
      limpiar();
      if (aviso) { var f = faltaDe(); aviso.textContent = f ? T(f) : ''; aviso.hidden = !f; }
    }; };
    var releer = function () { var nuevo = destinoDe(); if (claveDeDestino(nuevo) === claveDeDestino(destino)) return; delete TIPOS_PEDIDO[claveDeDestino(nuevo)]; tiposDePedidoLeidos(nuevo); };
    var org = campo(T('pantalla.pedidosOrganizacion'), actual.org, setDestino('org'), 'work_items.org', pr, { onchange: releer });
    var proyecto = campo(T('pantalla.pedidosProyecto'), actual.project, setDestino('project'), 'work_items.project', pr, { onchange: releer });
    var arriba = el('div', { class: 'pedidos-arriba' }, org, proyecto, controlTipo, el('span', { class: 'sep', 'aria-hidden': 'true' }),
      el('span', { class: 'nota', 'data-path': 'work_items.solo-vulnerabilidades', text: T('pantalla.pedidosSoloVulnerabilidades') }));
    camposFijos(d, w, limpiar, porRef, catalogo, pr).forEach(function (n) { arriba.appendChild(n); });
    box.appendChild(arriba);
    // abajo: una fila por campo y una columna por gravedad
    var leidos = catalogo && C.r.proyecto ? el('span', { class: 'muted', text: T('pantalla.pedidosLeidosDe', { proyecto: C.r.proyecto }) }) : null;
    box.appendChild(el('div', { class: 'pedidos-gravedad' }, el('div', { class: 'pedidos-t' }, el('p', { class: 'sub-t', text: T('pantalla.pedidosPorGravedad') }),
      el('span', { class: 'nota', 'data-path': 'work_items.solo-vulnerabilidades', text: T('pantalla.pedidosSoloVulnerabilidades') }), leidos),
      el('p', { class: 'solo-celular muted', text: T('pantalla.pedidosDeslizar') }),
      el('div', { class: 'tbl-wrap' }, tablaPorGravedad(d, w, limpiar, porRef, catalogo, actual.type, pr)),
      el('p', { class: 'pedidos-pie', text: T('pantalla.pedidosCeldasAyuda') })));
    problemasEn(pr, 'work_items.by_severity').forEach(function (x) { box.appendChild(el('div', { class: 'err', text: x.message })); });
    box.appendChild(restoYTexto(s, d, pr, 'work_items', T('pantalla.pedidosComoTexto')));
    return box;
  }
  // el umbral de cobertura: un porcentaje entero de 1 a 100; vacío, el de siempre (75)
  function editorCobertura(s, d, pr) {
    var c = esObjeto(d.coverage) ? d.coverage : {};
    return el('div', { class: 'pila' }, campo(T('pantalla.porcentajeMinimoDeLasLineas2'), c.min_touched_lines_pct, function (v) {
      if (v === '') { if (esObjeto(d.coverage)) { delete d.coverage.min_touched_lines_pct; if (!Object.keys(d.coverage).length) delete d.coverage; } return; }
      if (!esObjeto(d.coverage)) d.coverage = {};
      d.coverage.min_touched_lines_pct = numOTexto(v);
    }, 'coverage.min_touched_lines_pct', pr, { inputmode: 'numeric', placeholder: T('pantalla.coberturaDeFabrica') }));
  }
  // las vueltas de revisores: el tope (entero de 1 a 6; vacío, el de fábrica, 2) y los prefijos que la organización suma
  // a los de fábrica como «seguridad o datos». Una clave que queda vacía se saca: no se propone un «{}»
  function editorRevision(s, d, pr) {
    var r = esObjeto(d.review) ? d.review : {};
    function limpiar() { if (esObjeto(d.review) && !Object.keys(d.review).length) delete d.review; }
    var box = el('div', { class: 'pila' }, campo(T('pantalla.topeDeVueltasCampo'), r.max_rounds, function (v) {
      if (v === '') { if (esObjeto(d.review)) { delete d.review.max_rounds; limpiar(); } return; }
      if (!esObjeto(d.review)) d.review = {};
      d.review.max_rounds = numOTexto(v);
    }, 'review.max_rounds', pr, { inputmode: 'numeric' }));
    var prefijos = Array.isArray(r.blocking_prefixes) ? r.blocking_prefixes : [];
    box.appendChild(listaDeTextos(T('pantalla.prefijosDeSeguridadODatosCampo'), T('pantalla.prefijosDeSeguridadODatosAyuda'), prefijos, function (l) {
      if (!l.length) { if (esObjeto(d.review)) { delete d.review.blocking_prefixes; limpiar(); } return; }
      if (!esObjeto(d.review)) d.review = {};
      d.review.blocking_prefixes = l;
    }, 'review.blocking_prefixes', pr, T('pantalla.prefijoEjemplo'), T('pantalla.agregarPrefijo'), T('pantalla.ningunaAgregadaLoNormal')));
    // desde qué gravedad un hallazgo confirmado frena: el mismo corte para la revisión del plan y la del código
    box.appendChild(selector(T('pantalla.gravedadQueFrenaCampo'), r.blocking_severity, [['', T('pantalla.gravedadDeFabrica')], ['bug', T('pantalla.gravedadBug')], ['robustness', T('pantalla.gravedadRobustez')], ['all', T('pantalla.gravedadTodo')]], function (v) {
      if (v === '') { if (esObjeto(d.review)) { delete d.review.blocking_severity; limpiar(); } return; }
      if (!esObjeto(d.review)) d.review = {};
      d.review.blocking_severity = v;
    }, 'review.blocking_severity', pr));
    return box;
  }
  // el aviso de contexto: el umbral en tokens (100.000 a 900.000; vacío, el de fábrica, 300.000)
  function editorContexto(s, d, pr) {
    var c = esObjeto(d.context_notice) ? d.context_notice : {};
    return el('div', { class: 'pila' }, campo(T('pantalla.avisoDeContextoCampo'), c.tokens, function (v) {
      if (v === '') { if (esObjeto(d.context_notice)) { delete d.context_notice.tokens; if (!Object.keys(d.context_notice).length) delete d.context_notice; } return; }
      if (!esObjeto(d.context_notice)) d.context_notice = {};
      d.context_notice.tokens = numOTexto(v);
    }, 'context_notice.tokens', pr, { inputmode: 'numeric', placeholder: T('pantalla.avisoDeContextoDeFabrica') }));
  }
  // la revisión de la semana: prendida o no (vacío, de fábrica: prendida) y sus dos topes. Los rangos los dice el lector
  // al revisar; un campo vacío saca su subclave y sin subclaves sale la clave
  function editorRevisionSemanal(s, d, pr) {
    var w = esObjeto(d.weekly_review) ? d.weekly_review : {};
    function poner(k, v) {
      if (v === '') { if (esObjeto(d.weekly_review)) { delete d.weekly_review[k]; if (!Object.keys(d.weekly_review).length) delete d.weekly_review; } return; }
      if (!esObjeto(d.weekly_review)) d.weekly_review = {};
      d.weekly_review[k] = k === 'enabled' ? v === 'true' : numOTexto(v);
    }
    var en = w.enabled === false ? 'false' : w.enabled === true ? 'true' : '';
    var ops = [['', T('pantalla.revisionSemanalDeFabrica')], ['true', T('pantalla.revisionSemanalPrendida')], ['false', T('pantalla.revisionSemanalApagada')]];
    return el('div', { class: 'pila' },
      selector(T('pantalla.revisionSemanalCampo'), en, ops, function (v) { poner('enabled', v); }, 'weekly_review.enabled', pr),
      campo(T('pantalla.revisionSemanalTope'), w.budget_usd, function (v) { poner('budget_usd', v); }, 'weekly_review.budget_usd', pr, { inputmode: 'decimal', placeholder: T('pantalla.revisionSemanalTopeDeFabrica') }),
      campo(T('pantalla.revisionSemanalMaterial'), w.max_chars, function (v) { poner('max_chars', v); }, 'weekly_review.max_chars', pr, { inputmode: 'numeric', placeholder: T('pantalla.revisionSemanalMaterialDeFabrica') }));
  }
  // el pase adversarial: la política de la organización, que sólo puede subir (vacío = de fábrica, auto); no hay «off»
  function editorPaseAdversarial(s, d, pr) {
    var p = esObjeto(d.deep_review) ? d.deep_review : {};
    var poner = ponerEn(d, 'deep_review');
    var ops = [['', T('pantalla.paseAdversarialDeFabrica')], ['always', T('pantalla.paseAdversarialSiempre')], ['auto', T('pantalla.paseAdversarialAuto')]];
    // la matriz de la revisión del código: delicada o no, chica o grande, con el dueño presente o ausente
    var deFab = T('pantalla.deFabrica');
    return el('div', { class: 'pila' }, selector(T('pantalla.paseAdversarialCampo'), p.default, ops, function (v) { poner('default', v); }, 'deep_review.default', pr),
      selector(T('pantalla.paseDelicadaCampo'), p.delicate, [['', deFab + ' (' + T('pantalla.opcionSiempre') + ')'], ['always', T('pantalla.opcionSiempre')], ['ask', T('pantalla.opcionPreguntar')]], function (v) { poner('delicate', v); }, 'deep_review.delicate', pr),
      campo(T('pantalla.paseChicaHastaCampo'), p.small_max_files, function (v) { poner('small_max_files', v === '' ? '' : numOTexto(v)); }, 'deep_review.small_max_files', pr, { inputmode: 'numeric', placeholder: T('pantalla.paseChicaHastaDeFabrica') }),
      selector(T('pantalla.paseChicaDeDiaCampo'), p.small_routine_day, [['', deFab + ' (' + T('pantalla.opcionPreguntar') + ')'], ['ask', T('pantalla.opcionPreguntar')], ['run', T('pantalla.opcionCorrer')], ['skip', T('pantalla.opcionSaltear')]], function (v) { poner('small_routine_day', v); }, 'deep_review.small_routine_day', pr),
      selector(T('pantalla.paseChicaAusenteCampo'), p.small_routine_owner_away, [['', deFab + ' (' + T('pantalla.opcionCorrer') + ')'], ['run', T('pantalla.opcionCorrer')], ['skip', T('pantalla.opcionSaltear')], ['wait', T('pantalla.opcionEsperar')]], function (v) { poner('small_routine_owner_away', v); }, 'deep_review.small_routine_owner_away', pr),
      selector(T('pantalla.paseGrandeCampo'), p.large_routine, [['', deFab + ' (' + T('pantalla.opcionCorrer') + ')'], ['run', T('pantalla.opcionCorrer')], ['ask', T('pantalla.opcionPreguntar')]], function (v) { poner('large_routine', v); }, 'deep_review.large_routine', pr));
  }
  // una clave de una sección: vacío la saca (y sin claves sale la sección); si no, la pone
  function ponerEn(d, sec) {
    return function (k, v) {
      if (v === '' || v === undefined) { if (esObjeto(d[sec])) { delete d[sec][k]; if (!Object.keys(d[sec]).length) delete d[sec]; } return; }
      if (!esObjeto(d[sec])) d[sec] = {};
      d[sec][k] = v;
    };
  }
  // la revisión del plan: cuándo corre (delicada, rutina, rutina con el dueño ausente), quién aprueba, qué pasa con un
  // rechazo, los minutos que cuentan como dueño ausente y las lentes. Vacío: el de fábrica
  function editorRevisionDelPlan(s, d, pr) {
    var p = esObjeto(d.plan_review) ? d.plan_review : {};
    var poner = ponerEn(d, 'plan_review');
    var deFab = T('pantalla.deFabrica');
    var siNo = function (v) { return v === true ? 'true' : v === false ? 'false' : ''; };
    var lentes = Array.isArray(p.lenses) ? p.lenses : [];
    return el('div', { class: 'pila' },
      selector(T('pantalla.revisionDelPlanDelicada'), p.delicate, [['', deFab + ' (' + T('pantalla.opcionSiempre') + ')'], ['always', T('pantalla.opcionSiempre')], ['ask', T('pantalla.opcionPreguntar')]], function (v) { poner('delicate', v); }, 'plan_review.delicate', pr),
      selector(T('pantalla.revisionDelPlanRutina'), p.routine, [['', deFab + ' (' + T('pantalla.opcionPreguntar') + ')'], ['always', T('pantalla.opcionSiempre')], ['ask', T('pantalla.opcionPreguntar')], ['never', T('pantalla.opcionNunca')]], function (v) { poner('routine', v); }, 'plan_review.routine', pr),
      selector(T('pantalla.revisionDelPlanAusente'), p.routine_owner_away, [['', deFab + ' (' + T('pantalla.opcionRevisar') + ')'], ['review', T('pantalla.opcionRevisar')], ['wait', T('pantalla.opcionEsperar')], ['skip', T('pantalla.opcionSaltear')]], function (v) { poner('routine_owner_away', v); }, 'plan_review.routine_owner_away', pr),
      selector(T('pantalla.revisionDelPlanQuienAprueba'), p.routine_approval, [['', deFab + ' (' + T('pantalla.opcionLaRevision') + ')'], ['review', T('pantalla.opcionLaRevision')], ['person', T('pantalla.opcionUnaPersona')]], function (v) { poner('routine_approval', v); }, 'plan_review.routine_approval', pr),
      selector(T('pantalla.revisionDelPlanRechazoAlDueno'), siNo(p.rejected_reaches_owner), [['', deFab + ' (' + T('pantalla.opcionNo') + ')'], ['true', T('pantalla.opcionSi')], ['false', T('pantalla.opcionNo')]], function (v) { poner('rejected_reaches_owner', v === '' ? '' : v === 'true'); }, 'plan_review.rejected_reaches_owner', pr),
      campo(T('pantalla.revisionDelPlanMinutos'), p.owner_away_minutes, function (v) { poner('owner_away_minutes', v === '' ? '' : numOTexto(v)); }, 'plan_review.owner_away_minutes', pr, { inputmode: 'numeric', placeholder: T('pantalla.revisionDelPlanMinutosDeFabrica') }),
      listaDeTextos(T('pantalla.revisionDelPlanLentes'), T('pantalla.revisionDelPlanLentesAyuda'), lentes, function (l) { poner('lenses', l.length ? l : ''); }, 'plan_review.lenses', pr, 'suposicion-falsa', T('pantalla.agregarLente'), T('pantalla.revisionDelPlanLentesDeFabrica')));
  }
  // con qué corre la revisión: el revisor (el primero de la lista), el orden de respaldo, el comando propio (sólo con
  // «custom») y cuántos verificadores. Vacío: el de fábrica (Claude, uno por clase)
  function editorConQueRevisa(s, d, pr) {
    var r = esObjeto(d.review_runner) ? d.review_runner : {};
    var poner = ponerEn(d, 'review_runner');
    var deFab = T('pantalla.deFabrica');
    var orden = Array.isArray(r.order) ? r.order : [];
    var corredores = [['', deFab + ' (Claude)'], ['claude', 'Claude'], ['codex', 'Codex'], ['cursor', 'Cursor'], ['claude-ollama', 'Claude + Ollama'], ['custom', T('pantalla.conQueRevisaPropio')]];
    var box = el('div', { class: 'pila' },
      selector(T('pantalla.conQueRevisaRevisor'), orden[0] || '', corredores, function (v) {
        if (v === '') { poner('order', ''); return; }
        poner('order', [v].concat(orden.filter(function (x) { return x !== v; })));
      }, 'review_runner.first', pr),
      listaDeTextos(T('pantalla.conQueRevisaOrden'), T('pantalla.conQueRevisaOrdenAyuda'), orden, function (l) { poner('order', l.length ? l : ''); }, 'review_runner.order', pr, 'claude', T('pantalla.agregarRevisor'), T('pantalla.conQueRevisaOrdenDeFabrica')));
    if (orden.indexOf('custom') >= 0) {
      box.appendChild(campo(T('pantalla.conQueRevisaComando'), r.custom_command, function (v) { poner('custom_command', v); }, 'review_runner.custom_command', pr, { placeholder: T('pantalla.conQueRevisaComandoEjemplo') }));
    }
    box.appendChild(selector(T('pantalla.conQueRevisaVerificadores'), r.verifiers, [['', deFab + ' (' + T('pantalla.verificadorPorClase') + ')'], ['per_lens', T('pantalla.verificadorPorClase')], ['per_finding', T('pantalla.verificadorPorHallazgo')]], function (v) { poner('verifiers', v); }, 'review_runner.verifiers', pr));
    return box;
  }
  // las estimaciones: la unidad (vacío, horas) y sus dos tasas a horas; la línea de abajo dice lo que leen hoy las máquinas.
  // Una clave que queda vacía se saca: no se propone un «{}»
  function editorEstimaciones(s, d, pr) {
    var e = esObjeto(d.estimates) ? d.estimates : {};
    function poner(k, v) {
      if (v === '') { if (esObjeto(d.estimates)) { delete d.estimates[k]; if (!Object.keys(d.estimates).length) delete d.estimates; } return; }
      if (!esObjeto(d.estimates)) d.estimates = {};
      d.estimates[k] = k === 'unit' ? v : numOTexto(v);
    }
    var box = el('div', { class: 'pila' },
      selector(T('pantalla.unidadDeLasEstimaciones'), e.unit, [['', T('pantalla.unidadDeFabrica')], ['hours', T('pantalla.unidadHoras')], ['days', T('pantalla.unidadDias')], ['points', T('pantalla.unidadPuntos')]], function (v) { poner('unit', v); render(); }, 'estimates.unit', pr),
      campo(T('pantalla.horasPorDia'), e.hours_per_day, function (v) { poner('hours_per_day', v); }, 'estimates.hours_per_day', pr, { inputmode: 'decimal', placeholder: '8' }),
      campo(T('pantalla.horasPorPunto'), e.hours_per_point, function (v) { poner('hours_per_point', v); }, 'estimates.hours_per_point', pr, { inputmode: 'decimal' }));
    var ex = s.extras || {};
    var hoy = ex.hoy;
    var u = { hours: T('pantalla.unidadHoras'), days: T('pantalla.unidadDias'), points: T('pantalla.unidadPuntos') };
    box.appendChild(el('p', { class: 'muted', text: hoy
      ? T('pantalla.hoy') + (u[hoy.unit] || hoy.unit) + ' · ' + hoy.hours_per_day + T('pantalla.estHorasPorDia') + ' · ' + (hoy.hours_per_point ? hoy.hours_per_point + T('pantalla.estHorasPorPunto') : T('pantalla.estSinTasaPorPunto'))
      : T('pantalla.hoy') + (ex.motivoHoy || T('pantalla.estSinLeer')) }));
    return box;
  }
  // «Tu tecnología»: lo que el arnés ya conoce, las terminaciones de la organización, las herramientas de prueba (de
  // fábrica, cambiadas o agregadas) y las tres reglas. Una clave que queda vacía se saca: no se propone un «{}»
  var TEC_FORM = null;     // la herramienta que se está cambiando: { name, r, fabrica }
  var TEC_AGENTE = false;  // se tocó «Pedíselo a tu agente»
  var TEC_REEMPLAZAR = null;  // la interna cuya frase de «Reemplazar» está a la vista
  var TEC_AGREGAR_REPO = null;  // la herramienta del formulario abierto donde se tocó «Agregar un repo»: se ve el selector
  var TEC_NOMBRES = { dotnet: '.NET', vitest: 'Vitest', jest: 'Jest', node: 'Node (node --test)', pytest: 'pytest (Python)', go: 'Go', maven: 'Maven (Java)', gradle: 'Gradle (Java, Kotlin)', karma: 'Karma (Angular)', playwright: 'Playwright (punta a punta)' };
  var TEC_ARCHIVOS = { dotnet: '.sln, .csproj', vitest: 'package.json (vitest)', jest: 'package.json (jest)', node: 'package.json (node --test)' };
  // el nombre para personas: el de fábrica, o el «label» que le puso la organización a su receta; si no, el id
  function nombreDe(r) { return TEC_NOMBRES[r.name] || (typeof r.label === 'string' && r.label) || r.name; }
  // un <repo> de team-repos.json en una línea: «azure · org/proyecto/repo», «github · org/repo» o, uno que vive en
  // grupos, «<plataforma> · grupo/sub/repo (servidor)»
  function repoEnTexto(x) {
    if (!esObjeto(x)) return '?';
    var servidor = x.namespace && x.host ? ' (' + x.host + ')' : '';
    return (x.platform || '?') + ' · ' + [x.org, x.namespace, x.project, x.repo].filter(function (v) { return v != null && v !== ''; }).join('/') + servidor;
  }
  // La clave con que se distinguen los repos: como la identidad del lector, sin mayúsculas y con los %20 de una ruta
  // copiada de la web leídos como espacio. Un repo que vive en grupos suma su grupo y su servidor: dos con el mismo
  // nombre en grupos o servidores distintos son dos repos. La de uno sin grupo es la de siempre.
  function claveDeRepo(x) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return '';
    var sinEscapes = function (v) { try { return decodeURIComponent(String(v || '')); } catch (e) { return String(v || ''); } };
    var partes = [x.platform, x.org, x.project || '', x.repo];
    if (x.namespace) partes = partes.concat(['@' + x.namespace, '@' + (x.host || '')]);
    return partes.map(sinEscapes).join('/').toLowerCase();
  }
  function stackDe(d) { if (!esObjeto(d.stack)) d.stack = {}; return d.stack; }
  function limpiarStack(d) {
    if (!esObjeto(d.stack)) return;
    ['code_extensions', 'test_runners'].forEach(function (k) { if (Array.isArray(d.stack[k]) && !d.stack[k].length) delete d.stack[k]; });
    if (esObjeto(d.stack.rules) && !Object.keys(d.stack.rules).length) delete d.stack.rules;
    if (!Object.keys(d.stack).length) delete d.stack;
  }
  function guardarRunner(d, r) {
    var l = (Array.isArray(stackDe(d).test_runners) ? d.stack.test_runners : []).filter(function (x) { return !x || x.name !== r.name; });
    l.push(r); d.stack.test_runners = l;
  }
  function quitarRunner(d, name) {
    if (!esObjeto(d.stack) || !Array.isArray(d.stack.test_runners)) return;
    d.stack.test_runners = d.stack.test_runners.filter(function (x) { return !x || x.name !== name; });
    limpiarStack(d);
  }
  function boton(texto, onclick) { return el('button', { class: 'sec', type: 'button', text: texto, onclick: onclick }); }
  function formRunner(d, ex) {
    var f = TEC_FORM; var r = f.r;
    var upd = function (k) { return function (v) { r[k] = v; }; };
    var dentro = function (o, k) { return function (v) { if (!esObjeto(r[o])) r[o] = {}; r[o][k] = v; }; };
    var res = esObjeto(r.results) ? r.results : {}; var cov = esObjeto(r.coverage) ? r.coverage : null;
    // el filtro de cada repo y el de por defecto: se ven y se editan, cada renglón con su «Quitar», y «Agregar un repo»
    // elige de los repos de la organización (los da el servidor); lo demás de la receta viaja intacto en la copia
    var repos = Array.isArray(r.repos) ? r.repos : [];
    var clave = claveDeRepo;
    var porRepo = el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.tecFiltroPorRepo') }), el('p', { class: 'sub-d', text: T('pantalla.tecFiltroPorRepoAyuda') }),
      campo(T('pantalla.tecFiltroPorDefecto'), r.args_default, function (v) { if (v === '') delete r.args_default; else r.args_default = v; }, 'runner.args_default', []));
    repos.forEach(function (x, i) {
      var nombre = repoEnTexto(x && x.repo);
      porRepo.appendChild(el('div', { class: 'fila filtro-repo' }, campo(nombre, x && x.args, function (v) { if (esObjeto(r.repos[i])) r.repos[i].args = v; }, 'runner.repos.' + i + '.args', []),
        el('button', { class: 'sec', type: 'button', text: T('pantalla.tecQuitarRepo'), 'aria-label': T('pantalla.tecQuitarRepo') + ' ' + nombre, onclick: function () { r.repos.splice(i, 1); if (!r.repos.length) delete r.repos; render(); } })));
    });
    var usados = repos.map(function (x) { return clave(x && x.repo); });
    var libres = (Array.isArray(ex.repos) ? ex.repos : []).filter(function (x) { return usados.indexOf(clave(x)) < 0; });
    var agregando = TEC_AGREGAR_REPO === f.name;
    if (agregando && libres.length) {
      porRepo.appendChild(selector(T('pantalla.tecElegiUnRepo'), '', [['', T('pantalla.tecElegiUnRepo')]].concat(libres.map(function (x) { return [clave(x), repoEnTexto(x)]; })), function (v) {
        var e = libres.filter(function (x) { return clave(x) === v; })[0];
        if (!e) return;
        r.repos = (Array.isArray(r.repos) ? r.repos : []).concat([{ repo: copia(e), args: '' }]);
        TEC_AGREGAR_REPO = null; render();
      }, 'runner.repos.nuevo', []));
    } else if (agregando) {
      porRepo.appendChild(el('p', { class: 'muted', text: T('pantalla.tecNoHayMasRepos') + (ex.reposMotivo ? ' (' + ex.reposMotivo + ')' : '') }));
    } else {
      porRepo.appendChild(el('div', { class: 'fila' }, boton(T('pantalla.tecAgregarUnRepo'), function () { TEC_AGREGAR_REPO = f.name; render(); })));
    }
    return el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.tecCambiarLaHerramienta', { nombre: nombreDe(r) }) }),
      el('div', { class: 'msg warn' }, el('b', { text: T('pantalla.tecElComandoCorreEnCadaComputadora') })),
      campo(T('pantalla.tecArchivoQueLaDetecta'), r.detect, upd('detect'), 'runner.detect', []),
      campo(T('pantalla.tecComando'), r.command, upd('command'), 'runner.command', []),
      selector(T('pantalla.tecQueReporteDeja'), res.format, [['junit', T('pantalla.tecReporteJunit')], ['jest-json', T('pantalla.tecReporteJest')], ['trx', T('pantalla.tecReporteTrx')]], dentro('results', 'format'), 'runner.results.format', []),
      campo(T('pantalla.tecDondeQuedaElReporte'), res.path, dentro('results', 'path'), 'runner.results.path', []),
      selector(T('pantalla.tecMideLaCobertura'), cov ? cov.format : '', [['', T('pantalla.tecNoMide')], ['cobertura', T('pantalla.tecFormatoCobertura')], ['lcov', 'lcov'], ['istanbul-json', 'istanbul'], ['jacoco', 'JaCoCo'], ['go-cover', 'Go']], function (v) {
        if (!v) delete r.coverage; else { if (!esObjeto(r.coverage)) r.coverage = { path: '' }; r.coverage.format = v; }
        render();
      }, 'runner.coverage.format', []),
      cov ? campo(T('pantalla.tecDondeQuedaLaCobertura'), cov.path, dentro('coverage', 'path'), 'runner.coverage.path', []) : null,
      porRepo,
      f.fabrica ? el('p', { class: 'sub-d', text: T('pantalla.tecAlGuardarUsaEsta') }) : null,
      el('div', { class: 'fila' }, el('button', { type: 'button', text: T('pantalla.tecGuardar'), onclick: function () { guardarRunner(d, r); TEC_FORM = null; render(); } }), boton(T('pantalla.tecCancelar'), function () { TEC_FORM = null; render(); })));
  }
  function editorTecnologia(s, d, pr) {
    var ex = s.extras || {};
    var st = esObjeto(d.stack) ? d.stack : {};
    var box = el('div', { class: 'pila' }, el('p', { class: 'sub-d', text: T('pantalla.tecYaReconoce') }));
    // las terminaciones que ya cuenta como código, por lenguaje: las da el servidor del lector del arnés (code-files.js)
    var reconocidas = Array.isArray(ex.reconocidas) ? ex.reconocidas : null;
    var yaEsta = {};
    if (reconocidas) {
      var det = el('details', { class: 'reconocidas', 'data-reconocidas': '' }, el('summary', { text: T('pantalla.tecVerTerminaciones') }));
      var ul = el('ul', { class: 'muted' });
      reconocidas.forEach(function (g) {
        (g.exts || []).forEach(function (e) { yaEsta[e] = true; });
        ul.appendChild(el('li', {}, el('b', { text: g.language + ': ' }), el('span', { text: (g.exts || []).join(', ') })));
      });
      det.appendChild(ul);
      box.appendChild(det);
    } else if (ex.reconocidasMotivo) box.appendChild(el('p', { class: 'muted', 'data-reconocidas-motivo': '', text: ex.reconocidasMotivo }));
    // 1. las terminaciones que también son código; una que ya reconoce se avisa mientras se escribe
    var exts = Array.isArray(st.code_extensions) ? st.code_extensions.slice() : [];
    var avisoYaReconoce = el('p', { class: 'muted', 'data-ya-reconoce': '' });
    var pintarAviso = function (l) {
      var repetidas = (l || []).filter(function (e) { return yaEsta[String(e || '').trim().toLowerCase()]; });
      avisoYaReconoce.textContent = repetidas.length ? T('pantalla.tecYaLaReconoce', { ext: repetidas.join(', ') }) : '';
    };
    pintarAviso(exts);
    var lista = listaDeTextos(T('pantalla.tecLenguajesQueNoConoce'), T('pantalla.tecLenguajesAyuda'), exts, function (l) { stackDe(d).code_extensions = l; limpiarStack(d); pintarAviso(l); }, 'stack.code_extensions', pr, T('pantalla.tecTerminacionEjemplo'), T('pantalla.tecAgregarTerminacion'), T('pantalla.ningunaAgregadaLoNormal'));
    lista.appendChild(avisoYaReconoce);
    box.appendChild(lista);
    // 2. las herramientas de prueba
    var org = Array.isArray(st.test_runners) ? st.test_runners : [];
    var deOrg = {}; org.forEach(function (r) { if (r && r.name) deOrg[r.name] = r; });
    var fabrica = ex.fabrica || [];
    var tabla = el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.tecComoSeCorrenLasPruebas') }), el('p', { class: 'sub-d', text: T('pantalla.tecComoSeCorrenAyuda') }));
    // las herramientas, plegadas: casi nadie las toca. Se abren solas si la organización tiene alguna propia, una fila
    // espera su frase o hay un problema que mostrar
    var abiertas = TEC_REEMPLAZAR || org.length || !ex.fabrica || (pr || []).some(function (x) { return String(x.path).indexOf('stack.test_runners') === 0; });
    var filas = el('details', { class: 'mas-info herramientas' }, el('summary', { text: T('pantalla.tecVerHerramientas', { n: (ex.internos || []).length + fabrica.length + org.length }) }));
    if (abiertas) filas.setAttribute('open', 'open');
    tabla.appendChild(filas);
    // cada fila con las mismas cuatro columnas: nombre, archivo que la detecta, origen y acción. Las internas no se
    // editan: «Reemplazar» hace lo de «Pedíselo a tu agente» con la frase armada para esa herramienta (la copia si el
    // navegador deja) y la muestra en la fila, con lo que pasa después
    (ex.internos || []).forEach(function (n) {
      var abierta = TEC_REEMPLAZAR === n;
      var frase = T('pantalla.tecFraseReemplazar', { nombre: TEC_NOMBRES[n] || n, archivo: String(TEC_ARCHIVOS[n] || '').replace(/ \(.*\)$/, '') });
      filas.appendChild(el('div', { class: 'fila', 'data-runner': n }, el('span', { text: TEC_NOMBRES[n] || n }), el('span', { class: 'muted', text: TEC_ARCHIVOS[n] || '' }), el('span', { text: T('pantalla.tecIncluidaEnElArnes') }),
        el('span', {}, boton(T('pantalla.tecReemplazar'), function () {
          TEC_REEMPLAZAR = n;
          try { if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(frase).catch(function () {}); } catch (e) { /* sin portapapeles, la frase queda a la vista */ }
          render();
        }))));
      if (abierta) filas.appendChild(el('div', { class: 'msg ok', 'data-reemplazar': n }, el('b', { text: T('pantalla.tecPegaEstaFrase') }), el('p', { text: '«' + frase + '»' }), el('p', { text: T('pantalla.tecAlReemplazarPasa') })));
    });
    // el motivo exacto, plegado: lo arma el servidor y no está traducido
    if (!ex.fabrica) filas.appendChild(aviso('nm', T('pantalla.tecSinListaDeFabrica'), ex.motivo || null));
    fabrica.forEach(function (f) {
      var mia = deOrg[f.name];
      var acciones = el('span', {}, boton(T('pantalla.tecCambiar'), function () { TEC_FORM = { name: f.name, r: copia(mia || { name: f.name, detect: f.detect, command: f.command, results: f.results, coverage: f.coverage }), fabrica: f }; if (!TEC_FORM.r.coverage) delete TEC_FORM.r.coverage; render(); }));
      if (mia) acciones.appendChild(boton(T('pantalla.tecVolverALaDeFabrica'), function () { quitarRunner(d, f.name); render(); }));
      filas.appendChild(el('div', { class: 'fila', 'data-runner': f.name }, el('span', { text: TEC_NOMBRES[f.name] || f.name }), el('span', { class: 'muted', text: (f.files || []).join(', ') }), el('span', { text: mia ? T('pantalla.tecCambiadaPorTuOrganizacion') : T('pantalla.tecDeFabricaSeCambia') }), acciones));
    });
    org.forEach(function (r) {
      if (!r || !r.name || fabrica.some(function (f) { return f.name === r.name; })) return;
      filas.appendChild(el('div', { class: 'fila', 'data-runner': r.name }, el('span', { text: nombreDe(r) }), el('span', { class: 'muted', text: r.detect || '' }), el('span', { text: T('pantalla.tecAgregadaPorTuOrganizacion') }),
        el('span', {}, boton(T('pantalla.tecCambiar'), function () { TEC_FORM = { name: r.name, r: copia(r), fabrica: null }; render(); }), boton(T('pantalla.tecBorrar'), function () { quitarRunner(d, r.name); render(); }))));
    });
    (pr || []).filter(function (x) { return String(x.path).indexOf('stack.test_runners') === 0; }).forEach(function (x) { MOSTRADOS.push(x); filas.appendChild(el('div', { class: 'err', text: x.donde + ': ' + x.message })); });
    box.appendChild(tabla);
    if (TEC_FORM) box.appendChild(formRunner(d, ex));
    else TEC_AGREGAR_REPO = null;
    // pedirle al agente una herramienta que no está: la frase, y qué pasa después
    var frase = T('pantalla.tecFraseParaElAgente');
    var agente = el('div', { class: 'sub' }, el('p', { class: 'sub-d', text: T('pantalla.tecUsanOtraHerramienta') }), boton(T('pantalla.tecPediseloATuAgente'), function () {
      TEC_AGENTE = true;
      try { if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(frase).catch(function () {}); } catch (e) { /* sin portapapeles, la frase queda a la vista */ }
      render();
    }));
    if (TEC_AGENTE) agente.appendChild(el('div', { class: 'msg ok' }, el('b', { text: T('pantalla.tecPegaEstaFrase') }), el('p', { text: '«' + frase + '»' }), el('p', { text: T('pantalla.tecElAgenteMira') })));
    box.appendChild(agente);
    // 3. las reglas del equipo
    var reglas = esObjeto(st.rules) ? st.rules : {};
    var regla = function (k) { return function (v) { var x = stackDe(d); if (!esObjeto(x.rules)) x.rules = {}; if (v === '') delete x.rules[k]; else x.rules[k] = v; limpiarStack(d); }; };
    box.appendChild(el('div', { class: 'sub' }, el('p', { class: 'sub-t', text: T('pantalla.tecReglasDeTuEquipo') }),
      selector(T('pantalla.tecEstiloDeNombres'), reglas.test_names, [['', T('pantalla.tecSinDeclararCualquiera')], ['any', T('pantalla.tecCualquierNombre')], ['pascal', T('pantalla.tecPascal')], ['snake', T('pantalla.tecSnake')]], regla('test_names'), 'stack.rules.test_names', pr),
      selector(T('pantalla.tecQuePantallas'), reglas.screen_test, [['', T('pantalla.tecSinDeclararTodas')], ['ui', T('pantalla.tecTodas')], ['react', T('pantalla.tecSoloReact')], ['off', T('pantalla.tecNinguna')]], regla('screen_test'), 'stack.rules.screen_test', pr),
      campo(T('pantalla.tecIdiomaDeLaApp'), reglas.ui_language, regla('ui_language'), 'stack.rules.ui_language', pr, { placeholder: T('pantalla.tecIdiomaEjemplo') }),
      el('p', { class: 'sub-d', text: T('pantalla.tecIdiomaVacio') })));
    return box;
  }
  function editorModos() { return el('p', {}, el('a', { href: '/como-trabaja/modos', text: T('pantalla.modosEnlace') })); }
  var EDITORES = { modos: editorModos, pedidos: editorPedidos, tecnologia: editorTecnologia, fichas: editorFichas, organizacion: editorOrganizacion, espera: editorEspera, contexto: editorContexto, revisionSemanal: editorRevisionSemanal, paseAdversarial: editorPaseAdversarial, revisionDelPlan: editorRevisionDelPlan, conQueRevisa: editorConQueRevisa, cobertura: editorCobertura, revision: editorRevision, estimaciones: editorEstimaciones, respuesta: editorRespuesta, integraciones: editorIntegraciones, aprobaciones: editorAprobaciones, direccionSitio: editorDireccionSitio, pruebaAMano: editorPruebaAMano, interruptores: editorInterruptores, coordinacion: editorCoordinacion, caminoCorto: editorCaminoCorto, oficina: editorOficina, asignados: editorAsignados, mantenimiento: editorMantenimiento, pipeline: editorPipeline, frenoProduccion: editorFrenoProduccion, ado: editorAdo, actualizacion: editorActualizacion, instalacion: editorInstalacion, hilos: editorHilos, aplicar: editorAplicar, aldia: editorActualizacionSitio, suites: editorSuites, modelos: editorModelos, paquetes: editorPaquetes, repos: editorRepos, responsables: editorResponsables, despliegues: editorDespliegues, canal: editorCanal, personas: editorPersonas, sitio: editorSitio, umbrales: editorUmbrales, paridad: editorParidad };

  // los editores de suites y modelos arman objetos vacíos para tener dónde escribir: no se mandan. Una clave vacía en el
  // archivo pediría al perfil una versión más nueva sin cambiar nada
  function vacio(v) { return v && typeof v === 'object' && !Array.isArray(v) ? !Object.keys(v).length : Array.isArray(v) && !v.length; }
  // Lo que ya estaba en el archivo se respeta aunque esté vacío: para el merge, «merge_suites: {}» no es lo mismo que no
  // tenerla (con la clave, la regla es «automatico»; sin ella, cada repo sigue su merge.mode)
  function sinVacios(s, b) {
    var clave = s.id === 'suites' ? 'merge_suites' : s.id === 'modelos' ? 'models' : null;
    if (!clave || !esObjeto(b) || !esObjeto(b[clave])) return b;
    var orig = esObjeto(S.originales[s.id]) ? S.originales[s.id] : {};
    var antes = esObjeto(orig[clave]) ? orig[clave] : null;
    var o = copia(b); var v = o[clave];
    Object.keys(v).forEach(function (k) { if (vacio(v[k]) && !(antes && k in antes)) delete v[k]; });
    if (vacio(v) && !(clave in orig)) delete o[clave];
    return o;
  }
  function revisarSeccion(s, borrador) {
    var b = baseDe(s);
    return api('/revisar', { seccion: s.id, borrador: sinVacios(s, borrador === undefined ? S.borradores[s.id] : borrador), base: b.texto === null || b.texto === undefined ? '' : b.texto, oid: b.oid === undefined ? null : b.oid }).then(function (r) {
      S.problemas[s.id] = llanos(r.problems); S.avisos[s.id] = llanos(r.avisos);
      if (r.borrador) S.borradores[s.id] = r.borrador;
      // revisado sin problemas: lo que quedaba por elegir de un choque se toma como está en los campos
      if (r.ok) delete S.conflictos[s.id];
      // el texto revisado se armó sobre otra versión (lo que se arma siempre sobre la de hoy): «Proponer» manda ésa
      if (r.ok && r.version && r.version.oid !== baseDe(s).oid) S.bases[s.id] = { texto: r.version.texto === undefined ? null : r.version.texto, oid: r.version.oid === undefined ? null : r.version.oid };
      S.textos[s.id] = r.ok ? r.texto : null;
      S.diferencias[s.id] = r.ok ? (r.diferencia || []) : []; S.resumenes[s.id] = r.ok ? (r.resumen || []) : []; S.formas[s.id] = r.ok ? (r.forma || 0) : 0;
      S.notas[s.id] = r.ok ? { ok: true, text: T('pantalla.revisadoEstaBienEscrito') + (r.aviso ? ' ' + r.aviso : '') + (r.advertencia ? ' ' + r.advertencia : '') } : { ok: false, text: mensajeLlano(r.message) || T('pantalla.hayQueCorregirLoMarcado') };
      render();
      return r;
    });
  }
  function descargar(s) {
    var texto = S.textos[s.id]; if (!texto) return;
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([texto], { type: 'application/json' })); a.download = s.archivo.split('/').pop(); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  /** Por qué no se puede proponer, en llano; el motivo exacto del sitio queda en el detalle. */
  // un repo sin una política que pida revisión: la identidad del sitio podría escribir main. Es un aviso de seguridad
  function sinPolitica(prop) { return !!(prop && !prop.habilitado && prop.codigo === 'sin_politica'); }
  function motivoProponer(m) {
    if (!m || /identidad de escritura|write identity/.test(m)) return T('pantalla.paraProponerDesdeAcaEl');
    if (/plataforma|platform/.test(m)) return T('pantalla.elSitioNoReconoceDonde');
    return T('pantalla.proponerDesdeAcaNoEsta') + m;
  }
  /** Qué pasa al proponer: se aplica solo (la opción de la organización, con políticas que el sitio cumple) o queda el pedido. */
  function textoProponer(s, prop) {
    var repo = REPO_DE[s.repo] || T('pantalla.suRepo');
    if (prop && prop.aplicaSolo) return T('pantalla.seAplicaSoloElSitio') + repo + '.';
    return T('pantalla.seAbreUnPedidoDe') + repo + '. ' + (prop && prop.motivoAplicar ? prop.motivoAplicar : T('pantalla.entraCuandoAlguienLoAprueba'));
  }
  /** Lo que cambia, para mirar antes de confirmar: el resumen, los renglones que difieren y, cerrados, los archivos enteros. */
  function vistaDeLaDiferencia(s) {
    var caja = el('div', { class: 'propuesta' });
    var res = S.resumenes[s.id] || [];
    if (res.length) { var ul = el('ul', { class: 'resumen' }); res.forEach(function (f) { ul.appendChild(el('li', { text: f })); }); caja.appendChild(ul); }
    // el pedido reescribe el archivo en el formato del sitio: los renglones que cambian s\u00f3lo de forma se cuentan, no se muestran
    if (S.formas[s.id]) caja.appendChild(el('p', { class: 'muted dif-forma', text: T('pantalla.formatoDelArchivo', { n: S.formas[s.id] }) }));
    var dif = el('div', { class: 'dif', role: 'group' });
    (S.diferencias[s.id] || []).forEach(function (tr) {
      if (tr.iguales !== undefined) { dif.appendChild(el('div', { class: 'dif-salto', text: T('pantalla.nRenglonesIguales', { n: tr.iguales }) })); return; }
      (tr.renglones || []).forEach(function (r) {
        var tipo = r.tipo === 'sale' ? 'sale' : r.tipo === 'entra' ? 'entra' : 'igual';
        var texto = el('span', { class: 'dif-texto' });
        // lo que cambi\u00f3 dentro del rengl\u00f3n, marcado
        var m = r.marca && r.marca.length === 2 && r.marca[1] > r.marca[0] ? r.marca : null;
        if (m) { texto.appendChild(el('span', { text: r.linea.slice(0, m[0]) })); texto.appendChild(el('mark', { text: r.linea.slice(m[0], m[1]) })); texto.appendChild(el('span', { text: r.linea.slice(m[1]) })); }
        else texto.textContent = r.linea;
        dif.appendChild(el('div', { class: 'dif-r dif-' + tipo }, el('span', { class: 'dif-signo', text: tipo === 'sale' ? '\u2212' : tipo === 'entra' ? '+' : ' ' }), texto));
      });
    });
    caja.appendChild(dif);
    caja.appendChild(el('details', { class: 'archivos-enteros' }, el('summary', { text: T('pantalla.verLosArchivosEnteros') }),
      el('div', { class: 'antes-despues' },
        el('div', {}, el('div', { class: 'lab', text: T('pantalla.hoy4') }), el('pre', { text: baseDe(s).texto || T('pantalla.todaviaNoHayNadaGuardado2') })),
        el('div', {}, el('div', { class: 'lab', text: T('pantalla.despuesDelCambio') }), el('pre', { text: S.textos[s.id] })))));
    return caja;
  }
  function empezarAProponer(s) { S.marcas[s.id] = nuevaMarca(); S.notas[s.id] = { confirmar: true }; render(); }
  /** Termina la propuesta de una marca: la primera respuesta buena la cierra y ninguna posterior la pisa. */
  function terminarPropuesta(s, marca, nota, bien) {
    soltarPropuesta(s);
    if (S.terminadas[marca]) { delete S.proponiendo[s.id]; render(); return; }
    delete S.proponiendo[s.id];
    // con el pedido abierto, lo propuesto todavía no está en main: la sección lo dice hasta que entra (decisión 4)
    if (bien && nota.codigo !== 'aplicado' && nota.codigo !== 'demo' && nota.enlace) S.pendientes[s.id] = { numero: numeroDePedido(nota.enlace), enlace: nota.enlace, borrador: copia(S.borradores[s.id]), base: S.bases[s.id] ? copia(S.bases[s.id]) : null };
    if (bien) { S.terminadas[marca] = true; S.originales[s.id] = copia(S.borradores[s.id]); delete S.conflictos[s.id]; olvidar(s.id); olvidarAbiertos(s.id); }
    S.notas[s.id] = nota; render();
    if (!bien) return;
    // aplicado: la versión nueva ya está; abierto: se pregunta hasta que entre o se cierre, y entonces se relee (decisión 10)
    if (nota.codigo === 'aplicado') { cargar(true).catch(alFallarLaRelectura(s)); return; }
    cargar().catch(alFallarLaRelectura(s));
    seguir(s, marca, 0);
  }
  /** El número del pedido, del final de su enlace («…/pullrequest/123», «…/pull/123»); el enlace entero si no lo trae. */
  function numeroDePedido(enlace) { var m = /(\d+)\/?(?:[?#].*)?$/.exec(String(enlace || '')); return m ? m[1] : String(enlace || ''); }
  /**
   * El pedido se cerró sin entrar: lo dice, el campo vuelve a lo que tiene main (lo propuesto se igualó con lo original
   * al proponer, así que la relectura lo trae fresco) y lo escrito queda para recuperarlo y volver a proponerlo.
   */
  function cerradoSinEntrar(s) {
    var p = S.pendientes[s.id];
    delete S.pendientes[s.id];
    var base = p.base || { texto: null, oid: null };
    // sin «original»: al recuperarlo, lo original es lo que trajo la relectura, y lo escrito queda como cambio sin proponer
    S.recuperar[s.id] = { oid: base.oid, base: base.texto, borrador: p.borrador };
    S.notas[s.id] = { ok: false, text: T('pantalla.pedidoCerradoSinEntrar', { n: p.numero }), enlace: p.enlace };
    render();
  }
  /** Lo inesperado al dibujar lo releído se dice en la sección que propuso, sin tapar el enlace de su pedido. */
  function alFallarLaRelectura(s) {
    return function (e) {
      var n = S.notas[s.id] || {};
      S.notas[s.id] = { ok: false, text: (n.text ? n.text + ' · ' : '') + T('pantalla.noPudeCargarLaPestana') + ' ' + (e && e.message ? e.message : ''), enlace: n.enlace || null };
      render();
    };
  }
  /** Con el pedido abierto, pregunta cada tanto si sigue abierto; cuando entra o se cierra, el sitio relee y la página también. */
  function seguir(s, marca, vuelta) {
    if (vuelta >= SEGUIR.vueltas) return;
    despues(SEGUIR.cada, function () {
      cuandoSeVea(function () {
        api('/propuesta?seccion=' + encodeURIComponent(s.id) + '&marca=' + marca).then(function (r) {
          // entró: lo dice main, aunque el revisor lo haya ajustado antes de aceptarlo
          if (r && r.ok && r.estado === 'aplicado') { delete S.pendientes[s.id]; return cargar(true).catch(alFallarLaRelectura(s)); }
          // un pedido que estuvo abierto y ya no aparece: si main trae lo propuesto, entró (la relectura borra el
          // pendiente); si no, se cerró sin entrar. La plataforma no cuenta los cerrados ni los viejos
          if (r && r.ok && r.estado === 'no_hay') {
            return cargar(true).then(function () { if (S.pendientes[s.id]) cerradoSinEntrar(s); }).catch(alFallarLaRelectura(s));
          }
          seguir(s, marca, vuelta + 1);
        });
      });
    });
  }
  /** El archivo cambió en main desde la base: la propuesta vuelve puesta encima de la versión nueva, o con lo que se pisa. */
  function otraVersion(s, r) {
    soltarPropuesta(s);
    delete S.proponiendo[s.id];
    if (r.seccion) ponerBase(s, r.seccion);
    if (r.borrador) S.borradores[s.id] = copia(r.borrador);
    if (r.codigo === 'reaplicado') {
      S.textos[s.id] = r.texto; S.diferencias[s.id] = r.diferencia || []; S.resumenes[s.id] = r.resumen || []; S.formas[s.id] = r.forma || 0;
      delete S.conflictos[s.id];
      // es otra propuesta: la de antes quedó contestada con esta respuesta
      S.marcas[s.id] = nuevaMarca();
      S.notas[s.id] = { confirmar: true, ok: true, text: r.message };
    } else {
      S.conflictos[s.id] = copia(r.conflictos || []); S.textos[s.id] = null; S.diferencias[s.id] = []; S.resumenes[s.id] = [];
      S.notas[s.id] = { ok: false, text: r.message };
    }
    guardarBorradores(); render();
  }
  function mostrarValor(v) { return v === undefined ? T('pantalla.sacado') : JSON.stringify(v, null, 2); }
  /** Pone v en camino dentro de obj (undefined lo saca). */
  function poner(obj, camino, v) {
    // cada clave como propia: una máquina o un producto puede llamarse __proto__, y con «=» se tocaría el prototipo
    var propia = function (o, k, x) { Object.defineProperty(o, k, { value: x, enumerable: true, writable: true, configurable: true }); };
    var tiene = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
    var o = obj;
    for (var i = 0; i < camino.length - 1; i++) { if (!(tiene(o, camino[i]) && esObjeto(o[camino[i]]))) { if (v === undefined) return; propia(o, camino[i], {}); } o = o[camino[i]]; }
    if (v === undefined) delete o[camino[camino.length - 1]]; else propia(o, camino[camino.length - 1], copia(v));
  }
  /** La persona elige, para un valor que se pisó, el suyo o el de ahora. */
  function elegir(s, i, cual) {
    var c = (S.conflictos[s.id] || [])[i]; if (!c) return;
    if (!c.camino || !c.camino.length) S.borradores[s.id] = c[cual] === undefined ? {} : copia(c[cual]);
    else poner(S.borradores[s.id], c.camino, c[cual]);
    S.conflictos[s.id].splice(i, 1);
    S.textos[s.id] = null;
    if (!S.conflictos[s.id].length) { delete S.conflictos[s.id]; S.notas[s.id] = { ok: true, text: T('pantalla.elegisteTodoRevisa') }; }
    guardarBorradores(); render();
  }
  function recuperar(s) {
    var g = S.recuperar[s.id]; if (!g) return;
    S.borradores[s.id] = copia(g.borrador === undefined ? {} : g.borrador);
    if (g.original !== undefined) S.originales[s.id] = copia(g.original);
    S.bases[s.id] = { texto: typeof g.base === 'string' ? g.base : null, oid: g.oid === undefined ? null : g.oid };
    delete S.recuperar[s.id];
    S.textos[s.id] = null;
    S.notas[s.id] = { ok: true, text: T('pantalla.recuperadoRevisa') };
    guardarBorradores(); render();
  }
  function descartar(s) { delete S.recuperar[s.id]; olvidar(s.id); render(); }
  /** Pregunta hasta tres veces si el pedido de la marca existe; da la respuesta que lo encuentra o null. */
  function buscarElPedido(s, marca, i) {
    if (i >= ESPERAS.length) return Promise.resolve(null);
    return new Promise(function (ok) { setTimeout(ok, ESPERAS[i]); }).then(function () {
      return api('/propuesta?seccion=' + encodeURIComponent(s.id) + '&marca=' + marca);
    }).then(function (r) {
      if (r && r.ok && (r.estado === 'abierto' || r.estado === 'aplicado')) return r;
      if (r && !r.ok && !r.sinRespuesta) return null;
      return buscarElPedido(s, marca, i + 1);
    });
  }
  /** Propone lo revisado; la promesa termina cuando la propuesta termina, para que el botón deje de decir que trabaja. */
  function confirmarPropuesta(s) {
    if (S.proponiendo[s.id]) return Promise.resolve(null);
    var marca = S.marcas[s.id] || (S.marcas[s.id] = nuevaMarca());
    var b = baseDe(s);
    var fin = new Promise(function (ok) { S.soltar[s.id] = ok; });
    S.proponiendo[s.id] = marca; render();
    // una respuesta que tarda (el sitio esperando algo largo) no deja la sección en «proponiendo…»: pasado el tope se
    // pregunta por la marca, y si el pedido ya se abrió o ya entró, la propuesta se cierra con eso
    var sigueEsperando = function () { return S.proponiendo[s.id] === marca && !S.terminadas[marca]; };
    var vigilar = function (vuelta) {
      if (!sigueEsperando()) return;
      // sin respuesta y sin pedido a la vista después de todas las vueltas: no se queda en «proponiendo…», dice qué hacer
      if (vuelta >= SEGUIR.vueltas) return terminarPropuesta(s, marca, { ok: false, text: T('pantalla.noPudeHablarConEl') + T('pantalla.sinRespuesta') + T('pantalla.siEstabasProponiendoRecargaY'), enlace: null }, false);
      // con la pestaña oculta no pregunta, como el seguimiento del pedido
      cuandoSeVea(function () {
        api('/propuesta?seccion=' + encodeURIComponent(s.id) + '&marca=' + marca).then(function (h) {
          if (!sigueEsperando()) return;
          if (h && h.ok && (h.estado === 'abierto' || h.estado === 'aplicado')) return terminarPropuesta(s, marca, { ok: true, text: h.estado === 'aplicado' ? T('pantalla.pedidoAplicado') : T('pantalla.pedidoAbierto'), enlace: h.enlace || null, codigo: h.estado }, true);
          despues(SEGUIR.cada, function () { vigilar(vuelta + 1); });
        });
      });
    };
    despues(ESPERA_RESPUESTA, function () { vigilar(0); });
    api('/proponer', { seccion: s.id, texto: S.textos[s.id], oid: b.oid === undefined ? null : b.oid, base: b.texto === null || b.texto === undefined ? '' : b.texto, marca: marca }).then(function (r) {
      if (!r.sinRespuesta && !S.terminadas[marca] && (r.codigo === 'reaplicado' || r.codigo === 'se_pisan' || r.codigo === 'no_valida')) return otraVersion(s, r);
      if (!r.sinRespuesta || S.terminadas[marca]) return terminarPropuesta(s, marca, { ok: r.ok, text: r.message, enlace: r.enlace || null, codigo: r.codigo }, r.ok);
      return buscarElPedido(s, marca, 0).then(function (h) {
        if (h) return terminarPropuesta(s, marca, { ok: true, text: h.estado === 'aplicado' ? T('pantalla.pedidoAplicado') : T('pantalla.pedidoAbierto'), enlace: h.enlace || null, codigo: h.estado }, true);
        terminarPropuesta(s, marca, { ok: false, text: r.message + (r.pista ? '' : ' ' + T('pantalla.recargaYMiraSiElPedidoSeAbrio')), enlace: null }, false);
      });
    }).catch(function (e) {
      // lo inesperado también cierra la propuesta: sin esto la sección quedaría en «proponiendo…» con todo apagado
      terminarPropuesta(s, marca, { ok: false, text: T('pantalla.noPudeHablarConEl') + (e && e.message ? e.message : T('pantalla.sinRespuesta')) + T('pantalla.siEstabasProponiendoRecargaY'), enlace: null }, false);
    });
    return fin;
  }
  /** La propuesta de la sección terminó (bien, mal o con otra versión): el botón de «Confirmar y proponer» vuelve. */
  function soltarPropuesta(s) { var ok = S.soltar[s.id]; delete S.soltar[s.id]; if (ok) ok(); }
  /** Dibuja la sección; mientras propone, todo lo que tiene nace apagado (un solo envío). */
  function seccion(s) {
    var antes = SOLO_LECTURA;
    SOLO_LECTURA = antes || !!S.proponiendo[s.id];
    try { return dibujarSeccion(s); } finally { SOLO_LECTURA = antes; }
  }
  function dibujarSeccion(s) {
    var p = plano(s);
    var est = estadoDe(s);
    // «para qué sirve y cuándo tocarla», en llano, debajo de la descripción: para quien entra por primera vez
    var paraQue = Object.prototype.hasOwnProperty.call(TX, 'para.' + s.id) ? el('p', { class: 'para', text: TX['para.' + s.id] }) : null;
    var sec = el('section', { class: 'card form-block', id: 'seccion-' + s.id }, el('div', { class: 'fb-head' }, el('div', {}, el('h4', { text: p.t }), el('p', { class: 'reach', text: p.d }), paraQue), el('span', { class: 'pill ' + est[0], text: est[1] })));
    if (s.estado === 'no_reader') { sec.appendChild(aviso('nm', T('pantalla.estaVersionDelArnesTodavia'), s.motivo)); if (s.id !== 'paridad') return sec; }
    if (s.estado === 'ilegible') { sec.appendChild(aviso('bad', T('pantalla.loGuardadoEnEstaParte'), s.motivo)); if (s.id !== 'paridad') return sec; }
    if (s.estado === 'no_configurado') { sec.appendChild(aviso('nm', s.id === 'paridad' ? T('pantalla.paridadEsNormal') : T('pantalla.estaParteTodaviaNoEsta'), s.motivo)); if (s.id !== 'paridad') return sec; }
    if (s.estado === 'nuevo') sec.appendChild(el('p', { class: 'muted', text: T('pantalla.todaviaNoHayNadaGuardado') }));
    if (s.soloLectura) sec.appendChild(aviso('nm', T('pantalla.porAhoraSePuedeMirar'), s.motivo));
    if (S.recuperar[s.id]) {
      sec.appendChild(el('div', { class: 'msg recuperar' }, el('b', { text: T('pantalla.teniasCambiosSinProponer') }),
        el('div', { class: 'bar' }, el('button', { type: 'button', text: T('pantalla.recuperarLoQueEstabas'), onclick: function () { recuperar(s); } }), el('button', { class: 'sec', type: 'button', text: T('pantalla.descartar'), onclick: function () { descartar(s); } }))));
    }
    var pr = S.problemas[s.id] || [];
    var arriba = pr.filter(function (x) { return x.sinCampo; });
    if (arriba.length) { var ul = el('ul', { class: 'renglones' }); arriba.forEach(function (x) { ul.appendChild(el('li', { class: 'err', text: (x.donde ? x.donde + ': ' : '') + x.message })); }); sec.appendChild(ul); }
    var editor = EDITORES[s.id];
    if (editor) { var previa = SOLO_LECTURA; SOLO_LECTURA = previa || !!s.soloLectura; try { sec.appendChild(editor(s, S.borradores[s.id], pr)); } finally { SOLO_LECTURA = previa; } }
    var choques = S.conflictos[s.id] || [];
    if (choques.length) {
      var caja = el('div', { class: 'conflictos', role: 'group' }, el('b', { text: T('pantalla.sePisanElegi') }));
      choques.forEach(function (c, i) {
        caja.appendChild(el('div', { class: 'conflicto' }, el('div', { class: 'lab', text: rutaLlana(c.ruta) }),
          el('div', { class: 'dos' }, el('div', {}, el('span', { class: 'lab', text: T('pantalla.loTuyo') }), el('pre', { text: mostrarValor(c.tuyo) })), el('div', {}, el('span', { class: 'lab', text: T('pantalla.loDeAhora') }), el('pre', { text: mostrarValor(c.ahora) }))),
          el('div', { class: 'bar' }, el('button', { type: 'button', text: T('pantalla.quedarmeConElMio'), onclick: function () { elegir(s, i, 'tuyo'); } }), el('button', { class: 'sec', type: 'button', text: T('pantalla.tomarElDeAhora'), onclick: function () { elegir(s, i, 'ahora'); } }))));
      });
      sec.appendChild(caja);
    }
    var n = S.notas[s.id];
    var prop = S.extras.proponer && S.extras.proponer[s.repo];
    // story 2.30: con una política con filtro de ruta, el estado del archivo de la sección manda sobre el del repo
    // una sección que nunca se aplica sola trae su propio estado, que manda sobre el del archivo
    if (prop && prop.porSeccion && prop.porSeccion[s.id]) prop = prop.porSeccion[s.id];
    else if (prop && prop.porArchivo && prop.porArchivo[s.archivo]) prop = prop.porArchivo[s.archivo];
    var habilitado = prop && prop.habilitado;
    // la confirmación de una máquina se dibuja en su renglón (editorPersonas): acá no va nada de ella.
    var enLaFila = s.id === 'personas' && !!S.fila;
    if (enLaFila) n = null;
    var confirmando = n && n.confirmar;
    if (!confirmando && n && n.text) {
      var nota = el('div', { class: 'msg ' + (n.ok ? 'ok' : 'bad') }, el('b', { text: n.text }));
      if (n.enlace) nota.appendChild(el('a', { href: n.enlace, text: T('pantalla.verElPedidoDeCambio') }));
      sec.appendChild(nota);
    }
    if (!s.soloLectura && !bloqueada(s) && s.id !== 'paridad' && s.id !== 'modos') {
      var bar = el('div', { class: 'bar' }, botonQueTrabaja('revisar:' + s.id, T('pantalla.revisando'), { class: 'sec', text: T('pantalla.revisarCambios') }, function () { if (s.id === 'personas') S.fila = null; return revisarSeccion(s); }, { muestraSuError: true }));
      bar.appendChild(el('button', { class: 'sec', type: 'button', text: T('pantalla.descargar'), disabled: S.textos[s.id] ? undefined : 'disabled', title: S.textos[s.id] ? undefined : T('pantalla.descargarSePrende'), onclick: function () { descargar(s); } }));
      if (habilitado) bar.appendChild(el('button', { type: 'button', text: T('pantalla.proponerElCambio'), disabled: S.textos[s.id] ? undefined : 'disabled', onclick: function () { empezarAProponer(s); } }));
      if (sinPolitica(prop)) sec.appendChild(aviso('warn', motivoProponer(prop.motivo)));
      else bar.appendChild(el('span', { class: 'por-que', text: !habilitado ? motivoProponer(prop && prop.motivo) : (S.textos[s.id] ? textoProponer(s, prop) : T('pantalla.primeroRevisaAsiSabesSi')) }));
      if (!confirmando) sec.appendChild(bar);
    }
    if (s.id === 'paridad' && S.textos[s.id] && habilitado && !confirmando) sec.appendChild(el('div', { class: 'bar' }, el('button', { type: 'button', text: T('pantalla.proponerElCambio'), onclick: function () { empezarAProponer(s); } })));
    if (confirmando) {
      var proponiendo = !!S.proponiendo[s.id];
      if (n.text && !proponiendo) sec.appendChild(el('div', { class: 'msg ' + (n.ok ? 'ok' : 'bad') }, el('b', { text: n.text })));
      sec.appendChild(vistaDeLaDiferencia(s));
      if (proponiendo) sec.appendChild(el('div', { class: 'msg ok' }, el('b', { text: T('pantalla.proponiendo') })));
      sec.appendChild(el('div', { class: 'bar' }, botonQueTrabaja('proponer:' + s.id, T('pantalla.proponiendoBoton'), { text: T('pantalla.confirmarYProponer') }, function () { return confirmarPropuesta(s); }, { muestraSuError: true }), el('button', { class: 'sec', type: 'button', text: T('pantalla.cancelar'), onclick: function () { S.notas[s.id] = null; render(); } }), el('span', { class: 'por-que', text: T('pantalla.miraLaDiferenciaAntesDe') })));
    }
    return sec;
  }
  function tablaDeMirar(titulo, ayuda, filas, columnas, id) {
    var sec = el('section', { class: 'card form-block', id: id }, el('div', { class: 'fb-head' }, el('div', {}, el('h4', { text: titulo }), el('p', { class: 'reach', text: ayuda }))));
    if (!filas || !filas.length) { sec.appendChild(el('p', { class: 'muted', text: T('pantalla.nadaQueMostrar') })); return sec; }
    var tabla = el('table', { class: 'tabla' }); var thead = el('thead', {}); var tr = el('tr', {});
    columnas.forEach(function (c) { tr.appendChild(el('th', { text: c[1] })); }); thead.appendChild(tr); tabla.appendChild(thead);
    var tbody = el('tbody', {});
    filas.forEach(function (f) { var r = el('tr', {}); columnas.forEach(function (c) { var v = f[c[0]]; r.appendChild(el('td', { text: v == null ? '—' : String(v) })); }); tbody.appendChild(r); });
    tabla.appendChild(tbody); sec.appendChild(el('div', { class: 'tbl-wrap' }, tabla));
    return sec;
  }
  function kpi(clase, href, lab, val, den) {
    var a = el(href ? 'a' : 'div', { class: 'card kpi ' + clase, href: href || undefined }, el('span', { class: 'lab', text: lab }), el('span', { class: 'val', text: String(val) }), el('span', { class: 'den', text: den }));
    return a;
  }
  // ── la configuración de cada repo de producto: su advisors.yaml, clave por clave ──
  // Cada clave se dibuja desde su forma (un campo de modo y una lista de filas con sus columnas): una clave nueva no pide
  // código acá. Se lee al abrir el repo; «Revisar» valida en el servidor con el lector del arnés y trae la diferencia.
  var R = {};
  function hayTexto(k) { return Object.prototype.hasOwnProperty.call(TX, k); }
  function etiquetaDe(campo) { return hayTexto('repoCampo_' + campo) ? TX['repoCampo_' + campo] : campo; }
  function claveR(id, clave) { return 'repo:' + id + ':' + clave; }
  function abrirRepo(id) {
    var r = R[id] = R[id] || {};
    if (r.abierto) { r.abierto = false; render(); return Promise.resolve(); }
    r.abierto = true; r.cargando = true; r.datos = null; r.borradores = {}; r.revision = {}; r.notas = {}; render();
    return api('/repo?id=' + encodeURIComponent(id)).then(function (j) {
      r.cargando = false; r.datos = j;
      (j.claves || []).forEach(function (c) { if (c.estado === 'ok') r.borradores[c.clave] = copia(c.valor); });
      render();
    });
  }
  function revisarRepo(id, c) {
    var r = R[id];
    r.notas[c.clave] = null;
    return api('/repo/revisar', { id: id, clave: c.clave, valor: r.borradores[c.clave], oid: r.datos.oid }).then(function (j) {
      r.revision[c.clave] = j;
      S.diferencias[claveR(id, c.clave)] = j.diferencia || []; S.resumenes[claveR(id, c.clave)] = []; S.textos[claveR(id, c.clave)] = j.texto || null;
      render();
    });
  }
  function proponerRepo(id, c) {
    var r = R[id];
    r.proponiendo = true; r.notas[c.clave] = { ok: true, text: T('pantalla.proponiendo') }; render();
    return api('/repo/proponer', { id: id, clave: c.clave, valor: r.borradores[c.clave], oid: r.datos.oid, marca: nuevaMarca() }).then(function (j) {
      r.proponiendo = false;
      r.notas[c.clave] = { ok: !!j.ok, text: j.message || '', enlace: j.enlace || null };
      if (j.ok) r.revision[c.clave] = null;
      render();
    });
  }
  function campoDeFila(col, fila, alCambiar) {
    var v = fila[col.campo] == null ? '' : String(fila[col.campo]);
    var etiqueta = etiquetaDe(col.campo);
    if (col.tipo === 'opcion') {
      var sel = el('select', { 'aria-label': etiqueta, onchange: function (ev) { alCambiar(ev.target.value); } });
      [''].concat(col.opciones || []).forEach(function (o) { sel.appendChild(el('option', { value: o, text: o === '' ? '—' : (hayTexto('repoOpcion_' + o) ? TX['repoOpcion_' + o] : o), selected: o === v ? 'selected' : undefined })); });
      return sel;
    }
    return el('input', { type: col.tipo === 'fecha' ? 'date' : 'text', value: v, 'aria-label': etiqueta, placeholder: col.opcional ? T('pantalla.repoOpcional') : etiqueta, oninput: function (ev) { alCambiar(ev.target.value); } });
  }
  function editorDeClave(id, c) {
    var r = R[id];
    var caja = el('div', { class: 'repo-clave', id: 'repo-' + id + '-' + c.clave }, el('h5', { text: c.titulo }));
    if (c.estado !== 'ok') { caja.appendChild(aviso('bad', T('pantalla.repoClaveNoSeEdita'), c.motivo || '')); return caja; }
    var v = r.borradores[c.clave];
    var forma = c.forma || {};
    var rev = r.revision[c.clave];
    var tocar = function () { r.revision[c.clave] = null; r.notas[c.clave] = null; };
    if (forma.modo) {
      var m = forma.modo;
      var sel = el('select', { 'aria-label': etiquetaDe(m.campo), onchange: function (ev) { v[m.campo] = ev.target.value; tocar(); render(); } });
      (m.opciones || []).forEach(function (o) { sel.appendChild(el('option', { value: o, text: hayTexto('repoOpcion_' + o) ? TX['repoOpcion_' + o] : o, selected: o === v[m.campo] ? 'selected' : undefined })); });
      caja.appendChild(el('label', { class: 'campo' }, el('span', { text: etiquetaDe(m.campo) }), sel));
    }
    if (forma.lista) {
      var l = forma.lista;
      var filas = v[l.campo] = Array.isArray(v[l.campo]) ? v[l.campo] : [];
      var podridas = {};
      (c.podridas || []).forEach(function (p) { var f = (c.valor[l.campo] || [])[p.fila]; if (f) podridas[f.path] = p.motivo; });
      var lista = el('ul', { class: 'repo-filas' });
      filas.forEach(function (f, i) {
        var li = el('li', { class: 'repo-fila' });
        l.columnas.forEach(function (col) { li.appendChild(campoDeFila(col, f, function (x) { if (x === '' && col.opcional) delete f[col.campo]; else f[col.campo] = x; tocar(); })); });
        li.appendChild(quitar(function () { filas.splice(i, 1); tocar(); render(); }));
        if (f.path && podridas[f.path]) li.appendChild(el('span', { class: 'aviso-fila warn', text: hayTexto('repoPodrida_' + podridas[f.path]) ? TX['repoPodrida_' + podridas[f.path]] : podridas[f.path] }));
        // antes de revisar, lo que el archivo de main ya trae mal escrito; después, lo que dice la revisión
        var malos = rev && rev.filas ? rev.filas[i] || [] : (c.problemas || []).filter(function (p) { return p.fila === i; }).map(function (p) { return p.motivo; });
        malos.forEach(function (x) { li.appendChild(el('span', { class: 'aviso-fila bad', text: x })); });
        lista.appendChild(li);
      });
      caja.appendChild(lista);
      caja.appendChild(el('div', { class: 'bar' }, el('button', { class: 'sec', type: 'button', text: T('pantalla.repoAgregarFila'), onclick: function () { var nueva = {}; l.columnas.forEach(function (col) { if (!col.opcional) nueva[col.campo] = ''; }); filas.push(nueva); tocar(); render(); } })));
    }
    var delArchivo = (c.problemas || []).filter(function (p) { return p.fila === null || p.fila === undefined || p.fila < 0; }).map(function (p) { return p.motivo; });
    if (!rev && delArchivo.length) caja.appendChild(aviso('warn', T('pantalla.repoNoPasa'), delArchivo.join(' · ')));
    if (rev && !rev.ok && (rev.problemas || []).length) caja.appendChild(aviso('bad', T('pantalla.repoNoPasa'), rev.problemas.join(' · ')));
    else if (rev && !rev.ok) caja.appendChild(aviso('bad', T('pantalla.repoNoPasa'), T('pantalla.repoMiraLasFilas')));
    var prop = r.datos.proponer || {};
    var bar = el('div', { class: 'bar' }, botonQueTrabaja('repo-revisar:' + claveR(id, c.clave), T('pantalla.revisando'), { class: 'sec', text: T('pantalla.revisarCambios') }, function () { return revisarRepo(id, c); }, { muestraSuError: true }));
    if (rev && rev.ok) {
      caja.appendChild(vistaDeLaDiferencia({ id: claveR(id, c.clave), texto: r.datos.texto, oid: r.datos.oid }));
      if (prop.habilitado) bar.appendChild(botonQueTrabaja('repo-proponer:' + claveR(id, c.clave), T('pantalla.proponiendoBoton'), { text: T('pantalla.proponerElCambio'), disabled: r.proponiendo ? 'disabled' : undefined }, function () { return proponerRepo(id, c); }, { muestraSuError: true }));
      else caja.appendChild(el('textarea', { class: 'repo-texto', readonly: 'readonly', rows: '8', 'aria-label': T('pantalla.repoElArchivo'), text: rev.texto || '' }));
    }
    if (sinPolitica(prop)) caja.appendChild(aviso('warn', motivoProponer(prop.motivo)));
    else bar.appendChild(el('span', { class: 'por-que', text: !prop.habilitado ? (prop.motivo || '') : (rev && rev.ok ? T('pantalla.miraLaDiferenciaAntesDe') : T('pantalla.primeroRevisaAsiSabesSi')) }));
    caja.appendChild(bar);
    var n = r.notas[c.clave];
    if (n && n.text) {
      var nota = el('div', { class: 'msg ' + (n.ok ? 'ok' : 'bad') }, el('b', { text: n.text }));
      if (n.enlace) nota.appendChild(el('a', { href: n.enlace, text: T('pantalla.verElPedidoDeCambio') }));
      caja.appendChild(nota);
    }
    return caja;
  }
  // el buzón de las máquinas: la llave de subida. El secreto queda en este formulario hasta proponer; el servidor nunca lo
  // devuelve (la vista previa llega tapada) y, al proponer, el campo se vacía
  var B = { abierto: false, datos: null, provider: 'gcs', campos: {}, revision: null, nota: null, proponiendo: false };
  var CAMPOS_BUZON = { gcs: [['bucket', 'text'], ['accessId', 'text'], ['secret', 'password'], ['vence', 'date']], 'azure-blob': [['cuenta', 'text'], ['contenedor', 'text'], ['politica', 'text'], ['sas', 'password'], ['vence', 'date']] };
  function abrirBuzon() {
    if (B.abierto) { B.abierto = false; render(); return Promise.resolve(); }
    B.abierto = true; B.datos = null; B.revision = null; B.nota = null; render();
    return api('/buzon').then(function (j) {
      B.datos = j;
      if (j && j.ok && j.provider) {
        B.provider = j.provider;
        B.campos = { bucket: j.bucket || '', cuenta: j.cuenta || '', contenedor: j.contenedor || '', politica: j.politica || '', vence: '' };
      }
      render();
    });
  }
  function cuerpoBuzon() {
    var c = { provider: B.provider };
    CAMPOS_BUZON[B.provider].forEach(function (f) { c[f[0]] = B.campos[f[0]] || ''; });
    return c;
  }
  function revisarBuzon() {
    B.nota = null;
    return api('/buzon/revisar', cuerpoBuzon()).then(function (j) { B.revision = j; render(); });
  }
  function proponerBuzon() {
    B.proponiendo = true; B.nota = { ok: true, text: T('pantalla.buzonProbando') }; render();
    var c = cuerpoBuzon(); c.oid = B.datos ? B.datos.oid : null; c.marca = nuevaMarca();
    return api('/buzon/proponer', c).then(function (j) {
      B.proponiendo = false;
      B.nota = { ok: !!j.ok, text: j.message || '', enlace: j.enlace || null };
      if (j.ok) { B.campos.secret = ''; B.campos.sas = ''; B.revision = null; }
      render();
    });
  }
  function bloqueBuzon() {
    var sec = el('section', { class: 'card form-block', id: 'buzon-de-las-maquinas' }, el('div', { class: 'fb-head' }, el('div', {}, el('h4', { text: T('pantalla.buzonTitulo') }), el('p', { class: 'reach', text: T('pantalla.buzonAyuda') })),
      el('button', { class: 'sec', type: 'button', text: B.abierto ? T('pantalla.repoCerrar') : T('pantalla.buzonCargar'), onclick: abrirBuzon })));
    if (!B.abierto) return sec;
    if (!B.datos) { sec.appendChild(el('p', { class: 'muted', text: T('pantalla.buzonLeyendo') })); return sec; }
    if (!B.datos.ok) { sec.appendChild(aviso('bad', T('pantalla.buzonNoSeLee'), B.datos.message || '')); return sec; }
    var d = B.datos;
    sec.appendChild(el('p', { class: 'muted', text: d.hayLlave
      ? T('pantalla.buzonHoy') + (d.provider === 'gcs' ? 'Cloud Storage · ' + (d.bucket || '?') : 'Azure · ' + (d.cuenta || '?') + '/' + (d.contenedor || '?')) + (d.vence ? T('pantalla.buzonVence') + d.vence : '') + (d.cambiada ? T('pantalla.buzonCambiada') + d.cambiada : '')
      : T('pantalla.buzonSinLlave') }));
    var prov = el('select', { 'aria-label': T('pantalla.buzonProveedor'), onchange: function (ev) { B.provider = ev.target.value; B.revision = null; render(); } });
    [['gcs', 'Cloud Storage (HMAC)'], ['azure-blob', 'Azure (SAS)']].forEach(function (o) { prov.appendChild(el('option', { value: o[0], text: o[1], selected: o[0] === B.provider ? 'selected' : undefined })); });
    var form = el('div', { class: 'buzon-campos' }, el('label', {}, el('span', { text: T('pantalla.buzonProveedor') }), prov));
    CAMPOS_BUZON[B.provider].forEach(function (f) {
      var etiqueta = T('pantalla.buzonCampo_' + f[0]);
      form.appendChild(el('label', {}, el('span', { text: etiqueta }), el('input', { type: f[1], value: B.campos[f[0]] || '', 'aria-label': etiqueta, 'data-campo': f[0], autocomplete: f[1] === 'password' ? 'new-password' : 'off', spellcheck: 'false',
        oninput: function (ev) { B.campos[f[0]] = ev.target.value; B.revision = null; } })));
    });
    sec.appendChild(form);
    var barra = el('div', { class: 'bar' }, el('button', { class: 'sec', type: 'button', text: T('pantalla.buzonRevisar'), onclick: revisarBuzon }));
    if (B.revision && B.revision.ok) barra.appendChild(el('button', { class: 'prim', type: 'button', disabled: B.proponiendo ? 'disabled' : undefined, text: T('pantalla.buzonProbarYProponer'), onclick: proponerBuzon }));
    sec.appendChild(barra);
    if (B.revision && !B.revision.ok) sec.appendChild(aviso('bad', T('pantalla.buzonNoValida'), B.revision.message || ''));
    if (B.revision && B.revision.ok) sec.appendChild(el('div', {}, el('p', { class: 'muted', text: T('pantalla.buzonVistaPrevia') + (B.revision.archivo || '') }), el('pre', { class: 'diff', text: B.revision.vistaPrevia || '' })));
    if (B.nota) {
      var n = el('p', { class: B.nota.ok ? 'ok' : 'bad', role: 'status', text: B.nota.text });
      if (B.nota.enlace) n.appendChild(el('a', { class: 'enlace-fuerte', href: B.nota.enlace, text: ' ' + T('pantalla.buzonVerPedido') }));
      sec.appendChild(n);
    }
    return sec;
  }
  function bloqueRepos(info) {
    var sec = el('section', { class: 'card form-block', id: 'repos-de-producto' }, el('div', { class: 'fb-head' }, el('div', {}, el('h4', { text: T('pantalla.repoTitulo') }), el('p', { class: 'reach', text: T('pantalla.repoAyuda') }))));
    if (info.motivo) sec.appendChild(aviso('warn', T('pantalla.repoListaIncompleta'), info.motivo));
    if (!(info.lista || []).length) { sec.appendChild(el('p', { class: 'muted', text: T('pantalla.nadaQueMostrar') })); return sec; }
    (info.lista || []).forEach(function (e) {
      var r = R[e.id] || {};
      var caja = el('div', { class: 'repo-producto', id: 'repo-' + e.id }, el('div', { class: 'bar' }, el('b', { class: 'quien', text: e.nombre }), el('button', { class: 'sec', type: 'button', text: r.abierto ? T('pantalla.repoCerrar') : T('pantalla.repoAbrir'), onclick: function () { abrirRepo(e.id); } })));
      if (r.abierto && r.cargando) caja.appendChild(el('p', { class: 'muted', text: T('pantalla.repoLeyendo') }));
      if (r.abierto && r.datos) {
        var d = r.datos;
        if (!d.ok || d.estado === 'no_se_pudo') caja.appendChild(aviso('bad', T('pantalla.repoNoSePudoLeer'), d.motivo || d.message || ''));
        else {
          if (d.estado === 'nuevo') caja.appendChild(el('p', { class: 'muted', text: T('pantalla.repoSinArchivo') }));
          if (d.enlace) caja.appendChild(el('p', {}, el('a', { class: 'enlace-fuerte', href: d.enlace, text: T('pantalla.repoVerArchivo') })));
          (d.claves || []).forEach(function (c) { caja.appendChild(editorDeClave(e.id, c)); });
        }
      }
      sec.appendChild(caja);
    });
    return sec;
  }
  // las que no están al día y tampoco piden arreglo (sólo para mirar, sin configurar, por crear): se nombran con su
  // estado, para que la ficha de las al día no haga creer que les falta guardar algo
  function otrasQueNoEstanAlDia() {
    var otras = S.secciones.filter(function (s) { return estadoDe(s)[0] === 'nm'; });
    return otras.length ? ' · ' + otras.map(function (s) { return plano(s).corto + ' (' + estadoDe(s)[1] + ')'; }).join(', ') : '';
  }
  function render() {
    var ex = S.extras || {};
    var porId = {}; S.secciones.forEach(function (s) { porId[s.id] = s; });
    var partes = [];
    // el resumen: lo que pide atención, primero
    var personas = porId.personas;
    var porConfirmar = personas && personas.extras ? (personas.extras.porConfirmar || []).length : 0;
    var aCorregir = S.secciones.filter(function (s) { var e = estadoDe(s)[0]; return e === 'warn' || e === 'bad'; }).filter(function (s) { return s.id !== 'personas' || (S.problemas[s.id] || []).length; });
    var alDia = S.secciones.filter(function (s) { return estadoDe(s)[0] === 'ok'; }).length;
    var viejas = (ex.versiones || []).filter(function (v) { return v.estado === 'atrasada' || v.estado === 'sin_noticias'; }).length;
    partes.push(el('div', { class: 'grid' },
      kpi(porConfirmar ? 'st-warn' : 'st-good', '#seccion-personas', T('pantalla.maquinasPorConfirmar'), porConfirmar, porConfirmar ? T('pantalla.pidenQueDigasDeQuienSon') : T('pantalla.todasANombreDeAlguien')),
      kpi(aCorregir.length ? 'st-warn' : 'st-good', aCorregir.length ? '#seccion-' + aCorregir[0].id : null, T('pantalla.seccionesConAlgoParaArreglar'), aCorregir.length, aCorregir.length ? aCorregir.map(function (s) { return plano(s).corto; }).join(', ') : T('pantalla.ninguna2')),
      kpi('st-good', null, T('pantalla.seccionesAlDia'), alDia + T('pantalla.de2') + S.secciones.length, T('pantalla.sinNadaPendiente') + otrasQueNoEstanAlDia()),
      kpi(viejas ? 'st-warn' : '', '#versiones', T('pantalla.maquinasConUnaVersionVieja'), viejas, T('pantalla.deN') + (ex.versiones || []).length + T('pantalla.queInforman'))));
    var prod = tablaDeMirar(T('pantalla.productos'), T('pantalla.losQueRevisaLaNoche'), (ex.productos || []).map(function (p) { return { producto: p.producto, origen: p.origen === 'deployments' ? T('pantalla.despliegues') : T('pantalla.revisionDeDependencias'), ruta: p.ruta || '—', repo: p.repo ? (p.producto ? p.producto + ' · ' : '') + String(p.repo).split('/').pop() : p.ruta, estado: (p.activo === false ? T('pantalla.apagado') + (p.motivo ? ' (' + p.motivo + ')' : '') : T('pantalla.activo')) + (p.repetida ? ' · ' + T('pantalla.entradaRepetida') : ''), edita: p.origen === 'deployments' ? T('pantalla.siEnDespliegues') : T('pantalla.no') }; }), [['producto', T('pantalla.producto')], ['origen', T('pantalla.deDondeSale')], ['ruta', T('pantalla.rutaDeLaEntrada')], ['repo', T('pantalla.repo2')], ['estado', T('pantalla.estado')], ['edita', T('pantalla.seCambiaAca')]], 'productos');
    if (ex.productosMotivo) prod.appendChild(aviso('bad', T('pantalla.laListaDeProductosNo'), ex.productosMotivo));
    if (ex.productosEnlace) prod.appendChild(el('p', {}, el('a', { class: 'enlace-fuerte', href: ex.productosEnlace, text: T('pantalla.abrirLaListaDeLa') })));
    // cómo se actualizan depende de la opción: «solas» sólo con update.apply auto; de fábrica, cada máquina pregunta
    var act = porId.actualizacion && esObjeto(porId.actualizacion.borrador) && esObjeto(porId.actualizacion.borrador.update) ? porId.actualizacion.borrador.update.apply : null;
    var ver = tablaDeMirar(T('pantalla.queVersionDelArnesTiene'), T(act === 'auto' ? 'pantalla.laQueInformoCadaUna' : 'pantalla.laQueInformoCadaUnaPregunta'), (ex.versiones || []).map(function (v) { return { maquina: v.maquina, persona: v.persona || T('pantalla.sinConfirmar'), version: v.version, dia: momentoEnElTexto(v.diaTexto, v.dia, v.momento || (v.dia ? v.dia + 'T12:00:00Z' : null), 'fecha', IDIOMA, v.momento ? undefined : 'UTC'), texto: v.estado === 'sin_noticias' ? momentoEnElTexto(v.texto, v.dia, v.momento || (v.dia ? v.dia + 'T12:00:00Z' : null), 'fecha', IDIOMA, v.momento ? undefined : 'UTC') : v.texto }; }), [['maquina', T('pantalla.maquina')], ['persona', T('pantalla.persona2')], ['version', T('pantalla.version2')], ['dia', T('pantalla.ultimaNoticia2')], ['texto', T('pantalla.estado')]], 'versiones');
    if (ex.versionesMotivo) ver.appendChild(aviso('bad', T('pantalla.noSePudoLeerLo'), ex.versionesMotivo));
    var tablas = { productos: prod, versiones: ver };
    if (ex.contenido !== undefined) tablas.contenido = tablaDeContenido(ex.contenido);
    // lo pendiente de las tablas para mirar: una lista que no se pudo leer, o máquinas atrasadas
    var pendTabla = { productos: ex.productosMotivo ? 1 : 0, versiones: (ex.versionesMotivo ? 1 : 0) + viejas, contenido: 0 };
    var activa = S.pestana || PESTANAS[0][0];
    var barra = el('nav', { class: 'pestanas', role: 'tablist', 'aria-label': T('pantalla.partesDeLaConfiguracion') });
    var paneles = [];
    var vistas = {};
    PESTANAS.forEach(function (p, i) {
      var ids = p[2].filter(function (id) { return porId[id]; });
      ids.forEach(function (id) { vistas[id] = true; });
      // la última pestaña muestra también una sección que el arnés sume y esta pantalla no conozca todavía
      var otras = i === PESTANAS.length - 1 ? S.secciones.filter(function (s) { return !vistas[s.id] && PESTANAS.every(function (q) { return q[2].indexOf(s.id) < 0; }); }) : [];
      var secs = ids.map(function (id) { return porId[id]; }).concat(otras);
      var malas = secs.filter(function (s) { return estadoDe(s)[0] === 'bad'; }).length;
      var pend = secs.filter(function (s) { var e = estadoDe(s)[0]; return e === 'warn' || e === 'bad'; }).length + p[3].reduce(function (n, t) { return n + (tablas[t] ? pendTabla[t] : 0); }, 0);
      var sel = p[0] === activa;
      var marca = pend ? el('span', { class: 'cuenta ' + (malas ? 'bad' : 'warn'), title: pend + T('pantalla.paraMirar'), text: String(pend) }) : null;
      barra.appendChild(el('a', { href: '#pestana-' + p[0], id: 'tab-' + p[0], role: 'tab', 'aria-selected': sel ? 'true' : 'false', 'aria-controls': 'pestana-' + p[0], class: sel ? 'activa' : undefined }, el('span', { text: p[1] }), marca));
      var panel = el('div', { class: 'pestana-panel', id: 'pestana-' + p[0], role: 'tabpanel', 'aria-labelledby': 'tab-' + p[0], hidden: sel ? undefined : 'hidden' });
      var pila = el('div', { class: 'pila' });
      secs.forEach(function (s) { pila.appendChild(seccion(s)); });
      panel.appendChild(pila);
      if (p[0] === 'repos' && ex.reposDeProducto) panel.appendChild(bloqueRepos(ex.reposDeProducto));
      if (p[0] === 'credenciales') panel.appendChild(bloqueBuzon());
      var mirar = p[3].filter(function (t) { return tablas[t]; });
      if (mirar.length) {
        panel.appendChild(el('h3', { class: 'block' }, el('span', { text: T('pantalla.paraMirar2') }), el('span', { class: 'aside', text: T('pantalla.noSeCambiaDesdeAca') })));
        var pm = el('div', { class: 'pila' });
        mirar.forEach(function (t) { pm.appendChild(tablas[t]); });
        panel.appendChild(pm);
      }
      paneles.push(panel);
    });
    partes.push(barra);
    paneles.forEach(function (x) { partes.push(x); });
    app.replaceChildren.apply(app, partes);
    guardarBorradores();
  }
  /** Lee la configuración; con releer, el sitio relee antes sus fuentes (tras un pedido que entró). */
  function cargar(releer) {
    return api(releer ? '?releer=1' : '').then(function (r) {
      // una relectura que falla después de la primera no borra la pantalla (la nota con el enlace, lo cargado): queda
      // lo que había, y la próxima propuesta se pone encima de la versión de main igual
      if (!r.ok && S.secciones.length) return;
      if (!r.ok) { app.replaceChildren(el('div', { class: 'msg bad' }, el('b', { text: T('pantalla.noSePudoLeerLa') }), el('span', { text: r.message || '' }))); return; }
      var primera = !S.secciones.length;
      S.secciones = r.secciones; S.extras = r;
      r.secciones.forEach(function (s) {
        var fresco = copia(s.borrador === undefined ? {} : s.borrador);
        // lo cargado sin proponer se queda con su base: al revisar, el servidor lo pone encima de la versión de hoy
        var n = S.notas[s.id];
        var conservar = !primera && S.bases[s.id] && (cambiada(s.id) || S.proponiendo[s.id] || (S.conflictos[s.id] || []).length || (n && n.confirmar));
        // lo propuesto en un pedido abierto ya entró cuando main trae eso mismo
        if (S.pendientes[s.id] && mismo(S.pendientes[s.id].borrador, fresco)) delete S.pendientes[s.id];
        if (!conservar) { S.borradores[s.id] = fresco; S.originales[s.id] = copia(fresco); S.bases[s.id] = { texto: s.texto === undefined ? null : s.texto, oid: s.oid === undefined ? null : s.oid }; S.textos[s.id] = null; }
        S.problemas[s.id] = llanos(s.problems); S.avisos[s.id] = llanos(s.avisos);
        // al abrir la página: lo que quedó cargado antes de recargar se ofrece, si es distinto de lo de hoy
        if (primera) { var g = guardadoDe(s.id); if (g && !mismo(g.borrador, fresco)) S.recuperar[s.id] = g; else if (g) olvidar(s.id); }
      });
      if (!S.pestana) S.pestana = pestanaDe(ancla()) || PESTANAS[0][0];
      render();
    });
  }
  function ancla() { return typeof location !== 'undefined' && location ? location.hash : ''; }
  /** Un enlace a una pestaña, a una sección o a una tabla abre su pestaña; a una sección o tabla, además baja hasta ella. */
  function irA(hash) {
    var p = pestanaDe(hash);
    if (!p) return;
    if (p !== S.pestana) { S.pestana = p; render(); }
    var destino = String(hash).replace(/^#/, '');
    if (destino.indexOf('pestana-') === 0) return;
    var n = document.getElementById(destino);
    if (n && n.scrollIntoView) n.scrollIntoView();
  }
  if (typeof window !== 'undefined' && window && window.addEventListener) window.addEventListener('hashchange', function () { irA(ancla()); });
  // un enlace de pestaña no salta la página hasta el panel; un enlace al ancla que ya está puesta igual abre su pestaña
  // cada cambio de un campo deja lo cargado guardado (el evento sube desde el campo hasta la pestaña)
  app.addEventListener('input', guardarBorradores);
  app.addEventListener('change', guardarBorradores);
  app.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href^="#"]') : null;
    if (!a) return;
    var h = a.getAttribute('href');
    if (h.indexOf('#pestana-') === 0 && typeof history !== 'undefined' && history.replaceState) { e.preventDefault(); history.replaceState(null, '', h); irA(h); return; }
    if (h === ancla()) irA(h);
  });
  cargar().then(function () { var h = ancla(); if (h && h.indexOf('#pestana-') !== 0) irA(h); }).catch(function (e) { app.replaceChildren(el('div', { class: 'msg bad' }, el('b', { text: T('pantalla.noPudeCargarLaPestana') }), el('span', { text: e.message }))); });
})();
`;
}

module.exports = {
  extrasDeAprobaciones, nombreDeMaquina,
  SECCIONES, seccionPorId, loadReader, PLATFORM_SINCE, lectorSabe, formatJson, remoteOf, TEAM_REPOS_SINCE, MERGE_SUITES_SINCE, MODELS_SINCE, MODEL_LEVELS_SINCE, CODEX_REVIEWERS_SINCE, MODEL_PROVIDERS_SINCE, NIGHTLY_ACCESS_SINCE, PIPELINE_SINCE, ESTIMATES_SINCE, CONTEXT_NOTICE_SINCE, DEEP_REVIEW_SINCE, REVIEW_RUNNER_SINCE, PLAN_REVIEW_SINCE, DEEP_REVIEW_MATRIX_SINCE, REVIEW_SEVERITY_SINCE, WEEKLY_REVIEW_SINCE, STORY_INDEX_SINCE, WORK_MODES_SINCE, WORK_RULES_SINCE, MODES_IN_CLOUD_SINCE, WAIT_NOTICE_SINCE, COVERAGE_SINCE, REVIEW_SINCE, STACK_SINCE, RESPONSE_SINCE, APPROVALS_SINCE, QA_SINCE, GUARD_SINCE, COORDINATION_SINCE, SWITCHES_SINCE, SITE_SINCE, SESSION_NAMES_SINCE, PASSES_SINCE, OFFICE_SINCE, SHORT_PATH_SINCE, ASSIGNED_SINCE, ASSIGNED_ALSO_SINCE, SIGNATURE_LIST_SINCE, LOCAL_COMMIT_SINCE, WAIT_NOTICE_ENABLED_SINCE, WAIT_NOTICE_OWNER_SINCE, WAIT_NOTICE_PEER_SINCE, DELEGATED_LIST_SINCE, OWNER_ONLY_SINCE, LEVELS_SINCE, TIME_TRACKING_SINCE, NOTIFY_SINCE, timeTrackingLayer, PACK_BLOCKS_SINCE, packBlocksLayer, capaQueSube, clavesQuePidenVersion, pedidasDelPerfil, direccionDelSitio, leerPerfil, estadoDelPerfil, origenDe, nombresDeLaLista, diferenciaDeJson, cambiaHoras, cambiaAvisos, cambiaLaCapa, rutasDeHoras, versionQuePide, versionAtLeast, profileGateProblem, packsListGateProblem, teamProfileGateProblem,
  problemasDeSeccion, problemasDelTope, sinPipelinePorRegla, queHacePorRegla, hojasAjenas, modelosDeHoy, motivoDeHoy, estimacionesDeHoy, modelosEnNiveles, equivalenciasDe, proveedoresDe,
  thresholdsParse, aplicarSeccion, revisar, versionesDeMaquinas, momentoEnElTexto, paridadPorProducto, ramaDePropuesta, tituloDePropuesta, cuerpoDePropuesta, pantalla, diferencia, reaplicar, versionDeTexto,
  SIN_NOTICIAS_DIAS, CLAVES_DEL_REPO, lectorDeClave, reemplazarBloque, revisarClaveDelRepo, idDeRepo, urlDeRepo,
};
