#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
// ── red de arranque (8.159): un error que se le escapa a este freno (una pieza que falta, un módulo roto) no deja pasar
// callado. Queda en hook-errors.log, que el aviso de arranque de la sesión cuenta, y se le dice a la persona. Frenar o
// pasar no cambia: la salida 1 de antes también dejaba pasar, y un 2 ya decidido se respeta. Usa sólo módulos de Node,
// porque la pieza que falta puede ser cualquiera del arnés. El mismo texto en cada freno (hook-boot-net.test.js).
if (require.main === module) {
  process.on('uncaughtException', (e) => {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const nombre = path.basename(__filename);
    const frena = process.exitCode === 2;
    const que = String((e && e.message) || e).split('\n')[0].replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').slice(0, 300);
    try {
      // la carpeta del estado la decide el arnés (tycon-home.js, buscado hacia arriba desde este guion); sin él no se anota
      // y queda el aviso. Nunca se crea: que exista la casa propia cambia qué estado usa la máquina
      let dir = null;
      try {
        for (let d = __dirname, i = 0; i < 6 && !dir; i++, d = path.dirname(d)) {
          const lib = path.join(d, 'scripts', 'setup', 'harness', 'tycon-home.js');
          if (fs.existsSync(lib)) dir = require(lib).stateDir(os.homedir());
        }
      } catch (_) { dir = null; }
      if (dir && fs.existsSync(dir)) {
        fs.appendFileSync(path.join(dir, 'hook-errors.log'),
          `[${new Date().toISOString()}] ${nombre} ${frena ? 'FAILED CLOSED' : 'FAILED OPEN'}: se cayó sin revisar (${que})\n`);
      }
    } catch (_) { /* sin dónde anotarlo, queda el aviso */ }
    const aviso = `⚠️ TYCON ${nombre} se cayó y ${frena ? 'frenó' : 'dejó pasar sin revisar'}: ${que}. `
      + 'Reparalo: /tycon-harness dice si el arnés quedó bien instalado.';
    const escribio = (process.stdout.bytesWritten || 0) + (process.stdout.writableLength || 0) > 0;
    try { if (!frena && !escribio) fs.writeSync(1, `${JSON.stringify({ systemMessage: aviso })}\n`); } catch (_) { /* queda la salida de errores */ }
    try { fs.writeSync(2, `${aviso}\n`); } catch (_) { /* no hay otro canal */ }
    process.exit(frena ? 2 : 0);
  });
}
// ── fin de la red de arranque
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
// retro-pending.js — "push a main sin retrospectiva"
//
// POR QUÉ EXISTE: un único disparador de la retrospectiva —un paso al FINAL del skill de merge— depende de que el agente
// se acuerde. Falla de dos formas: (1) merges a main fuera del skill, sin rastro; (2) sesiones que mergean 2+ repos y
// lanzan el capturer para uno solo. El aviso de staleness sólo grita a los 7 días.
//
// QUÉ HACE (un script, tres eventos — el modo se deduce del payload o se fuerza con --mode):
//   record (PostToolUse Bash): un `git push` que toca main/master en un repo bajo el arnés deja
//           constancia en ~/.tycon/state/retro-pending.jsonl {ts, sessionId, repoPath, sha}.
//   gate   (Stop): cada merge anotado tiene que tener SU ARCHIVO de métricas (repo + merge_commit, el
//           mismo criterio de «cubierto» que el aviso) → si alguno no lo tiene, bloquea el cierre del
//           turno con el comando del latido (scripts/metrics/retro-heartbeat.js, un segundo, sin modelo).
//           Reclama los merges de ESTA sesión y también los de OTRA sesión que estén en el
//           repo/workspace del cwd y ya tengan cierta antigüedad (TYCON_RETRO_GATE_FOREIGN_MIN_AGE_MIN,
//           30 min) — sin eso, un merge que la sesión dueña no cerró sólo lo reclamaría el aviso de
//           arranque, que se puede ignorar. Los ajenos se agrupan por repo. Tope 3
//           bloqueos seguidos (después deja pasar avisando). Corta sólo lo que la sesión puede saldar:
//           sus merges y los ajenos del mismo repo donde trabaja, si el latido los puede pagar desde ahí
//           (la carpeta sigue siendo un repo y conoce el commit). Un ajeno de un repo del workspace, o uno
//           que ningún latido paga, se le muestra a la persona una vez, con su comando, y no corta.
//           Límite: el alcance sigue siendo el repo o workspace del cwd por ruta, así que un ajeno anotado en
//           una copia hermana del mismo repo (otro worktree) ni corta ni se avisa, como antes.
//   notice (SessionStart): lista los merges anotados que NINGUNA retrospectiva cubrió todavía,
//           con el comando para lanzarla — pero SOLO los del repo/workspace de la sesión (el cwd).
//           Los de OTROS proyectos no se juzgan al arrancar: se reclaman al abrir sesión en su propio
//           repo. Un aviso global convertiría cualquier sesión en la mula de carga de todos los proyectos.
//           Tiene un tope total (TYCON_RETRO_NOTICE_MS, 3 s) y no le pregunta a la plataforma: lo que no
//           llega a mirar lo reclama el cierre del turno, y lo dice en una línea.
//           Una sesión nueva ve la foto de la mirada anterior en su carpeta, con su edad, y la de ahora se mira de
//           fondo para el arranque siguiente (sección «el aviso de arranque con foto»).
//           Escape hatch: TYCON_RETRO_PENDING_SCOPE=all restaura el listado global con instrucción.
//           El backstop de "nadie abre sesión en ese repo" es retro-staleness-notice.js.
// LÍMITES DECLARADOS de la atribución. No se arreglan a propósito: los tres viven en el regex del `cd` de la lib
// COMPARTIDA con session-collision-guard.js, y tocarlo cambia lo que ese freno BLOQUEA — otra pieza, otra medición
// y otros casos. Los tres caen en la conducta de siempre (atribuir al repo de la sesión), que para el freno es su
// lado seguro y acá es una entrada contra el repo equivocado.
//   · `cd X 2>/dev/null && git push origin main` — el regex del `cd` exige que la sentencia termine
//     en el argumento, así que la redirección lo esconde y el `cd` no se sigue.
//   · `pushd X && git push origin main && popd` — `pushd` no se entiende como un cambio de
//     directorio (tampoco `popd`).
//   · `cd $HOME/X && …` — `HOME` se trata como una variable que el comando no define (`~` sí se
//     expande), así que sale "no pude resolver": no anota nada y lo dice. Ruidoso, no falso.
// Y lo que NO se ve: un push dentro de un heredoc que no alimenta a un shell (`python3 - <<EOF` que lanza el push por
// dentro). Un `bash -c "…"` (o `sh`, `zsh`) sí se lee: lo citado ahí es un comando. Ese cuerpo se quita ANTES de analizar —es texto, no comandos: un `node - <<EOF` con un
// string con forma de push dispararía el aviso de "no pude resolver" sin que hubiera ningún push—; el
// de un `bash <<EOF` se conserva y su push se anota. Lo demás lo cubre retro-staleness-notice.js, por días.
// "Cubierto" es MECÁNICO: el capturer escribe en el .dashboard del arnés (en la casa propia, ~/.tycon/state/dashboard), metrics-*.json
// `repo` + `merge_commit`; una entry pendiente se da por cubierta cuando existe un JSON con ese repo
// y ese commit (prefijo). Límite honesto: un push hecho desde una terminal sin Claude/Codex no pasa
// por este hook — ese caso lo cubre retro-staleness-notice.js (por días).
// 🔴 EL BUCLE DE LA RETRO: la retrospectiva escribe sus conclusiones en archivos (.dashboard/metrics-*.json,
// guides/guide-update-proposals.md) que también hay que subir a main — y ese push volvería a exigir OTRA retrospectiva,
// que escribiría, que habría que subir. Dos cortes:
//   · Un push cuyos commits nuevos son TODOS salida de una retrospectiva no pide otra. Criterio
//     ANGOSTO a propósito: se lee el rango origin/<main>@{1}..origin/<main> —el reflog del
//     remote-tracking ref, que el propio push acaba de mover— y TODOS los mensajes tienen que
//     empezar con `chore(retro` (así se titulan los commits de salida de la retro). Basta UNO que no lo
//     sea para registrar como siempre: este hook existe porque un agente puede decidir que un cambio
//     «sólo de docs» no necesita retro — eximir «todo push sin merge» reabriría ese agujero, y en el repo
//     del arnés casi todo va directo a main sin merge. Si no se puede saber qué trajo el push (sin
//     `origin/<main>`, reflog apagado, rango vacío o ilegible) se registra: la duda va hacia más control,
//     nunca hacia menos. Un clon fresco SÍ se resuelve: cada entrada del reflog guarda el valor viejo, así
//     que tras el primer push `@{1}` es donde estaba el remoto. Límites declarados: es una convención de
//     mensaje (un commit titulado `chore(retro` a mano la esquiva — el mismo precio que `[skip ci]`)
//     y no aplica al modo PR (ahí el merge lo hace ADO y acá no hay rango que leer).
//   · "Cubierto" mira también el .dashboard/ del REPO DEL PUSH (entry.repoPath), no sólo el del
//     checkout donde vive el hook: una retro corrida desde un clon descartable deja su métrica en el
//     .dashboard/ DEL CLON, y el control no la vería hasta que el checkout compartido bajara main.
// 🔴 LA RETRO QUE NO APORTA NADA: un fix de 18 líneas en un test produce una retrospectiva completa —~5 min de agente y
// un commit `chore(retro` más— con 5 de sus 8 métricas en null «sin story»: las métricas son del pipeline de una
// story, y un push ad-hoc no tiene pipeline. Medido sobre 30 días y 20 repos: de 1812 commits en la línea de main,
// 346 tocaron SÓLO tests/docs/.dashboard/.engram sin cerrar story (285 en el arnés, que va directo a main).
// Exención MECÁNICA por los ARCHIVOS del push (nunca por el texto del mensaje: una etiqueta se esquiva):
// exento si TODO lo que trajo el push vive bajo un directorio `tests/` o `__tests__/`, es `.md`, o está en
// `.dashboard/` o `.engram/` — y NUNCA si el push cierra una story: trae algo bajo `.advisors/` (evidencia
// de pipeline-runs / dod-runtime) o cambia un `status:` en un `.md`. Un push cuyos commits son todos
// `chore(retro` también queda exento (sin entrada). La exención DEJA CONSTANCIA: entrada en el ledger
// con `exento: 'solo-tests-docs'` y los archivos que la justifican; el gate no la reclama, y el aviso de
// arranque CUENTA exentos vs con retro (`--report` para el detalle) — una exención que no se cuenta es un
// apagado silencioso. Sin rango legible (sin reflog, modo PR, rango vacío, `git` que falló) NO hay exención:
// la duda va hacia más control. Límites declarados: un `foo.test.js` suelto fuera de `tests/` no exime
// (hacia más control) y un `status:` dentro de un bloque de código de un `.md` tampoco. Casos:
// 14-retro-pending.json (`exento-…`, `registra-push-MIXTO-test-mas-js…`, `registra-push-que-cierra-story…`).
// La regla dura no se toca: un merge de story pide su retrospectiva, por repo, siempre.
// 🔴 EL GATE EXIGE EL ARCHIVO, NO EL AGENTE: un merge se paga con su archivo de métricas, no con un
// tycon-retrospective-capturer lanzado. Lanzar el agente por cada merge es caro (medido en 30 días: 4,9 min y 135 k
// tokens de mediana por lanzamiento; 119 archivos de métricas de los que 63 no tenían story) y cuatro de las seis
// métricas del contrato ya las publican otras piezas. Aguas abajo el archivo tiene dos consumidores:
// `first_pass_ratio` del nocturno SDLC y este mismo hook. Por eso el paso 10b corre retro-heartbeat.js, que escribe
// el archivo en un segundo; el agente queda a pedido («retro con modelo»). Un agente lanzado NO paga la deuda, la paga
// el archivo — si el agente no lo escribió, el gate bloquea igual. El ledger advisor-runs/ no es insumo de este hook
// (on-advisor-run.js sigue escribiendo retro_repo/retro_sha, pero acá no se lee): lo que importa se exige al cerrar,
// no se recuerda.
// 🔴 QUIÉN ES EL ARNÉS: LO DICE EL REMOTO, NO LA CARPETA. Los repos del arnés deben retrospectiva como cualquier
// producto: trabajan por historia, pipeline y pedido. Se anotan aunque no tengan `.tycon/` ni `.advisors/` (el público
// no los tiene), y para eso hay que reconocerlos. Decidirlo mirando si algún segmento de la RUTA se llama
// `agent-skills` o el arnés haría que el mismo push se tratara distinto según desde qué carpeta se hace: un clon
// descartable del arnés (`…/scratchpad/tcg`, que es como se trabaja cuando hay otra sesión viva en el checkout) y el
// checkout principal tienen que anotarse igual. Por eso decide el `origin` del repo del push, comparado como (org,
// proyecto, repo) de Azure en cualquiera de sus formas de URL (dev.azure.com, *.visualstudio.com, ssh; con cualquier
// usuario adelante) o como (org, repo) de GitHub. Un `origin` que es una ruta local —el clon de un checkout— se sigue
// hasta el repo de verdad, con tope de saltos. Sólo un repo reconocido por su `origin` se salta la condición de
// `.tycon/` o `.advisors/`: la lib decide por el nombre de la carpeta cuando no hay `origin` que leer, y una carpeta
// con ese nombre puede ser un repo suelto, que no debe retrospectiva. Un remoto que no se sabe leer no es el arnés:
// se juzga como cualquier repo. Límite declarado: mira `origin` aunque el push nombre otro remoto (igual que el resto
// del hook, que lee `origin/<main>`). El criterio vive en UN lugar, scripts/lib/harness-repo.js. Casos:
// 14-retro-pending.json (`registra-clon-del-arnes-…`, `registra-repo-de-producto-debajo-…`),
// scripts/tests/retro-pending-harness-repos.test.js y scripts/tests/harness-repo.test.sh.
// 🔴 LOS REPOS DE LABORATORIO. Una sesión puede armar un repo de juguete en su carpeta de trabajo temporal
// (`/private/tmp/…/scratchpad/…`, con `.tycon/` y `origin` a un repo de PRUEBA en GitHub) para probar una story y
// empujar a main varias veces; el cierre del turno quedaría frenado por «merges sin retrospectiva» que ninguna
// retrospectiva tiene sentido escribir. Por eso un push a main desde un repo de laboratorio NO se anota, y SE DICE
// (stderr, exit 2, con el comando del latido por si era de verdad); el freno y el aviso de arranque tampoco reclaman
// las entradas viejas de un repo que sigue en pie y es de laboratorio. Un repo es de laboratorio si cumple LAS DOS:
//   1. vive en una carpeta temporal: la del sistema (`os.tmpdir()`, TMPDIR/TEMP/TMP) o las de siempre de un Unix
//      (`/tmp`, `/var/tmp`, `/var/folders`, y sus `/private/…` en Mac) — ahí van también las carpetas de trabajo de las
//      sesiones. Nunca el HOME ni algo que lo contenga, aunque una variable lo nombre. `TYCON_RETRO_LAB_DIRS` (carpetas
//      separadas por el separador de rutas del sistema) REEMPLAZA esa lista; puesta y vacía, no hay ninguna (las suites
//      que arman sus repos en el temporal la usan para medirlos como repos de verdad);
//   2. y su `origin` no lleva a un repo de verdad: no tiene `origin`; o lo tiene, pero ninguna copia de trabajo
//      FUERA de las carpetas temporales, bajo la raíz de repos (scripts/lib/repos-root.js), tiene ese mismo remoto.
// Lo que NO es laboratorio aunque viva en el temporal — el cuidado de la regla: el clon descartable de un repo de
// verdad. Si su `origin` es una ruta, se sigue (harness-repo.js) y basta que la cadena salga de las temporales; si es
// un remoto, basta que haya una copia de trabajo de ese mismo remoto bajo la raíz de repos. Y la duda va hacia más
// control: sin raíz de repos, sin repos-root.js al lado (una copia suelta de este archivo), con un remoto que no se
// sabe leer o con una cadena de clones que pasa el tope, se anota como siempre. Límites declarados: un repo de verdad
// que sólo existe en el temporal (sin copia de trabajo afuera) cuenta como laboratorio, y por eso se dice en cada push;
// la cuenta de `--report` no separa las entradas viejas de laboratorio. Casos: 14-retro-pending.json
// (`quiet-…-laboratorio…`, `registra-clon-descartable-…`, `deja-parar-…-laboratorio`).
// Off: TYCON_RETRO_PENDING=0. Fail-open total: nunca rompe un push, un stop ni un arranque.
const fs = require('fs');
const os = require('os');
const path = require('path');
// La carpeta del estado la sabe scripts/setup/harness/tycon-home.js. Se carga SI ESTÁ, por su ruta: este
// archivo viaja suelto (al banco, a laboratorios de pruebas); ahí vale la ruta de siempre, que es la misma (T5 de
// scripts/tests/tycon-home.test.js). Si está y no carga, tira.
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();
const { execFileSync } = require('child_process');
const { gitOrThrow, IDIOMA_DE_GIT } = require(path.join(__dirname, '..', 'lib', 'clean-git-env.js'));
// La regla de rutas del pipeline, si está: este archivo viaja suelto, y sin ella el evento y el registro quedan como
// vienen y «adentro» se compara con path.relative, como antes de usarla. Sólo la pieza que falta lleva a eso: un módulo
// que falta adentro de ella, u otra falla, sigue saliendo. Se carga acá, fuera de todo try: una regla presente pero rota
// se cae al cargar y lo dice la red de arranque, en vez de dejar el evento vacío en el try de quien la usa.
const formasDeRuta = (() => {
  try { return { ...require('../../skills/tycon-pipeline/scripts/lib/path-resolver.js'), ...require('../../skills/tycon-pipeline/scripts/lib/path-shape.js') }; } catch (e) {
    if (!e || e.code !== 'MODULE_NOT_FOUND' || !/path-(?:resolver|shape)\.js/.test(String(e.message).split('\n')[0])) throw e;
    return null;
  }
})();
const nativeEvent = (evento) => (formasDeRuta ? formasDeRuta.nativeEvent(evento) : evento);
const nativeRecord = (registro) => (formasDeRuta ? formasDeRuta.nativeRecord(registro) : registro);
// una ruta escrita adentro del comando, con la `~` de la persona (la terminal la expande, `path` no): en Windows llega
// como la escribe el bash de Git (`/c/repo`, `/tmp/args.json`)
function rutaEscrita(p) {
  const r = String(p).replace(/^~(?=$|[\\/])/, os.homedir());
  return formasDeRuta ? formasDeRuta.montajeDeGitBash(r) || formasDeRuta.nativePath(r) : r;
}
// sin la regla, como en main: sin mayúsculas en Mac y Windows, con corte en el separador
function isInside(p, root) {
  if (formasDeRuta) return formasDeRuta.isInside(p, root);
  if (!p || !root) return false;
  const caja = (x) => (process.platform === 'win32' || process.platform === 'darwin' ? String(x).toLowerCase() : String(x));
  const a = caja(p);
  const b = caja(root);
  return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
}
// Lector COMPARTIDO de `az repos pr`: un regex propio que sólo entienda `--target-branch main` no
// registraría un merge por PR con la forma corta `-t main`, y no habría retrospectiva — en silencio.
// Se copia al sandbox del banco junto con el hook (setups).
// sin el lector de az (falta su conector o no carga) sigue con lo neutro: no ve los pedidos de az, y el resto anda
const az = (() => {
  try { return require(path.join(__dirname, '..', 'lib', 'command-readers.js')).lectorDe('az'); } catch (_) {
    return { ...require(path.join(__dirname, '..', 'lib', 'command-tokens.js')), pareceAzPr: () => false, verboDePr: () => null };
  }
})();
// Resolutor COMPARTIDO de "a qué repo apunta este git".
// El repo se calcula con el `cd` y el `-C` del propio comando, no con el cwd de la SESIÓN: con el cwd,
// `cd ~/.tycon/harness && git push origin main` se anotaría contra el repo de la sesión con la sha
// `origin/main` STALE de ese otro checkout, la exclusión de los repos del arnés (unas líneas más abajo) nunca
// se activaría y quedaría un pendiente que ninguna retrospectiva puede cerrar, reclamado en cada sesión de
// un repo del equipo para siempre. El criterio es el de session-collision-guard.js ("el repo DESTINO
// del comando, no el de la sesión") y vive en scripts/lib/git-target.js.
// Casos: 14-retro-pending.json (los cinco últimos de "registra").
const destinoGit = require(path.join(__dirname, '..', 'lib', 'git-target.js'));
const GIT_PUSH = destinoGit.regexDeGit(destinoGit.VERBOS_QUE_PUBLICAN);
// Quién es un repo DEL arnés: lo dice el remoto `origin`, no la carpeta. Criterio ÚNICO,
// compartido con unpushed-work-notice.js y con el portón de carril de agent-skills. Se copia al sandbox del banco junto con el hook (setups).
const { juzgarRepo, identidadRemoto, resolverRemoto, mismaIdentidad } = require(path.join(__dirname, '..', 'lib', 'harness-repo.js'));
// el tope de cierres seguidos (lib/stop-cap.js); sin la pieza (una copia parcial del freno), retiene como antes de tenerlo
const tope = (() => { try { return require(path.join(__dirname, '..', 'lib', 'stop-cap.js')); } catch (_) { return { otraVuelta: () => ({ retener: true, vuelta: 0 }), soltar: () => {} }; } })();
// El cuerpo de un heredoc que NO va a un shell es TEXTO, no comandos. Caso: un `node - <<'EOF'` cuyo cuerpo trae, dentro de un
// string, `cd ${dir} && … && git push -q origin main`. El recorrido por sentencias corta por `&&` sin mirar dónde
// está, así que vería un `cd` a una variable que nadie define seguido de un `git push … main`: aviso de «no pude
// resolver a qué repo fue ese push» + exit 2, sin que haya ningún push. Los heredocs que sólo MENCIONAN un push
// callan porque su texto no EMPIEZA una sentencia con `git`; éste sí. Por eso el cuerpo se quita
// antes de analizar — salvo cuando el heredoc alimenta a un shell (`bash <<EOF`, `cat <<EOF | sh`): ahí el cuerpo
// SON comandos y un push de verdad se sigue viendo.
const { sinHeredocs } = require(path.join(__dirname, '..', 'lib', 'shell-parse.js'));

