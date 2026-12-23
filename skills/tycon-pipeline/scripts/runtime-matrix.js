#!/usr/bin/env node
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('./lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('./lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
/**
 * runtime-matrix.js — Matriz de verificación RUNTIME por AC (regla DODRT-C6).
 *
 * **Por qué existe**: un gate que mide "el spec E2E declarado terminó exit 0" no dice
 * "qué ACs quedaron ejercitados en runtime": un gate con 1 spec que cubre 6 de 22 ACs
 * observables pasaría igual. La lista de lo NO probado tiene que ser un artefacto del
 * pipeline (no algo que existe solo si el usuario la pide), y las capas por-AC que validan
 * PROSA escrita por el agente (`la evidencia menciona "AC #N"`) no prueban ejecuciones.
 *
 * **Qué hace**: computa, por cada AC de la story, su evidencia REAL de ejecución:
 *   - RUNTIME  — cubierto por un E2E con gate PASS (artefacto `<sid>-e2e-gate-*.md` de
 *                e2e-gate.sh, exit code real) o por un smoke registrado con exit 0 vía
 *                `smoke-run.sh` (ledger `<sid>-smoke-ledger.jsonl` + espejo en gates.log).
 *   - CODE     — cubierto SOLO por tests unit/integration (artefacto tests-result.json
 *                de test-gate.sh con suite_green). El código está probado; nadie lo
 *                ejercitó corriendo de verdad.
 *   - SIN-EVIDENCIA — ningún artefacto de ejecución lo respalda.
 *
 * **Imagen de pantalla**: un AC de pantalla —lo que el cliente ve— sólo es RUNTIME con además una captura
 * o una grabación (.webm) del navegador real atada a ese AC. Sin ella queda SIN-EVIDENCIA, con el motivo y cómo sacarla.
 * Es "de pantalla" todo AC de una story que cablea interfaz (lib/ui-signal.js), salvo el marcado `@sin-pantalla`; en una
 * story sin interfaz, sólo el marcado `@pantalla`. La imagen sale de dos lugares, los dos ya contados por la matriz:
 *   - el portón E2E: `<clave>-captures-<ts>/captures.json` (lo escribe e2e-evidence.js) ata cada imagen a los `@ac-N`
 *     del título del test que la sacó;
 *   - el humo: `smoke-run.sh --capture <archivo>` la copia a la evidencia y sella su sha256 en el registro y en el espejo.
 * Rige para las stories que arrancan después de VISUAL_EVIDENCE_FROM; las que arrancaron antes reciben un aviso.
 *
 * **La regla**: la matriz está VERDE solo si cada AC es RUNTIME, o si el resto está declarado
 * materialmente imposible de verificar corriendo la app Y el USUARIO lo aprobó desde su terminal:
 *
 *   runtime_not_verifiable:          # en el frontmatter de la story, lo escribe quien la escribe
 *     - ac: 6
 *       reason: "<por qué no se puede ejercer corriendo>"
 *       covered_by: T6              # el test que lo cubre igual
 *
 *   + `marker.js runtime-waiver <story>` — la firma del dev, por TTY, en `<repo>/.tycon/runtime-waivers.jsonl`
 *     (lib/runtime-waiver.js; veredicto WAIVED-USER). El agente no tiene TTY: no puede firmar.
 *   + o, sin la firma, la noche: su prueba ya está en main, en una suite de las diarias, y la última noche, de hace
 *     menos de 36 h, la corrió en verde (lib/nightly-green.js; veredicto COVERED-NIGHTLY). Una noche roja, vieja o sin
 *     foto la vuelve a pedir.
 *
 * La firma engancha por la declaración (razón + test que lo cubre) y por el hash de la matriz: si cambian, la
 * firma deja de aplicar sola. Un AC sin evidencia y NO declarado (NOT-RUN) no se puede firmar: hay que correrlo.
 *
 * Un `runtime_verification_ack:` en el frontmatter no abre nada: lo podía escribir el agente,
 * así que no cuenta como perdón.
 *
 * Staleness (por clase de artefacto — calibrado con la regla de tests del equipo):
 *   - e2e gate / smoke ledger MÁS VIEJOS que el último edit de código → NO cuentan
 *     (re-correrlos es barato y scoped). Una fecha nueva sobre un archivo igual al del commit de la evidencia no es un
 *     edit: git la reescribe en cada cambio de rama. La regla: lib/evidence-vs-commit.js.
 *   - tests-result.json más viejo que el código → WARNING, sigue contando: regenerarlo
 *     es la full suite, que por regla del equipo corre SOLO en el merge-gate
 *     (test-execution-discipline: una suite completa puede congelar la máquina del dev).
 *
 * Uso:
 *   node runtime-matrix.js --story <abs path .md> [--workspace-root <dir>]
 *        [--evidence-dir <dir>] [--json] [--no-write]
 *
 * Exit: 0 = verde (todo RUNTIME o resto ackeado válido) · 1 = rojo · 2 = error
 * estructural (story ilegible / sin ACs ni tabla) — FAIL CLOSED, nunca "no pude leer,
 * paso". Enforcement: `marker.js run-check acmatrix -- node runtime-matrix.js ...`
 * (complete-step prepare-commit lo exige verde) + `on-pre-commit.js` re-computa en vivo en
 * transiciones a review/done (no confía en el .md escrito — recalcula).
 */

const fs = require('fs');
const path = require('path');
const { stateDir: stateDirOf } = require('./lib/state-dir.js');   // la carpeta del estado, de una sola pieza
const os = require('os');
const crypto = require('crypto');
const smokeSecrets = require(path.join(__dirname, 'lib', 'smoke-secrets.js'));
const e2eEvidence = require(path.join(__dirname, 'lib', 'e2e-evidence.js'));
const evidenceVsCommit = require(path.join(__dirname, 'lib', 'evidence-vs-commit.js'));
const simulatedServer = require(path.join(__dirname, 'lib', 'simulated-server.js'));
const smokeMeasures = require(path.join(__dirname, 'lib', 'smoke-measures.js'));

// Desde cuándo un AC de pantalla sin imagen bloquea: las stories que arrancaron antes de esta hora no se frenan a mitad
// de su trabajo y reciben un aviso. Es la hora en que se publica la regla.
const VISUAL_EVIDENCE_FROM = '2026-10-18T20:00:00Z';
// Desde cuándo una prueba con el servidor simulado no cuenta como prueba en vivo; antes, sólo avisa. Es la hora en que
// se publica la regla.
const SIMULATED_SERVER_FROM = '2026-11-06T00:00:00Z';
// Lo que vale como imagen en la carpeta del E2E (las capturas de Playwright y su video) y en la del humo.
const VISUAL_E2E_FILE_RE = /\.(png|jpe?g|webp|gif|webm)$/i;
const VISUAL_SMOKE_FILE_RE = /\.(png|webm)$/i;

const RUNTIME_NIVEL_RE = /e2e|smoke|runtime|playwright/i;
// Una prueba con Nivel `staging` se comprueba en staging, después del merge: su criterio no frena antes, y en done pide
// un humo corrido con `--environment staging`
const STAGING_NIVEL_RE = /^\s*staging\b/i;
// ¿La fila en vivo dice que se corre con un humo? Por su nivel, por la marca `[smoke]` o por nombrar `smoke-run`. Una que
// nombra un portón de navegador (su archivo de prueba, `e2e-gate` o el nivel Playwright) se corre con él: un humo no la da
// por corrida. La palabra Playwright en el escenario no alcanza: un humo también puede abrir un navegador. Un `.spec.sh` es
// un guion de consola, no una prueba de navegador.
const declaraHumo = (r) => (/^[`*_\s]*smoke\b/i.test(r.nivel || '') || /\[smoke\]|\bsmoke-run\b/i.test(r.raw))
  && !/playwright/i.test(r.nivel || '') && !/\.(spec(?!\.sh\b)|cy)\b|\be2e-gate\b/i.test(r.raw);
// El código es el de lib/code-files.js (con lo que sume la organización); la matriz suma `.sql` (migraciones).
const codeFilesLib = require('./lib/code-files.js');
function isCodeFile(f, { extra } = {}) {
  const ex = extra !== undefined ? extra : require('./lib/stack-config.js').orgExtra();
  return codeFilesLib.isCode(f, { extra: ex }) || codeFilesLib.extOf(f) === '.sql';
}
const CODE_FILE_RE = { test: (f) => isCodeFile(f) };
// Lado FE por STACK, no por producto: `.tsx` y vitest son señal genérica, y
// `.test.ts(x)` es el naming de vitest. `.test.js` es node --test BACKEND: tomarlo como señal FE
// (`.test.`) obligaría a las filas backend a buscar una suite FE que no existe.
// Los nombres de producto no van acá: cada repo declara su lado en
// `.tycon/advisors.yaml → evidence.fe_paths` y kindOf() los toma de ahí.
// Una pantalla en Svelte o Vue es lado FE igual que una en React.
const GENERIC_FE_RE = /\.tsx|\.jsx\b|\.svelte\b|\.vue\b|\.test\.tsx?\b|vitest/i;
function kindOf(s, fePaths) {
  const str = String(s || '');
  return (fePaths || []).some((t) => str.includes(t)) || GENERIC_FE_RE.test(str) ? 'fe' : 'be';
}

// ---------------------------------------------------------------- la historia de una rama

// Las historias del repo, para saber de qué historia es una rama. Un recorrido a medias es «no sé»: una rama de una historia
// que no se vio se leería como de nadie, o como de la equivocada.
function catalogoDeHistorias(repoRoot, real) {
  const discovery = require(path.join(__dirname, 'lib', 'story-discovery.js'));
  const d = discovery.discoverStories(repoRoot, { cache: false });
  if (d.partial) return null;
  return [...d.stories, ...(d.excluded || [])].filter((s) => s && s.path && s.id)
    .map((s) => ({ numero: String(s.id), archivo: real(path.resolve(repoRoot, s.path)) }));
}

// Cuántas fusiones nombra el aviso de un archivo: lo que cargan las pruebas puede haber cambiado decenas de veces.
const TOPE_DE_FUSIONES = 5;
// Por qué una evidencia que no cuenta puede contar por el código con que la historia entró a main.
const MOTIVOS_DE_LA_ENTRADA = new Set(['otra-version', 'cambio-posterior', 'otro-repo']);
const RIESGO_SIN_COBERTURA = 'si otra historia lo rompe, ninguna prueba de noche lo va a avisar';

// Por qué una evidencia siguió contando aunque el archivo cambió: lo que el control afloja se dice.
// Los motivos del juez que dicen que el archivo cambió desde la evidencia (lib/evidence-vs-commit.js): los demás dicen que
// no se pudo comparar.
const CAMBIOS_DEL_ARCHIVO = new Set(['cambio-posterior', 'otro-repo', 'sin-commitear', 'otra-version']);

function avisoDeLoQueContó({ rel, via, fusion, commit, historia, regla, ajenas, sinHistoria, carga, repo, ejercita }) {
  if (regla === 'repo-no-ejercitado') return `${rel}: cambió en ${repo}, y el humo dice que ejercita sólo ${ejercita.join(', ')} → la evidencia sigue contando.`;
  if (regla === 'archivo-no-ejercitado') return `${rel}: cambió, y según la columna Archivos de la tabla de pruebas no lo ejercita ninguna prueba de los criterios de esta evidencia → sigue contando.`;
  if (regla === 'entrada') {
    // el código declarado nombra todas sus fusiones; lo que carga una prueba puede haber cambiado decenas de veces
    const tope = (l) => (carga && l.length > TOPE_DE_FUSIONES ? `${l.slice(0, TOPE_DE_FUSIONES).join(', ')} y ${l.length - TOPE_DE_FUSIONES} más` : l.join(', '));
    const despues = [
      ajenas.length ? `otra historia: ${tope(ajenas.map((a) => `${a.commit} (${a.historia})`))}` : null,
      sinHistoria.length ? `sin historia conocida: ${tope(sinHistoria)}` : null,
    ].filter(Boolean).join(' · ');
    const inicio = commit ? `entró igual a lo probado en ${commit}` : 'ya estaba en main como se probó';
    return `${rel}${carga ? ` (lo carga ${carga})` : ''}: ${inicio}${despues ? `; después lo cambiaron: ${despues}` : ''} → la evidencia sigue contando.`;
  }
  if (via === 'solo-marcas') return `${rel}: esta historia sólo le cambió marcas @story/@ac → la evidencia sigue contando.`;
  return via
    ? `${rel}: lo trajo la fusión ${fusion} de esta historia, igual a como estaba su rama a la hora de la evidencia; se supone que la evidencia corrió sobre esa rama → sigue contando.`
    : `${rel}: lo cambió el commit ${commit} de la historia ${historia}, sólo en una prueba → la evidencia sigue contando.`;
}

/**
 * Las tandas bloqueadas a las que la historia ata un archivo, o null. Un archivo a crear de una tanda bloqueada todavía
 * no existe, y no por eso se deja de saber si el código cambió: no anula la evidencia. Se ata con lo que la historia
 * escribe: el comentario de su renglón en la lista que nombra la tanda (`# tanda` y su nombre o su letra), una fila
 * de la tabla de pruebas de esa tanda (`tests_pending`) o una tarea de esa tanda (`tasks_pending`) que lo nombra. Vale sólo si TODAS las tandas que lo
 * nombran están bloqueadas: uno que nombra también la que se entrega, o ninguna, sigue sin poder leerse.
 */
function tandasBloqueadasDe(content, rel) {
  const atadas = tandasQueNombran(content, rel);
  if (!atadas.length || atadas.some((t) => t.status !== 'blocked')) return null;
  return atadas.map((t) => t.name);
}

/**
 * Las tandas que atan `rel`, si son todas otras que las medidas (`pedidas`) y ninguna está hecha; si no, null. Un archivo
 * que nombra la tanda medida, una hecha o ninguna sigue siendo código de lo que se mide.
 */
function tandasNoMedidasDe(content, rel, pedidas, hechasEnLaCopia = new Set()) {
  const atadas = tandasQueNombran(content, rel);
  if (!atadas.length || atadas.some((t) => pedidas.includes(t.name) || String(t.status || '').toLowerCase() === 'done' || hechasEnLaCopia.has(t.name))) return null;
  return atadas.map((t) => t.name);
}

// La regla de atar un archivo a una tanda vive en lib/batch-scope.js: la parte que se programa y la matriz la usan igual
const { sinPunto, renglonesDeLista, esRegistroDeCorrida, tandasQueNombran, filasQueNombran } = require(path.join(__dirname, 'lib', 'batch-scope.js'));

/**
 * Las tandas a las que la historia ata un archivo que cambió la corrida. `c` es la ruta que da git, relativa a
 * `codeRepo`; la historia puede escribirla desde otro lugar (la carpeta de arriba, un hermano): se comparan como rutas
 * reales absolutas contra cada renglón de la lista resuelto desde `lugares`. Para las filas y las tareas, la regla de
 * `nombra` de siempre, con la ruta de git y con la del renglón que le corresponde. Un cambio en `.advisors/` es el
 * registro de la ejecución: no se ata, aunque un renglón lo nombre de otra forma.
 */
function tandasDelCambio(content, c, o) {
  if (esRegistroDeCorrida(c)) return [];
  const nombres = new Set();
  for (const r of rutasDelCambio(content, c, o)) for (const t of tandasQueNombran(content, r)) nombres.add(t.name);
  return [...nombres];
}

/**
 * Las rutas con que la historia puede nombrar un archivo que cambió la corrida: la de git y la de cada renglón de la
 * lista que es ese archivo.
 */
function rutasDelCambio(content, c, { codeRepo, lugares, real }) {
  const fm = (String(content).match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || '';
  const abs = real(path.resolve(codeRepo, c));
  const rutas = new Set([sinPunto(String(c))]);
  for (const it of renglonesDeLista(fm)) {
    if (lugares.some((l) => real(path.resolve(l, it.ruta)) === abs)) rutas.add(it.ruta);
  }
  return [...rutas];
}

// ---------------------------------------------------------------- parsing helpers

function readStory(storyPath) {
  const content = fs.readFileSync(storyPath, 'utf8');
  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  return { content, fm: fmMatch ? fmMatch[1] : '' };
}

// El número de la story y la CLAVE de su evidencia viven en lib/evidence-key.js: con un número
// repetido en el repo, la evidencia se nombra `<tema>__<número>` y no `<número>`. `storyIdFrom` se
// re-exporta desde acá para no romper a quien la importa de este archivo.
const evidenceKeyLib = require(path.join(__dirname, 'lib', 'evidence-key.js'));
const { storyIdFrom } = evidenceKeyLib;
const { parseDeclaredFiles, parseFilesToDelete } = require(path.join(__dirname, 'lib', 'test-scope.js'));

// Parsea el bloque `runtime_not_verifiable:` del frontmatter — la declaración por-AC de
// "materialmente imposible de verificar corriendo la app" (con razón + test que lo cubre):
//   runtime_not_verifiable:
//     - ac: 15
//       reason: "El DevHost tiene un solo tenant; no hay 2º laboratorio para el cruce."
//       covered_by: T11b
// El agente la ESCRIBE, pero el usuario la aprueba (waiver TTY, viendo la razón), y la matriz
// exige que cada AC declarado tenga un test que lo cubra (si no, la declaración es inválida).
// Raíz del REPO (la carpeta con `.git`) subiendo desde la story — lib/evidence-config.js
// (fuente única, compartida con los hooks on-pre-commit / on-frontmatter-write). Es donde vive
// `.tycon/runtime-waivers.jsonl`, el log firmado que SÍ viaja con el código.
const { discoverRepoRoot } = require(path.join(__dirname, 'lib', 'evidence-config.js'));
// las preguntas de ruta y de nombre de repo: la misma ruta, adentro de una raíz, el mismo nombre
const pathResolver = require(path.join(__dirname, 'lib', 'path-resolver.js'));

// La ruta que se escribe en un aviso: relativa a la raíz del repo si queda adentro, si no la que vino; siempre con «/»,
// para que el texto sea el mismo en Windows (path.relative da «web\tests\…» ahí) que en Mac y Linux.
function repoRelativePath(repoRoot, p) {
  const r = repoRoot ? path.relative(repoRoot, p) : p;
  return pathResolver.slashPath(r && !r.startsWith('..') && !path.isAbsolute(r) ? r : p);
}

function parseNotVerifiable(fm) {
  const out = [];
  if (!fm) return out;
  const lines = fm.split('\n');
  let i = lines.findIndex((l) => /^runtime_not_verifiable:\s*$/.test(l));
  if (i === -1) return out;
  const strip = (s) => s.replace(/^["']|["']$/g, '').trim();
  const sangria = (l) => l.length - l.trimStart().length;
  let cur = null;
  for (i++; i < lines.length; i++) {
    const line = lines[i];
    if (/^\S/.test(line)) break; // dedent a otra clave top-level → fin del bloque
    const acM = line.match(/^\s*-\s*ac:\s*(\d+)/);
    if (acM) { if (cur) out.push(cur); cur = { ac: parseInt(acM[1], 10), reason: null, coveredBy: null }; continue; }
    if (!cur) continue;
    const rM = line.match(/^(\s*)reason:\s*(.*?)\s*$/);
    if (rM) {
      // un bloque de YAML (`>`, `>-`, `|`, `|-`): la razón son los renglones de abajo con más sangría que la clave.
      // `>` los une con espacios; `|` conserva los saltos. Leído renglón por renglón quedaba la razón «>-».
      // con su indicador de sangría o de final (`>2-`, `|+`) y un comentario detrás (`>- # …`)
      const bloque = /^([>|])(?:[1-9][+-]?|[+-][1-9]?)?(?:\s+#.*)?$/.exec(rM[2]);
      if (!bloque) {
        // un escalar plano o entre comillas puede seguir en los renglones de abajo con más sangría que la clave: YAML los
        // une con un espacio. Sin esto, `reason:` con el texto abajo se leía vacía, y uno partido, cortado
        const partes = [rM[2]];
        while (i + 1 < lines.length && lines[i + 1].trim() !== '' && sangria(lines[i + 1]) > rM[1].length) partes.push(lines[++i].trim());
        cur.reason = strip(partes.filter(Boolean).join(' '));
        continue;
      }
      const partes = [];
      while (i + 1 < lines.length && (lines[i + 1].trim() === '' || sangria(lines[i + 1]) > rM[1].length)) partes.push(lines[++i].trim());
      while (partes.length && partes[partes.length - 1] === '') partes.pop();
      cur.reason = bloque[1] === '>' ? partes.filter(Boolean).join(' ') : partes.join('\n');
      continue;
    }
    const cM = line.match(/^\s*covered_by:\s*(.+?)\s*$/);
    if (cM) { cur.coveredBy = strip(cM[1]); continue; }
  }
  if (cur) out.push(cur);
  return out;
}

/** Una declaración sin razón no es una declaración: no se ofrece la firma sobre una razón vacía. */
const conRazon = (d) => !!d && typeof d.reason === 'string' && d.reason.trim() !== '';

// El `runtime_verification_ack` en frontmatter no se acepta: lo podría escribir el agente
// (calcular el hash y auto-aprobarse). La única forma de perdonar un AC es el waiver
// TTY-only (lib/runtime-waiver.js): que el USUARIO lo confirme desde su terminal.

// ---------------------------------------------------------------- discovery

function discoverWorkspaceRoot(storyPath) {
  // <ws>/<ProjectRepo>/specs/stories/<story>.md → ws
  // También `.specs` con nivel de epic intermedio (layout con epic intermedio):
  // <ws>/<ProjectRepo>/.specs/<epic>/stories/<story>.md → ws
  let dir = path.dirname(storyPath);
  for (let i = 0; i < 6 && dir !== '/'; i++) {
    const base = path.basename(dir);
    // `spec` singular: layout del repo del framework (spec/stories/<epic>/<story>.md).
    if (base === 'specs' || base === '.specs' || base === 'spec') return path.dirname(path.dirname(dir));
    dir = path.dirname(dir);
  }
  // Fallback (layout `docs/` en vez de `specs/`: stories bajo
  // <ws>/<ProjectRepo>/docs/<...>/<story>.md): subir hasta el repo root
  // (dir con `.advisors/`) y devolver su padre, para que la discovery de hermanos encuentre
  // <repo>/.advisors/tests-result.json. Solo actúa si el lookup de specs/.specs no resolvió.
  dir = path.dirname(storyPath);
  for (let i = 0; i < 8 && dir !== '/'; i++) {
    if (isDir(path.join(dir, '.advisors'))) return path.dirname(dir);
    dir = path.dirname(dir);
  }
  return null;
}

// 🔴 ATRIBUCIÓN DE EVIDENCIA: la discovery no barre los repos HERMANOS del workspace buscando
// `.advisors/`. Un tests-result.json de otro repo (otra story, otro producto) le daría cobertura
// "CODE" a una story que no lo probó, aunque tuviera un warning. La matriz existe para que "probado"
// signifique probado; evidencia que no se puede atribuir con seguridad NO cuenta.
//
// La regla: la evidencia sale del repo git que CONTIENE la story (y sus subproyectos
// un nivel abajo — monorepos tipo AcmeFrontEnd/acme-deposito). Un repo hermano solo
// aporta si el repo de la story lo DECLARA en `.tycon/advisors.yaml`:
//
//   evidence:
//     companion_repos:
//       - AcmeFrontEnd         # nombre de hermano (se resuelve contra el padre del repo)
//       - ../OtroRepo           # o path relativo al repo / absoluto
//
// (el caso legítimo FE/BE en repos separados de un MISMO producto se declara, no se adivina
// por vecindad en el filesystem). Sin repo git determinable → NINGUNA evidencia cuenta
// (fail-closed con el motivo en warnings); la salida es `--evidence-dir` explícito.

// `.advisors/dod-runtime` de UN root (repo + subproyectos 1 nivel): lib/evidence-config.js.
const { evidenceDirsUnder } = require(path.join(__dirname, 'lib', 'evidence-config.js'));

// `.advisors/tests-result.json` de UN root: repo + subproyectos (1 nivel), MÁS la copia sellada
// que sí viaja por git (`.advisors/dod-runtime/<story>-tests-result.json`, que escribe test-gate.sh).
// 🔴 Por qué la copia: el artefacto original está en el .gitignore —es salida de corrida
// con rutas de la máquina— así que no existe en otra máquina, en CI, ni después de una limpieza. Y sin
// él ningún test de la tabla cuenta como evidencia de código: las declaraciones `runtime_not_verifiable`
// se degradan a NOT-RUN y la story no cierra. El original manda cuando está: esto es un respaldo, no
// un reemplazo, así que en la máquina donde corrió la suite nada cambia.
function testsResultsUnder(root) {
  const found = [];
  const top = path.join(root, '.advisors', 'tests-result.json');
  if (isFile(top)) found.push(top);
  for (const child of safeReaddir(root)) {
    const f = path.join(root, child, '.advisors', 'tests-result.json');
    if (isFile(f)) found.push(f);
  }
  if (found.length === 0) {
    const ev = path.join(root, '.advisors', 'dod-runtime');
    for (const f of safeReaddir(ev)) {
      if (/-tests-result\.json$/.test(f)) found.push(path.join(ev, f));
    }
  }
  return found;
}

// Bloque `evidence:` de `.tycon/advisors.yaml` — parser en lib/evidence-config.js (fuente
// única, compartida con el detector de story-de-UI de lib/ui-signal.js). Dos listas:
//   companion_repos — repos hermanos del MISMO producto cuya evidencia cuenta para este repo.
//   fe_paths        — tokens de path/nombre que marcan el lado FRONTEND de este producto
//                     (ej. AcmeFrontEnd, acme-deposito) para el apareo fila↔suite.
const { parseEvidenceConfig } = require(path.join(__dirname, 'lib', 'evidence-config.js'));

// Repos hermanos NO declarados cuya evidencia RECLAMA esta story (artefactos `<sid>-*` en
// dod-runtime, o tests-result.json con story_id === sid). No cuentan — pero la exclusión se
// dice con nombre y salida, porque el silencio acá se leería como "no había evidencia".
function scanExcludedClaims(container, allowedRoots, sid) {
  const hits = [];
  if (!container || !sid) return hits;
  const allowed = new Set(allowedRoots.map((r) => path.resolve(r)));
  for (const sib of safeReaddir(container)) {
    const root = path.join(container, sib);
    if (allowed.has(path.resolve(root)) || !isDir(root)) continue;
    const claims =
      evidenceDirsUnder(root).some((d) => safeReaddir(d).some((f) => f.startsWith(`${sid}-`))) ||
      testsResultsUnder(root).some((f) => storyIdDelResultado(f) === sid);
    if (claims) hits.push(sib);
  }
  return hits;
}

// `story_id` de un tests-result.json como texto, o null si no se puede leer. Lo escriben `test-gate.sh` y la copia
// sellada con `story_id` entre las primeras claves, todas de un solo valor: el principio del archivo alcanza y no hace
// falta leer el resto. Cada copia de trabajo del repo trae su `.advisors/dod-runtime/` con cientos de estos (medido:
// 18 000 archivos, 6 s de lectura en el freno del commit). Si la clave no aparece así al principio, se lee entero.
const PRINCIPIO_DEL_RESULTADO = 4096;
const VALOR_JSON = '(?:"(?:[^"\\\\]|\\\\.)*"|-?\\d[\\d.eE+-]*|true|false|null)';
const STORY_ID_AL_PRINCIPIO = new RegExp(`^\\s*\\{\\s*(?:"(?:[^"\\\\]|\\\\.)*"\\s*:\\s*${VALOR_JSON}\\s*,\\s*)*?"story_id"\\s*:\\s*(${VALOR_JSON})\\s*[,}]`);
function storyIdDelResultado(f) {
  let fd;
  try {
    fd = fs.openSync(f, 'r');
    const buf = Buffer.alloc(PRINCIPIO_DEL_RESULTADO);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const m = STORY_ID_AL_PRINCIPIO.exec(buf.toString('utf8', 0, n));
    if (m) return String(JSON.parse(m[1]));
  } catch { return null; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* nada */ } }
  try { return String(JSON.parse(fs.readFileSync(f, 'utf8')).story_id); } catch { return null; }
}

function safeReaddir(d) {
  try { return fs.readdirSync(d).filter((x) => !x.startsWith('.')); } catch { return []; }
}
function isDir(d) { try { return fs.statSync(d).isDirectory(); } catch { return false; } }
function isFile(f) { try { return fs.statSync(f).isFile(); } catch { return false; } }
function mtimeMs(f) { try { return fs.statSync(f).mtimeMs; } catch { return 0; } }

// lo que se prueba al resolver una carga relativa sin extensión: el archivo con cada una, o su index
const EXTENSIONES_DE_CARGA = ['.js', '.json', '.ts', '.tsx', '.mjs', '.cjs', '.jsx'];

/**
 * El texto sin sus comentarios. Los textos entre comillas y las expresiones regulares quedan enteros: un `//` o una
 * comilla adentro de uno (una dirección, una ruta, `/"/g`) no es un comentario ni abre un texto.
 */
function sinComentariosDe(texto) {
  let out = '';
  let i = 0;
  // una `/` abre una expresión regular donde no puede ir una división: al principio o después de un operador
  const abreRegex = () => { const previo = out.trimEnd(); return !previo || /[(,=:[!&|?{};+\-*%<>~^]$|\b(?:return|typeof|case|in|of)$/.test(previo); };
  while (i < texto.length) {
    const c = texto[i];
    const d = texto[i + 1];
    if (c === '/' && d === '/') { while (i < texto.length && texto[i] !== '\n') i += 1; continue; }
    if (c === '/' && d === '*') { const fin = texto.indexOf('*/', i + 2); i = fin < 0 ? texto.length : fin + 2; continue; }
    if (c === '/' && abreRegex()) {
      let j = i + 1;
      let clase = false;
      while (j < texto.length && texto[j] !== '\n' && (clase || texto[j] !== '/')) {
        if (texto[j] === '\\') j += 1;
        else if (texto[j] === '[') clase = true;
        else if (texto[j] === ']') clase = false;
        j += 1;
      }
      out += texto.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < texto.length && texto[j] !== c && !(c !== '`' && texto[j] === '\n')) j += texto[j] === '\\' ? 2 : 1;
      out += texto.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/**
 * La base común de la copia con la punta del clon (`delClon`): lo que la copia trae de ahí viaja por git. Con una mezcla
 * sin cerrar en la copia, la de la mezcla si es más nueva: lo que trae ya está en la copia y no lo guardó ella
 * (open-merge-base.js). `gitDeLaCopia(args)` da la salida de git en la copia, o null si falla. null sin base común.
 */
function baseComunConElClon(delClon, gitDeLaCopia) {
  const run = (a) => { const r = gitDeLaCopia(a); return { ok: r != null, out: r == null ? '' : r.trim() }; };
  return require(path.join(__dirname, 'lib', 'open-merge-base.js')).mergeBaseWithOpenMerge(delClon, run).sha || null;
}

/**
 * El código que cargan las pruebas de la historia, un nivel: por cada prueba de `codeFiles` que nombra
 * `@story-<sid>`, las cargas relativas literales (`require`, `require.resolve`, `import … from`, `import '…'`,
 * `export … from` e `import()`) que caen en un archivo que no está en la lista, con los criterios que esa prueba nombra
 * (`@ac-N`; sin ninguno, null: vence la evidencia entera). Los de paquetes no se miran. Una prueba ilegible, una carga
 * que no es un texto literal o una relativa que no resuelve a un archivo dejan esa prueba juzgada sólo por la lista, y
 * se dice una vez por prueba en `warnings`.
 */
function codigoQueCarganLasPruebas(codeFiles, sid, warnings, declaradosCargados = []) {
  const { isTestPath } = require('./lib/atdd-order.js');
  const marca = new RegExp(`@story-${String(sid).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.])`);
  const enLaLista = new Set(codeFiles.map((f) => path.resolve(f.abs)));
  const esArchivo = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
  const out = [];
  for (const f of codeFiles) {
    if (!isTestPath(f.abs)) continue;
    const noPude = () => warnings.push(`no pude leer lo que carga ${f.rel}: vigencia por la lista de la historia`);
    let texto;
    try { texto = fs.readFileSync(f.abs, 'utf8'); } catch (_) { noPude(); continue; }
    if (!marca.test(texto)) continue;
    const criterios = [...new Set([...texto.matchAll(/@ac-(\d+)\b/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
    // la raíz desde la que se nombra la prueba: la ruta del aviso del archivo cargado se cuenta desde la misma. Las dos
    // se miran con `/`: en Windows la ruta entera viene con `\` y la de la historia con `/`
    const abs = pathResolver.slashPath(f.abs);
    const rel = pathResolver.slashPath(f.rel);
    const raiz = abs.endsWith(`/${rel}`) ? abs.slice(0, -rel.length) : path.dirname(f.abs);
    // una carga en un comentario no es una carga, y un comentario adentro de la llamada no la esconde: todo se lee sin
    // comentarios. Una llamada cuyo primer argumento no es un texto entero (una variable, una plantilla, una suma de
    // textos) es una carga que no se puede seguir
    const sinComentarios = sinComentariosDe(texto);
    let dudosa = false;
    const literales = [];
    for (const m of sinComentarios.matchAll(/\b(?:require(?:\.resolve)?|import)\s*\(/g)) {
      const literal = /^\s*(['"])([^'"\n]*)\1\s*[,)]/.exec(sinComentarios.slice(m.index + m[0].length));
      if (literal) literales.push(literal[2]);
      else dudosa = true;
    }
    for (const m of sinComentarios.matchAll(/(?:^|[;\n{}])\s*(?:import|export)\s+(?:[^'";]*?\s+from\s+)?(['"])([^'"\n]*)\1/g)) literales.push(m[2]);
    for (const carga of new Set(literales)) {
      // relativo: `./…`, `../…`, y también `.` y `..` solos (cargan su index)
      if (!/^\.\.?(\/|$)/.test(carga)) continue;
      const base = path.resolve(path.dirname(f.abs), carga);
      const destino = [base, ...EXTENSIONES_DE_CARGA.map((x) => `${base}${x}`), ...EXTENSIONES_DE_CARGA.map((x) => path.join(base, `index${x}`))].find(esArchivo);
      if (!destino) { dudosa = true; continue; }
      // un archivo de la lista lo juzga el recorrido de la lista; lo que la prueba carga de ahí lo ejercita igual que si
      // la tabla lo dijera (columna Archivos), y gana a la tabla
      if (enLaLista.has(destino)) { declaradosCargados.push({ abs: destino, criterios: criterios.length ? criterios : null }); continue; }
      out.push({ abs: destino, rel: pathResolver.slashPath(path.relative(raiz, destino)), mt: mtimeMs(destino), prueba: f.rel, criterios: criterios.length ? criterios : null });
    }
    if (dudosa) noPude();
  }
  return out;
}

// ---------------------------------------------------------------- evidence readers

// Artefactos de e2e-gate.sh: `<sid>-e2e-gate-<ts>.md` con `verdict=PASS` + `**Spec filter**: X`.
// Gates E2E: `<sid>-e2e-gate-<ts>.md` con verdict=PASS + Spec filter.
// 🔴 ANTI-FORJA: un .md por sí solo NO cuenta — el gate se corre
// SIEMPRE vía `marker.js run-check dod -- bash <gate> ... <spec-filter>`, que ejecuta el comando por
// execFileSync (exit code REAL) y deja un ESPEJO en gates.log con el `cmd`. Se exige ese espejo:
// un run-check `dod` green cuyo `cmd` referencie el spec filter del gate. Sin espejo → no cuenta
// (misma protección que el smoke ledger). Un `cat > fake-gate.md` con verdict=PASS no alcanza: hace
// falta también una línea forjada en gates.log (deliberada y, con el chain, detectable).
// Un `run-check dod -- true` NO sirve: su cmd no contiene el spec filter.
function readE2eGates(evidenceDirs, sid, gatesLogPath, storyPath) {
  let mirror = '';
  try { mirror = fs.readFileSync(gatesLogPath || defaultGatesLog(), 'utf8'); } catch { /* sin gates.log → nada verifica */ }
  const mirrorLines = mirror.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const gates = [];
  for (const dir of evidenceDirs) {
    for (const f of safeReaddir(dir)) {
      const m = f.match(new RegExp(`^${escapeRe(sid)}-e2e-gate-(\\d{8}T\\d{6}Z)\\.md$`));
      if (!m) continue;
      const full = path.join(dir, f);
      let content = '';
      try { content = fs.readFileSync(full, 'utf8'); } catch { continue; }
      const verdict = (content.match(/verdict=(\w+)/) || [])[1] || null;
      // Todos los filtros de la línea: un gate corrido con varios specs los nombra separados por espacio.
      const specFilters = ((content.match(/\*\*Spec filter\*\*:[ \t]*(.*)/) || [])[1] || '').split(/\s+/).filter(Boolean);
      const specFilter = specFilters[0] || null;
      const skipped = e2eEvidence.skippedOf(content);
      // Espejo: run-check dod green cuyo cmd menciona el spec filter (o, si no hay filter, la clave — o la
      // ruta de la story, que es como se le pasa al gate).
      const needles = specFilter ? [specFilter] : [sid, storyPath].filter(Boolean);
      const mirrored = mirrorLines.some((e) =>
        e.check === 'dod' && e.status === 'green' && e.provenance === 'run-check' &&
        typeof e.cmd === 'string' && needles.some((n) => e.cmd.includes(n)));
      // Títulos de los tests que PASARON (contrato DODRT-C8 del gate). Con esto la matriz
      // distingue "el test MIRÓ el botón" de "el test lo APRETÓ" (título con @mutates).
      const titulos = [];
      const secTit = content.split(/^##\s+Tests corridos[^\n]*$/m)[1];
      if (secTit) {
        for (const line of secTit.split('\n')) {
          const t = line.match(/^\s*-\s+(.*\S)\s*$/);
          if (t) titulos.push(t[1]);
          else if (/^##\s/.test(line)) break;
        }
      }
      // El ancla cuenta sólo si el espejo dice lo mismo: el gate viaja con el código y se edita.
      const deGate = (content.match(/^- hermanos: (.+)$/m) || [])[1];
      const anclaEspejo = mirrorLines.find((e) => e.type === 'e2e-gate-anchor' && e.ts === m[1] && e.story === sid);
      const ancla = deGate && anclaEspejo && deGate === JSON.stringify(anclaEspejo.hermanos) ? anclaEspejo.hermanos : undefined;
      // Dónde corrió Playwright, tal como lo recibió el gate (puede ser relativo): de ahí se leen los specs del filtro.
      const frontendDir = ((content.match(/^- frontend_dir:[ \t]*(.+?)\s*$/m) || [])[1]) || null;
      gates.push({ path: full, ts: compactTsToMs(m[1]), tsRaw: m[1], verdict, specFilter, specFilters, skipped, mirrored, titulos, ancla, frontendDir });
    }
  }
  gates.sort((a, b) => b.ts - a.ts);
  return gates;
}

// ---------------------------------------------------------------- servidor simulado

const SPEC_FILE_RE = /\.(spec|test)\.(ts|tsx|js|jsx|mjs|cjs)$/;
// Carpetas que no tienen specs propios (dependencias, compilados, reportes): recorrerlas gasta el tope de la búsqueda.
const SPEC_SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'out', 'coverage', 'test-results', 'playwright-report']);
const SPEC_MAX_ENTRIES = 20000;

/**
 * Los specs que corrió un filtro del portón: `<frontend_dir>/<filtro>` si es un archivo; si no, los specs bajo
 * `frontend_dir` cuya ruta contiene el filtro, como hace Playwright (un filtro vacío: todos). Un `frontend_dir` relativo se
 * prueba contra cada raíz. Un filtro que sale de `frontend_dir` no se lee. → { archivos: [ruta], motivo, problemas }:
 * `motivo` si no hay ninguno; `problemas`, lo que no se pudo mirar aunque haya specs (una carpeta ilegible, el corte).
 */
function specsDelFiltro(frontendDir, filtro, raices) {
  if (!frontendDir) return { archivos: [], motivo: 'el portón no dice su frontend_dir', problemas: [] };
  const candidatos = path.isAbsolute(frontendDir) ? [frontendDir] : raices.filter(Boolean).map((r) => path.resolve(r, frontendDir));
  const fe = candidatos.find(isDir);
  if (!fe) return { archivos: [], motivo: `no encontré su frontend_dir, ${frontendDir}`, problemas: [] };
  const directo = filtro ? path.resolve(fe, filtro) : null;
  const relDirecto = directo ? path.relative(fe, directo) : '';
  if (directo && (relDirecto.startsWith('..') || path.isAbsolute(relDirecto))) {
    return { archivos: [], motivo: `el filtro sale de su frontend_dir, ${frontendDir}`, problemas: [] };
  }
  if (directo && isFile(directo)) return { archivos: [directo], motivo: null, problemas: [] };
  const archivos = [];
  const problemas = [];
  const pendientes = [fe];
  let leidos = 0;
  while (pendientes.length && leidos < SPEC_MAX_ENTRIES) {
    const d = pendientes.pop();
    let entradas = [];
    try { entradas = fs.readdirSync(d, { withFileTypes: true }); } catch (e) {
      problemas.push(`la carpeta ${path.relative(fe, d) || '.'} (${e.code || e.message})`);
      continue;
    }
    for (const e of entradas) {
      leidos++;
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!SPEC_SKIP_DIRS.has(e.name)) pendientes.push(p); continue; }
      if (e.isFile() && SPEC_FILE_RE.test(e.name) && path.relative(fe, p).split(path.sep).join('/').includes(filtro)) archivos.push(p);
    }
  }
  if (pendientes.length) problemas.push(`lo que quedó después de las ${SPEC_MAX_ENTRIES} entradas (corté la búsqueda)`);
  if (archivos.length) return { archivos, motivo: null, problemas };
  return { archivos: [], motivo: `ningún spec bajo ${frontendDir} lo contiene${problemas.length ? `; no pude leer ${problemas.join(', ')}` : ''}`, problemas: [] };
}

// Lo que habla con la app por la red y no corre ningún guion: un humo hecho sólo de esto se puede dar por mirado.
const COMANDO_DE_RED_RE = /^(curl|wget|http|https|xh|nc|grep|jq|cat|echo|test|true|sleep|cd)$/;

/**
 * ¿El comando corre sólo herramientas de red (y sus filtros)? Se mira la primera palabra de cada tramo separado por
 * `&&`, `||`, `;` o `|`, sin las asignaciones de variable. Un humo que corre cualquier otra cosa (`npm run smoke`,
 * `./smoke.sh`, `make smoke`) y no nombra un guion legible no se puede mirar.
 */
function soloRed(cmd) {
  const tramos = String(cmd || '').split(/&&|\|\||;|\|/).map((t) => t.trim()).filter(Boolean);
  return tramos.length > 0 && tramos.every((t) => {
    const palabra = t.split(/\s+/).find((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) || '';
    return COMANDO_DE_RED_RE.test(palabra.split('/').pop());
  });
}

/**
 * Los guiones que nombra el comando de un humo: palabras con extensión de guion, que no son una URL ni la salida de
 * `-o`/`--output`. Una ruta relativa se cuenta desde `base`. → [{ token, ruta }]
 */
function guionesDelComando(cmd, base) {
  const palabras = (String(cmd || '').match(/"[^"]*"|'[^']*'|\S+/g) || []).map((w) => w.replace(/^["']|["']$/g, ''));
  const out = [];
  for (let i = 0; i < palabras.length; i++) {
    const w = palabras[i];
    if (/^(-o|--output)$/.test(palabras[i - 1] || '') || /^--output=/.test(w) || /:\/\//.test(w)) continue;
    if (!simulatedServer.EXT_GUION.some((ext) => w.toLowerCase().endsWith(ext))) continue;
    out.push({ token: w, ruta: path.isAbsolute(w) ? w : path.resolve(base, w) });
  }
  return out;
}

// Las funciones con que un guion de JavaScript lanza otro proceso: las que reciben un comando de consola entero y las
// que reciben el programa y sus argumentos aparte. `fork` no está en ninguna: corre otro guion, y eso no es una prueba.
const LANZA_CONSOLA = ['execSync', 'exec', 'execaCommandSync', 'execaCommand'];
const LANZA_PROGRAMA = ['spawnSync', 'spawn', 'execFileSync', 'execFile', 'execaSync', 'execa'];
const NOMBRE_DE_LANZADOR_RE = /\b(spawnSync|spawn|execSync|exec|execFileSync|execFile|fork|execaSync|execa|execaCommandSync|execaCommand)\b/g;
// Lo que un guion importa para armar el proceso que lanza: con cualquier otra cosa (un ayudante, un cliente de red) el
// guion puede hacer algo más que lanzar pruebas.
const MODULO_DEL_LANZADOR_RE = /^(node:)?(child_process|path|fs|os|process|util|url)$|^execa$/;
// Un carácter con el que la consola encadena, sustituye o redirige: un comando que lo trae puede correr otra cosa.
const CONSOLA_RE = /[;&|`$<>(){}\n\r\\]/;
// Un comando que sólo corre pruebas, desde su primera palabra.
const COMANDO_DE_PRUEBAS_RE = /^(npx\s+)?(vitest|jest)(\s|$)|^node\s+--test(\s|$)|^(npm\s+(run\s+)?test|yarn\s+test|pnpm\s+test|dotnet\s+test|go\s+test|pytest)(\s|$)/;
// Lo que corre el guion que nombra el comando de un humo.
const EJECUTOR_DE_GUION_RE = /^(node|bun|deno|tsx|ts-node)$/;
// Una opción con la que el corredor de pruebas carga código que no es una prueba: un archivo de configuración, una
// preparación global, un módulo previo, un reportero propio o código escrito ahí.
const OPCION_QUE_CARGA_RE = /^(-[cerp]|--(config|globalSetup|globalTeardown|setupFiles|setupFilesAfterEnv|testEnvironment|environment|require|import|loader|experimental-loader|test-reporter|reporters?|transform|preset|runner|testRunner|resolver|projects|workspace|pool|eval|print|env-file))(=|$)/i;
// Una redirección de la salida (`2>&1`, `>archivo`, `>/dev/null`): no cambia lo que corre el comando.
const REDIRECCION_DE_SALIDA_RE = /(^|\s)(\d*|&)>>?(&\d+|\s*[^\s&|;<>()$`]+)/g;

/**
 * Un argumento de una llamada, desde `i` en el texto tapado: un texto literal, una lista de textos literales o un nombre
 * (`process.execPath`). → { tipo: 'texto' | 'lista' | 'nombre' | 'otro', valor, fin }
 */
function argumentoLiteral(original, tapado, i) {
  while (i < tapado.length && /\s/.test(tapado[i])) i++;
  const q = tapado[i];
  if (q === '"' || q === "'" || q === '`') {
    const j = tapado.indexOf(q, i + 1);
    if (j < 0) return { tipo: 'otro', fin: tapado.length };
    const valor = original.slice(i + 1, j);
    if (q === '`' && valor.includes('${')) return { tipo: 'otro', fin: j + 1 };
    return { tipo: 'texto', valor, fin: j + 1 };
  }
  if (q === '[') {
    const valores = [];
    let k = i + 1;
    for (;;) {
      while (k < tapado.length && /\s/.test(tapado[k])) k++;
      if (tapado[k] === ']') return { tipo: 'lista', valor: valores, fin: k + 1 };
      const a = argumentoLiteral(original, tapado, k);
      if (a.tipo !== 'texto') return { tipo: 'otro', fin: a.fin };
      valores.push(a.valor);
      k = a.fin;
      while (k < tapado.length && /\s/.test(tapado[k])) k++;
      if (tapado[k] === ',') k++;
      else if (tapado[k] !== ']') return { tipo: 'otro', fin: k };
    }
  }
  const nombre = /^[A-Za-z_$][\w$.]*/.exec(tapado.slice(i));
  if (nombre) return { tipo: 'nombre', valor: nombre[0], fin: i + nombre[0].length };
  return { tipo: 'otro', fin: i };
}

/** ¿El programa y sus argumentos corren sólo pruebas? `node --test`, `npx vitest`, `npm test`, `dotnet test`… */
function esProgramaDePruebas(programa, args) {
  if (args.some((a) => CONSOLA_RE.test(a) || OPCION_QUE_CARGA_RE.test(a))) return false;
  if (programa === 'node') return args[0] === '--test';
  if (programa === 'npx') return args[0] === 'vitest' || args[0] === 'jest';
  if (['npm', 'yarn', 'pnpm'].includes(programa)) return args[0] === 'test' || (args[0] === 'run' && args[1] === 'test');
  if (programa === 'dotnet' || programa === 'go') return args[0] === 'test';
  return ['vitest', 'jest', 'pytest'].includes(programa);
}

/**
 * ¿Lo que queda de una llamada, desde `k` hasta su paréntesis de cierre en `cierra`, es nada o un objeto de opciones
 * escrito ahí? Cualquier otra cosa (`+ '…'`, `.concat(…)`, otro argumento, una variable) puede cambiar el comando.
 */
function soloOpciones(tapado, k, cierra) {
  const blancos = () => { while (k < cierra && /\s/.test(tapado[k])) k++; };
  blancos();
  if (k === cierra) return true;
  if (tapado[k] !== ',') return false;
  k++; blancos();
  if (k === cierra) return true;
  if (tapado[k] !== '{') return false;
  for (let n = 0; k < cierra; k++) {
    if (tapado[k] === '{') n++;
    else if (tapado[k] === '}' && --n === 0) break;
  }
  k++; blancos();
  if (tapado[k] === ',') { k++; blancos(); }
  return k === cierra;
}

/**
 * ¿Lo único que lanza este guion son pruebas automáticas? Sí sólo cuando se puede ver entero lo que lanza: al menos una
 * llamada, cada una con el comando escrito ahí como texto literal y ese comando es sólo un corredor de pruebas, sin nada
 * que la consola encadene; el guion importa sólo lo necesario para lanzarlo, no habla con la red por su cuenta y no usa
 * las funciones que lanzan procesos con otro nombre ni de otra forma que llamándolas. Ante la duda no: el humo sigue
 * contando como corrida de la app. La lectura es de texto, sin comentarios ni contenido de cadenas para buscar las
 * llamadas.
 */
function soloLanzaPruebas(ruta) {
  let original;
  try { original = fs.readFileSync(ruta, 'utf8'); } catch (_e) { return false; }
  const tapado = simulatedServer.tapar(original);
  if (/\bfetch\s*\(|\bWebSocket\b|\bXMLHttpRequest\b|\beval\s*\(|\bFunction\s*\(|\]\s*\(/.test(tapado)) return false;
  // la red nombrada de cualquier forma (un alias de fetch, `fetch.call`, el módulo http por getBuiltinModule, Deno o
  // Bun, o los módulos internos): ante la duda, habla con la app
  if (/\bfetch\b|\bgetBuiltinModule\b|\bprocess\s*\.\s*binding\b|\bDeno\b|\bBun\b/.test(tapado)) return false;
  // NODE_OPTIONS en las variables del proceso lanzado le hace cargar a node otro código antes de las pruebas.
  if (/NODE_OPTIONS/.test(original)) return false;
  // Cada importación tiene que ser un texto literal de la lista; una con una variable podría cargar cualquier cosa.
  const impRe = /\b(?:import\s*(?:\(\s*|[^'"`;()]*?\bfrom\s*)?|export\s[^'"`;()]*?\bfrom\s*|require\s*\(\s*)(['"`]?)/g;
  let m;
  while ((m = impRe.exec(tapado))) {
    if (!m[1]) {
      if (/^(import|require)\s*\(/.test(m[0])) return false;
      continue;
    }
    const abre = m.index + m[0].length - 1;
    const cierra = tapado.indexOf(m[1], abre + 1);
    if (cierra < 0 || !MODULO_DEL_LANZADOR_RE.test(original.slice(abre + 1, cierra))) return false;
  }
  // Un nombre de lanzador en un comentario o una cadena puede ser una llamada que la lectura no ve.
  const cuantos = (t) => (t.match(NOMBRE_DE_LANZADOR_RE) || []).length;
  if (cuantos(original) !== cuantos(tapado)) return false;
  // Lo que se importa sin cambiarle el nombre: `{ execSync }` vale, `{ execSync: sh }` y `execSync as sh` no.
  const importados = [];
  const desRe = /\{([^{}]*)\}\s*(?:=\s*require\s*\(|from\b)/g;
  while ((m = desRe.exec(tapado))) importados.push([m.index, m.index + m[0].length]);
  let lanzados = 0;
  const nombreRe = new RegExp(NOMBRE_DE_LANZADOR_RE.source, 'g');
  while ((m = nombreRe.exec(tapado))) {
    let i = m.index + m[0].length;
    while (i < tapado.length && /\s/.test(tapado[i])) i++;
    if (tapado[i] !== '(') {
      const listado = /[,}]/.test(tapado[i] || '') && importados.some(([a, b]) => m.index > a && m.index < b);
      if (!listado) return false;
      continue;
    }
    let cierra = tapado.length;
    for (let j = i, n = 0; j < tapado.length; j++) {
      if (tapado[j] === '(') n++;
      else if (tapado[j] === ')' && --n === 0) { cierra = j; break; }
    }
    // Con `shell` los argumentos sueltos se vuelven a juntar en un comando de consola.
    if (/\bshell\s*:/.test(tapado.slice(i, cierra + 1))) return false;
    const primero = argumentoLiteral(original, tapado, i + 1);
    let ok = false;
    if (LANZA_CONSOLA.includes(m[1])) {
      const t = primero.tipo === 'texto' ? primero.valor.trim() : '';
      ok = !CONSOLA_RE.test(t) && !t.split(/\s+/).some((w) => OPCION_QUE_CARGA_RE.test(w)) &&
        (COMANDO_DE_PRUEBAS_RE.test(t) || CMD_VSTEST_RE.test(t.split(/\s+/)[0])) && soloOpciones(tapado, primero.fin, cierra);
    } else if (LANZA_PROGRAMA.includes(m[1])) {
      const programa = primero.tipo === 'nombre' && primero.valor === 'process.execPath' ? 'node'
        : primero.tipo === 'texto' ? primero.valor : null;
      let k = primero.fin;
      while (k < tapado.length && /\s/.test(tapado[k])) k++;
      let args = [];
      let resto = primero.fin;
      if (tapado[k] === ',') {
        const segundo = argumentoLiteral(original, tapado, k + 1);
        if (segundo.tipo === 'lista') { args = segundo.valor; resto = segundo.fin; }
      }
      ok = programa !== null && esProgramaDePruebas(programa, args) && soloOpciones(tapado, resto, cierra);
    }
    if (!ok) return false;
    lanzados++;
  }
  return lanzados > 0;
}

/**
 * ¿El comando de un humo sólo corre guiones que sólo lanzan pruebas automáticas? Cada tramo (separado por `&&`, `||`,
 * `;` o `|`) es un `cd` o corre con node (o bun, deno, tsx) guiones legibles que sólo lanzan pruebas; las redirecciones
 * de la salida no cuentan. Un comando con otro renglón, un `&` suelto, una sustitución o NODE_OPTIONS, o con un tramo
 * que hace otra cosa (un curl, una opción antes del guion, un guion que llama a la app, uno que no se puede leer), deja
 * el humo como corrida de la app.
 */
function comandoSoloLanzaPruebas(cmd, base) {
  const s = String(cmd || '').replace(REDIRECCION_DE_SALIDA_RE, ' ');
  if (/[\n\r`]|\$\(|[<>]\(|(^|[^&])&(?!&)|NODE_OPTIONS/.test(s)) return false;
  const tramos = s.split(/&&|\|\||;|\|/).map((t) => t.trim()).filter(Boolean);
  return tramos.length > 0 && tramos.every((t) => {
    const palabras = t.split(/\s+/);
    let p = palabras.findIndex((w) => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w));
    if (palabras[p] === 'cd') return true;
    if (!EJECUTOR_DE_GUION_RE.test(palabras[p] || '')) return false;
    // El guion va enseguida del ejecutor (`deno run` y `bun run` también valen): una opción antes del guion (`-e`, `-r`,
    // `--import`, `--loader`) le hace correr otro código.
    if (/^(deno|bun)$/.test(palabras[p]) && palabras[p + 1] === 'run') p++;
    if (guionesDelComando(palabras[p + 1] || '', base).length !== 1) return false;
    const guiones = guionesDelComando(t, base);
    return guiones.every((g) => soloLanzaPruebas(g.ruta));
  });
}

function readTestsResults(paths, fePaths) {
  const out = [];
  for (const p of paths) {
    try {
      const d = JSON.parse(fs.readFileSync(p, 'utf8'));
      out.push({
        path: p,
        ts: d.ts ? Date.parse(d.ts) : mtimeMs(p),
        storyId: d.story_id != null ? String(d.story_id) : null,
        green: d.suite_green === true,
        kind: kindOf(p, fePaths),
      });
    } catch { /* artefacto ilegible = no cuenta */ }
  }
  return out;
}

// --- clasificación del COMANDO de cada entry del ledger.
//
// Sin mirar el campo `cmd`, una entry del ledger sería "evidencia runtime" con sólo 3 condiciones:
// pasó por smoke-run.sh, tiene espejo en gates.log, y salió 0. O sea que `node --test
// tests/unit/foo.test.js` y una sonda que persiste contra la plataforma real contarían
// EXACTAMENTE IGUAL, ambas como 🟢 RUNTIME.
//
// Eso vacía de sentido al gate: DODRT-C6 existe para cazar el caso "compila y los tests pasan pero
// en la plataforma no anda", y no lo puede cazar si acepta los tests como prueba de que anda en la
// plataforma. Un ledger hecho sólo de `node --test` daría 🟢 RUNTIME sin que nada llegara a la
// plataforma.
//
// Lo que el mecanismo garantiza: anti-forja (nadie inventa una corrida que no ocurrió). Lo que NO
// garantiza: que la corrida sea la corrida correcta. Eso es lo que agrega esta clasificación.
const CMD_TEST_RE = /\b(node\s+--test|npm\s+(run\s+)?test|yarn\s+test|pnpm\s+test|vitest|jest|dotnet\s+test|pytest|go\s+test)\b/;
// `vstest.console` es el corredor de pruebas de .NET Framework (la receta netfx-vstest): lo mismo que `dotnet test`. Sin
// mirar mayúsculas: en Windows el ejecutable es `VSTest.Console.exe` y el nombre no distingue mayúsculas
const CMD_VSTEST_RE = /\bvstest\.console\b/i;
const CMD_GATE_RE = /\bnpm\s+run\s+(lint|typecheck|build|audit|tokens|format)|\b(tsc|eslint)\b/;

// 'unit-test' → el código revisándose a sí mismo · 'build-gate' → lint/typecheck/build
// 'app-run'   → cualquier otra cosa: se ASUME que ejercita la app (curl, sonda JSON-RPC, CLI real).
// La asimetría es deliberada: se puede reconocer con certeza un runner de tests, pero no se puede
// enumerar todo lo que cuenta como "correr la app". Ante la duda se cuenta como app-run —
// clasificar de menos deja al gate sin esta distinción, y clasificar de más bloquearía trabajo válido.
function classifyCmd(cmd) {
  const s = typeof cmd === 'string' ? cmd : '';
  if (CMD_TEST_RE.test(s) || CMD_VSTEST_RE.test(s)) return 'unit-test';
  if (CMD_GATE_RE.test(s)) return 'build-gate';
  return 'app-run';
}

// ---------------------------------------------------------------- DODRT-C8
//
// "Verificado corriendo" miente cuando el AC describe una ACCIÓN que el usuario ejecuta y la
// prueba sólo MIRA que el botón esté. Ejemplo: el AC dice
// "el encargado puede ... asignar una ruta"; el E2E abre el modal y asierta que el botón
// "Iniciar ruta" es visible. Sin esta regla la matriz lo da 🟢 RUNTIME, el pipeline cierra
// verde, y la acción puede fallar en la app real (500 del BPM). El agujero no es el test: es
// que la matriz no distinguiría mirar de ejecutar.
//
// La regla: si el texto del AC contiene un verbo que MUTA estado, la evidencia runtime tiene
// que mostrar que esa mutación se EJECUTÓ. Tres formas de probarlo, todas mecánicas:
//   (a) un test del gate E2E cuyo título tenga `@mutates` y el `@ac-N` del AC, o
//   (b) un smoke cuyo comando escriba de verdad (POST/PUT/PATCH/DELETE o --data), o
//   (c) un smoke DECLARADO con `--mutates` en smoke-run.sh (para productos sin superficie HTTP
//       ni navegador: un servidor MCP habla por stdio, sin curl ni Playwright posibles, y sus smokes
//       mutan de verdad; el detector por-comando no los ve). El flag NO es más débil que (b): un `-X DELETE`
//       dentro de un comando también lo escribe el agente — la garantía real siempre fue el
//       exit code que smoke-run.sh captura. Anti-forja: cuenta SOLO si el espejo de gates.log
//       (fuera del repo, append-only) trae `"mutates":true` en la línea de ESA corrida.
// Sin ninguna de las tres → RUNTIME-PARCIAL: bloquea igual que NOT-RUN, con su propia salida
// (ejecutar la acción, o declarar el AC `runtime_not_verifiable` y que lo waivee el usuario).
//
// Sólo verbos de MUTACIÓN — "ver", "mostrar", "abrir" o "listar" no disparan la regla: un AC
// de lectura queda cubierto por un E2E que observa, y bloquearlo sería ruido.
// Formas VERBALES explícitas (infinitivo y 3ª persona). Deliberadamente SIN sustantivos
// derivados: "sin importar su asignación" o "ausencia de asignación vigente" describen un
// CRITERIO de lectura, no algo que el usuario ejecute — meterlos daría falsos positivos que
// bloquearían ACs de consulta.
const MUTATION_VERB_RE = new RegExp(
  '\\b(' + [
    'asignar|asigna|asigne', 'iniciar|inicia|inicie', 'crear|crea|cree',
    'guardar|guarda|guarde', 'enviar|envía|envia|envíe', 'confirmar|confirma|confirme',
    // 'cree' fuera: colisiona con el subjuntivo de "creer".
    'descartar|descarta', 'reprocesar|reprocesa|reprocese',
    'eliminar|elimina|elimine', 'borrar|borra|borre', 'modificar|modifica|modifique',
    'editar|edita|edite', 'aprobar|aprueba|apruebe', 'rechazar|rechaza|rechace',
    // 'cierre' y 'descarte' quedan FUERA a propósito: son también sustantivos de uso corriente
    // en los ACs ("el cierre de ruta", "el descarte del aviso") y dispararían la regla sobre
    // ACs de lectura. El infinitivo y la 3ª de indicativo alcanzan.
    'cerrar|cierra', 'resolver|resuelve|resuelva', 'vincular|vincula|vincule',
    'registrar|registra|registre', 'actualizar|actualiza|actualice',
    'disparar|dispara|dispare',
  ].join('|') + ')\\b', 'i');

// ── Contexto del verbo ──────────────────────────────────────────────────────
// La lista de arriba es LÉXICA y el castellano no lo es: 'cierre' y 'descarte' ya no están por dar
// falsos positivos sobre ACs de consulta, y un verbo en el contexto equivocado también los da. En
// una feature READ-ONLY el falso positivo es especialmente caro, porque NO existe ninguna acción
// que ejecutar y las tres salidas previstas (E2E `@mutates`, smoke que escribe, `--mutates`)
// exigirían declarar una mutación que no ocurre. Dos ejemplos:
//
//   · "una solicitud con idEstadoSolicitudActual que RESUELVE en Parameters"
//           → "resuelve" es un match contra un catálogo. El sujeto es un dato, no una persona.
//   · "la solicitud igual aparece en la lista (NO se DESCARTA por el LEFT JOIN)"
//           → el AC afirma que la acción NO ocurre, y encima habla de un JOIN.
//
// Seguir BORRANDO verbos de la lista es el arreglo equivocado: cada borrado abre un falso
// NEGATIVO, que es el error caro (apaga justo el control que DODRT-C8 sostiene). Se evalúa el
// CONTEXTO de cada aparición y alcanza con que UNA sobreviva para que el AC siga siendo de
// acción — así un "no" suelto en el Given nunca tapa un verbo que sí muta en el Then.
//
// Ambos neutralizadores son deliberadamente ESTRECHOS (sólo señales de alta confianza):
// ante la duda el verbo dispara, que es el lado seguro del error.

// (a) NEGACIÓN INMEDIATA: sólo "no/nunca/jamás/tampoco" pegado al verbo, con un clítico
//     opcional en el medio ("no se descarta", "nunca lo elimina"). Una negación LEJANA
//     ("un usuario sin permisos … puede asignar") NO neutraliza: sería un falso negativo.
//     Límite conocido y aceptado: "no se DEBE descartar" no se neutraliza (queda un puente
//     modal en el medio) — falla hacia el lado seguro, el gate sigue pidiendo evidencia.
const NEGACION_INMEDIATA_RE = /\b(no|nunca|jamás|jamas|tampoco)\s+(se\s+|lo\s+|la\s+|los\s+|las\s+|le\s+|les\s+)?$/i;

// (b) LOOKUP: SÓLO 'resolver' y sólo con complemento de catálogo ("resuelve EN Parameters",
//     "se resuelve POR TypeName"). "resolver el ticket" —mutación de verdad— no lleva ese
//     complemento y sigue disparando.
const VERBO_DE_LOOKUP_RE = /^(resolver|resuelve|resuelva)$/i;
const COMPLEMENTO_DE_LOOKUP_RE = /^\s*(en|por|contra|desde)\b/i;

// (c) 🔴 RE-EJECUCIÓN: la negación NO neutraliza cuando el AC
//     describe una RE-EJECUCIÓN. Medido sobre las 1222 stories Mary+GOLD del equipo (8864 ACs):
//     de los 222 criterios que (a) rescata, 9 son de IDEMPOTENCIA o CONCURRENCIA —
//       · "Doble inicio (idempotente): … con orden YA INICIADA … NO crea registro DUPLICADO"
//       · "… ya está COMPLETADO … cuando se VUELVE A escanear … status \"duplicate\""
//       · "Dos asignaciones CONCURRENTES … nunca se asigna la misma extension DOS VECES"
//     Ahí la acción SÍ se ejecuta —dos veces, de hecho—: lo que la negación califica es el
//     DUPLICADO, no la acción. Y son justo los ACs donde más vale exigir que la mutación haya
//     corrido de verdad, porque un duplicado sólo aparece CORRIENDO, no leyendo el código.
//
//     Hacen falta las DOS señales a la vez, y por eso el guard es angosto:
//       · repetición  — "ya existe"/"ya iniciada", "vuelve a", "re-ejecutar", "segunda", "concurrente"…
//       · duplicación — "idempotente", "duplicado", "dos veces", "doble"
//     Con UNA sola sobra ruido y se re-bloquean ACs legítimos de lectura (medido: "NO duplicar
//     ExportHelpers.cs" es una convención de propiedad de archivo, y "un alta cuyo documento YA
//     EXISTE → 409" es un rechazo, donde la acción justamente NO ocurre). Con las dos, los 9
//     rescates que vuelven a marcarse son los 9 correctos y ningún otro. Por eso "ya es" no está en la
//     lista de repetición: marcaba un falso positivo ("ya es el WARNING de … no se duplica el reporte").
//
//     Dirección del error: este guard sólo AGREGA marcas, nunca las saca — falla hacia el gate
//     pidiendo evidencia, que es el lado seguro. El neutralizador (b) NO se toca: un lookup
//     dentro de un AC de idempotencia sigue siendo un lookup.
const REEJECUCION_RE = /\bya (existe|existen|está|esta|están|fue|fueron|estaba|iniciad|marcad|complet|creado|creada|registrad|enviad|asignad|aprobad|cerrad)|vuelven? a\b|re-?ejecut|re-?escane|re-?envi|re-?intent|reintent|\bsegunda vez\b|\bsegundo\b|\bsegunda\b|dos veces|\bdoble\b|\bconcurrent/i;
const DUPLICADO_RE = /idempoten|duplic|dos veces|\bdoble\b/i;
function describeReejecucion(text) {
  return REEJECUCION_RE.test(text) && DUPLICADO_RE.test(text);
}

// (d) CONDICIONAL: «cada deploy BORRARÍA la columna y
//     CERRARÍA todos los plugins» describe lo que pasaría SI algo saliera mal, no algo que el usuario hace.
//     Sin este caso dispara por un detalle de JavaScript: `\b` no conoce las letras con tilde, así que
//     «borrar» + «ía» se lee como «borrar» y una palabra. Sólo el condicional (-ía/-ían/-íamos/-ías): el futuro
//     («se CREARÁ el registro») sí afirma que la acción ocurre y sigue disparando.
const CONDICIONAL_RE = /^í(a|an|as|amos|ais)(?![A-Za-zÀ-ÿ])/i;

// (e) RECHAZO HTTP: «se RECHAZA sin invocar el handler: `401`» es la acción que
//     justamente NO ocurre — el pedido no pasa. Sólo 'rechazar', y sólo con un código 4xx a menos de 45
//     caracteres y sin cortar la oración. «el supervisor rechaza la solicitud» no trae código y sigue
//     disparando.
const VERBO_DE_RECHAZO_RE = /^(rechazar|rechaza|rechace)$/i;
const CODIGO_DE_RECHAZO_RE = /^[^.;\n]{0,45}?\b4\d\d\b/;

// (f) «SIN» + INFINITIVO: «sus pruebas
//     pasan SIN EDITAR ni una línea» o «reusa el servicio SIN MODIFICAR sus contratos» describen algo que NO
//     pasa, y la negación (a) sólo reconoce no/nunca/jamás/tampoco. Medido sobre 1.003 stories con criterios
//     (11.888 criterios, 2.500 de acción): 71 eran de acción sólo por un «sin» + infinitivo. Sólo el
//     infinitivo (-ar/-er/-ir) pegado al «sin»: «sin confirmar el aviso» no tapa un «guarda el pedido» de la
//     misma oración, porque basta una aparición no neutralizada para que el criterio sea de acción.
//     🔴 NO aplica si el criterio habla de idempotencia, duplicado o repetición: «el mismo pedido 2x → 200
//     SIN CREAR duplicado» corre la acción dos veces, y ahí el «sin» califica al duplicado. A diferencia de
//     (c), alcanza UNA señal (las de repetición y duplicado de (c), más las de abajo): con esta regla
//     cambian 59 criterios del corpus, no 71, porque la señal única retiene 12.
//     Límite aceptado: dos criterios de acción del corpus cuyo
//     verbo real no está en la lista («agregar», «arrancar»/«marcar») marcaban sólo por el «sin» +
//     infinitivo, o sea por casualidad, y dejan de marcar. Arreglarlos es sumar verbos a la lista, que
//     cambia muchos más criterios y se mide aparte.
const SIN_PEGADO_RE = /\bsin\s+$/i;
const INFINITIVO_RE = /(ar|er|ir)$/i;
// La segunda línea suma «tres veces», «retry», «re-procesar» y «el mismo payload / webhook / request».
const REPETICION_EXTRA_RE = new RegExp([
  /\b2x\b|\bde nuevo\b|\bdedup|\bnuevamente\b|\botra vez\b|\breenv[ií]|\bya procesad|\bupsert|\buna sola vez\b|\brepetid/.source,
  /\b(\d+|tres|cuatro|cinco|varias|muchas|n) veces\b|\bretr(y|ies|ied|ying)\b|\bre-?procesa/.source,
  /\bmism[oa]s? (id|evento|pedido|mensaje|payload|webhook|request|solicitud|archivo|registro|lote)\b/.source,
].join('|'), 'i');
// (g) LOG: «el plugin REGISTRA un log con el motivo» o «se REGISTRA en consola» escribe una línea de
//     diagnóstico; ningún dato cambia, y el criterio quedaba como acción sin ejecutar. Sólo 'registrar', y sólo
//     con el log, el logger, la consola o la salida estándar o de errores a menos de 20 letras del verbo, sin
//     cortar la frase, y sin una tabla ni una base de datos en lo que queda de ella: «registra un log de
//     auditoría en la tabla AuditLog» escribe un dato y sigue disparando, y también «registra el pedido … en el
//     log», donde lo registrado es el pedido.
const VERBO_DE_LOG_RE = /^(registrar|registra|registre)$/i;
const DESTINO_DE_LOG_RE = /^[^.;\n]{0,20}?\b(log|logs|logger|consola|console|stdout|stderr)\b/i;
const DATO_EN_LA_FRASE_RE = /^[^.;\n]*\b(tabla|tablas|base de datos|BD|DB|SQL)\b/i;

function hablaDeRepeticion(text) {
  return REEJECUCION_RE.test(text) || DUPLICADO_RE.test(text) || REPETICION_EXTRA_RE.test(text);
}

function acEsDeAccion(text) {
  if (!text) return false;
  // Copia con /g: MUTATION_VERB_RE se comparte y no debe arrastrar lastIndex entre llamadas.
  // El guard (c) se evalúa sobre el AC ENTERO, no por aparición: la re-ejecución es una
  // propiedad del ESCENARIO ("se invoca dos veces"), no de un verbo suelto. Lo mismo el de (f).
  const esReejecucion = describeReejecucion(text);
  const repite = hablaDeRepeticion(text);
  const re = new RegExp(MUTATION_VERB_RE.source, 'gi');
  let m;
  while ((m = re.exec(text)) !== null) {
    if (!m[0]) { re.lastIndex++; continue; }   // guard anti-loop, por si la alternación cambia
    const antes = text.slice(Math.max(0, m.index - 24), m.index);
    if (!esReejecucion && NEGACION_INMEDIATA_RE.test(antes)) continue;
    if (!repite && SIN_PEGADO_RE.test(antes) && INFINITIVO_RE.test(m[0])) continue;
    const despues = text.slice(m.index + m[0].length, m.index + m[0].length + 12);
    if (VERBO_DE_LOOKUP_RE.test(m[0]) && COMPLEMENTO_DE_LOOKUP_RE.test(despues)) continue;
    if (CONDICIONAL_RE.test(despues)) continue;
    if (VERBO_DE_RECHAZO_RE.test(m[0]) && CODIGO_DE_RECHAZO_RE.test(text.slice(m.index + m[0].length))) continue;
    const resto = text.slice(m.index + m[0].length);
    if (VERBO_DE_LOG_RE.test(m[0]) && DESTINO_DE_LOG_RE.test(resto) && !DATO_EN_LA_FRASE_RE.test(resto)) continue;
    return true;   // una sola aparición no neutralizada alcanza
  }
  return false;
}

// ── Exención declarada por AC: `@runtime-exempt(DODRT-C8): <motivo>` ─────────────
//
// 🔴 Qué corrige y qué NO. Corrige la CLASIFICACIÓN ("el verbo de este AC no describe una
// acción"), NUNCA la verificación runtime: el AC sigue necesitando su evidencia de que se
// corrió. O sea, es una afirmación distinta de `runtime_not_verifiable:` —y verificable, y por
// eso auditable—: aquella declara "esto no se puede verificar corriendo" (y en un AC de lectura
// que SÍ se verificó corriendo es, lisa y llanamente, falsa, y queda escrita en la story para
// siempre); ésta declara "acá el verbo es el nombre de un endpoint / un botón / un permiso".
//
// Por qué hace falta además del contexto (a)+(b)+(c). Medido sobre el corpus del equipo
// (1222 stories, 8864 ACs): con (a)+(b)+(c) quedan ~238 criterios marcados que son falsos
// positivos, y el patrón dominante es el verbo NOMBRANDO algo, en un AC que verifica que la
// acción se BLOQUEA:
//
//   · "Endpoints iniciar / cerrar retornan 403 para roles distintos a Encargado General"
//   · "el sistema bloquea la acción con el mensaje: 'Resuelva todas las suspensiones'"
//   · "el P2 se muestra read-only con banner 'Sólo el Encargado General puede editar el listado'"
//
// Ninguna heurística gramatical distingue eso: el verbo está bien escrito y en indicativo. Lo
// que falta es contexto que sólo tiene la persona. Ensanchar los neutralizadores para taparlo
// abriría falsos NEGATIVOS a gran escala — el error caro.
//
// Reglas del mecanismo, deliberadas:
//   1. El MOTIVO es obligatorio. Sin motivo la marca NO cuenta y se avisa: una marca vacía es
//      un `skip` disfrazado, y un opt-out sin constancia es un opt-out
//      que nadie audita (mismo criterio que `@realness-exempt(REAL-CN)` en los E2E).
//   2. Se CUENTA en el artefacto y en las warnings — cada uso queda a la vista, y la lista es a
//      la vez el insumo para mejorar la heurística.
//   3. Con 3 o más en una misma story, grita: puede ser legítimo (una story read-only entera),
//      pero es exactamente la forma que tendría el abuso, así que se mira.
//   4. El texto de la marca se SACA antes de clasificar: si no, las palabras del motivo
//      ("no se puede asignar porque…") entran al clasificador y lo ensucian.
const EXENCION_C8_RE = /@runtime-exempt\(\s*DODRT-C8\s*\)\s*:?\s*([^@]*)/i;
const MOTIVO_MINIMO = 10;   // "es un nombre" ya son 13 — corta los "n/a", "-", "ver arriba".

// → { marcada, valida, motivo, texto } — `texto` SIEMPRE viene sin la marca.
function parseExencionC8(text) {
  const t = String(text || '');
  const m = EXENCION_C8_RE.exec(t);
  if (!m) return { marcada: false, valida: false, motivo: null, texto: t };
  const motivo = String(m[1] || '').replace(/\s+/g, ' ').trim().replace(/[.;,\s]+$/, '');
  const texto = (t.slice(0, m.index) + t.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
  return { marcada: true, valida: motivo.length >= MOTIVO_MINIMO, motivo: motivo || null, texto };
}

// Un comando que ESCRIBE. Igual criterio que classifyCmd: reconocer con certeza, no adivinar.
const CMD_MUTATES_RE = /-X\s*['"]?(POST|PUT|PATCH|DELETE)|--data(-raw|-binary|-urlencode)?\b|\s-d\s/i;
function cmdMutates(cmd) { return CMD_MUTATES_RE.test(typeof cmd === 'string' ? cmd : ''); }

// La regla del @ac exacto (el portón cuenta para un criterio sólo si una prueba que pasó lo nombra) frena en las
// historias que nacen desde este día. Una historia que ya estaba en su repo antes (la fecha de su primer commit) sigue
// con la regla de antes —la fila de la tabla cuenta por el portón de su spec— y la matriz le avisa qué pruebas no
// llevan el @ac. Una historia sin commit, o un repo que git no puede leer, es nueva. La fecha es la del último alta de
// esa ruta, sin seguir renombres ni copias: una historia copiada o renombrada de otra vieja, o con el nombre de una
// borrada, nace el día de su alta y no hereda la fecha de aquella.
const AC_EXACTO_DESDE = '2026-11-21';
const _nacimiento = new Map();
function nacioAntesDelAcExacto(storyPath) {
  if (_nacimiento.has(storyPath)) return _nacimiento.get(storyPath);
  let antes = false;
  try {
    const { sinGitDelPadre, idiomaFijo } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js'));
    const git = (args) => require('child_process').spawnSync('git', args,
      { cwd: path.dirname(storyPath), encoding: 'utf8', env: idiomaFijo(sinGitDelPadre()), timeout: 15000, windowsHide: true });
    const nombre = path.basename(storyPath);
    if (git(['ls-files', '--error-unmatch', '--', nombre]).status === 0) {
      const r = git(['log', '--no-renames', '--diff-filter=A', '--format=%cI', '-1', '--', nombre]);
      const fecha = r.status === 0 ? String(r.stdout).trim() : '';
      if (fecha) antes = fecha.slice(0, 10) < AC_EXACTO_DESDE;
    }
  } catch (_e) { antes = false; }
  _nacimiento.set(storyPath, antes);
  return antes;
}

// ¿Un título nombra el criterio N de la historia `sid` con su marca exacta? `@ac-1` no es `@ac-10` ni `@ac-1.5`, y un
// título que nombra otra historia (`@story-…`) y no ésta no cuenta para ella.
function tituloNombraAc(titulo, n, sid) {
  if (!new RegExp(`@ac-${n}(?![\\w.])`).test(titulo)) return false;
  const historias = String(titulo).match(/@story-[\w.-]*\w/g) || [];
  return !historias.length || historias.includes(`@story-${sid}`);
}

// Un título de test del gate que ejerce la mutación de ESTE AC: `@mutates` + `@ac-N`.
function tituloEjerceAc(titulo, n) {
  if (!/@mutates\b/i.test(titulo)) return false;
  return new RegExp(`@ac-${n}\\b`).test(titulo);
}

// Las dos escotillas de la matriz se leen en cada cálculo (`compute`, con su `env`), y cada una deja su renglón en
// bypass.log (`anotarEscotillas`):
//   · TYCON_RUNTIME_MATRIX_NO_MUTATION_CHECK=1 — no mira si la prueba de una acción la ejercitó. La salida normal es
//     ejecutar la acción o declararla.
//   · TYCON_RUNTIME_MATRIX_LEGACY=1 — apaga la clasificación: todo smoke cuenta como RUNTIME. Existe por si la
//     clasificación bloquea a alguien del equipo en medio de una story y no hay tiempo de declarar
//     `runtime_not_verifiable:`. NO es la salida normal — la salida normal es declarar el AC y waivearlo. Grita en las
//     warnings.
// Las dos se retiran en la fecha de corte de la lista única de interruptores (`enforce_from` en
// scripts/lib/env-switches.json): hasta ese día funcionan, avisan la fecha y anotan; desde ese día se ignoran, y el aviso
// nombra su salida normal (`escotillasVigentes`). La fecha de hoy es `opts.today`, para las pruebas.
const ESCOTILLAS = [['TYCON_RUNTIME_MATRIX_LEGACY', 'RUNTIME_MATRIX_LEGACY'], ['TYCON_RUNTIME_MATRIX_NO_MUTATION_CHECK', 'RUNTIME_MATRIX_NO_MUTATION_CHECK']];
const SALIDA_NORMAL = {
  TYCON_RUNTIME_MATRIX_LEGACY: 'declarar el criterio en `runtime_not_verifiable:` con su `covered_by:` y aceptarlo con la firma `runtime-waiver`',
  TYCON_RUNTIME_MATRIX_NO_MUTATION_CHECK: 'ejecutar la acción en la prueba (y marcarla `@mutates`), o, si el verbo no es una acción, declararlo con `@runtime-exempt(DODRT-C8)`',
};

/**
 * Las escotillas puestas en `env`, separadas por la fecha de corte: `{ vigentes: Set, avisos: [] }`. Un aviso por cada
 * una puesta: antes del corte, la fecha en que se retira; desde el corte, que se ignora y cuál es su salida normal.
 */
function escotillasVigentes(env, today) {
  const ES = require('./lib/controls-off.js').listaDeInterruptores();
  const vigentes = new Set();
  const avisos = [];
  // cada una por su nombre a la vista: el inventario de la lista única busca así a sus lectores
  const puestas = { TYCON_RUNTIME_MATRIX_LEGACY: env.TYCON_RUNTIME_MATRIX_LEGACY === '1',
    TYCON_RUNTIME_MATRIX_NO_MUTATION_CHECK: env.TYCON_RUNTIME_MATRIX_NO_MUTATION_CHECK === '1' };
  for (const [variable] of ESCOTILLAS) {
    if (!puestas[variable]) continue;
    if (ES.antesDelCorte(variable, today)) {
      vigentes.add(variable);
      avisos.push(`${variable}=1 se retira el ${ES.corteDe(variable)}: desde ese día no vale. La salida normal: ${SALIDA_NORMAL[variable]}.`);
    } else {
      avisos.push(`${variable}=1 ya no vale (se retiró el ${ES.corteDe(variable) || 'día de su corte'}) y se ignora. La salida normal: ${SALIDA_NORMAL[variable]}.`);
    }
  }
  return { vigentes, avisos };
}

/**
 * Un renglón en bypass.log por escotilla vigente, una vez por sesión, historia y día: la matriz se calcula varias veces
 * por comando (el cierre, el gancho del commit, la guía de QA), y un renglón por cálculo contaría de más. La sesión
 * sale de `opts.sessionId` o del ambiente; sin sesión, se anota en cada cálculo, con `sessionId: null`.
 */
function anotarEscotillas(env, sid, opts, vigentes) {
  // la lista se busca también con las skills en un clon aparte; sin ella no se puede anotar, y se dice
  const ES = require('./lib/controls-off.js').listaDeInterruptores();
  const puestas = ESCOTILLAS.filter(([variable]) => vigentes.has(variable));
  if (!puestas.length) return;
  if (typeof ES.anotarEscape !== 'function') {
    process.stderr.write(`runtime-matrix: ${puestas.map(([v]) => v).join(', ')} puesta(s), pero no encontré la lista de variables del arnés (scripts/lib/env-switches.js): no quedó anotado\n`);
    return;
  }
  const sessionId = opts.sessionId || ES.sesionDe(env);
  for (const [variable, kind] of puestas) {
    ES.anotarEscape({ stateDir: opts.stateDir, sessionId, kind, variable, story: sid, unaVez: `${sid}`, storyPath: opts.storyPath || null });
  }
}

// Ledger de smokes: JSONL {ts, story, acs, cmd, exit, via} escrito por smoke-run.sh.
// Anti-forja: cada entry válida tiene un ESPEJO en ~/.tycon/state/gates.log
// (append-only, fuera del repo) escrito por el mismo wrapper. Entry sin espejo → no cuenta.
function readSmokeLedger(evidenceDirs, sid, gatesLogPath) {
  const entries = [];
  let mirror = '';
  try { mirror = fs.readFileSync(gatesLogPath, 'utf8'); } catch { /* sin gates.log → nada verifica */ }
  // los renglones de humos del espejo, una vez: el espejo tiene decenas de miles de renglones y la historia, decenas de humos
  const humosDelEspejo = mirror.split('\n').filter((l) => l.includes('"type":"smoke-run"'));
  for (const dir of evidenceDirs) {
    const f = path.join(dir, `${sid}-smoke-ledger.jsonl`);
    if (!isFile(f)) continue;
    const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
    for (const line of lines) {
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      if (e.exit !== 0 || !Array.isArray(e.acs) || e.via !== 'smoke-run.sh') continue;
      // El espejo se matchea POR LÍNEA y la línea tiene que confirmar la corrida COMPLETA:
      // ts + story + acs + `"exit":0`. El ledger del repo es EDITABLE (viaja con el código); el
      // espejo del home no — así que todo campo que gatee un veredicto se confirma contra el
      // espejo, no contra el ledger. Sin eso, editar UN caracter del ledger
      // (`exit` 1→0) forjaría un RUNTIME verde: el flag estaría atado al espejo pero el exit no. Por eso
      // también se atan los acs (cierra la variante «reuso el ts de una corrida legítima con otros
      // acs»), y se filtra en vez de tomar la primera coincidencia, para tolerar dos corridas de la
      // misma story en el mismo segundo.
      const acsStr = `"acs":${JSON.stringify(e.acs)}`;
      const confirmadas = humosDelEspejo.filter((l) => l.includes(`"ts":"${e.ts}"`) &&
        l.includes(`"story":"${e.story}"`) && l.includes(acsStr) && l.includes('"exit":0'));
      const mirrored = confirmadas.length > 0;
      // El ancla cuenta sólo si una línea confirmada del espejo trae la misma: el registro viaja con el código y se edita.
      const delRegistro = e.target && Array.isArray(e.target.hermanos) ? JSON.stringify(e.target.hermanos) : null;
      const ancla = delRegistro && confirmadas.some((l) => l.includes(`"hermanos":${delRegistro}`)) ? e.target.hermanos : undefined;
      // El sello del árbol probado (historia 8.161), confirmado por el espejo como el ancla. Uno que el espejo no confirma
      // (editado en el registro) no da versión actual; un renglón sin sello sigue las reglas de siempre.
      const sello = e.tree === undefined ? undefined
        : confirmadas.some((l) => l.includes(`"tree":${JSON.stringify(e.tree)}`))
          ? { tree: e.tree, ...(e.tree_error ? { error: e.tree_error } : {}) }
          : { tree: null, error: 'el sello del registro no es el del espejo' };
      // (DODRT-C8) `--mutates` declarado en smoke-run.sh: cuenta SOLO si una línea
      // confirmada del espejo trae el flag. Es la vía de mutación para productos sin superficie
      // HTTP ni navegador.
      const mutatesOk = e.mutates === true && confirmadas.some((l) => l.includes('"mutates":true'));
      // `--environment` (contra qué entorno corrió: `staging`): cuenta sólo si una línea confirmada del espejo trae el mismo
      const entorno = typeof e.environment === 'string' && confirmadas.some((l) => l.includes(`"environment":${JSON.stringify(e.environment)}`))
        ? e.environment : null;
      // `--exercises` (qué repos ejercita el humo): cuenta sólo si una línea confirmada del espejo trae la misma lista
      const ejercita = Array.isArray(e.exercises) && e.exercises.length && e.exercises.every((r) => typeof r === 'string' && /^[A-Za-z0-9._-]+$/.test(r))
        && confirmadas.some((l) => l.includes(`"exercises":${JSON.stringify(e.exercises)}`)) ? e.exercises : null;
      // `--project-test` (#2156): la prueba del proyecto se corrió otra vez sin la HOME ni las variables del arnés. Cuenta
      // sólo si un renglón confirmado del espejo trae el mismo resultado, leído entero.
      const sinArnes = e.without_harness && typeof e.without_harness === 'object' && confirmadas.some((l) => {
        let m;
        try { m = JSON.parse(l); } catch (_e) { return false; }
        return JSON.stringify(m.without_harness) === JSON.stringify(e.without_harness);
      }) ? e.without_harness : null;
      // Lo que midió el humo (`duration_ms`, `measures`) decide el veredicto de un criterio con cota: se confirma contra
      // el espejo leyendo cada renglón, por igualdad exacta y `measures` entero. Nunca por «el texto contiene»:
      // `"duration_ms":100` está contenido en `"duration_ms":1005`.
      const llevaMedida = e.duration_ms !== undefined || e.measures !== undefined;
      const medidaConfirmada = !llevaMedida || confirmadas.some((l) => {
        let m;
        try { m = JSON.parse(l); } catch (_e) { return false; }
        return m.duration_ms === e.duration_ms && JSON.stringify(m.measures) === JSON.stringify(e.measures);
      });
      // Una línea `"v":2` trae su expectativa y su salida guardada, selladas en el espejo. Es `v:2` si lo
      // dice el registro O el espejo: borrar la marca del registro (que viaja con el código y se edita) no la vuelve
      // una línea vieja. Las líneas sin `v` en los dos lados cuentan como siempre.
      const v2 = e.v === 2 || confirmadas.some((l) => l.includes('"v":2'));
      const salidaProblema = v2 && mirrored ? problemaDeSalida(e, dir, confirmadas) : null;
      // La imagen que el humo guardó con `--capture`, verificada contra el espejo como la salida.
      const imagen = mirrored ? imagenDelHumo(e, dir, confirmadas) : { ruta: null, problema: null };
      // `linea`: la línea entera, para encontrar en git el commit de ESTA corrida; un checkout puede dejarle el `\r`.
      entries.push({ ...e, path: f, linea: line.replace(/\r$/, ''), tsMs: Date.parse(e.ts), mirrored, ancla, sello, mutatesOk, entorno, ejercita, sinArnes, medidaConfirmada, evidenceKind: classifyCmd(e.cmd),
        v2, salidaProblema, visual: imagen.ruta, visualProblema: imagen.problema });
    }
  }
  return entries;
}

// Por qué una línea `v:2` no cuenta, o null si cuenta. La salida se busca relativa a la carpeta del
// registro y su sha256 tiene que estar en una línea CONFIRMADA del espejo (fuera del repo); lo mismo la expectativa.
// Con dos corridas en el mismo segundo hay dos líneas confirmadas: alcanza con que UNA calce con las dos cosas.
function problemaDeSalida(e, dir, confirmadas) {
  const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
  const espejo = confirmadas.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const rel = typeof e.output === 'string' ? e.output : '';
  if (!rel || path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) return 'salida ausente';
  const abs = path.join(dir, rel);
  if (!isFile(abs)) return 'salida ausente';
  // Sin los `\r` de los finales de línea: la salida viaja por git y un checkout los reescribe (autocrlf en Windows,
  // `eol=lf` en el arnés). smoke-run.sh la sella con `\n`; sin normalizar, un humo legítimo pasaría por editado.
  const deLaSalida = espejo.filter((m) => m.output_sha === sha(fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n')));
  if (!deLaSalida.length) return 'salida cambiada después de correr';
  const shaDe = (v) => (typeof v === 'string' ? sha(v) : undefined);
  const calza = deLaSalida.some((m) => m.pass_if_sha === shaDe(e.pass_if) && m.fail_if_sha === shaDe(e.fail_if));
  return calza ? null : 'expectativa cambiada después de correr';
}

// ---------------------------------------------------------------- criterio con cota (@measure)

/**
 * Lo que dice la cota de un criterio sobre sus humos, o null si el criterio no tiene marca. `{ veredicto, medida,
 * avisos }`: `veredicto` es null si se cumplen todas las marcas, o `FUERA-DE-COTA` / `SIN-MEDICION` por la primera que
 * no. Para la medida cuentan sólo los humos que corrieron la app (`app-run`, aun con la variable vieja que cuenta todo
 * humo como corrida) y sin servidor simulado, con la medida confirmada por el espejo (el no confirmado se descarta y se
 * nombra). Decide el más nuevo; con el mismo sello, el peor.
 */
function juzgarMedida(textoCrudo, humos) {
  const { marcas, ilegibles } = smokeMeasures.marcas(textoCrudo || '');
  if (!marcas.length && !ilegibles.length) return null;
  if (ilegibles.length) {
    const motivo = `marca ilegible: ${ilegibles[0]}`;
    return { veredicto: 'SIN-MEDICION', avisos: ilegibles.map((t) => `marca ilegible: ${t}`),
      medida: { nombre: null, medido: null, unidad: null, cota: null, estado: 'sin-medicion', motivo } };
  }
  const candidatos = humos.filter((e) => e.evidenceKind === 'app-run' && !e.simuladoParaMedida);
  const confirmados = candidatos.filter((e) => e.medidaConfirmada);
  const descartados = candidatos.filter((e) => !e.medidaConfirmada).map((e) => e.ts);
  let primera = null;
  for (const marca of marcas) {
    const valorDe = (e) => {
      if (marca.nombre === 'duration') return Number.isInteger(e.duration_ms) && e.duration_ms >= 0 ? { value: e.duration_ms, unit: 'ms' } : null;
      const m = (Array.isArray(e.measures) ? e.measures : []).find((x) => x && x.name === marca.nombre && Number.isFinite(x.value));
      return m ? { value: m.value, unit: m.unit || null } : null;
    };
    const base = { nombre: marca.nombre, cota: smokeMeasures.textoCota(marca), ...(descartados.length ? { descartados } : {}) };
    const con = confirmados.filter(valorDe);
    if (!con.length) {
      const motivo = candidatos.some((e) => !e.medidaConfirmada && valorDe(e))
        ? 'medida no confirmada por el espejo'
        : `ningún humo fresco del criterio trae la medida ${marca.nombre}`;
      primera = { ...base, medido: null, unidad: null, estado: 'sin-medicion', motivo };
      break;
    }
    const juicio = (e) => ({ e, v: valorDe(e), c: smokeMeasures.comparar(valorDe(e), marca) });
    const malo = (j) => j.c.sinMedicion !== undefined || j.c.cumple === false;
    const nuevo = Math.max(...con.map((e) => e.tsMs));
    // Con el mismo sello decide el peor, y el orden de los renglones no cuenta: primero el que no se puede comparar,
    // después el que no cumple, y entre iguales el más lejos de la cota; el entorno sólo desempata.
    const enBase = (j) => (smokeMeasures.TIEMPO[j.v.unit] ? smokeMeasures.enMs(j.v.value, j.v.unit) : j.v.value);
    const haciaArriba = marca.op === '<' || marca.op === '<=';
    const gravedad = (j) => (j.c.sinMedicion !== undefined ? 2 : j.c.cumple === false ? 1 : 0);
    const delSello = con.filter((e) => e.tsMs === nuevo).map(juicio).sort((a, b) => gravedad(b) - gravedad(a)
      || String(a.c.sinMedicion || '').localeCompare(String(b.c.sinMedicion || ''))
      || (haciaArriba ? enBase(b) - enBase(a) : enBase(a) - enBase(b))
      || JSON.stringify(a.e.env || null).localeCompare(JSON.stringify(b.e.env || null)));
    const decide = delSello[0];
    const fuera = con.map(juicio).filter(malo).length;
    const res = { ...base, medido: decide.v.value, unidad: decide.v.unit, medidoTexto: smokeMeasures.textoMedido(decide.v),
      humo: decide.e.ts, ...(decide.e.env ? { entorno: decide.e.env } : {}),
      ...(con.length > 1 ? { otras: `${fuera} de ${con.length} fuera de cota` } : {}) };
    if (decide.c.sinMedicion !== undefined) { primera = { ...res, estado: 'sin-medicion', motivo: decide.c.sinMedicion }; break; }
    if (decide.c.cumple === false) { primera = { ...res, estado: 'fuera', motivo: null }; break; }
    if (!primera) primera = { ...res, estado: 'dentro', motivo: null, dentroDeTodas: true };
  }
  const veredicto = primera.estado === 'fuera' ? 'FUERA-DE-COTA' : primera.estado === 'sin-medicion' ? 'SIN-MEDICION' : null;
  delete primera.dentroDeTodas;
  return { veredicto, medida: primera, avisos: [] };
}

/** Lo que la fila del informe dice de la cota de un criterio; [] sin marca. */
function celdaDeMedida(a) {
  const m = a.medida;
  if (!m) return [];
  const out = [];
  const firmado = a.verdict === 'NOT-VERIFIABLE' || a.verdict === 'WAIVED-USER' || a.verdict === 'COVERED-NIGHTLY';
  if (firmado) out.push(`📏 declarado imposible de medir; ${m.medidoTexto && m.estado !== 'pendiente' ? `medido ${m.medidoTexto}, la cota es ${m.cota}` : 'sin medición'}`);
  else if (m.estado === 'dentro' || m.estado === 'fuera') out.push(`📏 medido ${m.medidoTexto}; la cota es ${m.cota} (humo ${m.humo})`);
  else out.push(`📏 ${textoDeMedida(a)}`);
  if (m.humo && (m.estado === 'dentro' || m.estado === 'fuera')) out.push(alcanceDeMedida(m));
  if (m.otras) out.push(`de los humos frescos con la medida, ${m.otras}`);
  if ((m.descartados || []).length) out.push(`⚠️ descartado(s) para la medida, no confirmada por el espejo: ${m.descartados.join(', ')}`);
  return out;
}

/** Lo medido y la cota de un criterio con la marca, en una línea; null sin marca. Lo usan el informe y los pedidos de firma. */
function textoDeMedida(a) {
  const m = a && a.medida;
  if (!m) return null;
  if (m.estado === 'pendiente') return `sin medición todavía (${m.motivo})`;
  if (m.estado === 'sin-medicion') return `sin medición: ${m.motivo}${m.cota ? ` (la cota es ${m.cota})` : ''}`;
  return `medido ${m.medidoTexto}; la cota es ${m.cota}`;
}

/** El entorno de la corrida que decidió: lo que una medición promete y lo que no. */
function alcanceDeMedida(m) {
  const en = m.entorno && m.entorno.os ? `${m.entorno.os}${m.entorno.tool ? ` (${m.entorno.tool})` : ''}` : 'un entorno sin anotar';
  return `una corrida en ${en}, ${String(m.humo || '').slice(0, 10)}; no es una prueba de carga ni dice nada de producción`;
}

const SALIDAS_DE_MEDIDA = 'Tres salidas: se mide de nuevo (re-correr el humo vía smoke-run.sh); se cambia el criterio (y eso cambia la historia); '
  + 'o se declara imposible en `runtime_not_verifiable:` con su prueba y lo firma una persona (`marker.js runtime-waiver`).';

/** Los renglones que imprimen el freno del commit y «Preparar el pull request» para los criterios con la marca que no salieron verdes. */
function lineasDeMedida(r) {
  const out = [];
  const de = (n) => `AC #${n}: ${textoDeMedida(r.perAc[n]) || 'sin medición'}`;
  for (const n of r.fueraDeCota || []) out.push(`📏 fuera de la cota — ${de(n)}`);
  for (const n of r.sinMedicion || []) out.push(`📏 sin medición — ${de(n)}`);
  for (const n of r.notVerifiable || []) if (r.perAc[n] && r.perAc[n].medida) out.push(`🟪 espera firma — ${de(n)}`);
  if ((r.fueraDeCota || []).length || (r.sinMedicion || []).length) out.push(SALIDAS_DE_MEDIDA);
  return out;
}

// ---------------------------------------------------------------- imagen de pantalla

/**
 * ¿Es este AC de pantalla? `@pantalla` en su texto: sí. `@sin-pantalla`: no. Sin marca, el de la story: en una story que
 * cablea interfaz todo AC es de pantalla, en una que no, ninguno. Con las dos marcas hay duda, y la duda es de pantalla.
 */
function esDePantalla(acText, storyEsUi) {
  const t = String(acText || '');
  if (/@pantalla\b/i.test(t)) return true;
  if (/@sin-pantalla\b/i.test(t)) return false;
  return !!storyEsUi;
}

/** Cómo sacar la imagen de un AC: lo que dicen el motivo de la matriz y el aviso de las stories ya en curso. */
function comoSacarLaImagen(n) {
  return `Sacala del sitio de laboratorio (nunca con datos de un cliente): con el E2E, poniendo \`@ac-${n}\` en el título del test ` +
    `que abre la pantalla (el portón guarda su captura y la ata al criterio), o con ` +
    `\`smoke-run.sh <evidence-dir> <ruta-de-la-story.md> --acs ${n} --pass-if '<qué tiene que pasar>' --capture <archivo.png|.webm> -- <comando>\`. ` +
    `Si el criterio no es de pantalla, marcalo \`@sin-pantalla\` en su texto.`;
}

/** El motivo por el que un AC de pantalla no cuenta como probado, con lo que impidió contar una imagen si lo hubo. */
function motivoSinImagen(n, problemas) {
  const porque = problemas && problemas.length ? ` (${problemas.join('; ')})` : '';
  return `falta la captura o la grabación del navegador${porque}. ${comoSacarLaImagen(n)}`;
}

/** La huella de un texto con los finales de línea normalizados (un checkout en Windows los reescribe). */
function shaDeTexto(texto) {
  return crypto.createHash('sha256').update(String(texto).replace(/\r\n/g, '\n')).digest('hex');
}

/** Las huellas de `captures.json` que el portón selló en el gates.log: Set de «<carpeta>|<sha256>». */
function sellosDeCapturas(gatesLogPath) {
  const sellos = new Set();
  let texto = '';
  try { texto = fs.readFileSync(gatesLogPath, 'utf8'); } catch { return sellos; }
  for (const linea of texto.split('\n')) {
    if (!linea.includes('"type":"e2e-captures"')) continue;
    try { const l = JSON.parse(linea); if (l.type === 'e2e-captures') sellos.add(`${l.folder}|${l.sha256}`); } catch { /* línea rota */ }
  }
  return sellos;
}

/**
 * Las imágenes que el portón E2E ató a cada AC: por cada gate fresco, en verde y con su espejo, el índice
 * `<clave>-captures-<ts>/captures.json` que escribe `e2e-evidence.js captures`. El índice cuenta sólo si el gates.log del
 * home (fuera del repo) trae su sello con la misma huella; cada imagen, sólo si es un archivo común, de la carpeta, con
 * extensión de imagen o .webm y su sha256 es el del índice. Suma a los AC que el título de su test nombró con `@ac-N`.
 * Un gate viejo, sin carpeta de capturas, no aporta imágenes y no es un problema; lo demás que no cuenta se dice.
 * → { porAc: Map(AC → [ruta relativa a la carpeta de la evidencia]), problemas: [texto] }.
 */
function imagenesDelE2e(gates, key, sellos, valeParaAc = () => true) {
  const porAc = new Map();
  const problemas = [];
  for (const g of gates) {
    const dir = path.join(path.dirname(g.path), `${key}-captures-${g.tsRaw}`);
    const carpeta = path.basename(dir);
    if (!isDir(dir)) continue;
    let crudo;
    let index;
    try { crudo = fs.readFileSync(path.join(dir, 'captures.json'), 'utf8'); index = JSON.parse(crudo); } catch (e) {
      // Sin índice no es un índice roto: son capturas de un portón sin esta regla, y se arreglan corriéndolo otra vez.
      problemas.push(e && e.code === 'ENOENT'
        ? `${carpeta} no tiene captures.json: capturas de un portón anterior a la regla del índice. Sus imágenes no cuentan: volvé a correr el portón E2E con los specs de la story.`
        : `captures.json ilegible en ${carpeta}: sus imágenes no cuentan.`);
      continue;
    }
    if (!Array.isArray(index)) { problemas.push(`captures.json de ${carpeta} no es una lista: sus imágenes no cuentan.`); continue; }
    if (!sellos.has(`${carpeta}|${shaDeTexto(crudo)}`)) {
      problemas.push(`captures.json de ${carpeta} sin sello en el espejo (gates.log) o cambiado a mano: sus imágenes no cuentan. Volvé a correr el gate E2E con el filtro de los specs de la story.`);
      continue;
    }
    for (const e of index) {
      const nombre = e && typeof e.file === 'string' ? e.file : '';
      if (!nombre || nombre !== path.basename(nombre) || !VISUAL_E2E_FILE_RE.test(nombre)) {
        problemas.push(`captures.json de ${carpeta}: «${String(nombre).slice(0, 60)}» no es una imagen de la carpeta: no cuenta.`);
        continue;
      }
      const abs = path.join(dir, nombre);
      let st;
      try { st = fs.lstatSync(abs); } catch { problemas.push(`${carpeta}/${nombre} no está en el disco: no cuenta.`); continue; }
      if (!st.isFile() || typeof e.sha256 !== 'string' ||
          crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex') !== e.sha256) {
        problemas.push(`${carpeta}/${nombre} no es la imagen que selló el gate (cambiada, o sin huella): no cuenta.`);
        continue;
      }
      for (const n of Array.isArray(e.acs) ? e.acs : []) {
        if (!Number.isInteger(n) || !valeParaAc(g, n)) continue;
        if (!porAc.has(n)) porAc.set(n, []);
        porAc.get(n).push(`${carpeta}/${nombre}`);
      }
    }
  }
  return { porAc, problemas };
}

/**
 * La imagen que un humo guardó con `--capture`, o por qué no cuenta. La ruta es relativa a la carpeta del registro y no
 * sale de ella; el archivo existe y es png o webm; y su sha256 es el del registro Y está en una línea CONFIRMADA del
 * espejo (fuera del repo): el registro viaja con el código y se edita, el espejo no.
 * → { ruta, problema }: `ruta` si cuenta; `problema` si el humo trae imagen y no cuenta; ambos null si no trae.
 */
function imagenDelHumo(e, dir, confirmadas) {
  if (typeof e.capture_error === 'string' && e.capture === undefined) return { ruta: null, problema: `la captura no se pudo guardar: ${e.capture_error}` };
  if (e.capture === undefined && e.capture_sha === undefined) return { ruta: null, problema: null };
  const rel = typeof e.capture === 'string' ? e.capture : '';
  if (!rel || path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..') || !VISUAL_SMOKE_FILE_RE.test(rel)) return { ruta: null, problema: 'ruta de la imagen no válida' };
  const abs = path.join(dir, rel);
  if (!isFile(abs)) return { ruta: null, problema: 'imagen ausente' };
  const sha = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
  const espejo = confirmadas.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  if (sha !== e.capture_sha || !espejo.some((m) => m.capture_sha === sha)) return { ruta: null, problema: 'imagen cambiada después de correr' };
  return { ruta: rel, problema: null };
}

/**
 * Cuándo arrancó la story: { ms, fuente, problemas }. `ms` es null si no se sabe (y entonces la regla rige). Primero el
 * dato que pasa quien llama (las pruebas); después el `startedAt` del marcador del pipeline (`<estado>/active/*.json`):
 * se busca por la ruta de la story (con varios, el más antiguo) y por el número sólo si en ese repo hay UN único marcador
 * con ese número; y por último el `created:` de la story, que con la fecha sola cuenta como el final de ese día. `fuente`
 * dice de cuál salió. Un marcador que no se puede leer va en `problemas`.
 */
function arranqueDeLaStory({ startedAt, activeDir, storyPath, repoRoot, sid, fm }) {
  const ms = (v) => { const t = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(String(v || '')); return Number.isFinite(t) ? t : null; };
  const problemas = [];
  if (startedAt !== undefined && startedAt !== null) return { ms: ms(startedAt), fuente: 'dada por quien llamó', problemas };
  const real = pathResolver.realPath;
  const mia = real(storyPath);
  const delRepo = repoRoot ? real(repoRoot) : null;
  let dePath = null;
  const delNumero = [];
  for (const f of safeReaddir(activeDir).filter((x) => x.endsWith('.json'))) {
    let m;
    try { m = JSON.parse(fs.readFileSync(path.join(activeDir, f), 'utf8')); } catch { problemas.push(`marcador ilegible: ${f}`); continue; }
    if (!m || typeof m !== 'object') { problemas.push(`marcador ilegible: ${f}`); continue; }
    const t = ms(m.startedAt);
    // `pipeline.js start` guarda la ruta relativa al repo: se resuelve contra el repo del marcador.
    const coincidePath = typeof m.storyPath === 'string' && (path.isAbsolute(m.storyPath) || m.repoPath)
      && pathResolver.samePath(real(path.isAbsolute(m.storyPath) ? m.storyPath : path.join(m.repoPath, m.storyPath)), mia);
    if (coincidePath && t !== null && (dePath === null || t < dePath)) dePath = t;
    if (!coincidePath && m.storyId != null && String(m.storyId) === String(sid) && m.repoPath && delRepo && pathResolver.samePath(real(m.repoPath), delRepo)) delNumero.push(t);
  }
  if (dePath !== null) return { ms: dePath, fuente: 'el marcador del pipeline', problemas };
  if (delNumero.length === 1 && delNumero[0] !== null) return { ms: delNumero[0], fuente: 'el marcador del pipeline (por el número de la story)', problemas };
  const created = (String(fm || '').match(/^created:\s*["']?([0-9][0-9T:.+\-Z]*)/m) || [])[1];
  if (!created) return { ms: null, fuente: null, problemas };
  // Con la fecha sola no se sabe la hora: cuenta como el final de ese día, para que una story creada el día del corte rija.
  const soloFecha = /^\d{4}-\d{2}-\d{2}$/.test(created);
  return { ms: ms(soloFecha ? `${created}T23:59:59Z` : created), fuente: 'el `created:` de la story', problemas };
}

function compactTsToMs(compact) {
  // 20260710T040445Z → ms
  const m = compact.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!m) return 0;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function defaultGatesLog() { return path.join(stateDirOf(os.homedir()), 'gates.log'); }

// ---------------------------------------------------------------- core

// Por qué la cadena descartó una firma, dicho en llano (los motivos los da lib/runtime-waiver.js).
const MOTIVO_EN_PALABRAS = {
  json: 'la línea no se puede leer o no tiene la forma de una firma',
  'sin-padre': 'su contenido no coincide con su cadena (la editaron a mano) o la línea de la que colgaba ya no está',
  'padre-posterior': 'cuelga de una línea que quedó más abajo en el archivo',
  'cuelga-de-descartada': 'cuelga de otra línea descartada',
};

/**
 * Las líneas del bloqueo para las firmas descartadas. Las imprimen `marker.js complete-step prepare-commit` y
 * `on-pre-commit.js`: un solo texto, para que los dos digan lo mismo. Vacío si no hay ninguna.
 */
function avisoFirmasDescartadas(r, storyPath) {
  const ds = (r && r.waiverDiscarded) || [];
  if (!ds.length) return [];
  const acs = [...new Set(ds.map((d) => d.ac))].sort((a, b) => a - b);
  const L = [`🟧 firma(s) DESCARTADA(S) por la cadena del registro (existen, pero no cuentan): ${acs.map((n) => '#' + n).join(', ')}`];
  for (const d of ds) L.push(`   AC#${d.ac} — ${d.approvedBy || '(sin nombre)'}${d.ts ? `, ${d.ts}` : ''} · ${d.log}:${d.line} · ${MOTIVO_EN_PALABRAS[d.motivo] || d.motivo}`);
  L.push(`   Volvé a firmar desde tu terminal: node <skill>/scripts/marker.js runtime-waiver ${storyPath}`);
  return L;
}

// El rango más largo que se lee en una celda AC: uno más largo es un error de tipeo, no una lista de criterios.
const TOPE_DE_RANGO = 100;

// Lo que una celda AC escribe para «esta prueba no nombra ningún criterio» (una regresión, una prueba de estructura).
const SIN_CRITERIO = new Set(['—', '–', '-', 'n/a', 'na', 'ninguno', 'ninguna', 'none']);
// Lo que escribe para «nombra todos los criterios».
const TODOS = new Set(['todos', 'todas', 'all']);

/**
 * Los criterios que nombra la celda AC de una prueba: `{ acs, legible, todos }`. Lee lo que lee la matriz (`acRefs` de
 * `parseTestsTable`: un número, un `N.M` que es su criterio padre) y además los rangos («1-3», «1–3») y los
 * subcriterios («4b» es el 4). Una celda vacía, «—» o «n/a» no nombra ninguno; «todos» los nombra todos. Una con algo
 * más es ilegible: no se sabe qué criterios nombra.
 */
function acsDeLaCelda(celda) {
  const t = String(celda == null ? '' : celda).replace(/\*/g, '').replace(/AC\s*/gi, '').replace(/#/g, '').replace(/\sy\s/g, ',').trim();
  if (!t || SIN_CRITERIO.has(t.toLowerCase())) return { acs: [], legible: true, todos: false };
  if (TODOS.has(t.toLowerCase())) return { acs: [], legible: true, todos: true };
  const acs = new Set();
  for (const p of t.split(/[,;\s]+/).filter(Boolean)) {
    const uno = /^(\d+)(?:\.\d+|[a-z])?$/i.exec(p);
    const rango = /^(\d+)[-–](\d+)$/.exec(p);
    if (uno) acs.add(Number(uno[1]));
    else if (rango && Number(rango[1]) <= Number(rango[2]) && Number(rango[2]) - Number(rango[1]) < TOPE_DE_RANGO) {
      for (let n = Number(rango[1]); n <= Number(rango[2]); n++) acs.add(n);
    } else return { acs: [], legible: false, todos: false };
  }
  return { acs: [...acs], legible: true, todos: false };
}

/**
 * Qué criterios sin correr de la matriz cubre la lista de pruebas de un rojo esperado (`marker.js expect-red acmatrix`):
 * cubierto = al menos una prueba de la tabla lo nombra y todas las que lo nombran están en la lista. Un criterio que
 * ninguna prueba nombra nunca queda cubierto, y una celda AC ilegible deja todo sin cubrir: no se sabe qué excusa.
 * `{ covered, uncovered, unknown }`: `unknown`, las pruebas de la lista que no están en la tabla.
 */
function debtCoverage(matrix, tests) {
  const lista = new Set((tests || []).map(String));
  const enTabla = new Set(matrix.testIds || []);
  const ilegible = (matrix.unreadableTests || []).length > 0;
  const covered = [];
  const uncovered = [];
  for (const n of matrix.notRun || []) {
    const nombran = (matrix.testsByAc || {})[n] || [];
    (!ilegible && nombran.length && nombran.every((t) => lista.has(t)) ? covered : uncovered).push(n);
  }
  return { covered, uncovered, unknown: [...lista].filter((t) => !enTabla.has(t)) };
}

function compute(opts) {
  // 🔴 storyPath SIEMPRE a absoluto. `discoverWorkspaceRoot` sube por el árbol de directorios, y con
  // un path RELATIVO degenera en silencio: para 'specs/<epic>/<story>.md' llega a basename==='specs'
  // y devuelve `path.dirname(path.dirname('specs'))` === '.', o sea el repo en vez del workspace →
  // `discoverEvidenceDirs` busca la evidencia en '<repo>/<hijo>/.advisors/dod-runtime' y NUNCA
  // encuentra '<repo>/.advisors/dod-runtime'. Resultado: matriz 0/N con la evidencia intacta en disco.
  //
  // `marker.js complete-step prepare-commit` pasa `marker.storyPath`, que `pipeline.js start` guarda RELATIVO al
  // repo: el gate del commit-prep bloquea con la matriz realmente verde, para cualquier dev, en
  // cualquier story. Y como el bloqueo "no tiene bypass para el agente", empuja al waiver TTY o a
  // DOD_BYPASS — o sea, degrada justo el gate que existe para no degradarse. Con el path relativo el
  // gate da ROJA 0/8 y con el absoluto VERDE 8/8, sobre exactamente la misma evidencia.
  const storyPath = opts.storyPath ? path.resolve(opts.storyPath) : opts.storyPath;
  if (!storyPath || !isFile(storyPath)) {
    return { structuralError: `story ilegible: ${storyPath}` };
  }
  const { content, fm } = readStory(storyPath);
  const sid = storyIdFrom(fm, storyPath);
  const env = opts.env || process.env;
  // `soloAcs`: la matriz de esos criterios y nada más (la ventana de una firma). Mide sólo los humos que los nombran: el
  // veredicto de un criterio no depende de los humos de otro. El resultado dice `parcial` y no sirve de matriz entera.
  const soloAcs = Array.isArray(opts.soloAcs) && opts.soloAcs.length ? new Set(opts.soloAcs.map(Number)) : null;
  const escotillas = escotillasVigentes(env, opts.today || new Date());
  const LEGACY_NO_MUTATION_CHECK = escotillas.vigentes.has('TYCON_RUNTIME_MATRIX_NO_MUTATION_CHECK');
  const LEGACY_SMOKE_KINDS = escotillas.vigentes.has('TYCON_RUNTIME_MATRIX_LEGACY');
  anotarEscotillas(env, sid, opts, escotillas.vigentes);

  if (/^dod_runtime_exempt:\s*true\b/m.test(fm)) {
    // el repo y los totales también en la exenta: el candado de la guía QA busca las pantallas desde
    // `repoRoot` y el generador de la guía lee `stats`; sin ellos, «la pantalla no está en el disco» y un TypeError
    const repoRoot = opts.repoRoot ? path.resolve(opts.repoRoot) : discoverRepoRoot(storyPath);
    const stats = { total: 0, runtime: 0, notRun: 0, sinImagen: 0, accionNoEjercida: 0, notVerifiable: 0, waived: 0, exentosC8: 0 };
    return { sid, exempt: true, green: true, hash: 'exempt', perAc: {}, warnings: [], avisos: [], sinImagen: [], acs: [], repoRoot, stats };
  }
  // La CLAVE de la evidencia. Si no se puede decidir —no se pudo recorrer el repo entero para
  // saber si el número se repite— la matriz NO adivina: es un error estructural (fail-closed).
  let keyInfo;
  // `keyStoryPath`: la ruta REAL de la story cuando `storyPath` es una copia (el freno del commit computa sobre
  // el contenido staged, escrito a un temporal): el repo, las hermanas y el tema salen de la real.
  try { keyInfo = evidenceKeyLib.evidenceKey(opts.keyStoryPath || storyPath, { id: sid }); } catch (e) {
    return { sid, structuralError: `no pude calcular la clave de la evidencia de la story: ${e.message}` };
  }
  const evKey = keyInfo.key;

  // Parsers compartidos con mech-check — fuente única (lib/story-checks.js).
  const sc = require(path.join(__dirname, 'lib', 'story-checks.js'));
  const acsFromSpec = sc.parseAcsFromSpec(content);
  // Texto de cada AC — para que el waiver le pueda MOSTRAR al usuario qué está aprobando, no sólo la
  // excusa de por qué no se puede correr. Best-effort: si no se puede aislar, se omite.
  // 🔴 NO entra al `hash`: el hash pinnea veredictos y evidencia, y una coma en la redacción del AC no
  // puede invalidar un waiver que el usuario ya dio sobre el mismo estado del código.
  const acTexts = sc.acTextsFromSpec(content);
  // La marca `@runtime-exempt(DODRT-C8)` se lee del texto ENTERO del AC: el de arriba se corta a 600 caracteres
  // y una marca al final de un AC largo se perdería en silencio.
  const acTextsEnteros = sc.acTextsFromSpec(content, { maxChars: Infinity });
  // La marca de cota (`@measure`) se lee del texto crudo: el limpio borra los acentos graves, y una marca citada como
  // ejemplo entre ellos parecería una marca.
  const acTextsCrudos = sc.acTextsFromSpec(content, { crudo: true });
  const table = sc.parseTestsTable(content);
  // Universo de ACs = sección AC ∪ columna AC de la tabla (defensa contra parsers que
  // subcuenten: la tabla es el contrato de cobertura y también vota).
  const acSet = new Set(acsFromSpec);
  for (const r of table.rows) for (const n of r.acRefs) acSet.add(n);

  // Qué pruebas de la tabla nombran cada criterio, con la misma lectura de la tabla y sus rangos: lo usa la cobertura de
  // una deuda en vivo (`debtCoverage`). Una prueba con la celda AC ilegible queda en `unreadableTests`. Una fila sin id
  // que nombra un criterio entra con su nombre: no puede estar en ninguna lista, así que ese criterio no queda cubierto.
  const testsByAc = {};
  const testIds = [];
  const unreadableTests = [];
  // los criterios de cada prueba con id: dicen si un archivo de pruebas compartido trae una prueba de la tanda medida
  const acsDeLaPrueba = new Map();
  for (const r of table.rows) {
    const id = r.tid || `(sin id: ${r.name})`;
    if (r.tid) testIds.push(r.tid);
    const c = r.acCell == null ? { acs: r.acRefs, legible: true, todos: false } : acsDeLaCelda(r.acCell);
    if (!c.legible) unreadableTests.push(id);
    if (r.tid) acsDeLaPrueba.set(r.tid, c.todos ? [...acSet] : c.acs);
    for (const n of (c.todos ? [...acSet] : c.acs)) (testsByAc[n] = testsByAc[n] || []).push(id);
  }
  // Qué archivos declarados ejercitan las pruebas de cada criterio (la columna `Archivos` de la tabla). Lo declara la
  // historia, antes de programar, y no quien corre el humo: así quien se ahorra repetirlo no elige el alcance. Un criterio
  // con una prueba sin la columna, nombrado por una celda AC ilegible, o sin ninguna prueba, queda sin saber (null) y
  // vence como siempre
  const archivosPorCriterio = new Map();
  for (const r of table.rows) {
    const c = r.acCell == null ? { acs: r.acRefs, legible: true, todos: false } : acsDeLaCelda(r.acCell);
    for (const n of (!c.legible || c.todos ? [...acSet] : c.acs)) {
      if (!c.legible || !r.archivos || archivosPorCriterio.get(n) === null) { archivosPorCriterio.set(n, null); continue; }
      const s = archivosPorCriterio.get(n) || new Set();
      for (const a of r.archivos) s.add(sinPunto(a));
      archivosPorCriterio.set(n, s);
    }
  }

  // La tanda medida: la de la ejecución (`opts.batch`, que la sesión anota con `marker.js set-batch`) o las que cierra
  // un commit (`opts.closingBatches`, que el control del commit saca del diff). Sin ninguna, el universo es el de
  // siempre: nunca se achica por no saber. `compute` no lee el marcador: la tanda le llega sólo como opción. Con tanda,
  // el universo son sus criterios (`acs` ∪ `acs_pending`) más los de ninguna tanda; los de las otras salen y se dice.
  // Un nombre que no existe, una tanda de la ejecución ya `done` o nombres repetidos son un error estructural: medir
  // otra cosa que la pedida sería peor que no medir.
  // El repo de la historia, el de arriba y los hermanos declarados (con su copia en la rama de la historia): donde se
  // busca el código declarado, para la frescura y para atar un archivo cambiado a su tanda.
  // `opts.repoRoot` existe para el caller que computa sobre una COPIA tmp del spec (on-pre-commit.js, contenido
  // staged): ahí la discovery desde el path no ve el repo real y degradaría a fail-closed con la evidencia en disco.
  const repoRoot = opts.repoRoot ? path.resolve(opts.repoRoot) : discoverRepoRoot(storyPath);
  // la carpeta de los repos, desde la ruta REAL: desde la copia tmp no se ve, y sin ella `<Hermano>/archivo` no se lee
  // y ninguna evidencia cuenta (el commit daba 0 donde el pipeline daba todo en verde)
  const wsRoot = opts.workspaceRoot || discoverWorkspaceRoot(opts.keyStoryPath ? path.resolve(opts.keyStoryPath) : storyPath);
  const evCfg = parseEvidenceConfig(repoRoot);
  // Cada hermano declarado cuenta también en su worktree de la rama de la story: es el mismo repo, y es donde el portón
  // lo corre (lib/companion-repos.js). Sin esto, su evidencia saldría «de un repo NO declarado» y no contaría.
  const companionLib = require(path.join(__dirname, 'lib', 'companion-repos.js'));
  const rama = repoRoot ? companionLib.ramaDe(repoRoot) : null;
  // sin rama (la cabeza suelta), el worktree se busca igual por el número de la historia
  const numeroDeLaHistoria = /\d/.test(sid) ? sid : null;
  const porRama = repoRoot && (rama || numeroDeLaHistoria) ? evCfg.roots.map((r) => companionLib.enLaMismaRama(companionLib.real(r), rama, numeroDeLaHistoria)) : [];
  // La copia donde corre la ejecución (`opts.codeRepo`: la del marcador, o la de `--code-repo`) tiene el código de la
  // historia: si tiene trabajo propio, gana sobre la elegida por la rama, que con la historia en `main` es el checkout
  // compartido. Los otros hermanos van a su copia del mismo sufijo
  const { elegidas: enRama, avisos: copiasDeLaEjecucion } = companionLib.enLaEjecucion(repoRoot ? evCfg.roots : [], porRama, opts.codeRepo, { rama, numero: numeroDeLaHistoria });

  // La historia leída del clon compartido, en `main`: su evidencia y su código están en la copia donde se trabaja. Pasar a
  // done y el control del commit miden el repo de la historia tal como está. Con el número repetido en el repo, la rama
  // no dice de cuál es
  const deLaHistoria = repoRoot && !opts.paraDone && !opts.keyStoryPath
    ? companionLib.copiaDeLaHistoria(repoRoot, storyPath, { mismaHistoria: require(path.join(__dirname, 'lib', 'same-story.js')).mismaHistoria, codeRepo: opts.codeRepo, numero: keyInfo.repeated ? null : numeroDeLaHistoria }) : null;
  const copiaPropia = (deLaHistoria && deLaHistoria.copia) || null;
  // una tanda que la ejecución ya cerró en la historia de su copia está hecha, aunque el clon todavía no lo diga
  let hechasEnLaCopia = new Set();
  try {
    if (copiaPropia && deLaHistoria.historia) {
      hechasEnLaCopia = new Set(sc.parsePipelinesBlock(fs.readFileSync(deLaHistoria.historia, 'utf8'))
        .filter((t) => String(t.status || '').toLowerCase() === 'done').map((t) => t.name));
    }
  } catch (_) { /* sin leerla, vale lo que dice el clon */ }
  if (copiaPropia) {
    copiasDeLaEjecucion.push(`La evidencia y el código de ${path.basename(repoRoot)} se leen también de la copia de la historia ${copiaPropia}${deLaHistoria.atras > 0 ? `, ${deLaHistoria.atras} commits atrás de main` : ''}.`);
  } else if (deLaHistoria && deLaHistoria.distinta) {
    copiasDeLaEjecucion.push(`La historia ${sid} es distinta en su copia (${deLaHistoria.distinta}): acá no cuentan la evidencia ni el código de esa copia. Corré la matriz sobre ésa.`);
  } else if (deLaHistoria) {
    copiasDeLaEjecucion.push(`${deLaHistoria.varias.length} copias de ${path.basename(repoRoot)} nombran la historia ${sid} (${deLaHistoria.varias.join(' · ')}): no elijo ninguna.`);
  }

  const tandas = sc.parsePipelinesBlock(content);
  const pedidas = opts.batch != null ? [String(opts.batch)]
    : (Array.isArray(opts.closingBatches) && opts.closingBatches.length ? opts.closingBatches.map(String) : null);
  const deTanda = (t) => [...new Set([...t.acs, ...t.acsPending])];
  const propios = new Set();
  const avisosDeTanda = [];
  if (pedidas) {
    const nombres = tandas.map((t) => t.name);
    const lista = `tandas: ${nombres.join(', ') || '(ninguna)'}`;
    const repetidos = [...new Set(nombres.filter((n, i) => nombres.indexOf(n) !== i))];
    if (repetidos.length) return { sid, structuralError: `el bloque pipelines tiene nombres repetidos (${repetidos.join(', ')}): no sé qué tanda medir (${lista})` };
    for (const n of pedidas) {
      const t = tandas.find((x) => x.name === n);
      if (!t) return { sid, structuralError: `la tanda «${n}» no está en el bloque pipelines de la historia (${lista})` };
      // la tanda de la corrida abierta se mide aunque la sesión ya la haya cerrado en la historia; a mano, no
      if (opts.batch != null && !opts.deLaCorrida && String(t.status || '').toLowerCase() === 'done') {
        return { sid, structuralError: `la tanda «${n}» está done: una tanda hecha no se entrega de nuevo (${lista})` };
      }
      for (const a of deTanda(t)) propios.add(a);
    }
    // Al cerrar tandas, también los criterios que tenían antes del commit (`opts.closingAcsBefore`, del HEAD): mover un
    // criterio a otra tanda en el mismo commit que la cierra no lo saca de lo que se mide.
    if (opts.batch == null) for (const a of (opts.closingAcsBefore || [])) propios.add(Number(a));
    const inexistentes = [...propios].filter((a) => !acSet.has(a));
    for (const a of inexistentes) avisosDeTanda.push(`El criterio ${a} de la tanda ${pedidas.join(', ')} no está entre los criterios de la historia.`);
    if (propios.size && inexistentes.length === propios.size) {
      return { sid, structuralError: `ningún criterio de la tanda ${pedidas.join(', ')} (${[...propios].join(', ')}) está entre los criterios de la historia: medirla sería medir nada (${lista})` };
    }
    if (!propios.size) avisosDeTanda.push(`La tanda ${pedidas.join(', ')} no declara criterios (acs / acs_pending): mido todas las tandas.`);
  }
  // Con tanda, la lista de lo que cambió la corrida la pasa quien llama (`opts.changed`): no se saca del git del repo de
  // la historia. Sin la lista (falta, o `null` porque git no respondió), no se sabe si la corrida tocó otra tanda: no se
  // achica.
  const sinLista = pedidas !== null && propios.size > 0 && !Array.isArray(opts.changed);
  if (sinLista) avisosDeTanda.push('Se pidió la tanda, pero sin la lista de cambios de la corrida no achico: mido todas las tandas.');
  const midiendoTanda = pedidas !== null && propios.size > 0 && !sinLista;
  // Un archivo que cambió la corrida y la historia ata SÓLO a otras tandas devuelve sus criterios: la corrida tocó lo
  // que esas tandas entregan. Uno que nombra también la tanda medida, o ninguna, no devuelve. Un archivo que nombran
  // sólo tandas bloqueadas las devuelve: alguien está construyendo lo bloqueado. Uno que nombra también una tanda que
  // no está bloqueada no devuelve las bloqueadas: es un archivo compartido, y el cambio es de la otra.
  const vuelven = new Map();
  if (midiendoTanda) {
    const codeRepo = opts.codeRepo ? path.resolve(opts.codeRepo) : repoRoot;
    const lugares = [...new Set([repoRoot, copiaPropia, wsRoot, ...evCfg.roots, ...enRama, codeRepo].filter(Boolean))];
    const bloqueadas = new Set(tandas.filter((t) => String(t.status || '').toLowerCase() === 'blocked').map((t) => t.name));
    for (const c of opts.changed) {
      const donde = { codeRepo: codeRepo || '.', lugares, real: companionLib.real };
      const atadas = tandasDelCambio(content, String(c), donde);
      if (!atadas.length || atadas.some((n) => pedidas.includes(n))) continue;
      // una fila de la tabla de pruebas que nombra el archivo y prueba un criterio de la tanda medida lo hace también
      // suyo: el archivo de pruebas de una pantalla, con la prueba de la tanda medida y las de otras, es compartido
      const deLaMedida = (id) => (acsDeLaPrueba.get(id) || []).some((a) => propios.has(a));
      if (rutasDelCambio(content, String(c), donde).some((r) => filasQueNombran(content, r).some(deLaMedida))) continue;
      const activas = atadas.filter((n) => !bloqueadas.has(n));
      for (const n of activas.length ? activas : atadas) vuelven.set(n, [...new Set([...(vuelven.get(n) || []), String(c)])]);
    }
  }
  const returnedAcs = new Set();
  const returnedBy = [];
  for (const t of tandas) {
    if (!vuelven.has(t.name)) continue;
    const suyos = deTanda(t).filter((a) => !propios.has(a) && acSet.has(a));
    for (const a of suyos) returnedAcs.add(a);
    if (suyos.length) returnedBy.push(`${t.name} (AC ${suyos.join(', ')}), porque la corrida cambió ${vuelven.get(t.name).join(', ')}`);
  }
  const outOfBatchAcs = new Set();
  const fueraDeTanda = [];
  if (midiendoTanda) {
    for (const t of tandas) {
      if (pedidas.includes(t.name) || vuelven.has(t.name) || String(t.status || '').toLowerCase() === 'blocked') continue;
      const ajenos = deTanda(t).filter((a) => !propios.has(a) && acSet.has(a));
      for (const a of ajenos) outOfBatchAcs.add(a);
      if (ajenos.length) fueraDeTanda.push(`${t.name} (AC ${ajenos.join(', ')})`);
    }
  }

  // Tandas declaradas BLOQUEADAS (story-format §1.1): los `acs_pending` de un pipeline con
  // `status: blocked` se EXCLUYEN del universo — su superficie no existe todavía por
  // definición (blocked_by lo documenta), así que "correrlos" es imposible y contarlos como
  // NOT-RUN bloquearía el commit-prep de toda story multi-tanda (p. ej. el frontend de una tanda
  // bloqueada hasta mergear el backend). Sin tanda medida, SOLO `blocked` a propósito:
  // una tanda `pending` puede ser exactamente la que se está entregando en ESTE run, y
  // excluirla vaciaría el gate. Con tanda medida, ésa se mide entera aunque esté bloqueada.
  // La exclusión queda visible en `blockedAcs` + warning.
  // Lo declarado no alcanza: si el commit (o la corrida, desde `opts.baseSha`) cambia un archivo de pantalla de una
  // tanda bloqueada, sus criterios vuelven a la matriz, con la misma regla que la baja de la pantalla
  // (`ui-signal.js → blockedScreenTouched`). `opts.changed` da la lista; sin ella sale de git.
  const uiSignal = require(path.join(__dirname, 'lib', 'ui-signal.js'));
  const changed = Array.isArray(opts.changed) ? opts.changed : (repoRoot ? uiSignal.changedFiles(repoRoot, opts.baseSha) : null);
  const touched = uiSignal.blockedScreenTouched(content, repoRoot, changed);
  const blockedAcs = new Set();
  const blockedByPipeline = [];
  const blockedBack = [];
  for (const p of tandas) {
    if (midiendoTanda && (pedidas.includes(p.name) || vuelven.has(p.name))) continue;
    const pendientes = p.acsPending.filter((n) => !propios.has(n));
    if (p.status === 'blocked' && pendientes.length && touched.names.includes(p.name)) {
      blockedBack.push(`${p.name || '(sin nombre)'}: ACs ${pendientes.join(',')}`);
    } else if (p.status === 'blocked' && pendientes.length) {
      for (const n of pendientes) blockedAcs.add(n);
      blockedByPipeline.push(`${p.name || '(sin nombre)'}: ACs ${pendientes.join(',')}`);
    }
  }
  const acs = [...acSet].filter((n) => !blockedAcs.has(n) && !outOfBatchAcs.has(n)).sort((a, b) => a - b);

  if (acs.length === 0) {
    return { structuralError: `story sin ACs parseables ni tabla ### Tests con columna AC: ${storyPath}` };
  }

  const warnings = [];
  // Avisos que no bloquean: un AC de pantalla sin imagen en una story que arrancó antes del corte.
  const avisos = [];
  if (blockedBack.length) {
    const lista = touched.screens.slice(0, 3).join(', ') + (touched.screens.length > 3 ? '…' : '');
    warnings.push(`ACs de tanda blocked que VUELVEN al gate porque el commit cambia su pantalla (${lista}): ${blockedBack.join(' · ')}.`);
  }
  warnings.push(...avisosDeTanda);
  if (returnedBy.length) warnings.push(`Se mide la tanda ${pedidas.join(', ')}, y vuelven a la matriz: ${returnedBy.join(' · ')}.`);
  if (fueraDeTanda.length) {
    warnings.push(`Se mide la tanda ${pedidas.join(', ')}: fuera de esta tanda: ${fueraDeTanda.join(' · ')}. Pasar la historia a review las pide todas.`);
  }
  if (blockedAcs.size) {
    warnings.push(`ACs EXCLUIDOS del gate por tanda blocked (deuda declarada con blocked_by, no "sin correr"): ${blockedByPipeline.join(' · ')}. Se re-incorporan solos cuando esa tanda deje de estar blocked.`);
  }
  if (acsFromSpec.length !== acs.length) {
    const onlyTable = acs.filter((n) => !acsFromSpec.includes(n));
    // 🔴 La redacción importa: un aviso que dice "revisar formato de la story" culpa a la story.
    // Si la causa es el PARSER (que no ve ACs de la sección), el aviso tiene que apuntar al parser.
    // Un aviso que apunta al lugar equivocado es peor que no tenerlo: consume la atención y la manda
    // al lado contrario.
    if (onlyTable.length) warnings.push(`ACs que aporta SOLO la tabla de Tests, no la sección AC: ${onlyTable.join(', ')}. La cobertura de acá abajo los incluye igual (la tabla también vota). Antes de tocar la story, descartar que sea el parser: \`node -e "console.log(require(require('os').homedir()+'/${require('./lib/home-command.js').pipelineRel('scripts/lib/story-checks.js')}').parseAcsFromSpec(require('fs').readFileSync('<story>','utf8')))"\` — si eso cuenta menos ACs de los que la sección declara a simple vista, el bug es del parser, no del formato.`);
  }

  const fePaths = evCfg.fePaths;
  warnings.push(...copiasDeLaEjecucion);
  const evidenceRoots = repoRoot ? [...new Set([repoRoot, ...(copiaPropia ? [copiaPropia] : []), ...evCfg.roots, ...enRama])] : [];
  // Cómo se resolvió cada hermano que no está al lado del repo (la raíz de repos), o por qué no: nunca en silencio.
  warnings.push(...evCfg.warnings);
  for (const miss of evCfg.missing) {
    warnings.push(`companion_repo declarado en .tycon/advisors.yaml pero INEXISTENTE: ${miss} — no aporta evidencia (¿typo o repo sin clonar?).`);
  }
  if (evCfg.blockPresent && !evCfg.roots.length && !evCfg.missing.length && !evCfg.fePaths.length) {
    warnings.push('⚠️ .tycon/advisors.yaml tiene bloque `evidence:` pero el parser le sacó 0 entradas — la config está siendo IGNORADA. Revisá el formato: listas block (`- item`, mismo indent o más que la key) o flow (`companion_repos: [A, B]`).');
  }
  if (!repoRoot && !(opts.evidenceDirs && opts.evidenceDirs.length)) {
    warnings.push(`⛔ no pude determinar el repo git que contiene la story (${storyPath}) — sin repo no hay atribución segura: NINGUNA evidencia cuenta (fail-closed). Corré con --evidence-dir si la atribución la garantiza el caller.`);
  }
  const evidenceDirs = opts.evidenceDirs && opts.evidenceDirs.length
    ? opts.evidenceDirs
    : evidenceRoots.flatMap(evidenceDirsUnder);
  // Evidencia que reclama esta story en repos hermanos NO declarados: no cuenta, y se dice.
  // Sólo con repo determinado: sin repoRoot el fail-closed de arriba ya
  // aplica, y el scan con allowedRoots vacío acusaría al PROPIO repo como "NO declarado".
  const excluded = repoRoot ? scanExcludedClaims(path.dirname(repoRoot), evidenceRoots, evKey) : [];
  if (excluded.length) {
    warnings.push(`🚫 evidencia que reclama la story ${sid} encontrada en repos NO declarados: ${excluded.join(', ')} — NO cuenta. La evidencia sale del repo que contiene la story; si un hermano es parte del MISMO producto (FE/BE separados), declaralo en .tycon/advisors.yaml → evidence.companion_repos.`);
  }
  const gatesLogPath = opts.gatesLogPath || path.join(stateDirOf(os.homedir()), 'gates.log');

  // Staleness: último edit de CÓDIGO de los archivos declarados por la story, por lado.
  // Los paths del frontmatter vienen repo-relativos (ej. `mcp/src/...`), ws-relativos (ej. `<producto>/src/...`) o
  // relativos a un hermano declarado: se buscan en el repo de la historia, la carpeta de arriba, cada hermano y su
  // worktree de la rama, y se juzga cada copia que existe. Un archivo que no se mira deja ciego el chequeo de frescura y
  // la evidencia vieja cuenta. Con `allForms`: acá leer más archivos declarados vence más evidencia, no menos.
  const declared = parseDeclaredFiles(content, { allForms: true }).filter((f) => CODE_FILE_RE.test(f));
  // Un hermano con copia en la rama de la historia se juzga en esa copia, no en el declarado: el declarado suele ser el
  // clon compartido, en main y sin el código de la historia, y cuando avanza vencería la evidencia sin que el código de
  // la historia cambie. Las dos rutas, reales: con un enlace en el camino, compararlas crudas vería una copia que no hay.
  const copiaDe = new Map();
  evCfg.roots.forEach((r, i) => {
    if (!enRama[i]) return;
    const declarado = companionLib.real(r);
    const copia = companionLib.real(enRama[i]);
    if (copia !== declarado) copiaDe.set(declarado, copia);
  });
  // El repo de la historia, igual: se juzga donde se trabaja. `<su nombre>/ruta`, desde la carpeta de arriba, caería en su
  // checkout principal, que con la historia en una copia con sufijo está en otra rama
  const propio = repoRoot ? companionLib.real(copiaPropia || repoRoot) : null;
  const principal = repoRoot ? companionLib.checkoutPrincipal(repoRoot) : null;
  const delPropio = new Set([repoRoot && companionLib.real(repoRoot), principal].filter((d) => d && d !== propio));
  for (const d of delPropio) if (!copiaDe.has(d)) copiaDe.set(d, propio);
  // sin copia aparte, el declarado que está él mismo en la rama de la historia (o en una que nombra su número) es su copia.
  // `main` no nombra a ninguna historia: un declarado en `main` es su copia sólo al día con su origin/main y limpio
  const enSuRama = (r) => {
    const suya = companionLib.ramaDe(r);
    const mismaRama = rama && suya === rama && (rama !== 'main' || companionLib.mainAlDia(r));
    return Boolean(suya && (mismaRama || companionLib.ramaNombraLaStory(suya, numeroDeLaHistoria)));
  };
  const sinCopia = evCfg.roots.map((r) => companionLib.real(r)).filter((r) => !copiaDe.has(r) && !enSuRama(r));
  const dentroDe = (p, raiz) => pathResolver.isInside(p, raiz);
  const lugares = [...new Set([repoRoot, wsRoot, ...evCfg.roots.filter((r) => !copiaDe.has(companionLib.real(r))), ...enRama].filter(Boolean))];
  // Con copia de la historia, sus archivos tal como están en el clon. La evidencia que no está guardada en la copia pudo
  // probar cualquiera de los dos: vale sólo si vale para los dos. Con uno solo, una copia vieja la dejaría sin vencer
  const delClon = [];
  let maxCodeMtime = 0;
  const kindMtime = { fe: 0, be: 0 };
  const codeFiles = [];
  // Una ruta de código sin ninguna copia no se pudo leer: ninguna evidencia cuenta, porque no se sabe si cambió.
  const noLeidos = [];
  const deTandaBloqueada = [];
  // midiendo una tanda, lo que todavía no existe y la historia ata sólo a otras tandas sin hacer no es código de lo medido
  const deTandaNoMedida = [];
  // `<hermano>/ruta`, con el nombre del hermano adelante, es esa ruta adentro del hermano, esté donde esté: desde la
  // carpeta de arriba sólo se encuentra si el hermano vive ahí. Con su copia en la rama, va a la copia (más abajo). El
  // nombre escrito con otra mayúscula cuenta sólo donde el disco no las distingue, como la misma ruta desde arriba
  const porNombre = evCfg.roots.map((r) => ({ nombre: companionLib.label(r), raiz: companionLib.real(r) }));
  if (principal && !porNombre.some((h) => h.nombre === path.basename(principal))) porNombre.push({ nombre: path.basename(principal), raiz: propio });
  // un hermano que vive adentro de la carpeta del repo de la historia es suyo, no de la copia
  const deUnHermano = (p) => evCfg.roots.some((r) => dentroDe(p, companionLib.real(r)));
  const nombra = (primero, h) => primero === h.nombre
    || (pathResolver.sameName(primero, h.nombre) && fs.existsSync(path.join(path.dirname(h.raiz), primero)));
  for (const rel of declared) {
    const copias = new Map();
    const intentos = lugares.map((desde) => ({ desde, relEn: rel }));
    const primero = rel.split('/')[0];
    for (const h of porNombre) {
      if (rel.includes('/') && nombra(primero, h)) intentos.push({ desde: h.raiz, relEn: rel.slice(primero.length + 1) });
    }
    // dónde se buscó, para el aviso: los lugares y la ruta adentro de cada hermano que la nombra
    const buscada = [...lugares, ...intentos.slice(lugares.length).map((i) => path.join(copiaDe.get(i.desde) || i.desde, i.relEn))];
    for (const { desde, relEn } of intentos) {
      let lugar = desde;
      let abs = path.resolve(lugar, relEn);
      // la ruta real con la forma del disco (mayúsculas incluidas, y también la de un archivo que no existe), la misma que
      // usan las llaves de las copias: con otra, una ruta escrita con otra mayúscula no se reconocería como del hermano
      let real = companionLib.real(abs);
      // una ruta escrita desde la carpeta de arriba que cae en un hermano con copia: la misma ruta en la copia (salvo que ya
      // esté en ella: un worktree puede vivir dentro de la carpeta de su repo). Antes de mirar si existe: un archivo que la
      // historia crea sólo en su copia no está en el declarado
      const reemplazado = [...copiaDe.keys()].find((d) => dentroDe(real, d) && !dentroDe(real, copiaDe.get(d)) && !(delPropio.has(d) && deUnHermano(real)));
      if (reemplazado) {
        if (copiaPropia && delPropio.has(reemplazado) && isFile(abs) && !delClon.some((f) => f.abs === real)) {
          delClon.push({ rel: `${rel} (en ${path.basename(reemplazado)})`, declarado: rel, abs: real, mt: mtimeMs(real), sinCopia: null });
        }
        lugar = copiaDe.get(reemplazado);
        abs = path.join(lugar, path.relative(reemplazado, real));
        real = abs;
      }
      if (!isFile(abs)) continue;
      if (!copias.has(real)) copias.set(real, { abs, lugar, sinCopia: sinCopia.find((d) => dentroDe(real, d)) || null });
    }
    if (!copias.size) {
      const tandas = tandasBloqueadasDe(content, rel);
      // las que la corrida devolvió a la matriz también se miden: su código sin crear anula como siempre
      const deOtra = !tandas && midiendoTanda ? tandasNoMedidasDe(content, rel, [...pedidas, ...vuelven.keys()], hechasEnLaCopia) : null;
      if (tandas) deTandaBloqueada.push({ rel, tandas });
      else if (deOtra) deTandaNoMedida.push({ rel, tandas: deOtra });
      else noLeidos.push({ rel, lugares: buscada });
      continue;
    }
    for (const { abs, lugar, sinCopia: declarado } of copias.values()) {
      // Una copia que se juzga en el hermano tal como está declarado y que su main ya cambió después es vieja: su verde
      // no dice nada del código de hoy. Sin poder preguntarle a git, tampoco se sabe: las dos no se pueden mirar.
      if (declarado) {
        const despues = companionLib.mainCambioDespues(abs);
        if (despues.error || despues.commit) {
          noLeidos.push({ rel, lugares, atrasado: { hermano: declarado, ...despues } });
          continue;
        }
      }
      const mt = mtimeMs(abs);
      // Con más de una copia, el aviso dice de qué lugar es la que no cuenta.
      codeFiles.push({ rel: copias.size > 1 ? `${rel} (en ${path.basename(lugar)})` : rel, declarado: rel, abs, mt, sinCopia: declarado });
      if (mt > maxCodeMtime) maxCodeMtime = mt;
      const kind = kindOf(rel, fePaths);
      if (mt > kindMtime[kind]) kindMtime[kind] = mt;
    }
  }
  const declaradosCargados = [];
  const cargados = codigoQueCarganLasPruebas(codeFiles, sid, warnings, declaradosCargados);
  const cargadosDelClon = codigoQueCarganLasPruebas(delClon, sid, []);
  // Lo que la copia trae de la base común con el clon viaja por git: es del clon aunque main lo haya borrado después
  let baseComun;
  const enLaBase = new Map();
  const gitDeLaCopia = (args) => {
    // sin las variables de un gancho de git (GIT_DIR y las suyas), que apuntan al repo de otro lado
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|PREFIX)$/.test(k)) delete env[k];
    const r = require('child_process').spawnSync('git', ['-C', copiaPropia, ...args], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, env });
    return r.error || r.status !== 0 ? null : String(r.stdout || '');
  };
  const enLaBaseComun = (rel, linea) => {
    if (baseComun === undefined) {
      const delClon = companionLib.real(repoRoot) === companionLib.real(copiaPropia) ? null : gitDeLaCopia(['-C', repoRoot, 'rev-parse', 'HEAD']);
      baseComun = delClon ? baseComunConElClon(delClon.trim(), gitDeLaCopia) : null;
    }
    // una lectura por archivo: cada humo guardado en la copia pregunta por el mismo registro
    if (!enLaBase.has(rel)) enLaBase.set(rel, baseComun ? gitDeLaCopia(['show', `${baseComun}:./${rel.split(path.sep).join('/')}`]) : null);
    const texto = enLaBase.get(rel);
    return texto != null && (linea == null || texto.split(/\r?\n/).includes(linea));
  };
  // ¿La evidencia la guardó la copia? La que también está en el clon no: viaja por git, y una copia abierta después la trae
  const esDeLaCopia = ({ ruta, linea }) => {
    if (!copiaPropia || !ruta || !dentroDe(companionLib.real(ruta), companionLib.real(copiaPropia))) return false;
    const enElClon = path.join(repoRoot, path.relative(companionLib.real(copiaPropia), companionLib.real(ruta)));
    const rel = path.relative(companionLib.real(copiaPropia), companionLib.real(ruta));
    if (!fs.existsSync(enElClon)) return !enLaBaseComun(rel, linea);
    if (linea == null) return false;
    let enElArchivo;
    try { enElArchivo = fs.readFileSync(enElClon, 'utf8').split(/\r?\n/).includes(linea); } catch (_) { return false; }
    // un renglón que main sacó del registro puede ser heredado igual
    return !enElArchivo && !enLaBaseComun(rel, linea);
  };
  // dónde buscar lo que nombra una evidencia (un guion, un spec): primero donde está guardada
  const raicesDe = (evidencia) => (esDeLaCopia(evidencia) ? [copiaPropia, repoRoot, wsRoot] : [repoRoot, copiaPropia, wsRoot]);
  const specsDelPorton = (g, filtro) => {
    const raices = raicesDe({ ruta: g.path });
    const primero = specsDelFiltro(g.frontendDir, filtro, raices);
    if (primero.archivos.length || !copiaPropia) return primero;
    const otro = specsDelFiltro(g.frontendDir, filtro, [raices[1]]);
    return otro.archivos.length ? otro : primero;
  };
  const todoElCodigo = [...codeFiles, ...delClon];
  const todoLoCargado = [...cargados, ...cargadosDelClon];
  // el código con que se juzga una evidencia
  const loQueMira = (evidencia) => (esDeLaCopia(evidencia) ? { codigo: codeFiles, cargado: cargados } : { codigo: todoElCodigo, cargado: todoLoCargado });
  if (deTandaBloqueada.length) {
    warnings.push(`Todavía sin crear, de una tanda bloqueada: ${deTandaBloqueada.map((d) => `${d.rel} (${d.tandas.join(', ')})`).join(' · ')}. ` +
      'No anulan la evidencia; vuelven a contar cuando su tanda deje de estar bloqueada.');
  }
  if (deTandaNoMedida.length) {
    warnings.push(`Todavía sin crear, de otra tanda que no se mide: ${deTandaNoMedida.map((d) => `${d.rel} (${d.tandas.join(', ')})`).join(' · ')}. ` +
      'No anulan la evidencia de esta tanda; cuentan cuando se mida la suya o la historia entera.');
  }
  const historiaEnDone = /^status:\s*["']?done\b/m.test(String(content).split(/^---\s*$/m)[1] || '');
  for (const { rel, lugares: donde, atrasado } of noLeidos) {
    if (atrasado) {
      const hermano = companionLib.label(atrasado.hermano);
      warnings.push(atrasado.error
        ? `No pude saber si ${rel} en ${hermano} es la versión de main (git: ${atrasado.error}) → ninguna evidencia cuenta. Revisá ese repo y volvé a correr la matriz.`
        : `${rel} en ${hermano} es una copia vieja: ${hermano} está atrás de su origin/main, que lo cambió después (${atrasado.commit}) → ninguna evidencia cuenta. ` +
          `Traé ${hermano} al día (o poné el código de la historia en su rama) y volvé a correr la evidencia.`);
      continue;
    }
    warnings.push(`No pude leer ${rel}: es código declarado y no está en ${donde.join(', ')} → ninguna evidencia cuenta. ` +
      (historiaEnDone
        ? 'La historia está en done: traé el hermano al día o volvé a correr la evidencia; no edites la lista para ponerla en verde.'
        : 'Si se movió, corregí la ruta en la lista de la historia; si es para crear, crealo o sacalo de la lista; si vive en un hermano atrasado, traelo al día.'));
  }
  // ¿La evidencia sigue valiendo para todo el código declarado? El archivo más nuevo primero: si ése está antes de la
  // evidencia, todos lo están y no se le pregunta a git. El primero que no cuenta decide, y es el que nombra el aviso.
  for (const lista of [codeFiles, todoElCodigo]) lista.sort((a, b) => b.mt - a.mt);
  let pedidosLeidos = null;
  const historiaPropia = {
    numero: sid, clave: evKey, archivo: companionLib.real(opts.keyStoryPath || storyPath), catalogo: () => catalogoDeHistorias(repoRoot, companionLib.real),
    pedidos: () => { pedidosLeidos = pedidosLeidos || require('./lib/story-requests.js').leer({ dirs: evidenceDirs }); return pedidosLeidos; },
  };
  const juez = evidenceVsCommit.crearJuez({ repoDelIndice: repoRoot, historia: repoRoot ? historiaPropia : null, correrGit: opts.correrGit });
  const vigencias = new Map();
  const dejadasContar = new Set();

  // --- la regla de la entrada: qué mira cada evidencia y qué pide lo sensible
  const { isTestPath } = require('./lib/atdd-order.js');
  const coberturaNocturna = require('./lib/nightly-coverage.js');
  const esPruebaDeclarada = (f) => isTestPath(f.declarado);
  const tandasConArchivos = tandas.filter((t) => Array.isArray(t.files) && t.files.length && deTanda(t).length);
  // Los archivos que son sólo de otra tanda. Un criterio que no es de ninguna tanda con lista, o un portón, mira todo.
  const deOtrasTandas = (criterios) => {
    if (!criterios || !tandasConArchivos.length) return new Set();
    const cubiertos = new Set(tandasConArchivos.flatMap(deTanda));
    if (criterios.some((n) => !cubiertos.has(n))) return new Set();
    const mias = tandasConArchivos.filter((t) => deTanda(t).some((n) => criterios.includes(n)));
    const propios = new Set(mias.flatMap((t) => t.files.map(sinPunto)));
    return new Set(tandasConArchivos.filter((t) => !mias.includes(t)).flatMap((t) => t.files.map(sinPunto)).filter((f) => !propios.has(f)));
  };
  let sensibleCalculada;
  const historiaEsSensible = () => {
    if (sensibleCalculada === undefined) {
      // un archivo declarado que no se pudo leer no se sabe qué carga: cuenta como sensible
      // también lo que la historia borra, como en el ok de guardar
      sensibleCalculada = noLeidos.length > 0 || coberturaNocturna.historiaSensible({
        declarados: [...parseDeclaredFiles(content, { allForms: true }), ...parseFilesToDelete(content)],
        codigo: codeFiles.filter((f) => !esPruebaDeclarada(f)).map((f) => f.abs),
      });
    }
    return sensibleCalculada;
  };
  let conPruebaDeNoche;
  const criteriosDeNoche = () => {
    if (!conPruebaDeNoche) {
      conPruebaDeNoche = new Set();
      const pruebas = codeFiles.filter(esPruebaDeclarada).map((f) => f.abs);
      // un caso del banco cuenta si la historia lo declara: no es código, así que no está en codeFiles
      const declarados = parseDeclaredFiles(content, { allForms: true });
      for (const raiz of new Set(codeFiles.map((f) => coberturaNocturna.raizConSuites(f.abs)).filter(Boolean))) {
        for (const n of coberturaNocturna.criteriosConPruebaDeNoche({ raiz, historia: sid, pruebas, declarados })) conPruebaDeNoche.add(n);
      }
    }
    return conPruebaDeNoche;
  };
  // Los repos de la historia: los de su código declarado. Un humo que dice qué repos ejercita (`--exercises`) no vence por
  // un archivo de otro; si nombra uno que no es de la historia, el nombre puede estar mal escrito, y entonces vale para
  // todos, como sin la opción: un error de tipeo no puede dejar una evidencia sin vencer nunca.
  let reposDeLaHistoria;
  const ejercitaDe = (evidencia) => {
    if (!evidencia.ejercita) return null;
    if (!reposDeLaHistoria) reposDeLaHistoria = new Set(codeFiles.map((f) => juez.repoDe(f.abs)).filter(Boolean));
    return evidencia.ejercita.every((r) => reposDeLaHistoria.has(r)) ? new Set(evidencia.ejercita) : null;
  };
  // El repo de un archivo que el humo no ejercita, o null (lo ejercita, el humo no lo dice, o git no contesta).
  const repoNoEjercitado = (ejercita, abs) => {
    if (!ejercita) return null;
    const repo = juez.repoDe(abs);
    return repo && !ejercita.has(repo) ? repo : null;
  };
  // Lo que ejercitan las pruebas de cada criterio, con los nombres de la columna Archivos comprobados contra el código
  // declarado: un nombre que la historia no declara puede estar mal escrito, y entonces ese criterio queda sin saber
  // (vence como siempre) y se avisa una vez. Un error de tipeo no puede dejar una evidencia sin vencer nunca. Una prueba
  // nombrada en la celda no es código que se ejercita: no cuenta, y una celda que sólo nombra pruebas deja el criterio sin
  // saber. Lo que una prueba con `@ac-N` carga de la lista lo ejercita N aunque la tabla no lo diga: la carga gana.
  let ejercitados;
  const ejercitadosDe = (n) => {
    if (!ejercitados) {
      ejercitados = new Map();
      const codigo = new Set(codeFiles.filter((f) => !esPruebaDeclarada(f)).map((f) => sinPunto(f.declarado)));
      const pruebas = new Set(codeFiles.filter(esPruebaDeclarada).map((f) => sinPunto(f.declarado)));
      const malos = new Set();
      const soloPruebas = [];
      for (const [m, s] of archivosPorCriterio) {
        const fuera = s ? [...s].filter((a) => !codigo.has(a) && !pruebas.has(a)) : [];
        for (const a of fuera) malos.add(a);
        const deCodigo = s ? new Set([...s].filter((a) => codigo.has(a))) : null;
        if (s && !fuera.length && !deCodigo.size) soloPruebas.push(m);
        ejercitados.set(m, s && !fuera.length && deCodigo.size ? deCodigo : null);
      }
      const porRuta = new Map(codeFiles.filter((f) => !esPruebaDeclarada(f)).map((f) => [path.resolve(f.abs), sinPunto(f.declarado)]));
      for (const c of declaradosCargados) {
        const rel = porRuta.get(path.resolve(c.abs));
        if (!rel) continue;
        for (const [m, s] of ejercitados) if (s && (!c.criterios || c.criterios.includes(m))) s.add(rel);
      }
      if (malos.size) warnings.push(`La columna Archivos de la tabla de pruebas nombra archivos que la historia no declara (${[...malos].join(', ')}): sus criterios vencen como siempre.`);
      if (soloPruebas.length) warnings.push(`La columna Archivos de la tabla de pruebas nombra sólo pruebas para el criterio ${soloPruebas.join(', ')}: una prueba no es lo que se ejercita, así que vence como siempre.`);
    }
    return ejercitados.has(n) ? ejercitados.get(n) : null;
  };
  // Los criterios de la evidencia cuyas pruebas ejercitan el archivo `f`, más los que no se sabe; null si son todos (la
  // evidencia vence entera, como siempre).
  const criteriosQueEjercitan = (evidencia, f) => {
    const deLaEvidencia = (evidencia.acs || acs).filter((n) => acs.includes(n));
    const rel = sinPunto(f.declarado);
    const afectados = deLaEvidencia.filter((n) => { const s = ejercitadosDe(n); return !s || s.has(rel); });
    return afectados.length === deLaEvidencia.length ? null : afectados;
  };
  /**
   * La segunda pasada: ¿la evidencia cuenta por el código con que la historia entró a main? null si no se aplica y queda lo
   * de hoy; `{ cuenta: false, … }` si lo que entró no es lo probado o la historia lo cambió después. Hace falta código
   * declarado que haya entrado: una prueba o un `.json` no alcanzan. Pruebas y lo que cargan vencen sólo sus criterios.
   * `criterios`: los que pueden contar por su entrada (todos los de la evidencia, o sólo los que hoy vencieron). A ésos, y
   * sólo a ésos, se les pide la prueba de noche: `porEntrada` dice cuáles cuentan así.
   */
  const porSuEntrada = (evidencia, criterios, { codigo, cargado }) => {
    const fuera = deOtrasTandas(evidencia.acs);
    const contadas = [];
    const vencidos = new Map();
    const pruebasDelAlcance = new Set();
    let entro = false;
    const venceSusCriterios = (criterios, p) => {
      if (!Array.isArray(criterios) || !criterios.length) return false;
      for (const n of criterios) if (!vencidos.has(n)) vencidos.set(n, { ...p, criterios });
      return true;
    };
    for (const f of codigo) {
      if (fuera.has(sinPunto(f.declarado))) continue;
      const esPrueba = esPruebaDeclarada(f);
      if (esPrueba) pruebasDelAlcance.add(f.rel);
      const e = juez.entrada({ archivo: f.abs, evidencia });
      if (e && e.cuenta) {
        contadas.push({ ...e, rel: f.rel });
        if (!esPrueba && e.commit) entro = true;
        continue;
      }
      const hoy = juez.vigencia({ archivo: f.abs, mtimeMs: f.mt, evidencia });
      if (!e && hoy.cuenta) continue;
      if (!esPrueba) return e ? { ...e, rel: f.rel, sinCopia: f.sinCopia } : null;
      const criterios = e ? juez.criteriosDe({ archivo: f.abs, desde: e.desde }) : (hoy.regla === 6 ? hoy.criterios : null);
      if (!venceSusCriterios(criterios, { rel: f.rel })) return null;
    }
    for (const c of cargado) {
      if (!pruebasDelAlcance.has(c.prueba)) continue;
      const e = juez.entrada({ archivo: c.abs, evidencia });
      if (e && e.cuenta) { contadas.push({ ...e, rel: c.rel, carga: c.prueba }); continue; }
      const hoy = juez.vigencia({ archivo: c.abs, mtimeMs: c.mt, evidencia });
      if (!e && hoy.cuenta && !(hoy.regla === 6 && hoy.historia)) continue;
      if (!venceSusCriterios(c.criterios, { rel: c.rel, carga: c.prueba })) return null;
    }
    if (!entro) return null;
    const candidatos = criterios.filter((n) => !vencidos.has(n));
    const sinNoche = candidatos.filter((n) => !criteriosDeNoche().has(n));
    const sensible = sinNoche.length > 0 && historiaEsSensible();
    if (sensible) for (const n of sinNoche) vencidos.set(n, { criterios: [n], rel: null, sinNoche: true });
    return {
      cuenta: true, regla: 'entrada', contadas, vencidos, porEntrada: new Set(candidatos.filter((n) => !vencidos.has(n))), riesgo: sensible ? [] : sinNoche,
    };
  };
  const vigenciaDe = (ev, evidencia) => {
    if (!vigencias.has(ev)) {
      if (noLeidos.length) {
        vigencias.set(ev, { cuenta: false, motivo: 'no-leido', rel: noLeidos[0].rel, contadas: [], vencidos: new Map() });
        return vigencias.get(ev);
      }
      // Se miran todos los archivos: una prueba que la historia corrigió (regla 6 con sus criterios) vence sólo esos
      // criterios, y cualquier otro que no cuenta (código, una prueba sin marcas, otra regla) vence la evidencia entera.
      let v = { cuenta: true };
      const contadas = [];
      const porCriterio = [];
      const ejercita = ejercitaDe(evidencia);
      // el código declarado que cambió en un repo que el humo no ejercita no lo vence: sigue contando, y se avisa. Sólo si
      // el juez dice que cambió: si no pudo comparar, no se sabe. Las pruebas, lo que cargan y la segunda pasada (la entrada
      // a main) no hacen este corte: vencen como siempre
      const deOtroRepo = (r, f) => {
        const repo = !r.cuenta && CAMBIOS_DEL_ARCHIVO.has(r.motivo) && !esPruebaDeclarada(f) && repoNoEjercitado(ejercita, f.abs);
        if (repo) contadas.push({ regla: 'repo-no-ejercitado', rel: f.rel, repo, ejercita: [...ejercita] });
        return Boolean(repo);
      };
      const mira = loQueMira(evidencia);
      for (const f of mira.codigo) {
        const r = juez.vigencia({ archivo: f.abs, mtimeMs: f.mt, evidencia });
        if (deOtroRepo(r, f)) continue;
        // el código declarado que cambió vence sólo los criterios cuyas pruebas lo ejercitan (columna Archivos de la
        // tabla); si no lo ejercita ninguna, la evidencia sigue contando, y se avisa. Sólo si el juez dice que cambió
        if (!r.cuenta && CAMBIOS_DEL_ARCHIVO.has(r.motivo) && !esPruebaDeclarada(f)) {
          const afectados = criteriosQueEjercitan(evidencia, f);
          if (afectados && !afectados.length) { contadas.push({ regla: 'archivo-no-ejercitado', rel: f.rel }); continue; }
          if (afectados) { porCriterio.push({ criterios: afectados, rel: f.rel, ejercitado: true }); continue; }
        }
        if (!r.cuenta && r.regla === 6 && Array.isArray(r.criterios) && r.criterios.length) { porCriterio.push({ ...r, rel: f.rel }); continue; }
        if (!r.cuenta) { v = { ...r, rel: f.rel, sinCopia: f.sinCopia }; break; }
        if (r.via === 'fusion-propia' || r.regla === 6) contadas.push({ ...r, rel: f.rel });
      }
      // lo que cargan las pruebas de la historia vence los criterios de la prueba que lo carga, como la regla 6. Un ayudante
      // de pruebas que sólo cambió otra historia la regla 6 lo da por vigente: para lo que carga una prueba, cambió igual
      if (v.cuenta) {
        for (const c of mira.cargado) {
          const r = juez.vigencia({ archivo: c.abs, mtimeMs: c.mt, evidencia });
          if (r.cuenta && !(r.regla === 6 && r.historia)) continue;
          if (!c.criterios) {
            v = r.cuenta ? { cuenta: false, regla: 6, motivo: 'cambio-posterior', commit: r.commit, rel: c.rel } : { ...r, rel: c.rel };
            break;
          }
          porCriterio.push({ criterios: c.criterios, rel: c.rel, carga: c.prueba });
        }
      }
      const vencidos = new Map();
      if (v.cuenta) for (const p of porCriterio) for (const n of p.criterios) if (!vencidos.has(n)) vencidos.set(n, p);
      let resultado = { ...v, contadas: v.cuenta ? contadas : [], vencidos };
      if (v.cuenta ? vencidos.size > 0 : MOTIVOS_DE_LA_ENTRADA.has(v.motivo)) {
        // Si hoy cuenta, la entrada sólo puede devolver los criterios que vencieron: los demás siguen como hoy.
        const deLaEvidencia = (evidencia.acs || acs).filter((n) => acs.includes(n));
        const e = porSuEntrada(evidencia, v.cuenta ? [...vencidos.keys()] : deLaEvidencia, mira);
        if (e && e.cuenta && v.cuenta) {
          const siguen = new Map([...vencidos].filter(([n]) => e.vencidos.has(n)).map(([n, p]) => [n, e.vencidos.get(n).sinNoche ? e.vencidos.get(n) : p]));
          resultado = { ...resultado, contadas: [...contadas, ...e.contadas], vencidos: siguen, porEntrada: e.porEntrada, riesgo: e.riesgo, regla: 'entrada' };
        } else if (e && e.cuenta) resultado = e;
        else if (e && !v.cuenta) resultado = { ...e, contadas: [], vencidos: new Map() };
      }
      vigencias.set(ev, resultado);
    }
    return vigencias.get(ev);
  };
  const vigenciaGate = (g) => vigenciaDe(g, { ruta: g.path, tsMs: g.ts, ancla: g.ancla });
  const vigenciaHumo = (e) => vigenciaDe(e, { ruta: e.path, tsMs: e.tsMs, linea: e.linea, ancla: e.ancla, sello: e.sello, acs: e.acs, ejercita: e.ejercita });
  // ¿Una evidencia que cuenta vale para el criterio `n`? No, si una prueba que la historia corrigió después lo nombra.
  const valePara = (ev, n) => !(vigencias.get(ev) && vigencias.get(ev).vencidos.has(n));
  // «venció por <archivo>, que prueba los criterios 2 y 3»: lo que dice el renglón del criterio vencido
  const vencioPor = (ev, n) => {
    const p = vigencias.get(ev) && vigencias.get(ev).vencidos.get(n);
    if (!p) return null;
    if (p.sinNoche) return 'cuenta sólo por su entrada a main, y al criterio le falta una prueba que corra de noche';
    const lista = p.criterios.length === 1 ? `el criterio ${p.criterios[0]}`
      : `los criterios ${p.criterios.slice(0, -1).join(', ')} y ${p.criterios[p.criterios.length - 1]}`;
    if (p.ejercitado) return `venció por ${p.rel}, que según la tabla de pruebas ejercitan las pruebas de ${lista}`;
    return p.carga ? `venció por ${p.rel}, que carga ${p.carga} (prueba ${lista})` : `venció por ${p.rel}, que prueba ${lista}`;
  };
  // Un archivo de un hermano que no tiene copia en la rama de la historia se juzga en el declarado: el aviso dice contra
  // qué se comparó y qué se buscó, porque puede ser el clon compartido, sin el código de la historia. «No tomé» y no «no
  // hay»: también es el caso de dos copias que nombran la historia, o de git que no pudo listarlas (lo dicen los avisos
  // de los hermanos).
  const comoSeBusco = rama && numeroDeLaHistoria ? `en la rama ${rama} ni con el número ${numeroDeLaHistoria}`
    : rama ? `en la rama ${rama}` : numeroDeLaHistoria ? `con el número ${numeroDeLaHistoria}` : null;
  const contraQue = (v) => (!v.sinCopia ? ''
    : comoSeBusco ? `; comparada contra ${companionLib.label(v.sinCopia)} tal como está declarado: no tomé ninguna copia suya ${comoSeBusco}`
      : `; comparada contra ${companionLib.label(v.sinCopia)} tal como está declarado: no busqué su copia, la historia no tiene rama ni número`);
  const porQueVencio = (v) => `(${v.rel}: ${evidenceVsCommit.motivoEnPalabras(v)}${contraQue(v)})`;
  // Una evidencia que no cuenta por un archivo no leído no es «anterior al último edit»: no se sabe, y volver a correrla
  // no lo arregla. El motivo es de la matriz, no del juez.
  const noLeido = (v) => v.motivo === 'no-leido';

  // --- evidencia runtime 1: gates E2E (frescura BLOQUEANTE + espejo en gates.log OBLIGATORIO)
  const allGates = readE2eGates(evidenceDirs, evKey, gatesLogPath, storyPath);
  // Un PASS con pruebas apagadas, o que no dice cuántas, no da la evidencia por completa: el verde puede ser
  // «se corrió una de diez». Se nombra y no cuenta; con cero, como siempre.
  const passCompleto = (g) => g.skipped === 0;
  for (const g of allGates.filter((x) => x.verdict === 'PASS' && vigenciaGate(x).cuenta && x.mirrored && !passCompleto(x))) {
    warnings.push(g.skipped === null
      ? `Gate E2E ${path.basename(g.path)}: PASS que no informa cuántas pruebas se apagaron → no otorga evidencia completa. Re-corré el gate del arnés (anota \`- skipped: N\`) o agregá la línea al gate del repo.`
      : `Gate E2E ${path.basename(g.path)}: PASS con ${g.skipped} prueba(s) apagada(s) → no otorga evidencia completa. Prendé esas pruebas y re-corré el gate, o sacá del filtro el spec que las tiene.`);
  }
  const freshPassGates = allGates.filter((g) => g.verdict === 'PASS' && vigenciaGate(g).cuenta && g.mirrored && passCompleto(g));
  // Se busca cuándo arrancó la story sólo si hace falta (un AC de pantalla sin imagen, una prueba con el servidor
  // simulado): así no se leen los marcadores de la máquina para una story que no los necesita.
  let arranqueCalculado = null;
  const arranque = () => {
    if (arranqueCalculado) return arranqueCalculado;
    arranqueCalculado = arranqueDeLaStory({
      startedAt: opts.startedAt, activeDir: opts.activeDir || path.join(stateDirOf(os.homedir()), 'active'),
      storyPath: opts.keyStoryPath ? path.resolve(opts.keyStoryPath) : storyPath, repoRoot, sid, fm,
    });
    for (const m of arranqueCalculado.problemas) avisos.push(m);
    return arranqueCalculado;
  };
  // Una prueba con el servidor simulado no prueba nada en vivo: un portón que corrió un spec simulado no aporta filas
  // en vivo, ni títulos `@mutates`, ni capturas. Las stories que arrancaron antes de la regla sólo reciben un aviso.
  const simFrom = Date.parse(opts.simulatedFrom || SIMULATED_SERVER_FROM);
  const simuladoAntesDelCorte = () => { const ar = arranque(); return ar.ms !== null && Number.isFinite(simFrom) && ar.ms < simFrom; };
  const corteSim = Number.isFinite(simFrom) ? new Date(simFrom).toISOString().slice(0, 10) : '?';
  const relSim = (p) => repoRelativePath(repoRoot, p);
  const listaSim = (hs) => hs.slice(0, 3).map((h) => (h.importadoPor
    ? `${relSim(h.importadoPor)} (importa ${relSim(h.archivo)}, que intercepta ${h.via} en la línea ${h.linea})`
    : `${relSim(h.archivo)}:${h.linea} (${h.via})`)).join(', ') + (hs.length > 3 ? ` y ${hs.length - 3} más` : '');
  for (const g of freshPassGates) {
    const hallazgos = [];
    // lo que simuló cada spec del portón (con lo que importa): una fila se juzga por su spec, no por el portón entero
    const porArchivo = new Map();
    // Sin filtro, el portón corrió todos los specs: se miran todos.
    for (const filtro of (g.specFilters.length ? g.specFilters : [''])) {
      const { archivos, motivo, problemas } = specsDelPorton(g, filtro);
      if (!archivos.length) {
        warnings.push(`Gate E2E ${path.basename(g.path)}: no pude leer ${filtro || 'sus specs'} (${motivo}): no sé si simuló el servidor.`);
        continue;
      }
      if (problemas.length) {
        warnings.push(`Gate E2E ${path.basename(g.path)}: buscando ${filtro || 'sus specs'}, no pude leer ${problemas.join(', ')}: no sé si lo que faltó mirar simuló el servidor.`);
      }
      for (const a of archivos) {
        const d = simulatedServer.deArchivo(a);
        if (!d.leido) { warnings.push(`Gate E2E ${path.basename(g.path)}: no pude leer ${relSim(a)} (${d.motivo}): no sé si simuló el servidor.`); continue; }
        hallazgos.push(...d.hallazgos);
        porArchivo.set(a, d.hallazgos);
        for (const o of d.omitidos) warnings.push(`Gate E2E ${path.basename(g.path)}: ${relSim(a)} importa ${o.de} y no pude leerlo (${o.motivo}): no sé si simuló el servidor.`);
      }
    }
    if (!hallazgos.length) continue;
    if (simuladoAntesDelCorte()) {
      avisos.push(`Gate E2E ${path.basename(g.path)} corrió con el servidor simulado: ${listaSim(hallazgos)}. Esta story arrancó antes del ${corteSim}, así que por ahora cuenta como prueba en vivo; desde el corte, no.`);
      continue;
    }
    g.simulado = hallazgos;
    g.simuladoPorArchivo = porArchivo;
    // Los títulos de lo que pasó no dicen de qué spec son. En un portón donde algún spec simula, un título acredita un
    // criterio sólo si está escrito en un spec que no simula y en ninguno que simula; si no se puede saber, no acredita.
    const textoDe = (a) => { try { return fs.readFileSync(a, 'utf8'); } catch (_) { return ''; } };
    const limpios = [...porArchivo].filter(([, h]) => !h.length).map(([a]) => textoDe(a));
    const sucios = [...porArchivo].filter(([, h]) => h.length).map(([a]) => textoDe(a));
    // el título sin las marcas que el portón le suma al final (las de su describe), buscado como el comienzo de un texto
    // entre comillas: una palabra suelta en un comentario no lo ata a un spec
    const nucleo = (t) => String(t).replace(/(\s+@[\w.:-]+)+\s*$/, '').trim();
    const escrito = (x, c) => ["'", '"', '`'].some((q) => x.includes(q + c));
    g.titulosEnVivo = (g.titulos || []).filter((t) => {
      const c = nucleo(t);
      return c.length > 0 && limpios.some((x) => escrito(x, c)) && !sucios.some((x) => escrito(x, c));
    });
  }
  const noSimulado = (g) => !(g.simulado && g.simulado.length);
  // Lo que simuló el portón en lo que corrió una fila de la tabla. Si la fila nombra su spec y el portón lo corrió, cuenta
  // sólo ese spec (con lo que importa): otro spec del mismo portón que fabrica una respuesta no le quita la evidencia a
  // éste. Si la fila no nombra su spec, o el portón no lo corrió, cuenta el portón entero, como siempre. null = nada.
  const simuladoParaLaFila = (g, specs) => {
    if (noSimulado(g)) return null;
    const propios = [...g.simuladoPorArchivo.keys()].filter((a) => specs.includes(path.basename(a)));
    // por sus specs sólo si el portón los leyó a todos; uno que nombra y el portón no leyó la deja en el portón entero
    if (!specs.length || specs.some((s) => !propios.some((a) => path.basename(a) === s))) return g.simulado;
    const h = propios.flatMap((a) => g.simuladoPorArchivo.get(a));
    return h.length ? h : null;
  };
  for (const g of allGates.filter((x) => x.verdict === 'PASS' && !vigenciaGate(x).cuenta)) {
    const v = vigenciaGate(g);
    warnings.push(noLeido(v)
      ? `Gate E2E ${path.basename(g.path)} → NO cuenta: no pude leer ${v.rel}.`
      : `Gate E2E ${path.basename(g.path)} es ANTERIOR al último edit de código ${porQueVencio(v)} → NO cuenta. Re-corré el gate (scoped, barato).`);
  }
  for (const g of allGates.filter((x) => x.verdict === 'PASS' && vigenciaGate(x).cuenta && !x.mirrored)) {
    warnings.push(`Gate E2E ${path.basename(g.path)} SIN espejo run-check en gates.log → NO cuenta (¿se escribió a mano en vez de correrse vía 'marker.js run-check dod -- bash <gate> ...'?).`);
  }

  // --- evidencia runtime 2: smoke ledger (frescura bloqueante por entry)
  const registro = readSmokeLedger(evidenceDirs, evKey, gatesLogPath);
  const ledger = soloAcs ? registro.filter((e) => e.acs.some((n) => soloAcs.has(Number(n)))) : registro;
  // La evidencia VIEJA de un número repetido (`<id>-*`): no cuenta para ninguna story —pertenecer es
  // explícito y esos archivos no dicen a cuál— y no se toca. Se NOMBRA, con su ruta.
  const orphans = evidenceKeyLib.legacyFiles(evidenceDirs, keyInfo);
  const freshSmokes = ledger.filter((e) => e.mirrored && !e.salidaProblema && vigenciaHumo(e).cuenta);
  // Un humo cuyo guion simula el servidor cambia de clase: no cuenta como corrida en vivo, ni por la acción ni por la
  // imagen, que piden `app-run`.
  for (const e of freshSmokes.filter((x) => x.evidenceKind === 'app-run')) {
    // Un humo cuyos guiones sólo lanzan las pruebas automáticas es el código revisándose a sí mismo, como `node --test`
    // escrito en el comando: cuenta como prueba de código y lo nombra el aviso de los humos que no ejercitan la app.
    // con la evidencia en la copia de la historia, el guion puede estar sólo ahí: se lee del lado donde está la evidencia
    const bases = copiaPropia ? raicesDe({ ruta: e.path, linea: e.linea }).slice(0, 2) : [repoRoot || path.dirname(storyPath)];
    const baseDelGuion = bases.find((b) => guionesDelComando(e.cmd, b).some((g) => isFile(g.ruta))) || bases[0];
    if (comandoSoloLanzaPruebas(e.cmd, baseDelGuion)) { e.evidenceKind = 'unit-test'; continue; }
    const hallazgos = [];
    const guiones = guionesDelComando(e.cmd, bases[0]).map((g) => bases.map((b) => ({ token: g.token, ruta: path.resolve(b, g.token) })).find((x) => isFile(x.ruta)) || g);
    if (!guiones.length && !soloRed(e.cmd)) {
      warnings.push(`Smoke ${e.ts}: \`${smokeSecrets.truncate(smokeSecrets.redact(e.cmd).text, 90)}\` corre un guion que no nombra: no sé si simuló el servidor.`);
    }
    for (const gu of guiones) {
      const d = simulatedServer.deArchivo(gu.ruta);
      if (!d.leido) { warnings.push(`Smoke ${e.ts}: no pude leer ${gu.token}: no sé si simuló el servidor.`); continue; }
      hallazgos.push(...d.hallazgos);
      for (const o of d.omitidos) warnings.push(`Smoke ${e.ts}: ${gu.token} importa ${o.de} y no pude leerlo (${o.motivo}): no sé si simuló el servidor.`);
    }
    if (!hallazgos.length) continue;
    // Para la medida de un criterio con cota no cuenta nunca, tampoco antes del corte. Va en un campo propio: `simulado`
    // lo lee la lista de los probados con servidor simulado, y antes del corte ese humo todavía cuenta en vivo.
    e.simuladoParaMedida = true;
    if (simuladoAntesDelCorte()) {
      avisos.push(`Smoke ${e.ts} (AC ${e.acs.join(',')}) corrió con el servidor simulado: ${listaSim(hallazgos)}. Esta story arrancó antes del ${corteSim}, así que por ahora cuenta como prueba en vivo; desde el corte, no.`);
      continue;
    }
    e.evidenceKind = 'simulated';
    e.simulado = hallazgos;
  }
  for (const e of ledger.filter((x) => !x.mirrored)) {
    warnings.push(`Smoke ledger entry ${e.ts} SIN espejo en gates.log → no cuenta (¿se escribió a mano en vez de vía smoke-run.sh?).`);
  }
  // Un humo `v:2` sin su salida intacta no cuenta: «verificado corriendo» tiene que poder mostrarse.
  for (const e of ledger.filter((x) => x.mirrored && x.salidaProblema)) {
    warnings.push(`Smoke ${e.ts} (AC ${e.acs.join(',')}): ${e.salidaProblema} → no cuenta. ` +
      (e.salidaProblema === 'salida ausente'
        ? 'El humo no dejó su salida guardada (o se borró): re-correlo vía smoke-run.sh.'
        : 'Lo que quedó en el repo no es lo que selló el espejo al correr: re-correlo vía smoke-run.sh, no edites la evidencia.'));
  }
  for (const e of ledger.filter((x) => x.mirrored && !vigenciaHumo(x).cuenta)) {
    const v = vigenciaHumo(e);
    warnings.push(noLeido(v)
      ? `Smoke ${e.ts} → no cuenta: no pude leer ${v.rel}.`
      : v.regla === 'sello'
        ? `Smoke ${e.ts} (AC ${(e.acs || []).join(',')}) ${porQueVencio(v)} → no cuenta: re-correlo vía smoke-run.sh sobre la versión que se guarda.`
        : `Smoke ${e.ts} anterior al último edit de código ${porQueVencio(v)} → no cuenta. Re-correlo vía smoke-run.sh.`);
  }
  // La imagen del humo que no es la que se selló al correr no cuenta: el humo sigue valiendo, sin imagen.
  for (const e of ledger.filter((x) => x.mirrored && x.visualProblema)) {
    warnings.push(`Smoke ${e.ts} (AC ${e.acs.join(',')}): ${e.visualProblema} → la imagen no cuenta. ` +
      (e.capture_error !== undefined ? 'Re-correlo vía smoke-run.sh --capture con una imagen que sirva.'
        : 'Lo que quedó en el repo no es lo que selló el espejo al correr: re-correlo vía smoke-run.sh --capture, no edites la evidencia.'));
  }
  // Un smoke que NO ejercita la app no es evidencia runtime — se dice fuerte y con el comando a la
  // vista, porque el modo de falla que esto ataca es precisamente que pasara inadvertido.
  // El humo simulado no va acá: su comando sí ejercita algo, y lo nombra la sección del servidor simulado.
  for (const e of freshSmokes.filter((x) => x.evidenceKind !== 'app-run' && x.evidenceKind !== 'simulated')) {
    warnings.push(
      // El comando sale tapado: la matriz se escribe en `.advisors/dod-runtime/`, que viaja por git, y un registro
      // escrito sin el tapado de lib/smoke-secrets.js puede traer la contraseña tal cual.
      `Smoke ${e.ts} NO ejercita la app (${e.evidenceKind}): \`${smokeSecrets.truncate(smokeSecrets.redact(e.cmd).text, 90)}\` → cuenta como evidencia de CÓDIGO, no de runtime. ` +
      `Los AC ${e.acs.join(',')} necesitan una corrida real (curl/sonda contra la app) o declararse \`runtime_not_verifiable:\` con su \`covered_by:\`.`,
    );
  }
  if (LEGACY_SMOKE_KINDS) {
    warnings.push('🚨 TYCON_RUNTIME_MATRIX_LEGACY=1 — todo smoke cuenta como RUNTIME sin mirar el comando. Es el bug que este gate vino a arreglar: la matriz PUEDE estar mintiendo. Sacá la variable en cuanto puedas.');
  }
  warnings.push(...escotillas.avisos);

  // Sólo de la evidencia que de verdad cuenta: un gate sin espejo o con pruebas apagadas no cuenta, y avisar por qué
  // siguió contando uno de sus archivos confundiría.
  for (const ev of [...freshPassGates, ...freshSmokes]) {
    for (const c of vigencias.get(ev).contadas) if (c.regla !== 'entrada' || c.commit || c.ajenas.length || c.sinHistoria.length) dejadasContar.add(avisoDeLoQueContó(c));
  }
  for (const aviso of dejadasContar) warnings.push(aviso);

  // --- lo que cuenta por su entrada: los criterios sensibles sin prueba de noche. El riesgo escrito se arma por criterio,
  // más abajo, con la evidencia que de verdad le dio el veredicto
  for (const ev of [...freshPassGates, ...freshSmokes]) {
    const v = vigencias.get(ev);
    if (v.regla !== 'entrada') continue;
    const nombre = ev.ts && ev.acs ? `El humo ${ev.ts}` : `El portón ${path.basename(ev.path)}`;
    for (const [n, p] of v.vencidos) if (p.sinNoche) warnings.push(`AC#${n}: ${nombre} cuenta sólo por su entrada a main y toca firmas o frenos: al criterio le falta una prueba que corra de noche → no cuenta para él.`);
  }
  const aceptadoSinCobertura = [];
  // Un criterio va al riesgo escrito si toda la evidencia que lo da por corrido cuenta para él sólo por su entrada, y es
  // de una historia que no toca firmas ni frenos. Con otra evidencia vigente, el riesgo no es de esta regla.
  const alRiesgo = (n, usadas) => {
    const vs = usadas.map((ev) => vigencias.get(ev));
    if (!vs.length || !vs.every((v) => v.porEntrada && v.porEntrada.has(n)) || !vs.some((v) => v.riesgo && v.riesgo.includes(n))) return;
    const sinHistoria = new Set();
    for (const v of vs) for (const c of v.contadas) for (const h of c.sinHistoria || []) sinHistoria.add(h);
    aceptadoSinCobertura.push({ ac: n, sinHistoria: [...sinHistoria] });
  };
  if (pedidosLeidos) {
    for (const archivo of new Set(pedidosLeidos.ilegibles.map((i) => path.basename(i.archivo)))) warnings.push(`Registro de pedidos ${archivo}: tiene renglones ilegibles → se ignoran.`);
  }
  // Dos humos verdes del mismo criterio con otro guion: si la prueba sigue siendo la misma lo decide una persona. La
  // decisión anotada con su motivo (same-test.js) apaga el aviso de ese cambio de guion.
  const mismaPrueba = require(path.join(__dirname, 'lib', 'same-test.js'));
  const decididas = mismaPrueba.decisiones(repoRoot, sid);
  const guionDe = (e) => e.script_sha || e.script || null;
  const rotuloDeGuion = (g) => (g ? String(g).slice(0, 12) : 'sin guion registrado');
  const guionesAvisados = new Set();
  for (const n of acs) {
    const humos = ledger.filter((e) => e.mirrored && e.acs.includes(n)).sort((a, b) => a.tsMs - b.tsMs);
    humos.forEach((e, i) => {
      const antes = i ? humos[i - 1] : null;
      if (!antes || guionDe(antes) === guionDe(e)) return;
      if (mismaPrueba.decidida(decididas, n, guionDe(antes), guionDe(e))) return;
      const de = guionDe(antes) ? rotuloDeGuion(guionDe(antes)) : mismaPrueba.SIN_GUION;
      const a = guionDe(e) ? rotuloDeGuion(guionDe(e)) : mismaPrueba.SIN_GUION;
      const aviso = `AC#${n}: dos humos verdes con guion distinto (${rotuloDeGuion(guionDe(antes))} → ${rotuloDeGuion(guionDe(e))}): una persona tiene que decidir si la prueba sigue siendo la misma. `
        + `Si lo es, la coordinadora (o, sin ella, el dev en su terminal) lo anota con su motivo: node ${mismaPrueba.COMANDO} ${storyPath} --ac ${n} --from ${de} --to ${a} --reason '<por qué es la misma>'.`;
      if (!guionesAvisados.has(aviso)) { guionesAvisados.add(aviso); warnings.push(aviso); }
    });
  }

  // --- imagen de pantalla: de qué AC es cada captura o grabación que la matriz ya puede contar
  // La captura es evidencia de su portón: el que venció para un criterio no la aporta a ese criterio.
  const imagenesE2e = imagenesDelE2e(freshPassGates.filter(noSimulado), evKey, sellosDeCapturas(gatesLogPath), valePara);
  for (const m of imagenesE2e.problemas) avisos.push(m);
  const storyEsUi = uiSignal.storyTouchesUi(content, repoRoot);

  // --- evidencia código: tests-result.json (staleness = WARNING: regenerar es full
  //     suite, y la full suite corre SOLO en el merge-gate por regla del equipo)
  const testsResults = readTestsResults(opts.testsResults && opts.testsResults.length ? opts.testsResults : evidenceRoots.flatMap(testsResultsUnder), fePaths);
  const greenByKind = { fe: null, be: null };
  for (const tr of testsResults) {
    if (!tr.green) continue;
    if (!greenByKind[tr.kind] || tr.ts > greenByKind[tr.kind].ts) greenByKind[tr.kind] = tr;
  }
  for (const kind of ['fe', 'be']) {
    const tr = greenByKind[kind];
    if (tr && kindMtime[kind] > tr.ts) {
      warnings.push(`tests-result (${kind}) es anterior al último edit de código ${kind} — sigue contando (full suite = solo merge-gate), pero el merge-gate DEBE regenerarlo.`);
    }
    if (tr && tr.storyId && tr.storyId !== sid) {
      warnings.push(`tests-result (${kind}) es de OTRA story (${tr.storyId}) — cuenta como suite verde global, pero regeneralo para ${sid} en el merge-gate.`);
    }
  }
  // Con UNA sola suite verde en el scope, cubre las filas de ambos lados: el split fe/be existe
  // para monorepos con DOS suites. Adivinar el lado por el NOMBRE del test dejaría filas sin
  // evidencia con la suite del propio repo verde al lado (`foo.test.js` matchea el hint FE →
  // buscaría una suite "fe" que en un repo backend-only no existe).
  // 🔴 El fallback SOLO aplica si el lado de la fila NO tiene suite propia: greenByKind filtra los
  // rojos antes, así que "una sola suite verde" sería indistinguible de "dos suites y la del lado de
  // la fila EN ROJO" — y la verde del otro lado validaría el `covered_by` de un AC cuyo propio lado
  // está roto (waiveable cuando debía bloquear). Por eso los kinds presentes se computan ANTES del
  // filtro por verde.
  const kindsPresent = new Set(testsResults.map((t) => t.kind));
  const soloTr = greenByKind.fe && greenByKind.be ? null : (greenByKind.fe || greenByKind.be);

  // --- clasificar cada fila de la tabla
  const rowEvidence = table.rows.map((r) => {
    const nivel = r.nivel || '';
    if (RUNTIME_NIVEL_RE.test(nivel)) {
      const specToken = (r.name.match(/([\w.-]+\.spec\.[tj]s)/) || [])[1] || null;
      const deLaFila = freshPassGates.filter((g) => g.specFilters.some((sf) =>
        r.name.includes(sf) || r.raw.includes(sf) || (specToken && sf.includes(specToken))));
      // todos los specs que nombra la fila (con su extensión entera): se juzga por ellos, no sólo por el primero
      const specsDeLaFila = [...new Set([...r.name.matchAll(/([\w.-]+\.spec\.(?:[tj]sx?|mjs|cjs))(?![\w])/g)].map((m) => m[1]))];
      const enVivo = deLaFila.filter((g) => !simuladoParaLaFila(g, specsDeLaFila));
      const gate = enVivo[0];
      // Sólo portones que corrieron con el servidor simulado: la fila es evidencia de código, con lo que simuló.
      const simulados = gate ? [] : deLaFila.filter((g) => simuladoParaLaFila(g, specsDeLaFila));
      if (simulados.length) {
        // sin el nombre de su spec, la fila se juzga por el portón entero: un spec vecino que simula le quita la
        // evidencia, y eso se dice con la salida
        if (!specsDeLaFila.length) {
          warnings.push(`Fila ${r.tid || r.name}: no nombra su archivo de prueba, así que se juzgó el portón entero (${path.basename(simulados[0].path)}), ` +
            'y otro spec suyo simula el servidor. Nombrá su `.spec` en la fila de la tabla, o corré las pruebas reales en un portón aparte.');
        }
        return { row: r, tier: 'code', ref: `${path.basename(simulados[0].path)}, servidor simulado`, simulado: simulados.flatMap((g) => simuladoParaLaFila(g, specsDeLaFila)) };
      }
      // `gates`: los que valen en vivo para la fila; cada criterio toma el primero que vale para él. `specs`: los que
      // nombra la fila, para mirar si su prueba abre una página (un criterio sin imagen)
      return { row: r, tier: gate ? 'runtime' : 'none', ref: gate ? path.basename(gate.path) : null, gates: enVivo, specs: specsDeLaFila };
    }
    const kind = kindOf(r.name, fePaths);
    const tr = greenByKind[kind] || (kindsPresent.has(kind) ? null : soloTr);
    return { row: r, tier: tr ? 'code' : 'none', ref: tr ? `${path.basename(path.dirname(path.dirname(tr.path)))}/tests-result.json` : null };
  });

  // --- veredicto por AC
  const perAc = {};
  // Lo que se probó con el servidor simulado, por AC: { ac, archivo, linea, via, fuente }. No entra al `hash`.
  const simulados = [];
  const exenciones = [];   // usos de @runtime-exempt(DODRT-C8) — se cuentan y se muestran
  // los criterios que una prueba con Nivel `staging` nombra, y el humo de staging que vale para cada uno
  // (la celda puede venir con formato, `staging` o **staging**; y la de los criterios, con rangos o «todos»)
  const stagingAcs = new Set(table.rows.filter((r) => STAGING_NIVEL_RE.test(String(r.nivel || '').replace(/[`*_]/g, '')))
    .flatMap((r) => {
      const c = r.acCell == null ? { acs: r.acRefs, todos: false } : acsDeLaCelda(r.acCell);
      return c.todos ? acs : [...new Set([...c.acs, ...r.acRefs])];
    }));
  const humoDeStaging = new Map();
  // Por criterio, las pruebas del portón que le dieron evidencia en vivo (el portón y los specs que nombra su fila) y si
  // la dio un humo: para saber si una prueba sin imagen abre una página. No entra al hash.
  const pruebasDelAc = new Map();
  const anotarPrueba = (n, p) => { if (!pruebasDelAc.has(n)) pruebasDelAc.set(n, []); pruebasDelAc.get(n).push(p); };
  for (const n of acs) {
    const runtime = [];
    const code = [];
    // De qué fuente sale cada evidencia, sin parsear los textos de arriba: lo lee el freno del commit para sumar las
    // tres fuentes por AC (lib/closing-evidence.js → coberturaDeLaUnion). No entra al `hash`.
    const fuentes = { e2e: [], smoke: [] };
    // la evidencia que vale para este criterio: sin la que venció por una prueba que la historia corrigió y lo nombra
    const vencido = [];
    const humosDelAc = freshSmokes.filter((e) => {
      if (!e.acs.includes(n)) return false;
      if (valePara(e, n)) return true;
      vencido.push(`humo ${e.ts}: ${vencioPor(e, n)}`);
      return false;
    });
    const gatesDelAc = freshPassGates.filter((g) => valePara(g, n));
    const deStaging = humosDelAc.find((e) => e.entorno === 'staging' && (e.evidenceKind === 'app-run' || LEGACY_SMOKE_KINDS));
    if (deStaging) humoDeStaging.set(n, deStaging.ts);
    const usadas = [];
    const historiaVieja = nacioAntesDelAcExacto(storyPath);
    // Una fila que declara un humo corrió si el criterio tiene uno que vale en vivo.
    const conHumo = humosDelAc.some((e) => e.evidenceKind === 'app-run' || LEGACY_SMOKE_KINDS);
    // Las pruebas en vivo que la tabla declara para el criterio y que no dieron evidencia: con el criterio en vivo por
    // otra vía (un humo), lo probado es parte de lo pedido. La guía de quien prueba lo dice; no entra al hash.
    const enVivoSinCorrer = [];
    for (const re of rowEvidence) {
      if (!re.row.acRefs.includes(n)) continue;
      const antes = runtime.length;
      if (re.tier === 'runtime') {
        // La fila nombra el spec del portón, no la prueba que corrió: el portón vale para este criterio sólo si alguna
        // prueba que pasó lo nombra con su @ac exacto. Un portón sin la lista de lo que pasó (un guion propio viejo) no
        // se puede atar: cuenta para la fila, como antes, y se avisa.
        const vigentes = re.gates.filter((g) => valePara(g, n));
        const conTitulos = (g) => Array.isArray(g.titulos) && g.titulos.length > 0;
        // sin títulos cuenta sólo si ningún portón vigente los anotó: uno viejo no le gana a uno que dice qué corrió
        // en un portón donde algún spec simula, sólo cuentan los títulos de los specs que no simulan
        const titulosQueCuentan = (g) => (g.titulosEnVivo || g.titulos);
        let gate = vigentes.find((g) => conTitulos(g) && titulosQueCuentan(g).some((t) => tituloNombraAc(t, n, sid)))
          || (vigentes.some(conTitulos) ? undefined : vigentes.find((g) => !conTitulos(g)));
        if (!gate && vigentes.length && historiaVieja) {
          // la regla de antes, con el aviso de lo que le falta para la de ahora
          gate = vigentes[0];
          const sinAc = vigentes.filter(conTitulos).flatMap((g) => g.titulos).filter((t) => !tituloNombraAc(t, n, sid));
          warnings.push(`AC ${n}: ${re.row.tid} cuenta por el portón ${path.basename(gate.path)} con la regla de antes (la historia nació antes del ` +
            `${AC_EXACTO_DESDE}). Ninguna prueba que pasó lleva @ac-${n}: ${sinAc.map((t) => `«${t}»`).join(', ') || '(el portón no anotó cuáles)'}. ` +
            `Poné @ac-${n} en el título (o en su describe) de la que cubre el criterio: en una historia nueva, sin eso no cuenta.`);
          runtime.push(`${re.row.tid} (${path.basename(gate.path)})`); fuentes.e2e.push(path.basename(gate.path)); usadas.push(gate);
          anotarPrueba(n, { gate, specs: re.specs || [] });
        } else if (gate) {
          runtime.push(`${re.row.tid} (${path.basename(gate.path)})`); fuentes.e2e.push(path.basename(gate.path)); usadas.push(gate);
          anotarPrueba(n, { gate, specs: re.specs || [] });
          if (!conTitulos(gate)) {
            warnings.push(`AC ${n}: ${re.row.tid} cuenta por el portón ${path.basename(gate.path)}, que no anotó la sección «## Tests corridos»: ` +
              `no se puede saber si corrió una prueba con @ac-${n}. Con el guion del arnés (scripts/e2e-gate.sh) queda atado al criterio.`);
          }
        } else if (vigentes.length) {
          warnings.push(`AC ${n}: ${re.row.tid} no cuenta por el portón ${path.basename(vigentes[0].path)}: ninguna prueba que pasó ahí ` +
            `nombra @ac-${n} en su título. Poné @ac-${n} en el título de la prueba que lo cubre y corré el portón de nuevo.`);
        } else vencido.push(`${re.row.tid} (${re.ref}): ${vencioPor(re.gates[0], n)}`);
      } else if (re.tier === 'code') code.push(`${re.row.tid} (${re.ref})`);
      if (RUNTIME_NIVEL_RE.test(re.row.nivel || '') && runtime.length === antes && !(re.tier === 'none' && conHumo && declaraHumo(re.row))) enVivoSinCorrer.push(re.row.tid || re.row.name);
      for (const h of re.simulado || []) simulados.push({ ac: n, ...h, fuente: `${re.row.tid}, portón E2E` });
    }
    for (const e of humosDelAc) {
      fuentes.smoke.push(e.ts);
      for (const h of e.simulado || []) simulados.push({ ac: n, ...h, fuente: `humo ${e.ts}` });
      // Un smoke sólo cuenta como evidencia RUNTIME si su comando ejercita la app. Si fue
      // `node --test` o un gate de build, es evidencia de CÓDIGO — legítima, pero de otra clase:
      // el AC cae a NOT-VERIFIABLE/NOT-RUN y pasa por el camino explícito (declaración +
      // waiver del usuario) en vez de colarse como 🟢 RUNTIME.
      if (e.evidenceKind === 'app-run' || LEGACY_SMOKE_KINDS) { runtime.push(`smoke ${e.ts}`); usadas.push(e); anotarPrueba(n, { humo: e.ts }); }
      else code.push(`smoke ${e.ts} (${e.evidenceKind})`);
    }
    let verdict = runtime.length ? 'RUNTIME' : code.length ? 'CODE-ONLY' : 'SIN-EVIDENCIA';
    if (verdict === 'RUNTIME') alRiesgo(n, usadas);

    // DODRT-C8: un AC que describe una ACCIÓN necesita evidencia de que la acción se EJECUTÓ,
    // no de que la pantalla se vio. Ver el bloque de la regla arriba.
    let mutacion = null;
    // La marca se parsea SIEMPRE (incluso si el AC no llegó a RUNTIME): una marca sin motivo
    // tiene que avisarse igual, si no el autor se entera recién cuando le bloquea otra cosa.
    const ex = parseExencionC8(acTextsEnteros[n] != null ? acTextsEnteros[n] : acTexts[n]);
    if (ex.marcada) exenciones.push({ ac: n, valida: ex.valida, motivo: ex.motivo });
    // La clasificación mira el mismo texto de siempre (los primeros 600), sin la marca.
    if (verdict === 'RUNTIME' && !ex.valida && acEsDeAccion(parseExencionC8(acTexts[n]).texto) && !LEGACY_NO_MUTATION_CHECK) {
      const porTitulo = gatesDelAc.filter(noSimulado)
        .flatMap((g) => (g.titulos || []).map((t) => ({ t, g })))
        .find(({ t }) => tituloEjerceAc(t, n));
      const porSmoke = humosDelAc.find((e) => e.evidenceKind === 'app-run' && cmdMutates(e.cmd));
      const porDeclarado = humosDelAc.find((e) => e.evidenceKind === 'app-run' && e.mutatesOk === true);
      if (porTitulo) mutacion = `test @mutates: "${porTitulo.t}"`;
      else if (porSmoke) mutacion = `smoke con escritura ${porSmoke.ts}`;
      else if (porDeclarado) mutacion = `smoke declarado --mutates ${porDeclarado.ts} (exit 0 vía smoke-run.sh, espejo verificado)`;
      else verdict = 'RUNTIME-PARCIAL';
    }
    // La cota del criterio (`@measure(...)`): se juzga cuando el criterio corrió en vivo, y antes de armar `perAc[n]`,
    // así el hash ve el veredicto nuevo. Sin marca, `medida` es null y nada cambia.
    const juicio = juzgarMedida(acTextsCrudos[n], humosDelAc);
    const medida = juicio ? juicio.medida : null;
    if (juicio) {
      for (const a of juicio.avisos) warnings.push(`AC#${n}: ${a} → no se ignora: el criterio no sale verde por su medida.`);
      if (verdict === 'RUNTIME' || verdict === 'RUNTIME-PARCIAL') {
        if (juicio.veredicto) verdict = juicio.veredicto;
      } else {
        medida.estado = 'pendiente';
        medida.motivo = `además pide la medida ${medida.nombre || '(marca ilegible)'}`;
      }
    }
    // ¿Es un AC de pantalla, y qué imágenes tiene? Las del portón E2E atadas por `@ac-N` y las de los humos
    // que la matriz ya cuenta como corrida de la app.
    const pantalla = esDePantalla(acTextsEnteros[n] != null ? acTextsEnteros[n] : acTexts[n], storyEsUi);
    const visual = [...(imagenesE2e.porAc.get(n) || [])];
    const visualProblemas = [];
    for (const e of humosDelAc) {
      if (!(e.evidenceKind === 'app-run' || LEGACY_SMOKE_KINDS)) continue;
      if (e.visual) visual.push(e.visual);
      else if (e.visualProblema) visualProblemas.push(`humo ${e.ts}: ${e.visualProblema}`);
    }
    // `pantalla` y `visual` sólo viajan en los AC de pantalla: un AC que no lo es no cambia de forma. `vencioPor`, sólo
    // si una evidencia venció para este criterio por una prueba que la historia corrigió después (regla 6 por criterio).
    perAc[n] = { verdict, runtime, code, text: acTexts[n] || null, mutacion,
      exentoC8: ex.valida ? ex.motivo : null, fuentes,
      ...(vencido.length ? { vencioPor: vencido } : {}),
      ...(pantalla ? { pantalla, visual, ...(visualProblemas.length ? { visualProblemas } : {}) } : {}),
      // sólo en los criterios con la marca: uno sin marca no cambia de forma
      ...(medida ? { medida } : {}) };
    for (const v of vencido) warnings.push(`AC ${n}: la evidencia ${v}; la de los otros criterios sigue contando. Re-correla vía smoke-run.sh.`);
    // Qué esperaba cada humo `v:2` del AC y dónde está lo que salió. Va aparte y NO entra al hash: las
    // líneas sin `v:2` dan exactamente la misma matriz que sin esta parte.
    const expectativas = humosDelAc.filter((e) => e.v2)
      .map((e) => ({ ts: e.ts, pasaSi: e.pass_if, fallaSi: e.fail_if, output: e.output }));
    if (expectativas.length) perAc[n].expectativas = expectativas;
    if (enVivoSinCorrer.length) perAc[n].enVivoSinCorrer = enVivoSinCorrer;
  }

  // --- hash anti-drift: pinnea (ACs + veredictos + refs de evidencia). El waiver guarda
  //     este hash; si cambia el código (la staleness altera qué evidencia cuenta) o la
  //     evidencia, el hash cambia y el waiver viejo se invalida.
  const hashInput = JSON.stringify({
    sid,
    perAc: acs.map((n) => [n, perAc[n].verdict, perAc[n].runtime, perAc[n].code]),
  });
  const hash = crypto.createHash('sha256').update(hashInput).digest('hex').slice(0, 12);

  // --- waiver USER-ONLY.
  // Un AC pendiente (sin evidencia runtime) sólo se perdona si el USUARIO lo waiveó desde
  // su terminal (marker.js runtime-waiver → lib/runtime-waiver.js, TTY-only). El agente NO
  // puede producir un waiver válido: no tiene /dev/tty. El waiver se pinnea al `hash` actual
  // → si el código/evidencia cambian, el hash cambia y el waiver deja de aplicar solo.
  // 🔴 El waiver engancha por la DECLARACIÓN del AC (razón + test que lo cubre), no sólo por el
  // `hash`. El hash pinnea la evidencia, que vive en `.advisors/` (gitignoreado): en otra máquina o
  // en CI no existe, el hash da distinto y la aprobación del humano se perdería.
  // La declaración vive en la story, viaja con el repo y es igual en toda máquina. Ver
  // `lib/runtime-waiver.js` §declHashFor.
  const declListParaWaiver = parseNotVerifiable(fm);
  let waived = new Set();
  let chain = { ok: true, brokenAt: -1, total: 0 };
  // Las firmas de ESTA story que la cadena descartó. Se mira la cadena del registro de la HOME y la del
  // repo, y lo descartado se dice: si no, «Preparar el pull request» diría «esperan waiver» sin aclarar que el dev ya firmó.
  let descartadas = { acs: [], lines: [] };
  try {
    const waiverLib = require(path.join(__dirname, 'lib', 'runtime-waiver.js'));
    const declHashByAc = {};
    for (const d of declListParaWaiver) declHashByAc[d.ac] = waiverLib.declHashFor(d.reason, d.coveredBy);
    // Por la CLAVE: la aprobación anota `story: <clave>`. Con número único es el número de siempre
    // y las firmas vigentes siguen valiendo; con número repetido, la de otra story del mismo número no aplica
    // aunque su declaración diga lo mismo. Las viejas (`story: <número>`) no dicen de cuál son: no cuentan y se nombran.
    waived = waiverLib.waivedAcs(evKey, { matrixHash: hash, declHashByAc, repoRoot });
    descartadas = waiverLib.discardedFor(evKey, { matrixHash: hash, declHashByAc, repoRoot });
    chain = { ok: descartadas.lines.length === 0 };
    if (evKey !== sid) {
      const viejas = waiverLib.waivedAcs(sid, { matrixHash: hash, declHashByAc, repoRoot });
      if (viejas.size) {
        warnings.push(`aprobación vieja de la matriz para AC ${[...viejas].sort((a, b) => a - b).join(',')} firmada con el número ${sid} solo: ` +
          `ese número lo comparten varias stories de este repo y la firma no dice de cuál es → no cuenta (no se tocó). ` +
          `Si sigue valiendo para esta story, se vuelve a aprobar: marker.js runtime-waiver ${storyPath}`);
      }
    }
  } catch (e) {
    warnings.push(`no pude leer waivers TTY (${e.message}) — ningún AC se perdona.`);
  }
  // Por AC: la firma existe pero se descartó. Sólo si el AC sigue sin aprobar (una copia rota de una firma que vale
  // no pide nada) — y `discardedFor` ya dejó afuera las de una declaración vieja.
  // (el filtro por veredicto —sólo un AC que de verdad espera firma— va más abajo, cuando ya están los veredictos)
  const storyParaFirmar = opts.keyStoryPath ? path.resolve(opts.keyStoryPath) : storyPath;
  if (!chain.ok) {
    const donde = descartadas.lines.map((l) => `${l.log}:${l.line} (${MOTIVO_EN_PALABRAS[l.motivo] || l.motivo})`).join(' · ');
    warnings.push(`🚨 el registro de firmas tiene ${descartadas.lines.length} línea(s) de esta story descartada(s) por la cadena: ${donde}. ` +
      `No cuentan, ni lo que cuelga de ellas; las demás firmas sí. Causa probable: una edición a mano del registro.`);
  }
  // --- clasificación en DOS categorías: distinguir
  // "materialmente imposible de verificar corriendo la app" (declarado por-AC en la story,
  // waiveable por el usuario) de "no corrido todavía" (NO waiveable — obliga a correrlo).
  // Quién decide cuál es cuál no sale de la PROSA del agente, que es un canal poco confiable. Así:
  //   NOT-VERIFIABLE  → el AC está declarado en `runtime_not_verifiable` Y tiene un test que lo
  //                     cubre (evidencia de código). Elegible para waiver del usuario.
  //   NOT-RUN         → sin evidencia runtime y NO declarado imposible (o declarado pero SIN test
  //                     que lo cubra = declaración inválida). BLOQUEA. NO se puede waivear.
  const declList = parseNotVerifiable(fm);
  const declMap = new Map(declList.map((d) => [d.ac, d]));

  // DODRT-C8 — diagnóstico del CONTRATO del gate: si hay ACs de acción sin cerrar y el gate
  // que corrió no escribió la sección de títulos, la causa más probable no es que falte el
  // test sino que el script del repo esté desactualizado. Decirlo con el fix exacto evita el
  // peor resultado: que alguien lea "no ejecutaste la acción" cuando sí la ejecutó.
  if (acs.some((n) => perAc[n].verdict === 'RUNTIME-PARCIAL')) {
    const gateSinTitulos = freshPassGates.find((g) => !g.titulos || g.titulos.length === 0);
    if (gateSinTitulos) {
      warnings.push(
        `⚠️ El gate E2E que corrió (${path.basename(gateSinTitulos.path)}) NO escribió la sección ` +
        `"## Tests corridos" en su evidencia, así que no se puede saber qué tests ejercieron cada AC. ` +
        `Si tu repo tiene su propio script de gate, agregale esa sección (los títulos de los tests que ` +
        `pasaron, uno por línea con "- "), o sacá el \`gate:\` de .tycon/advisors.yaml para usar el gate ` +
        `genérico del harness (scripts/e2e-gate.sh), que ya cumple el contrato.`,
      );
    }
  }

  // DODRT-C8: los PARCIALES declarados imposibles pasan por el camino del humano (waiver);
  // el resto queda bloqueando con su mensaje propio.
  for (const n of acs) {
    if (perAc[n].verdict !== 'RUNTIME-PARCIAL') continue;
    warnings.push(
      `AC#${n} describe una ACCIÓN pero ninguna evidencia muestra que se haya EJECUTADO ` +
      `(la corrida sólo observó la pantalla). Cerralo con un test del gate E2E titulado ` +
      `\`@mutates ... @ac-${n}\` que ejecute la acción, con un smoke que escriba ` +
      `(POST/PUT/PATCH/DELETE) vía smoke-run.sh, o con \`smoke-run.sh --mutates\` si el producto ` +
      `no tiene superficie HTTP (la garantía es el exit code). Si es materialmente imposible, declaralo en ` +
      `runtime_not_verifiable con su test y que lo apruebe el usuario.`,
    );
    if (declMap.has(n) && conRazon(declMap.get(n)) && perAc[n].code.length > 0) {
      perAc[n].verdict = 'NOT-VERIFIABLE';
      const d = declMap.get(n);
      perAc[n].declReason = d.reason || '(sin razón declarada)';
      perAc[n].coveredBy = d.coveredBy || null;
    }
  }

  for (const n of acs) {
    if (perAc[n].verdict === 'RUNTIME' || perAc[n].verdict === 'RUNTIME-PARCIAL') continue;
    const declarado = declMap.get(n);
    // una declaración sin razón no cuenta: el criterio sigue como sin declarar, y se dice
    if (declarado && !conRazon(declarado)) {
      warnings.push(`AC#${n} está declarado 'runtime_not_verifiable' sin razón: declaración inválida, no se puede firmar. ` +
        'Escribí en `reason:` por qué no se puede verificar corriendo.');
    }
    const decl = conRazon(declarado) ? declarado : null;
    // Un criterio que corrió y quedó fuera de su cota (o sin su medida) se declara imposible y lo firma el dueño como
    // cualquiera; sin declaración válida conserva su veredicto: no cae a NOT-RUN, que diría «sin correr».
    const medido = perAc[n].verdict === 'FUERA-DE-COTA' || perAc[n].verdict === 'SIN-MEDICION';
    if (decl && perAc[n].code.length > 0) {
      perAc[n].verdict = 'NOT-VERIFIABLE';
      perAc[n].declReason = decl.reason || '(sin razón declarada)';
      perAc[n].coveredBy = decl.coveredBy || null;
    } else if (decl && medido) {
      warnings.push(`AC#${n} está declarado 'runtime_not_verifiable' pero ninguna prueba lo cubre: sigue ${perAc[n].verdict} (no se puede firmar sin una prueba que lo cubra).`);
    } else if (medido) {
      // queda como está: lo medido y la cota viajan en `medida`
    } else if (decl) {
      // declarado imposible PERO sin test que lo cubra → declaración inválida (no se puede
      // afirmar "lo cubre un test" cuando no hay ninguno). Se degrada a NOT-RUN.
      perAc[n].verdict = 'NOT-RUN';
      warnings.push(`AC#${n} está declarado 'runtime_not_verifiable' pero NINGÚN test lo cubre — declaración inválida; se trata como NO-CORRIDO (bloquea, no se puede waivear).`);
    } else {
      perAc[n].verdict = 'NOT-RUN';
    }
  }

  // Un criterio que se comprueba en staging: staging existe recién después del merge. Antes de done, si no corrió, queda
  // EN-STAGING y no frena; para done (`paraDone`, lo pide el freno de done) hace falta su humo de staging, aunque haya
  // corrido en otro lado: es lo que la prueba de la tabla pide.
  const enStaging = [];
  const stagingFalta = [];
  const comoStaging = (n) => `bash ${path.join(__dirname, 'smoke-run.sh')} ${evidenceDirs[0] || '<carpeta de evidencia>'} ${storyPath} --acs ${n} ` +
    '--environment staging -- <el comando contra staging, ej. curl -fsS https://<staging>/…>';
  for (const n of acs) {
    if (!stagingAcs.has(n) || humoDeStaging.has(n)) continue;
    if (opts.paraDone) {
      perAc[n].verdict = 'STAGING-FALTA';
      stagingFalta.push(n);
      warnings.push(`AC#${n} se comprueba en staging y no tiene un humo corrido contra staging → no pasa a done. Desplegá a staging y corré: ${comoStaging(n)}`);
    } else if (perAc[n].verdict === 'NOT-RUN') {
      perAc[n].verdict = 'EN-STAGING';
      enStaging.push(n);
      warnings.push(`AC#${n} se comprueba en staging, después del merge: no frena ahora. Para pasar la historia a done hace falta su humo contra staging: ${comoStaging(n)}`);
    }
  }

  // El waiver SÓLO promueve NOT-VERIFIABLE → WAIVED-USER. Un NOT-RUN waiveado se ignora
  // (el usuario no puede saltear algo que el agente simplemente no corrió).
  for (const n of acs) {
    if (perAc[n].verdict === 'NOT-VERIFIABLE' && waived.has(n)) perAc[n].verdict = 'WAIVED-USER';
  }
  for (const n of acs) {
    if ((perAc[n].verdict === 'FUERA-DE-COTA' || perAc[n].verdict === 'SIN-MEDICION') && waived.has(n)) {
      warnings.push(`AC#${n} tiene un waiver pero NO está declarado imposible — no cuenta: está ${perAc[n].verdict}. Medilo de nuevo, cambiá el criterio, o declaralo en runtime_not_verifiable con su prueba para que lo firme una persona.`);
    }
    if (perAc[n].verdict === 'NOT-RUN' && waived.has(n)) {
      warnings.push(`AC#${n} tiene un waiver pero NO está declarado imposible — un waiver no puede saltear un AC no-corrido. Corrélo (E2E/smoke) o declaralo en runtime_not_verifiable con su test.`);
    }
  }
  // Un criterio declarado imposible que nadie firmó queda cubierto sin la firma si la última noche corrió en verde su
  // prueba, y esa prueba ya estaba en main (lib/nightly-green.js). Sin foto, con una vieja o en rojo, sigue esperando la
  // firma: la matriz se calcula con la foto de cada vez. `opts.nightPhoto` lo pasan sólo las pruebas, desde el código.
  const sinFirmar = acs.filter((n) => perAc[n].verdict === 'NOT-VERIFIABLE' && criteriosDeNoche().has(n));
  if (sinFirmar.length) {
    const NG = require('./lib/nightly-green.js');
    const foto = NG.readPhoto({ file: opts.nightPhoto });
    const noche = foto.rep
      ? NG.nightlyCovered({ rep: foto.rep, story: sid, acs: sinFirmar, tests: codeFiles.filter(esPruebaDeclarada).map((f) => f.abs) })
      : { covered: new Map(), problems: [foto.problem] };
    for (const [n, c] of noche.covered) { perAc[n].verdict = 'COVERED-NIGHTLY'; perAc[n].nightly = c; }
    const faltan = sinFirmar.filter((n) => !noche.covered.has(n));
    if (faltan.length) warnings.push(`AC#${faltan.join(', #')}: la noche no lo cubre (${[...new Set(noche.problems)].join('; ') || 'ninguna prueba suya corrió esa noche'}), así que sigue esperando la firma.`);
  }

  // --- constancia de las exenciones DODRT-C8. Se avisa SIEMPRE que se usen: el valor del
  //     mecanismo es que cada uso quede a la vista, no que sea cómodo.
  for (const e of exenciones) {
    if (e.valida) {
      warnings.push(`AC#${e.ac}: verbo de mutación exento por declaración @runtime-exempt(DODRT-C8) — «${e.motivo}». Esto NO levanta la verificación runtime del AC: sólo declara que el verbo no describe una acción. Si el AC sí muta, sacá la marca.`);
    } else {
      warnings.push(`AC#${e.ac}: @runtime-exempt(DODRT-C8) SIN motivo (o demasiado corto) — NO cuenta, el AC se sigue clasificando normal. El motivo es obligatorio: escribí por qué el verbo no es una acción, ej. \`@runtime-exempt(DODRT-C8): "iniciar" es el nombre del endpoint; el AC verifica el 403\`.`);
    }
  }
  const exentosValidos = exenciones.filter((e) => e.valida);
  if (exentosValidos.length >= 3) {
    warnings.push(`🔴 ${exentosValidos.length} ACs exentos de DODRT-C8 en una misma story (AC ${exentosValidos.map((e) => '#' + e.ac).join(', ')}). Puede ser legítimo —una story enteramente de lectura lo es—, pero es también la forma que tendría el abuso: revisá que ninguno de esos ACs describa algo que el usuario HACE.`);
  }

  // --- imagen de pantalla. Va DESPUÉS de la reclasificación de arriba, para que un AC que corrió y no tiene
  // imagen no se convierta en NOT-RUN. Sólo mira lo que quedó RUNTIME (o RUNTIME-PARCIAL): un AC declarado imposible de
  // verificar corriendo no pide imagen. Las stories que arrancaron antes del corte reciben un aviso y no bloquean.
  const visualFrom = Date.parse(opts.visualFrom || VISUAL_EVIDENCE_FROM);
  const sinImagen = [];
  // Un criterio de pantalla sólo porque la historia toca la interfaz, probado por un portón cuyas pruebas no abren
  // ninguna página, no tiene pantalla que capturar: sale «corrido sin imagen». Lo comprueba el arnés leyendo TODAS las
  // pruebas que corrió el portón (no sólo la que nombra la fila: el título @ac puede vivir en otra), no la palabra del
  // autor, y con lista cerrada: cada import es de `@playwright/test` o de Node (un fixture propio, un alias o un paquete
  // podría abrir una página), y ninguna nombra una página, un navegador o una ventana. Si no se puede saber (un humo, un
  // spec que no se lee) o el autor lo marcó @pantalla, sin imagen sigue sin evidencia.
  const NAVEGA = /\bpage\b|\bpages\s*\(|\bnewPage\b|\bnewContext\b|\bbrowser\b|\blaunch\w*\s*\(|\bfirstWindow\b|\b_electron\b|\bcy\s*\.|\.goto\s*\(/;
  const IMPORTS = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g;
  const IMPORT_PERMITIDO = (m) => m === '@playwright/test' || /^node:/.test(m) || ['assert', 'crypto', 'fs', 'path', 'url', 'util'].includes(m);
  const pruebaSinPagina = (n) => {
    const texto = acTextsEnteros[n] != null ? acTextsEnteros[n] : acTexts[n];
    if (/@pantalla\b/i.test(String(texto || ''))) return null;
    const ps = pruebasDelAc.get(n) || [];
    if (!ps.length || ps.some((p) => !p.gate)) return null;
    const nombres = [];
    for (const p of ps) {
      for (const filtro of (p.gate.specFilters.length ? p.gate.specFilters : [''])) {
        const { archivos, problemas } = specsDelPorton(p.gate, filtro);
        if (!archivos.length || (problemas && problemas.length)) return null;
        for (const x of archivos) {
          let t;
          try { t = fs.readFileSync(x, 'utf8'); } catch (_) { return null; }
          if ([...t.matchAll(IMPORTS)].some((m) => !IMPORT_PERMITIDO(m[1]))) return null;
          if (NAVEGA.test(simulatedServer.tapar(t)) || /\$\{/.test(t)) return null;
          nombres.push(relSim(x));
        }
      }
    }
    return nombres.length ? [...new Set(nombres)].join(', ') : null;
  };
  for (const n of acs) {
    const a = perAc[n];
    if (!a.pantalla || a.visual.length || (a.verdict !== 'RUNTIME' && a.verdict !== 'RUNTIME-PARCIAL')) continue;
    const sinPagina = pruebaSinPagina(n);
    if (sinPagina) { a.sinImagen = `corrido sin imagen: ${sinPagina} no abre ninguna página`; continue; }
    const ar = arranque();
    const yaEnCurso = ar.ms !== null && Number.isFinite(visualFrom) && ar.ms < visualFrom;
    if (yaEnCurso) {
      avisos.push(`AC#${n} (de pantalla): falta la captura o la grabación del navegador. Esta story arrancó antes del ${new Date(visualFrom).toISOString().slice(0, 10)} ` +
        `(fecha de arranque tomada de ${ar.fuente}; desde el corte un AC de pantalla sin imagen bloquea), así que por ahora sólo avisa. ${comoSacarLaImagen(n)}`);
      continue;
    }
    a.verdict = 'SIN-EVIDENCIA';
    a.motivo = motivoSinImagen(n, a.visualProblemas);
    sinImagen.push(n);
  }
  for (const w of avisos) warnings.push(w);

  // Un AC de pantalla sin imagen bloquea como uno sin correr y tampoco se puede waivear: va también en `notRun`, que es la
  // lista que imprimen el freno del commit y el cierre de «Preparar el pull request». `sinImagen` dice cuáles son de pantalla.
  const notRun = acs.filter((n) => perAc[n].verdict === 'NOT-RUN' || sinImagen.includes(n));
  const accionNoEjercida = acs.filter((n) => perAc[n].verdict === 'RUNTIME-PARCIAL');
  const notVerifiablePend = acs.filter((n) => perAc[n].verdict === 'NOT-VERIFIABLE');
  // corrieron y su medida no cumple la cota del criterio, o no está: bloquean, y no van en `notRun` («sin correr»)
  const fueraDeCota = acs.filter((n) => perAc[n].verdict === 'FUERA-DE-COTA');
  const sinMedicion = acs.filter((n) => perAc[n].verdict === 'SIN-MEDICION');
  const pendientes = [...notRun, ...accionNoEjercida, ...notVerifiablePend, ...fueraDeCota, ...sinMedicion, ...stagingFalta].sort((a, b) => a - b);

  // Firmas descartadas que se nombran: sólo de un AC que de verdad espera firma (NOT-VERIFIABLE). Uno declarado
  // sin test que lo cubra (NOT-RUN) no se puede perdonar, y uno que ya corrió no la necesita.
  // `discardedFor` ya dejó afuera lo aprobado y las declaraciones viejas.
  const esperanFirma = new Set(notVerifiablePend);
  const waiverDiscarded = descartadas.acs.filter((d) => !waived.has(d.ac) && esperanFirma.has(d.ac));
  for (const d of waiverDiscarded) {
    warnings.push(`AC#${d.ac}: la firma EXISTE pero se descartó por la cadena — la firmó ${d.approvedBy || '(sin nombre)'}` +
      `${d.ts ? ` el ${d.ts}` : ''} (${d.log}:${d.line}); ${MOTIVO_EN_PALABRAS[d.motivo] || d.motivo}. No cuenta. ` +
      `Arreglo: volvé a firmar desde tu terminal — marker.js runtime-waiver ${storyParaFirmar} (la firma nueva no depende de ninguna otra línea).`);
  }

  // Verde SOLO si no queda nada NOT-RUN ni NOT-VERIFIABLE sin waivear, y si la matriz pudo leer todo el código declarado:
  // un archivo que no se leyó puede haber cambiado, aunque los criterios estén cubiertos por pruebas.
  const green = pendientes.length === 0 && noLeidos.length === 0;

  return {
    sid, key: evKey, keyInfo: { topic: keyInfo.topic, repeated: keyInfo.repeated, siblings: keyInfo.siblings }, orphans,
    exempt: false, acs, perAc, pendientes, notRun, accionNoEjercida, notVerifiable: notVerifiablePend, fueraDeCota, sinMedicion,
    // los criterios que se comprueban en staging: sin correr todavía (no frenan) y, para done, sin su humo de staging
    enStaging, stagingFalta,
    exencionesC8: exenciones, sinImagen, avisos, simulados, aceptadoSinCobertura,
    // una matriz parcial no es verde ni tiene huella: nada que pida la entera la puede tomar por ella
    hash: soloAcs ? null : hash, warnings, green: soloAcs ? false : green, evidenceDirs, wsRoot, waivedAcs: [...waived], chainOk: chain.ok, waiverDiscarded,
    repoRoot,
    ...(soloAcs ? { parcial: [...soloAcs].sort((a, b) => a - b) } : {}),
    // la tanda medida (la de la ejecución, o las que cierra el commit) y los criterios de las otras que quedaron afuera
    batch: midiendoTanda ? pedidas.join(', ') : null, outOfBatchAcs: [...outOfBatchAcs].sort((a, b) => a - b),
    blockedAcs: [...blockedAcs].sort((a, b) => a - b), fueraDeTanda,
    // los criterios de otras tandas que vuelven porque la corrida tocó un archivo suyo, y por qué, por tanda
    returnedAcs: [...returnedAcs].sort((a, b) => a - b), returnedBy,
    // las tandas que mide la corrida (la pedida más las que volvieron); null sin tanda: la pantalla mira las mismas
    measuredBatches: midiendoTanda ? [...new Set([...pedidas, ...vuelven.keys()])] : null,
    // la hora del último cambio de código declarado: la evidencia anterior no cuenta
    codeMtime: maxCodeMtime,
    // el código declarado que no está en ningún lugar de búsqueda: deja la matriz en rojo
    noLeidos,
    // qué pruebas de la tabla nombran cada criterio, todas las de la tabla y las de celda AC ilegible (`debtCoverage`)
    testsByAc, testIds, unreadableTests,
    deTandaBloqueada,
    stats: {
      total: acs.length,
      runtime: acs.filter((n) => perAc[n].verdict === 'RUNTIME').length,
      notRun: notRun.length,
      sinImagen: sinImagen.length,
      accionNoEjercida: accionNoEjercida.length,
      notVerifiable: notVerifiablePend.length,
      waived: acs.filter((n) => perAc[n].verdict === 'WAIVED-USER').length,
      nightly: acs.filter((n) => perAc[n].verdict === 'COVERED-NIGHTLY').length,
      exentosC8: exenciones.filter((e) => e.valida).length,
      fueraDeCota: fueraDeCota.length,
      sinMedicion: sinMedicion.length,
      enStaging: enStaging.length,
      stagingFalta: stagingFalta.length,
    },
  };
}

// ---------------------------------------------------------------- artifact

function renderMd(r) {
  const L = [];
  L.push(`# Matriz de verificación runtime — Story ${r.sid}${r.key && r.key !== r.sid ? ` (evidencia: \`${r.key}\`)` : ''} (DODRT-C6)`);
  L.push('');
  L.push(`**Generado**: ${new Date().toISOString()} · **matrix_hash**: \`${r.hash}\` · **veredicto**: ${r.green ? '🟢 VERDE' : '🔴 ROJO'}`);
  const waivedTxt = (r.stats.waived ? ` · ${r.stats.waived} waiveados por el usuario (TTY)` : '') + (r.stats.nightly ? ` · ${r.stats.nightly} cubiertos por la noche, sin firma` : '');
  const parcialTxt = r.stats.accionNoEjercida ? ` · ${r.stats.accionNoEjercida} con la ACCIÓN sin ejecutar (bloquean)` : '';
  const exentoTxt = r.stats.exentosC8 ? ` · ${r.stats.exentosC8} con el verbo exento por declaración (DODRT-C8)` : '';
  const sinImagen = r.sinImagen || [];
  // sinImagen va también dentro de notRun (lo imprimen los frenos), pero acá se cuenta aparte.
  const sinImagenTxt = sinImagen.length ? ` · ${sinImagen.length} de pantalla sin captura ni grabación (bloquean)` : '';
  const sinCorrer = (r.notRun || []).filter((n) => !sinImagen.includes(n));
  // los veredictos de la cota se nombran sólo si hay alguno: sin marcas, la línea es la de siempre
  const cotaTxt = (r.fueraDeCota || []).length || (r.sinMedicion || []).length
    ? ` · ${(r.fueraDeCota || []).length} fuera de la cota · ${(r.sinMedicion || []).length} sin medición (bloquean)` : '';
  const stagingTxt = (r.enStaging || []).length || (r.stagingFalta || []).length
    ? ` · ${(r.enStaging || []).length} se comprueban en staging después del merge${(r.stagingFalta || []).length ? ` · ${r.stagingFalta.length} sin su humo de staging (bloquean done)` : ''}` : '';
  L.push(`**Cobertura**: ${r.stats.runtime}/${r.stats.total} ACs corridos en runtime · ${sinCorrer.length} sin correr (bloquean)${sinImagenTxt}${parcialTxt}${cotaTxt}${stagingTxt} · ${r.stats.notVerifiable} imposibles-declarados (esperan waiver)${waivedTxt}${exentoTxt}`);
  if (r.batch) {
    L.push(`**Tanda medida**: ${r.batch}${(r.fueraDeTanda || []).length ? ` · fuera de esta tanda: ${r.fueraDeTanda.join(' · ')}` : ''} (pasar la historia a review las pide todas)`);
    if ((r.returnedBy || []).length) L.push(`**Vuelven a la matriz**: ${r.returnedBy.join(' · ')}`);
  }
  L.push('');
  L.push('| AC | Veredicto | Evidencia runtime | Evidencia código | Razón (si imposible) |');
  L.push('|---|---|---|---|---|');
  for (const n of r.acs) {
    const a = r.perAc[n];
    const icon = a.verdict === 'RUNTIME' ? '🟢' : a.verdict === 'WAIVED-USER' ? '🟦' : a.verdict === 'COVERED-NIGHTLY' ? '🌙' :
      a.verdict === 'NOT-VERIFIABLE' ? '🟪' : a.verdict === 'RUNTIME-PARCIAL' ? '🟠' : a.verdict === 'EN-STAGING' ? '🕓' : '🔴'; // NOT-RUN = 🔴
    // La columna de evidencia dice CÓMO se ejerció la acción cuando el AC es de acción — así el
    // lector distingue "la corrida observó" de "la corrida ejecutó" sin abrir el artefacto.
    // Junto a la evidencia, qué esperaba el humo y dónde está lo que salió. El texto viene del registro
    // (ya tapado al escribirlo); un `|` o un salto de línea romperían la fila de la tabla.
    const celda = (t) => String(t).replace(/\s+/g, ' ').replace(/\|/g, '\\|');
    const esperado = (a.expectativas || []).map((x) =>
      `🎯 smoke ${x.ts} pasa si: «${celda(x.pasaSi || '—')}»${x.fallaSi ? ` · falla si: «${celda(x.fallaSi)}»` : ''} · salida: \`${celda(x.output)}\``);
    const imagen = a.visual && a.visual.length ? `🖼️ ${a.visual.length} imagen(es): ${a.visual.map((v) => `\`${v}\``).join(', ')}`
      : a.sinImagen ? `🖥️ ${celda(a.sinImagen)}`
        : a.motivo ? '🖼️ falta la captura o la grabación del navegador' : null;
    const ev = [a.runtime.join('; ') || '—', ...esperado, imagen, ...(a.vencioPor || []).map((v) => `⌛ ${celda(v)}`), a.mutacion ? `✋ ${a.mutacion}` : null,
      a.exentoC8 ? `⚖️ verbo exento: ${a.exentoC8}` : null, a.nightly ? `🌙 ${celda(a.nightly.suite)} en verde la noche del ${a.nightly.noche}` : null,
      ...celdaDeMedida(a).map(celda)].filter(Boolean).join(' · ');
    L.push(`| #${n} | ${icon} ${a.verdict} | ${ev} | ${a.code.join('; ') || '—'} | ${a.declReason || '—'} |`);
  }
  L.push('');
  if (sinCorrer.length) {
    L.push(`## 🔴 ACs SIN CORRER — bloquean, NO se pueden waivear (${sinCorrer.length})`);
    L.push('');
    L.push(`AC ${sinCorrer.map((n) => '#' + n).join(', ')}`);
    L.push('');
    L.push('Estos NO están declarados como imposibles de verificar. El agente DEBE correrlos:');
    L.push('- E2E Playwright que asserte el AC contra la app real, corrido vía el gate (`run-check dod`).');
    L.push('- Smoke de backend vía `smoke-run.sh <evidence-dir> <ruta-de-la-story.md> --acs N,M --pass-if \'<qué tiene que pasar>\' -- <curl...>` (exit code real y salida guardada; la clave del registro sale de la ruta).');
    L.push('');
    L.push('Si de verdad es materialmente imposible verificarlo corriendo la app, declararlo en el');
    L.push('frontmatter `runtime_not_verifiable:` (con `reason:` y `covered_by:` un test que lo cubra) —');
    L.push('y ahí SÍ lo puede aprobar el usuario. Sin esa declaración, un waiver NO lo saltea.');
  }
  const conCota = [...(r.fueraDeCota || []), ...(r.sinMedicion || [])].sort((a, b) => a - b);
  if (conCota.length) {
    L.push('');
    L.push(`## 📏 ACs con cota fuera de la cota o sin medición — bloquean (${conCota.length})`);
    L.push('');
    for (const n of conCota) L.push(`- **AC#${n}** — ${textoDeMedida(r.perAc[n])}`);
    L.push('');
    L.push('Estos criterios corrieron, pero lo que midieron no cumple la cota que escribe el criterio, o no trae la medida.');
    L.push(SALIDAS_DE_MEDIDA);
    L.push('La medición vale para una corrida en un entorno: no es una prueba de carga ni dice nada de producción.');
  }
  const simulados = r.simulados || [];
  if (simulados.length) {
    const rel = (p) => repoRelativePath(r.repoRoot, p);
    L.push('');
    L.push(`## 🧪 Probados con servidor simulado — no cuentan como prueba en vivo (${new Set(simulados.map((s) => s.ac)).size})`);
    L.push('');
    // un ayudante importado: el spec cuenta como simulado por lo que hace lo que importa, y se dice la cadena
    for (const s of simulados) {
      L.push(s.importadoPor
        ? `- AC#${s.ac}: \`${rel(s.importadoPor)}\` cuenta como simulado por importar \`${rel(s.archivo)}\`, que intercepta ${s.via} en la línea ${s.linea} (${s.fuente})`
        : `- AC#${s.ac}: \`${rel(s.archivo)}:${s.linea}\` (${s.via}; ${s.fuente})`);
    }
    L.push('');
    L.push('Una prueba con el servidor simulado no cierra «Probar en vivo». Probalo contra el servidor real, o declaralo en');
    L.push('`runtime_not_verifiable:` (con `reason:` y `covered_by:`) y que la persona lo firme con `marker.js runtime-waiver`.');
    L.push('Si le ofreciste opciones a la persona y no eligió, la pregunta sigue abierta: no elijas por ella; decíselo y esperá.');
  }
  const aceptados = r.aceptadoSinCobertura || [];
  if (aceptados.length) {
    L.push('');
    L.push(`## Aceptado sin cobertura posterior (${aceptados.length})`);
    L.push('');
    L.push(`Estos criterios cuentan por el código con que la historia entró a main, sin prueba de noche: ${RIESGO_SIN_COBERTURA}.`);
    L.push('');
    for (const { ac, sinHistoria } of aceptados) {
      L.push(`- AC#${ac}${sinHistoria.length ? `: fusiones posteriores sin historia conocida, que pudieron ser de esta misma historia: ${sinHistoria.join(', ')}` : ''}`);
    }
  }
  if (sinImagen.length) {
    L.push('');
    L.push(`## 🖼️ ACs de pantalla sin captura ni grabación — bloquean, NO se pueden waivear (${sinImagen.length})`);
    L.push('');
    L.push(`AC ${sinImagen.map((n) => '#' + n).join(', ')}`);
    L.push('');
    L.push('Lo que el cliente ve sólo se da por probado con una imagen del navegador real atada al criterio: que una prueba');
    L.push('haya salido verde no alcanza. La imagen es de un sitio de laboratorio, nunca con datos de un cliente. Para cada uno:');
    for (const n of sinImagen) L.push(`- **AC#${n}** — ${comoSacarLaImagen(n)}`);
  }
  if (r.accionNoEjercida && r.accionNoEjercida.length) {
    L.push('');
    L.push(`## 🟠 ACs cuya ACCIÓN nunca se ejecutó — bloquean (${r.accionNoEjercida.length})`);
    L.push('');
    L.push(`AC ${r.accionNoEjercida.map((n) => '#' + n).join(', ')}`);
    L.push('');
    L.push('Estos ACs describen algo que el usuario HACE (asignar, confirmar, crear, enviar…), y la');
    L.push('corrida sólo miró la pantalla: nada prueba que la acción se haya ejecutado de verdad. Es');
    L.push('el modo de falla de DODRT-C8 — "verificado corriendo" que en realidad significa "vi el botón".');
    L.push('');
    L.push('Para cerrarlo, una de las dos:');
    L.push('- Un test del gate E2E cuyo TÍTULO tenga `@mutates` y el `@ac-N` — y que APRIETE el botón.');
    L.push('- Un smoke que escriba de verdad (`-X POST|PUT|PATCH|DELETE`) vía `smoke-run.sh`.');
    L.push('- Un smoke declarado con `--mutates` vía `smoke-run.sh` (productos sin superficie HTTP — la garantía es el exit code).');
    L.push('');
    L.push('Si la acción es materialmente imposible de ejecutar en el ambiente, declarala en');
    L.push('`runtime_not_verifiable:` con su `covered_by:` y que la apruebe el usuario.');
    L.push('');
    L.push('Y si el verbo NO describe una acción —es el nombre de un endpoint, de un botón o de un');
    L.push('permiso, y el AC verifica que la acción se BLOQUEA— entonces la heurística se equivocó:');
    L.push('declaralo EN EL AC, con el motivo, y queda contado en este mismo artefacto:');
    L.push('');
    L.push('```');
    L.push('3. Los endpoints asignar / cerrar retornan 403 para roles no autorizados.');
    L.push('   @runtime-exempt(DODRT-C8): son los nombres de los endpoints; el AC verifica el rechazo.');
    L.push('```');
    L.push('');
    L.push('Eso corrige la CLASIFICACIÓN, no la verificación: el AC sigue necesitando su evidencia de');
    L.push('corrida. Sin motivo NO cuenta. Si el AC sí describe algo que el usuario HACE, no es la vía.');
  }
  if (r.notVerifiable && r.notVerifiable.length) {
    L.push('');
    L.push(`## 🟪 ACs imposibles-de-verificar-corriendo (declarados) — esperan tu waiver (${r.notVerifiable.length})`);
    L.push('');
    for (const n of r.notVerifiable) {
      // El TEXTO del AC va PRIMERO: es lo que el usuario está aprobando saltear. La razón es el
      // argumento, no el hecho — mostrar sólo la razón es pedir una firma sobre algo sin nombre.
      if (r.perAc[n].text) L.push(`- **AC#${n}** — «${r.perAc[n].text}»`);
      else L.push(`- **AC#${n}** — _(no se pudo citar el texto del AC desde el spec)_`);
      L.push(`  - **Por qué no se puede correr**: ${r.perAc[n].declReason}`);
      L.push(`  - **Cubierto por**: ${r.perAc[n].coveredBy || r.perAc[n].code.join(', ') || 'test de código'}`);
      if (r.perAc[n].medida) L.push(`  - **Lo que se perdona**: ${textoDeMedida(r.perAc[n])}`);
    }
    L.push('');
    L.push('El agente no puede saltearlos. Los aprueba EL USUARIO desde su terminal (requiere `/dev/tty`):');
    L.push('```bash');
    L.push(`node <skill>/scripts/marker.js runtime-waiver <ruta-story.md>   # lo corre EL USUARIO`);
    L.push('```');
    L.push('El waiver queda pinneado a este `matrix_hash` — si cambia el código/evidencia, se invalida solo.');
  }
  if ((r.waiverDiscarded || []).length) {
    L.push('');
    L.push(`## 🟧 Firmas descartadas por la cadena (${r.waiverDiscarded.length}) — existen, pero no cuentan`);
    for (const d of r.waiverDiscarded) L.push(`- AC#${d.ac} — ${d.approvedBy || '(sin nombre)'}${d.ts ? `, ${d.ts}` : ''} · \`${d.log}:${d.line}\` · ${MOTIVO_EN_PALABRAS[d.motivo] || d.motivo}`);
    L.push('');
    L.push('Se arreglan volviendo a firmar desde la terminal (`marker.js runtime-waiver <ruta-story.md>`): la firma nueva no depende de ninguna otra línea.');
  }
  if (r.chainOk === false) {
    L.push('');
    L.push('## 🚨 Hay líneas de esta story descartadas por la cadena del registro de firmas — causa probable: una edición a mano. Ver las advertencias.');
  }
  const exC8 = (r.exencionesC8 || []).filter((e) => e.valida);
  if (exC8.length) {
    L.push('');
    L.push(`## ⚖️ Verbos exentos de DODRT-C8 por declaración (${exC8.length})`);
    L.push('');
    L.push('Alguien declaró que en estos ACs el verbo NO describe una acción (es el nombre de un');
    L.push('endpoint, de un botón, de un permiso). **La verificación runtime del AC sigue exigida** —');
    L.push('lo único que se levanta es el pedido extra de probar que la escritura ocurrió.');
    L.push('');
    for (const e of exC8) {
      if (r.perAc[e.ac] && r.perAc[e.ac].text) L.push(`- **AC#${e.ac}** — «${r.perAc[e.ac].text}»`);
      else L.push(`- **AC#${e.ac}**`);
      L.push(`  - **Motivo declarado**: ${e.motivo}`);
    }
    L.push('');
    L.push('Si alguno de estos ACs sí describe algo que el usuario HACE, la marca está mal puesta:');
    L.push('sacala del AC y ejercé la acción (E2E `@mutates`, smoke con escritura, o `--mutates`).');
  }
  const orf = r.orphans || { unowned: [], handRenamed: [] };
  if (orf.unowned.length || orf.handRenamed.length) {
    L.push('');
    L.push(`## 🧩 Evidencia huérfana (${orf.unowned.length + orf.handRenamed.length}) — no cuenta, no se tocó`);
    L.push('');
    L.push(`El número ${r.sid} lo comparten varias stories de este repo, así que la evidencia de esta story se nombra`);
    L.push(`\`${r.key}-…\`. Estos archivos están bajo el número solo y no dicen de cuál de las stories son: no cuentan`);
    L.push('para ninguna. Decidí vos: re-correr el humo o el gate (con la ruta de la story) o descartarlos.');
    if (r.keyInfo && r.keyInfo.siblings && r.keyInfo.siblings.length) {
      L.push('');
      L.push(`Comparten el número ${r.sid}: ${r.keyInfo.siblings.join(', ')}`);
    }
    if (orf.unowned.length) {
      L.push('');
      L.push('Huérfanas:');
      for (const f of orf.unowned) L.push(`- ${f}`);
    }
    if (orf.handRenamed.length) {
      L.push('');
      L.push(`Ya renombradas a mano con el tema (parecen de esta story; para que cuenten, renombralas a \`${r.key}-…\`):`);
      for (const f of orf.handRenamed) L.push(`- ${f}`);
    }
  }
  if (r.warnings.length) {
    L.push('');
    L.push('## Warnings');
    for (const w of r.warnings) L.push(`- ⚠️ ${w}`);
  }
  L.push('');
  return L.join('\n');
}

function primaryEvidenceDir(r) {
  // El dir que ya tiene artefactos de esta story; si ninguno, el primero existente.
  let best = null; let bestCount = -1;
  for (const d of r.evidenceDirs) {
    const count = safeReaddir(d).filter((f) => f.startsWith(`${r.key || r.sid}-`)).length;
    if (count > bestCount) { best = d; bestCount = count; }
  }
  return best;
}

// ---------------------------------------------------------------- CLI

/** ¿La historia tiene bloque `pipelines` con alguna tanda? */
function tieneTandas(storyPath) {
  try {
    return require(path.join(__dirname, 'lib', 'story-checks.js')).parsePipelinesBlock(fs.readFileSync(storyPath, 'utf8')).length > 0;
  } catch { return false; }
}

/**
 * La tanda que mide la línea de comando. Sale del marcador de la sesión cuando es de la misma historia; `--batch`
 * distinta de la del marcador es un error, igual que `--base` sin `--code-repo` o `--batch` con `--all-batches`.
 * `--code-repo <dir> [--base <sha>]` da la lista de cambios sin marcador (o en lugar de la del marcador), y la copia
 * donde se lee el hermano que es de ese repo, si tiene trabajo propio.
 * Devuelve `{ batch, changed?, codeRepo?, porQueTodas? }` o `{ error }`; `porQueTodas` dice por qué no hay tanda.
 */
function tandaDeLaLinea(argv, opt, storyPath) {
  const todas = argv.includes('--all-batches');
  const pedida = opt('--batch');
  const repoDelCodigo = opt('--code-repo') ? path.resolve(opt('--code-repo')) : null;
  const base = opt('--base');
  if (base && !repoDelCodigo) return { error: '--base sin --code-repo: no sé en qué repo está esa base.' };
  if (todas && pedida) return { error: '--batch y --all-batches a la vez: elegí una.' };
  const lista = () => require(path.join(__dirname, 'lib', 'ui-signal.js')).changedFiles(repoDelCodigo, base);
  const sid = require(path.join(__dirname, 'lib', 'session-id.js')).sessionIdFileKey();
  let marker = null;
  if (sid !== '_nosession') {
    try {
      const dir = require(path.join(__dirname, 'lib', 'state-dir.js')).stateDir(require('os').homedir());
      marker = JSON.parse(fs.readFileSync(path.join(dir, 'active', `${sid}.json`), 'utf8'));
    } catch { marker = null; }
  }
  // con `--all-batches` la tanda del marcador no cuenta: sólo su repo, sin calcular la lista de cambios
  const op = opcionesDeTandaDelMarcador(todas && marker ? { ...marker, batch: null } : marker, storyPath);
  // sin medir una tanda, la copia de la ejecución igual dice dónde está el código de la historia
  const copia = repoDelCodigo || op.codeRepo;
  if (todas) return { batch: null, ...(copia ? { codeRepo: copia } : {}) };
  if (op.batch) {
    if (pedida && pedida !== op.batch) return { error: `--batch ${pedida} no es la tanda del marcador de esta sesión (${op.batch}): no mido.` };
    return repoDelCodigo ? { batch: op.batch, changed: lista(), codeRepo: repoDelCodigo, deLaCorrida: true } : { batch: op.batch, changed: op.changed, codeRepo: op.codeRepo, deLaCorrida: true };
  }
  if (repoDelCodigo) return { batch: pedida, changed: lista(), codeRepo: repoDelCodigo };
  if (pedida) return { batch: pedida, ...(copia ? { codeRepo: copia } : {}) };
  const porQueTodas = sid === '_nosession' ? 'sin sesión no leo la tanda del marcador'
    : op.otraHistoria ? 'el marcador de esta sesión es de otra historia'
      : marker && marker.storyId ? 'el marcador de esta sesión no tiene tanda anotada'
        : 'esta sesión no tiene marcador de esta historia';
  return { batch: null, ...(copia ? { codeRepo: copia } : {}), porQueTodas };
}

function main() {
  const argv = process.argv.slice(2);
  const opt = (name) => {
    const i = argv.indexOf(name);
    return i !== -1 ? argv[i + 1] : null;
  };
  const storyPath = opt('--story');
  if (!storyPath) {
    console.error('uso: runtime-matrix.js --story <abs .md> [--batch <tanda> | --all-batches] [--code-repo <dir> [--base <sha>]] [--workspace-root <dir>] [--evidence-dir <dir>] [--json] [--no-write]');
    process.exit(2);
  }
  const evidenceDir = opt('--evidence-dir');
  const tanda = tandaDeLaLinea(argv, opt, path.resolve(storyPath));
  if (tanda.error) {
    console.error(`runtime-matrix: ${tanda.error}`);
    process.exit(2);
  }
  const r = compute({
    storyPath: path.resolve(storyPath),
    workspaceRoot: opt('--workspace-root'),
    evidenceDirs: evidenceDir ? [path.resolve(evidenceDir)] : undefined,
    batch: tanda.batch,
    ...(tanda.changed !== undefined ? { changed: tanda.changed } : {}),
    ...(tanda.codeRepo ? { codeRepo: tanda.codeRepo } : {}),
    ...(tanda.deLaCorrida ? { deLaCorrida: true } : {}),
  });

  if (r.structuralError) {
    console.error(`🛑 runtime-matrix ERROR ESTRUCTURAL (fail-closed): ${r.structuralError}`);
    process.exit(2);
  }
  if (r.exempt) {
    console.log(`runtime-matrix: story ${r.sid} tiene dod_runtime_exempt: true → verde (exenta).`);
    process.exit(0);
  }

  const md = renderMd(r);
  if (!argv.includes('--no-write')) {
    const dir = primaryEvidenceDir(r);
    if (dir) {
      const out = path.join(dir, `${r.key || r.sid}-runtime-matrix.md`);
      fs.writeFileSync(out, md, 'utf8');
      console.error(`matriz escrita: ${out}`);
    } else {
      console.error('⚠️ sin evidence dir descubierto — matriz NO persistida (pasá --evidence-dir).');
    }
  }
  if (argv.includes('--json')) {
    console.log(JSON.stringify(r, null, 2));
  } else {
    const sinAchicar = (r.warnings || []).find((w) => /mido todas las tandas/.test(w));
    if (r.batch) console.log(`runtime-matrix: mide la tanda ${r.batch}${r.fueraDeTanda.length ? `; fuera de esta tanda: ${r.fueraDeTanda.join(' · ')}` : ''}`);
    else if (sinAchicar) console.log(`runtime-matrix: ${sinAchicar}`);
    else if (tanda.porQueTodas && tieneTandas(path.resolve(storyPath))) console.log(`runtime-matrix: ${tanda.porQueTodas}: mido todas las tandas.`);
    console.log(md);
  }
  // exitCode y no exit(): con exit() una salida grande por pipe se trunca.
  process.exitCode = r.green ? 0 : 1;
}

/**
 * Las opciones de tanda que salen del marcador de una ejecución: la tanda anotada, la lista de lo que cambió el repo
 * del código desde el arranque (lo commiteado durante la corrida y lo nuevo sin rastrear) y ese repo. Una sola función
 * para la matriz de «Preparar el pull request», la de la línea de comando y la de la firma. La tanda vale sólo si el marcador
 * es de la misma historia (la misma ruta real); con el de otra, `{ batch: null, otraHistoria: true }`. Una ejecución sin
 * tandas da igual su repo (`codeRepo`): es la copia con el código de la historia. Sin `repoPath` o
 * sin `baseSha` no hay lista (`changed: null`): la matriz mide todas las tandas y lo dice.
 */
function opcionesDeTandaDelMarcador(marker, storyPath) {
  if (!marker || !storyPath) return { batch: null };
  const real = require(path.join(__dirname, 'lib', 'companion-repos.js')).real;
  const suRepo = typeof marker.repoPath === 'string' && marker.repoPath ? marker.repoPath : null;
  const suya = typeof marker.storyPath === 'string' && marker.storyPath
    ? (path.isAbsolute(marker.storyPath) ? marker.storyPath : path.resolve(suRepo || process.cwd(), marker.storyPath))
    : null;
  if (!suya || real(suya) !== real(path.resolve(storyPath))) return { batch: null, ...(marker.batch ? { otraHistoria: true } : {}) };
  if (!marker.batch) return { batch: null, ...(suRepo ? { codeRepo: suRepo } : {}) };
  const changed = suRepo && marker.baseSha
    ? sinLoQueTrajoMain(suRepo, require(path.join(__dirname, 'lib', 'ui-signal.js')).changedFiles(suRepo, marker.baseSha))
    : null;
  return { batch: String(marker.batch), changed, codeRepo: suRepo, deLaCorrida: true };
}

/**
 * Lo que cambió la corrida desde su arranque, sin lo que trajo main: queda un archivo que difiere también del punto en
 * común de ahora con main. Uno que trajo main y la corrida no tocó no devuelve los criterios de otra tanda. Sin main
 * para calcularlo, o si git no contesta, la lista queda como vino.
 */
function sinLoQueTrajoMain(repo, changed) {
  if (!Array.isArray(changed) || !changed.length) return changed;
  const punto = require(path.join(__dirname, 'lib', 'frozen-tree.js')).puntoComunConMain(repo);
  if (!punto.sha) return changed;
  const desdeMain = require(path.join(__dirname, 'lib', 'ui-signal.js')).changedFiles(repo, punto.sha);
  if (!Array.isArray(desdeMain)) return changed;
  const propios = new Set(desdeMain);
  return changed.filter((f) => propios.has(f));
}

// `acEsDeAccion` se exporta para poder testear la heurística de DODRT-C8 como función PURA
// (mismo criterio que lib/atdd-order.js): sus falsos positivos se miden con texto de ACs
// reales, no armando un workspace entero.
module.exports = { isCodeFile, compute, codigoQueCarganLasPruebas, parseNotVerifiable, debtCoverage, acsDeLaCelda, renderMd, opcionesDeTandaDelMarcador, storyIdFrom, discoverRepoRoot, acEsDeAccion, parseExencionC8, avisoFirmasDescartadas, esDePantalla, VISUAL_EVIDENCE_FROM, SIMULATED_SERVER_FROM, readSmokeLedger, defaultGatesLog, textoDeMedida, lineasDeMedida, storyIdDelResultado, baseComunConElClon };

if (require.main === module) {
  main();
}
