#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
// team-repos.js — dónde vive cada repo del arnés de una organización.
//
// POR QUÉ EXISTE: el nombre de cada repo del arnés no se escribe a mano en lugares distintos —ni en una lista
// del repo de mantenimiento, ni en variables de las definiciones de Azure—: una organización necesita un solo lugar
// donde decir los suyos. `team-repos.json`, en la raíz del perfil del equipo, los declara a todos. Lo leen el
// instalador, los avisos de arranque y los pipelines de operaciones; nadie más escribe un nombre de repo.
//
// LA FORMA (versión 1):
//   { "version": 1,
//     "public":      <repo>,            obligatorio — el repo público del arnés
//     "profile":     <repo>,            obligatorio — el perfil del equipo (este mismo repo)
//     "operations":  <repo>,            obligatorio — el repo de operaciones de la organización (no se instala)
//     "maintainers": <repo>,            opcional — el de mantenimiento, sólo para quien mantiene el arnés
//     "harness_copies": [<repo>, …] }   opcional — los repos de la organización que son copias del arnés: las métricas
//                                       de la noche no los miden, salvo el de `maintainers` si está en la lista
//     "merge_suites": {                 opcional — dónde corren las suites completas al mergear cada repo
//       "default"?: <regla>,            la de la organización; sin ella, «automatico»
//       "repos"?: [ { "repo": <repo>, "rule"?: <regla>, "full_tests_pipeline"?: <texto> | <entero ≥ 1, sólo Azure> } ] }
//                                       cada entrada trae al menos `rule` o `full_tests_pipeline`; un repo, una vez
//   <regla> = «automatico» | «siempre-en-la-maquina» | «confiar-en-el-servidor» (MERGE_RULES; las decidió el dueño así).
//   `full_tests_pipeline` es «el pipeline de pruebas completas» del repo: en Azure, por nombre o por id; en GitHub, el
//   nombre del control obligatorio. Lo usa el skill de merge (scripts/tools/merge-pr.js); sin la clave, el skill lee
//   `merge.mode` del repo. La clave es opcional: no sube la versión del archivo.
//     "story_index": {                  opcional — cómo se escriben los índices de historias de cada repo
//       "repos": [ { "repo": <repo>, "mode": «generated» | «manual» } ] }
//                                       «generated»: specs/epics.md y specs/sprint-status.yaml los arma
//                                       scripts/tools/story-index.js desde el frontmatter, y nadie los edita a mano. Un
//                                       repo sin entrada, o con otro valor, es «manual» (como siempre).
//     "models": {                       opcional — el modelo de cada trabajo del pipeline
//       "mandatory_ceiling"?: <bool>, "ceiling"?: <modelo>,   techo obligatorio (paga la organización): van juntos
//       "effort_ceiling"?: «low» | «medium» | «high»,   techo del esfuerzo de los pasos del modo; sólo con el techo obligatorio
//       "reviewers"?: <modelo>, "reviewer"?: { "<revisor>": <modelo> }, "reviewers_reloop"?: <modelo>,
//       "adversarial"?: { "model"?, "heavy"?, "story"?: <modelo> }, "helpers"?: <modelo>,   ("fable_question": retirada, se acepta)
//       "session"?: { "low"?, "normal"?, "heavy"?: <modelo> },
//       "codex_reviewers"?: «inherit»,    los revisores de Codex con el modelo de cada máquina (lo lee build/generate.js)
//       "providers"?: { "<proveedor>": { "<nivel>": <id> | «inherit» } },   qué modelo es cada nivel en cada proveedor
//       "allowed"?: { "<proveedor>": [<id>, …] },   los modelos permitidos de un proveedor (lo frena el sitio)
//       "nightly"?: { "provider": «anthropic» | «ollama», "level"?: <nivel> } }   el modelo del proceso de la noche
//   <proveedor> = «openai» | «ollama» | «cursor» (PROVIDERS; la tabla de «anthropic» es fija y no se declara).
//   <id> = el nombre de un modelo del proveedor: 1 a 100 caracteres, letras, números y . _ : / @ + -, sin espacios.
//   <modelo> = un nivel, «economy» | «balanced» | «strong» | «max» (MODEL_LEVELS), o el nombre del
//   modelo, «haiku» | «sonnet» | «opus» | «fable» (MODEL_NAMES), en el mismo orden; copias de models.js del skill. Quien la resuelve
//   es skills/tycon-pipeline/scripts/lib/models.js (`readOrgModels`, el único que la lee).
//     "control_profiles": {             opcional — el perfil por modelo (lib/control-profile.js)
//       "relaxed": [ { "control": <clave de scripts/metrics/controls-classification.json>, "profile": «fuertes» | «resto»,
//                      "review_before": <AAAA-MM-DD>, "approved_by": <quién aprobó>, "approved_on": <AAAA-MM-DD> } ] }
//                                       un control que el dueño relajó deja de frenar sólo para ese perfil hasta la fecha.
//                                       Una exigencia nunca se relaja, aunque esté acá (lo decide control-profile.js). Un
//                                       problema adentro deja la sección sin usar: todo prendido, como sin la sección
//     "shadow": {                       opcional — el modo sombra de los frenos nuevos (lib/shadow-mode.js)
//       "rules": [ { "guard": <freno de guard-record.js>, "rule": <su regla>, "from": <AAAA-MM-DD>, "until": <AAAA-MM-DD>,
//                    "decides": <quién decide al vencer>, "why": <una línea>, "extended"?: <bool> } ] }
//                                       la regla anota lo que habría frenado, sin frenar. `until` a 30 días de `from` como
//                                       mucho (60 con la única prórroga, `extended: true`). Al vencer sigue en sombra hasta
//                                       que decide `decides`. Seguridad, producción, firmas y los frenos de antes de la
//                                       sombra nunca entran, aunque estén acá (lo decide shadow-mode.js). Un problema
//                                       adentro deja la sección sin usar: todo frena, como sin la sección
//     "work_modes": {                   opcional — los modos de trabajo de la organización (lib/work-modes.js)
//       "<id>": { "version": 1, "id": <id>, "name", "default", "archived", "delegate", "priority", "story", "steps" } }
//                                       un modo con el id de uno de fábrica lo reemplaza; uno nuevo se suma. Acá se mira
//                                       sólo la forma: un objeto de objetos. Con otra forma la sección no se usa (quedan los
//                                       cuatro de fábrica); cada modo lo valida work-modes.js, y uno roto cae solo
//     "work_rules": {                   opcional — las reglas que suman controles (lib/work-rules.js)
//       "<id>": { "version": 1, "id", "name", "topic", "params", "modes", "adds", "skippable", "state", "source" } }
//                                       sin la sección valen las diez de fábrica. Acá se mira sólo la forma: un objeto
//                                       de objetos; con otra forma no se usa. Cada regla la valida work-rules.js
//     "work_rules_factory_baseline": [ <id>, … ]   opcional — los ids de fábrica que la organización ya vio: una de
//                                       fábrica nueva que no está en la lista llega sugerida. Con otra forma no se usa
//     "weekly_review": {                opcional — la revisión de la semana (scripts/nightly/weekly-review/)
//       "enabled"?: <bool>, "budget_usd"?: <número, más de 0 y hasta 100>, "max_chars"?: <entero, 10.000 a 2.000.000> }
//                                       por defecto prendida, US$5 y 600.000; uno mal escrito cae al de por defecto
//   <repo> = { "platform": "azure", "org", "project", "repo" }, { "platform": "github", "org", "repo" } o
//            { "platform": "gitlab", "namespace", "repo", "host"? }: `namespace` es el grupo con sus subgrupos
//            (`grupo/subgrupo`) y `host` el servidor de una instalación propia; sin `host`, el servidor lo pone el
//            conector de esa plataforma. Un repo de GitLab va sólo en `merge_suites` y en `story_index`: las demás
//            claves las leen piezas que identifican un repo por `org` y `project`.
//   Las claves que empiezan con `__` son comentarios. Cualquier otra clave es un problema, en su propia ruta: así un
//   nombre mal escrito no queda ignorado en silencio.
//   La lista de responsables NO va acá (este archivo llega a todas las máquinas): va en `operations.json`, en el repo
//   de operaciones (scripts/lib/operations-config.js).
//
// EL CONTRATO: `parse(text)` → `{ ok, data, problems }`. Cada problema es `{ path, message }`, con la ruta de la clave
// en puntos e índices (`operations.project`, `harness_copies.1.repo`; `''` para el archivo entero). Con un problema,
// `data` es `null`: nunca hay datos a medias. Excepción: un problema DENTRO de `models` no
// anula el archivo —un modelo mal escrito dejaría a todas las máquinas sin la capa—; sale aparte, en
// `sectionProblems.models`, `ok` no cambia por eso y `data` viene sin `models` (se usan los valores por defecto). `load(file)` suma `couldNotRead: true` cuando el archivo no se pudo leer:
// «no pude leer» nunca es «no hay repo».
//
// LAS COPIAS DEL ARNÉS, PARA LAS MÉTRICAS: las declara este archivo, como el resto de los repos, y no una variable de
// cada definición: un lugar menos que configurar. `harnessCopies(data, platform)`
// las da con la que se mide marcada: la de mantenimiento, si está en la lista —es donde se escriben las stories del
// arnés—; las demás se saltean, así sus stories no cuentan dos veces. Sin clave nueva: la que cuenta ya está declarada.
//
// A mano: node scripts/lib/team-repos.js <archivo> [--json]   → exit 0 válido · 1 con problemas · 2 no pude leer
//         node scripts/lib/team-repos.js <archivo> --harness-copies <azure|github>
//             → una línea por copia de esa plataforma, `measure<TAB><id>` o `skip<TAB><id>` (`<proyecto>/<repo>` en Azure,
//               `<org>/<repo>` en GitHub); los problemas, por la salida de errores. Mismos códigos de salida.

const fs = require('fs');
const path = require('path');

const VERSION = 1;
const PLATFORMS = ['azure', 'github', 'gitlab'];
// las que admiten los repos del propio arnés y los de las herramientas de prueba: quien los lee identifica un repo por
// `org` y `project`, y uno con otra forma se pisaría con otro del mismo nombre o no se encontraría
const HARNESS_PLATFORMS = ['azure', 'github'];
// el conector de plataforma de cada valor de `platform` (integrations/<conector>/): la única traducción entre los dos
// nombres; la usa la capa de plataforma (scripts/lib/platform/platform.js)
const CONNECTORS = Object.freeze({ azure: 'azure-devops', github: 'github', gitlab: 'gitlab' });
/** El conector de un valor de `platform` de un repo, o null si no es uno de los que el archivo admite. */
function connectorOf(platform) { return Object.prototype.hasOwnProperty.call(CONNECTORS, platform) ? CONNECTORS[platform] : null; }
// La forma del repo de cada plataforma —sus claves, las opcionales, qué nombre vale y la regla propia de una clave— la
// declara su conector, en `repoShape` de su integration.json (scripts/lib/integrations.js la valida): el núcleo no la
// escribe. Se lee una vez por proceso, de los conectores de este mismo árbol. Sin el manifiesto, null: el repo no se
// puede validar y se dice.
const FORMAS = new Map();
/** La regla de una clave ya compilada: `{ name: RegExp, nameHint }` o `{ parts, partsHint, nameHint }`. */
function reglaDe(r) {
  return r.name !== undefined ? { name: new RegExp(r.name, r.flags || ''), nameHint: r.nameHint } : { parts: r.parts, partsHint: r.partsHint, nameHint: r.nameHint };
}
/**
 * `{ label, keys, optional, name: RegExp, nameHint, rules }` del repo de `platform`, o null si su conector no la declara
 * o no se lee.
 */