/** El comando con lo que está ENTRE COMILLAS tapado (mismo largo, para no mover nada de lugar).
 *  Distingue un git de verdad de un git MENCIONADO: `grep -rn "git push origin main" docs/` habla
 *  de un push, no lo hace. */
function sinLoCitado(texto) {
  return String(texto).replace(/"[^"]*"|'[^']*'/g, (m) => ' '.repeat(m.length));
}

const STATE_DIR = path.join(stateDirOf(os.homedir()));
const LEDGER = path.join(STATE_DIR, 'retro-pending.jsonl');
// de qué árbol se leen los .dashboard que escribe el nocturno: lo decide tycon-home.js (el clon que se
// mantiene); si este archivo viaja suelto, este árbol
const MAINTAINED_TREE = (() => {
  const own = path.resolve(__dirname, '..', '..');
  const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js');
  return fs.existsSync(lib) ? require(lib).maintainedDir(os.homedir(), own) : own;
})();
const DASHBOARD_DIR = MAINTAINED_TREE ? path.join(MAINTAINED_TREE, '.dashboard') : null;
// y donde escribe el latido en esta máquina según tycon-home.js: en una instalación bajada sin clon
// declarado es ~/.tycon/state/dashboard — si no se mira ahí, el latido que este aviso pide correr nunca lo apaga
const MACHINE_DASHBOARD_DIRS = (() => {
  // el latido escribe donde dice scripts/lib/night-data.js: la carpeta de estado de la máquina (nunca un clon); lo
  // de antes quedó en la carpeta de la historia (los ya versionados del clon de mantenimiento no se mudan), y se
  // miran las dos. Sin esa biblioteca al lado, la ruta de tycon-home.js.
  // (si la biblioteca ESTÁ y no carga, tira: no se vuelve callado a la otra ruta; si no pudo saber, lo avisa ella)
  { const lib = path.join(__dirname, '..', 'lib', 'night-data.js'); if (fs.existsSync(lib)) { const d = require(lib).machineDashboardDirs(path.resolve(__dirname, '..', '..')); if (d.length) return d; } }
  try { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); const TH = require(lib); return typeof TH.dashboardDir === 'function' ? [TH.dashboardDir(os.homedir(), MAINTAINED_TREE || path.resolve(__dirname, '..', '..'))].filter(Boolean) : []; } catch { return []; }
})();
const MAX_BLOCKS = 3;
// Una rama escrita como referencia completa (`refs/heads/main`) es la misma rama: se compara por su nombre corto.
const ramaCorta = (r) => String(r || '').replace(/^refs\/heads\//, '');
const esPrincipal = (r) => /^(main|master)$/.test(ramaCorta(r));
const LATIDO = path.resolve(__dirname, '..', 'metrics', 'retro-heartbeat.js');

function readJsonl(file) {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return nativeRecord(JSON.parse(l)); } catch { return null; } }).filter(Boolean); }
  catch { return []; }
}
// Memo por proceso: el aviso de arranque resuelve las mismas rutas cientos de veces
// (cada entrada del ledger × cada metrics-*.json con `repo` absoluto). Una corrida del hook es corta
// y no crea ni mueve directorios entre dos llamadas, así que la respuesta no cambia adentro de ella.
const realMemo = new Map();
function real(p) {
  const k = String(p);
  if (realMemo.has(k)) return realMemo.get(k);
  let r;
  try { r = fs.realpathSync(p); } catch { r = k; }
  realMemo.set(k, r);
  return r;
}
function sessionIdOf(event) {
  return event.session_id || process.env.CLAUDE_CODE_SESSION_ID || process.env.TYCON_SESSION_ID || process.env.CODEX_SESSION_ID || '_nosession';
}
function git(cwd, args) {
  try { return gitOrThrow(String(cwd), args, { timeout: 3000, maxBuffer: 1024 * 1024 }).trim(); }
  catch { return ''; }
}
// Igual que `git`, pero "falló" es null y no '' — para las preguntas donde un vacío significa "exento"
// y un fallo tiene que significar "no sé" (o sea, registrar): un `git log` que revienta por tamaño o por
// tiempo no puede leerse como "no cambió ningún status".
function gitOrNull(cwd, args) {
  try { return gitOrThrow(String(cwd), args, { timeout: 5000, maxBuffer: 16 * 1024 * 1024 }).trim(); }
  catch { return null; }
}
// La sha de la rama que va a mergear un pedido, o null. Primero la del remoto: el pedido mergea lo que hay allá, y la rama
// local la comparten todas las copias del repo, así que puede estar atrasada. Se le pregunta a `origin` mismo, porque su
// referencia en la copia sólo se mueve al traer: una copia que no trajo la rama anotaba una punta vieja. Si la punta de
// allá no está en la copia, se trae esa rama, para que el latido la encuentre. Sin respuesta del remoto, la referencia
// local. Límite: un push que no mueve la referencia de `origin` (a una URL escrita a mano, a otro remoto) deja esa
// referencia atrás: se anota la sha vieja, o nada si esa sha ya estaba anotada.
// Se pregunta una vez por proceso: la busca `clonEnLaMaquina` y la vuelve a pedir quien anota, y puede ser red.
const puntas = new Map();
function puntaDeLaRama(root, rama) {
  const corta = ramaCorta(rama);
  const clave = `${root}|${corta}`;
  if (!puntas.has(clave)) puntas.set(clave, puntaDelRemoto(root, corta) || git(root, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${corta}`]) || git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${corta}`]) || null);
  return puntas.get(clave);
}
// Lo que contesta `origin` por esa rama, o null. SIEMPRE sin interacción y con tope corto: corre después de abrir el
// pedido, y una clave que nadie puede tipear acá no tiene que colgar la herramienta (mismo cuidado que public-push-guard.js).
// TYCON_RETRO_ASK_REMOTE=0 la apaga (las pruebas y el banco: sus repos de juguete no tienen un remoto que conteste).
const REMOTO_MS = 5000;
function puntaDelRemoto(root, corta) {
  if (process.env.TYCON_RETRO_ASK_REMOTE === '0') return null;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'GIT_ASKPASS' && k !== 'SSH_ASKPASS'));
  const ssh = env.GIT_SSH_COMMAND || git(root, ['config', '--get', 'core.sshCommand']) || (env.GIT_SSH ? `"${env.GIT_SSH}"` : 'ssh');
  Object.assign(env, IDIOMA_DE_GIT, { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never',
    GIT_SSH_COMMAND: `${ssh} ${/plink/i.test(ssh) ? '-batch' : '-oBatchMode=yes -oConnectTimeout=5'}` });
  const preguntar = (args) => {
    try { return gitOrThrow(String(root), ['-c', 'core.askPass=', ...args], { timeout: REMOTO_MS, maxBuffer: 1024 * 1024, env }).trim(); }
    catch { return null; }
  };
  const ref = `refs/heads/${corta}`;
  const linea = String(preguntar(['ls-remote', 'origin', ref]) || '').split('\n').map((l) => l.split('\t')).find((p) => p.length === 2 && p[1].trim() === ref);
  const sha = linea && /^[0-9a-f]{40,64}$/.test(linea[0].trim()) ? linea[0].trim() : null;
  if (!sha) return null;
  if (gitOrNull(root, ['cat-file', '-e', `${sha}^{commit}`]) === null) preguntar(['fetch', '--quiet', '--no-tags', 'origin', `+${ref}:refs/remotes/origin/${corta}`]);
  return sha;
}
// La punta de la rama en la que está la carpeta, para el pedido que no nombra su rama; null con HEAD suelto.
function puntaDeLaRamaActual(root) {
  const rama = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  return rama && rama !== 'HEAD' ? puntaDeLaRama(root, rama) : null;
}
// La carpeta principal del repo de `root` (la que tiene `.git` como directorio), o null si el repo no tiene una, como un submódulo.
function carpetaPrincipal(root) {
  const salida = git(root, ['rev-parse', '--git-common-dir']);
  if (!salida) return null;
  const common = path.resolve(root, salida);
  return path.basename(common) === '.git' ? path.dirname(common) : null;
}
// La carpeta desde la que se puede pagar una entrada: la copia, o la principal si la copia ya no es un repo y la principal
// sí. Sin ninguna de las dos, la ruta anotada: la entrada se sigue reclamando igual. La raíz tiene que ser la carpeta misma:
// los restos de una copia adentro de otro repo le contestan a git con la raíz de ese otro. Se calcula una vez por proceso:
// corre por cada entrada pendiente, en cada cierre de turno.
const vigentes = new Map();
// La raíz de cada carpeta se pregunta una vez por proceso: el registro nombra muchas veces las mismas copias. Un «no
// contestó» no se guarda, porque puede ser el tope de tiempo: la entrada siguiente vuelve a preguntar.
const raices = new Map();
const esRaiz = (d) => {
  if (!raices.has(d)) {
    const r = raizGit(d);
    if (!r) return false;
    raices.set(d, r);
  }
  return real(raices.get(d)) === real(d);
};
// El repo de una entrada, sea cual sea la copia desde donde se anotó: su carpeta principal, o la suya.
function identidadDeRepo(e) {
  return real(e.principal || e.repoPath);
}
function carpetaVigente(e) {
  const clave = `${e.repoPath}|${e.principal || ''}|${e.sha}`;
  if (!vigentes.has(clave)) {
    let dir = e.repoPath;
    if (e.principal) dir = !esRaiz(e.repoPath) && esRaiz(e.principal) ? e.principal : e.repoPath;
    else if (!esRaiz(e.repoPath)) dir = principalPorNombre(e) || e.repoPath;
    vigentes.set(clave, dir);
  }
  return vigentes.get(clave);
}
// La carpeta principal de una entrada que no la anotó (anterior al campo `principal`) y cuya copia ya no es un repo: el
// hermano con el nombre sin el sufijo de copia (`--slot-N`, `--wt-…`, `--merge`). Vale sólo si es un repo y tiene el
// commit de la entrada: un nombre parecido no alcanza.
const SUFIJO_DE_COPIA = /--(merge|wt-[^\\/]*|slot-\d+)$/;
function principalPorNombre(e) {
  const ruta = String(e.repoPath || '');
  const base = path.basename(ruta);
  if (!SUFIJO_DE_COPIA.test(base)) return null;
  const hermano = path.join(path.dirname(ruta), base.replace(SUFIJO_DE_COPIA, ''));
  return esRaiz(hermano) && gitOrNull(hermano, ['cat-file', '-e', `${e.sha}^{commit}`]) !== null ? hermano : null;
}

// ── las correcciones de una entrada ──────────────────────────────────────────────────────────────
// Una entrada que anotó el commit equivocado (un pedido abierto con la rama de origen vieja en esta copia) no se borra:
// una persona dice cuál era el commit de verdad, con su motivo, y queda anotado quién y cuándo. Desde ahí la entrada
// pide la retrospectiva del commit real. La corrección es otro renglón del mismo registro, sin `repoPath` ni `sha`: los
// lectores que no la conocen (el comando de la skill de merge, `--report`) la saltean.
function correcciones(lineas) {
  const porEntrada = new Map();
  for (const c of lineas) if (c && c.tipo === 'correccion' && c.entrada && c.real) porEntrada.set(`${c.entrada.repo}@${c.entrada.sha}`, c);
  return porEntrada;
}
// Lo que se supo de cada pedido (`tipo: 'pedido'`, ver «LOS PEDIDOS ABIERTOS»): el último renglón por entrada.
function estadosDePedido(lineas) {
  const porEntrada = new Map();
  for (const c of lineas) if (c && c.tipo === 'pedido' && c.entrada && c.estado) porEntrada.set(`${c.entrada.repo}@${c.entrada.sha}`, c);
  return porEntrada;
}
// Las entradas del registro con su corrección aplicada (la última, si hubo más de una) y, si no la tienen, con lo que se
// supo de su pedido: `entro` reclama el commit que el pedido dejó en main; `abandonado` cierra la entrada.
function entradasCorregidas() {
  const lineas = readJsonl(LEDGER);
  const porEntrada = correcciones(lineas);
  const pedidos = estadosDePedido(lineas);
  return lineas.filter((e) => e && e.repoPath && e.sha).map((e) => {
    const c = porEntrada.get(`${e.repoPath}@${e.sha}`);
    const p = !c && e.pr ? pedidos.get(`${e.repoPath}@${e.sha}`) : null;
    if (p && p.estado === 'entro' && p.merge) return { ...e, sha: p.merge, estado: 'entro', pedidoDe: e.sha,
      ...(p.exento ? { exento: p.exento, motivo: p.motivo, archivos: p.archivos || [] } : {}) };
    if (p && p.estado === 'abandonado') return { ...e, estado: 'abandonado', motivoDeCierre: p.motivo };
    if (!c) return e;
    // la carpeta desde donde se corrigió hace de principal de una entrada que no tenía una
    const principal = e.principal || (c.carpeta && real(c.carpeta) !== real(e.repoPath) ? c.carpeta : undefined);
    // una corrección la hizo una persona: manda sobre lo que se supo del pedido (la entrada deja de esperar)
    return { ...e, sha: c.real, estado: undefined, ...(principal ? { principal } : {}), corregida: { de: e.sha, motivo: c.motivo, quien: c.quien, ts: c.ts } };
  });
}

