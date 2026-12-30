#!/usr/bin/env node
/**
 * tycon-ci-gate.js — los controles del arnés que SÍ pueden correr del lado del servidor.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────
 * Los controles LOCALES (pre-commit y hooks de sesión) se saltean con una bandera de git. Un control que sólo
 * corre local hace que toda la protección del arnés sea **condicional a la máquina**:
 *
 *   · una persona sin el arnés instalado (alguien nuevo, otra máquina) commitea sin ningún control;
 *   · un merge o una edición hechos desde la web de Azure DevOps no pasan por ningún hook;
 *   · sin `core.hooksPath` global, los `.githooks/` del repo no corren;
 *   · la bandera que saltea hooks está frenada por el guard, pero **sólo si el guard está puesto**.
 *
 * El freno local sigue siendo el que atrapa temprano y con buen mensaje. Éste es la red de abajo:
 * lo que igual se verifica cuando el commit ya llegó al servidor.
 *
 * ── QUÉ CHEQUEA, Y POR QUÉ SÓLO ESTO ────────────────────────────────────────────────────────────
 * Únicamente lo que se puede decidir **con el repo y nada más**. Un control que necesita el estado
 * de la sesión (la carpeta de Claude Code de la máquina), la base de engram o un servidor local NO puede correr acá, y
 * fingir que sí sería peor que no tenerlo.
 *
 *   1. **Frontmatter de stories legible** — cuando el frontmatter no parsea, las tools no dan
 *      error: saltean la story EN SILENCIO.
 *   2. **Evidencia de cierre** — una story que pasa a `review`/`done` en este diff tiene que traer
 *      su evidencia EN EL REPO (`.advisors/dod-runtime/<id>-*.md`, sin contar la matriz por AC, el
 *      self-audit ni el plan manual). Es la mitad del gate local que no depende de la
 *      sesión. Si el código vive en otro repo, la evidencia igual nace acá (`guides/ci-gate.md`). Se busca en git (en el
 *      índice con `--staged`) y de lo que dice sólo se lee si declara FAIL. Lo que eso agrega avisa hasta
 *      STRICT_EVIDENCE_FROM y frena desde ese día; también la carpeta de corrida que, por la fecha en que entró en git,
 *      pide registro de autoría.
 *  2c. **Evidencia atada al cambio** — en el pedido, alguna evidencia de cierre tiene que valer para el código declarado
 *      que el pedido cambia, con la regla del freno local (`evidence-vs-commit.js`); y cada salida y captura que anota
 *      el registro de humos tiene que ser la que guarda git. Avisa hasta EVIDENCE_BOUND_FROM y frena desde ese día.
 *      Detecta una edición posterior o una evidencia anterior al código; no prueba que la evidencia sea verdadera.
 *   3. **Constancia de revisores** — una story que pasa a `done` tiene que tener una corrida del
 *      pipeline en el repo (`.advisors/pipeline-runs/<id>-…`). Es el ADVISORS-GATE del pre-commit,
 *      en su mitad verificable desde el servidor (la otra mitad vive en el `gates.log` local).
 *
 *   6. **Examen del revisor que cambia** — un cambio a `agents/<revisor>.md` trae el resultado del examen de ese revisor
 *      sobre ese archivo exacto, con puntaje igual o mayor que la línea de base (`controls-bench/reviewer-change-check.js`).
 *   7. **Constancias con su cuadro** (`constancia-sin-cuadro`) — cada línea nueva de una constancia que firma una persona
 *      (el catálogo de `lib/signed-record-approval.js`) trae el registro del cuadro con que el dueño la aprobó: su firma
 *      vale en ese archivo, su huella es la de esa línea y su aprobación no se usó antes en el historial de la base. El
 *      modo lo fija la biblioteca: en `aviso` la lista y pasa; en `freno` frena. Con `--staged` en el commit de un merge,
 *      lo que trae el otro padre (`MERGE_HEAD`) no cuenta como nuevo. La revisión de un pedido la corre además sola
 *      (`--only-signed-records`) en una pasada desde la base que ninguna constancia tapa.
 *   8. **Las pruebas del repo no cargan nada de la máquina ni del arnés** (`prueba-con-ruta-de-maquina`) — lo que el pedido
 *      agrega en sus archivos de prueba, con `check-test-machine-paths.js`: una prueba que carga un ayudante desde la carpeta
 *      del arnés pasa en la máquina del dev y en la CI del proyecto da «Cannot find module». Sólo en el servidor: en el
 *      commit lo corre el freno de commit global. Sin el control junto a este guion, en el repo del arnés o si git no
 *      contesta, no medido (con el porqué).
 *   9. **El modo de trabajo del pedido** (`modo-*`): fases, registro, línea y resumen en `lib/work-mode-gate.js`.
 *
 * Todos corren sin modelo, sin red y sin estado de sesión, pero no verifican lo mismo. Cada chequeo dice su nivel en la
 * salida y en `--json` (`verificacion`):
 *
 *   · LOS QUE VERIFICA EL SERVIDOR él mismo con el repo: el frontmatter legible (1), la evidencia atada al cambio y las
 *     huellas del registro de humos (2c), el índice de memoria (5), el examen del revisor que cambia (6, recalcula el
 *     puntaje) y las pruebas sin rutas de la máquina (8).
 *   · LOS QUE SÓLO MIRAN QUE EXISTA un archivo con el nombre esperado: la evidencia de cierre (2) y la constancia de
 *     revisores (3). Una evidencia que dice «hola» los pasa.
 *   · Los que leen un registro con forma válida de que algo corrió («ejecución registrada»): el registro de autoría (4),
 *     el de aprobaciones (4b) y el veredicto de la evidencia («no declara FAIL»). Que tenga forma válida no prueba que lo
 *     escribió el pipeline.
 *   · «No medido»: un chequeo que esta vez no se hizo (el examen sin su control junto a este guion, el índice local o
 *     que no se pudo comparar, la regla que no cargó, el chequeo que una exención perdona, la evidencia atada antes del
 *     commit o con el código en otro repo). Nunca va como verificado.
 *
 * El servidor no re-ejecuta nada: no compila, no corre pruebas, no levanta la app. Las exenciones se listan con su
 * razón, que se exige (`exencion-sin-razon`: avisa hasta EXEMPT_REASON_FROM y frena desde ese día), pero no se firman
 * acá: el portón no sabe quién las autorizó.
 *
 * ── ADOPCIÓN ────────────────────────────────────────────────────────────────────────────────────
 * Opt-in por repo: meter un paso nuevo en un pipeline de cliente
 * es decisión del dev, no de un script. El snippet de ADO está en `guides/ci-gate.md`. Dónde no está lo dice cada noche
 * el inventario de adopción (`scripts/nightly/gate-adoption/gate-adoption.js`).
 *
 * Uso:  node tycon-ci-gate.js [--repo <dir>] [--base <ref>] [--staged] [--only-signed-records] [--json] [--selftest]
 *                          [--pr-body <archivo>] [--summary <archivo>]
 *       `--only-signed-records` corre sólo la regla 7 y, de la 9, los registros de la base que el pedido cambia o borra (la
 *       pasada de la revisión que ninguna constancia tapa).
 *       `--pr-body` el texto del pedido, que la plantilla de cada plataforma trae aparte; `--summary` dónde escribir el
 *       modo en markdown para el resumen de la compilación (los dos, sólo con el modo en aviso o en freno).
 *       `--staged` mira lo que está por commitearse (para el `.githooks/pre-commit` del repo) en
 *       vez del diff contra una rama; mismo criterio, mismo mensaje, diez segundos antes.
 * Exit: 0 al día · 1 hay stories que no deberían haber llegado al servidor
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const { gitOrThrow } = require(path.join(__dirname, '..', 'lib', 'clean-git-env.js'));

function git(repo, args, opts) {
  return gitOrThrow(repo, args, { timeout: 20000, maxBuffer: 32 * 1024 * 1024, ...opts });
}

// 🔴 El criterio de "esto es una story" se IMPORTA del lint local, no se reescribe: un detector propio tomaría por
// story rota un reporte de medición que declara `story:` en el CUERPO, sin frontmatter.
// Dos detectores del mismo concepto son el drift de mañana.
const detector = require(path.join(__dirname, '..', 'lib', 'lint-story-frontmatter.js'));
// el catálogo de las constancias que llevan el cuadro del dueño, su verificación y el modo de la regla: la misma lista que
// usan los escritores, y la regla la carga de la base como el resto del código de este portón
const SRA = require(path.join(__dirname, '..', 'lib', 'signed-record-approval.js'));
// el modo de trabajo de cada pedido: la fase por fecha, la verificación del registro y lo que el modo perdona
const WMG = require(path.join(__dirname, '..', 'lib', 'work-mode-gate.js'));

// Las dos llaves que avisan (TYCON_REVIEW_A_DONE y TYCON_ROSTER_NAMES) vuelven a frenar con el mismo valor: `block`
// (como TYCON_ATDD_COMMIT_GATE=block).
const BLOCK = 'block';
/** ¿El valor de una llave dice «frená»? */
function llaveFrena(valor) {
  if (valor === undefined || valor === null) return false;
  return String(valor) === BLOCK;
}

/** Frontmatter de un texto, o null si no cierra. */
function frontmatter(txt) {
  if (!txt.startsWith('---')) return null;
  const fin = txt.indexOf('\n---', 3);
  return fin === -1 ? null : txt.slice(3, fin);
}

/** ¿Este texto DECLARA ser una story? (identidad declarada, criterio del lint local) */
function declaraSerStory(txt, rel) {
  const zona = detector.frontmatterZone(String(txt).slice(0, 8192));
  if (zona === null) return false;                                   // sin `---`: no es una story
  if (detector.NOT_A_STORY_NAME.test(path.basename(rel))) return false;  // plantillas y ejemplos
  return detector.DECLARES_STORY.test(zona);
}

/**
 * Escalar del frontmatter: el lector del descubridor de historias (`fmScalar`), el mismo del freno del commit, el lint y
 * el índice. Si esto lee distinto que ellos, una historia con `status: done   # nota` pasa por uno y no por el otro. Sin
 * el skill (el juez de la evidencia tampoco corre, y lo dice), queda la lectura vieja, sin el comentario de YAML.
 */
let lectorDelSkill;
/** Una biblioteca del skill del pipeline, desde la carpeta de skills que resuelve skills-dir.js; si no está, tira. */
function delSkill(nombre) {
  const skills = require(path.join(__dirname, '..', 'lib', 'skills-dir.js')).resolveSkillsDirs().skills;
  return require(path.join(skills, 'tycon-pipeline', 'scripts', 'lib', nombre));
}

function escalar(fm, clave) {
  if (lectorDelSkill === undefined) {
    let motivo = 'el skill no exporta fmScalar (¿un clon viejo?)';
    try {
      lectorDelSkill = delSkill('story-discovery.js').fmScalar || null;
    } catch (e) { lectorDelSkill = null; motivo = `no cargó (${(e && (e.code || e.message)) || e})`; }
    // lo dice una vez: con la lectura vieja, una historia con `status: done   # nota` no se revisa, y el «✅ ninguna
    // story pasa…» no lo diría
    if (!lectorDelSkill) process.stderr.write(`⚠️ portón: el lector del frontmatter del skill ${motivo}: leo el estado y el número con la regla vieja, que no saca el comentario de YAML. Decí dónde están las skills con TYCON_SKILLS_DIR.\n`);
  }
  if (lectorDelSkill) return lectorDelSkill(fm, clave);
  const m = String(fm).match(new RegExp(`^${clave}:\\s*["']?([^"'\\n]+?)["']?\\s*$`, 'm'));
  return m ? m[1].trim() : null;
}

const LISTOS = new Set(['review', 'done']);

// Los cuatro niveles de un chequeo (ver la cabecera). Van literales en `--json`.
const NIVELES = Object.freeze({
  ARCHIVO: 'archivo-presente',
  REGISTRO: 'ejecucion-registrada',
  SERVIDOR: 'verificado-por-el-servidor',
  NO_MEDIDO: 'no-medido',
});
const NIVEL_EN_PALABRAS = {
  'archivo-presente': 'archivo presente',
  'ejecucion-registrada': 'ejecución registrada',
  'verificado-por-el-servidor': 'verificado por el servidor',
  'no-medido': 'no medido',
};

// Una exención sin su razón entra avisando: hasta esta fecha avisa y deja pasar; desde esta fecha frena. Son dos semanas
// desde que el portón empieza a pedirla, para que cada repo complete las razones de sus historias cerradas. Ninguna
// variable de ambiente la mueve: la fecha se compara con el `hoy` que recibe `revisar`.
const EXEMPT_REASON_FROM = '2026-12-03';
const EXENCIONES = ['dod_runtime_exempt', 'advisors_exempt'];

// Lo que el portón empieza a reclamar al mirar git y el veredicto entra avisando, con la misma regla: hasta esta fecha
// avisa; desde ella frena. Son la evidencia que declara FAIL o no se pudo leer, la que está en el disco y no en git, y la
// carpeta de corrida que por su fecha en git pide registro de autoría. Lo que ya frenaba sigue frenando desde el primer
// día. Ninguna variable de ambiente la mueve.
const STRICT_EVIDENCE_FROM = '2026-12-07';

// La evidencia atada al cambio entra avisando, con la misma regla y su propia fecha: la evidencia de cierre anterior al
// código que el pedido cambia, el registro de humos que no coincide con sus salidas y capturas, y lo que no se pudo
// comparar. Ninguna variable de ambiente la mueve.
const EVIDENCE_BOUND_FROM = '2026-12-09';
const LO_QUE_NO_PRUEBA = 'Este chequeo detecta una edición posterior o una evidencia anterior al código; no prueba que la evidencia sea verdadera.';

/** La fecha UTC del día, `AAAA-MM-DD`. */
function hoyUtc() { return new Date().toISOString().slice(0, 10); }

/**
 * La razón de una exención (`<campo>_reason`), o null si falta, está vacía o es un nulo de YAML (`~`, `null`). `escalar`
 * es de una línea: con una razón en bloque (`|` o `>`) devolvería el indicador, que no es una razón. Acá se juntan las
 * líneas indentadas que siguen al indicador, o a la clave sin valor (una razón escrita en la línea de abajo).
 */