function repoShape(platform) {
  if (!FORMAS.has(platform)) {
    let forma = null;
    try {
      const m = require('./integrations.js').find(connectorOf(platform), { kind: 'platform', dir: path.join(__dirname, '..', '..', 'integrations') });
      const s = m && m.repoShape;
      if (s) {
        const rules = {};
        for (const [k, r] of Object.entries(s.rules || {})) rules[k] = reglaDe(r);
        forma = { label: m.label, keys: s.keys, optional: s.optional || [], defaults: s.defaults || {}, name: new RegExp(s.name, s.flags || ''), nameHint: s.nameHint, rules };
      }
    } catch (_) { forma = null; }
    FORMAS.set(platform, forma);
  }
  return FORMAS.get(platform);
}
const REQUIRED = ['public', 'profile', 'operations'];
const OPTIONAL = ['maintainers', 'harness_copies', 'merge_suites', 'story_index', 'models', 'wait_notice', 'coverage', 'review', 'stack', 'weekly_review', 'estimates', 'context_notice', 'deep_review', 'plan_review', 'review_runner', 'control_profiles', 'shadow', 'work_modes', 'work_rules', 'work_rules_factory_baseline'];
// El umbral del aviso de contexto: tokens enteros de 100.000 a 900.000. Lo lee scripts/hooks/context-size-notice.js,
// después de TYCON_CONTEXT_NOTICE_TOKENS de la máquina y antes de los 300.000 de fábrica.
const CONTEXT_NOTICE_KEYS = ['tokens'];
const CONTEXT_NOTICE_RANGE = [100000, 900000];
// La política del pase adversarial de la organización: `always` o `auto` (de fábrica, `auto`). Sólo puede subir: no hay
// `off`, porque saltear el pase lo firma el dueño (`marker.js sign-adversarial-skip`). La lee skills/tycon-pipeline/scripts/pipeline.js.
// Las demás claves de `deep_review` son la matriz de la revisión del código, y `plan_review` la de la revisión del plan:
// sus valores y rangos son los de skills/tycon-pipeline/scripts/lib/review-policy.js, que las lee clave por clave.
const DEEP_REVIEW_KEYS = ['default', 'delicate', 'small_max_files', 'small_routine_day', 'small_routine_owner_away', 'large_routine'];
// Con qué corre la revisión: el orden de los corredores (los de integrations/review-runner/integration.json), el comando
// propio (obligatorio con `custom`) y cuántos verificadores (uno por clase o uno por hallazgo).
const REVIEW_RUNNER_KEYS = ['order', 'custom_command', 'verifiers'];
const REVIEW_RUNNERS = ['claude', 'codex', 'cursor', 'claude-ollama', 'custom'];
const politica = () => require('../../skills/tycon-pipeline/scripts/lib/review-policy.js');
const DEEP_REVIEW_VALUES = ['always', 'auto'];
// La revisión de la semana: prendida o no, el tope en dólares de su única corrida del agente y el tope de material en
// caracteres. Lo lee scripts/nightly/weekly-review/weekly-review.js; sin la clave, prendida, 5 y 600.000: con 600.000
// entra casi toda una semana de mucho movimiento por menos de la mitad del tope en dólares.
const WEEKLY_REVIEW_KEYS = ['enabled', 'budget_usd', 'max_chars'];
const WEEKLY_REVIEW_DEFAULTS = Object.freeze({ enabled: true, budget_usd: 5, max_chars: 600000 });
const WEEKLY_REVIEW_MAX_USD = 100;
const WEEKLY_REVIEW_CHARS = [10000, 2000000];
// La unidad en que estima la organización y sus tasas a horas. Lo lee scripts/lib/estimates.js; sin la clave, horas,
// 8 horas por día y ninguna tasa por punto (con puntos sin tasa no se pasa a horas). Una clave mal escrita va aparte,
// en `sectionProblems.estimates`, como `models`.
const ESTIMATES_KEYS = ['unit', 'hours_per_day', 'hours_per_point'];
const ESTIMATES_UNITS = ['hours', 'days', 'points'];
// un día de trabajo tiene entre 1 y 24 horas: fuera de eso, pasar días a horas da un total que no es de nadie
const ESTIMATES_HOURS_PER_DAY = [1, 24];
// El plazo del aviso de espera: minutos enteros de 1 a 120. Lo lee scripts/hooks/wait-notice.js.
// `minutes`: el plazo; `enabled`: si el aviso de espera corre en las máquinas de la organización (sin valor, sí; la
// variable TYCON_WAIT_NOTICE de una máquina, si está puesta, gana).
const WAIT_NOTICE_KEYS = ['minutes', 'owner_minutes', 'peer_owner_minutes', 'enabled'];
const WAIT_NOTICE_MAX = 120;
// la espera de otra sesión (un turno pedido a la coordinadora) llega al dueño mucho más tarde: hasta un día de trabajo
const WAIT_NOTICE_PEER_MAX = 480;
// El umbral de cobertura de las líneas tocadas: un entero de 1 a 100. Lo lee
// skills/tycon-pipeline/scripts/lib/test-gate-report.js, después de TYCON_COVERAGE_MIN de la máquina y antes del 75.
const COVERAGE_KEYS = ['min_touched_lines_pct'];
// Las vueltas de revisores de una story: `max_rounds` = el tope, un entero de 1 a 6 (de fábrica 3), el mismo para la
// revisión del plan y la del código; `blocking_severity` = desde qué gravedad un hallazgo confirmado frena (bug,
// robustness o all; de fábrica bug);
// `blocking_prefixes` = prefijos de reglas que la organización suma a los de fábrica como «seguridad o datos»
// (SEC, TENANT, AUTH, NEXTSEC, SIGNALR-C, MIGRATION, DRIZZLE no se configuran, sólo se suman). Cada prefijo: mayúsculas,
// dígitos y guiones, y puede terminar en -C o -W.
const REVIEW_KEYS = ['max_rounds', 'blocking_prefixes', 'blocking_severity'];
const REVIEW_PREFIX_RE = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*$/;
// La tecnología de la organización: `code_extensions` = terminaciones que también son código, además de las
// del núcleo (skills/tycon-pipeline/scripts/lib/code-files.js, que la lee con lib/stack-config.js). Misma forma que
// `EXT_RE` de code-files.js: este lector no carga el skill, y stack-config.test.js compara las dos.
// `test_runners` = las herramientas de prueba que declara la organización; misma validación que `validateRunners` de
// skills/tycon-pipeline/scripts/lib/test-runners.js (test-runners.test.js compara los dos).
// `rules` = las reglas que otro equipo tiene distintas: cómo se nombran las pruebas, qué cuenta como pantalla para la
// prueba E2E obligatoria, y en qué idioma está la app. Una regla sin declarar vale lo de fábrica (stack-config.js).
// `test_environments` = cómo se prepara y se desarma el entorno de pruebas de unos repos (una base local, un servidor
// levantado, variables): el portón lo prepara antes de la suite (skills/tycon-pipeline/scripts/lib/test-environment.js).
const STACK_KEYS = ['code_extensions', 'test_runners', 'rules', 'test_environments'];
const STACK_EXT_RE = /^\.[a-z0-9]+(?:\.[a-z0-9]+)?$/;
const RULE_VALUES = { test_names: ['any', 'pascal', 'snake'], screen_test: ['ui', 'react', 'off'] };
const UI_LANGUAGE_RE = /^[a-z]{2}(?:-[A-Z]{2})?$/;
const RUNNER_RESULT_FORMATS = ['junit', 'jest-json', 'trx'];
const RUNNER_DETECT_DEPTH_MAX = 3;
const RUNNER_ARGS_FORBIDDEN = /["'$`\\\r\n]/;
const RUNNER_COVERAGE_FORMATS = ['cobertura', 'lcov', 'istanbul-json', 'jacoco', 'go-cover'];
const RUNNER_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const ENV_KEYS = ['name', 'label', 'repos', 'prepare', 'teardown', 'requires', 'timeout_s'];
const ENV_VAR_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ENV_TIMEOUT_MAX = 3600;

/**
 * Los problemas de cada entorno de `stack.test_environments`, con la ruta `stack.test_environments.<i>.<campo>`. Un
 * entorno: `name`, `repos` (los repos a los que se aplica, con la forma `<repo>` de este archivo), `prepare` (el comando
 * que lo deja listo), y opcionales `label`, `teardown` (el que lo desarma), `requires` (las variables que tiene que dejar
 * puestas) y `timeout_s` (de 1 a 3600). Un repo va en un solo entorno.
 */
function environmentsProblems(value) {
  if (!Array.isArray(value)) return [{ path: 'stack.test_environments', message: 'tiene que ser una lista de entornos de prueba' }];
  const out = []; const nombres = new Set(); const repos = new Map();
  value.forEach((e, i) => {
    const p = `stack.test_environments.${i}`;
    if (!isObject(e)) { out.push({ path: p, message: 'tiene que ser un objeto' }); return; }
    for (const k of Object.keys(e)) if (!ENV_KEYS.includes(k) && !fieldComment(k, e[k])) out.push({ path: `${p}.${k}`, message: 'clave desconocida' });
    if (typeof e.name !== 'string' || !RUNNER_NAME.test(e.name)) out.push({ path: `${p}.name`, message: `minúsculas, números y guiones (es ${JSON.stringify(e.name)})` });
    else if (nombres.has(e.name)) out.push({ path: `${p}.name`, message: `${e.name} está repetido` });
    if (typeof e.name === 'string') nombres.add(e.name);
    if (e.label !== undefined && (typeof e.label !== 'string' || !e.label.trim() || e.label.length > 80)) {
      out.push({ path: `${p}.label`, message: 'el nombre para personas: texto de 1 a 80 caracteres' });
    }
    if (typeof e.prepare !== 'string' || !e.prepare.trim()) out.push({ path: `${p}.prepare`, message: 'falta el comando que prepara el entorno' });
    if (e.teardown !== undefined && (typeof e.teardown !== 'string' || !e.teardown.trim())) out.push({ path: `${p}.teardown`, message: 'el comando que desarma el entorno: texto, o sin la clave' });
    if (e.requires !== undefined && (!Array.isArray(e.requires) || e.requires.some((v) => typeof v !== 'string' || !ENV_VAR_NAME.test(v)))) {
      out.push({ path: `${p}.requires`, message: 'una lista de nombres de variables, por ejemplo ["ACME_TEST_SQL"]' });
    }
    if (e.timeout_s !== undefined && (!Number.isInteger(e.timeout_s) || e.timeout_s < 1 || e.timeout_s > ENV_TIMEOUT_MAX)) {
      out.push({ path: `${p}.timeout_s`, message: `los segundos que puede tardar cada comando: un entero de 1 a ${ENV_TIMEOUT_MAX} (es ${JSON.stringify(e.timeout_s)})` });
    }
    if (!Array.isArray(e.repos) || !e.repos.length) { out.push({ path: `${p}.repos`, message: 'la lista de repos a los que se aplica, con la forma de los repos de este archivo' }); return; }
    const antes = out.length;
    const claves = [];
    e.repos.forEach((r, j) => {
      const at = `${p}.repos.${j}`;
      const malos = repoProblems(r, at);
      if (malos.length) out.push(...malos);
      else claves.push([at, identityKey(r)]);
    });
    // un entorno que no se usa (tiene otro problema) no le quita sus repos a uno bien escrito
    const sano = out.length === antes && !out.some((x) => x.path.startsWith(`${p}.`));
    for (const [at, clave] of claves) {
      if (repos.has(clave)) out.push({ path: at, message: `este repo ya está en el entorno ${repos.get(clave)}: un repo va en un solo entorno` });
      else if (sano) repos.set(clave, e.name);
    }
  });
  return out;
}

/** Los problemas de cada herramienta de `stack.test_runners`, con la ruta `stack.test_runners.<i>.<campo>`. */
function runnersProblems(value) {
  if (!Array.isArray(value)) return [{ path: 'stack.test_runners', message: 'tiene que ser una lista de herramientas de prueba' }];
  const out = []; const nombres = new Set();
  value.forEach((r, i) => {
    const p = `stack.test_runners.${i}`;
    if (!isObject(r)) { out.push({ path: p, message: 'tiene que ser un objeto' }); return; }
    if (typeof r.name !== 'string' || !RUNNER_NAME.test(r.name)) out.push({ path: `${p}.name`, message: `minúsculas, números y guiones (es ${JSON.stringify(r.name)})` });
    else if (nombres.has(r.name)) out.push({ path: `${p}.name`, message: `${r.name} está repetido` });
    if (typeof r.detect !== 'string' || !r.detect || r.detect.startsWith('/') || r.detect.startsWith('\\') || /^[A-Za-z]:/.test(r.detect) || r.detect.split(/[\\/]/).includes('..')) {
      out.push({ path: `${p}.detect`, message: 'el nombre de un archivo del proyecto, sin «..» ni ruta absoluta' });
    }
    if (typeof r.command !== 'string' || !r.command.trim()) out.push({ path: `${p}.command`, message: 'falta el comando que corre las pruebas' });
    if (!isObject(r.results) || !RUNNER_RESULT_FORMATS.includes(r.results.format) || typeof r.results.path !== 'string') {
      out.push({ path: `${p}.results.format`, message: `el reporte tiene que ser ${RUNNER_RESULT_FORMATS.join(' o ')}, con su path` });
    }
    if (r.coverage !== undefined && (!isObject(r.coverage) || !RUNNER_COVERAGE_FORMATS.includes(r.coverage.format) || typeof r.coverage.path !== 'string')) {
      out.push({ path: `${p}.coverage.format`, message: `la cobertura tiene que ser ${RUNNER_COVERAGE_FORMATS.join(', ')}, con su path` });
    }
    // el comando que corre sólo algunas pruebas (el chequeo de mutantes): lleva {files} o {classes}
    if (r.scoped !== undefined && !(typeof r.scoped === 'string' && (r.scoped.includes('{files}') || r.scoped.includes('{classes}')))) {
      out.push({ path: `${p}.scoped`, message: 'el comando para correr sólo algunas pruebas tiene que llevar {files} o {classes}' });
    }
    out.push(...runnerDetailProblems(r, p));
    if (typeof r.name === 'string') nombres.add(r.name);
  });
  return out;
}

/**
 * Los problemas de `label`, `detect_depth`, `args_default` y `repos` de una herramienta: su nombre para personas,
 * hasta dónde busca su archivo detector y el detalle de cada repo (`{args}` en el comando). Las mismas reglas que
 * `detalleProblemas` de test-runners.js del skill.
 */
function runnerDetailProblems(r, p) {
  const out = [];
  // el nombre para personas que muestra el sitio: texto de 1 a 80 caracteres
  if (r.label !== undefined && (typeof r.label !== 'string' || !r.label.trim() || r.label.length > 80)) {
    out.push({ path: `${p}.label`, message: 'el nombre para personas: texto de 1 a 80 caracteres' });
  }
  if (r.detect_depth !== undefined && (!Number.isInteger(r.detect_depth) || r.detect_depth < 0 || r.detect_depth > RUNNER_DETECT_DEPTH_MAX)) {
    out.push({ path: `${p}.detect_depth`, message: `un entero de 0 a ${RUNNER_DETECT_DEPTH_MAX} (es ${JSON.stringify(r.detect_depth)})` });
  }
  const argsBad = (v) => typeof v !== 'string' || RUNNER_ARGS_FORBIDDEN.test(v);
  const ARGS_MSG = 'texto sin comillas, $, comillas invertidas, barra invertida ni saltos de línea (va entre comillas en el comando)';
  if (r.args_default !== undefined && argsBad(r.args_default)) out.push({ path: `${p}.args_default`, message: ARGS_MSG });
  if (r.repos === undefined) return out;
  if (!Array.isArray(r.repos)) return [...out, { path: `${p}.repos`, message: 'tiene que ser una lista de entradas { repo, args }' }];
  const seen = new Set();
  r.repos.forEach((e, j) => {
    const at = `${p}.repos.${j}`;
    if (!isObject(e)) { out.push({ path: at, message: 'tiene que ser un objeto { repo, args }' }); return; }
    for (const k of Object.keys(e)) if (k !== 'repo' && k !== 'args' && !fieldComment(k, e[k])) out.push({ path: `${at}.${k}`, message: 'clave desconocida' });
    const bad = repoProblems(e.repo, `${at}.repo`);
    if (bad.length) out.push(...bad);
    else {
      const key = identityKey(e.repo);
      if (seen.has(key)) out.push({ path: `${at}.repo`, message: 'este repo ya tiene una entrada en repos' });
      seen.add(key);
    }
    if (argsBad(e.args)) out.push({ path: `${at}.args`, message: ARGS_MSG });
  });
  return out;
}
// Copia de `MODELS` de skills/tycon-pipeline/scripts/lib/models.js, en su orden: este lector
// no puede cargar el skill —lo valida el instalador con el lector del árbol que va a quedar— y T21 compara las dos.
const MODEL_NAMES = ['haiku', 'sonnet', 'opus', 'fable'];
// Copia de `LEVELS` de models.js: lo que escribe la organización, en el mismo orden que MODEL_NAMES. Los nombres de
// Claude también valen, así un archivo guardado con ellos se lee sin tocarlo
const MODEL_LEVELS = ['economy', 'balanced', 'strong', 'max'];
/** La posición de un nivel o de un nombre (los dos en el mismo orden); -1 si no es ninguno. */
const modelRank = (v) => (MODEL_LEVELS.includes(v) ? MODEL_LEVELS.indexOf(v) : MODEL_NAMES.indexOf(v));
const levelName = (v) => MODEL_LEVELS[modelRank(v)];
/** Los techos de esfuerzo que se aceptan, en orden (`models.effort_ceiling`); models.js tiene su copia (EFFORT_CEILINGS). */
const EFFORT_CEILINGS = ['low', 'medium', 'high'];
const MODELS_KEYS = ['mandatory_ceiling', 'ceiling', 'effort_ceiling', 'reviewers', 'reviewer', 'reviewers_reloop', 'adversarial', 'helpers', 'session', 'codex_reviewers', 'providers', 'allowed', 'nightly'];
// Copia de `PROVIDERS` de models.js, en su orden (T6 las compara): de quién es el modelo de cada nivel. La tabla de
// Anthropic es fija (el alias de cada nivel): no se declara
const PROVIDERS = ['anthropic', 'openai', 'ollama', 'cursor'];
const INHERIT = 'inherit';
// el nombre de un modelo de un proveedor: 1 a 100 caracteres, sin espacios («gemma4:31b-cloud», «hf.co/acme/x:Q4»)
const MODEL_ID_RE = /^[A-Za-z0-9._:/@+-]{1,100}$/;
// la forma vieja de `models.nightly` (`{ provider, level? }`): los proveedores que podía usar
const NIGHTLY_PROVIDERS = ['anthropic', 'ollama'];
const NIGHTLY_KEYS = ['provider', 'level'];
// la forma nueva (`{ access, provider, model, url? }`): la elección del equipo para toda la noche
const NIGHTLY_ACCESS = ['subscription', 'api_key', 'local'];
const NIGHTLY_CHOICE_PROVIDERS = ['anthropic', 'openai', 'ollama'];
const NIGHTLY_CHOICE_KEYS = ['access', 'provider', 'model', 'url'];
// Copia de las combinaciones `ok` de `NIGHTLY_COMBOS` de scripts/lib/nightly-model.js (T24 de nightly-model.test.js las
// compara): las demás no existen o todavía no se hacen
const NIGHTLY_OK_COMBOS = ['anthropic:subscription', 'anthropic:api_key', 'openai:api_key', 'ollama:api_key', 'ollama:local'];
// un identificador de la API de Anthropic («claude-sonnet-5-5»): con Anthropic, el modelo es un apodo o uno de éstos
const ANTHROPIC_ID_RE = /^claude-[a-z0-9.-]+$/;
// `codex_reviewers: "inherit"`: los revisores de Codex usan el modelo de cada máquina (su config.toml), no el equivalente
// del nivel. Sirve con Codex sobre otro proveedor, como Ollama, donde el modelo de OpenAI no existe. Es el único valor
const CODEX_REVIEWERS = ['inherit'];
const MODELS_SUBKEYS = { adversarial: ['model', 'heavy', 'fable_question', 'story'], session: ['low', 'normal', 'heavy'] };
const REVIEWER_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MERGE_RULES = ['automatico', 'siempre-en-la-maquina', 'confiar-en-el-servidor'];
const MERGE_ENTRY_KEYS = ['repo', 'rule', 'full_tests_pipeline'];
const KEYS = ['version', ...REQUIRED, ...OPTIONAL];
const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
// `comment`: la clave de un dato (un revisor) que es un comentario; `fieldComment`: la de un objeto de campos fijos,
// donde un nombre con «_» no puede ser un campo (`_comment`, `_lea_esto_primero`). Un comentario es texto: un «_» con
// forma de secreto, o que guarda un objeto, se revisa como cualquier otra clave. «__» sigue siendo comentario con
// cualquier valor.
const comment = (k) => k.startsWith('__');
const COMMENT_SECRET = /token|secret|sas|password|passwd|pwd|key|credential/i;
const fieldComment = (k, v) => comment(k) || (k.startsWith('_') && !COMMENT_SECRET.test(k) && (typeof v === 'string' || (Array.isArray(v) && v.every((s) => typeof s === 'string'))));

/**
 * Los problemas de un repo en `at`; `[]` si está bien. `platforms`: las que admite ese lugar del archivo (las del
 * propio arnés, si no se dice otra cosa).
 */
function repoProblems(value, at, { platforms = HARNESS_PLATFORMS } = {}) {
  if (!isObject(value)) return [{ path: at, message: 'tiene que ser un objeto con platform y la dirección del repo' }];
  const { platform } = value;
  if (!platforms.includes(platform)) {
    // una plataforma que el archivo conoce y este lugar no: se dice dónde sí va, no que el valor está mal escrito
    const elsewhere = PLATFORMS.includes(platform) ? `; un repo de ${platform} va sólo en merge_suites y en story_index` : '';
    return [{ path: `${at}.platform`, message: `tiene que ser ${platforms.map((p) => `«${p}»`).join(' o ')} (es ${JSON.stringify(platform)})${elsewhere}` }];
  }
  const forma = repoShape(platform);
  if (!forma) {
    sinConectores();
    return clavesDe(value).filter((k) => typeof value[k] !== 'string' || !value[k].trim())
      .map((k) => ({ path: `${at}.${k}`, message: value[k] === undefined ? 'falta' : 'tiene que ser un texto no vacío' }));
  }
  const out = [];
  const { keys: wanted, optional } = forma;
  // con claves opcionales, el mensaje dice cuáles lleva: quien copió la forma de otra plataforma ve qué cambiar
  const unknown = optional.length ? `clave desconocida en un repo de ${platform}: lleva ${wanted.join(' y ')}, y ${optional.join(', ')} si hace falta` : `clave desconocida en un repo de ${platform}`;
  for (const k of Object.keys(value)) {
    if (k === 'platform' || fieldComment(k, value[k])) continue;
    // una clave de la otra plataforma del arnés se nombra: es el error de copiar el repo de una en la otra
    const deOtra = HARNESS_PLATFORMS.includes(platform) && HARNESS_PLATFORMS.some((p) => p !== platform && repoShape(p) && repoShape(p).keys.includes(k));
    if (!wanted.includes(k) && !optional.includes(k)) out.push({ path: `${at}.${k}`, message: deOtra ? `un repo de ${forma.label} no lleva ${k}` : unknown });
  }
  for (const k of optional) {
    const v = value[k];
    if (v === undefined) continue;
    const mal = valueProblem(k, v, forma, platform);
    if (mal) out.push({ path: `${at}.${k}`, message: mal });
  }
  for (const k of wanted) {
    const v = value[k];
    if (v === undefined) { out.push({ path: `${at}.${k}`, message: 'falta' }); continue; }
    const mal = valueProblem(k, v, forma, platform);
    if (mal) out.push({ path: `${at}.${k}`, message: mal });
  }
  return out;
}

/**
 * El problema del valor `v` de la clave `k` de un repo, o null. Una clave con regla propia de nombre dice qué tiene que
 * ser; una con tramos (`parts`) valida cada tramo con el nombre de la forma y no acepta tramos vacíos; el resto, el
 * nombre de la forma.
 */
function valueProblem(k, v, forma, platform) {
  const regla = forma.rules[k];
  if (regla && regla.name) return typeof v === 'string' && regla.name.test(v) ? null : `tiene que ser ${regla.nameHint} (es ${JSON.stringify(v)})`;
  if (typeof v !== 'string' || !v.trim()) return 'tiene que ser un texto no vacío';
  if (regla && regla.parts) {
    const parts = v.split(regla.parts);
    if (parts.some((t) => t === '')) return `«${v}» tiene que ser ${regla.partsHint}`;
    const bad = parts.find((t) => !forma.name.test(t));
    return bad === undefined ? null : `«${bad}» no va en un ${k} de ${platform}: ${regla.nameHint}`;
  }
  return forma.name.test(v) ? null : `«${v}» tiene caracteres que no van en un nombre de ${platform} (${forma.nameHint})`;
}

// Una copia del arnés sin la carpeta de los conectores (la copia fija del arranque, una copia de prueba) no sabe la forma
// del repo: entonces no rechaza el archivo. Valida lo que vale para toda plataforma —las claves son textos no vacíos y
// la última es `repo`— y no los caracteres del nombre, y lo dice una sola vez por proceso.
let avisoSinConectores = false;
function sinConectores() {
  if (avisoSinConectores) return;
  avisoSinConectores = true;
  process.stderr.write('⚠ sin conectores: no se validan los nombres de los repos\n');
}
/**
 * Las claves del repo `r` en el orden de su identidad: las opcionales delante (una que falta cuenta como vacía) y después
 * las suyas; sin la forma de su conector, las propias del repo con `repo` al final.
 */
function clavesDe(r) {
  const forma = repoShape(r.platform);
  if (forma) return [...forma.optional, ...forma.keys];
  const propias = Object.keys(r).filter((k) => k !== 'platform' && k !== 'repo' && !fieldComment(k, r[k]));
  return [...propias, 'repo'];
}

const ruleProblem = (rule, at) => (MERGE_RULES.includes(rule) ? [] : [{ path: at, message: `tiene que ser ${MERGE_RULES.map((r) => `«${r}»`).join(', ')} (es ${JSON.stringify(rule)})` }]);

/** La identidad de un repo para compararlo: plataforma y nombres, sin mayúsculas y con los espacios decodificados. */
function identityKey(r) {
  if (!isObject(r) || !PLATFORMS.includes(r.platform)) return null;
  const plain = (v) => { const s = String(v == null ? '' : v); try { return decodeURIComponent(s).toLowerCase(); } catch (_) { return s.toLowerCase(); } };
  // una clave opcional que falta cuenta como vacía: sin ella y con ella son dos identidades
  return [r.platform, ...clavesDe(r).map((k) => plain(r[k]))].join('/');
}

/** Los problemas de `merge_suites`; `[]` si está bien. */
function mergeSuitesProblems(value) {
  if (!isObject(value)) return [{ path: 'merge_suites', message: 'tiene que ser un objeto con default y repos' }];
  const out = [];
  for (const k of Object.keys(value)) {
    if (!fieldComment(k, value[k]) && k !== 'default' && k !== 'repos') out.push({ path: `merge_suites.${k}`, message: 'clave desconocida' });
  }
  if (value.default !== undefined) out.push(...ruleProblem(value.default, 'merge_suites.default'));
  if (value.repos === undefined) return out;
  if (!Array.isArray(value.repos)) return [...out, { path: 'merge_suites.repos', message: 'tiene que ser una lista de entradas { repo, rule, full_tests_pipeline }' }];
  const seen = new Set();
  value.repos.forEach((e, i) => {
    const at = `merge_suites.repos.${i}`;
    if (!isObject(e)) { out.push({ path: at, message: 'tiene que ser un objeto { repo, rule, full_tests_pipeline }' }); return; }
    for (const k of Object.keys(e)) if (!fieldComment(k, e[k]) && !MERGE_ENTRY_KEYS.includes(k)) out.push({ path: `${at}.${k}`, message: 'clave desconocida' });
    if (e.rule === undefined && e.full_tests_pipeline === undefined) out.push({ path: at, message: 'tiene que traer rule o full_tests_pipeline (sin ninguno, la entrada no dice nada)' });
    if (e.rule !== undefined) out.push(...ruleProblem(e.rule, `${at}.rule`));
    const repoErrs = e.repo === undefined ? [{ path: `${at}.repo`, message: 'falta' }] : repoProblems(e.repo, `${at}.repo`, { platforms: PLATFORMS });
    out.push(...repoErrs);
    const p = e.full_tests_pipeline;
    if (p !== undefined) {
      const azure = isObject(e.repo) && e.repo.platform === 'azure';
      // en Azure un texto sólo de dígitos es un id (merge-pr.js): tiene que ser uno de verdad, mayor que cero
      const okText = typeof p === 'string' && p.trim() !== '' && !(azure && /^\d+$/.test(p) && Number(p) < 1);
      const okId = azure && Number.isInteger(p) && p >= 1;
      if (!okText && !okId) {
        out.push({ path: `${at}.full_tests_pipeline`, message: typeof p === 'number' && !azure
          ? 'en un repo de GitHub es el nombre del control obligatorio (un texto), no un número'
          : 'tiene que ser un texto no vacío (el nombre) o, en Azure, un entero mayor que cero (el id)' });
      }
    }
    if (!repoErrs.length) {
      const key = identityKey(e.repo);
      if (seen.has(key)) out.push({ path: `${at}.repo`, message: 'este repo ya tiene una entrada en merge_suites.repos' });
      seen.add(key);
    }
  });
  return out;
}

/**
 * Qué declara `merge_suites` para un repo: `{ declared, rule, ruleFrom, pipeline }`. `declared` = el archivo trae la clave
 * (también `{}`); sin ella, todo `null`. La regla: la de la entrada del repo (`repo`), si no el `default`
 * (`organization`), si no «automatico» (`default`). `identity` = `{ platform, org, project?, repo }`, como un <repo>.
 */
function mergeSuitesFor(data, identity) {
  if (!isObject(data) || data.merge_suites === undefined) return { declared: false, rule: null, ruleFrom: null, pipeline: null };
  const ms = isObject(data.merge_suites) ? data.merge_suites : {};
  const want = identityKey(identity);
  const entry = (Array.isArray(ms.repos) ? ms.repos : []).find((e) => isObject(e) && want !== null && identityKey(e.repo) === want) || null;
  const pipeline = entry && entry.full_tests_pipeline !== undefined ? entry.full_tests_pipeline : null;
  if (entry && entry.rule !== undefined) return { declared: true, rule: entry.rule, ruleFrom: 'repo', pipeline };
  if (ms.default !== undefined) return { declared: true, rule: ms.default, ruleFrom: 'organization', pipeline };
  return { declared: true, rule: 'automatico', ruleFrom: 'default', pipeline };
}

const STORY_INDEX_MODES = ['generated', 'manual'];

/** Los problemas de `story_index`; `[]` si está bien. */
function storyIndexProblems(value) {
  if (!isObject(value)) return [{ path: 'story_index', message: 'tiene que ser un objeto con repos' }];
  const out = [];
  for (const k of Object.keys(value)) {
    if (!fieldComment(k, value[k]) && k !== 'repos') out.push({ path: `story_index.${k}`, message: 'clave desconocida' });
  }
  if (value.repos === undefined) return out;
  if (!Array.isArray(value.repos)) return [...out, { path: 'story_index.repos', message: 'tiene que ser una lista de entradas { repo, mode }' }];
  const seen = new Set();
  value.repos.forEach((e, i) => {
    const at = `story_index.repos.${i}`;
    if (!isObject(e)) { out.push({ path: at, message: 'tiene que ser un objeto { repo, mode }' }); return; }
    for (const k of Object.keys(e)) if (!fieldComment(k, e[k]) && k !== 'repo' && k !== 'mode') out.push({ path: `${at}.${k}`, message: 'clave desconocida' });
    if (!STORY_INDEX_MODES.includes(e.mode)) out.push({ path: `${at}.mode`, message: `tiene que ser ${STORY_INDEX_MODES.map((m) => `«${m}»`).join(' o ')} (es ${JSON.stringify(e.mode)})` });
    const repoErrs = e.repo === undefined ? [{ path: `${at}.repo`, message: 'falta' }] : repoProblems(e.repo, `${at}.repo`, { platforms: PLATFORMS });
    out.push(...repoErrs);
    if (!repoErrs.length) {
      const key = identityKey(e.repo);
      if (seen.has(key)) out.push({ path: `${at}.repo`, message: 'este repo ya tiene una entrada en story_index.repos' });
      seen.add(key);
    }
  });
  return out;
}

/**
 * Cómo se escriben los índices de historias de un repo: `{ mode, declared }`. `mode` es «generated» sólo si su entrada lo
 * dice con un valor válido; cualquier otra cosa (sin clave, sin entrada, otro valor) es «manual».
 */
function storyIndexFor(data, identity) {
  const si = isObject(data) && isObject(data.story_index) ? data.story_index : null;
  const want = identityKey(identity);
  const entry = si && Array.isArray(si.repos) ? si.repos.find((e) => isObject(e) && want !== null && identityKey(e.repo) === want) : null;
  return { mode: entry && entry.mode === 'generated' ? 'generated' : 'manual', declared: !!entry };
}

const modelProblem = (v, at) => (modelRank(v) >= 0 ? [] : [{ path: at, message: `tiene que ser ${MODEL_LEVELS.map((m) => `«${m}»`).join(', ')} (es ${JSON.stringify(v)})` }]);

const modelIdProblem = (v, at) => (typeof v === 'string' && MODEL_ID_RE.test(v) ? [] : [{ path: at, message: `tiene que ser «inherit» o el nombre de un modelo (1 a 100 caracteres: letras, números y . _ : / @ + -, sin espacios) (es ${JSON.stringify(v)})` }]);
const providerUnknown = (p, at) => ({ path: `${at}.${p}`, message: `proveedor desconocido (válidos: ${PROVIDERS.join(', ')})` });

/** `models.providers`: `{ <proveedor>: { <nivel>: <modelo> | «inherit» } }`, sin Anthropic (su tabla es fija). */
function providersProblems(v, at) {
  if (!isObject(v)) return [{ path: at, message: `tiene que ser un objeto { "<proveedor>": { "<nivel>": "<modelo>" } } (proveedores: ${PROVIDERS.filter((p) => p !== 'anthropic').join(', ')})` }];
  const out = [];
  for (const [p, tabla] of Object.entries(v)) {
    if (fieldComment(p, tabla)) continue;
    if (p === 'anthropic') { out.push({ path: `${at}.${p}`, message: 'la tabla de Anthropic es fija (haiku, sonnet, opus, fable); no se declara' }); continue; }
    if (!PROVIDERS.includes(p)) { out.push(providerUnknown(p, at)); continue; }
    if (!isObject(tabla)) { out.push({ path: `${at}.${p}`, message: `tiene que ser un objeto { "<nivel>": "<modelo>" } (niveles: ${MODEL_LEVELS.join(', ')})` }); continue; }
    for (const [n, m] of Object.entries(tabla)) {
      if (fieldComment(n, m)) continue;
      if (!MODEL_LEVELS.includes(n)) out.push({ path: `${at}.${p}.${n}`, message: `nivel desconocido (válidos: ${MODEL_LEVELS.join(', ')})` });
      else out.push(...modelIdProblem(m, `${at}.${p}.${n}`));
    }
  }
  return out;
}

/** `models.allowed`: `{ <proveedor>: [<modelo>, …] }`, una lista no vacía por proveedor. */
function allowedProblems(v, at) {
  if (!isObject(v)) return [{ path: at, message: 'tiene que ser un objeto { "<proveedor>": ["<modelo>", …] }' }];
  const out = [];
  for (const [p, lista] of Object.entries(v)) {
    if (fieldComment(p, lista)) continue;
    if (!PROVIDERS.includes(p)) { out.push(providerUnknown(p, at)); continue; }
    if (!Array.isArray(lista)) { out.push({ path: `${at}.${p}`, message: 'tiene que ser una lista de nombres de modelo' }); continue; }
    if (!lista.length) { out.push({ path: `${at}.${p}`, message: 'una lista vacía no permite nada: sacá la clave' }); continue; }
    lista.forEach((m, i) => {
      if (typeof m !== 'string' || m === INHERIT || !MODEL_ID_RE.test(m)) out.push({ path: `${at}.${p}.${i}`, message: `tiene que ser el nombre de un modelo (1 a 100 caracteres: letras, números y . _ : / @ + -, sin espacios) (es ${JSON.stringify(m)})` });
    });
  }
  return out;
}

/**
 * `models.nightly`, en una de dos formas: la nueva, `{ access, provider, model, url? }` (la elección del equipo para
 * toda la noche: forma, proveedor y modelo, y la dirección sólo con local); o la vieja, `{ provider: «anthropic» |
 * «ollama», level?: <nivel> }` (sin `level`, `economy`), que se lee hasta que el equipo guarda la fila en el sitio.
 */
function nightlyProblems(v, at) {
  if (!isObject(v)) return [{ path: at, message: 'tiene que ser un objeto { "access", "provider", "model" } (o la forma vieja { "provider", "level"? })' }];
  if (v.access !== undefined) return nightlyChoiceProblems(v, at);
  const out = [];
  for (const k of Object.keys(v)) if (!fieldComment(k, v[k]) && !NIGHTLY_KEYS.includes(k)) out.push({ path: `${at}.${k}`, message: `clave desconocida (válidas: ${NIGHTLY_KEYS.join(', ')})` });
  if (!NIGHTLY_PROVIDERS.includes(v.provider)) out.push({ path: `${at}.provider`, message: `tiene que ser ${NIGHTLY_PROVIDERS.map((p) => `«${p}»`).join(' o ')} (es ${JSON.stringify(v.provider)})` });
  if (v.level !== undefined && !MODEL_LEVELS.includes(v.level)) out.push({ path: `${at}.level`, message: `tiene que ser ${MODEL_LEVELS.map((m) => `«${m}»`).join(', ')} (es ${JSON.stringify(v.level)})` });
  return out;
}

/** La forma nueva de `models.nightly`: `{ access, provider, model, url? }`, con una combinación que se hace. */
function nightlyChoiceProblems(v, at) {
  const out = [];
  for (const k of Object.keys(v)) if (!fieldComment(k, v[k]) && !NIGHTLY_CHOICE_KEYS.includes(k)) out.push({ path: `${at}.${k}`, message: `clave desconocida con «access» (válidas: ${NIGHTLY_CHOICE_KEYS.join(', ')})` });
  if (!NIGHTLY_CHOICE_PROVIDERS.includes(v.provider)) out.push({ path: `${at}.provider`, message: `tiene que ser ${NIGHTLY_CHOICE_PROVIDERS.map((p) => `«${p}»`).join(', ')} (es ${JSON.stringify(v.provider)})` });
  else if (!NIGHTLY_ACCESS.includes(v.access)) out.push({ path: `${at}.access`, message: `tiene que ser ${NIGHTLY_ACCESS.map((a) => `«${a}»`).join(', ')} (es ${JSON.stringify(v.access)})` });
  else if (!NIGHTLY_OK_COMBOS.includes(`${v.provider}:${v.access}`)) out.push({ path: `${at}.access`, message: `${v.provider} con ${v.access} no se puede elegir: no existe o todavía no se hace` });
  const modeloValido = typeof v.model === 'string' && MODEL_ID_RE.test(v.model)
    && (v.provider !== 'anthropic' || MODEL_NAMES.includes(v.model) || ANTHROPIC_ID_RE.test(v.model));
  if (v.model === INHERIT) out.push({ path: `${at}.model`, message: `«${INHERIT}» no vale de noche: no hay un modelo del dev a qué caer` });
  else if (!modeloValido) out.push({ path: `${at}.model`, message: v.provider === 'anthropic' ? `tiene que ser un apodo (${MODEL_NAMES.join(', ')}) o un identificador de Anthropic (es ${JSON.stringify(v.model)})` : `tiene que ser el nombre del modelo, sin espacios (es ${JSON.stringify(v.model)})` });
  if (v.url !== undefined) {
    if (v.access !== 'local') out.push({ path: `${at}.url`, message: 'la dirección va sólo con «local»' });
    else if (typeof v.url !== 'string' || !/^https?:\/\/[^\s]+$/.test(v.url)) out.push({ path: `${at}.url`, message: `tiene que ser una dirección http o https (es ${JSON.stringify(v.url)})` });
  }
  return out;
}

/** El nivel de un modelo de la elección: el de su apodo con Anthropic; con otro proveedor, el de su tabla; o null. */
function nightlyChoiceLevel(value, noche) {
  if (noche.provider === 'anthropic') return MODEL_NAMES.includes(noche.model) ? MODEL_LEVELS[MODEL_NAMES.indexOf(noche.model)] : null;
  const tabla = isObject(value.providers) && isObject(value.providers[noche.provider]) ? value.providers[noche.provider] : {};
  return MODEL_LEVELS.find((n) => tabla[n] === noche.model) || null;
}

/**
 * El nivel con que corre la noche, recortado al tope obligatorio como lo recorta scripts/lib/nightly-model.js, así el
 * sitio decide con el mismo nivel que la noche. Con la forma vieja, `models.nightly.level` (sin él, `economy`); con la
 * nueva, el del modelo elegido si está en una tabla, o null (un modelo sin nivel no se recorta).
 */
function nightlyLevel(value) {
  const noche = isObject(value) && isObject(value.nightly) ? value.nightly : {};
  const tope = isObject(value) && value.mandatory_ceiling === true ? modelRank(value.ceiling) : -1;
  const nivel = noche.access !== undefined ? nightlyChoiceLevel(value, noche) : (MODEL_LEVELS.includes(noche.level) ? noche.level : 'economy');
  if (nivel === null) return null;
  return tope >= 0 && MODEL_LEVELS.indexOf(nivel) > tope ? MODEL_LEVELS[tope] : nivel;
}

/** El modelo con que corre la elección nueva de la noche, ya recortado al tope (lo que miran los permitidos). */
function nightlyChoiceModel(value, noche) {
  const propio = nightlyChoiceLevel(value, noche);
  const nivel = nightlyLevel(value);
  if (!propio || nivel === propio) return noche.model;
  if (noche.provider === 'anthropic') return MODEL_NAMES[MODEL_LEVELS.indexOf(nivel)];
  const tabla = isObject(value.providers) && isObject(value.providers[noche.provider]) ? value.providers[noche.provider] : {};
  return typeof tabla[nivel] === 'string' ? tabla[nivel] : noche.model;
}

/**
 * Los modelos declarados que la lista `allowed` de su proveedor no trae: `[{ path, message }]`. Mira las tablas de
 * `providers` y el modelo de la noche (el de Anthropic es el alias de su nivel). «inherit» siempre vale. NO entra en
 * `modelsProblems`, como el tope: con un problema ahí cada máquina descarta toda la configuración de modelos; en las
 * máquinas un modelo fuera de la lista cae a «inherit» y se avisa. Lo usa el sitio, que no deja proponerlo.
 */
function modelsOutsideAllowed(value) {
  if (!isObject(value) || !isObject(value.allowed)) return [];
  const permitidos = (p) => (Array.isArray(value.allowed[p]) && value.allowed[p].length ? value.allowed[p] : null);
  const out = [];
  const ver = (p, m, at) => {
    const lista = permitidos(p);
    if (lista && typeof m === 'string' && m !== INHERIT && !lista.includes(m)) out.push({ path: at, message: `${m} no está entre los permitidos de ${p}` });
  };
  if (isObject(value.providers)) {
    for (const [p, tabla] of Object.entries(value.providers)) {
      if (!isObject(tabla) || !PROVIDERS.includes(p)) continue;
      for (const n of MODEL_LEVELS) if (tabla[n] !== undefined) ver(p, tabla[n], `models.providers.${p}.${n}`);
    }
  }
  const noche = value.nightly;
  if (isObject(noche) && noche.access !== undefined) {
    if (NIGHTLY_CHOICE_PROVIDERS.includes(noche.provider) && typeof noche.model === 'string') ver(noche.provider, nightlyChoiceModel(value, noche), 'models.nightly');
  } else if (isObject(noche) && NIGHTLY_PROVIDERS.includes(noche.provider)) {
    const nivel = nightlyLevel(value);
    const m = noche.provider === 'anthropic' ? MODEL_NAMES[MODEL_LEVELS.indexOf(nivel)]
      : (isObject(value.providers) && isObject(value.providers[noche.provider]) ? value.providers[noche.provider][nivel] : undefined);
    ver(noche.provider, m, 'models.nightly');
  }
  return out;
}

/** Los problemas de `models`; `[]` si está bien. Cada uno con la ruta de su clave. */
function modelsProblems(value) {
  if (!isObject(value)) return [{ path: 'models', message: 'tiene que ser un objeto (los modelos de cada trabajo del pipeline)' }];
  const out = [];
  for (const k of Object.keys(value)) {
    if (fieldComment(k, value[k])) continue;
    if (!MODELS_KEYS.includes(k)) { out.push({ path: `models.${k}`, message: 'clave desconocida' }); continue; }
    const v = value[k];
    const at = `models.${k}`;
    if (k === 'mandatory_ceiling') {
      if (typeof v !== 'boolean') out.push({ path: at, message: `tiene que ser true o false (es ${JSON.stringify(v)})` });
    } else if (k === 'effort_ceiling') {
      // el techo del esfuerzo de los pasos del modo (models.js tiene la misma lista: EFFORT_CEILINGS)
      if (!EFFORT_CEILINGS.includes(v)) out.push({ path: at, message: `tiene que ser ${EFFORT_CEILINGS.join(', ')} (es ${JSON.stringify(v)})` });
      else if (value.mandatory_ceiling !== true) out.push({ path: at, message: 'un techo de esfuerzo sin «mandatory_ceiling: true» no limita nada' });
    } else if (k === 'codex_reviewers') {
      if (!CODEX_REVIEWERS.includes(v)) out.push({ path: at, message: `el único valor es «inherit» (los revisores de Codex usan el modelo de cada máquina); sin la clave, el equivalente de cada nivel (es ${JSON.stringify(v)})` });
    } else if (k === 'providers') {
      out.push(...providersProblems(v, at));
    } else if (k === 'allowed') {
      out.push(...allowedProblems(v, at));
    } else if (k === 'nightly') {
      out.push(...nightlyProblems(v, at));
    } else if (k === 'reviewer') {
      if (!isObject(v)) { out.push({ path: at, message: 'tiene que ser un objeto { "<revisor>": <modelo> }' }); continue; }
      for (const [r, m] of Object.entries(v)) {
        if (comment(r)) continue;
        if (!REVIEWER_NAME.test(r)) out.push({ path: `${at}.${r}`, message: 'el nombre de un revisor va en minúsculas, números y guiones' });
        else out.push(...modelProblem(m, `${at}.${r}`));
      }
    } else if (MODELS_SUBKEYS[k]) {
      if (!isObject(v)) { out.push({ path: at, message: `tiene que ser un objeto con ${MODELS_SUBKEYS[k].join(', ')}` }); continue; }
      for (const [s, m] of Object.entries(v)) {
        if (fieldComment(s, m)) continue;
        if (!MODELS_SUBKEYS[k].includes(s)) out.push({ path: `${at}.${s}`, message: 'clave desconocida' });
        // la pregunta de Fable está retirada: un perfil viejo que la tiene sigue validando con cualquier valor (el
        // pipeline avisa que ya no hace nada)
        else if (s === 'fable_question') continue;
        else out.push(...modelProblem(m, `${at}.${s}`));
      }
    } else out.push(...modelProblem(v, at));
  }
  // el techo es un solo modelo y vale sólo con mandatory_ceiling: true: uno sin el otro es un problema
  if (value.ceiling !== undefined && value.mandatory_ceiling !== true) out.push({ path: 'models.ceiling', message: 'un techo sin «mandatory_ceiling: true» no limita nada' });
  if (value.mandatory_ceiling === true && value.ceiling === undefined) out.push({ path: 'models.mandatory_ceiling', message: 'con techo obligatorio falta «ceiling»' });
  return out;
}

/**
 * Los trabajos que la organización declaró por encima de su tope obligatorio: `[{ path, message }]`. Sólo con
 * `mandatory_ceiling: true` y un `ceiling` válido, y sólo lo declarado: un trabajo sin declarar usa el valor por defecto,
 * que el pipeline baja al tope. NO entra en `modelsProblems`: con un problema ahí, cada máquina descarta toda la
 * configuración de modelos (también el tope); en las máquinas un modelo por encima se baja al tope y se avisa. Lo usa el
 * sitio, que no deja proponerlo.
 */
function modelsAboveCeiling(value) {
  if (!isObject(value) || value.mandatory_ceiling !== true || modelRank(value.ceiling) < 0) return [];
  // por posición: un nivel y un nombre se comparan igual, de cualquier lado; el tope se nombra por su nivel
  const tope = modelRank(value.ceiling);
  const out = [];
  const ver = (m, at) => { if (modelRank(m) > tope) out.push({ path: at, message: `pasa el tope obligatorio (${levelName(value.ceiling)})` }); };
  for (const k of ['reviewers', 'reviewers_reloop', 'helpers']) ver(value[k], `models.${k}`);
  for (const k of Object.keys(MODELS_SUBKEYS)) {
    if (!isObject(value[k])) continue;
    for (const s of MODELS_SUBKEYS[k]) if (s !== 'fable_question') ver(value[k][s], `models.${k}.${s}`);
  }
  if (isObject(value.reviewer)) for (const [r, m] of Object.entries(value.reviewer)) if (REVIEWER_NAME.test(r)) ver(m, `models.reviewer.${r}`);
  return out;
}

/**
 * Qué pasa con las suites completas de un repo SIN pipeline declarado, según su regla: `'machine'` (corren
 * en la máquina del dev) o `'server-if-any-check'` (las corre el servidor si la rama exige un control; si no, la
 * máquina); `null` con una regla desconocida. Es lo que decide `suitesDecision` de scripts/tools/merge-pr.js antes de
 * preguntarle a la plataforma; una prueba de merge-pr.test.js compara las dos.
 */
function suitesWithoutPipeline(rule) {
  if (rule === 'automatico' || rule === 'siempre-en-la-maquina') return 'machine';
  if (rule === 'confiar-en-el-servidor') return 'server-if-any-check';
  return null;
}

/**
 * Qué hace cada regla con las suites al mergear, como lo decide `suitesDecision` de `scripts/tools/merge-pr.js`:
 * `server-if-required` (automático: el servidor si la rama exige las pruebas; si no, la máquina), `machine-always`
 * (siempre en la máquina, aunque el servidor también las corra), `server-only` (confiar en el servidor); `null` si la
 * regla no existe. La pantalla de configuración lo dice debajo de cada selector.
 */
function suitesWithRule(rule) {
  if (rule === 'automatico') return 'server-if-required';
  if (rule === 'siempre-en-la-maquina') return 'machine-always';
  if (rule === 'confiar-en-el-servidor') return 'server-only';
  return null;
}

/** Los problemas de `estimates`; `[]` si está bien. Casos: scripts/tests/estimates.test.js T5 y team-repos.test.js Estimates_ValidoYProblemas. */
function estimatesProblems(value) {
  if (!isObject(value)) return [{ path: 'estimates', message: 'tiene que ser un objeto (la unidad de las estimaciones)' }];
  const out = [];
  for (const k of Object.keys(value)) if (!fieldComment(k, value[k]) && !ESTIMATES_KEYS.includes(k)) out.push({ path: `estimates.${k}`, message: 'clave desconocida' });
  if (value.unit !== undefined && !ESTIMATES_UNITS.includes(value.unit)) out.push({ path: 'estimates.unit', message: `tiene que ser ${ESTIMATES_UNITS.join(', ')} (es ${JSON.stringify(value.unit)})` });
  const [desde, hasta] = ESTIMATES_HOURS_PER_DAY;
  const dia = value.hours_per_day;
  if (dia !== undefined && !(typeof dia === 'number' && Number.isFinite(dia) && dia >= desde && dia <= hasta)) out.push({ path: 'estimates.hours_per_day', message: `tiene que ser un número de horas de ${desde} a ${hasta} (es ${JSON.stringify(dia)})` });
  const punto = value.hours_per_point;
  if (punto !== undefined && !(typeof punto === 'number' && Number.isFinite(punto) && punto > 0)) out.push({ path: 'estimates.hours_per_point', message: `tiene que ser un número de horas mayor que 0 (es ${JSON.stringify(punto)})` });
  return out;
}

/** Los problemas de `wait_notice`; `[]` si está bien. */
function waitNoticeProblems(value) {
  if (!isObject(value)) return [{ path: 'wait_notice', message: 'tiene que ser un objeto (el plazo del aviso de espera)' }];
  const out = [];
  for (const k of Object.keys(value)) if (!fieldComment(k, value[k]) && !WAIT_NOTICE_KEYS.includes(k)) out.push({ path: `wait_notice.${k}`, message: 'clave desconocida' });
  // `minutes`: el plazo del primer aviso; `owner_minutes`: el del dueño cuando hay coordinadora, contado desde la apertura
  for (const k of ['minutes', 'owner_minutes']) {
    const m = value[k];
    if (m !== undefined && !(Number.isInteger(m) && m >= 1 && m <= WAIT_NOTICE_MAX)) {
      out.push({ path: `wait_notice.${k}`, message: `tiene que ser un número entero de minutos, de 1 a ${WAIT_NOTICE_MAX} (es ${JSON.stringify(m)})` });
    }
  }
  // `peer_owner_minutes`: el del dueño cuando la sesión espera a otra sesión (un turno) y hay coordinadora
  const peer = value.peer_owner_minutes;
  if (peer !== undefined && !(Number.isInteger(peer) && peer >= 1 && peer <= WAIT_NOTICE_PEER_MAX)) {
    out.push({ path: 'wait_notice.peer_owner_minutes', message: `tiene que ser un número entero de minutos, de 1 a ${WAIT_NOTICE_PEER_MAX} (es ${JSON.stringify(peer)})` });
  }
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') {
    out.push({ path: 'wait_notice.enabled', message: `tiene que ser true o false (es ${JSON.stringify(value.enabled)})` });
  }
  return out;
}