// ¿El commit de la entrada ya estaba en la rama destino antes de abrir el pedido? Pasa cuando la copia tenía la rama de
// origen atrasada: el pedido anotó un commit viejo, que ninguna retrospectiva de este merge va a cubrir. Sólo se avisa;
// lo corrige una persona. Sólo para pedidos (un push a main anota lo que acaba de subir) y sólo si se puede leer en git.
const RE_PEDIDO = /\bpr\s+(create|new)\b|change-request/;
// ¿La entrada es de un pedido? Lo dice `entrega`, que se decide al anotar con el comando entero: `cmd` va cortado, y un
// comando largo (`cat <archivo>;` y después el que abre el pedido) pierde el pedido en el corte. Las entradas anotadas antes de
// `entrega` se juzgan por su `cmd`. (No es `tipo`: ése distingue los renglones que no son entradas.)
const esPedido = (e) => e.entrega === 'pedido' || RE_PEDIDO.test(String(e.cmd || ''));
function yaEstabaEnMain(e) {
  // una entrada que entró reclama el commit que el pedido dejó en main: estar en main es lo esperado
  if (e.corregida || e.estado === 'entro' || !esPedido(e)) return false;
  const t = Date.parse(e.ts);
  if (!t) return false;
  const dir = carpetaVigente(e);
  if (!esRaiz(dir)) return false;
  const destino = ramaCorta(e.branch) || 'main';
  const ref = gitOrNull(dir, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${destino}`]) ? `origin/${destino}` : destino;
  const antes = gitOrNull(dir, ['rev-list', '-1', '--first-parent', `--before=${new Date(t).toISOString()}`, ref]);
  return Boolean(antes) && gitOrNull(dir, ['merge-base', '--is-ancestor', e.sha, antes]) !== null;
}
function comandoDeCorregir(e) {
  // la sha anotada (la de un pedido que entró es la de su rama, no la que reclama ahora): `--correct` busca por ésa
  return `node "${__filename}" --correct --repo "${carpetaVigente(e)}" --sha ${e.pedidoDe || e.sha} --real <commit del pedido> --reason "<por qué>"`;
}
const avisoYaEnMain = (e) => (yaEstabaEnMain(e) ? `\n      ⚠ ese commit ya estaba en ${ramaCorta(e.branch) || 'main'} antes del pedido: la entrada puede haber anotado una rama de origen vieja. Si es así, la corrige una persona con el commit real: ${comandoDeCorregir(e)}` : '');

/**
 * ¿La sesión es la coordinadora designada de esta máquina? Es para decir quién corrigió, no para dejarla hacer algo: no
 * pide la confirmación de la firma delegada. Sin poder leerlo, no.
 */
function esLaCoordinadora(sesion) {
  if (!sesion || sesion === '_nosession') return false;
  try {
    const d = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'critical-waivers.js')).designacionVigente({ dir: STATE_DIR });
    return Boolean(d && !d.error && d.sesion === sesion);
  } catch { return false; }
}

/**
 * `--correct --sha <anotado> --real <commit> --reason "<texto>" [--repo <carpeta>]`: agrega la corrección de UNA
 * entrada. Busca en todo el registro, también las entradas que hoy no se reclaman (viejas o de otra carpeta). `--repo`
 * elige entre entradas con la misma sha: la carpeta anotada, o su principal. El commit real tiene que existir en el repo
 * de la entrada: la corrección es una constancia, no una suposición.
 */
function corregir(argv) {
  const valor = (n) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null; };
  const salir = (msg) => { process.stderr.write(`retro-pending --correct: ${msg}\n`); process.exitCode = 2; };
  const sha = valor('--sha');
  const realArg = valor('--real');
  const motivo = String(valor('--reason') || '').trim();
  const repo = valor('--repo');
  if (!sha || !realArg || !motivo) return salir('uso: --correct --sha <anotado> --real <commit> --reason "<por qué>" [--repo <carpeta>]');
  const prefijo = (a, b) => a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));
  const lineas = readJsonl(LEDGER);
  let cand = lineas.filter((e) => e && e.repoPath && e.sha && !e.exento && prefijo(String(e.sha), sha));
  if (repo) {
    const r = real(path.resolve(repo));
    const exactas = cand.filter((e) => real(e.repoPath) === r);
    cand = exactas.length ? exactas : cand.filter((e) => (e.principal && real(e.principal) === r) || real(carpetaVigente(e)) === r);
  }
  // dos renglones de la misma entrada (mismo repo y sha) son una sola
  cand = [...new Map(cand.map((e) => [`${e.repoPath}@${e.sha}`, e])).values()];
  if (!cand.length) return salir(`ninguna entrada que pida retrospectiva con la sha ${sha}${repo ? ` en ${repo}` : ''}`);
  // el mismo commit anotado desde dos copias del mismo repo es una entrega: se corrigen juntas (el aviso la muestra una
  // vez), también cuando `--repo` nombra la carpeta exacta de una de ellas
  const unaEntrega = (x) => identidadDeRepo(x) === identidadDeRepo(cand[0]) && x.sha === cand[0].sha;
  const copias = [...new Map(lineas.filter((x) => x && x.repoPath && x.sha && !x.exento && unaEntrega(x)).map((x) => [`${x.repoPath}@${x.sha}`, x])).values()];
  if (!cand.every(unaEntrega)) return salir(`hay ${cand.length} entradas con la sha ${sha}: elegí una con --repo <carpeta anotada>:\n${cand.map((e) => `  - ${e.repoPath} (${String(e.ts || '').slice(0, 16)}, ${e.cmd || ''})`).join('\n')}`);
  const e = cand[0];
  // la carpeta de la entrada, o su principal; si ninguna está, la carpeta desde donde se corre, si es un repo con ese commit
  const desdeAca = raizGit(process.cwd());
  const dir = esRaiz(carpetaVigente(e)) ? carpetaVigente(e)
    : desdeAca && gitOrNull(desdeAca, ['cat-file', '-e', `${e.sha}^{commit}`]) !== null ? desdeAca : null;
  if (!dir) return salir(`la carpeta de la entrada (${e.repoPath}) ya no es un repo y no encontré su principal: corré el comando desde la carpeta principal del repo (la que tiene el commit ${e.sha})`);
  const completo = gitOrNull(dir, ['rev-parse', '--verify', '--quiet', `${realArg}^{commit}`]);
  if (!completo) return salir(`el commit ${realArg} no existe en ${dir}: traé la rama (git fetch) o revisá la sha`);
  // el commit real viene después del anotado (el pedido mergeó una punta que ya lo traía): sin eso, una corrección podría
  // saldar la entrada con cualquier commit que ya tenga su retrospectiva
  if (gitOrNull(dir, ['merge-base', '--is-ancestor', e.sha, completo]) === null) return salir(`el commit ${realArg} no trae al anotado (${e.sha}): la corrección apunta al commit que el pedido mergeó, que lo contiene`);
  const usuario = git(dir, ['config', '--get', 'user.name']) || (() => { try { return os.userInfo().username; } catch { return null; } })() || 'sin nombre';
  const sesion = sessionIdOf({});
  // la coordinadora corre con el usuario de git de la máquina: la corrección dice que fue ella, no la persona
  const coordinadora = esLaCoordinadora(sesion);
  const quien = coordinadora ? `la coordinadora (sesión ${sesion}, con el usuario de git ${usuario})` : usuario;
  const c = { ts: new Date().toISOString(), tipo: 'correccion', entrada: { repo: e.repoPath, sha: e.sha, ts: e.ts }, real: completo.slice(0, 12), motivo, quien, ...(coordinadora ? { por: 'coordinadora' } : {}), carpeta: dir, sesion };
  const renglones = copias.map((x) => JSON.stringify({ ...c, entrada: { repo: x.repoPath, sha: x.sha, ts: x.ts } }) + '\n').join('');
  // el catch de `main` se traga todo (un gancho no rompe nada): una corrección que no se pudo escribir se dice acá
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.appendFileSync(LEDGER, renglones, 'utf8');
  } catch (err) {
    return salir(`no pude escribir la corrección en el registro ${LEDGER} (${err.code || err.message}): no se corrigió nada`);
  }
  const corregida = entradasCorregidas().find((x) => x.repoPath === e.repoPath && x.corregida && x.corregida.de === e.sha) || { ...e, sha: c.real };
  process.stdout.write(`retro-pending: la entrada ${e.repoPath} @ ${e.sha} queda corregida a ${c.real} (${quien}: ${motivo}). La entrada no se borra; ahora pide la retrospectiva de ${c.real}: ${launchHint(corregida)}\n`);
}

// ── LOS PEDIDOS ABIERTOS ─────────────────────────────────────────────────────────────────────────
// 🔴 Un pedido abierto no es una fusión. Al abrir un pedido hacia main se anota la punta de su rama de origen, que no
// está en main: pedir su latido fabricaba constancias de fusiones que no hubo (la punta de una rama, una fusión a dev), y
// el tablero las contaba. Por eso la entrada de un pedido guarda su número (de la salida del comando que lo abrió) y
// queda `esperando`: no se reclama. Al cerrar un turno o al arrancar se le pregunta a la capa de plataforma si entró
// (`platform.js change-request read`, con la identidad del `origin`), sin interacción, con tope de 10 s y a lo sumo una
// vez cada 10 min por pedido
// (la hora de cada consulta va en `retro-pending-consultas.json`, que se reescribe entero; ilegible = consultar de nuevo).
// Lo que se sabe va al registro como un renglón propio (`tipo: 'pedido'`), como la corrección: la entrada no se toca.
//   · entró → la entrada reclama el commit que el pedido dejó en main (también con fusión aplastada);
//   · abandonado o cerrado sin entrar → la entrada se cierra y no se reclama nunca más;
//   · no se pudo preguntar → no se reclama, y el aviso de arranque dice «no sé si el pedido N entró: <motivo>».
// TYCON_RETRO_ASK_PR=0 apaga la consulta (las pruebas y el banco); TYCON_RETRO_ASK_PR_MS cambia el tope.
// Las entradas viejas de pedidos (sin número), las `entro` cuyo commit quedó fuera de la línea de main y las que quedaron
// sin cubrir porque su latido se anuló no se pueden pagar con un latido (retro-heartbeat.js sólo acepta la línea de main):
// no frenan, y el aviso de arranque las lista con el comando de `--correct`.
const CONSULTAS = path.join(STATE_DIR, 'retro-pending-consultas.json');
const CAPA = path.join(__dirname, '..', 'lib', 'platform', 'platform.js');
const CONSULTA_CADA_MS = 10 * 60000;
/** La capa de plataforma cargada, o null si no se puede cargar (quien la usa lo trata como «no sé»). */
function capaDePlataforma() {
  try { return require(CAPA); } catch { return null; }
}
const CONSULTAS_POR_PASADA = 3;
const topeDeConsulta = () => Number(process.env.TYCON_RETRO_ASK_PR_MS) > 0 ? Number(process.env.TYCON_RETRO_ASK_PR_MS) : 10000;

/**
 * Los números de pedido de la salida del comando que crea el pedido en Azure. La salida entera trae el número con su
 * nombre de campo; con una consulta que recorta la salida, sale en otras formas, y sin leerlas el pedido quedaba sin número, anotado por la punta de su rama como si fuera un
 * merge (los casos reales: `pullRequestId 6758 active`, `{ "id": 6788, "status": "active" }`, `6756` solo). Se leen
 * en ese orden y la primera forma que aparece decide: un número suelto vale sólo si la salida entera son números.
 */
function numerosDeAz(salida) {
  const conNombre = [...salida.matchAll(/\bpullRequestId\b["']?(?:\s*:\s*|\s+)(\d+)\b/g)].map((m) => Number(m[1]));
  if (conNombre.length) return conNombre;
  const deObjeto = (d) => (d && typeof d === 'object' && !Array.isArray(d) && Number.isInteger(d.id) && 'status' in d ? [d.id] : []);
  const texto = salida.trim();
  const desde = texto.search(/[[{]/);
  for (const trozo of [texto, desde >= 0 ? texto.slice(desde) : null].filter(Boolean)) {
    let d;
    try { d = JSON.parse(trozo); } catch { continue; }
    const ids = Array.isArray(d) ? d.flatMap(deObjeto) : deObjeto(d);
    if (ids.length) return ids;
  }
  const renglones = texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  // `--query pullRequestId -o tsv` contesta el número solo; un `git rev-parse` antes en el mismo comando deja su commit
  // en otro renglón (letras de la a a la f): ése no es otro texto, y el número sigue siendo el del pedido
  const esCommit = (l) => /^[0-9a-f]{7,40}$/.test(l) && /[a-f]/.test(l);
  const numeros = renglones.filter((l) => /^\d+$/.test(l));
  return numeros.length && renglones.every((l) => /^\d+$/.test(l) || esCommit(l)) ? numeros.map(Number) : [];
}

/** El número de cada pedido de la salida de la herramienta: `pullRequestId` de az, la dirección `…/pull/N` de gh. */
function numerosDePedido(event) {
  const r = event && event.tool_response;
  const salida = typeof r === 'string' ? r : r && typeof r === 'object' ? [r.stdout, r.output, r.content].filter((x) => typeof x === 'string').join('\n') : '';
  const az = numerosDeAz(salida);
  const web = [...salida.matchAll(/\/pull(?:request)?\/(\d+)\b/g)].map((m) => Number(m[1]));
  // la capa de plataforma (`platform.js change-request open`) contesta `{ ok, value: { id, url } }`: el número es `value.id`
  // (su url de Azure es la de la API, `…/pullRequests/N`, que no es la dirección web)
  let capa = [];
  try { const d = JSON.parse(salida.trim()); if (d && d.value && Number.isInteger(d.value.id)) capa = [d.value.id]; } catch { /* no es la salida de la capa */ }
  return { az: [...new Set(az)], web: [...new Set(web)], capa };
}

function leerConsultas() {
  try { const d = JSON.parse(fs.readFileSync(CONSULTAS, 'utf8')); return d && typeof d === 'object' && !Array.isArray(d) ? d : {}; } catch { return {}; }
}
function guardarConsultas(d) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const tmp = `${CONSULTAS}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(d, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, CONSULTAS);
  } catch { /* fail-open: la próxima pasada vuelve a consultar */ }
}

/** Lo que contesta la plataforma por el pedido de `e`: `{ estado: 'entro'|'abandonado'|'esperando'|'no-se', merge?, motivo? }`. */
function consultarPedido(e) {
  const dir = carpetaVigente(e);
  if (!esRaiz(dir)) return { estado: 'no-se', motivo: `la carpeta del repo (${dir}) ya no es un repo` };
  const identidad = identidadParaLaCapa(dir);
  if (identidad.problema) return { estado: 'no-se', motivo: identidad.problema };
  const tope = topeDeConsulta();
  const env = { ...process.env, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0', AZURE_CORE_NO_COLOR: '1', AZURE_CORE_ONLY_SHOW_ERRORS: '1' };
  const args = [CAPA, 'change-request', 'read', '--repo', JSON.stringify(identidad.valor), '--args', JSON.stringify({ number: e.pr, deadlineMs: Date.now() + tope })];
  let salida;
  try {
    // el tope corta la capa; lo que ella lanzó trae su propio tope (deadlineMs) y no se espera
    salida = execFileSync(process.execPath, args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: tope, killSignal: 'SIGKILL', env, maxBuffer: 1024 * 1024, windowsHide: true });
  } catch (err) {
    if (err && (err.code === 'ETIMEDOUT' || err.signal)) return { estado: 'no-se', motivo: `la capa de plataforma no contestó en ${Math.round(tope / 1000)} s` };
    const ultima = String((err && err.stderr) || '').trim().split('\n').filter(Boolean).pop();
    return { estado: 'no-se', motivo: `la capa de plataforma salió con error${ultima ? ` (${sinSecretos(ultima)})` : ''}` };
  }
  let d;
  try { d = JSON.parse(salida); } catch { return { estado: 'no-se', motivo: 'la capa de plataforma contestó algo que no es JSON' }; }
  // cualquier «no» de la capa es no saber, también no_encontrado: la entrada no se cierra
  if (!d || d.ok !== true) return { estado: 'no-se', motivo: `${(d && d.reason) || 'no_medido'}: ${sinSecretos((d && d.detail) || 'sin detalle')}` };
  const v = d.value || {};
  const merge = /^[0-9a-f]{40}$/i.test(String(v.mergeCommit || '')) ? String(v.mergeCommit).toLowerCase().slice(0, 12) : null;
  if (v.state === 'merged') return merge ? { estado: 'entro', merge } : { estado: 'no-se', motivo: 'la plataforma dice que entró pero no da su commit de fusión' };
  if (v.state === 'closed') return { estado: 'abandonado' };
  if (v.state === 'open') return { estado: 'esperando' };
  return { estado: 'no-se', motivo: `la plataforma contestó un estado que no conozco (${v.state ? sinSecretos(v.state) : 'vacío'})` };
}

// El texto de la plataforma va al archivo de consultas y al aviso: pasa por la limpieza de la capa (credenciales,
// direcciones, correos). Si la capa no se puede cargar, no se muestra.
function sinSecretos(t) {
  try { return require(CAPA).limpiar(t).slice(0, 160); } catch { return '(detalle oculto: no pude cargar la limpieza de la capa)'; }
}

/**
 * La identidad del repo de `dir` para la capa de plataforma, sacada de su `origin`: `{ valor }` o `{ problema }`. La de
 * Azure DevOps y la de GitHub se arman acá, por su servidor, sin cargar la capa: una integración rota no deja sin ubicar
 * los pedidos de las dos plataformas de siempre. La de cualquier otro servidor la da la capa, por el conector de la
 * plataforma que lo declara en team-repos.json (`identityOfRemoteUrl`). Un servidor que nadie declara no tiene
 * plataforma, y «no pude mirar» (la capa, el archivo o el conector fallaron) se dice como problema, no como identidad.
 */
function identidadParaLaCapa(dir) {
  let r = null;
  try { r = resolverRemoto(dir); } catch { r = null; }
  const id = r && r.id;
  if (!id) return { problema: `no sé en qué plataforma vive ${dir}: no tiene un origin legible` };
  if (id.org && id.proyecto && id.repo) return { valor: { platform: 'azure', org: id.org, project: id.proyecto, repo: id.repo } };
  const partes = id.host === 'github.com' ? String(id.ruta || '').split('/') : [];
  if (partes.length === 2 && partes[0] && partes[1]) return { valor: { platform: 'github', org: partes[0], repo: id.nombre || partes[1] } };
  const capa = capaDePlataforma();
  if (!capa) return { problema: `no sé en qué plataforma vive el origin de ${dir}: no pude cargar la capa de plataforma` };
  let valor = null;
  try { valor = capa.identityOfRemoteUrl(r.url); } catch (e) { return { problema: `no sé en qué plataforma vive el origin de ${dir}: ${sinSecretos(String((e && e.message) || e))}` }; }
  if (valor) return { valor };
  return { problema: `no sé en qué plataforma vive el origin de ${dir} (${id.host})` };
}

// ¿El merge de un pedido que entró trae sólo lo que no pide retrospectiva? Se juzga con la regla del push (`juzgarRango`)
// sobre lo que el merge agrega a la línea de main (`<merge>^1..<merge>`): el pedido que sube la salida de un latido
// (`.dashboard/metrics-*.json`) no pide otra retrospectiva (T-472, el bucle con las retros). Devuelve los campos de la
// exención (`{ exento, motivo, archivos }`) o null; null también si la copia no tiene el merge o git no contesta: la duda
// va hacia más control, y se vuelve a mirar en el próximo cierre, cuando la copia lo traiga.
const juiciosDeMerge = new Map();
function exencionDelMerge(e, merge) {
  const dir = carpetaVigente(e);
  const clave = `${dir}@${merge}`;
  if (juiciosDeMerge.has(clave)) return juiciosDeMerge.get(clave);
  let out = null;
  if (esRaiz(dir) && /^[0-9a-f]{7,40}$/i.test(String(merge))) {
    const ahora = gitOrNull(dir, ['rev-parse', '--verify', '-q', `${merge}^{commit}`]);
    const antes = ahora && gitOrNull(dir, ['rev-parse', '--verify', '-q', `${merge}^1`]);
    if (ahora && antes) {
      const j = juzgarRango(dir, antes, ahora);
      if (j.rango && (j.exento || j.retro)) out = { exento: j.exento || 'salida-de-retro', motivo: `el pedido ${e.pr}: ${j.motivo}`, archivos: j.archivos.slice(0, 40) };
    }
  }
  juiciosDeMerge.set(clave, out);
  return out;
}

/**
 * Pregunta por los pedidos que esperan (los que toca, ver la cabecera del bloque) y anota lo que se supo. Devuelve, por
 * entrada que sigue esperando, lo último que se sabe (`{ estado, motivo }`, del archivo de consultas). `filtro` deja
 * sólo los pedidos que importan a quien llama (el cierre del turno: los de su sesión y los de cerca); con
 * `preguntar: false` no consulta a la plataforma y devuelve lo que ya se sabía (el aviso de arranque).
 */
function resolverPedidos({ filtro = null, preguntar = true } = {}) {
  const saber = new Map();
  const esperan = entradasCorregidas().filter((e) => e.estado === 'esperando' && e.pr && !e.exento && (!filtro || filtro(e)));
  if (!esperan.length) return saber;
  const apagada = !preguntar || process.env.TYCON_RETRO_ASK_PR === '0';
  const consultas = leerConsultas();
  let hechas = 0;
  let cambio = false;
  const vistas = new Set();
  for (const e of esperan) {
    const k = `${e.repoPath}@${e.sha}`;
    if (vistas.has(k)) continue;
    vistas.add(k);
    const previa = consultas[k];
    const fresca = previa && Date.now() - (Date.parse(previa.ts) || 0) < CONSULTA_CADA_MS;
    if (apagada || fresca || hechas >= CONSULTAS_POR_PASADA) { if (previa) saber.set(k, previa); continue; }
    hechas++;
    const r = consultarPedido(e);
    consultas[k] = { ts: new Date().toISOString(), pr: e.pr, estado: r.estado, ...(r.motivo ? { motivo: r.motivo } : {}) };
    cambio = true;
    if (r.estado === 'entro' || r.estado === 'abandonado') {
      const renglon = { ts: new Date().toISOString(), tipo: 'pedido', entrada: { repo: e.repoPath, sha: e.sha }, pr: e.pr, estado: r.estado,
        ...(r.merge ? { merge: r.merge, ...(exencionDelMerge(e, r.merge) || {}) } : {}), ...(r.estado === 'abandonado' ? { motivo: `el pedido ${e.pr} se abandonó: no hay fusión que reclamar` } : {}) };
      try { fs.appendFileSync(LEDGER, JSON.stringify(renglon) + '\n', 'utf8'); } catch { /* fail-open: se vuelve a preguntar */ }
    } else saber.set(k, consultas[k]);
  }
  if (cambio) guardarConsultas(consultas);
  return saber;
}