function razonDe(fm, campo) {
  const lineas = String(fm).split('\n');
  const clave = new RegExp(`^${campo}_reason\\s*:`);
  const i = lineas.findIndex((l) => clave.test(l));
  if (i === -1) return null;
  let valor = lineas[i].replace(clave, '').trim();
  // entre comillas, la razón es lo de adentro; sin comillas, un `#` después de un espacio empieza un comentario
  const entre = /^(["'])(.*)\1(\s+#.*)?$/.exec(valor);
  if (entre) return entre[2].trim() || null;
  valor = valor.replace(/(^|\s)#.*$/, '').trim();
  if (!valor && /^\s*#/.test(lineas[i].replace(clave, ''))) return null;
  if (!valor || /^[|>][+-]?\d*$/.test(valor)) {
    const bloque = [];
    for (let j = i + 1; j < lineas.length && (/^\s+\S/.test(lineas[j]) || !lineas[j].trim()); j++) {
      if (lineas[j].trim()) bloque.push(lineas[j].trim());
    }
    return bloque.length ? bloque.join(' ') : null;
  }
  return !/^(~|null|Null|NULL)$/.test(valor) ? valor : null;
}

/**
 * El nivel del examen de revisores: lo verifica el servidor si su control está junto a este guion y pudo comparar; si
 * no estaba, o no pudo comparar (`examen.error`), no se midió.
 */
function nivelDelExamen(controlPresente, examen) {
  return controlPresente && !(examen && examen.error) ? NIVELES.SERVIDOR : NIVELES.NO_MEDIDO;
}

/** El nivel de un chequeo que busca un archivo con la clave de la story: sin clave, o exento, no se buscó nada. */
function nivelDeBusqueda(exenta, clave) { return exenta || !clave ? NIVELES.NO_MEDIDO : NIVELES.ARCHIVO; }

// la razón la escribe quien abre el pedido: antes de imprimirla, que no pueda dar órdenes al registro (`##vso[…]`)
const textoDeAfuera = (t) => String(t).replace(/#{2,}/g, '#');

/**
 * El nivel del chequeo del índice de memoria, según lo que devolvió `revisarIndiceDeMemoria`: null si el diff no lo
 * toca (no se nombra), no medido si el índice es local o no se pudo comparar, y del servidor si se comparó.
 */
function nivelDelIndice(mem) {
  if (!mem) return null;
  if (mem.engram && mem.engram.estado === 'indice-local') return NIVELES.NO_MEDIDO;
  if ((mem.avisos || []).some((a) => a.regla === 'indice-de-memoria-no-comparable')) return NIVELES.NO_MEDIDO;
  return NIVELES.SERVIDOR;
}

// El árbol vacío de git. Con él se puede pedir un `diff --cached` en un repo que todavía no tiene
// ningún commit — ahí `HEAD` no existe y la forma corta falla.
const ARBOL_VACIO = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/**
 * Archivos `.md` que el diff toca: contra `base` en el servidor, contra HEAD (o sea, el ÍNDICE:
 * lo que está por commitearse) en el pre-commit.
 */
function mdDelDiff(repo, base, staged) {
  let salida = '';
  if (staged) {
    try { salida = git(repo, ['diff', '--cached', '--name-only']); }
    catch (_e) {
      try { salida = git(repo, ['diff', '--cached', '--name-only', ARBOL_VACIO]); }
      catch (_e2) { return { error: 'no pude leer lo que está por commitearse (`git diff --cached`)' }; }
    }
    return { files: salida.split('\n').filter((f) => f.endsWith('.md')) };
  }
  try { salida = git(repo, ['diff', '--name-only', `${base}...HEAD`]); }
  catch (_e) {
    try { salida = git(repo, ['diff', '--name-only', base, 'HEAD']); } catch (_e2) { return { error: `no pude comparar contra \`${base}\`` }; }
  }
  return { files: salida.split('\n').filter((f) => f.endsWith('.md')) };
}

// `ref` vacío NO es un descuido: `git show :ruta` es la versión del ÍNDICE, que es exactamente
// "lo que está por commitearse". Es lo que hace que el mismo motor sirva de los dos lados.
function contenidoEn(repo, ref, rel) {
  try { return git(repo, ['show', `${ref}:${rel}`]); } catch (_e) { return null; }
}

// 🔴 No todo `<id>-*` es evidencia de cierre: la matriz por AC (`-runtime-matrix.md`) lista los ACs INCLUIDOS los que
// no tienen evidencia, y el self-audit y el plan de prueba manual los escribe el agente libremente. El freno local los
// excluye (`findDodEvidence` de on-pre-commit.js); si este portón no lo hiciera, una copia de SÓLO la
// matriz —o un ledger suelto— lo pondría verde sin una corrida real detrás. Mismo criterio que el
// local: un `.md` con el prefijo de la story que no sea ninguno de esos tres.
// 🔴 Es una COPIA deliberada de `lib/closing-evidence.js` del skill: este portón corre
// en un agente sin las skills instaladas, así que no puede importarla. Las dos las compara
// `scripts/tests/closing-evidence-parity.test.js` en cada corrida — mismo mecanismo que cuida
// `validarRoster`. El medidor del tablero importa ESTA copia (mismo repo), así que son dos en total.
// El freno del commit suma por AC la UNIÓN de las tres fuentes que escribe la máquina (registro de
// pruebas de humo, gates E2E y firmas del dev; `coberturaDeLaUnion` en la canónica). Acá no se copia a propósito: este
// portón nunca miró criterio por criterio —pide que exista evidencia de cierre— y la validez de las dos primeras
// fuentes se confirma contra gates.log, que vive en la máquina y no en el agente. Lo que sí comparten las dos capas
// es esta lista, y con ella el registro (`-smoke-ledger.jsonl`) y el gate (`-e2e-gate-*.md`) ya cuentan como evidencia;
// el `-cierre.md`, si existe, también (es un `.md`).
const NO_ES_EVIDENCIA_DE_CIERRE = [/-self-audit(?:-iter\d+)?\.md$/, /-runtime-matrix\.md$/, /-manual-test-plan\.md$/];
// El ledger de smokes CUENTA: es el registro crudo de cada prueba
// que corrió, escrito por la máquina — más difícil de falsear que un informe. Motivo completo en
// la canónica del skill.
const ES_EVIDENCIA_ADEMAS = [/-smoke-ledger\.jsonl$/];
function esEvidenciaDeCierre(f) {
  const n = String(f || '');
  if (ES_EVIDENCIA_ADEMAS.some((re) => re.test(n))) return true;
  return n.endsWith('.md') && !NO_ES_EVIDENCIA_DE_CIERRE.some((re) => re.test(n));
}

// ¿La evidencia declara FAIL? Es una COPIA deliberada de `evidenciaDeclaraFail` de `lib/closing-evidence.js` del skill,
// por el mismo motivo que la de arriba: el portón corre sin las skills. La compara
// `scripts/tests/closing-evidence-parity.test.js`. Es lo único que el portón lee de lo que dice la evidencia: una que
// dice «hola» no declara FAIL.
function evidenciaDeclaraFail(content) {
  if (!content) return false;
  if (/(^|\n)[ \t]*(?:[-*][ \t]*)?(?:\*\*)?verdict(?:[ \t]+global)?(?:\*\*)?[ \t]*[:=][ \t]*(?:\*\*)?[ \t]*FAIL\b/i.test(content)) return true;
  if (/##[ \t]*verdict[ \t]+global[ \t]*(?:\r?\n)+[ \t]*(?:\*\*)?FAIL\b/i.test(content)) return true;
  return false;
}

/**
 * Lo que hay en git: el árbol que va a escribir el commit con `--staged`, `HEAD` sin él. `{ lista, submodulos }` o
 * `{ error }`: un git que falla no es «no hay». Con `--staged` se lista el árbol de `write-tree` y no `ls-files`: una
 * ruta anotada con `git add -N` está en el índice sin contenido y el commit no la lleva. `submodulos`: los del primer
 * nivel, donde también busca el disco; git del repo no lista lo que tienen adentro.
 */
function archivosEnGit(repo, staged) {
  try {
    const arbol = staged ? git(repo, ['write-tree']).trim() : 'HEAD';
    const lista = [];
    const submodulos = [];
    for (const e of git(repo, ['ls-tree', '-r', '-z', arbol]).split('\0')) {
      const m = /^\d+ (\w+) [0-9a-f]+\t(.+)$/s.exec(e);
      if (!m) continue;
      if (m[1] === 'blob') lista.push(m[2]);
      else if (m[1] === 'commit' && !m[2].includes('/')) submodulos.push(m[2]);
    }
    return { lista, submodulos };
  } catch (_e) {
    return { error: staged ? 'git no listó lo que está por commitearse' : 'git no listó lo que trae el commit' };
  }
}

/** ¿Algún submódulo del primer nivel trae en el disco lo de la clave? Ahí el portón no puede decir «no está en git». */
function enSubmodulo(repo, sub, prefijo, enGit) {
  return !!(enGit && enGit.submodulos) && enGit.submodulos.some((s) => {
    try {
      return fs.readdirSync(path.join(repo, s, '.advisors', sub)).some((f) => f.startsWith(prefijo) && (sub !== 'dod-runtime' || esEvidenciaDeCierre(f)));
    } catch (_e) { return false; }
  });
}

// `.advisors/<sub>/<nombre>[/<archivo>]`, en la raíz o un nivel más abajo (monorepos), como la búsqueda en el disco.
const EN_ADVISORS = /^(?:([^/]+)\/)?\.advisors\/(dod-runtime|pipeline-runs)\/([^/]+)(?:\/(.+))?$/;
function enAdvisors(rel) {
  const m = EN_ADVISORS.exec(rel);
  if (!m || (m[1] && (m[1].startsWith('.') || m[1] === 'node_modules'))) return null;
  return { sub: m[2], nombre: m[3], adentro: m[4] || null, carpeta: `${m[1] ? `${m[1]}/` : ''}.advisors/${m[2]}/${m[3]}` };
}

/** La evidencia de cierre de la clave que está en git: `[{ rel, nombre }]`. */
function evidenciaEnGit(lista, prefijo) {
  return lista.map((rel) => ({ rel, e: enAdvisors(rel) }))
    .filter(({ e }) => e && e.sub === 'dod-runtime' && !e.adentro && e.nombre.startsWith(prefijo) && esEvidenciaDeCierre(e.nombre))
    .map(({ rel, e }) => ({ rel, nombre: e.nombre }));
}

/** Las carpetas de corrida de la clave que tienen algún archivo en git: `[{ rel, nombre }]`. Git no guarda carpetas. */
function carpetasEnGit(lista, prefijo) {
  const clave = prefijo.slice(0, -1);
  const vistas = new Map();
  for (const rel of lista) {
    const e = enAdvisors(rel);
    if (!e || e.sub !== 'pipeline-runs' || !e.adentro) continue;
    if (e.nombre !== clave && !e.nombre.startsWith(prefijo)) continue;
    vistas.set(e.carpeta, { rel: e.carpeta, nombre: e.nombre });
  }
  return [...vistas.values()];
}

/** ¿El registro de humos tiene al menos una línea JSON con `exit` igual a 0? (`smoke-run.sh` lo escribe en cada línea) */
function registroConSalidaCero(texto) {
  return String(texto).split('\n').some((l) => {
    try { const j = JSON.parse(l); return !!j && typeof j === 'object' && j.exit === 0; } catch (_e) { return false; }
  });
}

/**
 * El veredicto de la evidencia de cierre en git: pasa si algún archivo no declara FAIL (un `.md`) o tiene una salida 0
 * (el registro de humos). Un archivo que git no devuelve, o que no es texto, no deja pasar: `no-leido` si ningún otro
 * pasa. `{ estado: 'pasa' | 'falla' | 'no-leido', ilegibles }`.
 */
function veredictoDeEvidencia(repo, ref, archivos) {
  let pasa = false;
  const ilegibles = [];
  for (const { rel, nombre } of archivos) {
    const txt = contenidoEn(repo, ref, rel);
    if (txt === null) { ilegibles.push(`${rel} (git no lo devolvió)`); continue; }
    if (txt.includes('\u0000')) { ilegibles.push(`${rel} (no es texto)`); continue; }
    if (ES_EVIDENCIA_ADEMAS.some((re) => re.test(nombre)) ? registroConSalidaCero(txt) : !evidenciaDeclaraFail(txt)) pasa = true;
  }
  return { estado: pasa ? 'pasa' : (ilegibles.length ? 'no-leido' : 'falla'), ilegibles };
}

/**
 * Cuándo entró una carpeta de corrida en la historia de `ref`: `{ nueva: true }` si no está ahí, `{ fecha: 'AAAA-MM-DD' }`
 * o `{ error }`. La fecha es la del primer commit que la agregó en `ref`: la de un commit del pedido no cuenta. En un clon
 * recortado git no falla, contesta la fecha del borde del recorte, así que se pregunta antes. `correr`: el ejecutor de git.
 */
function fechaDeCarpeta(repo, ref, rel, correr = git) {
  if (!ref) return { nueva: true };
  try {
    if (!correr(repo, ['--literal-pathspecs', 'ls-tree', '-d', '--name-only', ref, '--', rel]).trim()) return { nueva: true };
    const recortado = correr(repo, ['rev-parse', '--is-shallow-repository']).trim();
    if (recortado !== 'false') {
      return { error: recortado === 'true' ? 'el clon está recortado y git daría la fecha del borde del recorte' : 'git no dijo si el clon está recortado' };
    }
    const fechas = correr(repo, ['--literal-pathspecs', 'log', ref, '--diff-filter=A', '--format=%cs', '--', rel])
      .split('\n').map((l) => l.trim()).filter((l) => /^\d{4}-\d{2}-\d{2}$/.test(l));
    return fechas.length ? { fecha: fechas[fechas.length - 1] } : { error: 'git no dijo cuándo entró' };
  } catch (_e) {
    return { error: 'git no contestó' };
  }
}

const conGuiones = (aaaammdd) => `${aaaammdd.slice(0, 4)}-${aaaammdd.slice(4, 6)}-${aaaammdd.slice(6, 8)}`;

/**
 * El registro de autoría mirado por git: alcanza con un `review-roster.json` válido en git, en alguna carpeta de la clave.
 * Sin él, se exige por cada carpeta nueva en el pedido, con el nombre que traiga; por la que ya estaba y entró desde el
 * corte; por la que trae en el nombre una fecha desde el corte; y por la que no se pudo fechar. La que trae en el nombre
 * una fecha anterior al corte y entró después no se exige: es una contradicción que se avisa.
 */
function autoriaPorGit({ repo, refNuevo, refViejo, carpetas, fechar = fechaDeCarpeta }) {
  const valida = carpetas.some(({ rel }) => {
    const txt = contenidoEn(repo, refNuevo, `${rel}/review-roster.json`);
    if (txt === null) return false;
    try { return validarRoster(JSON.parse(txt), null).ok; } catch (_e) { return false; }
  });
  const exige = [];
  const contradictorias = [];
  if (valida) return { exige, contradictorias };
  for (const c of carpetas) {
    const m = c.nombre.match(/-(\d{8})(?:-?\d*)?$/);
    const sello = m ? m[1] : null;
    if (sello && sello >= CUTOFF_ROSTER) { exige.push({ ...c, motivo: `su nombre trae el ${conGuiones(sello)}, desde el corte` }); continue; }
    const f = fechar(repo, refViejo, c.rel);
    if (f.nueva) exige.push({ ...c, motivo: 'es nueva en este pedido' });
    else if (f.error) exige.push({ ...c, motivo: `no pude fechar la carpeta: ${f.error}` });
    else if (f.fecha.replace(/-/g, '') >= CUTOFF_ROSTER) {
      if (sello) contradictorias.push({ ...c, fechaNombre: conGuiones(sello), fechaGit: f.fecha });
      else exige.push({ ...c, motivo: `entró en git el ${f.fecha}, desde el corte` });
    }
  }
  return { exige, contradictorias };
}

// La CLAVE de la evidencia de cierre: con un número repetido en el repo, `<id>-*` es la
// evidencia de cualquiera de las stories que lo comparten — el portón le daría a una la de la otra. La calcula
// lib/evidence-key.js del skill tycon-pipeline, que se encuentra igual que el descubridor de stories del lint.
// Sin la biblioteca, el id de siempre y un aviso visible: el portón no deja de correr por esto.
let evidenceKeyLib = null;
let evidenceKeyFalta = null;
try {
  evidenceKeyLib = delSkill('evidence-key.js');
} catch (e) { evidenceKeyFalta = e.message; }

/** El prefijo de la evidencia de cierre: `<clave>-`, o null si la clave no se puede decidir (no hay evidencia). */
// La regla es la de `evidencePrefix` (lib/evidence-key.js), la misma que usa el freno del frontmatter: sin ruta, el número; con ruta y sin archivo, nada —no se sabe si el número se repite—; sin clave, nada. Lo
// propio del portón es sólo el aviso, y el respaldo si la biblioteca no está.
function prefijoDeEvidencia(storyId, storyPath) {
  if (!storyPath) return `${storyId}-`;
  if (!evidenceKeyLib || typeof evidenceKeyLib.evidencePrefix !== 'function') {
    // Sin la biblioteca, lo único que se puede sostener sin ella: una story que no está en disco no da nada por bueno.
    if (!fs.existsSync(storyPath)) {
      process.stderr.write(`⚠️  tycon-ci-gate: no encuentro la story ${storyPath} — sin ella no sé si el número ${storyId} se repite, así que no doy evidencia ni constancia por buenas.\n`);
      return null;
    }
    const falta = evidenceKeyLib ? 'está, pero es una versión vieja sin evidencePrefix: la copia de las skills quedó atrasada' : `no la encontré: ${evidenceKeyFalta}`;
    process.stderr.write(`⚠️  tycon-ci-gate: lib/evidence-key.js ${falta} — la evidencia de ${storyId} se busca por el número solo: en un número repetido puede ser de otra story.\n`);
    return `${storyId}-`;
  }
  const { prefix, error } = evidenceKeyLib.evidencePrefix(storyPath, storyId);
  // «No pude calcular la clave» no es «no hay evidencia»: el motivo se dice, para que nadie busque un archivo que falta.
  if (!prefix) process.stderr.write(`⚠️  tycon-ci-gate: ${error} — sin clave no doy evidencia ni constancia por buenas.\n`);
  return prefix;
}

/** ¿Hay evidencia de este tipo para esta story, en cualquier parte del repo? `storyPath`: ver prefijoDeEvidencia. */
// `prefijoYa` (opcional): el prefijo ya calculado por quien llama — `undefined` = calcularlo acá. Así `revisar` lo
// calcula UNA vez por story (recorrer el repo y avisar dos veces es costo y ruido).
function hayEvidencia(repo, sub, storyId, storyPath, prefijoYa) {
  const raiz = path.join(repo, '.advisors', sub);
  const dirs = [raiz];
  // Los monorepos guardan la evidencia por sub-proyecto: se mira un nivel más.
  try {
    for (const e of fs.readdirSync(repo, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      dirs.push(path.join(repo, e.name, '.advisors', sub));
    }
  } catch (_e) { /* raíz ilegible */ }
  // Las carpetas de corrida (`pipeline-runs`) van por la misma clave: con un número repetido,
  // `<id>-*` le daría a una story la constancia de revisores de otra.
  const prefijo = prefijoYa !== undefined ? prefijoYa : prefijoDeEvidencia(storyId, storyPath);
  if (!prefijo) return false;
  for (const d of dirs) {
    let entradas = [];
    try { entradas = fs.readdirSync(d); } catch (_e) { continue; }
    if (entradas.some((f) => f.startsWith(prefijo) && (sub !== 'dod-runtime' || esEvidenciaDeCierre(f)))) return true;
  }
  return false;
}

// ── Regla 4: registro de autoría (revisor ≠ autor) ─────────────────────────────────────────────
// El AI-Native SDLC Playbook pide un revisor con IA en el servidor. Acá la revisión ya ocurre
// ANTES del PR y con más contexto (la sesión implementa, ~28 advisors subagentes revisan) — lo que
// faltaba era que el rastro lo DIJERA, para poder exigirlo en vez de confiar. Lo escribe el hook
// `on-advisor-run.js` derivándolo del ledger de spawns reales: `review-roster.json` en el run dir.
//
// 🔴 Corte por fecha, MECÁNICO y sin config: el nombre del run dir trae su timestamp. Un run
// anterior al estreno de la pieza no puede tener roster — su ausencia AVISA. De ahí en adelante,
// la ausencia FRENA. Y un roster presente pero mentiroso o incoherente frena SIEMPRE, sin corte:
// dato malo es peor que dato ausente.
const CUTOFF_ROSTER = process.env.TYCON_ROSTER_CUTOFF || '20260831';

// Por la clave de la story, igual que la constancia: `storyPath` es la ruta de la story en el repo.
// Sin clave calculable no hay carpeta que dar por suya (prefijoDeEvidencia ya dijo el motivo).
function runDirsDeStory(repo, storyId, storyPath) {
  const pref = prefijoDeEvidencia(storyId, storyPath);
  if (!pref) return [];
  const clave = pref.slice(0, -1);
  // La lista es la de lib/approvals.js, la misma con que el cierre del pipeline busca las corridas. Sin la biblioteca,
  // la misma búsqueda acá, para que la regla 4 siga mirando el roster.
  let carpetas;
  if (approvalsLib && typeof approvalsLib.carpetasDeCorrida === 'function') {
    carpetas = approvalsLib.carpetasDeCorrida(repo, clave);
  } else {
    const bases = [path.join(repo, '.advisors', 'pipeline-runs')];
    try {
      for (const e of fs.readdirSync(repo, { withFileTypes: true })) {
        if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
        bases.push(path.join(repo, e.name, '.advisors', 'pipeline-runs'));
      }
    } catch (_e) { /* raíz ilegible */ }
    carpetas = [];
    for (const b of bases) {
      let entradas = [];
      try { entradas = fs.readdirSync(b); } catch (_e) { continue; }
      for (const n of entradas) if (n === clave || n.startsWith(`${clave}-`)) carpetas.push({ dir: path.join(b, n), nombre: n });
    }
  }
  // El sello de fecha del run dir tiene DOS formas en los repos reales: `1.1-AAAAMMDDhhmmss`
  // y `4.2-AAAAMMDD-hhmm` (fecha y hora separadas). Leer sólo la primera dejaría a la segunda
  // "sin fecha" — y sin fecha esto frenaría corridas viejas que no pueden tener el registro.
  return carpetas.map(({ dir, nombre }) => {
    const m = nombre.match(/-(\d{8})(?:-?\d*)?$/);
    return { dir, nombre, stamp: m ? m[1] : null };
  });
}

/** Advisors nombrados en los hallazgos del run — el cruce que SÍ se puede hacer server-side. */
function advisoresEnFindings(runDir) {
  const nombres = new Set();
  let raw;
  // Que FALTE es normal (una corrida puede no tener hallazgos) y se calla. Que esté ROTO apaga el
  // cruce entero sin que nadie se entere, y eso no es «está todo bien»: se dice por stderr.
  // Sigue sin frenar: un archivo ilegible no es una incoherencia probada.
  try { raw = fs.readFileSync(path.join(runDir, 'findings.json'), 'utf8'); } catch (_e) { return null; }
  // 🔴 Este aviso sale por el registro PÚBLICO de la corrida del portón, así que dice lo justo:
  // el nombre de la corrida, nunca la ruta absoluta del checkout (lleva el nombre del repo y del
  // cliente), y NUNCA el mensaje crudo del parser — en V8 ese mensaje arrastra el token que rompió
  // el parseo, o sea un pedazo real del archivo. Mismo criterio que `cierre-recortado` T10 le exige
  // a la constancia del cierre. El que necesita el detalle lo tiene en su máquina.
  const cual = `${path.basename(runDir)}/findings.json`;
  let data;
  try { data = JSON.parse(raw); } catch (_e) {
    console.error(`⚠️  ${cual} no se puede leer (JSON inválido): el cruce entre quién firmó los `
      + 'hallazgos y quién figura en el registro de revisores NO corrió.');
    return null;
  }
  // 🔴 El tercer camino: JSON válido pero con una forma que no
  // es ni una lista ni `{findings: [...]}`. Caería al `[]` mudo, o sea que el cruce se apagaría sin
  // que nadie se enterara — el mismo agujero que el JSON roto. Los tres casos son los mismos que en el freno local.
  let lista;
  if (Array.isArray(data)) lista = data;
  else if (Array.isArray(data && data.findings)) lista = data.findings;
  else {
    console.error(`⚠️  ${cual} no es una lista de hallazgos: el cruce entre quién firmó los `
      + 'hallazgos y quién figura en el registro de revisores NO corrió. No es «está todo bien».');
    return null;
  }
  const conTramo = new Map();
  for (const f of lista) {
    const a = f && (f.advisor || f.agent || f.source);
    if (typeof a !== 'string' || !a) continue;
    const clave = `${a}|${(f && f.tramo) || ''}`;
    if (!conTramo.has(clave)) conTramo.set(clave, f && f.tramo ? { advisor: a, tramo: f.tramo } : a);
    nombres.add(a);
  }
  return [...conTramo.values()];
}

function revisarAutoria(repo, storyId, storyPath) {
  const dirs = runDirsDeStory(repo, storyId, storyPath);
  if (!dirs.length) return []; // la regla 3 ya cubre "no hay ningún run dir"
  const hallazgos = [];
  // Alcanza con que UN run dir de la story traiga el registro válido (el re-loop puede dejar
  // varios; el bueno es el que tiene el roster).
  let algunoValido = false;
  let algunoPostCutoff = false;
  const problemasVistos = [];
  for (const { dir, nombre, stamp } of dirs) {
    // Sin fecha legible NO se reclama la ausencia: un repo con otra convención de nombres no puede
    // pagar por una regla que no existía cuando corrió. Lo que SÍ frena siempre es el dato
    // presente y malo, y eso no depende del sello.
    if (stamp && stamp >= CUTOFF_ROSTER) algunoPostCutoff = true;
    let roster = null;
    let ilegible = null;
    try {
      roster = JSON.parse(fs.readFileSync(path.join(dir, 'review-roster.json'), 'utf8'));
    } catch (e) {
      if (e && e.code !== 'ENOENT') ilegible = String(e.message).slice(0, 120);
    }
    if (ilegible) {
      // Presente y roto: frena siempre, haya corte o no.
      hallazgos.push({ regla: 'registro-de-autoria-invalido',
        mensaje: `\`${nombre}/review-roster.json\` no se puede leer (${ilegible}). Un registro ilegible no es un registro: regeneralo corriendo los revisores; la exención de los revisores (\`advisors_exempt: true\` con su razón) la decide la persona, con su firma sobre la historia.` });
      continue;
    }
    if (!roster) continue;
    const v = validarRoster(roster, advisoresEnFindings(dir));
    if (v.ok) { algunoValido = true; continue; }
    for (const p of v.problemas) problemasVistos.push({ ...p, nombre });
  }
  if (algunoValido) return hallazgos;
  // Ningún roster válido: o hay problemas concretos (frenan siempre), o falta el archivo.
  if (problemasVistos.length) {
    for (const p of problemasVistos) {
      hallazgos.push({ regla: p.regla, mensaje: `\`${p.nombre}/review-roster.json\`: ${p.detalle}`, ...(p.validado ? { validado: true } : {}) });
    }
    return hallazgos;
  }
  if (!algunoPostCutoff) return hallazgos; // run viejo: la ausencia no se le puede reclamar
  hallazgos.push({ regla: 'sin-registro-de-autoria',
    mensaje: `pasa a \`done\` y ningún \`.advisors/pipeline-runs/${prefijoDeEvidencia(storyId, storyPath)}*/\` trae \`review-roster.json\` (quién implementó y quiénes revisaron). Lo escribe solo el hook al cerrar la ronda de revisores; si esta story se cerró sin pipeline, la exención (\`advisors_exempt: true\` + su razón) la decide la persona, con su firma sobre la historia.` });
  return hallazgos;
}

// ── Regla 4b: el registro de aprobaciones ─────────────────────────────────────────
// Cada aprobación de una corrida queda en `approvals.jsonl`: manual (una persona con nombre) o automática (un agente o
// una regla). Lo escribe marker.js; la regla del tipo vive en lib/approvals.js del skill, que el portón carga igual que
// evidence-key (está en este mismo checkout). Frena SIEMPRE una aprobación de agente anotada como manual (dato malo).
// La ausencia frena sólo si la corrida DECLARA que la hizo un arnés que anota aprobaciones: su `review-roster.json`
// trae `registro_aprobaciones` (lo pone el hook al cerrar la ronda de revisores). Toda corrida así pasó por la
// aprobación del plan, así que se exige esa línea, no sólo el archivo. Sin la marca —un dev con el arnés de antes,
// cuyo portón en CI ya es el nuevo— la falta avisa y no frena: no hizo nada mal. Sin corte por fecha a propósito: la
// fecha no dice qué arnés corrió en la máquina.
let approvalsLib = null;
let approvalsFalta = null;
try {
  approvalsLib = delSkill('approvals.js');
} catch (e) { approvalsFalta = e.message; }

// La constancia del dueño de una exención, en el repo: un renglón de `.tycon/exemptions.jsonl` o un archivo de
// `.tycon/exemptions/` (T-515), con la historia y la exención. La anota el gancho del encabezado con la firma (lib/exemptions.js del skill); acá se lee con lo propio del
// portón, que corre también donde el skill no está. Un renglón ilegible no cuenta.
const CONSTANCIAS_DE_EXENCIONES = '.tycon/exemptions.jsonl';
// la historia y el archivo, las dos cosas: un número de historia se repite entre archivos
function tieneConstanciaDeExencion(texto, story, campo, archivo) {
  return String(texto || '').split('\n').some((l) => {
    try { const r = JSON.parse(l); return !!r && String(r.story) === String(story) && r.campo === campo && r.archivo === archivo; } catch (_e) { return false; }
  });
}
// Las constancias en `ref`: el archivo viejo y cada archivo de `.tycon/exemptions/`, donde va cada firma nueva (un
// archivo por firma, T-515). Lo mismo que lee lib/signed-record-folder.js del skill, que este portón no puede cargar.
// `ref` vacío es el índice (`--staged`): la carpeta se lista en el árbol de `write-tree`, porque `ls-tree` no acepta
// una referencia vacía y su error se leería como «no hay constancia».
const CARPETA_DE_EXENCIONES = '.tycon/exemptions';
function constanciasDeExencionesEn(repo, ref, { leer = (r) => contenidoEn(repo, ref, r), alFallar = () => {} } = {}) {
  let nombres = [];
  try {
    const arbol = ref || git(repo, ['write-tree']).trim();
    nombres = git(repo, ['ls-tree', '-z', '--full-tree', '--name-only', arbol, '--', `${CARPETA_DE_EXENCIONES}/`]).split('\0')
      .filter((r) => path.posix.dirname(r) === CARPETA_DE_EXENCIONES && /\.json$/i.test(r)).sort();
  } catch (_e) { nombres = []; alFallar(`las constancias de ${ref || 'el índice'}`); }
  const textos = [CONSTANCIAS_DE_EXENCIONES, ...nombres].map(leer).filter((t) => t);
  return textos.length ? textos.map((t) => (t.endsWith('\n') ? t : `${t}\n`)).join('') : null;
}
// (10) La llave del dev (decisión 341): lo que el pedido afloja con la configuración del repo, y quién lo decidió. No
// frena nunca: aflojar es potestad del dev, y el pedido lo dice. Con la constancia de su firma (`aflojar-el-repo`, que
// anota lib/exemptions.js del skill en la misma carpeta), «lo decidió el dev con su click» (o con su firma por otra vía
// de una persona, que se nombra); sin ella, «escrito fuera del asistente». Sacar lo que el repo sumaba no pide firma y se nombra igual. Qué afloja lo dice lib/config-lint.js del skill.
const CAMPO_DE_LA_LLAVE = 'aflojar-el-repo';
function revisarAflojados({ repo, base, staged }) {
  let CL;
  try {
    CL = delSkill('config-lint.js');
  } catch (e) { return { aflojados: [], aviso: `no pude cargar el lector de la configuración del repo (${e.message}): lo que el pedido afloja no se midió` }; }
  let de = staged ? 'HEAD' : base;
  let nombres = '';
  try {
    // con -z, git da cada ruta tal cual, separada por un cero: sin él, una ruta con letras fuera de ASCII sale entre comillas
    if (staged) nombres = git(repo, ['diff', '--cached', '--name-only', '-z']);
    else {
      try { de = git(repo, ['merge-base', base, 'HEAD']).trim() || base; } catch (_e) { de = base; }
      nombres = git(repo, ['diff', '--name-only', '-z', de, 'HEAD']);
    }
  } catch (_e) { return { aflojados: [], aviso: 'no pude leer el diff: lo que el pedido afloja no se midió' }; }
  const rels = nombres.split('\0').filter((f) => f && CL.esArchivoQueAfloja(f));
  if (!rels.length) return { aflojados: [] };
  const nuevo = staged ? '' : 'HEAD';
  // «no está» no es «no pude leerlo»: con git caído, el pedido dice que no se midió entero en vez de callar lo aflojado
  const fallas = [];
  const leer = (ref) => (rel) => {
    try { return git(repo, ['show', `${ref}:${rel}`]); } catch (_e) {
      let esta = true;
      try { esta = !!String(ref ? git(repo, ['ls-tree', '--name-only', ref, '--', rel]) : git(repo, ['ls-files', '--cached', '--', rel])).trim(); } catch (_e2) { /* no se sabe: cuenta como falla */ }
      if (esta) fallas.push(`${ref || 'el índice'}:${rel}`);
      return null;
    }
  };
  const alFallar = (que) => fallas.push(que);
  // sólo las constancias que trae este pedido, y sólo las del click del dev con su cuadro: una de antes no firma lo que
  // se suma ahora, y una escrita sin la persona no dice «lo decidió el dev»
  const deAntes = new Set(String(constanciasDeExencionesEn(repo, de, { leer: leer(de), alFallar }) || '').split('\n').filter(Boolean));
  const nuevas = String(constanciasDeExencionesEn(repo, nuevo, { leer: leer(nuevo), alFallar }) || '').split('\n').filter((l) => l && !deAntes.has(l));
  // como en revisarAprobaciones: un cuadro ya usado en la base, o el mismo en dos firmas del pedido, no cuenta
  const delPedido = new Map();
  for (const l of nuevas) {
    const c = (objetoDe(l) || {}).cuadro;
    if (c && typeof c === 'object' && typeof c.aprobacion === 'string') delPedido.set(c.aprobacion, [...(delPedido.get(c.aprobacion) || []), { firma: c.firma, aprobada_en: c.aprobada_en }]);
  }
  let enLaBase = new Set();
  try { enLaBase = aprobacionesDeLaBase(repo, historialDe({ repo, base, staged })).enLaBase || new Set(); } catch (_e) { alFallar('las aprobaciones de la base'); }
  const firmados = nuevas.flatMap((l) => {
    // un renglón que no es JSON no es una constancia; una verificación que se cae sí se avisa
    let o;
    try { o = JSON.parse(l); } catch (_e) { return []; }
    try {
      return o && o.campo === CAMPO_DE_LA_LLAVE && SRA.VIAS.includes(o.via)
        && SRA.verificar({ ruta: `${CARPETA_DE_EXENCIONES}/llave.json`, texto: l, aprobacionesDeLaBase: enLaBase, delPedido }).ok === true ? [o] : [];
    } catch (_e) {
      fallas.push('una constancia de la llave');
      return [];
    }
  });
  // cada valor que afloja (cada ítem de una lista) tiene que estar en una constancia del pedido de ese archivo y esa clave
  const firmadoEn = (rel, c) => String(c.valor).split(', ').every((v) => firmados.some((f) => f.archivo === rel && f.clave === c.clave && String(f.valor).split(', ').includes(v)));
  // lo que la organización pide siempre y el renglón apaga (decisión 354): lo anotó la constancia; sin ella, se mira acá
  let politica;
  const pideSiempre = () => {
    if (politica === undefined) {
      // sin ella el aflojado igual sale; lo que se pierde es la nota de lo que la organización pide siempre, y se avisa
      try { politica = CL.politicaDeLaOrganizacion(); } catch (_e) { politica = null; fallas.push('la política de la organización'); }
    }
    return politica === 'always' ? PIDE_SIEMPRE : null;
  };
  const aflojados = rels.flatMap((rel) => CL.cambiosDeControl({ archivo: rel, viejo: leer(de)(rel), nuevo: leer(nuevo)(rel) })
    .map((c) => {
      if (c.tipo !== 'afloja') return { ...c, archivo: rel, decidio: null };
      const firma = firmadoEn(rel, c) ? firmados.find((f) => f.archivo === rel && f.clave === c.clave) : null;
      // lo que la organización pide siempre es un valor fijo: el texto de la constancia no llega al pedido
      const deLaOrg = (firma && firma.de_la_organizacion === PIDE_SIEMPRE && PIDE_SIEMPRE) || (c.clave === 'deep_review' ? pideSiempre() : null);
      return { ...c, archivo: rel, decidio: firma ? firma.via : 'fuera-del-asistente', ...(deLaOrg ? { de_la_organizacion: deLaOrg } : {}) };
    }));
  return { aflojados, ...(fallas.length ? { aviso: `no pude leer ${fallas.join(', ')}: lo que el pedido afloja puede no estar entero` } : {}) };
}
const PIDE_SIEMPRE = 'deep_review.default: always';
// Un renglón por cambio, para la salida y el resumen del pedido; lo que viene del repo, en un renglón y sin marcas
// (en el resumen del pedido, en markdown: sin enlaces, menciones, tablas ni los separadores de este renglón; el guion
// bajo queda, que entre letras no cambia nada y es parte de los nombres de las claves)
// una dirección suelta tampoco se vuelve enlace: un espacio de ancho cero la corta
const unRenglon = (v) => String(v).replace(/[\r\n]+/g, ' ').replace(/[`<>]|::/g, '').replace(/[·—]/g, '-')
  .replace(/[[\]()|@#!~*\\]/g, '\\$&').replace(/:\/\//g, ':/\u200b/').replace(/\bwww\./gi, (w) => `${w.slice(0, 3)}\u200b.`)
  .slice(0, 200);
const renglonDeAflojado = (a) => (a.tipo === 'afloja'
  ? `· ${unRenglon(a.clave)}: ${unRenglon(a.valor)} — afloja ${a.control}${a.de_la_organizacion ? ` · apaga en este repo algo que la organización pide siempre (${a.de_la_organizacion})` : ''} · ${a.decidio === 'click' ? 'lo decidió el dev con su click' : SRA.VIAS.includes(a.decidio) ? `lo decidió el dev con su firma (${a.decidio})` : 'escrito fuera del asistente, sin firma'}`
  : `· ${unRenglon(a.clave)}: ${unRenglon(a.valor)} — saca lo que el repo sumaba (${a.control}) · vuelve a lo de fábrica, sin firma`);

// el `story:` como lo anota el gancho: sin comillas ni comentario
const idDeLaConstancia = (id) => String(id || '').replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, '');

// `ref`: la historia en la que se busca el rastro de una corrida anterior al control (la base del pedido).
// `cierre`: el pedido lleva la historia de review a done. La corrida de cierre no pasa por aprobar el plan: hereda el
// de una corrida anterior de la misma historia que lo tenga (lib/approvals.js → planHeredado); sin ninguna, frena igual.
function revisarAprobaciones(repo, storyId, storyPath, ref = 'origin/main', { cierre = false } = {}) {
  const hallazgos = [];
  const avisos = [];
  const resumen = { manual: 0, automatica: 0, sinNombrar: 0 };
  const dirs = runDirsDeStory(repo, storyId, storyPath);
  if (!dirs.length) return { hallazgos, avisos, resumen };
  // Sin la biblioteca el portón no puede juzgar el registro: falla cerrado, con el motivo.
  if (!approvalsLib) {
    hallazgos.push({ regla: 'registro-de-aprobaciones-sin-revisar',
      mensaje: `no pude cargar lib/approvals.js del skill tycon-pipeline (${approvalsFalta}): sin ella no sé si alguna aprobación de un agente figura como de una persona. No es «está bien»: es «no lo pude revisar».` });
    return { hallazgos, avisos, resumen };
  }
  for (const { dir, nombre } of dirs) {
    const reg = approvalsLib.leer(dir);
    let roster = null;
    try { roster = JSON.parse(fs.readFileSync(path.join(dir, 'review-roster.json'), 'utf8')); } catch (_e) { /* la regla 4 juzga el roster */ }
    const llegoARevisores = fs.existsSync(path.join(dir, 'review-roster.json'));
    // La regla es la de lib/approvals.js, la misma con que frena el cierre del pipeline; acá se arma el mensaje.
    const anterior = typeof approvalsLib.anteriorAlControl === 'function' && approvalsLib.anteriorAlControl(dir, nombre, ref);
    const sinPlan = !reg.existe || !reg.lineas.some((l) => l && l.que === 'plan');
    const heredado = cierre && sinPlan && typeof approvalsLib.planHeredado === 'function' ? approvalsLib.planHeredado(dirs, nombre) : null;
    const problemas = approvalsLib.problemasDelRegistro({ registro: reg, roster, anterior, heredado: heredado && heredado.nombre });
    const hay = (regla) => problemas.find((p) => p.regla === regla);
    if (heredado && llegoARevisores) {
      avisos.push({ regla: 'plan-heredado',
        mensaje: `\`${nombre}/\` es la ejecución de cierre y no aprobó el plan: hereda la aprobación de \`${heredado.nombre}/\`, una ejecución anterior de la misma historia. Avisa y no frena.` });
    }
    const invalido = hay('registro-de-aprobaciones-invalido');
    if (invalido) {
      hallazgos.push({ regla: invalido.regla,
        mensaje: `\`${nombre}/${approvalsLib.FILE}\` ${invalido.detalle}. Un registro ilegible no es un registro.` });
    }
    if (!reg.existe) {
      if (hay('sin-registro-de-aprobaciones')) {
        hallazgos.push({ regla: 'sin-registro-de-aprobaciones',
          mensaje: `\`${nombre}/\` llegó a los revisores y no trae \`${approvalsLib.FILE}\` (qué se aprobó, cuándo y si fue una persona o un agente). Lo escribe marker.js al aprobar el plan. Si está en disco y no en el commit, el \`.gitignore\` lo traga: falta \`!**/.advisors/pipeline-runs/*/approvals.jsonl\` (el arranque del pipeline la agrega). Si la story se cerró sin pipeline, la exención (\`advisors_exempt: true\` + su razón) la decide la persona, con su firma sobre la historia.` });
      } else if (llegoARevisores && !heredado) {
        avisos.push({ regla: 'sin-registro-de-aprobaciones',
          mensaje: `\`${nombre}/\` no trae \`${approvalsLib.FILE}\`, y la ejecución no tenía por qué dejarlo acá: su registro de revisores no declara que anote aprobaciones (un arnés anterior al registro de aprobaciones), o arrancó antes de que el registro llegara al repo de la story: no se sabe quién aprobó el plan. Avisa y no frena.` });
      }
      continue;
    }
    for (const l of reg.lineas) {
      for (const p of approvalsLib.validar(l)) {
        hallazgos.push({ regla: p.regla, mensaje: `\`${nombre}/${approvalsLib.FILE}\`: ${p.detalle}. La aprobación de un agente nunca cuenta como la de una persona: va \`automatica\`, con la delegación nombrada.` });
      }
    }
    const r = approvalsLib.resumir(reg.lineas);
    resumen.manual += r.manual; resumen.automatica += r.automatica; resumen.sinNombrar += r.sinNombrar;
    if (hay('sin-aprobacion-del-plan')) {
      hallazgos.push({ regla: 'sin-aprobacion-del-plan',
        mensaje: `\`${nombre}/${approvalsLib.FILE}\` existe pero no trae la aprobación del plan, y la ejecución llegó a los revisores: el plan se aprobó (marker.js no deja pasar sin eso) y no quedó anotado quién lo aprobó.` });
    }
  }
  return { hallazgos, avisos, resumen };
}

/**
 * Validación del roster. Es una COPIA deliberada de `lib/review-roster.js → validate` del skill:
 * el portón corre en un agente de CI que sólo hace checkout de este repo y del repo del producto,
 * sin las skills instaladas. La paridad entre las dos definiciones la cuida
 * `scripts/tests/roster-validate-parity.test.js`, que corre LAS DOS sobre los mismos casos y
 * compara veredicto y reglas — no la buena memoria de quien las edite.
 */
// Por PREFIJO, idéntico a `lib/review-roster.js`: las fuentes del propio pipeline se reconocen por su prefijo, y sin
// alguna de ellas un run real daría `roster-incoherente`.
const FUENTES_SINTETICAS = [
  /^mech-check$/, /^pipeline$/,
  /^adversarial-verify(\s|:|\(|-|$)/,   // `-fable`, `-opus`: variantes del mismo paso
  /^pase adversarial(\s|:|\(|-|$)/,     // el mismo paso 5b nombrado en castellano
  /^orquestador(\s|\(|$)/,
  /^runtime-matrix(\s|\(|$)/,
  /^e2e-runtime(\s|:|\(|-|$)/,          // el gate de E2E del step 7c: tampoco es un spawn
  /^ensayo runtime(\s|\(|$)/,
  /^test-gate(\s|\(|$)/,             // el portón de pruebas anota hallazgos y tampoco es un spawn
];

// 🔴 El nombre del revisor se escribe en DOS lados con dos criterios: el roster lo proyecta una máquina desde el
// ledger de spawns —`tycon-silent-failure-hunter`, pelado—, y el `advisor` de `findings.json` lo tipea el
// orquestador, que puede agregarle la vuelta o el modelo para que un humano lo lea:
// `tycon-silent-failure-hunter (iter 3)`. Comparados letra por letra, el segundo "no figura entre los revisores" y
// el portón frenaría un PR sano.
//
// ── POR QUÉ EL RECORTE SIGUE ACÁ ──────────────────────────────────────────
// `write-findings` valida el firmante contra los revisores de esa corrida y guarda el id pelado, con la anotación en
// campos propios (`iter`, `model`, `nota`). O sea que los hallazgos NUEVOS no traen paréntesis.
//
// Pero el portón no lee sólo hallazgos nuevos: hay hallazgos YA COMMITEADOS con la anotación pegada al nombre, y una
// máquina que no actualizó el skill los sigue escribiendo así. El recorte es la tolerancia del
// LECTOR mientras ese histórico exista; retirarlo volvería a marcar como ausentes a revisores
// que sí corrieron (lo fija `scripts/tests/roster-validate-parity.test.js`).
//
// Se retira cuando no queden corridas vivas con el formato viejo. Lo que NO se hace es sumar una
// regex por cada adorno nuevo.
//
// El paréntesis final es una anotación, nunca parte del id de un agente (son kebab-case, sin
// paréntesis). Se recorta sólo al final, así que no puede fusionar dos agentes distintos.
function nombreCanonico(nombre) {
  return String(nombre || '').replace(/\s*\([^()]*\)\s*$/, '').trim();
}

function validarRoster(roster, advisores) {
  const problemas = [];
  const add = (regla, detalle) => problemas.push({ regla, detalle });
  if (!roster || typeof roster !== 'object') {
    add('registro-de-autoria-invalido', 'no es un objeto JSON');
    return { ok: false, problemas };
  }
  if (roster.version !== 1) add('registro-de-autoria-invalido', `version ${JSON.stringify(roster.version)} desconocida`);
  const impl = roster.implementer;
  if (!impl || typeof impl !== 'object' || !impl.kind) add('registro-de-autoria-invalido', 'falta el bloque implementer');
  const revs = Array.isArray(roster.reviewers) ? roster.reviewers : null;
  if (!revs) {
    add('registro-de-autoria-invalido', 'reviewers no es una lista');
  } else if (!revs.length) {
    add('sin-revisores', 'no lista ningún revisor');
  } else {
    for (const r of revs) {
      if (!r || typeof r.agent !== 'string' || !r.agent) { add('registro-de-autoria-invalido', 'hay un revisor sin nombre'); continue; }
      if (r.kind === 'sesion-principal' || (impl && impl.session_id && r.session_id === impl.session_id && r.kind !== 'subagente')) {
        add('revisor-es-el-autor', `"${r.agent}" figura como revisor pero es la sesión que implementó`);
      }
    }
  }
  if (advisores && revs) {
    // ── Tramo contra tramo ────────────────────────────────────────────────────────
    // El roster cubre la RONDA DEL PASO 5 (arranca en el último `step5-start`) y `findings.json`
    // cubre toda la corrida. Un hallazgo del paso 1 —la validación de la story, antes de
    // implementar— caería siempre como "revisor ausente". Y la ventana del roster NO se puede ensanchar, porque ahí adentro
    // está `general-purpose`, que implementa. Por eso el roster lista aparte los agentes de los
    // pasos previos y cada hallazgo dice de qué tramo viene.
    const nombresDe = (lista) => {
      const out = new Set();
      for (const r of (Array.isArray(lista) ? lista : [])) {
        if (!r || !r.agent) continue;
        out.add(r.agent); out.add(nombreCanonico(r.agent));
      }
      return out;
    };
    const enRevision = nombresDe(revs);
    const enPrevios = nombresDe(roster.agentes_previos);
    for (const item of advisores) {
      // Texto pelado (la forma vieja, que sigue valiendo) o `{advisor, tramo}` (lo que escribe
      // `write-findings`). Sin tramo declarado se compara contra los dos.
      const a = (item && typeof item === 'object') ? item.advisor : item;
      const tramo = (item && typeof item === 'object') ? item.tramo : null;
      if (!a || typeof a !== 'string') continue;
      // Las fuentes que escribe el propio pipeline (`mech-check`, el pase adversarial) NUNCA son
      // un spawn y nunca van a estar en el roster: exigirles asiento frenaría casi toda story real
      // con hallazgos, y sin salida — agregarlas a mano dispara `roster-fabricado` en el
      // freno local.
      const canon = nombreCanonico(a);
      if (FUENTES_SINTETICAS.some((re) => re.test(a) || re.test(canon))) continue;
      const listas = tramo === 'previo' ? [enPrevios]
        : tramo === 'revision' ? [enRevision]
          : [enRevision, enPrevios];
      if (!listas.some((set) => set.has(a) || set.has(canon))) {
        // 🔴 `validado` = este hallazgo traía su `tramo`, y `tramo` lo escribe `write-findings`
        // SÓLO cuando pudo leer el registro y ubicar al firmante — o sea, cuando la validación de
        // verdad ocurrió al escribirlo. Un hallazgo así que igual no cuadra es una
        // incoherencia REAL y puede frenar. Uno sin `tramo` es del formato viejo, nadie lo validó,
        // y sigue avisando: frenar por el formato repetiría el frenón de un pull request sano.
        // Se enciende solo a medida que las corridas viejas dejan de cerrarse — sin día de corte y
        // sin que nadie tenga que acordarse de cerrar una ventana de medición.
        const p = { regla: 'roster-incoherente', detalle: tramo === 'previo'
          ? `"${a}" reportó hallazgos del tramo previo al paso de revisores y no figura entre los agentes de ese tramo`
          : `"${a}" reportó hallazgos pero no figura entre los revisores` };
        if (tramo) p.validado = true;
        problemas.push(p);
      }
    }
  }
  return { ok: problemas.length === 0, problemas };
}

// ¿Este diff toca la memoria de engram? Una sola pregunta a git, y si la respuesta es que no, el
// chequeo 5 no lee NADA: cero costo y cero ruido en el 99% de los pull requests.
//
// 🔴 `--no-renames`: esta lista DECIDE por ruta si el chequeo corre. Sin la opción git empareja
// un borrado con un alta y lista sólo la ruta nueva: el índice (o un chunk) movido a otra carpeta no aparecería como
// tocado, y el chequeo no correría. Con la opción, un archivo movido son dos líneas —la vieja y la nueva— y la vieja se
// ve. (`mdDelDiff`, arriba, no la lleva a propósito: lista los `.md` que hay que LEER, y el de la ruta vieja ya no está.)
function tocaEngram(repo, base, staged) {
  let salida = '';
  if (staged) {
    try { salida = git(repo, ['diff', '--cached', '--name-only', '--no-renames']); }
    catch (_e) {
      try { salida = git(repo, ['diff', '--cached', '--name-only', '--no-renames', ARBOL_VACIO]); }
      catch (_e2) { return { error: 'no pude leer lo que está por commitearse (`git diff --cached`)' }; }
    }
  } else {
    try { salida = git(repo, ['diff', '--name-only', '--no-renames', `${base}...HEAD`]); }
    catch (_e) {
      try { salida = git(repo, ['diff', '--name-only', '--no-renames', base, 'HEAD']); } catch (_e2) { return { error: `no pude comparar contra \`${base}\`` }; }
    }
  }
  return { toca: salida.split('\n').some((f) => f === '.engram/manifest.json' || f.startsWith('.engram/chunks/')) };
}

// ── Chequeo 5: el índice de memoria declara sus archivos ────────────────
// El criterio es el MISMO que usan el freno del commit y el aviso diario: `scripts/lib/
// manifest-engram.js`. Este control existe porque es lo único que ve los commits hechos FUERA del
// asistente —la web de Azure, otra máquina, un hook salteado—, que son justo los que el freno del
// commit no puede tocar. Misma asimetría que allá: lo que este pull request ROMPE frena; lo que ya
// venía roto, y lo que no se pudo comparar, avisan.
function revisarIndiceDeMemoria(repo, base, staged) {
  const t = tocaEngram(repo, base, staged);
  if (t.error) return { avisos: [{ archivo: '.engram/manifest.json', regla: 'indice-de-memoria-no-comparable', mensaje: `no pude comparar el índice de memoria: ${t.error}` }] };
  if (!t.toca) return null;                                    // el diff no lo toca: no se lee nada

  let criterio;
  try { criterio = require(path.join(__dirname, '..', 'lib', 'manifest-engram.js')); }
  catch (e) { return { avisos: [{ archivo: '.engram/manifest.json', regla: 'indice-de-memoria-no-comparable', mensaje: `no pude comparar el índice de memoria: falta el criterio (${e.message})` }] }; }

  // En «índice local» el índice no está en el árbol: no hay nada que comparar, y se dice.
  const modo = criterio.modoDelIndice ? criterio.modoDelIndice(repo) : { modo: null, problema: null };
  if (modo.problema) return { avisos: [{ archivo: '.engram/manifest.json', regla: 'indice-de-memoria-no-comparable', mensaje: `no pude comparar el índice de memoria: ${modo.problema}` }] };
  if (modo.modo === 'local') return { engram: { estado: 'indice-local', motivo: 'índice local: no viaja por git' } };

  // 🔴 «Lo de antes» es la BASE DE MERGE, no la punta de `--base`.
  // `tocaEngram` y `mdDelDiff` ya usan `base...HEAD` (tres puntos = desde donde se separó la rama);
  // cruzar contra la punta de main sería otra noción de «antes» en el mismo control, y frenaría pull
  // requests que no rompieron nada: alcanza con que main repare el índice DESPUÉS del fork para
  // que sus entradas nuevas aparezcan como «perdidas» en una rama que nunca las tuvo.
  let referencia = staged ? 'HEAD' : base;
  if (!staged) {
    // 🔴 Si la base de merge no se puede calcular (clon shallow, historias sin ancestro común) NO se
    // cae en silencio a la punta: eso reabriría el mismo bug. Se dice y no se frena.
    try { referencia = git(repo, ['merge-base', base, 'HEAD']).trim(); }
    catch (e) {
      const motivo = String((e && e.stderr) || (e && e.message) || e).trim().split('\n')[0];
      return { avisos: [{ archivo: '.engram/manifest.json', regla: 'indice-de-memoria-no-comparable', mensaje: `no pude comparar el índice de memoria: sin base de merge entre \`${base}\` y HEAD (${motivo})` }] };
    }
    if (!referencia) return { avisos: [{ archivo: '.engram/manifest.json', regla: 'indice-de-memoria-no-comparable', mensaje: `no pude comparar el índice de memoria: \`git merge-base ${base} HEAD\` no devolvió nada` }] };
  }
  const r = criterio.cruzar(repo, { arbol: staged ? '' : 'HEAD', contra: referencia });
  if (r.estado === 'no-medido') {
    return { engram: r, avisos: [{ archivo: '.engram/manifest.json', regla: 'indice-de-memoria-no-comparable', mensaje: `no pude comparar el índice de memoria: ${r.motivo}` }] };
  }
  if (!r.contra.legible) {
    // Nunca se frena un pull request por lo que no se pudo comparar — ni se lo da por bueno.
    return { engram: r, avisos: [{ archivo: '.engram/manifest.json', regla: 'indice-de-memoria-no-comparable', mensaje: `no pude comparar el índice de memoria contra \`${r.contra.ref}\`: ${r.contra.motivo}` }] };
  }
  const arreglo = 'node scripts/lib/manifest-engram.js repair --apply';
  if (r.huerfanosNuevos.length) {
    const detalle = [];
    if (r.perdidas.length) detalle.push(`entradas que \`${r.contra.ref}\` declara y este cambio ya no: ${r.perdidas.join(', ')}`);
    if (r.chunksSinEntrada.length) detalle.push(`archivos de memoria nuevos sin entrada: ${r.chunksSinEntrada.join(', ')}`);
    return {
      engram: r,
      hallazgos: [{
        archivo: '.engram/manifest.json',
        regla: 'indice-de-memoria-perdio-entradas',
        mensaje: `${detalle.join(' · ')}. Esa memoria queda en el repo y ninguna otra máquina la importa — y no da error. Reparación: \`${arreglo}\`.`,
      }],
    };
  }
  if (r.estado === 'deriva') {
    const detalle = [];
    if (r.huerfanosHeredados.length) detalle.push(`archivos sin entrada (de antes): ${r.huerfanosHeredados.join(', ')}`);
    if (r.fantasmas.length) detalle.push(`entradas cuyo archivo no está: ${r.fantasmas.join(', ')}`);
    if (r.duplicados.length) detalle.push(`entradas repetidas: ${r.duplicados.join(', ')}`);
    return { engram: r, avisos: [{ archivo: '.engram/manifest.json', regla: 'indice-de-memoria-en-deriva', mensaje: `${detalle.join(' · ')}. Este cambio no lo empeora. Reparación: \`${arreglo}\`.` }] };
  }
  return { engram: r };
}

// `hoy` (`AAAA-MM-DD`): contra él se comparan las fechas de corte escritas en el código. Por defecto, la fecha UTC del día.
// ── La evidencia atada al cambio ────────────────────────────────────────────────────────────────
// Que la evidencia exista y no declare FAIL no dice de qué código es. Acá se mira con git: si el código declarado que el
// pedido cambia es posterior a toda la evidencia de cierre, y si el registro de humos coincide con las salidas y
// capturas que anota. La regla de la primera es la del freno local (`evidence-vs-commit.js` del skill), buscada como
// `evidence-key.js`: si no carga, no se compara y se dice. La segunda no la necesita.

/** Las bibliotecas del skill que usa la evidencia atada, o `{ error }`. */
function reglaDelJuez() {
  try {
    return { juez: delSkill('evidence-vs-commit.js'), declarados: delSkill('test-scope.js'), codigo: delSkill('code-files.js'), historias: delSkill('story-discovery.js') };
  } catch (e) {
    return { error: String((e && e.code) || (e && e.message) || e).split('\n')[0] };
  }
}

// La ruta real, o la misma si no existe: el juez compara la historia con su catálogo por la ruta real.
const realOTal = (p) => { try { return fs.realpathSync(p); } catch (_e) { return p; } };

/** Todos los archivos que cambia el pedido, `Set` o `{ error }`. */
function archivosDelPedido(repo, base) {
  try { return new Set(git(repo, ['diff', '--name-only', `${base}...HEAD`]).split('\n').filter(Boolean)); } catch (_e) {
    try { return new Set(git(repo, ['diff', '--name-only', base, 'HEAD']).split('\n').filter(Boolean)); } catch (_e2) { return { error: `no pude comparar contra \`${base}\`` }; }
  }
}

/**
 * La punta del pedido, si HEAD es la fusión que arma el servidor (su primer padre es la rama destino, o un commit de ella)
 * y el segundo no está en la rama destino: lo que la rama destino trae en esa fusión no es del pedido. Si no, null: el
 * pedido es HEAD.
 */
function puntaDelPedido(repo, base) {
  try {
    const padres = git(repo, ['rev-list', '--parents', '-n', '1', 'HEAD']).trim().split(' ').slice(1);
    if (padres.length !== 2) return null;
    const esDeLaBase = (c) => { try { git(repo, ['merge-base', '--is-ancestor', c, base]); return true; } catch (_e) { return false; } };
    return esDeLaBase(padres[0]) && !esDeLaBase(padres[1]) ? padres[1] : null;
  } catch (_e) { return null; }
}

/**
 * Un ejecutor de git que pregunta por `punta` donde el juez pregunta por HEAD: el juez compara siempre contra HEAD, y en
 * la fusión del servidor HEAD trae también lo de la rama destino. `symbolic-ref` queda como está: pregunta por la rama.
 */
const aLaPunta = (correr, punta) => (carpeta, args, env) => correr(carpeta, args[0] === 'symbolic-ref' ? args
  : args.map((a) => (a === 'HEAD' ? punta : a.replace(/^HEAD:/, `${punta}:`).replace(/\.\.HEAD$/, `..${punta}`))), env);

/**
 * La evidencia de cierre en git que puede atar el cambio: cada `.md` que no declara FAIL, por su última versión (se
 * reescribe con el mismo nombre), y cada línea del registro de humos con `ts` y salida 0, con su texto, porque el juez
 * busca el commit que la agregó. Una evidencia que falla no ata nada, aunque sea posterior al código.
 */
function evidenciasParaJuzgar({ repo, dodEnGit, punta, correr }) {
  const out = [];
  for (const { rel, nombre } of dodEnGit) {
    const ruta = path.join(repo, rel);
    const txt = contenidoEn(repo, punta, rel);
    if (txt === null || txt.includes('\u0000')) continue;
    if (!ES_EVIDENCIA_ADEMAS.some((re) => re.test(nombre))) {
      if (evidenciaDeclaraFail(txt)) continue;
      const u = correr(repo, ['--literal-pathspecs', 'log', '-1', '--format=%H %ct', punta, '--', rel]);
      const [commit, hora] = u.codigo === 0 ? u.salida.trim().split(' ') : [];
      out.push({ rel, ruta, md: true, commit: commit || null, tsMs: Number(hora) * 1000 });
      continue;
    }
    for (const crudo of txt.split('\n')) {
      const linea = crudo.replace(/\r$/, '');
      let j;
      try { j = JSON.parse(linea); } catch (_e) { continue; }
      if (j && typeof j === 'object' && typeof j.ts === 'string' && j.exit === 0) out.push({ rel, ruta, linea, tsMs: Date.parse(j.ts) });
    }
  }
  return out;
}

/**
 * Un `.md` por su última versión: vale para `rel` si el archivo es igual en el commit que la escribió y en la punta del
 * pedido (la regla 4 del juez, que lo juzgaría por su primera versión). La ruta va literal: con corchetes no es un patrón.
 * Devuelve lo mismo que `vigencia`.
 */
function vigenciaDelMd({ correr, repo, punta, ev, rel }) {
  if (!ev.commit) return { cuenta: false, motivo: 'sin-respuesta' };
  const d = correr(repo, ['--literal-pathspecs', 'diff-tree', '--quiet', '-r', ev.commit, punta, '--', rel]);
  if (d.codigo === 0) return { cuenta: true };
  if (d.codigo !== 1) return { cuenta: false, motivo: 'sin-respuesta' };
  const u = correr(repo, ['--literal-pathspecs', 'log', '-1', '--format=%h', punta, '--', rel]);
  return { cuenta: false, motivo: 'cambio-posterior', commit: u.codigo === 0 ? u.salida.trim() || null : null };
}

/**
 * ¿Alguna evidencia vale para todo el código declarado que el pedido cambia? `{ vale }` con la que vale; `{ duda }` si
 * ninguna vale y alguna no se pudo comparar (git no contestó: no es «vieja»); si no, `{ vieja }` con los archivos de la
 * más nueva y por qué no vale. La fecha del disco no se mira (el checkout la pone): decide git.
 */
function juzgarEvidencia({ juez, correr, repo, punta, tocados, evidencias, enPalabras }) {
  let vieja = null;
  let duda = null;
  // la más nueva primero: es la que más probablemente vale, y si ninguna vale es la que nombra el aviso
  for (const ev of [...evidencias].sort((a, b) => (b.tsMs || 0) - (a.tsMs || 0))) {
    const contra = [];
    let sinRespuesta = false;
    for (const rel of tocados) {
      const r = ev.md ? vigenciaDelMd({ correr, repo, punta, ev, rel })
        : juez.vigencia({ archivo: path.join(repo, rel), mtimeMs: Infinity, evidencia: { ruta: ev.ruta, tsMs: ev.tsMs, linea: ev.linea } });
      if (r.cuenta) continue;
      if (r.motivo === 'sin-respuesta' || r.motivo === 'sin-hora') { sinRespuesta = true; duda = duda || `${ev.rel}: ${enPalabras(r)}`; break; }
      contra.push(`\`${rel}\` (${enPalabras(r)})`);
    }
    if (!sinRespuesta && !contra.length) return { vale: ev };
    if (!sinRespuesta && !vieja) vieja = { ev, contra };
  }
  return duda ? { duda } : { vieja };
}

/**
 * La ruta declarada como la guarda git en este repo, o null si no está: sin `./`, con barras normales y, si no está tal
 * cual, con otra caja si hay una sola que coincide.
 */
function rutaEnEsteRepo(declarada, enGit, porCaja) {
  const r = String(declarada).replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/(\.\/)+/g, '/');
  if (enGit.has(r)) return r;
  const otras = porCaja.get(r.toLowerCase());
  return otras && otras.length === 1 ? otras[0] : null;
}

/** El sha256 de lo que guarda git en `ref:rel`, o null. La salida se compara sin los `\r` de fin de línea, como la matriz. */
function huellaEnGit(repo, ref, rel, binario) {
  let bytes;
  try { bytes = gitOrThrow(repo, ['show', `${ref}:${rel}`], { timeout: 20000, maxBuffer: 64 * 1024 * 1024, binary: true }); } catch (_e) { return null; }
  return crypto.createHash('sha256').update(binario ? bytes : bytes.toString('utf8').replace(/\r\n/g, '\n')).digest('hex');
}

/**
 * Las huellas del registro de humos: cada salida y captura que anota una línea `v:2`, recalculada sobre lo que guarda git
 * al lado del registro. Las líneas sin `v:2` (formato viejo, o que no se leen) se saltean y se cuentan.
 * `{ registros, v2, salteadas, malas }`.
 */
function huellasDelRegistro(repo, ref, dodEnGit) {
  const registros = dodEnGit.filter(({ nombre }) => ES_EVIDENCIA_ADEMAS.some((re) => re.test(nombre)));
  let v2 = 0;
  let salteadas = 0;
  const malas = [];
  for (const { rel } of registros) {
    const carpeta = path.posix.dirname(rel);
    for (const linea of String(contenidoEn(repo, ref, rel) || '').split('\n')) {
      if (!linea.trim()) continue;
      let j;
      try { j = JSON.parse(linea); } catch (_e) { salteadas += 1; continue; }
      if (!j || typeof j !== 'object' || j.v !== 2) { salteadas += 1; continue; }
      v2 += 1;
      for (const [campo, huella, binario] of [['output', 'output_sha', false], ['capture', 'capture_sha', true]]) {
        if (j[campo] == null && j[huella] == null) continue;
        const sub = typeof j[campo] === 'string' ? j[campo] : '';
        if (!sub || path.posix.isAbsolute(sub) || sub.split(/[\\/]/).includes('..')) { malas.push(`\`${rel}\` anota en \`${campo}\` una ruta que no es de su carpeta`); continue; }
        const real = huellaEnGit(repo, ref, `${carpeta}/${sub}`, binario);
        if (real === null) malas.push(`\`${carpeta}/${sub}\` no está en git`);
        else if (real !== j[huella]) malas.push(`\`${carpeta}/${sub}\` no es lo que anotó el humo`);
      }
    }
  }
  return { registros: registros.length, v2, salteadas, malas };
}

// ── (7) las constancias nuevas corresponden a un cuadro que aprobó el dueño ───────────────────────────────────────────
const REGLA_DEL_CUADRO = 'constancia-sin-cuadro';
const NO_SE_MIRARON = 'no se pudo leer la base: las constancias no se miraron';
const QUE_HACER = 'Una constancia nueva lleva el registro del cuadro con que el dueño la aprobó, y lo escribe el comando de la firma: una línea escrita a mano o por otro camino no lo trae. Repetí la firma con el cuadro.';
// Las rutas del catálogo de `signed-record-approval.js` como las busca git en el historial, sin distinguir mayúsculas
// como el catálogo. Una prueba compara las dos listas sobre un repo con una ruta de cada entrada.
const RUTAS_DEL_CATALOGO = Object.freeze([
  ':(glob,icase).github/control-changes/*.json',
  ':(glob,icase).tycon/control-changes/*.json',
  ':(icase).github/control-changes.jsonl',
  ':(icase).tycon/control-changes.jsonl',
  ':(icase).tycon/exemptions.jsonl',
  ':(glob,icase).tycon/exemptions/*.json',
  ':(icase).tycon/runtime-waivers.jsonl',
  ':(glob,icase).tycon/runtime-waivers/*.json',
  ':(glob,icase)**/.advisors/pipeline-runs/*/approvals.jsonl',
  // los registros del modo de trabajo: el catálogo los cuenta sólo con el portón del modo en aviso o en freno; su
  // historial sirve igual para ver una aprobación ya usada
  ':(glob,icase).tycon/work-mode-choices/*.json',
]);
// el renglón que nombra una aprobación, como lo busca `git grep` en el árbol de la base
const RENGLON_CON_APROBACION = '"aprobacion"[[:space:]]*:[[:space:]]*"[0-9a-f]{64}"';

const esCommit = (repo, ref) => { try { git(repo, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]); return true; } catch (_e) { return false; } };
const mergeBase = (repo, a, b) => { try { return git(repo, ['merge-base', a, b]).trim() || null; } catch (_e) { return null; } };
const renglones = (t) => String(t).split('\n').map((l) => l.replace(/\r$/, ''));
const objetoDe = (t) => { try { const o = JSON.parse(String(t)); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch (_e) { return null; } };

/**
 * Los otros padres del commit que está por hacerse, si es el de un merge (`MERGE_HEAD`, uno por renglón): lo que trae
 * cada uno ya es una constancia de otra rama, no de este commit. Fuera de un merge, o si git no contesta, ninguno.
 */
function otrosPadres(repo) {
  try {
    const f = path.resolve(repo, git(repo, ['rev-parse', '--git-path', 'MERGE_HEAD']).trim());
    if (!fs.existsSync(f)) return [];
    return fs.readFileSync(f, 'utf8').split('\n').map((l) => l.trim()).filter((c) => /^[0-9a-f]{40,64}$/.test(c) && esCommit(repo, c));
  } catch (_e) { return []; }
}

/** Los archivos del catálogo que cambian entre `viejo` y la punta (el índice con `staged`): `[{ estado, ruta }]`. */
function cambiosDelCatalogo(repo, viejo, staged, fase) {
  const args = staged
    ? ['diff', '--cached', '--name-status', '--no-renames', '-z', viejo || ARBOL_VACIO]
    : ['diff', '--name-status', '--no-renames', '-z', viejo, 'HEAD'];
  const partes = git(repo, args).split('\0');
  const out = [];
  for (let i = 0; i + 1 < partes.length; i += 2) if (SRA.entradaDe(partes[i + 1], { fase })) out.push({ estado: partes[i].charAt(0), ruta: partes[i + 1] });
  return out;
}

/** Las constancias que la regla mira en `ref` (cada línea, o el archivo entero en una carpeta): una ruta por cada una. */
function constanciasEn(repo, ref, fase) {
  let rutas;
  try { rutas = git(repo, ['ls-tree', '-r', '-z', '--name-only', ref]).split('\0').filter((r) => r && SRA.entradaDe(r, { fase })); } catch (_e) { return []; }
  const out = [];
  for (const ruta of rutas) {
    const texto = contenidoEn(repo, ref, ruta);
    if (texto === null) continue;
    const partes = SRA.entradaDe(ruta, { fase }).entero ? [texto] : renglones(texto).filter((l) => l.trim());
    for (const t of partes) if (!SRA.verificar({ ruta, texto: t, fase }).fuera) out.push(ruta);
  }
  return out;
}

/**
 * Las aprobaciones ya usadas en `historial` (la base): las de las líneas que su historial agregó o sacó en los archivos
 * del catálogo, y las de su árbol. `{ enLaBase, error }`; `error` si git no leyó el historial.
 */
function aprobacionesDeLaBase(repo, historial) {
  const enLaBase = new Set();
  if (!historial) return { enLaBase, error: null };
  try {
    const largo = { timeout: 120000, maxBuffer: 256 * 1024 * 1024 };
    for (const a of SRA.aprobacionesEnTexto(git(repo, ['log', '-p', '--no-renames', '--no-ext-diff', '--no-textconv', '--format=', historial, '--', ...RUTAS_DEL_CATALOGO], largo))) enLaBase.add(a);
    let presentes = '';
    try { presentes = git(repo, ['grep', '-h', '-E', '-e', RENGLON_CON_APROBACION, historial, '--', ...RUTAS_DEL_CATALOGO], largo); } catch (e) { if (e.status !== 1) throw e; }
    for (const a of SRA.aprobacionesEnTexto(presentes)) enLaBase.add(a);
  } catch (e) { return { enLaBase, error: (e && e.message) || 'git no leyó el historial de la base' }; }
  return { enLaBase, error: null };
}
/** El historial donde se buscan las aprobaciones ya usadas: la base del pedido, o antes del commit donde salió la rama. */
function historialDe({ repo, base, staged }) {
  if (!staged) return esCommit(repo, base) ? base : null;
  // antes del commit: desde donde salió la rama, con el mismo criterio que los registros del modo
  return WMG.baseDelCommit(repo);
}

/**
 * Las líneas nuevas del catálogo y si corresponden a un cuadro. En el pedido, lo nuevo es lo que la punta trae y el
 * ancestro común con la base no; con `--staged`, lo que está por commitearse. En un `.jsonl` es nueva cada línea que no
 * está antes, por su texto y contando las copias; en un `.json` de carpeta, el archivo agregado o cambiado, salvo el
 * movido tal cual (el mismo objeto sin `cuadro` que el pedido saca de otra ruta). Las líneas que se sacan no se miran:
 * borrar una constancia lo frena run-base-controls.sh. Según el modo de la biblioteca, lo que no corresponde va a los
 * avisos o a los hallazgos.
 */
function revisarConstancias({ repo, base, staged, fase }) {
  const hallazgos = [];
  const avisos = [];
  const verificacion = [];
  const enAviso = SRA.modo() === 'aviso';
  // el nombre del archivo y lo que dice la constancia los escribe quien abre el pedido: sin saltos de línea ni órdenes
  // de la plataforma (WMG.seguro) antes de imprimirlos
  const decir = (archivo, mensaje, extra) => (enAviso ? avisos : hallazgos).push({ archivo: WMG.seguro(archivo), regla: REGLA_DEL_CUADRO,
    mensaje: WMG.seguro(`${mensaje}${enAviso ? ' Hoy avisa; con la regla en freno, frena.' : ''}`), ...(extra || {}) });
  const nivel = (n, detalle) => verificacion.push({ story: null, chequeo: 'constancias-con-cuadro', nivel: n, detalle });
  const fin = () => ({ hallazgos, avisos, verificacion });
  const lista = (rutas) => [...new Set(rutas)].join(', ');

  // lo de antes, lo nuevo y el historial donde se buscan las aprobaciones ya usadas
  let viejo; let nuevo; let historial;
  // al cerrar a mano un merge, lo que trae el otro padre (main) está antes que este commit: no cuenta como nuevo
  let padres = [];
  if (staged) {
    nuevo = '';
    viejo = esCommit(repo, 'HEAD') ? 'HEAD' : null;
    padres = viejo ? otrosPadres(repo) : [];
    // antes del commit, el historial llega hasta donde la rama salió de la principal: una aprobación de un commit
    // anterior de la misma rama es del mismo pedido, y la mira el portón del pedido
    historial = viejo && esCommit(repo, 'origin/main') ? (mergeBase(repo, 'origin/main', 'HEAD') || viejo) : viejo;
  } else {
    nuevo = 'HEAD';
    if (!esCommit(repo, base)) {
      // sin la base no hay diff: toda constancia que trae la punta cuenta como nueva
      const todas = constanciasEn(repo, 'HEAD', fase);
      if (todas.length) {
        decir(lista(todas), `${NO_SE_MIRARON}: \`${textoDeAfuera(base)}\` no es un commit de este repo, y sin la base las ${todas.length} constancia(s) de la punta cuentan como nuevas.`);
        nivel(NIVELES.NO_MEDIDO, 'sin la base');
      }
      return fin();
    }
    viejo = mergeBase(repo, base, 'HEAD') || base;
    historial = base;
  }

  let cambios;
  try { cambios = cambiosDelCatalogo(repo, viejo, staged, fase); } catch (_e) {
    decir('(constancias)', `${NO_SE_MIRARON}: git no listó lo que cambia el pedido.`);
    nivel(NIVELES.NO_MEDIDO, 'git no contestó');
    return fin();
  }
  if (!cambios.length) return fin();

  // las constancias de carpeta que el pedido saca: un archivo agregado con el mismo objeto es un movimiento
  const sacadas = new Map();
  for (const c of cambios) {
    if (c.estado !== 'D' || !SRA.entradaDe(c.ruta, { fase }).entero) continue;
    const o = objetoDe(contenidoEn(repo, viejo, c.ruta));
    if (o) { const h = SRA.huella(o); sacadas.set(h, (sacadas.get(h) || 0) + 1); }
  }
  const nuevas = [];
  for (const c of cambios) {
    if (c.estado === 'D') continue;
    const texto = contenidoEn(repo, nuevo, c.ruta);
    if (texto === null) continue;
    if (SRA.entradaDe(c.ruta, { fase }).entero) {
      if (padres.some((p) => contenidoEn(repo, p, c.ruta) === texto)) continue;
      const o = c.estado === 'A' ? objetoDe(texto) : null;
      const h = o && SRA.huella(o);
      if (h && sacadas.get(h)) { sacadas.set(h, sacadas.get(h) - 1); continue; }
      nuevas.push({ ruta: c.ruta, texto, linea: null });
      continue;
    }
    // las líneas de antes, contando las copias: en un merge, las de cada padre, con la cuenta mayor de cada línea
    const antes = new Map();
    const previos = [viejo && c.estado !== 'A' ? contenidoEn(repo, viejo, c.ruta) : null, ...padres.map((p) => contenidoEn(repo, p, c.ruta))];
    for (const previo of previos) {
      const cuenta = new Map();
      for (const l of renglones(previo || '')) if (l.trim()) cuenta.set(l, (cuenta.get(l) || 0) + 1);
      for (const [l, n] of cuenta) if (n > (antes.get(l) || 0)) antes.set(l, n);
    }
    renglones(texto).forEach((l, i) => {
      if (!l.trim()) return;
      const n = antes.get(l) || 0;
      if (n) antes.set(l, n - 1);
      else nuevas.push({ ruta: c.ruta, texto: l, linea: i + 1 });
    });
  }
  // las que llevan cuadro: las automáticas de una ejecución no
  const miradas = nuevas.filter((n) => !SRA.verificar({ ruta: n.ruta, texto: n.texto, fase }).fuera);
  if (!miradas.length) return fin();

  // por aprobación, las firmas y horas de las líneas nuevas: las de una misma acción comparten el id
  const delPedido = new Map();
  for (const n of nuevas) {
    const c = (objetoDe(n.texto) || {}).cuadro;
    if (c && typeof c === 'object' && typeof c.aprobacion === 'string') {
      delPedido.set(c.aprobacion, [...(delPedido.get(c.aprobacion) || []), { firma: c.firma, aprobada_en: c.aprobada_en }]);
    }
  }
  // las aprobaciones ya usadas: las de las líneas que el historial de la base agregó o sacó, y las del árbol de la base
  // (una línea que sólo trajo la resolución de un merge no está en ningún parche). Una vez para todas las rutas
  const usadas = aprobacionesDeLaBase(repo, historial);
  const enLaBase = usadas.enLaBase;
  const sinHistorial = Boolean(usadas.error);
  let superficial = false;
  try { superficial = git(repo, ['rev-parse', '--is-shallow-repository']).trim() === 'true'; } catch (_e) { superficial = false; }
  if (superficial || sinHistorial) {
    decir(lista(miradas.map((n) => n.ruta)), `${NO_SE_MIRARON}: ${superficial
      ? 'el clon es superficial, y sin el historial entero no se ve una aprobación repetida. La CI tiene que traer el historial completo (en GitHub, `fetch-depth: 0`).'
      : 'git no leyó el historial de la base, y sin él no se ve una aprobación repetida.'}`);
  }
  for (const n of miradas) {
    const v = SRA.verificar({ ruta: n.ruta, texto: n.texto, aprobacionesDeLaBase: enLaBase, delPedido, fase });
    if (v.ok) continue;
    const cual = n.linea ? `la línea ${n.linea}` : 'el archivo';
    const muestra = objetoDe(n.texto) ? '' : ` (${JSON.stringify(textoDeAfuera(n.texto.slice(0, 80)))})`;
    decir(n.ruta, `${cual}${muestra}: ${v.motivo}. ${QUE_HACER}`, n.linea ? { linea: n.linea } : null);
  }
  nivel(superficial || sinHistorial ? NIVELES.NO_MEDIDO : NIVELES.REGISTRO,
    `${miradas.length} ${miradas.length === 1 ? 'constancia nueva' : 'constancias nuevas'}, en ${enAviso ? 'aviso' : 'freno'}`);
  return fin();
}

// ── La mudanza de historias de otro repo ──────────────────────────────────────────────────────────────────────────
// Un producto pasa historias ya cerradas de un repo a otro, con su texto y su evidencia. En el destino aparecen nuevas
// en `done`, y sin esto el portón les pediría firmas y registros que ya tuvieron en el origen. El pedido de la mudanza
// trae un manifiesto (`.tycon/story-moves/<nombre>.json`, lo arma `scripts/tools/story-move-manifest.js` comparando con
// el commit de origen) con el repo y el commit de origen y la huella de cada archivo. El servidor de destino no ve el
// origen: lo que da valor al manifiesto es que el dueño del código aprueba ese pedido en la plataforma, y ésa es la
// única firma de la mudanza. El portón sólo comprueba que lo que llega es lo que el manifiesto dice, y nada más:
//   · cuenta sólo el manifiesto que este mismo pedido agrega; uno que ya estaba en la base no acepta nada nuevo;
//   · cada archivo que nombra es nuevo en el repo (ni estaba ni es un renombre) y tiene esa huella; si no, frena y no
//     acepta ninguno (`mudanza-no-coincide`); un manifiesto que no se lee también frena (`mudanza-ilegible`);
//   · una historia cuenta como mudada si el manifiesto la nombra, su número no estaba en el repo y toda la evidencia
//     de su clave que el pedido agrega o cambia también está en el manifiesto. Si no, vuelve a sus reglas de siempre,
//     con un aviso que dice por qué (`mudanza-no-aplica`).
// Una historia mudada no es una transición: el portón no le revisa evidencia, exenciones ni revisores, y lo dice.
// la regla de la mudanza es la misma que usa el lint de historias del commit: vive en scripts/lib/story-move.js, con el git
// del portón; scripts/lib/rule-places.json frena otra copia de ella
const SM = require(path.join(__dirname, '..', 'lib', 'story-move.js'));
// y la lectura en bytes que ella pide (`encoding: 'buffer'`) se traduce a la de la función única de git
const gitDe = (repo) => (args, { encoding, ...opts } = {}) => git(repo, args, { ...opts, binary: encoding === 'buffer' });

/** Desde cuándo frena el modo de trabajo en este repo, para los avisos. */
function desdeCuando(repo) {
  const d = require('../lib/modes-launch.js').dateOf(repo);
  return d ? `desde el ${d}` : 'desde la fecha de salida';
}

function revisar({ repo, base, staged, hoy = hoyUtc(), juezGit, modeGate, prBody = null, deAfuera = false }) {
  const hallazgos = [];
  const avisos = [];
  const revisadas = [];
  const aprobaciones = [];
  const verificacion = [];
  const exenciones = [];
  // (9) la fase del portón del modo: la de la fecha de su grupo (modes-launch.js), o la que pasan las pruebas
  const fase = WMG.faseDelPorton({ modeGate, repo, hoy });
  // (7) se mira antes que las historias: con la base ilegible, lo que dice sale igual junto al error
  const cuadros = revisarConstancias({ repo, base, staged, fase });
  const { files, error } = mdDelDiff(repo, base, staged);
  if (error) {
    return { error, hallazgos: cuadros.hallazgos, revisadas, verificacion: cuadros.verificacion, exenciones,
      ...(cuadros.avisos.length ? { avisos: cuadros.avisos } : {}) };
  }

  // Qué es "lo nuevo" y qué es "lo de antes" depende de dónde corre el portón. En el servidor lo
  // nuevo ya es un commit (HEAD) y lo de antes es la rama destino del pull request. En el
  // pre-commit lo nuevo todavía está en el índice y lo de antes es el último commit. El criterio
  // —qué frena y qué no— es EL MISMO: lo único que cambia es contra qué se compara.
  const refNuevo = staged ? '' : 'HEAD';
  const refViejo = staged ? 'HEAD' : base;
  // Lo que hay en git, una vez por corrida y sólo si alguna historia lo pide. Sin `HEAD` (el primer commit) no hay
  // referencia vieja: toda carpeta es nueva.
  let enGit;
  const listaDeGit = () => (enGit !== undefined ? enGit : (enGit = archivosEnGit(repo, staged)));
  let hayCabeza;
  const refDeAntes = () => {
    if (!staged) return refViejo;
    if (hayCabeza === undefined) { try { git(repo, ['rev-parse', '--verify', '-q', 'HEAD']); hayCabeza = true; } catch (_e) { hayCabeza = false; } }
    return hayCabeza ? refViejo : null;
  };
  // Los renombres del diff (nuevo → origen), una vez y sólo si una historia los pide
  let renombres;
  const origenDelRenombre = (rel) => {
    if (renombres === undefined) {
      renombres = new Map();
      const de = refDeAntes();
      try {
        const out = de ? git(repo, ['diff', '-M', '--name-status', '--diff-filter=R', ...(staged ? ['--cached', de] : [de, 'HEAD'])]) : '';
        for (const l of String(out).split('\n')) { const p = l.split('\t'); if (p.length === 3 && /^R/.test(p[0])) renombres.set(p[2], p[1]); }
      } catch (_e) { /* sin renombres que leer: lo de antes es lo de la misma ruta */ }
    }
    return renombres.get(rel) || null;
  };
  // La mudanza de historias de otro repo: los manifiestos que este pedido agrega, una vez por corrida. Lo de antes es el
  // ancestro común con la base, como en las constancias: lo que trae la rama destino no es de este pedido
  const mudanzas = [];
  const mud = SM.mudanzasDelPedido({ git: gitDe(repo), viejo: staged ? refDeAntes() : (mergeBase(repo, base, 'HEAD') || base), refNuevo, staged });
  hallazgos.push(...mud.hallazgos);
  let numerosDeAntes;
  /** La historia `rel` cuenta como mudada: `{ origen, manifiesto }`, o `{ noAplica }` con el porqué, o null. */
  const mudanzaDe = (rel, id) => {
    const entrada = mud.aceptados.get(rel);
    if (!entrada) return null;
    // lo de antes y, en el pedido, también la punta de la base: un número que entró a la base después de abrir la rama
    if (numerosDeAntes === undefined) numerosDeAntes = SM.numerosEn(gitDe(repo), staged ? [refDeAntes()] : [mergeBase(repo, base, 'HEAD'), base]);
    if (numerosDeAntes === null) return { noAplica: 'no pude leer qué historias había antes en el repo' };
    if (numerosDeAntes.has(SM.numeroComparable(id))) return { noAplica: `la historia ${id} ya estaba en el repo` };
    const pref = prefijoDeEvidencia(id, path.join(repo, rel));
    if (!pref) return { noAplica: 'no pude calcular la clave de su evidencia' };
    const clave = pref.slice(0, -1);
    const otra = [...mud.cambios].filter(([r, l]) => {
      if (l === 'D') return false;
      const e = enAdvisors(r);
      return e && (e.nombre.startsWith(pref) || (e.sub === 'pipeline-runs' && e.nombre === clave)) && !mud.aceptados.has(r);
    }).map(([r]) => r);
    if (otra.length) return { noAplica: `el pedido trae evidencia suya que el manifiesto no nombra: ${otra.slice(0, 5).map((r) => `\`${WMG.seguro(r)}\``).join(', ')}${otra.length > 5 ? ` y ${otra.length - 5} más` : ''}` };
    return entrada;
  };
  // Para la evidencia atada, una vez por corrida y sólo si alguna historia lo pide: lo que cambia el pedido y la regla
  // del juez. `juezGit` es el git del juez (lo inyectan las pruebas).
  let delPedido;
  const cambiosDelPedido = () => (delPedido !== undefined ? delPedido : (delPedido = archivosDelPedido(repo, base)));
  let regla;
  const reglaCargada = () => (regla !== undefined ? regla : (regla = reglaDelJuez()));

  for (const rel of files) {
    const nuevo = contenidoEn(repo, refNuevo, rel);
    if (nuevo === null) continue;                       // borrado en este diff
    const fmNuevo = frontmatter(nuevo);
    // La identidad de una story es `story:`, en todo el arnés (`declaresStoryIdentity`). Leer también `storyId:` le
    // daría a una story controles acá y no en el pipeline.
    const idBruto = fmNuevo && escalar(fmNuevo, 'story');

    // (1) frontmatter que no cierra en un archivo que DECLARA ser una story: silencio, no error.
    if (fmNuevo === null && declaraSerStory(nuevo, rel)) {
      hallazgos.push({ archivo: rel, regla: 'frontmatter-roto',
        mensaje: 'declara `story:` y su frontmatter NO cierra con `---`. Las tools del arnés no dan error con esto: saltean la story en silencio, y desaparece del validator, del backfill y de los gates.' });
      continue;
    }
    if (!idBruto) {                                     // no es una story
      // …pero si se parece a una en review/done, se dice: que nadie crea que pasó por los controles. Sólo se mira si
      // la clave ESTÁ, nunca se toma su valor como número de story. Tres caminos al silencio, los tres cerrados:
      // pasar a review/done; renombrar `story:` a `storyId:` sin tocar el estado —la story
      // deja de estar bajo control y nadie se entera—; y un frontmatter roto, que no deja leer nada.
      const cabeza = fmNuevo !== null ? fmNuevo : (nuevo.startsWith('---') ? nuevo.split('\n').slice(0, 60).join('\n') : null);
      const est = cabeza ? String(escalar(cabeza, 'status') || '').toLowerCase() : '';
      if (cabeza && /^storyId:\s*\S/m.test(cabeza) && LISTOS.has(est)) {
        const v = contenidoEn(repo, refViejo, rel);
        const fv = v === null ? null : frontmatter(v);
        const estViejo = fv ? String(escalar(fv, 'status') || '').toLowerCase() : '';
        const eraStory = !!(fv && escalar(fv, 'story'));
        if (fmNuevo === null || eraStory || estViejo !== est) {
          const como = fmNuevo === null ? `está en \`${est}\`, su frontmatter NO cierra con \`---\``
            : eraStory ? `está en \`${est}\` y su \`story:\` pasó a llamarse \`storyId:\``
            : `pasa a \`${est}\``;
          avisos.push({ archivo: rel, regla: 'storyid-sin-story',
            mensaje: `${como} y declara \`storyId:\` y no \`story:\`: para el arnés no es una story, así que el portón no le revisó evidencia ni revisores. Si es una story, la clave es \`story:\`.` });
        }
      }
      continue;
    }
    // Una historia mudada de otro repo, idéntica a lo que dice el manifiesto que aprobó el dueño del código: ya estaba,
    // en el origen. No es una transición ni una exención nueva, y la salida lo dice
    const movida = mudanzaDe(rel, idBruto);
    if (movida && movida.noAplica) {
      avisos.push({ archivo: rel, story: idBruto, regla: 'mudanza-no-aplica', mensaje: `el manifiesto de la mudanza la nombra, pero no cuenta como mudada: ${movida.noAplica}. Se revisa con las reglas de siempre.` });
    } else if (movida) {
      mudanzas.push({ story: idBruto, archivo: rel, origen: movida.origen, manifiesto: movida.manifiesto });
      verificacion.push({ story: idBruto, archivo: rel, chequeo: 'mudanza', nivel: NIVELES.REGISTRO,
        detalle: `idéntica al manifiesto ${movida.manifiesto} (${movida.origen.repo} @ ${movida.origen.commit.slice(0, 12)}); la vale la aprobación del pedido` });
      continue;
    }
    // Una exención que el diff agrega a una historia, como la lee este portón (`<campo>: true` en el frontmatter), trae la
    // constancia del dueño en el repo, en cualquier estado: no sólo al pasar a review o done, que puede llegar en otro
    // pedido con la exención ya en la base. Lo de antes y el archivo de constancias se leen sólo si hay una exención
    // Lo de antes es el archivo de origen si la historia se renombró, y cuenta sólo si era la misma historia (`story:`)
    const exentaAhora = EXENCIONES.filter((c) => new RegExp(`^${c}:\\s*true\\b`, 'm').test(fmNuevo));
    if (exentaAhora.length) {
      const origen = origenDelRenombre(rel);
      const antes = contenidoEn(repo, refDeAntes(), rel) ?? (origen ? contenidoEn(repo, refDeAntes(), origen) : null);
      const fmAntes = (antes !== null && frontmatter(antes)) || '';
      const eraEsta = !!fmAntes && idDeLaConstancia(escalar(fmAntes, 'story')) === idDeLaConstancia(idBruto);
      const nuevas = exentaAhora.filter((c) => !(eraEsta && new RegExp(`^${c}:\\s*true\\b`, 'm').test(fmAntes)));
      const constancias = nuevas.length ? constanciasDeExencionesEn(repo, refNuevo) : null;
      const faltan = nuevas.filter((c) => !tieneConstanciaDeExencion(constancias, idDeLaConstancia(idBruto), c, rel));
      if (faltan.length) {
        hallazgos.push({ archivo: rel, story: idBruto, regla: 'exencion-sin-constancia',
          mensaje: `agrega ${faltan.map((c) => `\`${c}\``).join(' y ')} y \`${CONSTANCIAS_DE_EXENCIONES}\` no trae su constancia para la historia ${idBruto}. Eximir una historia lo decide la persona: con su firma de la exención sobre la historia, el arnés anota la constancia al escribirla, y se commitea con ella.` });
      }
    }

    const estadoNuevo = String(escalar(fmNuevo, 'status') || '').toLowerCase();
    if (!LISTOS.has(estadoNuevo)) continue;

    const viejo = contenidoEn(repo, refViejo, rel);
    const fmViejo = viejo === null ? null : frontmatter(viejo);
    const estadoViejo = fmViejo ? String(escalar(fmViejo, 'status') || '').toLowerCase() : '';
    if (estadoViejo === estadoNuevo) continue;          // ya estaba así: no es una transición

    revisadas.push({ archivo: rel, story: idBruto, de: estadoViejo || '(nueva)', a: estadoNuevo });

    // 🔴 `review → done` en el pre-commit AVISA, no frena: la decisión de avisar primero, medir, y recién
    // después frenar vive en el hook del skill y en esta copia, corrida por git en `--staged`. Si esta copia
    // frenara la misma transición diez segundos después del aviso, el aviso sería inerte y la medición
    // nunca se acumularía. Misma llave que el skill: TYCON_REVIEW_A_DONE=block. En el pull request
    // (sin `--staged`) frena.
    const soloAviso = staged && estadoViejo === 'review' && estadoNuevo === 'done'
      && !llaveFrena(process.env.TYCON_REVIEW_A_DONE);
    const destino = soloAviso ? avisos : hallazgos;

    // La clave de la story, UNA vez: la usan la evidencia de cierre y la constancia de revisores.
    // Perezosa: sólo se recorre el repo si alguna de las dos reglas la necesita.
    let prefStory;
    const prefijoDeLaStory = () => (prefStory !== undefined ? prefStory : (prefStory = prefijoDeEvidencia(idBruto, path.join(repo, rel))));
    // con el archivo: dos historias pueden declarar el mismo número
    const nivel = (chequeo, n, detalle) => verificacion.push({ story: idBruto, archivo: rel, chequeo, nivel: n, ...(detalle ? { detalle } : {}) });
    // Lo que entra con una fecha de corte: antes de la fecha avisa; desde ella va por `destino` (así `review → done` en el
    // pre-commit sigue avisando). `cuando` es la frase que lo dice en el mensaje.
    const porFecha = (fecha) => {
      const desde = hoy >= fecha;
      const canal = desde ? destino : avisos;
      const cuando = !desde ? `Avisa hasta el ${fecha} y frena desde ese día`
        : canal === hallazgos ? 'Frena'
          : `Desde el ${fecha} en el pedido frena; acá (\`review → done\` antes del commit) avisa`;
      return { canal, cuando, antes: !desde };
    };
    const estricto = (regla, mensaje) => {
      const { canal, cuando, antes } = porFecha(STRICT_EVIDENCE_FROM);
      canal.push({ archivo: rel, story: idBruto, regla, mensaje: `${mensaje} ${cuando}.`, ...(antes ? { porFecha: true } : {}) });
    };
    const noEstaEnGit = (que, falla) => (falla
      ? `no pude buscar ${que} en git (${falla}); en el disco está`
      : `${que} está en el disco y no en ${staged ? 'lo que se va a commitear' : 'el commit'}: el servidor no la va a ver. Puede faltar un \`git add\`, o el \`.gitignore\` la deja afuera (la guía del portón dice qué tiene que dejar pasar)`);

    // (1) su frontmatter se leyó: lo verificó el servidor
    nivel('frontmatter-legible', NIVELES.SERVIDOR);

    // Las exenciones, con su razón. Sin razón: avisa hasta EXEMPT_REASON_FROM y frena desde ese día (por `destino`, así
    // `review → done` en el pre-commit sigue avisando).
    for (const campo of EXENCIONES) {
      if (!new RegExp(`^${campo}:\\s*true\\b`, 'm').test(fmNuevo)) continue;
      const razon = razonDe(fmNuevo, campo);
      exenciones.push({ story: idBruto, archivo: rel, campo, razon });
      if (razon) continue;
      const { canal, cuando } = porFecha(EXEMPT_REASON_FROM);
      canal.push({ archivo: rel, story: idBruto, regla: 'exencion-sin-razon',
        mensaje: `declara \`${campo}: true\` sin \`${campo}_reason\`. La exención apaga un chequeo del portón: su razón va escrita en la story, que es lo único que el servidor puede mostrar (no sabe quién la autorizó). ${cuando}.` });
    }

    // (2) evidencia de cierre en el repo
    const exentaDod = /^dod_runtime_exempt:\s*true\b/m.test(fmNuevo);
    nivel('evidencia-de-cierre', exentaDod ? NIVELES.NO_MEDIDO : nivelDeBusqueda(false, prefijoDeLaStory()));
    // Primero git: la evidencia que se commitea (o ya está en el commit) es la que cuenta, esté o no en el disco. Sin ella
    // en git, el disco decide como siempre: si tampoco está ahí frena como hoy; si está, sale por la regla de fecha.
    const gitDod = !exentaDod && prefijoDeLaStory() ? listaDeGit() : null;
    const dodEnGit = gitDod && gitDod.lista ? evidenciaEnGit(gitDod.lista, prefijoDeLaStory()) : [];
    let veredicto = null;
    if (dodEnGit.length) {
      const v = veredictoDeEvidencia(repo, refNuevo, dodEnGit);
      veredicto = v.estado;
      if (v.estado === 'no-leido') nivel('veredicto-de-la-evidencia', NIVELES.NO_MEDIDO);
      else nivel('veredicto-de-la-evidencia', NIVELES.REGISTRO, v.estado === 'pasa' ? 'no declara FAIL' : 'declara FAIL');
      if (v.estado === 'falla') {
        estricto('evidencia-de-cierre-falla', `pasa a \`${estadoNuevo}\` y toda su evidencia de cierre declara FAIL (${dodEnGit.length} archivo(s)). El portón sólo lee eso: que una no declare FAIL no prueba que pasó. Hace falta una ejecución que no falle.`);
      } else if (v.estado === 'no-leido') {
        estricto('veredicto-no-leido', `pasa a \`${estadoNuevo}\` y no pude leer el veredicto de su evidencia de cierre: ${v.ilegibles.join(', ')}. No es «está bien»: es «no lo pude leer».`);
      }
    } else if (!exentaDod) {
      nivel('veredicto-de-la-evidencia', NIVELES.NO_MEDIDO);
    }
    const dodEnDisco = !exentaDod && !dodEnGit.length && hayEvidencia(repo, 'dod-runtime', idBruto, path.join(repo, rel), prefijoDeLaStory());
    if (dodEnDisco && enSubmodulo(repo, 'dod-runtime', prefijoDeLaStory(), gitDod)) {
      // en un submódulo: pasa como antes de leer git, y su veredicto queda «no medido» (arriba)
    } else if (dodEnDisco) {
      estricto('sin-evidencia-de-cierre', `pasa a \`${estadoNuevo}\` y ${noEstaEnGit(`su evidencia de cierre (\`.advisors/dod-runtime/${prefijoDeLaStory()}*\`)`, gitDod && gitDod.error)}.`);
    } else if (!exentaDod && !dodEnGit.length) {
      // Igual que la constancia de revisores (abajo): sin clave el portón no miró, y la salida no es declarar una
      // exención — que taparía un número repetido — sino arreglar lo que impide calcularla.
      const prefDod = prefijoDeLaStory();
      destino.push({ archivo: rel, story: idBruto, regla: 'sin-evidencia-de-cierre',
        mensaje: !prefDod
          ? `pasa a \`${estadoNuevo}\` y no pude calcular la clave de la story ${idBruto} (${rel}) para buscar su evidencia de cierre: sin clave no se da evidencia por buena (el motivo está en el aviso del portón). No es «no hay evidencia»: es «no la pude buscar» — no lo tapes con \`dod_runtime_exempt\`.`
          : `pasa a \`${estadoNuevo}\` y no hay \`.advisors/dod-runtime/${prefDod}*.md\` en el repo. Si de verdad no hay nada que verificar corriendo la app, eximirla lo decide la persona («autorizo dod_runtime_exempt» en su mensaje), con su razón en la story.` });
    }

    // (2c) la evidencia atada al cambio: lo que encuentra sale por su fecha (EVIDENCE_BOUND_FROM)
    if (exentaDod) nivel('evidencia-atada', NIVELES.NO_MEDIDO, 'exenta');
    else {
      const atada = (reglaDe, mensaje) => {
        const { canal, cuando, antes } = porFecha(EVIDENCE_BOUND_FROM);
        canal.push({ archivo: rel, story: idBruto, regla: reglaDe, mensaje: `${mensaje} ${cuando}.`, ...(antes ? { porFechaAtada: true } : {}) });
      };
      // las huellas del registro de humos: sin la regla del juez, con lo que guarda git (el índice con `--staged`)
      const h = dodEnGit.length ? huellasDelRegistro(repo, refNuevo, dodEnGit) : { registros: 0 };
      if (h.registros) {
        nivel('huellas-del-registro', h.v2 ? NIVELES.SERVIDOR : NIVELES.NO_MEDIDO, h.v2 ? null : 'ninguna línea v:2');
        if (h.v2 && h.salteadas) nivel('huellas-del-registro-sin-v2', NIVELES.NO_MEDIDO, `${h.salteadas} ${h.salteadas === 1 ? 'línea sin v:2 salteada' : 'líneas sin v:2 salteadas'}`);
        if (h.malas.length) atada('registro-de-humo-inconsistente', `pasa a \`${estadoNuevo}\` y su registro de humos no coincide con lo que guardó: ${h.malas.join(', ')}. ${LO_QUE_NO_PRUEBA}`);
      }
      // la evidencia contra el código declarado que el pedido cambia. Antes del commit no se mide: lo mide la matriz del
      // freno del commit, con el archivo sin commitear
      const libs = staged ? null : reglaCargada();
      const declarados = libs && !libs.error ? libs.declarados.parseDeclaredFiles(nuevo, { allForms: true }) : [];
      const esCodigo = (f) => libs.codigo.isCode(f) || libs.codigo.extOf(f) === '.sql';
      if (staged) {
        nivel('evidencia-atada', NIVELES.NO_MEDIDO, 'antes del commit la mide la matriz del freno del commit; acá, en el pedido');
      } else if (libs.error) {
        nivel('evidencia-atada', NIVELES.NO_MEDIDO, 'no cargó la regla');
        atada('evidencia-no-comparada', `pasa a \`${estadoNuevo}\` y no pude comparar: no cargó la regla (${libs.error}). Sin ella no sé si su evidencia de cierre es anterior al código que cambia el pedido. No es «está bien»: es «no lo pude comparar».`);
      } else if (!declarados.filter(esCodigo).length) {
        nivel('evidencia-atada', NIVELES.NO_MEDIDO, 'la historia no declara código');
      } else {
        const lista = listaDeGit();
        const enGitAhora = new Set(lista.lista || []);
        const codigo = declarados.filter(esCodigo);
        const porCaja = new Map();
        for (const g of enGitAhora) porCaja.set(g.toLowerCase(), [...(porCaja.get(g.toLowerCase()) || []), g]);
        const aca = [...new Set(codigo.map((f) => rutaEnEsteRepo(f, enGitAhora, porCaja)).filter(Boolean))];
        const afuera = codigo.length - codigo.filter((f) => rutaEnEsteRepo(f, enGitAhora, porCaja)).length;
        const cambios = cambiosDelPedido();
        if (lista.error || cambios.error) {
          nivel('evidencia-atada', NIVELES.NO_MEDIDO, 'git no contestó');
          atada('evidencia-no-comparada', `pasa a \`${estadoNuevo}\` y no pude comparar su evidencia de cierre con el código que cambia el pedido: ${lista.error || cambios.error}. No es «está bien»: es «no lo pude comparar».`);
        } else if (!aca.length) {
          nivel('evidencia-atada', NIVELES.NO_MEDIDO, 'el código declarado vive en otro repo');
          avisos.push({ archivo: rel, story: idBruto, regla: 'evidencia-atada-otro-repo',
            mensaje: `declara ${codigo.length} archivo(s) de código que no están en este repo: la evidencia atada al cambio es no verificable desde este repo. Avisa y no frena.` });
        } else {
          const tocados = aca.filter((f) => cambios.has(f));
          const deAfuera = afuera ? `; ${afuera} declarado(s) fuera de este repo, sin verificar` : '';
          if (!tocados.length) nivel('evidencia-atada', NIVELES.SERVIDOR, `el pedido no cambia el código declarado de este repo${deAfuera}`);
          else if (!dodEnGit.length) nivel('evidencia-atada', NIVELES.NO_MEDIDO, 'sin evidencia de cierre en git');
          else {
            const historia = {
              numero: idBruto, clave: String(prefijoDeLaStory()).replace(/-$/, ''), archivo: realOTal(path.join(repo, rel)),
              catalogo: () => {
                try {
                  const d = libs.historias.discoverStories(repo, { cache: false });
                  return d.partial ? null : [...d.stories, ...(d.excluded || [])].filter((s) => s && s.path && s.id).map((s) => ({ numero: String(s.id), archivo: realOTal(path.resolve(repo, s.path)) }));
                } catch (_e) { return null; }
              },
            };
            // en la fusión del servidor se juzga la punta del pedido: lo que trae la rama destino no es del pedido
            const correrBase = juezGit || libs.juez.correrGitDeVerdad;
            const punta = puntaDelPedido(repo, base);
            const correr = punta ? aLaPunta(correrBase, punta) : correrBase;
            const evidencias = evidenciasParaJuzgar({ repo, dodEnGit, punta: punta || 'HEAD', correr });
            const j = evidencias.length
              ? juzgarEvidencia({ juez: libs.juez.crearJuez({ correrGit: correr, historia }), correr, repo, punta: punta || 'HEAD', tocados, evidencias, enPalabras: libs.juez.motivoEnPalabras })
              : veredicto === 'pasa' ? { duda: 'ninguna evidencia de cierre trae una hora que la regla pueda usar' } : { sinEvidencia: true };
            if (j.sinEvidencia) nivel('evidencia-atada', NIVELES.NO_MEDIDO, 'ninguna evidencia de cierre que no falle (lo dice el veredicto)');
            else if (j.vale) nivel('evidencia-atada', NIVELES.SERVIDOR, `vale ${j.vale.rel}${deAfuera}`);
            else if (j.duda) {
              nivel('evidencia-atada', NIVELES.NO_MEDIDO, 'git no contestó');
              atada('evidencia-no-comparada', `pasa a \`${estadoNuevo}\` y no pude comparar su evidencia de cierre con el código que cambia el pedido: ${j.duda}. No es «está bien»: es «no lo pude comparar».`);
            } else {
              nivel('evidencia-atada', NIVELES.SERVIDOR, 'ninguna evidencia vale');
              atada('evidencia-vieja', `pasa a \`${estadoNuevo}\` y ninguna evidencia de cierre vale para el código que cambia este pedido: ${j.vieja.contra.join(', ')}. Hace falta una ejecución commiteada después de ese cambio. ${LO_QUE_NO_PRUEBA}`);
            }
          }
        }
      }
    }

    // (3) constancia de que los revisores auditaron la story, EN ESTE repo
    const exentaAdv = /^advisors_exempt:\s*true\b/m.test(fmNuevo);

    // (2b) el registro de aprobaciones: manual o automática, y un agente nunca como persona. Corre aun con
    // `advisors_exempt`: la exención perdona que FALTE el registro (una story cerrada sin pipeline), no un registro
    // presente y malo — un agente anotado como persona frena siempre.
    {
      const apr = revisarAprobaciones(repo, idBruto, path.join(repo, rel), staged ? 'origin/main' : base,
        { cierre: estadoViejo === 'review' && estadoNuevo === 'done' });
      const POR_FALTA = (approvalsLib && approvalsLib.POR_FALTA) || new Set(['sin-registro-de-aprobaciones', 'sin-aprobacion-del-plan']);
      for (const h of apr.hallazgos) if (!(exentaAdv && POR_FALTA.has(h.regla))) destino.push({ archivo: rel, story: idBruto, ...h });
      if (!exentaAdv) for (const a of apr.avisos) avisos.push({ archivo: rel, story: idBruto, ...a });
      aprobaciones.push({ story: idBruto, archivo: rel, ...apr.resumen });
      // Sin la lib, o sin ningún registro en sus carpetas de corrida, el registro no se leyó.
      const leido = !!approvalsLib && runDirsDeStory(repo, idBruto, path.join(repo, rel)).some(({ dir }) => approvalsLib.leer(dir).existe);
      nivel('registro-de-aprobaciones', leido ? NIVELES.REGISTRO : NIVELES.NO_MEDIDO);
    }
    if (estadoNuevo === 'done') nivel('constancia-de-revisores', exentaAdv ? NIVELES.NO_MEDIDO : nivelDeBusqueda(false, prefijoDeLaStory()));
    // la carpeta de corrida, con la misma regla: está en git si algún archivo suyo lo está
    const gitRuns = estadoNuevo === 'done' && !exentaAdv && prefijoDeLaStory() ? listaDeGit() : null;
    const carpetasGit = gitRuns && gitRuns.lista ? carpetasEnGit(gitRuns.lista, prefijoDeLaStory()) : [];
    const constanciaEnGit = carpetasGit.some(({ nombre }) => nombre.startsWith(prefijoDeLaStory()));
    const runsEnDisco = estadoNuevo === 'done' && !exentaAdv && !constanciaEnGit && hayEvidencia(repo, 'pipeline-runs', idBruto, path.join(repo, rel), prefijoDeLaStory());
    if (runsEnDisco && enSubmodulo(repo, 'pipeline-runs', prefijoDeLaStory(), gitRuns)) {
      // en un submódulo: pasa como antes de leer git
    } else if (runsEnDisco) {
      estricto('sin-constancia-de-revisores', `pasa a \`done\` y ${noEstaEnGit(`su carpeta de revisores (\`.advisors/pipeline-runs/${prefijoDeLaStory()}*/\`)`, gitRuns && gitRuns.error)}.`);
    } else if (estadoNuevo === 'done' && !exentaAdv && !constanciaEnGit) {
      const pref = prefijoDeLaStory();
      // Sin clave el portón NO miró (falla cerrado): el hallazgo lo dice, no sólo el aviso por stderr.
      // «No pude verificar» y «no hay constancia» piden cosas distintas al dev.
      destino.push({ archivo: rel, story: idBruto, regla: 'sin-constancia-de-revisores',
        mensaje: !pref
          ? `pasa a \`done\` y no pude calcular la clave de la story ${idBruto} (${rel}) para buscar su carpeta de revisores: sin clave no se da constancia por buena (el motivo está en el aviso del portón). No es «no hay constancia»: es «no la pude buscar».`
          : `pasa a \`done\` y no hay \`.advisors/pipeline-runs/${pref}*/\` en el repo${pref !== `${idBruto}-` ? ` (el número ${idBruto} se repite en el repo: la carpeta lleva la clave de esta story; las \`${idBruto}-*\` viejas no dicen de cuál son y no cuentan)` : ''}. La exención (\`advisors_exempt: true\` + su razón) la decide la persona, con su firma sobre la historia.` });
    }

    // (4) el que escribió el código no puede ser el que lo revisó — y tiene que estar ESCRITO
    //
    // 🔴 `roster-incoherente` AVISA, no frena. Las otras tres reglas
    // del registro —que exista, que se pueda leer, que el autor no figure como revisor— se ganaron
    // el lugar y siguen frenando. Ésta no: lo que falló fue ELLA, no lo que
    // vigila. Frenaría casi toda story real porque las fuentes que escribe el propio
    // pipeline (`mech-check`, `adversarial-verify:*`) no son spawns y nunca están en el roster, y
    // también frenaría un pull request con la vuelta o el modelo pegados al nombre del revisor.
    //
    // El motivo de bajarla y no borrarla: un control cuyas únicas fallas son propias, y que cuesta
    // mañanas, termina apagado ENTERO con un `advisors_exempt: true` — y ahí se pierden también
    // las tres que sí sirven. Como aviso sigue diciendo lo que ve y se puede contar.
    //
    // Vuelve a frenar con TYCON_ROSTER_NAMES=block, y `write-findings` la deja casi imposible de
    // fallar (el firmante de un hallazgo se ELIGE de los revisores que corrieron, no se tipea):
    // cuando eso esté, se revisa si vuelve a frenar o si directamente sobra.
    // ejecución registrada sólo si alguna carpeta de corrida trae su registro: sin él, el portón no leyó nada
    const conRegistro = () => runDirsDeStory(repo, idBruto, path.join(repo, rel)).some(({ dir }) => fs.existsSync(path.join(dir, 'review-roster.json')));
    if (estadoNuevo === 'done') nivel('registro-de-autoria', !exentaAdv && conRegistro() ? NIVELES.REGISTRO : NIVELES.NO_MEDIDO);
    if (estadoNuevo === 'done' && !exentaAdv) {
      // 🔴 El canal lo decide el PROPIO hallazgo, no la regla entera: uno que trae
      // su `tramo` fue validado al escribirse contra el registro de esa corrida, así que si igual
      // no cuadra es una incoherencia REAL y frena. Uno sin `tramo` es del formato viejo —nadie lo
      // validó— y sigue avisando. Vuelve a frenar sola a medida que las corridas viejas dejan de
      // cerrarse, sin día de corte y sin depender de que alguien cierre una ventana de medición.
      const nombresFrenan = llaveFrena(process.env.TYCON_ROSTER_NAMES);
      const autoria = revisarAutoria(repo, idBruto, path.join(repo, rel));
      for (const h of autoria) {
        const esAviso = h.regla === 'roster-incoherente' && !nombresFrenan && !h.validado;
        (esAviso ? avisos : destino).push({ archivo: rel, story: idBruto, ...h });
      }
      // Lo de arriba mira el disco y la fecha del nombre, y frena como siempre. Si no reclamó nada, se mira git: la fecha
      // en que la carpeta entró, que no elige quien la crea. Lo que encuentra sale por la regla de fecha. La incoherencia
      // del disco no es un reclamo: con ella sola, un registro que no está en git pasaría.
      if (!autoria.some((h) => h.regla !== 'roster-incoherente') && carpetasGit.length) {
        const a = autoriaPorGit({ repo, refNuevo, refViejo: refDeAntes(), carpetas: carpetasGit });
        for (const c of a.contradictorias) {
          avisos.push({ archivo: rel, story: idBruto, regla: 'carpeta-fecha-contradictoria',
            mensaje: `\`${c.rel}/\` trae en el nombre el ${c.fechaNombre}, antes del corte del registro de autoría, y entró en git el ${c.fechaGit}, después. No se le exige el registro (una ejecución vieja que entró por squash o por una migración); si no lo es, revisalo. Avisa y no frena.` });
        }
        if (a.exige.length) {
          estricto('sin-registro-de-autoria', `pasa a \`done\` y ninguna carpeta de ejecución trae en git un \`review-roster.json\` válido, y lo piden: ${a.exige.map((c) => `\`${c.rel}/\` (${c.motivo})`).join(', ')}. La fecha sale de git, no del nombre: el nombre lo elige quien crea la carpeta. Lo escribe el hook al cerrar la ronda de revisores; si esta story se cerró sin pipeline, la exención (\`advisors_exempt: true\` + su razón) la decide la persona, con su firma sobre la historia.`);
        }
      }
    }
  }
  // (5) el índice de memoria de engram — a nivel REPO, no por archivo `.md`
  const mem = revisarIndiceDeMemoria(repo, base, staged);
  if (mem) {
    for (const h of (mem.hallazgos || [])) hallazgos.push(h);
    for (const a of (mem.avisos || [])) avisos.push(a);
  }
  const nivelMem = nivelDelIndice(mem);
  if (nivelMem) verificacion.push({ story: null, chequeo: 'indice-de-memoria', nivel: nivelMem });

  // (6) el examen del revisor que cambia — a nivel REPO, sólo si el control está junto a este guion
  const examenPath = path.join(__dirname, '..', 'controls-bench', 'reviewer-change-check.js');
  const examen = fs.existsSync(examenPath) ? require(examenPath).checkReviewerChange({ repo, base, staged }) : null;
  verificacion.push({ story: null, chequeo: 'examen-de-revisores', nivel: nivelDelExamen(!!examen, examen) });
  if (examen) {
    if (examen.error) hallazgos.push({ archivo: 'agents/', regla: 'reviewer-exam-not-comparable', mensaje: `no pude comparar los cambios de revisores: ${examen.error}. Comando: \`node scripts/controls-bench/reviewer-change-check.js check\`` });
    for (const h of examen.hallazgos) hallazgos.push({ archivo: h.archivo, regla: h.regla, mensaje: `${h.mensaje} Comando: \`${h.comando}\`` });
    for (const a of examen.avisos) avisos.push(a);
  }

  // (8) las pruebas del repo no cargan nada de la máquina ni del arnés — a nivel REPO y sólo en el servidor: en el commit
  // lo corre el freno de commit global, y acá saldría dos veces
  if (!staged) {
    const rutasPath = path.join(__dirname, 'check-test-machine-paths.js');
    let rutas = null;
    let rutasError = null;
    if (fs.existsSync(rutasPath)) {
      // lo que el pedido agrega desde donde se separó de la base (`...`); sin un merge-base en el clon, contra la base misma
      const control = require(rutasPath);
      try { rutas = control.revisar({ repo, staged: false, rango: `${base}...HEAD` }); } catch (_e) {
        try { rutas = control.revisar({ repo, staged: false, rango: `${base}..HEAD` }); } catch (e) { rutasError = e.message; }
      }
    }
    const porQueNo = !fs.existsSync(rutasPath) ? 'sin el control junto a este guion' : rutasError ? 'git no contestó' : rutas && !rutas.aplica ? 'repo del arnés' : null;
    verificacion.push({ story: null, chequeo: 'pruebas-sin-rutas-de-maquina', nivel: porQueNo ? NIVELES.NO_MEDIDO : NIVELES.SERVIDOR, ...(porQueNo ? { detalle: porQueNo } : {}) });
    if (rutasError) avisos.push({ archivo: '(repo)', regla: 'pruebas-sin-rutas-no-medido', mensaje: `no pude mirar si las pruebas del pedido cargan algo de la máquina: ${rutasError}` });
    for (const h of (rutas && rutas.hallazgos) || []) {
      hallazgos.push({ archivo: h.archivo, regla: 'prueba-con-ruta-de-maquina',
        mensaje: `${h.archivo}:${h.renglon} ${h.motivo} (${textoDeAfuera(h.texto.trim().slice(0, 120))}). Una prueba que queda en el repo nunca carga nada de la máquina ni del arnés: en esta CI da «Cannot find module». El ayudante de la capa se copia al repo con \`qa-guide.js vendor-layer-probe --to <carpeta de pruebas>/layer-probe.js\` y se carga con una ruta relativa.` });
    }
  }

  // (7) las constancias nuevas con el cuadro del dueño — a nivel REPO, ya calculado arriba
  hallazgos.push(...cuadros.hallazgos);
  avisos.push(...cuadros.avisos);
  verificacion.push(...cuadros.verificacion);

  // (9) el modo de trabajo del pedido. Apagado no lee nada: la salida es la de siempre
  let modo = null;
  if (fase !== 'apagado') {
    const usadas = aprobacionesDeLaBase(repo, historialDe({ repo, base, staged }));
    const m = WMG.revisarModo({ repo, base, staged, fase, prBody, deAfuera, aprobacionesDeLaBase: usadas.enLaBase, sinHistorial: usadas.error });
    modo = m.modo;
    const desde = desdeCuando(repo);
    for (const h of m.hallazgos) {
      if (fase === 'freno') hallazgos.push(h);
      else avisos.push({ ...h, mensaje: `${h.mensaje} Hoy avisa; ${desde}, frena.` });
    }
    // en freno, el modo deja de pedir lo que falta y todos los vigentes tienen apagado; lo que está y es malo, no
    if (fase === 'freno') {
      modo.perdonados = [];
      for (const lista of [hallazgos, avisos]) {
        const quedan = lista.filter((h) => {
          const j = h.story ? WMG.juzgar(h, m.vigentes, { repo, base, staged, aceptados: m.aceptados }) : { perdona: false };
          if (j.perdona) modo.perdonados.push(WMG.seguro(`${h.regla}: ${h.archivo}${j.nota ? ` — ${j.nota}` : ''}`));
          else if (j.nota) h.mensaje += ` ${j.nota}`;
          return !j.perdona;
        });
        lista.length = 0; lista.push(...quedan);
      }
    }
    verificacion.push({ story: null, chequeo: 'modo-de-trabajo', nivel: NIVELES.REGISTRO, detalle: `en ${fase}` });
  }

  // (10) lo que el pedido afloja con la configuración del repo: se dice, no frena
  const afl = revisarAflojados({ repo, base, staged });
  if (afl.aviso) avisos.push({ regla: 'aflojados-no-medido', archivo: '.tycon/', mensaje: afl.aviso });

  return { hallazgos, avisos, revisadas, aprobaciones, verificacion, exenciones, archivos: files.length, ...(afl.aflojados.length ? { aflojados: afl.aflojados } : {}),...(mudanzas.length ? { mudanzas } : {}), ...(mem && mem.engram ? { engram: mem.engram } : {}), ...(modo ? { modo } : {}) };
}