/** Los problemas de `context_notice`; `[]` si está bien. */
function contextNoticeProblems(value) {
  if (!isObject(value)) return [{ path: 'context_notice', message: 'tiene que ser un objeto (el umbral del aviso de contexto)' }];
  const out = [];
  for (const k of Object.keys(value)) if (!fieldComment(k, value[k]) && !CONTEXT_NOTICE_KEYS.includes(k)) out.push({ path: `context_notice.${k}`, message: 'clave desconocida' });
  const t = value.tokens;
  const [desde, hasta] = CONTEXT_NOTICE_RANGE;
  if (t !== undefined && !(Number.isInteger(t) && t >= desde && t <= hasta)) {
    out.push({ path: 'context_notice.tokens', message: `tiene que ser un número entero de tokens, de 100.000 a 900.000 (es ${JSON.stringify(t)})` });
  }
  return out;
}

// los perfiles del perfil por modelo y las claves de cada relajación
const CONTROL_PROFILES = ['fuertes', 'resto'];
const RELAXED_KEYS = ['control', 'profile', 'review_before', 'approved_by', 'approved_on'];
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
// una fecha AAAA-MM-DD que existe en el calendario (`9999-99-99` o un 30 de febrero, no)
function fechaQueExiste(t) {
  if (!FECHA.test(String(t || ''))) return false;
  const d = new Date(`${t}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t;
}
/**
 * Los problemas de la forma de `work_modes`; `[]` si está bien. Sólo la forma: un objeto cuyos valores son objetos
 * (cada modo lo valida lib/work-modes.js, y un modo roto cae solo, sin llevarse a los demás).
 */
function workModesProblems(value) {
  if (!isObject(value)) return [{ path: 'work_modes', message: 'tiene que ser un objeto de modos ({ <id>: <modo> })' }];
  return Object.keys(value).filter((k) => !comment(k) && !isObject(value[k])).map((k) => ({ path: `work_modes.${k}`, message: `tiene que ser un objeto (un modo de trabajo; es ${JSON.stringify(value[k])})` }));
}
/**
 * Los problemas de la forma de `work_rules`; `[]` si está bien. Sólo la forma: un objeto cuyos valores son objetos
 * (cada regla la valida lib/work-rules.js, y una regla rota cae sola).
 */
function workRulesProblems(value) {
  if (!isObject(value)) return [{ path: 'work_rules', message: 'tiene que ser un objeto de reglas ({ <id>: <regla> })' }];
  return Object.keys(value).filter((k) => !comment(k) && !isObject(value[k])).map((k) => ({ path: `work_rules.${k}`, message: `tiene que ser un objeto (una regla; es ${JSON.stringify(value[k])})` }));
}
/** Los problemas de la forma de `work_rules_factory_baseline` (los ids de fábrica que la organización ya vio); `[]` si está bien. */
function workRulesBaselineProblems(value) {
  if (!Array.isArray(value) || !value.every((x) => typeof x === 'string' && x)) {
    return [{ path: 'work_rules_factory_baseline', message: `tiene que ser una lista de ids de reglas (es ${JSON.stringify(value)})` }];
  }
  return [];
}

/** Los problemas de `control_profiles`; `[]` si está bien. */
function controlProfilesProblems(value) {
  if (!isObject(value)) return [{ path: 'control_profiles', message: 'tiene que ser un objeto (el perfil por modelo)' }];
  const out = [];
  for (const k of Object.keys(value)) if (!fieldComment(k, value[k]) && k !== 'relaxed') out.push({ path: `control_profiles.${k}`, message: 'clave desconocida' });
  if (value.relaxed === undefined) return out;
  if (!Array.isArray(value.relaxed)) return [...out, { path: 'control_profiles.relaxed', message: 'tiene que ser una lista de relajaciones' }];
  value.relaxed.forEach((e, i) => {
    const at = `control_profiles.relaxed.${i}`;
    if (!isObject(e)) { out.push({ path: at, message: 'tiene que ser un objeto' }); return; }
    for (const k of Object.keys(e)) if (!fieldComment(k, e[k]) && !RELAXED_KEYS.includes(k)) out.push({ path: `${at}.${k}`, message: 'clave desconocida' });
    if (typeof e.control !== 'string' || !e.control.trim()) out.push({ path: `${at}.control`, message: 'falta el control (su clave en la clasificación)' });
    if (!CONTROL_PROFILES.includes(e.profile)) out.push({ path: `${at}.profile`, message: `tiene que ser ${CONTROL_PROFILES.join(' o ')}` });
    for (const k of ['review_before', 'approved_on']) if (!fechaQueExiste(e[k])) out.push({ path: `${at}.${k}`, message: 'tiene que ser una fecha AAAA-MM-DD que exista' });
    if (typeof e.approved_by !== 'string' || !e.approved_by.trim()) out.push({ path: `${at}.approved_by`, message: 'falta quién lo aprobó' });
  });
  return out;
}

const SHADOW_KEYS = ['guard', 'rule', 'from', 'until', 'decides', 'why', 'extended'];
// la fecha de salida, como mucho a estos días de la entrada; con la única prórroga, al doble
const SHADOW_MAX_DAYS = 30;
/** Los problemas de `shadow`; `[]` si está bien. */
function shadowProblems(value) {
  if (!isObject(value)) return [{ path: 'shadow', message: 'tiene que ser un objeto (el modo sombra de los frenos nuevos)' }];
  const out = [];
  for (const k of Object.keys(value)) if (!fieldComment(k, value[k]) && k !== 'rules') out.push({ path: `shadow.${k}`, message: 'clave desconocida' });
  if (value.rules === undefined) return out;
  if (!Array.isArray(value.rules)) return [...out, { path: 'shadow.rules', message: 'tiene que ser una lista de reglas en sombra' }];
  value.rules.forEach((e, i) => {
    const at = `shadow.rules.${i}`;
    if (!isObject(e)) { out.push({ path: at, message: 'tiene que ser un objeto' }); return; }
    for (const k of Object.keys(e)) if (!fieldComment(k, e[k]) && !SHADOW_KEYS.includes(k)) out.push({ path: `${at}.${k}`, message: 'clave desconocida' });
    for (const k of ['guard', 'rule', 'decides', 'why']) if (typeof e[k] !== 'string' || !e[k].trim()) out.push({ path: `${at}.${k}`, message: 'falta (un texto)' });
    if (e.extended !== undefined && typeof e.extended !== 'boolean') out.push({ path: `${at}.extended`, message: 'tiene que ser true o false' });
    for (const k of ['from', 'until']) if (!fechaQueExiste(e[k])) out.push({ path: `${at}.${k}`, message: 'tiene que ser una fecha AAAA-MM-DD que exista' });
    if (fechaQueExiste(e.from) && fechaQueExiste(e.until)) {
      const dias = (Date.parse(`${e.until}T00:00:00Z`) - Date.parse(`${e.from}T00:00:00Z`)) / 864e5;
      const tope = e.extended === true ? 2 * SHADOW_MAX_DAYS : SHADOW_MAX_DAYS;
      if (dias < 0) out.push({ path: `${at}.until`, message: 'es anterior a from' });
      else if (dias > tope) out.push({ path: `${at}.until`, message: `está a ${dias} días de from: el tope es ${SHADOW_MAX_DAYS} días${e.extended === true ? ' más la única prórroga' : ' (60 con la única prórroga, extended: true)'}` });
    }
  });
  return out;
}

/** Los problemas de `deep_review`; `[]` si está bien. */
function deepReviewProblems(value) {
  if (!isObject(value)) return [{ path: 'deep_review', message: 'tiene que ser un objeto (la política del pase adversarial)' }];
  const out = [];
  for (const k of Object.keys(value)) if (!fieldComment(k, value[k]) && !DEEP_REVIEW_KEYS.includes(k)) out.push({ path: `deep_review.${k}`, message: 'clave desconocida' });
  const d = value.default;
  if (d === 'off') {
    out.push({ path: 'deep_review.default', message: 'la organización no puede apagar el pase adversarial: saltearlo lo firma el dueño en cada ejecución (marker.js sign-adversarial-skip). Vale always o auto' });
  } else if (d !== undefined && !DEEP_REVIEW_VALUES.includes(d)) {
    out.push({ path: 'deep_review.default', message: `tiene que ser always o auto (es ${JSON.stringify(d)})` });
  }
  out.push(...matrizProblems('deep_review', value));
  return out;
}

/**
 * Los problemas de las claves de una sección que valida review-policy.js (`normalize`), con su ruta. Sólo se carga si la
 * sección trae alguna de esas claves; un árbol sin el skill lo dice como problema de la sección, sin tirar.
 */
function matrizProblems(seccion, value) {
  const crudo = {};
  for (const [k, v] of Object.entries(value)) if (!fieldComment(k, v) && !(seccion === 'deep_review' && k === 'default')) crudo[k] = v;
  if (!Object.keys(crudo).length) return [];
  let pol;
  try { pol = politica(); } catch (e) { return [{ path: seccion, message: `no pude validar la sección: falta su lector (${(e && e.code) || e})` }]; }
  return pol.normalize({ [seccion]: crudo }).problems.filter((p) => p.path.startsWith(`${seccion}.`));
}

/** Los problemas de `plan_review` (la revisión del plan); `[]` si está bien. */
function planReviewProblems(value) {
  if (!isObject(value)) return [{ path: 'plan_review', message: 'tiene que ser un objeto (la revisión del plan)' }];
  let claves;
  try { claves = Object.keys(politica().DEFAULTS.plan_review); } catch (e) { return [{ path: 'plan_review', message: `no pude validar la sección: falta su lector (${(e && e.code) || e})` }]; }
  const out = [];
  for (const k of Object.keys(value)) if (!fieldComment(k, value[k]) && !claves.includes(k)) out.push({ path: `plan_review.${k}`, message: 'clave desconocida' });
  out.push(...matrizProblems('plan_review', value));
  return out;
}

/** Los problemas de `review_runner` (con qué corre la revisión); `[]` si está bien. */
function reviewRunnerProblems(value) {
  if (!isObject(value)) return [{ path: 'review_runner', message: 'tiene que ser un objeto (con qué corre la revisión)' }];
  const out = [];
  for (const k of Object.keys(value)) if (!fieldComment(k, value[k]) && !REVIEW_RUNNER_KEYS.includes(k)) out.push({ path: `review_runner.${k}`, message: 'clave desconocida' });
  const o = value.order;
  let ordenBueno = Array.isArray(o) ? o : null;
  if (o !== undefined) {
    let motivo = null;
    if (!Array.isArray(o) || !o.length) motivo = 'tiene que ser una lista no vacía de revisores';
    else if (new Set(o).size !== o.length) motivo = 'tiene revisores repetidos';
    else {
      const malo = o.find((x) => !REVIEW_RUNNERS.includes(x));
      if (malo !== undefined) motivo = `«${malo}» no es un revisor (vale ${REVIEW_RUNNERS.join(' · ')})`;
    }
    if (motivo) { out.push({ path: 'review_runner.order', message: `${motivo}: uso el de fábrica, ["claude"]` }); ordenBueno = null; }
  }
  const c = value.custom_command;
  if (c !== undefined && !(typeof c === 'string' && c.trim())) out.push({ path: 'review_runner.custom_command', message: 'tiene que ser el comando del revisor propio, un texto no vacío' });
  else if (ordenBueno && ordenBueno.includes('custom') && c === undefined) out.push({ path: 'review_runner.custom_command', message: 'con «custom» en la lista hace falta el comando del revisor propio' });
  const vf = value.verifiers;
  if (vf !== undefined && !['per_lens', 'per_finding'].includes(vf)) {
    out.push({ path: 'review_runner.verifiers', message: `tiene que ser per_lens o per_finding (es ${JSON.stringify(vf)}): uso el de fábrica, per_lens` });
  }
  return out;
}

/**
 * Una sección sin las claves que tienen problemas: cada clave mala cae sola a su valor de fábrica, y las demás siguen.
 * Si el problema es de la sección entera, o no queda ninguna clave, null.
 */
function seccionSinProblemas(seccion, value, problemas) {
  if (!isObject(value) || problemas.some((p) => p.path === seccion)) return null;
  const malas = new Set(problemas.map((p) => p.path.split('.')[1]).filter(Boolean));
  const out = {};
  for (const [k, v] of Object.entries(value)) if (!malas.has(k)) out[k] = v;
  return Object.keys(out).some((k) => !fieldComment(k, out[k])) ? out : null;
}

/** Los problemas de `weekly_review`; `[]` si está bien. Casos: scripts/tests/weekly-review.test.js T12. */
function weeklyReviewProblems(value) {
  if (!isObject(value)) return [{ path: 'weekly_review', message: 'tiene que ser un objeto (la revisión de la semana)' }];
  const out = [];
  for (const k of Object.keys(value)) if (!comment(k) && !WEEKLY_REVIEW_KEYS.includes(k)) out.push({ path: `weekly_review.${k}`, message: 'clave desconocida' });
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') out.push({ path: 'weekly_review.enabled', message: `tiene que ser true o false (es ${JSON.stringify(value.enabled)})` });
  const b = value.budget_usd;
  if (b !== undefined && !(typeof b === 'number' && Number.isFinite(b) && b > 0 && b <= WEEKLY_REVIEW_MAX_USD)) {
    out.push({ path: 'weekly_review.budget_usd', message: `tiene que ser un monto en dólares mayor que 0 y hasta ${WEEKLY_REVIEW_MAX_USD} (es ${JSON.stringify(b)})` });
  }
  const c = value.max_chars;
  if (c !== undefined && !(Number.isInteger(c) && c >= WEEKLY_REVIEW_CHARS[0] && c <= WEEKLY_REVIEW_CHARS[1])) {
    out.push({ path: 'weekly_review.max_chars', message: `tiene que ser un número entero de caracteres, de ${WEEKLY_REVIEW_CHARS[0]} a ${WEEKLY_REVIEW_CHARS[1]} (es ${JSON.stringify(c)})` });
  }
  return out;
}

/** Los problemas de `coverage`; `[]` si está bien. */
function coverageProblems(value) {
  if (!isObject(value)) return [{ path: 'coverage', message: 'tiene que ser un objeto (el umbral de cobertura de las líneas tocadas)' }];
  const out = [];
  for (const k of Object.keys(value)) if (!fieldComment(k, value[k]) && !COVERAGE_KEYS.includes(k)) out.push({ path: `coverage.${k}`, message: 'clave desconocida' });
  const p = value.min_touched_lines_pct;
  if (p !== undefined && !(Number.isInteger(p) && p >= 1 && p <= 100)) {
    out.push({ path: 'coverage.min_touched_lines_pct', message: `tiene que ser un porcentaje entero, de 1 a 100 (es ${JSON.stringify(p)})` });
  }
  return out;
}

/** Los problemas de `review`; `[]` si está bien. */
function reviewProblems(value) {
  if (!isObject(value)) return [{ path: 'review', message: 'tiene que ser un objeto (las vueltas de revisores de una story)' }];
  const sev = value.blocking_severity;
  const sevProblema = sev !== undefined && !['bug', 'robustness', 'all'].includes(sev)
    ? [{ path: 'review.blocking_severity', message: `tiene que ser bug, robustness o all (es ${JSON.stringify(sev)}): uso el de fábrica, bug` }] : [];
  const out = [];
  for (const k of Object.keys(value)) if (!fieldComment(k, value[k]) && !REVIEW_KEYS.includes(k)) out.push({ path: `review.${k}`, message: 'clave desconocida' });
  const n = value.max_rounds;
  if (n !== undefined && !(Number.isInteger(n) && n >= 1 && n <= 6)) {
    out.push({ path: 'review.max_rounds', message: `tiene que ser un número entero de vueltas, de 1 a 6 (es ${JSON.stringify(n)})` });
  }
  const b = value.blocking_prefixes;
  if (b !== undefined) {
    if (!Array.isArray(b)) out.push({ path: 'review.blocking_prefixes', message: 'tiene que ser una lista de prefijos de reglas' });
    else {
      const vistos = new Set();
      b.forEach((x, i) => {
        if (typeof x !== 'string' || !REVIEW_PREFIX_RE.test(x)) {
          out.push({ path: `review.blocking_prefixes.${i}`, message: `tiene que ser un prefijo de regla: mayúsculas, dígitos y guiones, como SEC o SIGNALR-C (es ${JSON.stringify(x)})` });
        } else if (vistos.has(x)) out.push({ path: `review.blocking_prefixes.${i}`, message: `repetido (${x})` });
        else vistos.add(x);
      });
    }
  }
  return [...out, ...sevProblema];
}

/** Los problemas de `stack`, con la ruta de cada clave; `[]` si está bien. */
function stackProblems(value) {
  if (!isObject(value)) return [{ path: 'stack', message: 'tiene que ser un objeto (la tecnología de la organización)' }];
  const out = [];
  for (const k of Object.keys(value)) if (!fieldComment(k, value[k]) && !STACK_KEYS.includes(k)) out.push({ path: `stack.${k}`, message: 'clave desconocida' });
  const ex = value.code_extensions;
  if (ex !== undefined) {
    if (!Array.isArray(ex)) out.push({ path: 'stack.code_extensions', message: 'tiene que ser una lista de terminaciones, por ejemplo [".ex"]' });
    else {
      const vistos = new Set();
      ex.forEach((v, i) => {
        if (typeof v !== 'string' || !STACK_EXT_RE.test(v)) out.push({ path: `stack.code_extensions.${i}`, message: `cada terminación va con punto y en minúsculas, por ejemplo ".ex" (es ${JSON.stringify(v)})` });
        else if (vistos.has(v)) out.push({ path: `stack.code_extensions.${i}`, message: `${v} está repetida` });
        vistos.add(v);
      });
    }
  }
  if (value.test_runners !== undefined) out.push(...runnersProblems(value.test_runners));
  if (value.rules !== undefined) out.push(...rulesProblems(value.rules));
  if (value.test_environments !== undefined) out.push(...environmentsProblems(value.test_environments));
  return out;
}

/** Los problemas de `stack.rules`: claves cerradas, cada regla con sus valores. */
function rulesProblems(value) {
  if (!isObject(value)) return [{ path: 'stack.rules', message: 'tiene que ser un objeto con las reglas de la organización' }];
  const out = [];
  for (const [k, v] of Object.entries(value)) {
    if (fieldComment(k, v)) continue;
    const p = `stack.rules.${k}`;
    if (RULE_VALUES[k]) {
      if (!RULE_VALUES[k].includes(v)) out.push({ path: p, message: `tiene que ser ${RULE_VALUES[k].join(', ')} (es ${JSON.stringify(v)})` });
    } else if (k === 'ui_language') {
      if (v !== null && (typeof v !== 'string' || !UI_LANGUAGE_RE.test(v))) out.push({ path: p, message: `el código del idioma, como "es" o "pt-BR", o null para no juzgarlo (es ${JSON.stringify(v)})` });
    } else out.push({ path: p, message: 'clave desconocida' });
  }
  return out;
}

/**
 * `stack` sin lo que tiene problemas: una terminación mal escrita no apaga lo demás de la sección, y una herramienta de
 * prueba mal escrita se descarta sola (las demás siguen).
 */
function stackSinProblemas(value, problemas) {
  const malas = new Set(problemas.map((p) => p.path.split('.')[1]).filter(Boolean));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (!STACK_KEYS.includes(k)) continue;
    if (k === 'test_runners' && Array.isArray(v)) {
      const indices = new Set(problemas.map((p) => p.path.match(/^stack\.test_runners\.(\d+)/)).filter(Boolean).map((m) => Number(m[1])));
      out[k] = v.filter((_, i) => !indices.has(i));
    } else if (k === 'test_environments' && Array.isArray(v)) {
      // un entorno mal escrito no se usa; los demás siguen
      const indices = new Set(problemas.map((p) => p.path.match(/^stack\.test_environments\.(\d+)/)).filter(Boolean).map((m) => Number(m[1])));
      out[k] = v.filter((_, i) => !indices.has(i));
    } else if (k === 'rules' && isObject(v)) {
      // una regla mal escrita sale sola: vale lo de fábrica, y las demás siguen
      const reglasMalas = new Set(problemas.map((p) => p.path.match(/^stack\.rules\.([^.]+)/)).filter(Boolean).map((m) => m[1]));
      out[k] = Object.fromEntries(Object.entries(v).filter(([r, x]) => !fieldComment(r, x) && !reglasMalas.has(r)));
    } else if (!malas.has(k)) out[k] = v;
  }
  return out;
}

/** Valida un objeto ya leído. */
function validate(doc) {
  if (!isObject(doc)) return [{ path: '', message: 'el archivo tiene que ser un objeto JSON' }];
  const problems = [];
  for (const k of Object.keys(doc)) {
    if (!fieldComment(k, doc[k]) && !KEYS.includes(k)) problems.push({ path: k, message: k === 'owners' ? 'la lista de responsables no va acá (este archivo llega a todas las máquinas): va en operations.json, en el repo de operaciones' : 'clave desconocida' });
  }
  if (doc.version === undefined) problems.push({ path: 'version', message: 'falta' });
  else if (doc.version !== VERSION) problems.push({ path: 'version', message: `tiene que ser ${VERSION} (es ${JSON.stringify(doc.version)})` });
  for (const k of REQUIRED) {
    if (doc[k] === undefined) problems.push({ path: k, message: 'falta' });
    else problems.push(...repoProblems(doc[k], k));
  }
  if (doc.maintainers !== undefined) problems.push(...repoProblems(doc.maintainers, 'maintainers'));
  if (doc.harness_copies !== undefined) {
    if (!Array.isArray(doc.harness_copies)) problems.push({ path: 'harness_copies', message: 'tiene que ser una lista de repos' });
    else doc.harness_copies.forEach((r, i) => problems.push(...repoProblems(r, `harness_copies.${i}`)));
  }
  if (doc.merge_suites !== undefined) problems.push(...mergeSuitesProblems(doc.merge_suites));
  return problems;
}

/** `{ ok, data, problems }` del texto de un team-repos.json. */
function parse(text) {
  let doc;
  try { doc = JSON.parse(String(text)); } catch (e) {
    return { ok: false, data: null, problems: [{ path: '', message: `no es JSON válido: ${String((e && e.message) || e).split('\n')[0]}` }] };
  }
  const problems = validate(doc);
  // un problema dentro de `models` no invalida el archivo: va aparte y `data` sale sin `models`
  const sectionModels = isObject(doc) && doc.models !== undefined ? modelsProblems(doc.models) : [];
  // lo mismo con `wait_notice`: un plazo mal escrito no deja a todas las máquinas sin el archivo
  const sectionWait = isObject(doc) && doc.wait_notice !== undefined ? waitNoticeProblems(doc.wait_notice) : [];
  // y con `coverage`: un umbral mal escrito cae al valor por defecto, no deja sin el archivo
  const sectionCoverage = isObject(doc) && doc.coverage !== undefined ? coverageProblems(doc.coverage) : [];
  // y con `review`: un tope mal escrito cae al de fábrica (2), no deja sin el archivo
  const sectionReview = isObject(doc) && doc.review !== undefined ? reviewProblems(doc.review) : [];
  // y con `stack`: se descarta sólo la subclave con el problema, el resto de la sección sigue
  const sectionStack = isObject(doc) && doc.stack !== undefined ? stackProblems(doc.stack) : [];
  // y con `weekly_review`: un tope mal escrito deja la revisión con los valores por defecto, y lo dice
  const sectionWeekly = isObject(doc) && doc.weekly_review !== undefined ? weeklyReviewProblems(doc.weekly_review) : [];
  // y con `estimates`: una unidad mal escrita no deja sin el archivo; quien estima lo dice y no escribe
  const sectionEstimates = isObject(doc) && doc.estimates !== undefined ? estimatesProblems(doc.estimates) : [];
  // y con `context_notice` y `deep_review`: un valor malo cae al de fábrica, no deja sin el archivo
  const sectionContext = isObject(doc) && doc.context_notice !== undefined ? contextNoticeProblems(doc.context_notice) : [];
  const sectionDeep = isObject(doc) && doc.deep_review !== undefined ? deepReviewProblems(doc.deep_review) : [];
  // y con `plan_review` y `review_runner`: cada clave mala cae sola
  const sectionPlan = isObject(doc) && doc.plan_review !== undefined ? planReviewProblems(doc.plan_review) : [];
  const sectionRunner = isObject(doc) && doc.review_runner !== undefined ? reviewRunnerProblems(doc.review_runner) : [];
  // y con `story_index`: un modo mal escrito deja los índices a mano, como siempre, y lo dice
  const sectionStoryIndex = isObject(doc) && doc.story_index !== undefined ? storyIndexProblems(doc.story_index) : [];
  // y con `control_profiles`: una relajación mal escrita deja la sección sin usar (todo prendido), no sin el archivo
  const sectionControlProfiles = isObject(doc) && doc.control_profiles !== undefined ? controlProfilesProblems(doc.control_profiles) : [];
  // y con `shadow`: una entrada mal escrita deja la sección sin usar (todo frena), no sin el archivo
  const sectionShadow = isObject(doc) && doc.shadow !== undefined ? shadowProblems(doc.shadow) : [];
  // y con `work_modes`: una sección con otra forma no se usa (quedan los modos de fábrica), no deja sin el archivo
  const sectionWorkModes = isObject(doc) && doc.work_modes !== undefined ? workModesProblems(doc.work_modes) : [];
  // y con `work_rules` y su lista de fábrica: con otra forma no se usan (valen las de fábrica, o todas sugeridas), no
  // dejan sin el archivo
  const sectionWorkRules = isObject(doc) && doc.work_rules !== undefined ? workRulesProblems(doc.work_rules) : [];
  const sectionWorkRulesBaseline = isObject(doc) && doc.work_rules_factory_baseline !== undefined ? workRulesBaselineProblems(doc.work_rules_factory_baseline) : [];
  let data = problems.length ? null : doc;
  if (data && (sectionWorkRules.length || sectionWorkRulesBaseline.length || sectionWorkModes.length ||sectionShadow.length || sectionControlProfiles.length || sectionModels.length || sectionWait.length || sectionCoverage.length || sectionReview.length || sectionStack.length || sectionWeekly.length || sectionEstimates.length || sectionContext.length || sectionDeep.length || sectionPlan.length || sectionRunner.length || sectionStoryIndex.length)) {
    data = { ...doc };
    if (sectionStoryIndex.length) delete data.story_index;
    if (sectionControlProfiles.length) delete data.control_profiles;
    if (sectionShadow.length) delete data.shadow;
    if (sectionWorkModes.length) delete data.work_modes;
    if (sectionWorkRules.length) delete data.work_rules;
    if (sectionWorkRulesBaseline.length) delete data.work_rules_factory_baseline;
    if (sectionContext.length) delete data.context_notice;
    // las secciones de las revisiones pierden sólo la clave mala: una política bien escrita no cae por un corte mal escrito
    for (const [k, probs] of [['deep_review', sectionDeep], ['review', sectionReview], ['plan_review', sectionPlan], ['review_runner', sectionRunner]]) {
      if (!probs.length) continue;
      const queda = seccionSinProblemas(k, doc[k], probs);
      if (queda) data[k] = queda; else delete data[k];
    }
    if (sectionModels.length) delete data.models;
    if (sectionWait.length) delete data.wait_notice;
    if (sectionWeekly.length) delete data.weekly_review;
    if (sectionEstimates.length) delete data.estimates;
    if (sectionCoverage.length) delete data.coverage;
    if (sectionStack.length) {
      if (isObject(doc.stack)) data.stack = stackSinProblemas(doc.stack, sectionStack);
      else delete data.stack;
    }
  }
  const sections = {
    ...(sectionModels.length ? { models: sectionModels } : {}),
    ...(sectionWait.length ? { wait_notice: sectionWait } : {}),
    ...(sectionCoverage.length ? { coverage: sectionCoverage } : {}),
    ...(sectionReview.length ? { review: sectionReview } : {}),
    ...(sectionStack.length ? { stack: sectionStack } : {}),
    ...(sectionWeekly.length ? { weekly_review: sectionWeekly } : {}),
    ...(sectionEstimates.length ? { estimates: sectionEstimates } : {}),
    ...(sectionContext.length ? { context_notice: sectionContext } : {}),
    ...(sectionDeep.length ? { deep_review: sectionDeep } : {}),
    ...(sectionPlan.length ? { plan_review: sectionPlan } : {}),
    ...(sectionRunner.length ? { review_runner: sectionRunner } : {}),
    ...(sectionStoryIndex.length ? { story_index: sectionStoryIndex } : {}),
    ...(sectionControlProfiles.length ? { control_profiles: sectionControlProfiles } : {}),
    ...(sectionShadow.length ? { shadow: sectionShadow } : {}),
    ...(sectionWorkModes.length ? { work_modes: sectionWorkModes } : {}),
    ...(sectionWorkRules.length ? { work_rules: sectionWorkRules } : {}),
    ...(sectionWorkRulesBaseline.length ? { work_rules_factory_baseline: sectionWorkRulesBaseline } : {}),
  };
  return { ok: problems.length === 0, data, problems, ...(Object.keys(sections).length ? { sectionProblems: sections } : {}) };
}

/** Lo mismo desde un archivo; si no se pudo leer, `couldNotRead: true` con el motivo. */
function load(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    return { ok: false, data: null, couldNotRead: true, problems: [{ path: '', message: `no pude leer ${file}: ${(e && e.code) || (e && e.message) || e}` }] };
  }
  return { ...parse(text), couldNotRead: false };
}

/** La URL de un repo ya validado. */
function url(repo) {
  if (!isObject(repo)) return null;
  if (repo.platform === 'azure') return `https://dev.azure.com/${encodeURIComponent(repo.org)}/${encodeURIComponent(repo.project)}/_git/${encodeURIComponent(repo.repo)}`;
  if (repo.platform === 'github') return `https://github.com/${repo.org}/${repo.repo}`;
  // con su servidor declarado; sin él, la dirección la sabe el conector de su plataforma
  if (repo.host && repo.namespace) return `https://${repo.host}/${repo.namespace}/${repo.repo}`;
  return null;
}

/**
 * El id de un repo para comparar con lo que lista la organización: `<project>/<repo>` en Azure, `<org>/<repo>` en GitHub
 * y, donde el repo vive en grupos, `<namespace>/<repo>`.
 */
function repoId(repo) {
  if (repo.platform === 'azure') return `${repo.project}/${repo.repo}`;
  return `${repo.org === undefined ? repo.namespace : repo.org}/${repo.repo}`;
}

/**
 * Las copias del arnés de una plataforma, de un archivo ya validado: `[{ id, measured }]`. Se mide sólo la de
 * mantenimiento (`maintainers`), si está en la lista; sin ella, ninguna. Las mayúsculas no distinguen (Azure y GitHub no
 * las distinguen en los nombres).
 */
function harnessCopies(data, platform) {
  if (!isObject(data) || !Array.isArray(data.harness_copies)) return [];
  const full = (r) => clavesDe(r).map((k) => String(r[k] === undefined ? '' : r[k]).toLowerCase()).join('/');
  const m = isObject(data.maintainers) && PLATFORMS.includes(data.maintainers.platform) ? data.maintainers : null;
  return data.harness_copies
    .filter((r) => isObject(r) && r.platform === platform)
    .map((r) => ({ id: repoId(r), measured: !!m && m.platform === r.platform && full(m) === full(r) }));
}

/** La referencia `<project>/_git/<repo>` del repo de mantenimiento (la que piden las validaciones), o null. */
function privateRepoRef(data) {
  const m = data && data.maintainers;
  if (!isObject(m) || m.platform !== 'azure') return null;
  return `${m.project}/_git/${m.repo}`;
}

module.exports = { CONTROL_PROFILES, controlProfilesProblems, workModesProblems, workRulesProblems, workRulesBaselineProblems,shadowProblems, SHADOW_MAX_DAYS, VERSION, PLATFORMS, HARNESS_PLATFORMS, CONNECTORS, connectorOf, repoShape, KEYS, MERGE_RULES, MODEL_NAMES, MODEL_LEVELS, PROVIDERS, NIGHTLY_PROVIDERS, NIGHTLY_ACCESS, NIGHTLY_CHOICE_PROVIDERS, NIGHTLY_OK_COMBOS, STACK_KEYS, STACK_EXT_RE, RULE_VALUES, UI_LANGUAGE_RE, WEEKLY_REVIEW_DEFAULTS, STORY_INDEX_MODES, storyIndexProblems, storyIndexFor, modelsProblems, reviewProblems, contextNoticeProblems, deepReviewProblems, DEEP_REVIEW_VALUES, modelsAboveCeiling, modelsOutsideAllowed, nightlyLevel, suitesWithoutPipeline, suitesWithRule, stackProblems, environmentsProblems, weeklyReviewProblems, estimatesProblems, ESTIMATES_UNITS, ESTIMATES_HOURS_PER_DAY, WAIT_NOTICE_PEER_MAX, parse, load, url, privateRepoRef, repoProblems, identityKey, harnessCopies, mergeSuitesFor };

if (require.main === module) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--harness-copies');
  const platform = at >= 0 ? args[at + 1] : null;
  const file = args.find((a, i) => !a.startsWith('--') && !(at >= 0 && i === at + 1));
  if (!file || (at >= 0 && !HARNESS_PLATFORMS.includes(platform))) {
    process.stderr.write(`uso: node scripts/lib/team-repos.js <team-repos.json> [--json | --harness-copies <${HARNESS_PLATFORMS.join('|')}>]\n`);
    process.exit(2);
  }
  const r = load(file);
  if (at >= 0) {
    // para los pipelines: la lista por la salida, los problemas por la de errores (no se mezclan con la lista)
    if (r.ok) for (const c of harnessCopies(r.data, platform)) process.stdout.write(`${c.measured ? 'measure' : 'skip'}\t${c.id}\n`);
    else for (const p of r.problems) process.stderr.write(`❌ ${file} · ${p.path || '(el archivo)'}: ${p.message}\n`);
  } else if (args.includes('--json')) process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
  else if (r.ok) {
    process.stdout.write(`✅ ${file}: válido\n`);
    // una sección con problemas no anula el archivo, pero esa sección no se usa: se dice, no se calla
    for (const [seccion, ps] of Object.entries(r.sectionProblems || {})) {
      for (const p of ps) process.stdout.write(`⚠️  ${p.path || seccion}: ${p.message} — la sección ${seccion} no se usa\n`);
    }
  } else for (const p of r.problems) process.stdout.write(`❌ ${p.path || '(el archivo)'}: ${p.message}\n`);
  process.exit(r.ok ? 0 : (r.couldNotRead ? 2 : 1));
}