// ¿El commit de la entrada está en la línea principal de main (`--first-parent`)? true · false · null (no se puede leer:
// la carpeta ya no es un repo, o no tiene main). Una lista por repo y rama, una vez por proceso: las copias de trabajo de
// un repo comparten sus ramas y las de `origin`, y este control corre en cada arranque y en cada cierre de turno.
const lineasDeMain = new Map();
// La carpeta de git común de `dir`, leída de `.git` y `commondir` sin lanzar git. Si no se puede leer, la carpeta misma:
// esa copia no comparte su lista con ninguna.
function repoComun(dir) {
  try {
    const dotgit = path.join(dir, '.git');
    if (fs.statSync(dotgit).isDirectory()) return real(dotgit);
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotgit, 'utf8'));
    if (!m) return real(dir);
    const propia = path.resolve(dir, m[1]);
    // un submódulo no tiene `commondir`: su carpeta de git es la común
    let comun;
    try { comun = path.resolve(propia, fs.readFileSync(path.join(propia, 'commondir'), 'utf8').trim()); } catch { comun = propia; }
    return real(comun);
  } catch { return real(dir); }
}
// `{ ref, shas }` de la rama `destino` en el repo de `dir`; `shas` es null si git no pudo listarla. null si la rama no está.
function lineaDeMain(dir, destino) {
  const clave = `${repoComun(dir)}|${destino}`;
  if (lineasDeMain.has(clave)) return lineasDeMain.get(clave);
  const ref = gitOrNull(dir, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${destino}`]) ? `origin/${destino}`
    : gitOrNull(dir, ['rev-parse', '--verify', '--quiet', `refs/heads/${destino}`]) ? destino : null;
  if (!ref) return null;
  let lista = null;
  try { lista = gitOrThrow(String(dir), ['rev-list', '--first-parent', ref], { timeout: 10000, maxBuffer: 256 * 1024 * 1024 }); } catch { lista = null; }
  const linea = { ref, shas: lista === null ? null : new Set(lista.split('\n').filter(Boolean).map((s) => s.slice(0, 12))) };
  lineasDeMain.set(clave, linea);
  return linea;
}
function enLineaDeMain(e) {
  const dir = carpetaVigente(e);
  if (!esRaiz(dir)) return null;
  const linea = lineaDeMain(dir, ramaCorta(e.branch) || 'main');
  if (!linea || !linea.shas) return null;
  const sha = String(e.sha).toLowerCase();
  if (linea.shas.has(sha.slice(0, 12))) return true;
  // una entrada que entró cuyo commit esta copia todavía no trajo (main atrasada): no se puede decir que esté fuera
  if (e.estado === 'entro' && gitOrNull(dir, ['merge-base', '--is-ancestor', sha, linea.ref]) === null) return null;
  return false;
}

// ── cubierto por una retrospectiva? (metrics-*.json con repo + merge_commit) ─────────────────────
// Se mira en DOS lugares: el .dashboard/ del checkout
// donde vive el hook (el arnés canónico, donde el capturer escribe por contrato) Y el .dashboard/
// del repo del push. Una retro corrida desde un clon descartable del arnés deja su metrics-*.json
// en el clon, y hasta que el checkout compartido baje main el control diría "sin retrospectiva"
// sobre un merge que ya la tiene — y bloquearía el cierre del turno por eso.
function dashboardsDe(entry) {
  const out = [];
  for (const d of [DASHBOARD_DIR, ...MACHINE_DASHBOARD_DIRS, path.join(String(entry.repoPath || ''), '.dashboard'), entry.principal && path.join(String(entry.principal), '.dashboard')].filter(Boolean)) {
    const r = real(d);
    if (!out.includes(r)) out.push(r);
  }
  return out;
}
// Cada .dashboard/ se lee y se parsea UNA vez por proceso; la lectura y la regla de «cubierto» (repo por ruta real o por
// sufijo, sha que empieza como el del merge) viven en scripts/lib/retro-coverage.js, la misma copia que usa el barrido
// de cada noche (scripts/metrics/retro-sweep.js). Un archivo que es `null` revienta al llegar a él, como siempre.
const RETRO_COVERAGE = require(path.join(__dirname, '..', 'lib', 'retro-coverage.js'));
// Una respuesta por entrada y proceso: el juicio del registro y la cuenta de `--report` preguntan por las mismas.
const cubiertas = new Map();
function coveredByMetrics(entry) {
  const clave = `${entry.repoPath}|${entry.principal || ''}|${entry.sha}`;
  if (!cubiertas.has(clave)) cubiertas.set(clave, cubiertaPorAlguno(entry));
  return cubiertas.get(clave);
}
function cubiertaPorAlguno(entry) {
  for (const dir of dashboardsDe(entry)) {
    const lista = RETRO_COVERAGE.metricsIn(dir);
    if (!lista) continue;
    for (const m of lista) {
      if (m.roto) throw new TypeError(`metrics null en ${dir}`);
      // el commit primero: comparar el repo de una copia le pregunta a git, y cada tablero trae cientos de archivos
      if (!RETRO_COVERAGE.sameSha(m.sha, String(entry.sha))) continue;
      // la carpeta principal es el mismo repo: es donde corre el latido cuando la copia del pedido ya no está
      if (RETRO_COVERAGE.sameRepo(m, entry.repoPath) || (entry.principal && RETRO_COVERAGE.sameRepo(m, entry.principal))) return true;
    }
  }
  return false;
}
// ¿La entrada la cubría un latido que después se anuló? (y ningún otro la cubre: eso ya lo miró `coveredByMetrics`)
function cubiertaPorUnAnulado(entry) {
  for (const dir of dashboardsDe(entry)) {
    for (const m of RETRO_COVERAGE.anuladosIn(dir) || []) {
      if (!RETRO_COVERAGE.sameSha(m.sha, String(entry.sha))) continue;
      if (RETRO_COVERAGE.sameRepo(m, entry.repoPath) || (entry.principal && RETRO_COVERAGE.sameRepo(m, entry.principal))) return true;
    }
  }
  return false;
}
/**
 * El registro, juzgado: `pendientes` (lo que se reclama), `esperando` (pedidos que no entraron todavía: no se reclaman)
 * y `fueraDeMain` (lo que un latido no puede pagar: una entrada de pedido cuyo commit no está en la línea de main, o una
 * que sólo cubría un latido anulado; no frenan y el aviso de arranque las lista con `--correct`).
 * Juzgar una entrada cuesta git en su carpeta y leer los tableros de su copia (cientos de archivos cada uno): con miles
 * de entradas en el registro, juzgarlas todas tardaba un minuto. `filtro` deja sólo las que le importan a quien llama, y
 * `hasta` (una hora en milisegundos) corta: lo que no llegó a juzgar va a `sinMirar`. Se juzga de la más nueva a la
 * más vieja, para que lo que quede sin mirar sea lo más viejo; cada lista sale en el orden del registro.
 */
function estadoDelRegistro({ filtro = null, hasta = null } = {}) {
  const out = { pendientes: [], esperando: [], fueraDeMain: [], sinMirar: [] };
  // Exento (sólo tests/docs): contado, nunca reclamado — ni por el gate ni por el aviso.
  const todas = entradasCorregidas().filter((e) => !e.exento);
  // El repo, no la copia: el mismo commit anotado desde dos copias del mismo repo (dos worktrees) es UNA entrega, y se
  // reclama una vez (con la carpeta que sigue en pie: `carpetaVigente`). De las copias juzga la que sabe más de su pedido
  // (con número o con estado), sea cual sea el orden en que se anotaron; si ninguna, la primera.
  const clave = (e) => `${identidadDeRepo(e)}@${e.sha}`;
  const sabe = (e) => Boolean(e.pr || e.estado || e.corregida);
  const elegida = new Map();
  for (const e of todas) { const p = elegida.get(clave(e)); if (!p || (!sabe(p) && sabe(e))) elegida.set(clave(e), e); }
  const aJuzgar = todas.filter((e) => elegida.get(clave(e)) === e && (!filtro || filtro(e)));
  for (const e of aJuzgar.reverse()) {
    if (hasta !== null && Date.now() >= hasta) { out.sinMirar.push(e); continue; }
    const juicio = juzgarEntrada(e);
    if (juicio) out[juicio.lista].push(juicio.entrada);
  }
  for (const lista of Object.values(out)) lista.reverse();
  return out;
}
/** En qué lista de `estadoDelRegistro` cae una entrada (`{ lista, entrada }`), o null si no se reclama. */
function juzgarEntrada(e) {
  if (e.estado === 'abandonado') return null;
  if (e.estado === 'esperando') return { lista: 'esperando', entrada: e };
  if (coveredByMetrics(e)) return null;
  // el pedido entró cuando la copia todavía no tenía su merge: si ahora lo tiene y no pide retrospectiva, se anota la
  // exención (se cuenta como las otras) y no se reclama
  if (e.estado === 'entro' && e.pr && !e.corregida) {
    const ex = exencionDelMerge(e, e.sha);
    if (ex) {
      const renglon = { ts: new Date().toISOString(), tipo: 'pedido', entrada: { repo: e.repoPath, sha: e.pedidoDe }, pr: e.pr, estado: 'entro', merge: e.sha, ...ex };
      try { fs.appendFileSync(LEDGER, JSON.stringify(renglon) + '\n', 'utf8'); } catch { /* fail-open: se vuelve a juzgar */ }
      return null;
    }
  }
  // Una entrada vieja de un repo de laboratorio que sigue en pie no se reclama (cabecera). Si la carpeta ya no está,
  // no se puede juzgar: se reclama como siempre.
  if (fs.existsSync(e.repoPath) && juzgarLaboratorio(e.repoPath).laboratorio) return null;
  if (!e.corregida) {
    if (cubiertaPorUnAnulado(e)) return { lista: 'fueraDeMain', entrada: { ...e, porAnulado: true } };
    // Un pedido creado no es un merge. Sin su número no se le puede preguntar a la plataforma si entró ni con qué
    // commit: la entrada quedó por la punta de la rama, que no es la fusión aunque ya esté en la línea de main. No
    // frena (se ve en el aviso de arranque, con su `--correct`), ni cuando no se puede leer la línea de main.
    if (!e.pr && e.estado !== 'entro' && esPedido(e)) return { lista: 'fueraDeMain', entrada: { ...e, sinNumero: true } };
    if ((e.pr || e.estado === 'entro' || esPedido(e)) && enLineaDeMain(e) === false) return { lista: 'fueraDeMain', entrada: e };
  }
  return { lista: 'pendientes', entrada: e };
}
// Las carpetas que puede ser la vigente de una entrada, sin preguntarle a git: la anotada si parece la raíz de un repo;
// si no, también su principal y la del nombre sin el sufijo de copia (las que elige `carpetaVigente`). Una entrada cuya
// carpeta vigente está dentro de `cwd`, o lo contiene, pasa el filtro: sirve para no juzgar las que no pueden ser de la
// sesión. Límite declarado: una copia con `.git` que git ya no reconoce (corrupta) cuenta como raíz.
function carpetasPosibles(e) {
  const ruta = String(e.repoPath || '');
  if (pareceRaiz(ruta)) return [real(ruta)];
  const base = path.basename(ruta);
  const sinSufijo = SUFIJO_DE_COPIA.test(base) ? path.join(path.dirname(ruta), base.replace(SUFIJO_DE_COPIA, '')) : null;
  return [ruta, e.principal, sinSufijo].filter(Boolean).map(real);
}
// `.git` es una carpeta, o un archivo que apunta a una carpeta de git que existe
function pareceRaiz(dir) {
  try {
    const g = path.join(dir, '.git');
    if (fs.statSync(g).isDirectory()) return true;
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(g, 'utf8'));
    return Boolean(m) && fs.existsSync(path.resolve(dir, m[1]));
  } catch { return false; }
}
// `conRepo`: también el repo de la entrada (su carpeta principal), que es lo que mira `belongsToCwd`
function cercaPorRuta(e, cwd, { conRepo = false } = {}) {
  const c = real(cwd);
  const posibles = carpetasPosibles(e);
  if (conRepo) posibles.push(identidadDeRepo(e));
  return posibles.some((r) => underOrEqual(r, c) || underOrEqual(c, r));
}
// Lo que el ledger dice de los últimos `dias` días: cuántos pushes tuvieron su retrospectiva, cuántos
// quedaron exentos y cuántos siguen sin ella. Es el número que hace visible la exención.
function contarVentana(dias) {
  const desde = Date.now() - dias * 86400000;
  const seen = new Set();
  const c = { dias, conRetro: 0, exentos: 0, pendientes: 0, exentas: [] };
  for (const e of entradasCorregidas()) {
    const t = Date.parse(e.ts);
    if (!t || t < desde) continue;
    const key = `${real(e.repoPath)}@${e.sha}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (e.exento) { c.exentos++; c.exentas.push({ repo: e.repoPath, sha: e.sha, ts: e.ts, exento: e.exento, archivos: e.archivos || [] }); }
    else if (coveredByMetrics(e)) c.conRetro++;
    else c.pendientes++;
  }
  return c;
}
// Sólo las exentas de la ventana, sin juzgar la cobertura de nada: lo que cuenta el aviso de arranque. Cada push se
// cuenta una vez, como en `contarVentana`.
function contarExentas(dias) {
  const desde = Date.now() - dias * 86400000;
  const vistas = new Set();
  let exentas = 0;
  for (const e of entradasCorregidas()) {
    const t = Date.parse(e.ts);
    if (!t || t < desde) continue;
    const key = `${real(e.repoPath)}@${e.sha}`;
    if (vistas.has(key)) continue;
    vistas.add(key);
    if (e.exento) exentas++;
  }
  return exentas;
}
// El comando que paga la deuda: el latido. Lo usan el gate y el aviso de arranque.
function launchHint(e) {
  return `node "${LATIDO}" --repo "${carpetaVigente(e)}" --merge ${e.sha} [--story <id> si el merge cierra una story]`;
}

// ── ¿repo de laboratorio? ──────────────
const ENV_LAB_DIRS = 'TYCON_RETRO_LAB_DIRS';
const CENSO_PROFUNDIDAD = 4;          // ~/repos/Producto/Backend/src: alcanza para las copias de trabajo del equipo
const CENSO_TOPE = 4000;              // carpetas miradas como mucho: la raíz de repos de una máquina no se recorre entera
const CENSO_SALTEA = new Set(['node_modules', 'bin', 'obj', 'dist', 'build', 'vendor', 'packages']);

let temporalesMemo = null;
function carpetasTemporales() {
  if (temporalesMemo) return temporalesMemo;
  const declaradas = process.env[ENV_LAB_DIRS];
  const crudas = declaradas !== undefined
    ? String(declaradas).split(path.delimiter)
    : [os.tmpdir(), process.env.TMPDIR, process.env.TEMP, process.env.TMP,
      ...(process.platform === 'win32' ? [] : ['/tmp', '/var/tmp', '/var/folders', '/private/tmp', '/private/var/tmp', '/private/var/folders'])];
  const casa = real(os.homedir());
  const out = [];
  for (const c of crudas) {
    const t = String(c || '').trim();
    if (!t || !path.isAbsolute(t) || !fs.existsSync(t)) continue;
    const r = real(t);
    // nunca el HOME ni algo que lo contenga (`/`, `/Users`): una variable mal puesta volvería laboratorio a todo
    if (isInside(casa, r)) continue;
    if (!out.includes(r)) out.push(r);
  }
  return (temporalesMemo = out);
}
function enTemporal(p) {
  const r = real(p);
  return carpetasTemporales().some((t) => isInside(r, t));
}
/**
 * El `origin` de una copia de trabajo, leído del `config` de su carpeta de git común: la suya, o la del clon si es un
 * worktree. Sin lanzar git: el censo mira cientos de copias, y una llamada por cada una eran segundos.
 */
function origenDeCopia(dir) {
  let texto = '';
  try { texto = fs.readFileSync(path.join(repoComun(dir), 'config'), 'utf8'); } catch { return null; }
  let enOrigin = false;
  for (const linea of texto.split(/\r?\n/)) {
    const sec = linea.match(/^\s*\[\s*([^\]]+?)\s*\]/);
    if (sec) { enOrigin = /^remote\s+"origin"$/.test(sec[1]); continue; }
    const m = enOrigin && linea.match(/^\s*url\s*=\s*(.+?)\s*$/);
    if (m) return m[1];
  }
  return null;
}
let censoMemo = null;
/** Las copias de trabajo bajo la raíz de repos, FUERA de las temporales, con la identidad de su `origin`. */
function copiasDeTrabajo() {
  if (censoMemo) return censoMemo;
  const out = { raiz: null, motivo: '', copias: [] };
  const lib = path.join(__dirname, '..', 'lib', 'repos-root.js');
  if (!fs.existsSync(lib)) { out.motivo = 'sin repos-root.js al lado'; return (censoMemo = out); }
  // todas las carpetas de repos de la máquina (puede haber más de una)
  let raices = [];
  try { raices = (require(lib).resolveReposRoot().roots || []).filter((r) => fs.existsSync(r)); } catch (e) { out.motivo = `la raíz de repos no se pudo leer (${(e && e.message) || e})`; return (censoMemo = out); }
  if (!raices.length) { out.motivo = 'sin raíz de repos'; return (censoMemo = out); }
  out.raiz = raices[0];
  out.raices = raices;
  const cola = raices.map((r) => [r, 0]);
  let vistas = 0;
  while (cola.length && vistas < CENSO_TOPE) {
    const [dir, nivel] = cola.shift();
    vistas++;
    if (enTemporal(dir)) continue;
    if (fs.existsSync(path.join(dir, '.git'))) {
      const id = identidadRemoto(origenDeCopia(dir) || '');
      if (id) out.copias.push({ dir, id });
      continue;   // adentro de una copia no se buscan otras
    }
    if (nivel >= CENSO_PROFUNDIDAD) continue;
    let hijos = [];
    try { hijos = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const h of hijos) {
      if (h.isDirectory() && !h.name.startsWith('.') && !CENSO_SALTEA.has(h.name)) cola.push([path.join(dir, h.name), nivel + 1]);
    }
  }
  if (cola.length) out.motivo = `censo cortado en ${CENSO_TOPE} carpetas`;
  return (censoMemo = out);
}
/**
 * El clon del repo `ruta` (la de `identidadRemoto`) en cualquier carpeta de repos de la máquina: para el pedido que se
 * abre desde la carpeta de otro producto. La misma ruta en otro servidor es otro repo: `esSuPlataforma` mira la identidad
 * del clon para la capa. Clonado más de una vez, vale el único que tiene la rama de origen. null si no está, si no se sabe
 * cuál de sus clones es, si el pedido no trae escrita esa rama o si no se llega a su punta: se anotaría la de lo que esa
 * carpeta tenga abierto, que es otro commit.
 */
function clonEnLaMaquina(ruta, rama, esSuPlataforma) {
  if (!rama) return null;
  const copias = copiasDeTrabajo().copias.filter((c) => c.id.ruta === ruta).map((c) => c.dir);
  // un clon y sus copias de trabajo comparten la carpeta de git: son uno
  let clones = [...new Map(copias.map((d) => [repoComun(d), d])).values()];
  if (clones.length > 1) clones = clones.filter((d) => git(d, ['rev-parse', '--verify', '--quiet', `refs/heads/${ramaCorta(rama)}`]));
  if (clones.length !== 1) return null;
  const dir = carpetaPrincipal(clones[0]) || clones[0];
  return esSuPlataforma(identidadParaLaCapa(dir).valor || {}) && puntaDeLaRama(dir, rama) ? dir : null;
}
const laboratorioMemo = new Map();
/** ¿El repo es de laboratorio? `{ laboratorio, por, ... }` — el criterio, en la cabecera. Ante la duda, `false`. */
function juzgarLaboratorio(root) {
  const k = real(root);
  if (laboratorioMemo.has(k)) return laboratorioMemo.get(k);
  const juicio = (() => {
    if (!enTemporal(root)) return { laboratorio: false, por: 'fuera-de-las-temporales' };
    const rem = resolverRemoto(root);
    // un clon de una copia de trabajo de afuera (su `origin` es una ruta que sale de las temporales): repo de verdad
    if (rem.dir && !enTemporal(rem.dir)) return { laboratorio: false, por: 'clon-de-una-copia-de-afuera', copia: rem.dir };
    if (!rem.id) return rem.por === 'sin-origin' ? { laboratorio: true, por: 'sin-remoto' } : { laboratorio: false, por: rem.por };
    const censo = copiasDeTrabajo();
    if (!censo.raiz) return { laboratorio: false, por: 'sin-raiz-de-repos', motivo: censo.motivo };
    const igual = censo.copias.find((c) => mismaIdentidad(c.id, rem.id));
    if (igual) return { laboratorio: false, por: 'mismo-remoto-que-una-copia-de-afuera', copia: igual.dir };
    // un censo cortado no vio todo: no se puede decir que no hay copia afuera
    if (censo.motivo) return { laboratorio: false, por: 'censo-incompleto', motivo: censo.motivo };
    return { laboratorio: true, por: 'remoto-sin-copia-fuera-de-las-temporales', raiz: censo.raiz };
  })();
  laboratorioMemo.set(k, juicio);
  return juicio;
}
const laboratoriosVistos = [];