// ── selftest ────────────────────────────────────────────────────────────────────────────────────
// La autoprueba mide las reglas de las historias, no la del cuadro (que tiene sus pruebas propias): sus exenciones de
// juguete no traen cuadro, y el modo de esa regla se fija en `aviso` dentro de este proceso, como lo fijan las pruebas.
// Un verificador no arma cuadros: eso lo hacen sólo los escritores de las constancias
// El portón corrido por la consola dentro de la autoprueba arranca con el modo fijado por un módulo que se carga antes
let EN_AVISO = [];
function selftest() {
  const antes = SRA.MODO;
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'cigate-modo-'));
  const fijar = path.join(dir, 'modo-aviso.js');
  fs.writeFileSync(fijar, `require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'signed-record-approval.js'))}).MODO = 'aviso';\n`);
  EN_AVISO = ['-r', fijar];
  SRA.MODO = 'aviso';
  try { return autoprueba(); } finally { SRA.MODO = antes; EN_AVISO = []; fs.rmSync(dir, { recursive: true, force: true }); }
}

function autoprueba() {
  // La autoprueba deja la evidencia en el disco sin commitearla: con un `hoy` fijo, anterior a las fechas de corte, no se
  // pone roja sola el día que llega una. Lo que pasa desde cada fecha lo prueban sus suites.
  const HOY_FIJO = '2026-11-01';
  const os = require('os');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cigate-'));
  const sh = (...a) => gitOrThrow(tmp, a);
  fs.mkdirSync(path.join(tmp, 'specs', 'stories'), { recursive: true });
  const story = (estado, extra = '') => `---\nstory: "1.1"\nepic: "1"\nstatus: ${estado}\n${extra}---\n# Story 1.1\n`;
  fs.writeFileSync(path.join(tmp, 'specs', 'stories', '1-1.md'), story('in-progress'));
  sh('init', '-q', '-b', 'main', '.'); sh('add', '-A');
  sh('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'base');
  const base = git(tmp, ['rev-parse', 'HEAD']).trim();

  const conStory = (txt) => { fs.writeFileSync(path.join(tmp, 'specs', 'stories', '1-1.md'), txt); sh('add', '-A'); sh('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'x'); };

  conStory(story('done'));
  const sinNada = revisar({ hoy: HOY_FIJO, repo: tmp, base });

  // 🔴 Lo que NO es evidencia de cierre aunque lleve el prefijo: la matriz por AC,
  // el self-audit y el plan manual. Con estos archivos el portón daría VERDE — una
  // copia parcial de la evidencia de otro repo lo satisfaría.
  fs.mkdirSync(path.join(tmp, '.advisors', 'dod-runtime'), { recursive: true });
  for (const f of ['1.1-runtime-matrix.md', '1.1-self-audit-iter1.md', '1.1-manual-test-plan.md']) {
    fs.writeFileSync(path.join(tmp, '.advisors', 'dod-runtime', f), 'no es evidencia');
  }
  const soloMatriz = revisar({ hoy: HOY_FIJO, repo: tmp, base });
  // 🔴 …pero el ledger de smokes SÍ: es el registro crudo de cada
  // prueba que corrió, escrito por la máquina. La definición única rige en las cuatro capas a la vez.
  fs.writeFileSync(path.join(tmp, '.advisors', 'dod-runtime', '1.1-smoke-ledger.jsonl'), '{"story":"1.1","acs":[1],"exit":0}\n');
  const conLedger = revisar({ hoy: HOY_FIJO, repo: tmp, base });
  fs.rmSync(path.join(tmp, '.advisors', 'dod-runtime', '1.1-smoke-ledger.jsonl'));
  // …y el gate E2E del proyecto (commiteado a mano) sí lo es.
  fs.writeFileSync(path.join(tmp, '.advisors', 'dod-runtime', '1.1-e2e-gate-20260905T120000Z.md'), 'verdict=PASS');
  const conGate = revisar({ hoy: HOY_FIJO, repo: tmp, base });
  fs.rmSync(path.join(tmp, '.advisors', 'dod-runtime', '1.1-e2e-gate-20260905T120000Z.md'));
  // …y el smoke driven de UI (`<id>-ui-smoke-<ts>.md`) y el del macro (`<id>-<ts>.md`) también.
  fs.writeFileSync(path.join(tmp, '.advisors', 'dod-runtime', '1.1-ui-smoke-20260905T120000Z.md'), 'AC→assertion');
  const conUiSmoke = revisar({ hoy: HOY_FIJO, repo: tmp, base });
  fs.rmSync(path.join(tmp, '.advisors', 'dod-runtime', '1.1-ui-smoke-20260905T120000Z.md'));

  fs.writeFileSync(path.join(tmp, '.advisors', 'dod-runtime', '1.1-20260825.md'), 'evidencia');
  const soloDod = revisar({ hoy: HOY_FIJO, repo: tmp, base });

  fs.mkdirSync(path.join(tmp, '.advisors', 'pipeline-runs', '1.1-20260825'), { recursive: true });
  const completo = revisar({ hoy: HOY_FIJO, repo: tmp, base });

  // las exenciones viajan con la constancia del dueño en el repo (lib/exemptions.js del skill)
  const constancias = path.join(tmp, '.tycon', 'exemptions.jsonl');
  const escribirConstancias = () => {
    fs.mkdirSync(path.dirname(constancias), { recursive: true });
    fs.writeFileSync(constancias, ['dod_runtime_exempt', 'advisors_exempt'].map((campo) => JSON.stringify({ story: '1.1', campo, archivo: 'specs/stories/1-1.md', via: 'autoprueba' })).join('\n') + '\n');
  };
  escribirConstancias();
  conStory(story('done', 'dod_runtime_exempt: true\ndod_runtime_exempt_reason: autoprueba\nadvisors_exempt: true\nadvisors_exempt_reason: autoprueba\n'));
  fs.rmSync(path.join(tmp, '.advisors'), { recursive: true, force: true });
  const exenta = revisar({ hoy: HOY_FIJO, repo: tmp, base });
  // la misma exención sin su constancia frena
  fs.rmSync(constancias);
  sh('add', '-A'); sh('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'sin constancia');
  const exentaSinConstancia = revisar({ hoy: HOY_FIJO, repo: tmp, base });
  escribirConstancias();
  sh('add', '-A'); sh('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'constancia');

  conStory('---\nstory: "1.1"\nstatus: done\n# falta el cierre\n');
  const roto = revisar({ hoy: HOY_FIJO, repo: tmp, base });

  conStory(story('in-progress'));
  const sinTransicion = revisar({ hoy: HOY_FIJO, repo: tmp, base });

  // 🔴 Un reporte de medición SIN frontmatter que menciona `story:` en el cuerpo no es una story y no
  // se puede tratar como una story rota. Se caza con el detector del lint local.
  fs.mkdirSync(path.join(tmp, 'mediciones'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'mediciones', 'resultado.md'),
    '# Qué reglas implementa el proceso\n\nmide: cadena\nstory: 4.37\nmaterial: filas.json\n');
  sh('add', '-A'); sh('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'medicion');
  const medicion = revisar({ hoy: HOY_FIJO, repo: tmp, base });

  // ── Regla 4: registro de autoría ────────────────────────────────────────────────────────────
  conStory(story('done', 'dod_runtime_exempt: true\ndod_runtime_exempt_reason: autoprueba\n'));
  const runPost = path.join(tmp, '.advisors', 'pipeline-runs', '1.1-20260901120000');
  fs.mkdirSync(runPost, { recursive: true });
  // (a) run POSTERIOR al corte y sin roster → frena
  const postSinRoster = revisar({ hoy: HOY_FIJO, repo: tmp, base });
  const rosterOk = {
    version: 1, story: '1.1', implementer: { kind: 'sesion-principal', session_id: 's1' },
    reviewers: [{ agent: 'tycon-plugin-security-basics', kind: 'subagente', model: 'opus' }], iterations: 1,
  };
  // (b) con roster válido → limpio
  fs.writeFileSync(path.join(runPost, 'review-roster.json'), JSON.stringify(rosterOk));
  const postConRoster = revisar({ hoy: HOY_FIJO, repo: tmp, base });
  // (c) el que implementó figura como revisor → frena (aunque el run sea viejo)
  fs.writeFileSync(path.join(runPost, 'review-roster.json'), JSON.stringify({
    ...rosterOk, reviewers: [{ agent: 'yo-mismo', kind: 'sesion-principal' }],
  }));
  const autoRevision = revisar({ hoy: HOY_FIJO, repo: tmp, base });
  // (d) findings nombra un advisor que el roster no lista → incoherente
  fs.writeFileSync(path.join(runPost, 'review-roster.json'), JSON.stringify(rosterOk));
  fs.writeFileSync(path.join(runPost, 'findings.json'), JSON.stringify([{ advisor: 'fantasma', rule_id: 'X-1' }]));
  const incoherente = revisar({ hoy: HOY_FIJO, repo: tmp, base });
  // (d1) la misma entrada con la llave puesta: la regla vuelve a frenar (el kill-switch se prueba,
  // no se confía — un interruptor que nadie ejerce es un interruptor que no se sabe si anda).
  const incoherenteFreno = (() => {
    // la llave vuelve a lo que era al salir de la prueba
    const antes = process.env.TYCON_ROSTER_NAMES;
    process.env.TYCON_ROSTER_NAMES = 'block';
    try { return revisar({ hoy: HOY_FIJO, repo: tmp, base }); }
    finally { if (antes === undefined) delete process.env.TYCON_ROSTER_NAMES; else process.env.TYCON_ROSTER_NAMES = antes; }
  })();
  // (d1b) el MISMO hallazgo, pero escrito por `write-findings` con su `tramo`: eso
  // quiere decir que el firmante se validó contra el registro al escribirlo, así que la
  // incoherencia es REAL y frena sin necesidad de la llave. Es cómo la regla vuelve sola a frenar
  // a medida que las corridas del formato viejo dejan de cerrarse.
  fs.writeFileSync(path.join(runPost, 'findings.json'), JSON.stringify([{ advisor: 'fantasma', rule_id: 'X-1', tramo: 'revision' }]));
  const incoherenteValidado = revisar({ hoy: HOY_FIJO, repo: tmp, base });
  // (d2) las fuentes del propio pipeline no son revisores y NO pueden frenar
  fs.writeFileSync(path.join(runPost, 'findings.json'), JSON.stringify([
    { advisor: 'mech-check', rule_id: 'MECH-2' },
    { advisor: 'adversarial-verify:algorithmic-correctness', rule_id: 'ADV-1' },
    { advisor: 'tycon-plugin-security-basics', rule_id: 'SEC-C1' },
  ]));
  const sinteticas = revisar({ hoy: HOY_FIJO, repo: tmp, base });
  // (e) roster ilegible → frena siempre
  fs.rmSync(path.join(runPost, 'findings.json'));
  fs.writeFileSync(path.join(runPost, 'review-roster.json'), '{ esto no es json');
  const ilegible = revisar({ hoy: HOY_FIJO, repo: tmp, base });
  // (f) run ANTERIOR al corte y sin roster → no se le puede reclamar
  fs.rmSync(runPost, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, '.advisors', 'pipeline-runs', '1.1-20260825120000'), { recursive: true });
  const preCutoff = revisar({ hoy: HOY_FIJO, repo: tmp, base });
  // (g) la OTRA forma real del nombre (`-YYYYMMDD-HHMM`): también es una fecha, y también es vieja.
  // Leerla mal dejaría el run "sin fecha" y lo frenaría.
  fs.rmSync(path.join(tmp, '.advisors', 'pipeline-runs', '1.1-20260825120000'), { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, '.advisors', 'pipeline-runs', '1.1-20260824-1200'), { recursive: true });
  const preCutoffConHora = revisar({ hoy: HOY_FIJO, repo: tmp, base });
  // (h) un nombre SIN fecha (otra convención de repo) tampoco se reclama
  fs.rmSync(path.join(tmp, '.advisors', 'pipeline-runs', '1.1-20260824-1200'), { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, '.advisors', 'pipeline-runs', '1.1-corrida-manual'), { recursive: true });
  const sinFecha = revisar({ hoy: HOY_FIJO, repo: tmp, base });

  // ── Modo `--staged`: el MISMO control, antes de que el commit exista ───────────
  // Caso: una story que entra declarándose `review` con su código sin pushear. El freno local
  // que cubre ese caso vive en un hook de Claude Code: un commit hecho desde la
  // terminal, desde el botón de VS Code o desde la web se lo saltea SIN ENTERARSE. Medido contra
  // el índice, en cambio, lo corre git — que corre siempre, use quien use la herramienta que use.
  fs.rmSync(path.join(tmp, '.advisors'), { recursive: true, force: true });
  conStory(story('in-progress'));                        // punto de partida, ya commiteado
  fs.writeFileSync(path.join(tmp, 'specs', 'stories', '1-1.md'), story('review'));
  sh('add', '-A');                                       // en el índice, SIN commitear
  const stagedSinEvidencia = revisar({ hoy: HOY_FIJO, repo: tmp, staged: true });

  fs.mkdirSync(path.join(tmp, '.advisors', 'dod-runtime'), { recursive: true });
  fs.writeFileSync(path.join(tmp, '.advisors', 'dod-runtime', '1.1-20260904.md'), 'evidencia');
  const stagedConEvidencia = revisar({ hoy: HOY_FIJO, repo: tmp, staged: true });

  // 🔴 Lo que YA está commiteado no se vuelve a reclamar. Sin esto, cada commit posterior del repo
  // frenaría por una story cerrada hace semanas — y un freno que muerde sin motivo se apaga en una
  // semana. El índice es lo que está por entrar, nada más.
  sh('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'review + evidencia');
  fs.rmSync(path.join(tmp, '.advisors'), { recursive: true, force: true });
  fs.writeFileSync(path.join(tmp, 'otro.md'), '# nada que ver\n');
  sh('add', '-A');
  const stagedOtraCosa = revisar({ hoy: HOY_FIJO, repo: tmp, staged: true });

  // 🔴 `review → done` en `--staged` AVISA y no frena: la decisión
  // tiene que vivir en las dos copias, o el aviso del skill es inerte. Con la llave, frena.
  sh('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'otra cosa');
  conStory(story('in-progress'));
  conStory(story('review'));                            // HEAD = review, commiteado
  fs.rmSync(path.join(tmp, '.advisors'), { recursive: true, force: true });
  fs.writeFileSync(path.join(tmp, 'specs', 'stories', '1-1.md'), story('done'));
  sh('add', '-A');
  const stagedInterna = revisar({ hoy: HOY_FIJO, repo: tmp, staged: true });
  const llaveVieja = process.env.TYCON_REVIEW_A_DONE;
  process.env.TYCON_REVIEW_A_DONE = 'block';
  const stagedInternaFreno = revisar({ hoy: HOY_FIJO, repo: tmp, staged: true });
  if (llaveVieja === undefined) delete process.env.TYCON_REVIEW_A_DONE; else process.env.TYCON_REVIEW_A_DONE = llaveVieja;
  const ciInterna = revisar({ hoy: HOY_FIJO, repo: tmp, base });        // en el pull request sigue frenando
  let cliInterna = -1;
  try { execFileSync(process.execPath, [...EN_AVISO, __filename, '--repo', tmp, '--staged'], { stdio: 'ignore' }); cliInterna = 0; }
  catch (e) { cliInterna = e.status; }

  // (j) el CLI en modo `--staged` tiene que SALIR 1: es lo único que git mira para frenar el
  // commit. Mismo aprendizaje que (i) — que el motor lo detecte no sirve de nada si el proceso
  // sale 0.
  //
  // 🔴 El estado se prepara con HEAD IGUAL a la base para esta story, a propósito: así el modo
  // viejo (comparar contra una rama) no ve absolutamente nada, y el 1 sólo puede venir de haber
  // mirado el índice. Un caso que no lo hiciera saldría verde CON LA
  // FUNCIONALIDAD DESACTIVADA — o sea, no probaría nada. Por eso va con su control al lado.
  conStory(story('in-progress'));
  fs.rmSync(path.join(tmp, '.advisors'), { recursive: true, force: true });
  fs.writeFileSync(path.join(tmp, 'specs', 'stories', '1-1.md'), story('done'));
  sh('add', '-A');
  // No alcanza con mirar el código de salida: con la bandera sin cablear, el portón cae en
  // "no pude comparar contra `origin/main`" y sale 1 igual — el 1 correcto por el motivo
  // equivocado. Así que se le pide la salida y se exige que nombre la regla.
  let cliStaged = { code: 0, out: '' };
  try {
    cliStaged.out = execFileSync(process.execPath, [...EN_AVISO, __filename, '--repo', tmp, '--staged', '--json'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (e) { cliStaged = { code: e.status, out: String(e.stdout || '') }; }
  let cliSinStaged = -1;
  try {
    execFileSync(process.execPath, [...EN_AVISO, __filename, '--repo', tmp, '--base', base], { stdio: 'ignore' });
    cliSinStaged = 0;
  } catch (e) { cliSinStaged = e.status; }

  // (i) 🔴 EL CLI DE VERDAD, no sólo el motor.
  // Todo lo de arriba llama a revisar() y mira su salida. Un atajo en main() que saliera 0 cuando no hay
  // stories en transición TIRARÍA los hallazgos — y el
  // frontmatter roto es justamente un hallazgo SIN transición. El motor diría "lo encontré" y el
  // proceso saldría 0. Un control se verifica por lo que el CI recibe: el código de salida.
  conStory('---\nstory: "1.1"\nstatus: done\n# falta el cierre\n');
  let cliSalida = 0;
  try {
    execFileSync(process.execPath, [...EN_AVISO, __filename, '--repo', tmp, '--base', base], { stdio: 'ignore' });
  } catch (e) { cliSalida = e.status; }

  // ── Chequeo 5: el índice de memoria ───────────────────────────────────────────────
  // Este control es lo ÚNICO que ve los commits hechos fuera del asistente (la web de Azure, otra
  // máquina, un hook salteado): el freno del commit no los toca. Mismo criterio que el hook, misma
  // asimetría — lo que el pull request ROMPE frena; lo que ya venía roto avisa.
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'cigate-engram-'));
  const sh2 = (...a) => gitOrThrow(tmp2, a);
  const commit2 = (m) => { sh2('add', '-A'); sh2('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', m); };
  const entrada = (id, mes) => ({ id, created_by: 't', created_at: `2026-${String(mes).padStart(2, '0')}-01T00:00:00Z`, sessions: 0, memories: 1, prompts: 0 });
  const escribirIndice = (ids) => fs.writeFileSync(path.join(tmp2, '.engram', 'manifest.json'),
    JSON.stringify({ version: 1, chunks: ids.map((id, i) => entrada(id, i + 1)) }, null, 2));
  const escribirChunk = (id) => fs.writeFileSync(path.join(tmp2, '.engram', 'chunks', `${id}.jsonl.gz`), zlib.gzipSync('{}\n'));

  fs.mkdirSync(path.join(tmp2, '.engram', 'chunks'), { recursive: true });
  sh2('init', '-q', '-b', 'main', '.');
  for (const id of ['aaaa1111', 'bbbb2222', 'cccc3333']) escribirChunk(id);
  escribirIndice(['aaaa1111', 'bbbb2222', 'cccc3333']);
  commit2('base sana: 3 de 3');
  const baseEngram = git(tmp2, ['rev-parse', 'HEAD']).trim();

  escribirIndice(['aaaa1111', 'bbbb2222']);          // el índice pierde una entrada
  commit2('el índice truncado entra al pull request');
  const prQuePierde = revisar({ hoy: HOY_FIJO, repo: tmp2, base: baseEngram });

  // Heredado: la base YA venía en deriva y el pull request no empeora nada (toca otra cosa de
  // `.engram/`, así que el chequeo igual mira).
  const tmp3 = fs.mkdtempSync(path.join(os.tmpdir(), 'cigate-engram2-'));
  const sh3 = (...a) => gitOrThrow(tmp3, a);
  fs.mkdirSync(path.join(tmp3, '.engram', 'chunks'), { recursive: true });
  sh3('init', '-q', '-b', 'main', '.');
  for (const id of ['aaaa1111', 'bbbb2222', 'cccc3333']) fs.writeFileSync(path.join(tmp3, '.engram', 'chunks', `${id}.jsonl.gz`), zlib.gzipSync('{}\n'));
  fs.writeFileSync(path.join(tmp3, '.engram', 'manifest.json'), JSON.stringify({ version: 1, chunks: [entrada('aaaa1111', 1), entrada('bbbb2222', 2)] }, null, 2));
  sh3('add', '-A'); sh3('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'nace en deriva');
  const baseHeredada = git(tmp3, ['rev-parse', 'HEAD']).trim();
  fs.writeFileSync(path.join(tmp3, '.engram', 'chunks', 'dddd4444.jsonl.gz'), zlib.gzipSync('{}\n'));
  fs.writeFileSync(path.join(tmp3, '.engram', 'manifest.json'), JSON.stringify({ version: 1, chunks: [entrada('aaaa1111', 1), entrada('bbbb2222', 2), entrada('dddd4444', 4)] }, null, 2));
  sh3('add', '-A'); sh3('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'agrega uno bien declarado');
  const prHeredado = revisar({ hoy: HOY_FIJO, repo: tmp3, base: baseHeredada });

  // Un diff que NO toca `.engram/`: el chequeo no lee nada (cero costo, cero ruido).
  fs.writeFileSync(path.join(tmp3, 'otra-cosa.txt'), 'x');
  sh3('add', '-A'); sh3('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'nada que ver');
  const baseSinEngram = git(tmp3, ['rev-parse', 'HEAD~1']).trim();
  const prSinEngram = revisar({ hoy: HOY_FIJO, repo: tmp3, base: baseSinEngram });

  // `--staged`: el mismo criterio antes de que el commit exista.
  escribirIndice(['aaaa1111']);                       // pierde otra más, sin commitear
  sh2('add', '-A');
  const stagedQuePierde = revisar({ hoy: HOY_FIJO, repo: tmp2, staged: true });

  // La referencia vieja ilegible: avisa, no frena. Nunca se rechaza un pull request por lo que no
  // se pudo comparar, y nunca se lo da por bueno por eso mismo.
  const tmp4 = fs.mkdtempSync(path.join(os.tmpdir(), 'cigate-engram3-'));
  const sh4 = (...a) => gitOrThrow(tmp4, a);
  fs.mkdirSync(path.join(tmp4, '.engram', 'chunks'), { recursive: true });
  sh4('init', '-q', '-b', 'main', '.');
  fs.writeFileSync(path.join(tmp4, '.engram', 'chunks', 'aaaa1111.jsonl.gz'), zlib.gzipSync('{}\n'));
  fs.writeFileSync(path.join(tmp4, '.engram', 'manifest.json'), '{"version":1,"chunks":[');   // roto
  sh4('add', '-A'); sh4('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'base con el índice roto');
  const baseIlegible = git(tmp4, ['rev-parse', 'HEAD']).trim();
  fs.writeFileSync(path.join(tmp4, '.engram', 'chunks', 'bbbb2222.jsonl.gz'), zlib.gzipSync('{}\n'));
  fs.writeFileSync(path.join(tmp4, '.engram', 'manifest.json'), JSON.stringify({ version: 1, chunks: [entrada('aaaa1111', 1)] }, null, 2));
  sh4('add', '-A'); sh4('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'ahora el índice parsea');
  const prBaseIlegible = revisar({ hoy: HOY_FIJO, repo: tmp4, base: baseIlegible });

  // 🔴 Base de merge, no punta de main: main repara el índice DESPUÉS
  // del fork; la rama, abierta antes, ni tocó esos ids. Contra la punta saldrían como «perdidas».
  const tmp5 = fs.mkdtempSync(path.join(os.tmpdir(), 'cigate-engram4-'));
  const sh5 = (...a) => gitOrThrow(tmp5, a);
  const commit5 = (m) => { sh5('add', '-A'); sh5('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', m); };
  fs.mkdirSync(path.join(tmp5, '.engram', 'chunks'), { recursive: true });
  sh5('init', '-q', '-b', 'main', '.');
  for (const id of ['aaaa1111', 'bbbb2222']) fs.writeFileSync(path.join(tmp5, '.engram', 'chunks', `${id}.jsonl.gz`), zlib.gzipSync('{}\n'));
  fs.writeFileSync(path.join(tmp5, '.engram', 'manifest.json'), JSON.stringify({ version: 1, chunks: [entrada('aaaa1111', 1)] }, null, 2));  // bbbb2222 huérfano heredado
  commit5('fork: 2 archivos, 1 entrada');
  sh5('checkout', '-q', '-b', 'rama');
  fs.writeFileSync(path.join(tmp5, '.engram', 'chunks', 'cccc3333.jsonl.gz'), zlib.gzipSync('{}\n'));
  fs.writeFileSync(path.join(tmp5, '.engram', 'manifest.json'), JSON.stringify({ version: 1, chunks: [entrada('aaaa1111', 1), entrada('cccc3333', 3)] }, null, 2));
  commit5('la rama agrega el suyo, bien declarado');
  sh5('checkout', '-q', 'main');
  fs.writeFileSync(path.join(tmp5, '.engram', 'manifest.json'), JSON.stringify({ version: 1, chunks: [entrada('aaaa1111', 1), entrada('bbbb2222', 2)] }, null, 2));
  commit5('main repara el huérfano después del fork');
  sh5('checkout', '-q', 'rama');
  const prContraMainReparado = revisar({ hoy: HOY_FIJO, repo: tmp5, base: 'main' });
  fs.rmSync(tmp5, { recursive: true, force: true });

  // 🔴 Los avisos del chequeo 5 llegan al CLI aunque no haya stories ni hallazgos:
  // el atajo «✅ ninguna story pasa a review/done» saldría ANTES de imprimirlos.
  // (tmp3 todavía existe acá: se borra más abajo junto con los otros). El aviso sale por stderr y el
  // CLI termina en 0, así que se capturan las DOS salidas con spawnSync — execFileSync sólo devuelve
  // stdout cuando el código es 0.
  const cliAviso = require('child_process').spawnSync(process.execPath, [...EN_AVISO, __filename, '--repo', tmp3, '--base', baseHeredada], { encoding: 'utf8' });
  const cliAvisoEngramOut = String(cliAviso.stdout || '') + String(cliAviso.stderr || '');

  // 🔴 Sin base de merge (historias sin ancestro común, clon shallow) → AVISA, no cae a la punta.
  const tmp6 = fs.mkdtempSync(path.join(os.tmpdir(), 'cigate-engram5-'));
  const sh6 = (...a) => gitOrThrow(tmp6, a);
  fs.mkdirSync(path.join(tmp6, '.engram', 'chunks'), { recursive: true });
  sh6('init', '-q', '-b', 'main', '.');
  for (const id of ['aaaa1111', 'bbbb2222']) fs.writeFileSync(path.join(tmp6, '.engram', 'chunks', `${id}.jsonl.gz`), zlib.gzipSync('{}\n'));
  fs.writeFileSync(path.join(tmp6, '.engram', 'manifest.json'), JSON.stringify({ version: 1, chunks: [entrada('aaaa1111', 1), entrada('bbbb2222', 2)] }, null, 2));
  sh6('add', '-A'); sh6('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'main: 2 de 2');
  sh6('checkout', '-q', '--orphan', 'huerfana');                       // historia SIN ancestro común
  fs.writeFileSync(path.join(tmp6, '.engram', 'manifest.json'), JSON.stringify({ version: 1, chunks: [entrada('aaaa1111', 1)] }, null, 2));
  sh6('add', '-A'); sh6('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'huérfana: 1 de 2');
  const prSinBaseComun = revisar({ hoy: HOY_FIJO, repo: tmp6, base: 'main' });
  fs.rmSync(tmp6, { recursive: true, force: true });

  // 🔴 Un archivo MOVIDO fuera de `.engram/` no esquiva el chequeo. `git diff --name-only` empareja el borrado con el
  // alta y lista sólo la ruta NUEVA: la vieja, que es
  // la que decide si el chequeo corre, no aparecería. Mover el índice (o un chunk) a otra carpeta dejaría la memoria sin
  // índice (o el índice con una entrada sin archivo) y el portón no diría nada. Dos repos: uno por el pull request,
  // otro por `--staged`.
  const memoryRepo = (prefix) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    const sh = (...a) => gitOrThrow(d, a);
    fs.mkdirSync(path.join(d, '.engram', 'chunks'), { recursive: true });
    sh('init', '-q', '-b', 'main', '.');
    for (const id of ['aaaa1111', 'bbbb2222']) fs.writeFileSync(path.join(d, '.engram', 'chunks', `${id}.jsonl.gz`), zlib.gzipSync(`{"id":"${id}"}\n`));
    fs.writeFileSync(path.join(d, '.engram', 'manifest.json'), JSON.stringify({ version: 1, chunks: [entrada('aaaa1111', 1), entrada('bbbb2222', 2)] }, null, 2));
    sh('add', '-A'); sh('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'base sana: 2 de 2');
    fs.mkdirSync(path.join(d, 'backup'));
    return { d, sh };
  };
  const tmp7 = memoryRepo('cigate-engram6-');
  const movedIndexBase = git(tmp7.d, ['rev-parse', 'HEAD']).trim();
  tmp7.sh('mv', '.engram/manifest.json', 'backup/manifest.json');
  tmp7.sh('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'el índice se muda de carpeta');
  const movedIndexPr = revisar({ hoy: HOY_FIJO, repo: tmp7.d, base: movedIndexBase });
  const tmp8 = memoryRepo('cigate-engram7-');
  tmp8.sh('mv', '.engram/chunks/bbbb2222.jsonl.gz', 'backup/bbbb2222.jsonl.gz');   // stageado, sin commitear
  const movedChunkStaged = revisar({ hoy: HOY_FIJO, repo: tmp8.d, staged: true });
  // el espejo: mover algo que no es de la memoria sigue sin leer nada del índice
  const tmp9 = memoryRepo('cigate-engram8-');
  fs.writeFileSync(path.join(tmp9.d, 'note.txt'), 'una nota cualquiera, con texto suficiente para que git la empareje\n');
  tmp9.sh('add', '-A'); tmp9.sh('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'una nota');
  const movedNoteBase = git(tmp9.d, ['rev-parse', 'HEAD']).trim();
  tmp9.sh('mv', 'note.txt', 'backup/note.txt');
  tmp9.sh('-c', 'user.email=b@b', '-c', 'user.name=b', 'commit', '-q', '-m', 'la nota se muda');
  const movedNotePr = revisar({ hoy: HOY_FIJO, repo: tmp9.d, base: movedNoteBase });
  for (const t of [tmp7, tmp8, tmp9]) fs.rmSync(t.d, { recursive: true, force: true });

  let cliEngram = 0;
  try { execFileSync(process.execPath, [...EN_AVISO, __filename, '--repo', tmp2, '--base', baseEngram], { stdio: 'ignore' }); }
  catch (e) { cliEngram = e.status; }
  // Sale 1 (hay hallazgo), así que execFileSync tira: el JSON viene igual por stdout.
  let jsonEngram = {};
  try { jsonEngram = JSON.parse(execFileSync(process.execPath, [...EN_AVISO, __filename, '--repo', tmp2, '--base', baseEngram, '--json'], { encoding: 'utf8' })); }
  catch (e) { try { jsonEngram = JSON.parse(String(e.stdout || '{}')); } catch { jsonEngram = {}; } }

  for (const d of [tmp2, tmp3, tmp4]) fs.rmSync(d, { recursive: true, force: true });

  fs.rmSync(tmp, { recursive: true, force: true });
  const reglas = (r) => r.hallazgos.map((h) => h.regla).sort();
  const checks = [
    ['una story a `done` sin nada en el repo → dos hallazgos', JSON.stringify(reglas(sinNada)) === JSON.stringify(['sin-constancia-de-revisores', 'sin-evidencia-de-cierre'])],
    ['🔴 la matriz, el self-audit y el plan manual solos NO son evidencia de cierre', reglas(soloMatriz).includes('sin-evidencia-de-cierre')],
    ['🔴 el ledger de smokes solo SÍ es evidencia de cierre (decisión del dev, 2026-09-06)', !reglas(conLedger).includes('sin-evidencia-de-cierre')],
    ['el gate E2E del proyecto (`<id>-e2e-gate-*.md`) sí lo es', !reglas(conGate).includes('sin-evidencia-de-cierre')],
    ['el smoke driven de UI (`<id>-ui-smoke-*.md`) también', !reglas(conUiSmoke).includes('sin-evidencia-de-cierre')],
    ['con evidencia de cierre queda sólo el de revisores', JSON.stringify(reglas(soloDod)) === JSON.stringify(['sin-constancia-de-revisores'])],
    ['con las dos cosas, limpio', completo.hallazgos.length === 0],
    ['las exenciones declaradas del dev se respetan', exenta.hallazgos.length === 0],
    ['una exención agregada sin su constancia en el repo frena', exentaSinConstancia.hallazgos.some((h) => h.regla === 'exencion-sin-constancia')],
    ['un frontmatter que no cierra se caza (las tools lo saltean en silencio)', reglas(roto).includes('frontmatter-roto')],
    ['una story que NO transiciona no se revisa', sinTransicion.revisadas.length === 0 && sinTransicion.hallazgos.length === 0],
    ['un reporte que menciona `story:` en el CUERPO no es una story rota', !medicion.hallazgos.some((h) => h.regla === 'frontmatter-roto')],
    ['un run posterior al corte SIN registro de autoría frena', reglas(postSinRoster).includes('sin-registro-de-autoria')],
    ['con el registro de autoría válido, limpio', postConRoster.hallazgos.length === 0],
    ['si el que implementó figura como revisor, frena', reglas(autoRevision).includes('revisor-es-el-autor')],
    // 🔴 La regla AVISA y no frena: lo que falló fue la regla, no lo que vigila. El caso no se borra
    // —sigue midiendo que la ve— y el canal es parte de lo que se afirma. Con TYCON_ROSTER_NAMES=block vuelve a hallazgos.
    ['un advisor con hallazgos que el registro no lista, AVISA y no frena',
      (incoherente.avisos || []).some((h) => h.regla === 'roster-incoherente')
      && !reglas(incoherente).includes('roster-incoherente')],
    ['…y con TYCON_ROSTER_NAMES=block vuelve a frenar', reglas(incoherenteFreno).includes('roster-incoherente')],
    // 🔴 La regla vuelve a frenar SOLA para lo que nació validado, sin llave y sin
    // día de corte: el hallazgo que trae su `tramo` pasó por la validación al escribirse.
    ['un hallazgo que SÍ se validó al escribirse (trae su tramo) frena sin llave',
      reglas(incoherenteValidado).includes('roster-incoherente')
      && !(incoherenteValidado.avisos || []).some((h) => h.regla === 'roster-incoherente')],
    ['las fuentes del propio pipeline (mech-check, adversarial-verify) NO frenan', sinteticas.hallazgos.length === 0],
    ['un registro ilegible frena (dato malo es peor que dato ausente)', reglas(ilegible).includes('registro-de-autoria-invalido')],
    ['un run ANTERIOR al corte sin registro no se reclama', !reglas(preCutoff).includes('sin-registro-de-autoria')],
    ['la otra forma del nombre (-YYYYMMDD-HHMM) también se lee como fecha', !reglas(preCutoffConHora).includes('sin-registro-de-autoria')],
    ['un run dir sin fecha en el nombre no se reclama', !reglas(sinFecha).includes('sin-registro-de-autoria')],
    ['🔴 el CLI SALE 1 con un frontmatter roto (no alcanza con que el motor lo detecte)', cliSalida === 1],
    ['🔴 --staged: una story que pasa a review en el ÍNDICE se caza antes del commit', reglas(stagedSinEvidencia).includes('sin-evidencia-de-cierre')],
    ['--staged: con su evidencia en el repo, limpio', stagedConEvidencia.hallazgos.length === 0],
    ['🔴 --staged: lo YA commiteado no se vuelve a reclamar en cada commit', stagedOtraCosa.revisadas.length === 0 && stagedOtraCosa.hallazgos.length === 0],
    ['🔴 el CLI --staged SALE 1 nombrando la regla (no por no poder comparar)', cliStaged.code === 1 && /sin-evidencia-de-cierre/.test(cliStaged.out)],
    ['…y sin la bandera, el MISMO estado sale 0 (el 1 vino de mirar el índice, no de otra cosa)', cliSinStaged === 0],
    ['🔴 --staged: `review → done` sin evidencia AVISA (queda en avisos, no en hallazgos)', stagedInterna.hallazgos.length === 0 && (stagedInterna.avisos || []).some((h) => h.regla === 'sin-evidencia-de-cierre')],
    ['--staged + TYCON_REVIEW_A_DONE=block: `review → done` FRENA', reglas(stagedInternaFreno).includes('sin-evidencia-de-cierre')],
    ['en el pull request (sin --staged) `review → done` sigue frenando', reglas(ciInterna).includes('sin-evidencia-de-cierre')],
    ['el CLI --staged SALE 0 ante `review → done` (avisa, no frena)', cliInterna === 0],
    // ── chequeo 5: el índice de memoria ──────────────────────────────────────────
    ['🔴 un PR que PIERDE entradas del índice de memoria frena, nombrando el id', reglas(prQuePierde).includes('indice-de-memoria-perdio-entradas')
      && prQuePierde.hallazgos.some((h) => /cccc3333/.test(h.mensaje))],
    ['la deriva HEREDADA del índice avisa y no frena (el PR no la causó)', prHeredado.hallazgos.length === 0
      && (prHeredado.avisos || []).some((h) => h.regla === 'indice-de-memoria-en-deriva')],
    ['un diff que no toca `.engram/` no lee nada del índice (cero costo, cero ruido)',
      prSinEngram.hallazgos.length === 0 && !(prSinEngram.avisos || []).some((h) => /indice-de-memoria/.test(h.regla)) && prSinEngram.engram === undefined],
    ['🔴 --staged: el mismo criterio antes de que el commit exista', reglas(stagedQuePierde).includes('indice-de-memoria-perdio-entradas')],
    ['la referencia vieja ilegible AVISA y no frena (ni lo da por bueno)', prBaseIlegible.hallazgos.length === 0
      && (prBaseIlegible.avisos || []).some((h) => h.regla === 'indice-de-memoria-no-comparable')],
    ['el CLI sale 1 y `--json` trae el bloque del chequeo 5', cliEngram === 1 && !!jsonEngram.engram && jsonEngram.engram.perdidas.includes('cccc3333')],
    ['🔴 se compara contra la BASE DE MERGE: main que repara el índice después del fork no frena a la rama', prContraMainReparado.hallazgos.length === 0],
    ['🔴 sin base de merge (historias sin ancestro común) AVISA «no pude comparar» — no cae a la punta ni frena', prSinBaseComun.hallazgos.length === 0
      && (prSinBaseComun.avisos || []).some((h) => h.regla === 'indice-de-memoria-no-comparable' && /base de merge/.test(h.mensaje))],
    ['🔴 un PR que MUEVE el índice de memoria a otra carpeta no esquiva el chequeo 5: avisa que no pudo comparar',
      (movedIndexPr.avisos || []).some((h) => h.regla === 'indice-de-memoria-no-comparable')],
    ['🔴 --staged: un chunk MOVIDO fuera de `.engram/chunks/` no esquiva el chequeo 5: la entrada sin archivo se avisa',
      (movedChunkStaged.avisos || []).some((h) => h.regla === 'indice-de-memoria-en-deriva' && /bbbb2222/.test(h.mensaje))],
    ['mover un archivo que no es de la memoria sigue sin leer nada del índice',
      movedNotePr.hallazgos.length === 0 && !(movedNotePr.avisos || []).some((h) => /indice-de-memoria/.test(h.regla)) && movedNotePr.engram === undefined],
    ['🔴 los avisos del chequeo 5 LLEGAN al CLI aunque no haya stories (el atajo ✅ no se los traga)', /indice-de-memoria/.test(cliAvisoEngramOut) && !/ninguna story pasa a review\/done/.test(cliAvisoEngramOut)],
  ];
  let bad = 0;
  for (const [n, ok] of checks) { console.log(`${ok ? '✅' : '❌'} selftest-ci-gate: ${n}`); if (!ok) bad++; }
  console.log(bad ? `❌ ${bad} rojos` : `✅ selftest-ci-gate: ${checks.length}/${checks.length} verdes`);
  return bad ? 1 : 0;
}

/**
 * `--only-signed-records`: la regla del cuadro sola, con la misma fase del repo y la misma salida que en el portón entero. Y
 * los registros del modo de la base que el pedido cambia o borra: un borrado no deja una línea nueva que mirar, y en un
 * pedido que sólo trae código el portón entero no corre.
 */
function soloConstancias({ repo, base, staged }) {
  const fase = WMG.faseDelPorton({ repo });
  const c = revisarConstancias({ repo, base, staged, fase });
  const tocados = fase === 'apagado' ? [] : WMG.registrosTocados(repo, WMG.registrosDelPedido({ repo, base, staged, desdeHead: true }));
  const frena = fase === 'freno';
  if (process.argv.includes('--json')) {
    const todo = { ...c, [frena ? 'hallazgos' : 'avisos']: [...(frena ? c.hallazgos : c.avisos), ...tocados] };
    console.log(JSON.stringify({ repo, base: staged ? 'HEAD' : base, staged, ...todo }, null, 2));
    return todo.hallazgos.length ? 1 : 0;
  }
  const dicho = (v) => (v ? `: ${v.detalle}` : '');
  if (tocados.length) {
    console.error(frena ? '\n❌ tycon-ci-gate — los registros del modo de trabajo que la base ya tiene:' : `\n⚠️  AVISO — los registros del modo de trabajo que la base ya tiene (avisa; ${desdeCuando(repo)}, frena):`);
    for (const h of tocados) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
  }
  if (c.avisos.length) {
    console.error('\n⚠️  AVISO — constancias nuevas que no corresponden a un cuadro del dueño (la regla avisa; en freno, frena):');
    for (const h of c.avisos) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
  }
  if (c.hallazgos.length) {
    console.error(`\n❌ tycon-ci-gate — ${c.hallazgos.length} constancia(s) que no corresponden a un cuadro del dueño${dicho(c.verificacion[0])}:`);
    for (const h of c.hallazgos) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
  }
  if (c.hallazgos.length || (frena && tocados.length)) return 1;
  if (c.avisos.length) console.log(`tycon-ci-gate: la regla del cuadro avisa y deja pasar${dicho(c.verificacion[0])}.`);
  else console.log(`✅ tycon-ci-gate: constancias con su cuadro${c.verificacion.length ? dicho(c.verificacion[0]) : ': el cambio no trae constancias nuevas'}.`);
  return 0;
}

function main() {
  if (process.argv.includes('--selftest')) return selftest();
  const arg = (n, def) => { const i = process.argv.indexOf(n); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def; };
  const repo = path.resolve(arg('--repo', process.cwd()));
  // `--staged` = el mismo control, corrido por git antes de que el commit exista. Ignora `--base`
  // a propósito: en un pre-commit lo de antes es siempre el último commit, no una rama remota.
  const staged = process.argv.includes('--staged');
  const base = arg('--base', process.env.TYCON_CI_BASE || 'origin/main');
  // sólo la regla del cuadro: la pasada propia de la revisión de un pedido, que corre siempre con el código de la base
  // (scripts/ci/controls-from-base.json, `not_covered_by_approval`), porque mira las constancias mismas
  if (process.argv.includes('--only-signed-records')) return soloConstancias({ repo, base, staged });
  // el texto del pedido (lo trae la plantilla de cada plataforma, que lo lee aparte) y el resumen de la compilación
  const prBody = arg('--pr-body', null);
  const resumenEn = arg('--summary', null);
  // la CI marca un pedido que viene de una copia ajena del repo (un fork): `true` o `1`. Cualquier otro valor es de la casa
  const r = revisar({ repo, base, staged, prBody, deAfuera: /^(true|1)$/.test(process.env.TYCON_FROM_FORK || '') });
  if (r.modo && resumenEn) {
    const delModo = [...r.hallazgos, ...(r.avisos || [])].filter((h) => /^modo-/.test(h.regla));
    try { fs.writeFileSync(resumenEn, WMG.resumen(r.modo, delModo)); } catch (e) { console.error(`⚠ tycon-ci-gate: no pude escribir el resumen del modo en ${resumenEn} (${e.code || e.message})`); }
  }
  // lo que el pedido afloja con la configuración del repo, en la salida y en el resumen del pedido (decisión 341)
  const aflojados = (r.aflojados || []).map(renglonDeAflojado);
  if (aflojados.length && resumenEn) {
    try { fs.appendFileSync(resumenEn, `\n### Controles del repo que cambia este pedido\n\n${aflojados.join('\n')}\n`); } catch (e) { console.error(`⚠ tycon-ci-gate: no pude escribir en el resumen lo que el pedido afloja (${e.code || e.message})`); }
  }
  if (aflojados.length && !process.argv.includes('--json')) console.log(`tycon-ci-gate: el pedido cambia controles del repo con su configuración (no frena: lo decide el dev):\n${aflojados.map((l) => `   ${l}`).join('\n')}`);

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ repo, base: staged ? 'HEAD' : base, staged, ...r }, null, 2));
    return r.error || r.hallazgos.length ? 1 : 0;
  }
  if (r.modo) {
    console.log(`tycon-ci-gate: modo de trabajo (${r.modo.fase}; nivel: ${r.modo.verificacion}, la CI no ve el registro de aprobaciones de la máquina):`);
    r.modo.renglones.forEach((l, i) => { console.log(`   ${l}`); console.log(`     ${r.modo.noTuvo[i]}`); if (r.modo.sinComprobar[i]) console.log(`     ${r.modo.sinComprobar[i]}`); });
    if (r.modo.deAfuera || !r.modo.renglones.length) console.log(`   ${r.modo.deAfuera || r.modo.sinModo || 'sin registro del modo aceptado'}`);
    for (const p of r.modo.perdonados || []) console.log(`   No se pide ${p}`);
    if (r.modo.linea === 'no-comparada') console.log(`   ${WMG.SIN_CUERPO}`);
    const avisosDelModo = (r.avisos || []).filter((h) => /^modo-/.test(h.regla));
    if (avisosDelModo.length) {
      console.error(`\n⚠️  AVISO — el modo de trabajo del pedido (avisa; ${desdeCuando(repo)}, frena):`);
      for (const h of avisosDelModo) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
    }
  }
  if (r.error) {
    console.error(`⚠ tycon-ci-gate: ${r.error} — no se pudo revisar nada. NO se da por bueno.`);
    for (const h of [...r.hallazgos, ...(r.avisos || [])]) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
    return 1;
  }
  // 🔴 `&& !r.hallazgos.length`: un atajo que saliera 0 en cuanto no hay stories EN TRANSICIÓN, sin mirar los
  // hallazgos, tiraría el hallazgo de `frontmatter-roto`, que aparece SIN transición: una story cuyo frontmatter
  // no se puede leer no puede verse pasando a `done`, por definición. El CI vería ✅ y exit 0; el
  // mismo input con --json saldría 1.
  const dondeMira = staged ? 'lo que estás por commitear' : 'este diff';
  // 🔴 El atajo verde sólo vale si TAMPOCO hay avisos: si saliera
  // antes del bloque de avisos, todo aviso del chequeo 5 —«no pude comparar el índice de
  // memoria», «deriva heredada»— se tragaría y el portón imprimiría ✅. Nunca se da por bueno
  // lo que no se pudo medir.
  if (r.engram && r.engram.estado === 'indice-local') console.log(`ℹ️  índice de memoria: ${r.engram.motivo} (no se compara).`);
  // Lo que dice toda línea verde: el visto bueno es «hay archivos con el nombre correcto y lo que el servidor verificó
  // él mismo», no «se probó».
  const SIN_REEJECUTAR = 'El servidor no re-ejecutó nada: no compiló, no corrió pruebas ni levantó la app.';
  // Las historias mudadas de otro repo: su propio bloque, antes de todo, porque el portón no les revisó nada
  const mudadas = r.mudanzas || [];
  if (mudadas.length) {
    const origenes = [...new Set(mudadas.map((m) => `${m.origen.repo} @ ${m.origen.commit.slice(0, 12)} (${m.manifiesto})`))];
    console.log(`tycon-ci-gate: ${mudadas.length} historia(s) mudada(s) de otro repo, idénticas al manifiesto: ${origenes.map((o) => WMG.seguro(textoDeAfuera(o))).join(' · ')}`);
    for (const m of mudadas) console.log(`   · ${m.story} — ${m.archivo}`);
    console.log('   El portón no les revisó evidencia, exenciones ni revisores: ya los tuvieron en el origen. Lo que vale la mudanza es la aprobación del dueño del código en este pedido.');
  }
  const avisosDeMudanza = (r.avisos || []).filter((h) => h.regla === 'mudanza-no-aplica');
  if (avisosDeMudanza.length) {
    console.error('\n⚠️  AVISO — historias que el manifiesto de la mudanza nombra y no cuentan como mudadas (se revisan con las reglas de siempre):');
    for (const h of avisosDeMudanza) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
  }
  if (!r.revisadas.length && !r.hallazgos.length && !(r.avisos || []).length) {
    console.log(`✅ tycon-ci-gate: ninguna story pasa a review/done en ${dondeMira} (${r.archivos} .md mirados). ${SIN_REEJECUTAR}`);
    return 0;
  }
  const verif = r.verificacion || [];
  const enPalabras = (lista) => lista.map((v) => `${v.chequeo.replace(/-/g, ' ')}: ${NIVEL_EN_PALABRAS[v.nivel] || v.nivel}${v.detalle ? `: ${v.detalle}` : ''}`).join(' · ');
  if (r.revisadas.length) {
    console.log(`tycon-ci-gate: ${r.revisadas.length} story(s) declarándose lista(s):`);
    for (const s of r.revisadas) {
      console.log(`   · ${s.story} (${s.de} → ${s.a}) — ${s.archivo}`);
      const deLaStory = verif.filter((v) => v.archivo === s.archivo);
      if (deLaStory.length) console.log(`     chequeos: ${enPalabras(deLaStory)}`);
    }
  }
  const delRepo = verif.filter((v) => v.story === null);
  if (delRepo.length) console.log(`   chequeos del repo: ${enPalabras(delRepo)}`);
  const exen = r.exenciones || [];
  if (exen.length) {
    console.log(`   ${exen.length} exención(es): ${exen.map((e) => `${e.campo} (razón: ${e.razon ? textoDeAfuera(e.razon) : 'FALTA'})`).join(' · ')}`);
    console.log('   (la razón la escribe la story; el servidor no sabe quién autorizó la exención)');
  }
  for (const a of r.aprobaciones || []) {
    const total = a.manual + a.automatica;
    if (!total) continue;
    console.log(`   aprobaciones de ${a.story}: ${a.manual} ${a.manual === 1 ? 'manual' : 'manuales'} · ${a.automatica} ${a.automatica === 1 ? 'automática' : 'automáticas'}${a.sinNombrar ? ` (${a.sinNombrar} sin nombrar)` : ''}`);
  }
  const avisosDeStory = (r.avisos || []).filter((h) => !/^indice-de-memoria/.test(h.regla) && h.regla !== 'roster-incoherente' && h.regla !== 'storyid-sin-story' && !/^reviewer-/.test(h.regla) && h.regla !== 'sin-registro-de-aprobaciones' && h.regla !== 'exencion-sin-razon' && !h.porFecha && h.regla !== 'carpeta-fecha-contradictoria' && !h.porFechaAtada && h.regla !== 'evidencia-atada-otro-repo' && h.regla !== REGLA_DEL_CUADRO && h.regla !== 'pruebas-sin-rutas-no-medido' && h.regla !== 'mudanza-no-aplica' && !/^modo-/.test(h.regla));
  // Las constancias sin su cuadro: su propio bloque, porque no dependen de una historia ni de su estado
  const avisosDeCuadro = (r.avisos || []).filter((h) => h.regla === REGLA_DEL_CUADRO);
  if (avisosDeCuadro.length) {
    console.error('\n⚠️  AVISO — constancias nuevas que no corresponden a un cuadro del dueño (la regla avisa; en freno, frena):');
    for (const h of avisosDeCuadro) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
  }
  // Las pruebas del pedido que no se pudieron mirar: su propio bloque, porque no dependen de una historia
  const avisosDeRutas = (r.avisos || []).filter((h) => h.regla === 'pruebas-sin-rutas-no-medido');
  if (avisosDeRutas.length) {
    console.error('\n⚠️  AVISO — no se pudo mirar si las pruebas del pedido cargan algo de la máquina o del arnés (no medido):');
    for (const h of avisosDeRutas) console.error(`   · [${h.regla}] ${h.mensaje}`);
  }
  // Lo que el portón empieza a frenar con la lectura por git y del veredicto: su propio bloque, por la fecha.
  const avisosPorFecha = (r.avisos || []).filter((h) => h.porFecha);
  if (avisosPorFecha.length) {
    console.error(`\n⚠️  AVISO — lo que el portón empieza a frenar (avisa hasta el ${STRICT_EVIDENCE_FROM}; desde ese día frena):`);
    for (const h of avisosPorFecha) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
  }
  // La evidencia atada al cambio, con su propia fecha, y la que no se puede verificar desde este repo.
  const avisosAtada = (r.avisos || []).filter((h) => h.porFechaAtada);
  if (avisosAtada.length) {
    console.error(`\n⚠️  AVISO — la evidencia atada al cambio (avisa hasta el ${EVIDENCE_BOUND_FROM}; desde ese día frena):`);
    for (const h of avisosAtada) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
  }
  const avisosDeOtroRepo = (r.avisos || []).filter((h) => h.regla === 'evidencia-atada-otro-repo');
  if (avisosDeOtroRepo.length) {
    console.error('\n⚠️  AVISO — evidencia atada al cambio que este repo no puede verificar (no frena):');
    for (const h of avisosDeOtroRepo) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
  }
  const avisosDeFecha = (r.avisos || []).filter((h) => h.regla === 'carpeta-fecha-contradictoria');
  if (avisosDeFecha.length) {
    console.error('\n⚠️  AVISO — carpetas de ejecución cuya fecha en el nombre no coincide con la de git (no frena):');
    for (const h of avisosDeFecha) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
  }
  // Su propio bloque: no depende de `review → done` ni de TYCON_REVIEW_A_DONE, sino de una fecha.
  const avisosDeExencion = (r.avisos || []).filter((h) => h.regla === 'exencion-sin-razon');
  if (avisosDeExencion.length) {
    console.error(`\n⚠️  AVISO — exenciones sin su razón (avisa hasta el ${EXEMPT_REASON_FROM}; desde ese día frena):`);
    for (const h of avisosDeExencion) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
  }
  const avisosDeAprobaciones = (r.avisos || []).filter((h) => h.regla === 'sin-registro-de-aprobaciones');
  if (avisosDeAprobaciones.length) {
    console.error('\n⚠️  AVISO — ejecuciones sin registro de aprobaciones (no frena):');
    for (const h of avisosDeAprobaciones) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
  }
  // Este aviso tiene su propio encabezado: el de `review → done` no le corresponde, porque no depende de
  // TYCON_REVIEW_A_DONE=block ni del pull request.
  const avisosDeStoryId = (r.avisos || []).filter((h) => h.regla === 'storyid-sin-story');
  if (avisosDeStoryId.length) {
    console.error('\n⚠️  AVISO — archivos que se parecen a una story pero el arnés no los trata como tal:');
    for (const h of avisosDeStoryId) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
    console.error('   Avisa y no frena, en ningún lado: un archivo con `storyId:` puede no ser una story.');
  }
  const avisosDeMemoria = (r.avisos || []).filter((h) => /^indice-de-memoria/.test(h.regla));
  // Su propio bloque: el encabezado de los otros avisos habla de `review → done`, y éste no tiene
  // nada que ver con esa transición. Un aviso bajo el título equivocado se lee como otra cosa.
  const avisosDeNombres = (r.avisos || []).filter((h) => h.regla === 'roster-incoherente');
  if (avisosDeNombres.length) {
    console.error('\n⚠️  AVISO — el registro de revisores no coincide con quién firmó los hallazgos:');
    for (const h of avisosDeNombres) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
    console.error('   Avisa y no frena desde el 2026-09-22: en sus dos apariciones falló ella, no lo');
    console.error('   que vigila (la última frenó 5 stories sanas de un producto). Las otras');
    console.error('   reglas del registro —que exista, que se lea, que el autor no sea el revisor—');
    console.error('   siguen frenando. Vuelve a frenar con TYCON_ROSTER_NAMES=block.');
  }
  const avisosDeRevisores = (r.avisos || []).filter((h) => /^reviewer-/.test(h.regla));
  if (avisosDeRevisores.length) {
    console.error('\n⚠️  AVISO — cambios de revisores (no frena):');
    for (const h of avisosDeRevisores) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
  }
  if (avisosDeStory.length) {
    console.error(`\n⚠️  AVISO — review → done sin evidencia completa (hoy avisa; con TYCON_REVIEW_A_DONE=block bloquea):`);
    for (const h of avisosDeStory) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
    console.error('   Es la transición interna: el paso a `review` ya se juzgó. El portón del pull request SÍ la frena.');
  }
  if (avisosDeMemoria.length) {
    console.error(`\n⚠️  AVISO — el índice de memoria de engram (no frena, pero NO es «está bien»):`);
    for (const h of avisosDeMemoria) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
  }
  if (!r.hallazgos.length) { console.log(`${r.avisos && r.avisos.length ? '✅ Nada que frene (el aviso de arriba se mide, no frena).' : '✅ Todas traen su evidencia en el repo: los archivos con el nombre correcto y lo que el servidor verificó él mismo (arriba, chequeo por chequeo).'} ${SIN_REEJECUTAR}`); return 0; }
  console.error(`\n❌ tycon-ci-gate — ${r.hallazgos.length} problema(s):`);
  for (const h of r.hallazgos) console.error(`   · [${h.regla}] ${h.archivo}: ${h.mensaje}`);
  if (staged) {
    console.error('\n   Esto todavía no se commiteó: arreglalo ahora y volvé a intentar. Si de verdad');
    console.error('   corresponde, la salida es declararlo en el frontmatter de la story (arriba dice');
    console.error('   cuál), que queda escrito y se ve en el pull request. El portón del servidor va a');
    console.error('   pedir exactamente lo mismo cuando el commit llegue.');
  } else {
    // 🔴 Este texto no afirma dónde corre cada capa: un mensaje de error que afirma dónde corre otra capa se pudre
    // con el próximo cambio (por ejemplo, `roster-incoherente` tiene su contraparte local en `revisarRosterLocal` de
    // `on-pre-commit.js`). Dice lo único que este proceso sabe de verdad: que el commit llegó hasta acá.
    console.error('\n   Estos controles tienen contraparte en la máquina, en el pre-commit del arnés.');
    console.error('   Que hayan llegado acá significa que ese commit no pasó por ella: otra máquina,');
    console.error('   la web de Azure DevOps, hooks salteados, o una copia del arnés desactualizada.');
    console.error('   (`roster-incoherente` en la máquina AVISA y no frena, salvo TYCON_ROSTER_NAMES=block:');
    console.error('   podés haber commiteado con el aviso delante.)');
  }
  return 1;
}

// 🔴 `process.exitCode`, NO `process.exit()`. Este guión lo ejecuta otro proceso y le parsea la
// salida; en Node las escrituras a una tubería son ASINCRÓNICAS y `process.exit()` mata el proceso
// con parte de lo escrito todavía en el aire: un informe de ~9800 bytes llega cortado en 8192 y el consumidor lo
// lee como «no pude», nunca como un error. `main` acá es sincrónica y no deja manejadores abiertos, así que con `exitCode` el
// proceso termina solo, cuando terminó de escribir.
if (require.main === module) process.exitCode = main();
// `mdDelDiff` y `contenidoEn` se exportan para que `cierre-recortado` T12 pueda
// EJECUTARLAS en vez de comparar sus bytes contra `main`. Comparar texto no distingue una mejora
// de un deterioro: cualquier cambio sale rojo.
module.exports = { renglonDeAflojado, EXEMPT_REASON_FROM, STRICT_EVIDENCE_FROM, EVIDENCE_BOUND_FROM, evidenciaDeclaraFail, fechaDeCarpeta, NIVELES, nivelDelExamen, nivelDeBusqueda, nivelDelIndice, razonDe, llaveFrena, revisar, revisarAprobaciones, frontmatter, declaraSerStory, escalar, hayEvidencia, prefijoDeEvidencia, runDirsDeStory, validarRoster, advisoresEnFindings, FUENTES_SINTETICAS, esEvidenciaDeCierre, NO_ES_EVIDENCIA_DE_CIERRE, ES_EVIDENCIA_ADEMAS, mdDelDiff, contenidoEn, revisarConstancias, RUTAS_DEL_CATALOGO, REGLA_DEL_CUADRO };