// ── record ─────────────────────────────────────────────────────────────────────────────────────
function record(event) {
  const cmd = String((event.tool_input && event.tool_input.command) || '');
  // Modo `pr` del merge: el único push es a dev y el
  // merge a main lo hace ADO server-side — sin esta rama, ningún merge por PR registraría
  // retrospectiva y el paso 10b dependería de la memoria del agente (la falla exacta
  // que este hook existe para cerrar).
  // 🔴 ALGÚN `pr create` de la cadena apuntando a main, no sólo el primero:
  // `… create -t dev && … create -r R2 -t main` no registraría el merge. Mismo patrón
  // que pr-auto-complete-guard.js, que recorre todos los segmentos.
  const creates = az.pareceAzPr(cmd) ? az.segmentos(cmd).filter((seg) => az.verboDePr(seg) === 'create') : [];
  const prTarget = ramaCorta(creates.map((seg) => String(az.flagDe(seg, 'target-branch', 't') || '')).find(esPrincipal));
  const isPrCreate = esPrincipal(prTarget);
  // El filtro grueso se le pregunta al comando CON LO CITADO TAPADO: un `git push` entre comillas es
  // texto, no un push. Sin esto, cualquier `grep -rn "git push origin main" …` o `node -e` con
  // strings caería en el aviso de "no pude resolver" + exit 2, y un control ruidoso termina en
  // TYCON_RETRO_PENDING=0.
  // La excepción es una consola que corre lo citado (`bash -c "git push origin main"`): ahí el push es de verdad, y
  // git-target.js lee cada uno con su carpeta.
  // `cmdShell`: el comando sin los cuerpos de heredoc que son texto (ver el require de sinHeredocs).
  // Sólo el camino del push lo usa; el del PR ya corta sus segmentos sin heredocs (el lector de `az`).
  const cmdShell = sinHeredocs(cmd, { salvoShell: true });
  const cwd = event.cwd || process.cwd();
  // Los pedidos de GitHub (`gh pr create` hacia la rama principal) y los que abre la capa de plataforma: la entrega de
  // un repo que vive ahí.
  const pedidosGh = [...pedidosDeGh(cmd, cwd, /powershell|pwsh/i.test(String(event.tool_name || ''))), ...pedidosDeCapa(cmd, cwd)];
  // un `bash -c '…git push…'` corre lo que está entre comillas: ahí lo citado es un comando, y git-target.js lo lee
  const consolaC = /(^|[\s;&|(])(?:bash|sh|zsh)\s+-[a-z]*c\b/.test(sinLoCitado(cmdShell)) && /\bgit\b[^|;&\n]*\bpush\b/.test(cmdShell);
  const hayPush = consolaC || /\bgit\b[^|;&\n]*\bpush\b/.test(sinLoCitado(cmdShell));
  if (!isPrCreate && !hayPush && !pedidosGh.length) return;

  // ¿Dónde corre cada entrega de este comando? Con el `cd`/`-C` seguidos, no con el cwd de la
  // sesión. `puntos` trae una entrada por entrega; `resuelto:false` es "no sé", y eso NO se
  // convierte en el repo de la sesión: se dice más abajo.
  // `envoltorios: true`: un `time git push` o un `/usr/bin/git push` son un push. Acá se REGISTRA
  // lo que ya pasó, así que reconocer de más no frena a nadie; no verlo sí pierde una
  // retrospectiva (o, peor, la publica como "no pude resolver" habiendo podido).
  // Un `git push` que el filtro grueso vio y el análisis por sentencia no (dentro de un `sh -c "…"`, de un heredoc, de
  // una sustitución) no está en `empujes`: NINGÚN statement tiene forma de `git push`, así que lo más probable es que el
  // comando HABLE de un push en vez de hacerlo — y de eso no se avisa (ver la condición del aviso, más abajo).
  const empujes = hayPush ? destinoGit.destinos(cmdShell, cwd, GIT_PUSH, { envoltorios: true }) : [];
  // En un comando que abre pedidos con `az`, cada pedido con SU repo, o «no sé» (nunca la carpeta de la sesión a ciegas).
  const puntos = isPrCreate ? pedidosDeAz(cmd, cwd) : empujes;

  const anotadas = [];
  // Un pedido de GitHub que no se pudo ubicar (la carpeta o el repo los arma la terminal, o el `--repo` no es el
  // `origin` de esa carpeta ni está clonado en la máquina) tampoco se anota contra el repo de la sesión: se avisa.
  let pedidoSinUbicar = false;
  // El número de cada pedido, de la salida de la herramienta («LOS PEDIDOS ABIERTOS»): uno por pedido, en orden; si no
  // hay uno por pedido, ninguno (atribuir mal un número reclamaría la fusión de otro pedido).
  const numeros = numerosDePedido(event);
  const ghResueltos = pedidosGh.filter((p) => p.resuelto);
  // los de `gh` toman los números de sus direcciones; los de la capa, los de su respuesta (`value.id`)
  const deGh = ghResueltos.filter((p) => !p.capa);
  const deCapa = ghResueltos.filter((p) => p.capa);
  const numeroDe = (p) => {
    const lista = p.capa ? (numeros.capa.length ? numeros.capa : numeros.web) : numeros.web;
    const grupo = p.capa ? deCapa : deGh;
    return lista.length === grupo.length ? lista[grupo.indexOf(p)] : null;
  };
  for (const p of ghResueltos) {
    const e = anotar(event, cmd, { dir: p.dir, st: cmd }, { isPrCreate: true, prTarget: p.target, sha: p.sha, origen: p.origen, pr: numeroDe(p), plataforma: p.plataforma || 'github' });
    if (e) anotadas.push(e);
  }
  if (ghResueltos.length !== pedidosGh.length) pedidoSinUbicar = true;
  // 🔴 Cada entrega se juzga por SÍ MISMA. Un dedup por directorio descartaría entregas
  // que nadie juzgó todavía: con `git push origin dev && git push origin main` desde una
  // sesión parada en dev, el primer push consumiría el repo, `anotar` devolvería null (no nombra main,
  // no está en main) y el segundo —el que SÍ va a main— se saltearía: exit 0, sin entrada y sin
  // aviso. Registrar de menos y en silencio es el peor modo de falla de esta pieza.
  // No hace falta dedup: `anotar` ya se niega a repetir una entry con el mismo repoPath + sha.
  const azResueltos = isPrCreate ? puntos.filter((p) => p.resuelto).length : 0;
  let iAz = 0;
  for (const p of puntos) {
    if (!p.resuelto) continue;
    const pr = isPrCreate && numeros.az.length === azResueltos ? numeros.az[iAz] : null;
    if (isPrCreate) iAz++;
    const e = anotar(event, cmd, p, { isPrCreate, prTarget, sha: p.sha, punta: p.punta, origen: p.origen, pr, plataforma: 'azure' });
    if (e) anotadas.push(e);
  }
  // "No pude saber a qué repo fue" no se publica como si fuera el repo de la sesión — que es
  // exactamente la atribución falsa que este manejo evita. Se dice. Y se dice SÓLO cuando había algo que
  // registrar (el push nombra main/master, o es un PR a main): avisar en cada push a una rama de
  // trabajo con una variable adentro sería el camino corto a TYCON_RETRO_PENDING=0.
  // 🔴 Y SÓLO cuando había un push, no cuando se lo mencionó (no está en `empujes`): medido sobre 3192 comandos Bash
  // reales de 60 días, el aviso por menciones saltaría 28 veces y 26 serían TEXTO — 20 heredocs que describen un
  // push (`cat > … <<'EOF'`), 4 `git stash push -m "… main"`, 1 rama `tmp-direct-push`, 1 `python3 -c` con el push
  // en un string. ~1 falso cada 2-3 días es la vía corta a TYCON_RETRO_PENDING=0. Lo que SÍ tiene forma de git y no se
  // puede ubicar (`git -C "$DEST" push`, `cd "$D" && git push`, el `do git -C $r push` de un
  // `for` — los 2 avisos legítimos de esos 60 días) sigue avisando: no es una mención, es un push
  // que no pude atribuir. Registrar de menos sigue siendo el peor modo de falla de esta pieza, y
  // este recorte no lo toca: de una mención nunca se anota nada, así que no se pierde ni una entrada — sólo el aviso.
  const sinUbicar = (que, comoSeguir) => `retro-pending: no pude resolver a qué repo fue ${que} — NO lo registro contra este repo: sería una atribución falsa. ${comoSeguir}: node "${LATIDO}" --repo <repo> --merge <sha>.`;
  // El pedido que no se ubica no debe nada todavía: sólo se abrió. Se avisa, y no sale como error.
  const azSinUbicar = isPrCreate && puntos.some((p) => !p.resuelto);
  let avisoDelPedido = null;
  if (pedidoSinUbicar || azSinUbicar) {
    const motivosAz = puntos.filter((p) => !p.resuelto && p.motivo).map((p) => p.motivo);
    const que = !pedidoSinUbicar
      ? `ese pedido de merge a main (az repos pr create: ${[...new Set(motivosAz)].join('; ') || 'no se sabe en qué repo corrió'})`
      : 'ese pedido hacia main (la carpeta, el repo o la rama de origen los arma la terminal o no están escritos, o el repo que nombra no es el de esa carpeta y en la máquina no encontré un clon suyo con esa rama, o encontré más de uno)';
    avisoDelPedido = sinUbicar(que, 'No es un error: el pedido sólo se abrió. Queda sin anotar, así que cuando entre a main corré el latido nombrando el repo y el merge');
  }
  // Un empuje a main sí metió algo: sigue saliendo como error, también al lado de un pedido.
  if (empujes.some((p) => !p.resuelto && /\bpush\b[^|;&\n]*\b(main|master)\b/.test(p.st || cmd))) {
    const avisoDelEmpuje = sinUbicar('ese push a main (una variable que el comando no define, o un git adentro de otro comando)', 'Si fue un merge a main, corré el latido nombrando el repo y el merge');
    process.stderr.write(`${[avisoDelEmpuje, avisoDelPedido].filter(Boolean).join('\n')}\n`);
    process.exit(2);
  }
  const labLineas = laboratoriosVistos.map((l) => `retro-pending: push a main desde un repo de LABORATORIO (${l.root}: vive en una carpeta temporal y ${l.por === 'sin-remoto' ? 'no tiene origin' : 'ninguna copia de trabajo fuera de las temporales tiene su remoto'}) — NO lo registro. Si era un merge de verdad, corré el latido: node "${LATIDO}" --repo "${l.root}" --merge ${l.sha || '<sha>'}`);
  if (!anotadas.length && !labLineas.length) {
    // con 0, lo único que le llega al agente después de un comando es el contexto adicional del evento
    if (avisoDelPedido) process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: avisoDelPedido } })}\n`);
    return;
  }
  // stderr + exit 2, no stdout: en PostToolUse el stdout va SOLO al debug log — el
  // agente jamás lo ve. Canal documentado que sí llega al modelo: stderr con exit 2 (la
  // herramienta ya corrió; no bloquea nada, sólo hace visible el aviso).
  const fmt = (e) => `${path.basename(e.repoPath)} @ ${e.sha}`;
  const reclamadas = anotadas.filter((e) => !e.exento);
  const exentas = anotadas.filter((e) => e.exento);
  const lineas = [];
  // un pedido con su número espera a entrar: su latido no se puede escribir todavía (la punta de la rama no está en main)
  for (const e of reclamadas.filter((x) => x.estado === 'esperando')) {
    lineas.push(`retro-pending: pedido ${e.pr} a ${e.branch} anotado (${fmt(e)}): queda esperando que entre. Cuando entre, se pide el latido del commit que deje en ${e.branch}; NO lances el latido ahora.\nCómo seguir: seguí con lo tuyo; cuando el pedido entre, corré el latido que se pida.`);
  }
  // un pedido sin número queda por la punta de su rama, que no está en main: su latido no se puede escribir (sale 2), y la
  // entrada no frena el cierre y sale en el aviso de arranque con su `--correct`. No se pide el latido.
  const sinNumero = reclamadas.filter((x) => x.estado !== 'esperando' && esPedido(x));
  if (sinNumero.length) lineas.push(`retro-pending: no pude leer el número del pedido en la salida de la herramienta (${sinNumero.map(fmt).join(', ')}): la entrada queda por la punta de la rama y no frena. Cuando el pedido entre, corregila con el commit que dejó en main: ${sinNumero.map(comandoDeCorregir).join(' · ')}`);
  const aLatir = reclamadas.filter((x) => x.estado !== 'esperando' && !sinNumero.includes(x));
  if (aLatir.length) lineas.push(`retro-pending: push a ${aLatir[0].branch} registrado (${aLatir.map(fmt).join(', ')}). Antes de cerrar el turno, corré el latido por ese merge (regla 10b — el Stop-gate exige el archivo): ${aLatir.map(launchHint).join(' · ')}`);
  // La exención se DICE, con los archivos: el agente que sigue el paso 10b del skill de merge necesita el
  // contra-aviso, y quien lea el log necesita poder discutir el criterio con el dato a la vista.
  for (const e of exentas) {
    const lista = (e.archivos || []).slice(0, 5).join(', ') + ((e.archivos || []).length > 5 ? ` +${e.archivos.length - 5}` : '');
    lineas.push(`retro-pending: push a ${e.branch} EXENTO de retrospectiva (${fmt(e)}; sólo tests/docs: ${lista}). Queda contado en el ledger; NO lances el latido ni el agente por este push.`);
  }
  lineas.push(...labLineas, ...(avisoDelPedido ? [avisoDelPedido] : []));
  process.stderr.write(lineas.join('\n') + '\n');
  process.exit(2);
}

// ── a qué repo va cada `az repos pr create` hacia main ──────────
// La DETECCIÓN sigue siendo la del lector compartido (az.segmentos sobre el comando entero, con conciencia de comillas);
// acá se averigua el REPO de cada pedido, siguiendo los `cd` del comando: con la sesión en la carpeta que agrupa los
// repos (no es un repo), usar la carpeta de la sesión no dejaría entrada y el hook saldría 0 sin decir nada.
// Por cada pedido hacia main:
//   · la carpeta: la de la sesión con los `cd` del comando seguidos; un `cd` que no se puede resolver es «no sé»;
//   · el repo: si `--repository` es un nombre escrito, el repo cuyo `origin` es ESE repositorio — la carpeta, uno de
//     sus subdirectorios o uno de sus hermanos (mismo padre) y, si ninguno lo es, su clon en la máquina
//     (`clonEnLaMaquina`); si viene en una variable o no viene, el repo de la carpeta;
//   · un repo cuyo `origin` es de OTRO host (GitHub, un servidor propio) no es el de un pedido de Azure: «no sé».
//     Caso: la sesión en un repo de GitHub crea el pedido de Azure de otro repo que no está clonado cerca; anotarlo
//     contra el de GitHub dejaría un pendiente que ninguna retrospectiva cierra. Límite declarado: un Azure DevOps Server propio (no dev.azure.com ni *.visualstudio.com)
//     cuenta como otro host, igual que un repo espejo (origin en GitHub y un segundo remoto de Azure que `az` detecta
//     solo) — los dos avisan de más, ninguno anota de menos en silencio;
//   · sin repo: «no sé» (`resuelto:false`) — quien llama lo dice; nunca se anota contra la carpeta de la sesión, que
//     sería una atribución falsa, igual que para los pushes.
// La punta es la de `--source-branch` si el repo la conoce (local o del remoto), y si no la de HEAD.
/**
 * La identidad del `origin` de un repo, en cuatro estados que NO se mezclan:
 *   `{ estado: 'nombre', nombre }` (de Azure) · `{ estado: 'otro-host', host }` (un remoto que no es de Azure) ·
 *   `{ estado: 'sin-identidad' }` (no tiene origin, o es uno que no es un remoto) · `{ estado: 'error' }` (leerlo falló).
 *   Sólo «sin identidad» deja caer al repo de la carpeta; «otro host» y un error son «no sé».
 */
function identidadDelOrigin(root) {
  let r;
  try { r = resolverRemoto(root); } catch { return { estado: 'error' }; }
  // Sólo un origin de AZURE tiene un nombre comparable con el `--repository` de `az repos`. Uno de GitHub (u otro host)
  // dice que el repo NO es de Azure: un pedido de Azure no puede ser suyo.
  if (r && r.id && r.id.nombre && r.id.org) return { estado: 'nombre', nombre: String(r.id.nombre).toLowerCase() };
  if (r && r.id) return { estado: 'otro-host', host: r.id.host || 'otro host' };
  if (r && r.por === 'sin-origin') {
    // el lector compartido da «sin origin» también cuando git FALLÓ al leerlo (tope de tiempo, un candado): se confirma
    // que de verdad no hay origin; si git no contesta o lo lista, es «no sé», no la carpeta (revisores del ajuste D6)
    const remotos = gitOrNull(r.dir || root, ['remote']);
    if (remotos === null || remotos.split(/\r?\n/).includes('origin')) return { estado: 'error' };
    return { estado: 'sin-identidad' };
  }
  if (r && r.por === 'remoto-ilegible') return { estado: 'sin-identidad' };
  return { estado: 'error' };   // tope de saltos o una respuesta que no se entiende
}
function raizGit(dir) { return dir && fs.existsSync(dir) ? git(dir, ['rev-parse', '--show-toplevel']) : null; }
/** ¿git no pudo contestar en una carpeta que SÍ parece un repo (tiene .git)? — dueño distinto, safe.directory, git roto */
function gitNoContesto(dir) { return Boolean(dir) && fs.existsSync(path.join(dir, '.git')) && !raizGit(dir); }
function subcarpetas(dir, errores) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => path.join(dir, e.name)); }
  catch (e) { errores.push(`no pude listar ${dir} (${e.code || e.message})`); return []; }
}
/**
 * El repo cuyo origin se llama `nombre`, buscando en la carpeta, sus hijos y sus hermanos: `{ root, errores }`, con
 * `root` null si no está. `errores` junta lo que no se pudo mirar (una carpeta que no se lista, un origin que no se lee),
 * para que el «no pude resolver» diga el motivo real y no «ningún repo con ese origin».
 */
function repoPorNombre(dir, nombre) {
  const buscado = String(nombre).toLowerCase();
  const errores = [];
  const propia = raizGit(dir);
  const padre = path.dirname(propia || dir);
  const candidatas = [propia, ...subcarpetas(dir, errores), ...subcarpetas(padre, errores)].filter(Boolean);
  const vistas = new Set();
  for (const c of candidatas) {
    const root = raizGit(c);
    if (!root && gitNoContesto(c)) { errores.push(`git no pudo leer ${c}`); continue; }
    if (!root || vistas.has(root)) continue;
    vistas.add(root);
    const id = identidadDelOrigin(root);
    if (id.estado === 'nombre' && id.nombre === buscado) return { root, errores };
    if (id.estado === 'error') errores.push(`no pude leer el origin de ${root}`);
  }
  return { root: null, errores };
}
/**
 * Con la sesión en la carpeta que agrupa los repos de un producto (no es un repo): el repo de una subcarpeta DIRECTA
 * cuyo `origin` es `ruta` (la de `identidadRemoto`). Sólo si hay exactamente uno; ninguno o dos es null («sin ubicar»).
 * El nombre de la carpeta nunca cuenta: dos copias del mismo repo son dos candidatos, no una elección.
 */
function hijoConOrigen(dir, ruta) {
  if (!ruta || !fs.existsSync(dir)) return null;
  const hallados = [];
  for (const c of subcarpetas(dir, [])) {
    const root = raizGit(c);
    if (!root || real(root) !== real(c)) continue;
    const origen = identidadRemoto(git(root, ['remote', 'get-url', 'origin']));
    if (origen && origen.ruta === ruta) hallados.push(root);
  }
  return hallados.length === 1 ? hallados[0] : null;
}
/**
 * La copia de trabajo del repo `ruta` (`dueño/repo`) que tiene la rama `rama`, buscada desde la carpeta `desde`: el clon
 * que se llama como el repo, al lado de `desde` o adentro, con ese `origin`, y entre sus copias (`git worktree list`) la
 * única con esa rama. Sin rama, sin clon o con más de una copia, null: no se adivina.
 */
function copiaConLaRama(desde, ruta, rama) {
  if (!rama || !ruta) return null;
  const nombre = ruta.split('/').pop();
  for (const base of [path.dirname(desde), desde]) {
    const cand = path.join(base, nombre);
    const r = raizGit(cand);
    if (!r || real(r) !== real(cand)) continue;
    const origen = identidadRemoto(git(r, ['remote', 'get-url', 'origin']));
    if (!origen || origen.ruta !== ruta) continue;
    const copias = String(git(r, ['worktree', 'list', '--porcelain']) || '').split(/\n\s*\n/)
      .map((b) => ({ dir: (/^worktree (.+)$/m.exec(b) || [])[1], rama: (/^branch refs\/heads\/(.+)$/m.exec(b) || [])[1] }))
      .filter((x) => x.dir && x.rama === rama);
    return copias.length === 1 ? copias[0].dir : null;
  }
  return null;
}
function pedidosDeAz(cmd, base) {
  const out = [];
  let statements = [];
  let errorAlRecorrer = null;
  try { statements = destinoGit.recorrer(cmd, base).statements; } catch (e) { statements = []; errorAlRecorrer = (e && e.message) || String(e); }
  for (const s of statements) {
    // Un error al leer UNA sentencia no puede perder el pedido en silencio (el `catch` de main sale 0): se dice.
    try {
      const p = pedidoDeUnaSentencia(s);
      if (p) out.push(p);
    } catch (e) {
      out.push({ resuelto: false, st: s.st, motivo: `error al leer el pedido (${(e && e.message) || e})` });
    }
  }
  // El lector de sentencias no ubicó el pedido (adentro de otro comando, de un heredoc): no se sabe dónde corrió.
  if (!out.length) {
    out.push({ resuelto: false, st: cmd, motivo: errorAlRecorrer ? `no pude leer el comando (${errorAlRecorrer})` : 'el pedido está adentro de otro comando' });
  }
  return out;
}

/** El punto de UNA sentencia `az repos pr create` hacia main, o null si la sentencia no es eso. */
function pedidoDeUnaSentencia(s) {
  {
    if (s.esCd || !az.pareceAzPr(s.st)) return null;
    const seg = az.segmentos(s.st).find((x) => az.verboDePr(x) === 'create');
    if (!seg) return null;
    if (!esPrincipal(az.flagDe(seg, 'target-branch', 't'))) return null;
    if (!s.dir) return { resuelto: false, st: s.st, motivo: 'un cd que no se pudo seguir' };
    // el valor de una opción si está escrito; null si no vino o si lo arma la terminal
    const literal = (nombre, corta) => { const v = az.flagDe(seg, nombre, corta); return v && !/[$`]/.test(v) && v !== 'true' ? v : null; };
    const escrito = literal('repository', 'r');
    let root = null;
    let motivo = null;
    if (escrito) {
      const busqueda = repoPorNombre(s.dir, escrito);
      // Lejos de la carpeta el nombre solo no alcanza (se repite entre productos): la organización y el proyecto también
      // tienen que estar escritos y ser los del `origin`.
      const org = az.orgName(literal('organization', '') || literal('org', ''));
      const proyecto = String(literal('project', 'p') || '').toLowerCase();
      const rama = literal('source-branch', 's');
      const seBuscaLejos = Boolean(org && proyecto && rama);
      root = busqueda.root || (seBuscaLejos ? clonEnLaMaquina(`${org}/${proyecto}/${escrito.toLowerCase()}`, rama, (v) => Boolean(v.project)) : null);
      // Sin coincidencia, el repo de la carpeta vale SÓLO si su origin no se puede leer (sin origin, o uno que no es un
      // remoto): ahí no hay identidad que contradiga al --repository.
      const propia = root ? null : raizGit(s.dir);
      const idPropia = propia ? identidadDelOrigin(propia) : null;
      if (idPropia && idPropia.estado === 'sin-identidad') root = propia;
      if (!root) {
        if (idPropia && idPropia.estado === 'error') busqueda.errores.push(`no pude leer el origin de ${propia}`);
        if (!propia && gitNoContesto(s.dir)) busqueda.errores.push(`git no pudo leer ${s.dir}`);
        const errores = [...new Set(busqueda.errores)];
        const noMirado = errores.length ? ` (y hubo lo que no pude mirar — ${errores.slice(0, 3).join('; ')})` : '';
        motivo = idPropia && idPropia.estado === 'otro-host'
          ? `--repository ${escrito} es un repo de Azure que no encontré en la carpeta, sus hijos ni sus hermanos${noMirado}, y el origin de ${propia} es de ${idPropia.host}: no pude saber de qué repo es`
          : errores.length
            ? `--repository ${escrito}: no lo encontré y hubo lo que no pude mirar — ${errores.slice(0, 3).join('; ')}`
            : `--repository ${escrito}: ningún repo con ese origin en la carpeta, sus hijos ni sus hermanos${seBuscaLejos ? ', y en la máquina no encontré un clon suyo con esa rama, o encontré más de uno' : ''}`;
      }
    } else {
      root = raizGit(s.dir);
      const idCarpeta = root ? identidadDelOrigin(root) : null;
      if (idCarpeta && idCarpeta.estado === 'otro-host') {
        motivo = `el origin de ${root} es de ${idCarpeta.host}, no de Azure, y --repository no nombra un repo: no pude saber de qué repo es`;
        root = null;
      } else if (idCarpeta && idCarpeta.estado === 'error') {
        motivo = `no pude leer el origin de ${root} y --repository no nombra un repo: no pude saber de qué repo es`;
        root = null;
      } else if (!root) {
        motivo = gitNoContesto(s.dir)
          ? `git no pudo leer ${s.dir} (¿otro dueño o safe.directory?) y --repository no nombra un repo`
          : 'la carpeta del comando no es un repo y --repository no nombra uno';
      }
    }
    if (!root) return { resuelto: false, st: s.st, motivo };
    const fuente = az.flagDe(seg, 'source-branch', 's');
    const legible = fuente && !/[$`]/.test(fuente);
    // sin --source-branch, `az` usa la rama en la que está la carpeta
    const sha = legible ? puntaDeLaRama(root, fuente) : (fuente ? null : puntaDeLaRamaActual(root));
    // Sin la rama de --source-branch en este clon, la punta es la de HEAD, y la entrada lo dice (`punta`): puede no ser
    // lo que se mergea. No es un «no sé» que frene: HEAD es la mejor punta conocida y el merge sí fue de este repo.
    const punta = sha ? null : (legible ? `HEAD: la rama ${fuente} no está en este clon` : 'HEAD: el pedido no nombra --source-branch legible');
    const origen = legible ? ramaCorta(fuente) : (fuente ? null : git(root, ['rev-parse', '--abbrev-ref', 'HEAD']) || null);
    return { resuelto: true, dir: root, st: s.st, sha, punta, origen };
  }
}

// ── los pedidos de GitHub ──────────────────────────────────────────────────────────────────────────
// Un repo que vive en GitHub entrega con `gh pr create` hacia la rama principal, como uno de Azure con
// `az repos pr create`. Sin esto, ahí ningún merge por pedido deja entrada y la retrospectiva vuelve a
// depender de que alguien se acordara. El comando lo lee el lector COMPARTIDO de `gh` (el de su conector, pedido por
// scripts/lib/command-readers.js; el mismo del freno antes de publicar): acá no hay otro regex.
// 🔴 Este hook viaja suelto (el banco y las pruebas lo copian con sus librerías, a mano): el lector se carga
// sólo si el comando parece traer un `gh` y si el cargador y el lector están en su árbol. Sin ellos, calla.
function lectorDeGh(cmd) {
  if (!/gh/i.test(cmd)) return null;   // el descarte barato; si el comando trae un `gh` lo decide el lector, no otro regex
  const cargador = path.join(__dirname, '..', 'lib', 'command-readers.js');
  if (!fs.existsSync(cargador)) return null;
  const lector = require(cargador).buscarLector('gh');
  return lector && lector.pareceGh(cmd) ? lector : null;
}

/** La rama a la que va un pedido que no trae `--base`: la que dice git en local, sin red. `null` = no lo dice. */
function basePorDefecto(dir, rama) {
  // `gh` mira primero `branch.<rama>.gh-merge-base`, y si no la rama por defecto del repo
  const propia = rama ? gitOrNull(dir, ['config', '--get', `branch.${rama}.gh-merge-base`]) : null;
  if (propia) return propia;
  const remota = gitOrNull(dir, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  return remota ? remota.replace(/^origin\//, '') : null;
}

/**
 * Los `gh pr create` (o `gh pr new`) de un comando que son una entrega hacia la rama principal.
 * Cada uno: `{ resuelto: true, dir, target, sha }`, o `{ resuelto: false }` si no se sabe en qué carpeta corre o
 * a qué repo va — eso NO se convierte en el repo de la sesión: quien llama lo dice y no anota.
 *   · base `main`/`master` literal → se anota · otra rama literal → no es una entrega
 *   · sin `--base` → lo que diga git en local; si no dice nada, la principal · base que arma la terminal → la principal
 *     (de más, nunca de menos: lo caro de esta pieza es anotar de menos y en silencio)
 *   · un simulacro (`--dry-run`) y un pedido de ayuda (`--help`) no crean nada
 *   · un `gh` MENCIONADO como argumento de otro programa (`echo gh pr create`, un buscador) no es un pedido: ni se
 *     anota ni se avisa; uno que otro programa LANZA (`xargs gh …`) sí corre, y no se sabe desde dónde: se dice
 *   · un `gh` que el lector no pudo leer (adentro de un `bash -c "…"`) no se ve: límite declarado
 */
function pedidosDeGh(cmd, cwd, powershell) {
  const lector = lectorDeGh(cmd);
  if (!lector) return [];
  const out = [];
  for (const c of lector.comandosGh(cmd, 0, { powershell })) {
    // el verbo puede venir después de la opción del repo (`gh pr -R dueño/repo create`): el lector lo da aparte
    const verbo = c.verbo || c.verboTrasOpciones;
    if (c.grupo !== 'pr' || (verbo !== 'create' && verbo !== 'new') || c.lectura || c.simulacro) continue;
    if (c.porOtroPrograma && !c.loLanzaOtro) continue;
    if (c.base && !/^(main|master)$/.test(c.base)) continue;
    const propia = c.head && !c.head.includes(':') ? c.head : null;
    // sin saber la carpeta, alcanza con el repo y la rama escritos: abajo se comprueba que el `origin` sea ese repo
    if (c.repoDesconocido || ((c.cwdDesconocido || c.cdIncierto) && !(c.repo && propia))) { out.push({ resuelto: false }); continue; }
    // los `cd` literales de la línea, en orden
    const dir = (c.cds || []).reduce((d, paso) => path.resolve(d, rutaEscrita(paso)), cwd);
    // desde la carpeta que agrupa los repos, `--repo` elige al hijo cuyo origin es ese repo
    let root = git(dir, ['rev-parse', '--show-toplevel']) || (c.repo ? hijoConOrigen(dir, c.repo) : null);
    if (c.repo) {
      // `--repo`/`GH_REPO` nombran un repo: si no es el `origin` de esta carpeta, el pedido es de OTRO repo. Se busca su
      // copia por la rama de `--head` (el clon de ese repo al lado de esta carpeta, y la copia de trabajo con esa rama)
      // y, si no está cerca, su clon en la máquina; sin uno solo, no se sabe dónde corre
      const origen = root ? identidadRemoto(git(root, ['remote', 'get-url', 'origin'])) : null;
      if (!origen || origen.ruta !== c.repo) {
        // acá un repo es `dueño/repo`, sin proyecto: así lo da la capa sólo si vive en la plataforma de este comando
        root = copiaConLaRama(root || dir, c.repo, propia) || clonEnLaMaquina(c.repo, propia, (v) => Boolean(v.org) && !v.project);
      }
    }
    if (!root) { out.push({ resuelto: false }); continue; }
    // la punta: la de la rama de `--head` o, sin `--head`, la de la rama en la que está la carpeta; con `dueño:rama` es
    // la de otro repo, y si no está en ningún lado, la de HEAD
    const puntaPropia = propia && puntaDeLaRama(root, propia);
    const rama = puntaPropia ? ramaCorta(propia) : git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
    let target = c.base;
    if (!target) {
      // una base que arma la terminal —o que quedó después de donde el lector tuvo que cortar— «no se sabe»: la principal
      const noSeSabe = c.baseDesconocida || c.cortado;
      const porDefecto = noSeSabe ? null : basePorDefecto(root, rama);
      if (porDefecto && !/^(main|master)$/.test(porDefecto)) continue;
      target = porDefecto || 'main';
    }
    out.push({ resuelto: true, dir: root, target, sha: puntaPropia || (c.head || c.headDesconocida ? null : puntaDeLaRamaActual(root)),
      origen: c.head || c.headDesconocida ? (propia ? ramaCorta(propia) : null) : rama });
  }
  return out;
}

/**
 * Los pedidos que abre la capa de plataforma (`platform.js change-request open`) hacia la rama principal, con la misma
 * forma que `pedidosDeGh`. El repo de `--repo` tiene que ser el `origin` de la carpeta; si la carpeta no es un repo, el
 * de exactamente una de sus subcarpetas directas; o el de un solo clon en la máquina, si `--repo` nombra la plataforma. Si
 * no, o si un `cd` lo arma la terminal, el pedido queda «sin ubicar».
 */
function pedidosDeCapa(cmd, cwd) {
  if (!/platform\.js/.test(cmd)) return [];
  const out = [];
  let dir = cwd;
  let dirIncierto = false;
  for (const seg of az.segmentos(cmd)) {
    const t = seg.map((x) => x.texto);
    if (t[0] === 'cd') {
      if (seg.length === 2 && !seg[1].expande) dir = path.resolve(dir, rutaEscrita(t[1]));
      else dirIncierto = true;
      continue;
    }
    const i = t.findIndex((x) => /(^|[\\/])platform\.js$/.test(x));
    if (i < 0 || !(t[i + 1] === 'change-request.open' || (t[i + 1] === 'change-request' && t[i + 2] === 'open'))) continue;
    const valor = (n) => { const k = t.indexOf(n, i); return k >= 0 ? t[k + 1] : undefined; };
    let args = null;
    const a = valor('--args');
    try { args = a ? JSON.parse(a.startsWith('@') ? fs.readFileSync(path.resolve(dir, rutaEscrita(a.slice(1))), 'utf8') : a) : null; } catch { args = null; }
    if (!args || typeof args.targetBranch !== 'string') { out.push({ resuelto: false }); continue; }
    if (!esPrincipal(args.targetBranch)) continue;
    if (dirIncierto) { out.push({ resuelto: false }); continue; }
    let repo = null;
    const crudo = valor('--repo');
    try { repo = crudo && crudo.trim().startsWith('{') ? JSON.parse(crudo) : null; } catch { repo = null; }
    // un repo que vive en grupos (`namespace`) se nombra como lo nombra la capa (`grupo/sub/repo`), que es la ruta de su
    // origin; el de Azure y el de GitHub, como siempre
    const enGrupos = repo && typeof repo === 'object' && repo.namespace ? capaDePlataforma() : null;
    const quiere = (enGrupos ? enGrupos.nameOf(enGrupos.repoOf(repo)) : repo ? [repo.org, repo.project, repo.repo].filter(Boolean).join('/') : String(crudo || '')).toLowerCase();
    const rama = typeof args.sourceBranch === 'string' ? ramaCorta(args.sourceBranch) : null;
    const origenDe = (d) => (d ? identidadRemoto(git(d, ['remote', 'get-url', 'origin'])) : null);
    // desde la carpeta que agrupa los repos, `--repo` elige al hijo cuyo origin es ese repo
    let root = git(dir, ['rev-parse', '--show-toplevel']) || hijoConOrigen(dir, quiere);
    let origen = origenDe(root);
    if (quiere && (!origen || origen.ruta !== quiere)) {
      // el repo no está acá: su clon en la máquina, si `--repo` dice también en qué plataforma vive
      root = repo && repo.platform ? clonEnLaMaquina(quiere, rama, (v) => v.platform === repo.platform) : null;
      origen = origenDe(root);
    }
    if (!quiere || !origen || origen.ruta !== quiere) { out.push({ resuelto: false }); continue; }
    // la plataforma y, si el `--repo` nombra su servidor, que sea el del origin: los dice la identidad de la capa
    const deLaCapa = enGrupos || !origen.org ? identidadParaLaCapa(root).valor : null;
    if (enGrupos && (!deLaCapa || (repo.host !== undefined && repo.host !== null && String(origen.host || '').toLowerCase() !== String(repo.host).toLowerCase()))) {
      out.push({ resuelto: false });
      continue;
    }
    out.push({ resuelto: true, dir: root, target: ramaCorta(args.targetBranch), sha: rama ? puntaDeLaRama(root, rama) : puntaDeLaRamaActual(root),
      origen: rama || git(root, ['rev-parse', '--abbrev-ref', 'HEAD']) || null, plataforma: (deLaCapa && deLaCapa.platform) || (origen.org ? 'azure' : 'github'), capa: true });
  }
  return out;
}

/**
 * ¿Este repo debe retrospectiva? Un repo bajo el arnés (`.tycon/` o artefactos del pipeline en la raíz) sí; un repo
 * suelto no. Los repos DEL arnés trabajan por historia, pipeline y pedido, y deben retrospectiva como cualquier
 * producto ("QUIÉN ES EL ARNÉS", en la cabecera): se reconocen SÓLO por su `origin`, porque el público no tiene
 * `.tycon/` ni `.advisors/`. Uno reconocido por el nombre de la carpeta (sin `origin`, o sin identidades de
 * referencia) no alcanza: una carpeta con ese nombre puede ser un repo suelto. La usan `anotar` y `--judge`, para que
 * el juicio conteste lo mismo que el gancho.
 */
function debeRetrospectiva(root) {
  const delArnes = juzgarRepo(root);
  if (delArnes.arnes && delArnes.por === 'remoto') return true;
  return fs.existsSync(path.join(root, '.tycon')) || fs.existsSync(path.join(root, '.advisors'));
}

// Con `simple` y una rama de seguimiento de otro nombre, git rechaza el empuje: no llega a ninguna rama, tampoco a main.
const EMPUJE_RECHAZADO = '(git lo rechaza)';

/**
 * La rama a la que llega el `git push` de la sentencia `st`, o null si no se puede saber. Con refspec, su destino
 * (`a:b` va a `b`, `HEAD` es la rama de HEAD, `refs/heads/` se saca; si alguno llega a main, main). Sin refspec, lo
 * decide `push.default` (de fábrica `simple`): `current` empuja a la rama del mismo nombre; `simple`, `upstream` y
 * `tracking`, a la rama de seguimiento (con otro nombre, `simple` lo rechaza: tampoco llega a la rama de HEAD).
 * Indeterminables: `--all`, `--mirror`, `--tags`, `--delete`, un borrado `:x`, un comodín, `matching`, HEAD sin
 * seguimiento o separado, y cualquier palabra que no sea un nombre escrito tal cual (una variable, una sustitución, `@`).
 * `-u` / `--set-upstream` y las redirecciones no cambian el destino. El verbo se busca después de `git` y de sus opciones:
 * `-c push.default=…` no es el `push`, y dice el modo de este comando.
 */
function destinoDelEmpuje(root, st, branch) {
  let palabras = null;
  let modoDelComando = null;
  for (const t of st.split(/[|;&\n]/)) {
    const ws = t.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/^['"]|['"]$/g, ''));
    const g = ws.findIndex((w) => /(^|\/)git$/.test(w));
    if (g < 0) continue;
    let v = g + 1;
    let modo = null;
    while (v < ws.length && ws[v].startsWith('-')) {
      if (ws[v] === '-c') { const c = /^push\.default=(.*)$/i.exec(ws[v + 1] || ''); if (c) modo = c[1]; v += 2; }
      else if (/^(-C|--git-dir|--work-tree|--namespace|--config-env)$/.test(ws[v])) v += 2;
      else v++;
    }
    if (ws[v] === 'push') { palabras = ws.slice(v + 1); modoDelComando = modo; break; }
  }
  if (!palabras) return null;
  const posicionales = [];
  for (let i = 0; i < palabras.length; i++) {
    const w = palabras[i];
    if (/^\d*[<>]/.test(w)) { if (/^\d*(>>?|<)$/.test(w)) i++; continue; }
    if (/^(--all|--mirror|--tags|--delete|-d|--prune)$/.test(w)) return null;
    if (/^(-o|--push-option|--repo|--receive-pack|--exec)$/.test(w)) { i++; continue; }
    if (!w.startsWith('-')) posicionales.push(w);
  }
  if (posicionales.length && /[$`()\\#]/.test(posicionales[0])) return null;
  const refspecs = posicionales.slice(1);
  if (refspecs.length) {
    const destinos = [];
    for (const crudo of refspecs) {
      if (!/^\+?[\w./-]*(:[\w./-]*)?$/.test(crudo)) return null;
      const r = crudo.replace(/^\+/, '');
      const i = r.indexOf(':');
      const src = i >= 0 ? r.slice(0, i) : r;
      const dst = i >= 0 ? r.slice(i + 1) : r;
      if (!src || !dst) return null;
      const d = (dst === 'HEAD' ? branch : dst).replace(/^refs\/heads\//, '');
      if (!d || d === 'HEAD') return null;
      destinos.push(d);
    }
    return destinos.find((d) => /^(main|master)$/.test(d)) || destinos[0];
  }
  if (!branch || branch === 'HEAD') return null;
  const modo = modoDelComando || git(root, ['config', '--get', 'push.default']) || 'simple';
  if (modo === 'current') return branch;
  if (!['simple', 'upstream', 'tracking'].includes(modo)) return null;
  const sigue = git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  if (!sigue || !sigue.includes('/')) return null;
  const rama = sigue.slice(sigue.indexOf('/') + 1);
  return modo === 'simple' && rama !== branch ? EMPUJE_RECHAZADO : rama;
}

/** Anota UNA entrega en el ledger. Devuelve la entry escrita, o null si no correspondía. */
function anotar(event, cmd, punto, ctx) {
  const root = git(punto.dir, ['rev-parse', '--show-toplevel']);
  if (!root) return null;
  if (!debeRetrospectiva(root)) return null;
  // La rama y el destino se leen de LA SENTENCIA, no del comando entero: una línea con dos pushes
  // a ramas distintas habla de las dos, y cada repo tiene que juzgarse por lo suyo.
  const st = punto.st || cmd;
  const branch = git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  // `main` tiene que ser un REFSPEC suelto (`origin main`, `HEAD:main`, `HEAD:refs/heads/main`), no un
  // pedazo del nombre de otra rama. Con `\bmain\b` el guion cuenta como borde de palabra, y el push de la
  // rama `chore/bajar-main-a-dev` se anotaría como push a main con la punta vieja de origin/main (bench
  // `quiet-push-de-una-rama-con-main-en-el-nombre`).
  const mentionsMain = /\bpush\b[^|;&\n]*(?:[\s:"']|refs\/heads\/)(main|master)(?=$|[\s;&|"'])/.test(st);
  const onMain = /^(main|master)$/.test(branch) && !/\bpush\b[^|;&\n]*\b(dev|develop|feat|feature|fix|hotfix|release)\b/.test(st);
  // el destino del empuje, cuando se sabe, decide: con HEAD en main, `git push origin otra` o
  // `main:otra` no llegan a main. Cuando no se sabe, como antes: ante la duda, se pide el latido
  const destino = ctx.isPrCreate ? null : destinoDelEmpuje(root, st, branch);
  const vaAMain = destino ? /^(main|master)$/.test(destino) : mentionsMain || onMain;
  if (!ctx.isPrCreate && !vaAMain) return null;
  // Un repo de laboratorio no debe retrospectiva: no se anota, y `record` lo dice (cabecera, «LOS REPOS DE LABORATORIO»).
  const lab = juzgarLaboratorio(root);
  if (lab.laboratorio) { laboratoriosVistos.push({ root, sha: git(root, ['rev-parse', 'HEAD']).slice(0, 12), ...lab }); return null; }
  const target = ctx.prTarget === 'master' || (!ctx.isPrCreate && (/\bmaster\b/.test(st) || branch === 'master')) ? 'master' : 'main';
  // Qué trajo el push. Se decide
  // sobre el repo al que se empujó, antes de leer la sha. Sólo para pushes: en el modo PR el merge lo
  // hace ADO y acá no hay rango que leer. Salida de retro → sin entrada. Sólo tests/docs →
  // entrada EXENTA (constancia + cuenta). Cualquier otra cosa → entrada que pide retrospectiva.
  const juicio = ctx.isPrCreate ? null : juzgarPush(root, target);
  if (juicio && juicio.retro) return null;
  // Para un PR el merge todavía no existe: el sha que identifica la entrega es la punta de la
  // SOURCE (lo que ADO va a mergear), no origin/main (que sigue en el estado previo).
  // Para un push, `origin/<target>` se lee EN EL REPO AL QUE SE EMPUJÓ, que el push acaba de
  // actualizar: la sha stale del incidente venía de leerla en el checkout equivocado, no de la ref.
  // (Un pedido de GitHub puede nombrar su rama con `--head`: ahí la punta es la de ESA rama, y llega en `ctx.sha`.)
  const sha = ctx.isPrCreate
    ? (ctx.sha || git(root, ['rev-parse', 'HEAD']))
    : (git(root, ['rev-parse', `origin/${target}`]) || git(root, ['rev-parse', target]) || git(root, ['rev-parse', 'HEAD']));
  if (!sha) return null;
  // `branch` es la rama DESTINO; la de origen va aparte, antes de `cmd` (quien lee el registro espera `cmd` al final de
  // la entrada que pide retrospectiva). Un pedido sin la rama a la vista no la inventa.
  const origen = ctx.isPrCreate ? ctx.origen : branch;
  // un pedido con su número queda esperando que entre («LOS PEDIDOS ABIERTOS»)
  const pedido = ctx.isPrCreate && Number.isInteger(ctx.pr) ? { pr: ctx.pr, plataforma: ctx.plataforma || 'azure', estado: 'esperando' } : {};
  const entry = { ts: new Date().toISOString(), sessionId: sessionIdOf(event), repoPath: root, sha: sha.slice(0, 12), branch: target,
    ...(origen && origen !== 'HEAD' ? { origen } : {}), ...pedido, ...(ctx.isPrCreate ? { entrega: 'pedido' } : {}), cmd: cmd.slice(0, 120) };
  if (juicio && juicio.exento) Object.assign(entry, { exento: juicio.exento, motivo: juicio.motivo, commits: juicio.commits, archivos: juicio.archivos.slice(0, 40) });
  if (ctx.isPrCreate && !ctx.sha && ctx.punta) entry.punta = ctx.punta;   // la punta cayó a HEAD, dicho
  const principal = carpetaPrincipal(root);
  if (principal && real(principal) !== real(root)) entry.principal = principal;
  // la misma entrega anotada desde otra copia del mismo repo (otro worktree) no se anota dos veces, salvo que la nueva
  // traiga el número del pedido que la anterior no tenía
  const mismaEntrega = (e) => e.sha === entry.sha && (e.repoPath === root || identidadDeRepo(e) === identidadDeRepo(entry));
  if (readJsonl(LEDGER).some((e) => mismaEntrega(e) && (e.repoPath === root || e.pr || !entry.pr))) return null;
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.appendFileSync(LEDGER, JSON.stringify(entry) + '\n', 'utf8');
  return entry;
}

// ── ¿qué trajo este push? salida de retro · sólo tests/docs · o algo que pide retrospectiva ─────
// Un solo lector del rango
// `origin/<target>@{1}..origin/<target>` —el reflog del remote-tracking ref, que el propio push acaba de
// mover— y tres preguntas
// sobre él, en este orden: ¿todo es salida de retro? ¿cierra una story? ¿todo es tests/docs?
// Alcanza con UNA entrada del reflog: cada una guarda el valor viejo, así que en un clon fresco `@{1}`
// tras el primer push es donde estaba el remoto (git avisa "only has 1 entries" por stderr y resuelve
// igual). Sin entrada no hay rango —`core.logAllRefUpdates=false`, remoto que no se llama origin— y
// "no sé" se contesta SIN exención: se registra, como siempre. No se usa el reflog de la rama LOCAL a
// propósito: `main@{1}` es el commit anterior de la máquina, no lo que había en el remoto, y diría
// "trajo un commit" de un push que trajo cinco — hacia MENOS control.
// Así se titulan los commits de salida del capturer (los reales de este repo: `chore(retro 2.6): …`,
// `chore(retro 4.2): …`, `chore(retro): …`): el `\b` deja pasar `chore(retro):` y `chore(retro 2.6):`,
// no `chore(retrospectiva)`. Es una convención de mensaje (un commit titulado así a mano la esquiva —
// el mismo precio que `[skip ci]`); la exención por tests/docs, en cambio, mira ARCHIVOS.
const COMMIT_DE_RETRO = /^chore\(retro\b/;
// Lo que exime por ARCHIVO. Segmentos de directorio, no sufijos: `scripts/tests/x.sh`, `src/__tests__/a.tsx`
// y `tests/e2e/b.spec.ts` sí; un `foo.test.js` suelto en `src/` NO (hacia más control, límite declarado).
const DIR_DE_TESTS = /^(?:.*\/)?(?:tests|__tests__)\/.+/;
function archivoExento(f) {
  return DIR_DE_TESTS.test(f) || /\.md$/i.test(f) || /^\.dashboard\//.test(f) || /^\.engram\//.test(f);
}
/**
 * @returns {{rango:boolean, retro:boolean, exento:null|'solo-tests-docs', archivos:string[], commits:number, motivo:string}}
 *   rango:false → no se pudo saber qué trajo el push (se registra, sin exención).
 *   retro:true  → todos los commits son salida de una retrospectiva (sin entrada).
 *   exento      → 'solo-tests-docs' o null; `motivo` dice por qué en castellano.
 */
function juzgarPush(root, target) {
  const antes = git(root, ['rev-parse', '--verify', '-q', `origin/${target}@{1}`]);
  const ahora = git(root, ['rev-parse', '--verify', '-q', `origin/${target}`]);
  if (!antes || !ahora) return sinRango(`sin reflog de origin/${target}: no sé qué trajo el push`);
  if (antes === ahora) return sinRango(`el push no movió origin/${target}`);
  return juzgarRango(root, antes, ahora);
}
function sinRango(motivo) { return { rango: false, retro: false, exento: null, archivos: [], commits: 0, motivo }; }
/** Lo mismo que `juzgarPush`, sobre el rango `antes..ahora` ya resuelto (dos commits). */
function juzgarRango(root, antes, ahora) {
  const nada = sinRango;
  const asuntos = git(root, ['log', '--format=%s', `${antes}..${ahora}`]).split('\n').filter(Boolean);
  // Un rango VACÍO no es "todos son de retro" ni "no tocó nada": `[].every` daría true y eximiría un
  // push del que no se sabe nada. Cero commits, o un `git log` que falló, → se registra.
  if (!asuntos.length) return nada('rango vacío o ilegible');
  const juicio = (retro, exento, archivos, motivo) => ({ rango: true, retro, exento, archivos, commits: asuntos.length, motivo });
  if (asuntos.every((s) => COMMIT_DE_RETRO.test(s))) return juicio(true, null, [], 'todos los commits son salida de una retrospectiva');
  // Unión de los archivos de TODOS los commits del rango (no el diff neto: un archivo tocado y revertido
  // adentro del mismo push también cuenta — hacia más control). `gitOrNull`: un git que falla es "no sé".
  const salida = gitOrNull(root, ['log', '--name-only', '--format=', `${antes}..${ahora}`]);
  if (salida === null) return juicio(false, null, [], 'no pude listar los archivos del push');
  const archivos = [...new Set(salida.split('\n').map((l) => l.trim()).filter(Boolean))].sort();
  if (!archivos.length) return juicio(false, null, archivos, 'el push no lista archivos (commits vacíos)');
  // Cierra una story → NUNCA exento, aunque todo sea .md: evidencia bajo .advisors/ (pipeline-runs,
  // dod-runtime, review-roster) o un `status:` que cambia en un .md (el frontmatter de una story).
  if (archivos.some((f) => /^\.advisors\//.test(f))) return juicio(false, null, archivos, 'trae evidencia bajo .advisors/ (cierra una story)');
  const md = archivos.filter((f) => /\.md$/i.test(f));
  if (md.length) {
    // `-G` lista los commits cuyo diff tiene una línea que empieza con `status:` (agregada o quitada):
    // salida chica aunque el push traiga cien documentos. Si git falla, no se exime.
    const conStatus = gitOrNull(root, ['log', '--format=%H', '-G^status:', `${antes}..${ahora}`, '--', ...md]);
    if (conStatus === null) return juicio(false, null, archivos, 'no pude leer los .md del push');
    if (conStatus) return juicio(false, null, archivos, 'cambia un status: en un .md (story)');
  }
  const noExentos = archivos.filter((f) => !archivoExento(f));
  if (noExentos.length) return juicio(false, null, archivos, `toca algo que no es tests/docs: ${noExentos.slice(0, 3).join(', ')}`);
  return juicio(false, 'solo-tests-docs', archivos, 'sólo tests/docs/.dashboard/.engram, sin cerrar story');
}

// ── gate (Stop) ────────────────────────────────────────────────────────────────────────────────
// Cada merge pendiente se paga con SU archivo de métricas: `estadoDelRegistro()` ya sacó los
// cubiertos por `coveredByMetrics` y los exentos, así que acá sólo se decide A QUIÉN reclamar. Un
// capturer lanzado no cuenta: sólo el archivo.
//
// Los merges AJENOS se agrupan por repo (convención de worktrees normalizada): un repo, una línea,
// con el más viejo arriba y cada merge con su comando — así se cierran todos en la misma vuelta en
// vez de gastar un bloqueo por merge.
const WORKTREE_SUFFIX = /--(merge|wt-[^\\/]*)$/; // convención de guides/git-worktrees.md
function normRepo(p) {
  const r = real(p);
  const base = path.basename(r).replace(WORKTREE_SUFFIX, '');
  return base ? path.join(path.dirname(r), base) : r;
}
function porRepo(entries) {
  const grupos = new Map();
  for (const e of entries) {
    const k = normRepo(e.repoPath);
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(e);
  }
  for (const lista of grupos.values()) lista.sort((a, b) => (Date.parse(a.ts) || 0) - (Date.parse(b.ts) || 0));
  return [...grupos.values()];
}
// Alcance del reclamo ajeno: el repo, o el workspace que lo contiene UN nivel más arriba (Producto/ →
// ProductoBackend). Nunca una raíz que cuelga proyectos distintos (la raíz de repos, ~): desde ahí una
// sesión pasaría a ser la mula de carga de todos los proyectos, que es justo lo que el aviso de
// arranque evita.
function nearEnough(entry, cwd) {
  const r = real(carpetaVigente(entry));
  const c = real(cwd);
  if (underOrEqual(c, r)) return true;          // la sesión está DENTRO del repo
  if (!underOrEqual(r, c)) return false;
  const resto = r.slice(c.endsWith(path.sep) ? c.length : c.length + 1);
  return resto.split(path.sep).filter(Boolean).length <= 1;
}
function gate(event) {
  const sid = sessionIdOf(event);
  const cwd = event.cwd || process.cwd();
  const safe = String(sid).replace(/[/\\]/g, '_');
  const stateFile = path.join(STATE_DIR, `retro-gate-${safe}.count`);
  // El tope de bloqueos cuenta CONSECUTIVOS: un cierre limpio lo resetea. Vitalicio, cada nudge
  // legítimo ya cumplido gastaría presupuesto y del 4º merge en adelante la sesión no frenaría nunca
  // más — justo las sesiones largas, que son las que mergean varias veces.
  const limpio = () => { try { fs.unlinkSync(stateFile); } catch { /* no existía */ } tope.soltar({ freno: 'retro-pending', sesion: sid }); };
  // Sólo se juzga (y se le pregunta a la plataforma por) lo que puede cortar o avisarse acá: los merges de esta sesión y
  // los de cerca de su carpeta. Juzgar el registro entero tardaba medio minuto en cada cierre.
  const deEsteCierre = (e) => e.sessionId === sid || cercaPorRuta(e, cwd);
  resolverPedidos({ filtro: deEsteCierre });
  const pend = estadoDelRegistro({ filtro: deEsteCierre }).pendientes;
  const mine = pend.filter((e) => e.sessionId === sid);
  // Merges de OTRA sesión en el repo de ÉSTA: el aviso de arranque
  // es un recordatorio y se puede ignorar — así una retro quedó 4 días sin correr. Acá se reclama
  // al cerrar el turno, con tres cercos: sólo el repo/workspace del cwd, sólo pasados
  // TYCON_RETRO_GATE_FOREIGN_MIN_AGE_MIN minutos (para no frenar a una sesión paralela que acaba de
  // mergear y todavía va a escribir el suyo), y sólo hasta TYCON_RETRO_GATE_FOREIGN_MAX_AGE_DAYS
  // días — más viejo que eso ya es territorio de retro-staleness-notice.js, que avisa por días sin
  // frenar a nadie.
  const minAge = Number(process.env.TYCON_RETRO_GATE_FOREIGN_MIN_AGE_MIN || 30) * 60000;
  const maxAge = Number(process.env.TYCON_RETRO_GATE_FOREIGN_MAX_AGE_DAYS || 7) * 86400000;
  const foreign = pend.filter((e) => {
    if (e.sessionId === sid || !nearEnough(e, cwd)) return false;
    // Sin fecha legible la edad es DESCONOCIDA, no infinita: se reclama igual. Tratarla como
    // antiquísima la sacaba por el techo y el pendiente desaparecía del freno sin que nadie lo
    // decidiera — el modo de falla que este control existe para no tener.
    const t = Date.parse(e.ts);
    if (!t) return true;
    const edad = Date.now() - t;
    return edad >= minAge && edad <= maxAge;
  });
  // Corta sólo lo que esta sesión puede saldar: sus merges, y los de otra sesión en el mismo repo donde trabaja, siempre que
  // el latido los pueda pagar desde ahí. Lo demás se avisa con su comando, para quien sí puede, y lo que ningún latido puede
  // pagar (la carpeta ya no está o no conoce el commit) nunca corta
  const avisos = [...mine.filter((e) => !pagable(e)), ...foreign.filter((e) => !pagable(e) || !trabajaEnElRepo(e, cwd))];
  const mineCorta = mine.filter(pagable);
  const foreignCorta = foreign.filter((e) => pagable(e) && trabajaEnElRepo(e, cwd));
  if (!mineCorta.length && !foreignCorta.length) { limpio(); avisarSinCortar(avisos, sid, safe); return; }
  return cortar(mineCorta, foreignCorta, avisos, { sid, safe, stateFile, stopHookActive: event.stop_hook_active === true });
}

// ¿El latido puede pagar la entrada? No, sólo cuando se sabe: su carpeta ya no existe, o es un repo que no conoce el
// commit. Ésas no las paga ninguna sesión desde su copia: las corrige una persona (`--correct`) o las cubre el barrido de
// la noche. Una carpeta que existe y no contesta como repo es «no sé»: se reclama como siempre.
function pagable(e) {
  const dir = carpetaVigente(e);
  if (!fs.existsSync(dir)) return false;
  if (!esRaiz(dir)) return true;
  return gitOrNull(dir, ['cat-file', '-e', `${e.sha}^{commit}`]) !== null;
}
// ¿La sesión trabaja en el repo de la entrada? Su carpeta es una copia del mismo repo; un workspace que lo contiene no.
// Si git no contesta en alguna de las dos, cuenta la ruta: la sesión está dentro de la carpeta de la entrada.
function trabajaEnElRepo(e, cwd) {
  const dir = carpetaVigente(e);
  const raiz = raizGit(cwd);
  if (raiz && esRaiz(dir)) return repoComun(raiz) === repoComun(dir);
  return underOrEqual(real(cwd), real(dir));
}
const deQuien = (e, sid) => (e.sessionId === sid ? 'de esta sesión' : `de la sesión ${String(e.sessionId || '?').slice(0, 8)}`);
// Lo que no corta se le muestra a la persona, una vez por lista: el mismo aviso en cada cierre de turno se deja de leer.
function avisarSinCortar(avisos, sid, safe) {
  const marca = path.join(STATE_DIR, `retro-aviso-${safe}.txt`);
  // sin nada que avisar se olvida el último aviso: si la misma lista vuelve, se avisa otra vez
  if (!avisos.length) { try { fs.unlinkSync(marca); } catch { /* no había */ } return; }
  const clave = avisos.map((e) => `${identidadDeRepo(e)}@${e.sha}`).sort().join('\n');
  try { if (fs.readFileSync(marca, 'utf8') === clave) return; } catch { /* sin aviso anterior */ }
  const lineas = avisos.map((e) => `  - ${carpetaVigente(e)} @ ${e.sha} (${deQuien(e, sid)}) → ${pagable(e) ? launchHint(e) : `ningún latido lo paga desde una copia: ${comandoDeCorregir(e)}`}`);
  process.stdout.write(JSON.stringify({
    systemMessage: `ℹ️ retro-pending: ${avisos.length} merge(s) a main sin su archivo de retrospectiva que esta sesión no puede saldar (otro repo, otra sesión, o una carpeta que ya no conoce el commit). No cortan el turno; los paga quien trabaja en ese repo:\n${lineas.join('\n')}`,
  }) + '\n');
  try { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.writeFileSync(marca, clave); } catch { /* sin marca, se vuelve a avisar */ }
}
function cortar(mine, foreign, avisos, { sid, safe, stateFile, stopHookActive = false }) {
  let blocks = 0;
  // un contador que existe y no se lee no cuenta: sin el tope de abajo, retendría en cada cierre
  let sinContador = false;
  try { blocks = Number(fs.readFileSync(stateFile, 'utf8')) || 0; } catch (e) { blocks = 0; if (!e || e.code !== 'ENOENT') sinContador = true; }
  if (blocks >= MAX_BLOCKS) {
    process.stderr.write(`⚠ retro-pending: ${mine.length + foreign.length} merge(s) a main siguen sin su archivo de retrospectiva tras ${MAX_BLOCKS} bloqueos seguidos — se deja cerrar; el aviso de arranque lo va a seguir reclamando.\n`);
    avisarSinCortar(avisos, sid, safe);
    return;
  }
  const cuando = (e) => String(e.ts || '').slice(0, 16);
  const lines = [];
  if (mine.length) {
    lines.push(`  Merges de ESTA sesión sin su archivo (${mine.length}):`);
    for (const e of mine) lines.push(`    - ${carpetaVigente(e)} @ ${e.sha} (${cuando(e)}) → ${launchHint(e)}${avisoYaEnMain(e)}`);
  }
  if (foreign.length) {
    const grupos = porRepo(foreign);
    lines.push(`  Repo(s) con merge(s) de OTRA sesión sin su archivo (${grupos.length}):`);
    for (const [primero, ...resto] of grupos) {
      lines.push(`    - ${carpetaVigente(primero)} @ ${primero.sha} (${cuando(primero)}) → ${launchHint(primero)}${avisoYaEnMain(primero)}`);
      resto.forEach((e, i) => lines.push(`      ${i === 0 ? `y ${resto.length} más en ese repo: ` : '· '}${e.sha} (${cuando(e)}) → ${launchHint(e)}${avisoYaEnMain(e)}`));
    }
  }
  // El contador sube DESPUÉS de armar el mensaje: si algo revienta al renderizar, el catch global
  // se lo traga y el turno cierra — pero al menos no queda gastado un bloqueo por un Stop que no
  // avisó nada.
  if (avisos.length) {
    lines.push(`  Además, ${avisos.length} que esta sesión no puede saldar (no cortan; los paga quien trabaja en ese repo):`);
    for (const e of avisos) lines.push(`    · ${carpetaVigente(e)} @ ${e.sha} (${deQuien(e, sid)})`);
  }
  try { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.writeFileSync(stateFile, String(blocks + 1)); } catch { sinContador = true; }
  // sin su contador, el tope lo lleva la carpeta temporal del sistema (lib/stop-cap.js)
  if (sinContador) {
    const v = tope.otraVuelta({ freno: 'retro-pending', sesion: sid, stopHookActive });
    if (!v.retener) {
      process.stderr.write(`⚠ retro-pending: ${mine.length + foreign.length} merge(s) a main siguen sin su archivo de retrospectiva y no pude leer ni anotar el contador de bloqueos (${stateFile}): ${v.motivo} — se deja cerrar; el aviso de arranque lo va a seguir reclamando.\n`);
      avisarSinCortar(avisos, sid, safe);
      return;
    }
  }
  process.stdout.write(JSON.stringify({
    decision: 'block',
    reason: `⛔ retro-pending: hay ${mine.length + foreign.length} merge(s) a main sin su archivo de retrospectiva. Corré el latido (un segundo, sin modelo) por cada uno antes de cerrar el turno y commiteá su salida con \`chore(retro …)\` — paso 10b de /tycon-merge-to-main:\n${lines.join('\n')}\n  Lo que salda cada pendiente es el archivo que escribe el latido; el tycon-retrospective-capturer se usa sólo si el dev pide «retro con modelo» (y en ese caso escribe él el archivo: no hace falta además el latido).\nCómo seguir: corré el latido de cada merge de arriba y commiteá su archivo.\nBloqueo ${blocks + 1}/${MAX_BLOCKS}.`,
  }) + '\n');
}

// ── notice (SessionStart) ──────────────────────────────────────────────────────────────────────
// ¿a está dentro de (o es) b? — sobre realpaths, con corte en separador (evita /Foo vs /FooBar).
function underOrEqual(a, b) {
  return isInside(a, b);
}
// Un pendiente "es de esta sesión" si su repo cae bajo el cwd (workspace que contiene repos, ej.
// Ceibo/ → CeiboBackend) o el cwd cae dentro del repo (sesión abierta en un subdirectorio).
// La carpeta principal del repo también cuenta: una sesión en el repo es del merge que anotó una de sus copias.
function belongsToCwd(entry, cwd) {
  const c = real(cwd);
  return [real(carpetaVigente(entry)), identidadDeRepo(entry)].some((r) => underOrEqual(r, c) || underOrEqual(c, r));
}
// Lo que no frena y se dice al arrancar, sólo de este repo/workspace: los pedidos de los que no se sabe si entraron y las
// entradas que un latido no puede pagar, cada una con el comando de `--correct`. Más de NO_PAGABLES_EN_EL_AVISO van a un
// archivo y el aviso dice cuántas son y dónde está la lista: 125 renglones en cada arranque no los lee nadie.
const NO_PAGABLES_EN_EL_AVISO = 3;
const NO_PAGABLES = path.join(STATE_DIR, 'retro-pending-no-pagables.txt');
function lineasQueNoFrenan(registro, saber, cwd, hasta) {
  const out = [];
  const scopeAll = process.env.TYCON_RETRO_PENDING_SCOPE === 'all';
  const deAca = (e) => scopeAll || belongsToCwd(e, cwd);
  for (const e of registro.esperando.filter(deAca)) {
    const s = saber.get(`${e.repoPath}@${e.sha}`);
    if (s && s.estado === 'no-se') out.push(`ℹ️ retro-pending: no sé si el pedido ${e.pr} entró: ${s.motivo} (${e.repoPath}). No frena; se vuelve a preguntar en el próximo cierre.`);
  }
  const fuera = registro.fueraDeMain.filter(deAca);
  const porQue = 'su commit no está en la línea de main, es de un pedido sin su número, o su latido se anuló';
  // «ya estaba en main» pide tres llamadas a git por entrada: se mira sólo en el aviso corto y dentro del tope
  const renglon = (e, conGit) => `${carpetaVigente(e)} @ ${e.sha} (${String(e.ts || '').slice(0, 16)}${e.porAnulado ? ', su latido se anuló' : e.sinNumero ? `, pedido sin su número${conGit && Date.now() < hasta && yaEstabaEnMain(e) ? `; su commit ya estaba en ${ramaCorta(e.branch) || 'main'} antes del pedido` : ''}` : ''}) → ${comandoDeCorregir(e)}`;
  if (fuera.length > NO_PAGABLES_EN_EL_AVISO) {
    try {
      fs.mkdirSync(STATE_DIR, { recursive: true });
      fs.writeFileSync(NO_PAGABLES, `# retro-pending: entradas de ${cwd} que un latido no puede pagar (${porQue}). No frenan; las corrige una persona con el commit que el pedido dejó en main. Escrito al arrancar, ${new Date().toISOString()}.\n${fuera.map((e) => renglon(e, false)).join('\n')}\n`);
      out.push(`⚠️ retro-pending: ${fuera.length} entrada(s) de este proyecto que un latido no puede pagar (${porQue}): no frenan. La lista, con el comando que corrige cada una: ${NO_PAGABLES}`);
      return out;
    } catch { /* sin la lista escrita, van en el aviso */ }
  }
  if (fuera.length) {
    out.push(`⚠️ retro-pending: ${fuera.length} entrada(s) que un latido no puede pagar (${porQue}): no frenan. Las corrige una persona con el commit que el pedido dejó en main:`);
    for (const e of fuera) out.push(`  - ${renglon(e, true)}`);
  }
  return out;
}
// El aviso de arranque tiene un tope total: lo que no llega a mirar lo reclama el cierre del turno, que juzga los merges
// de su sesión y los de cerca. No le pregunta a la plataforma (eso lo hace el cierre del turno, con su tope por consulta)
// ni juzga los merges de otros proyectos: los reclama la sesión que se abre en su repo. TYCON_RETRO_NOTICE_MS cambia el
// tope; 0 no juzga nada.
const TOPE_DEL_ARRANQUE_MS = 3000;
function topeDelArranque() {
  const v = String(process.env.TYCON_RETRO_NOTICE_MS || '').trim();
  return /^\d+$/.test(v) ? Number(v) : TOPE_DEL_ARRANQUE_MS;
}
function notice(event, { write = (t) => process.stdout.write(t), topeMs = null } = {}) {
  const tope = topeMs === null ? topeDelArranque() : topeMs;
  const hasta = Date.now() + tope;
  const minAgeMs = Number(process.env.TYCON_RETRO_PENDING_MIN_AGE_MIN || 5) * 60000;
  const scopeAll = process.env.TYCON_RETRO_PENDING_SCOPE === 'all';
  const cwd = event.cwd || process.cwd();
  const saber = resolverPedidos({ preguntar: false });
  const registro = estadoDelRegistro({ filtro: scopeAll ? null : (e) => cercaPorRuta(e, cwd, { conRepo: true }), hasta });
  const noFrenan = lineasQueNoFrenan(registro, saber, cwd, hasta);
  if (registro.sinMirar.length) noFrenan.push(`ℹ️ retro-pending: el arranque mira el registro con un tope de ${tope / 1000} s y no llegó a mirar ${registro.sinMirar.length} entrada(s) de ${scopeAll ? 'todos los proyectos' : 'este proyecto'}, las más viejas: las reclama el cierre del turno de una sesión en su carpeta.`);
  const old = registro.pendientes.filter((e) => Date.now() - (Date.parse(e.ts) || 0) >= minAgeMs);
  // La cuenta de la exención: se rinde SÓLO cuando hubo exenciones en la ventana — sin ellas no hay nada que rendir, y
  // una línea más en cada arranque es ruido que se deja de leer. Al arrancar sólo se cuentan las exentas (no piden
  // juzgar nada); la cuenta con y sin retrospectiva, que juzga cada push de la ventana, la da `--report`.
  const exentas = contarExentas(30);
  const cuentaLine = exentas
    ? `ℹ️ retro-pending (últimos 30 días): ${exentas} push(es) a main exento(s) por sólo tests/docs. La cuenta con y sin retrospectiva: node ${__filename} --report`
    : null;
  const emitir = (cuerpo) => write(`<system-reminder>\n${cuerpo}\n</system-reminder>\n`);
  const extra = noFrenan.length ? noFrenan.join('\n') : null;
  const local = scopeAll ? old : old.filter((e) => belongsToCwd(e, cwd));
  if (!local.length) { const cuerpo = [extra, cuentaLine].filter(Boolean).join('\n'); if (cuerpo) emitir(cuerpo); return; }
  // de quién es cada uno, una vez: cada sesión que arranca en el repo ve la misma lista, y así sabe cuál le toca
  const sid = sessionIdOf(event);
  const lines = local.map((e) => `  - ${carpetaVigente(e)} @ ${e.sha} (${String(e.ts || '').slice(0, 16)}, ${deQuien(e, sid)}${pagable(e) ? '' : ', ningún latido lo paga desde una copia'})${Date.now() < hasta ? avisoYaEnMain(e) : ''}`);
  const scopeLabel = scopeAll ? '' : ' de ESTE proyecto';
  write(`<system-reminder>\n🔴 retro-pending: ${local.length} merge(s) a main${scopeLabel} SIN retrospectiva (ningún metrics-*.json cubre ese repo+commit):\n${lines.join('\n')}\nLanzá el latido por cada uno, un segundo y sin modelo (${launchHint(local[0])}).${extra ? '\n' + extra : ''}${cuentaLine ? '\n' + cuentaLine : ''} Off: TYCON_RETRO_PENDING=0.\n</system-reminder>\n`);
}

// ── el aviso de arranque con foto ──────────────────────────────────────────────────────────────
// Juzgar el registro le pregunta a git por cada entrada: en una carpeta con muchos repos (la de la coordinadora, la casa)
// el aviso tarda 2 a 3 s, y el arranque espera al gancho más lento. Al arrancar una sesión nueva el aviso dice la foto
// que dejó la mirada anterior en la misma carpeta, con su edad, y lanza de fondo la de ahora (`--notice-background
// <carpeta>`, una a la vez por máquina y a lo sumo una por minuto por carpeta, con un tope de 30 s en vez de 3: mira
// más), que deja la foto para el arranque siguiente. Lo que se avisa sale igual, a lo sumo con la demora de un arranque,
// y dicho. La foto no se invalida cuando cambia el registro: en una máquina con trabajo entra un renglón cada 15 a 60
// minutos, y casi ningún arranque la usaría; un merge propio lo reclama igual el cierre del turno. Sin
// una foto vigente mira en línea como antes y la deja: la primera vez en la carpeta, de más de 3 h, ilegible, con la
// hora adelantada, o si una vuelta lanzada hace más de 2 minutos no la renovó. Sólo el arranque de una sesión nueva usa
// la foto: al reanudar o compactar, la sesión puede tener merges propios y el aviso los dice como suyos, así que mira en
// línea. Siempre en línea, sin foto: TYCON_RETRO_NOTICE_BACKGROUND=0.
const FOTO_DEL_AVISO = path.join(STATE_DIR, 'retro-pending-notice.json');
const CANDADO_DEL_AVISO = path.join(STATE_DIR, 'retro-pending-notice.lock');
const FOTO_VIGENTE_MS = 3 * 3600 * 1000;
const FOTO_RECIENTE_MS = 60 * 1000;
const SIN_ENTREGAR_MS = 2 * 60 * 1000;
const CANDADO_VENCE_MS = 5 * 60 * 1000;
const TOPE_DE_FONDO_MS = 30 * 1000;
// la carpeta y el alcance: con TYCON_RETRO_PENDING_SCOPE=all el aviso es otro
const claveDeFoto = (cwd) => `${real(cwd)}|${process.env.TYCON_RETRO_PENDING_SCOPE === 'all' ? 'all' : 'cwd'}`;
function leerFotos() {
  try {
    const f = JSON.parse(fs.readFileSync(FOTO_DEL_AVISO, 'utf8'));
    if (f && f.version === 1 && f.fotos && typeof f.fotos === 'object') return { fotos: f.fotos, intentos: f.intentos && typeof f.intentos === 'object' ? f.intentos : {} };
  } catch { /* sin fotos: se mira en línea */ }
  return { fotos: {}, intentos: {} };
}
/** Escribe de una vez (un archivo aparte y un cambio de nombre): quien lee nunca ve una foto a medias. */
function guardarFotos(cambiar) {
  try {
    const actual = leerFotos();
    cambiar(actual);
    // las fotos vencidas no se guardan: el archivo no crece con cada carpeta que alguna vez abrió una sesión
    const ahora = Date.now();
    for (const [k, f] of Object.entries(actual.fotos)) if (!f || !(ahora - f.ts <= FOTO_VIGENTE_MS)) delete actual.fotos[k];
    for (const [k, t] of Object.entries(actual.intentos)) if (!(ahora - t <= FOTO_VIGENTE_MS)) delete actual.intentos[k];
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const tmp = `${FOTO_DEL_AVISO}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, ...actual }));
    fs.renameSync(tmp, FOTO_DEL_AVISO);
  } catch { /* sin foto, el próximo arranque mira en línea */ }
}
/** La foto vigente de la carpeta `{ ts, salida, pendiente }`, o null (ver la cabecera de esta sección). */
function fotoVigente(clave, ahora) {
  const { fotos, intentos } = leerFotos();
  const f = fotos[clave];
  if (!f || typeof f.salida !== 'string' || !Number.isFinite(f.ts)) return null;
  const edad = ahora - f.ts;
  if (edad < 0 || edad > FOTO_VIGENTE_MS) return null;
  const intento = intentos[clave];
  const pendiente = Number.isFinite(intento) && intento > f.ts;
  if (pendiente && ahora - intento > SIN_ENTREGAR_MS) return null;
  return { ...f, pendiente };
}
const edadDicha = (ms) => (ms < 90 * 60 * 1000 ? `${Math.max(1, Math.round(ms / 60000))} min` : `${Math.round(ms / 3600000)} h`);
/** El aviso de una mirada en un texto: lo que va en la foto. */
function mirarAviso(event, opciones = {}) {
  let salida = '';
  notice(event, { ...opciones, write: (t) => { salida += t; } });
  return salida;
}
function avisoDeArranque(event, { write = (t) => process.stdout.write(t), lanzar = lanzarAvisoDeFondo } = {}) {
  const cwd = event.cwd || process.cwd();
  if (process.env.TYCON_RETRO_NOTICE_BACKGROUND === '0' || event.source !== 'startup') return notice(event, { write });
  const clave = claveDeFoto(cwd);
  // la hora antes de mirar: un cambio del registro durante la mirada deja la foto vieja, y el próximo arranque mira
  const antes = Date.now();
  const foto = fotoVigente(clave, antes);
  if (!foto) {
    const salida = mirarAviso(event);
    write(salida);
    guardarFotos((a) => { a.fotos[clave] = { ts: antes, salida }; });
    return;
  }
  // la edad primero, adentro del mismo recordatorio: quien lee sabe de cuándo es antes de leer un comando
  if (foto.salida) write(foto.salida.replace(/^<system-reminder>\n/, `<system-reminder>\nℹ️ retro-pending: lo de abajo es lo que se vio en esta carpeta hace ${edadDicha(antes - foto.ts)}; lo de ahora se mira de fondo y sale en el próximo arranque.\n`));
  // con una vuelta en camino no se lanza otra: su intento no se pisa, y si no entrega a los 2 minutos se nota
  if (antes - foto.ts > FOTO_RECIENTE_MS && !foto.pendiente) lanzar(cwd, clave);
}
function lanzarAvisoDeFondo(cwd, clave) {
  try {
    guardarFotos((a) => { a.intentos[clave] = Date.now(); });
    const { spawn } = require('child_process');
    // desde la carpeta del estado: en Windows, una carpeta de trabajo tomada no se deja borrar mientras dura la vuelta
    const hijo = spawn(process.execPath, [__filename, '--notice-background', cwd], { cwd: STATE_DIR, detached: true, stdio: 'ignore', windowsHide: true });
    hijo.on('error', () => { /* sin la vuelta de fondo, la foto envejece y un arranque mira en línea */ });
    hijo.unref();
  } catch { /* idem */ }
}
/** El candado de la vuelta de fondo: el de un proceso muerto, o de más de 5 minutos, se toma. true si lo tomó. */
function tomarCandadoDelAviso() {
  for (let intento = 0; intento < 2; intento++) {
    try {
      fs.mkdirSync(STATE_DIR, { recursive: true });
      fs.writeFileSync(CANDADO_DEL_AVISO, String(process.pid), { flag: 'wx' });
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') return false;
      let vivo = false;
      try {
        const texto = fs.readFileSync(CANDADO_DEL_AVISO, 'utf8').trim();
        const pid = Number(texto);
        const reciente = Date.now() - fs.statSync(CANDADO_DEL_AVISO).mtimeMs < CANDADO_VENCE_MS;
        if (reciente && !/^[0-9]+$/.test(texto)) vivo = true;
        else if (reciente && Number.isInteger(pid) && pid > 0) { try { process.kill(pid, 0); vivo = true; } catch (k) { vivo = k.code === 'EPERM'; } }
      } catch { vivo = false; }
      if (vivo) return false;
      try { fs.rmSync(CANDADO_DEL_AVISO, { force: true }); } catch { return false; }
    }
  }
  return false;
}
/** La vuelta de fondo: mira la carpeta con el tope largo y deja su foto. Nunca escribe en la consola. */
function avisoDeFondo(cwd) {
  if (!cwd || !tomarCandadoDelAviso()) return;
  try {
    const clave = claveDeFoto(cwd);
    const antes = Date.now();
    // el tope que fijó la persona vale también de fondo (0 = no juzga nada)
    const salida = mirarAviso({ cwd, source: 'startup', session_id: '_fondo' }, { topeMs: String(process.env.TYCON_RETRO_NOTICE_MS || '').trim() ? topeDelArranque() : TOPE_DE_FONDO_MS });
    guardarFotos((a) => { a.fotos[clave] = { ts: antes, salida }; });
  } finally {
    try { if (fs.readFileSync(CANDADO_DEL_AVISO, 'utf8').trim() === String(process.pid)) fs.rmSync(CANDADO_DEL_AVISO, { force: true }); } catch { /* vence a los 5 minutos */ }
  }
}

function main() {
  if (process.env.TYCON_RETRO_PENDING === '0') return;
  // A mano, sin stdin: `--report` rinde la cuenta de la ventana (30 días, `--days N`) con las exenciones
  // una por una; `--judge [dir]` dice qué haría este hook con el ÚLTIMO push a main de ese repo (el
  // mismo criterio, para que el paso 10b del skill de merge pregunte en vez de decidir por su cuenta); `--correct`
  // anota el commit real de una entrada que anotó otro, con quién y por qué (ver `corregir`).
  if (process.argv.includes('--report')) {
    const i = process.argv.indexOf('--days');
    process.stdout.write(JSON.stringify(contarVentana(i >= 0 ? Number(process.argv[i + 1]) || 30 : 30), null, 2) + '\n');
    return;
  }
  if (process.argv.includes('--correct')) return corregir(process.argv);
  // la vuelta de fondo del aviso de arranque (la lanza `avisoDeArranque`): sin stdin, la carpeta como argumento
  if (process.argv.includes('--notice-background')) return avisoDeFondo(process.argv[process.argv.indexOf('--notice-background') + 1]);
  if (process.argv.includes('--judge')) {
    const i = process.argv.indexOf('--judge');
    const dir = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : process.cwd();
    const root = git(dir, ['rev-parse', '--show-toplevel']);
    if (!root) { process.stdout.write(JSON.stringify({ error: `no es un repo git: ${dir}` }) + '\n'); process.exitCode = 2; return; }
    const target = /^(main|master)$/.test(git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])) ? git(root, ['rev-parse', '--abbrev-ref', 'HEAD']) : 'main';
    // `arnes`: si el repo es uno de los del arnés, con de dónde salió el dato. Ya no cambia `registraria`: un repo del
    // arnés debe retrospectiva como cualquier producto. `exento` sigue hablando sólo de lo que trajo el push.
    const arnes = juzgarRepo(root);
    const lab = juzgarLaboratorio(root);
    const juicio = juzgarPush(root, target);
    // `registraria`: ¿este hook dejaría una entrada por ese push? No, si es un repo del arnés que no debe retrospectiva
    // (reconocido sólo por el nombre de la carpeta y sin `.tycon/` ni `.advisors/`: la misma regla que `anotar`), si es
    // de laboratorio, o si todo lo que trajo es salida de una retrospectiva (una entrada exenta también es una entrada).
    // Límite declarado: para un repo que no es del arnés no mira `.tycon/` ni `.advisors/`, como antes.
    const arnesSinRetro = arnes.arnes && !debeRetrospectiva(root);
    process.stdout.write(JSON.stringify({ repo: root, target, arnes: arnes.arnes, arnes_por: arnes.por, laboratorio: lab.laboratorio, laboratorio_por: lab.por, registraria: !arnesSinRetro && !lab.laboratorio && !juicio.retro, ...juicio }, null, 2) + '\n');
    return;
  }
  let event = {};
  try { const s = fs.readFileSync(0, 'utf8'); event = s ? nativeEvent(JSON.parse(s)) : {}; } catch { event = {}; }
  const argMode = (process.argv.indexOf('--mode') >= 0) ? process.argv[process.argv.indexOf('--mode') + 1] : null;
  const evName = event.hook_event_name || '';
  const mode = argMode
    || (event.tool_name ? 'record' : null)
    || (evName === 'SessionStart' || event.source ? 'notice' : null)
    || (evName === 'Stop' || ('stop_hook_active' in event) ? 'gate' : null);
  if (mode === 'record') return record(event);
  if (mode === 'gate') return gate(event);
  if (mode === 'notice') {
    // en una sesión, lo que es sólo información (lo exento, la edad de la foto) no se dice (scripts/lib/startup-audience.js, T-1028)
    try { require('../lib/startup-audience.js').install({ name: 'retro-pending', script: __filename, detail: `node "${__filename}" --mode notice < /dev/null` }); } catch { /* sin la pieza, el aviso sale entero */ }
    return avisoDeArranque(event);
  }
}
// Como gancho (y con `--report`/`--correct`) corre como programa; cargado con `require`, sólo expone la identidad.
if (require.main === module) { try { main(); } catch { /* fail-open: nunca rompe push, stop ni arranque */ } }
else module.exports = { identidadParaLaCapa };
