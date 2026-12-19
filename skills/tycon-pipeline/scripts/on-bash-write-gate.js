#!/usr/bin/env node
/**
 * tycon-pipeline PreToolUse hook (matcher: Bash|PowerShell|Monitor) — la segunda puerta del portón de CARRIL.
 *
 * El portón de carril vive en PreToolUse Edit|Write (`on-story-gate.js`). Pero un archivo también se
 * escribe por Bash: `cat > src/Foo.cs <<'EOF'`, `sed -i`, `tee`, `perl -pi`, `cp`, un `python3 -c
 * "open(...,'w')"`. Y no hace falta malicia para ir por ahí: en "auto mode" el propio arnés INSTRUYE
 * editar con sed/heredocs en vez de Edit/Write. Sin
 * esta puerta, el portón tendría un agujero del tamaño de la puerta.
 *
 * Qué hace: extrae del comando los paths que el comando VA A ESCRIBIR (redirecciones, tee, sed -i,
 * perl -i, cp/mv destino, open(...,'w'), writeFileSync, Set-Content/Out-File), se queda con los que
 * son CÓDIGO (mismo criterio que el portón: `lib/story-gate.js#isCodeFile`), y corre sobre cada uno el
 * MISMO cálculo (`lib/story-gate-io.js#evaluate`). Si alguno bloquea, el comando se deniega con el
 * mismo mensaje (indicando que vino por Bash).
 *
 * Es BEST-EFFORT a propósito: un parser de shell completo acá sería más frágil que útil. Lo que no
 * reconoce (patch, herramientas con --write) pasa; `git apply`, `git am`, `git checkout -- <rutas>` y `git restore` se
 * leen en la copia donde corren (`lib/bash-gate-git-batch.js`). La red de fondo sigue siendo la misma
 * que para el resto del arnés: el diff en el commit. Conservador en la extracción para no dar falsos
 * positivos: sólo el token DESPUÉS de `>`/`>>`/`tee`, sólo tokens con extensión de código tras
 * `sed -i`/`perl -i`, sólo el ÚLTIMO token de un `cp`/`mv`.
 *
 * Exit: 0 deja pasar · 2 deniega (stderr = mensaje). Los errores van a hook-errors.log.
 * Escape: el mismo del portón (env TYCON_STORY_GATE=off · config commiteada del repo).
 *
 * ── CUANDO EL FRENO MISMO FALLA ───────────────────────────────────────────────────────────
 * Un módulo del arranque que no carga, o un archivo suyo que falta o no compila cuando lo pide al decidir (también si
 * lo pide un control dentro de su propia red, que seguiría sin él): el freno no decidió con todas sus piezas, así que
 * frena todo comando y dice cuál. En una versión bajada (trae su lista, `.tycon-release.json`, y no es un clon), lo
 * mismo con un archivo suyo que no es el que se instaló: compara la huella de cada uno que usó con la de la lista. Una
 * falla sin prever mientras decide, o una entrada que no se puede leer: frena sólo el comando que escribe y nombra una
 * historia o una constancia, leído como texto (`frenaLaRed`); lo demás sigue. Cada una queda en
 * hook-errors.log: «FRENÓ POR FALLA» o «FAILED OPEN». Límite conocido: un error de sintaxis en este archivo no llega a
 * correr nada.
 * El análisis corre en un hilo y `lib/gate-clock.js` mira el reloj (50 s, `TYCON_BASH_GATE_TIMEOUT_S`): si no alcanza a
 * decidir, el comando no corre. Sin esa biblioteca, el análisis corre acá, sin reloj, y queda «FAILED OPEN». El análisis
 * le anota al reloj sus pasos (`paso`): si tarda la mitad del reloj o más, queda «LENTO» con el paso más lento, y si lo
 * corta, el corte dice en cuál estaba.
 *
 * ── SEGUNDA RESPONSABILIDAD: la puerta Bash del freno de STORY A MANO ────────────────
 * El caso que motiva ese freno son los heredocs de Bash —
 * un hook que sólo mirara Edit|Write no habría frenado nada. Sobre los MISMOS targets extraídos
 * arriba, para cada `.md` que NO existe: si el contenido (cuerpo del heredoc, o el texto inline
 * de un `printf`/`echo -e` con `\n`) declara identidad de story, o —sin contenido legible— el
 * nombre lo sugiere (`story-*.md`, `stories/*.md`), corre `lib/story-skill-gate-io.js#evaluate`. Lo mismo
 * para cada `.md` que existe: si es una historia en borrador, escribirle encima desde acá (`sed -i`, un heredoc)
 * pide la constancia del validador, porque desde un comando no se ve qué estado queda.
 * Por Bash se acepta ser MÁS conservador (nombre + ruta) cuando el
 * contenido no se puede parsear (`cp plantilla.md specs/story-x.md`); el costo es un `.md` con
 * nombre de story que no lo es, en un repo del arnés, escrito por Bash sin el skill — raro, y
 * con escape auditado. Kill-switch propio: TYCON_STORY_SKILL_GATE=off (independiente del carril).
 * Una historia que existe y no está en borrador no se escribe desde acá: desde un comando no se ve qué queda escrito, y
 * su estado lo cambia marker.js. Frena con o sin ejecución abierta.
 * Un guion en archivo (python, node, perl, ruby) con una historia entre sus argumentos cuenta como que la escribe, aunque
 * sólo la lea. Límite conocido: no ve la historia que el guion recibe por otro camino — por `xargs`, `find -exec`,
 * `$(cat lista)`, una variable de entorno, la entrada estándar o una carpeta entera que recorre. La orden que corre por
 * `find -exec`, `xargs` o un heredoc a un shell sí se mira como otro comando, por lo que escribe o borra ella misma.
 * Límite conocido: en un guion de shell que se lee entero (hasta 256 KB), la variable de una redirección se resuelve
 * con el comando de afuera, no con el guion, y un argumento de función (`$1`) no se resuelve:
 * `R=.tycon/exemptions.jsonl` y después `echo x >> "$R"` pasa (más grande, frena por nombrar la constancia; un `eval`
 * o un `sh -c` con la variable sí toma el valor del guion). No se resuelve: seguir las asignaciones del guion es
 * interpretar el shell, y el freno es contra errores, no contra quien lo quiere esquivar.
 * Una prueba de shell (`x.test.sh`) con los mismos bytes que main en la misma ruta no se lee renglón por renglón: es lo
 * revisado, y escribe en la casa que ella misma arma. Los guiones que corre sí se miran (T-728, T-730).
 *
 * ── TERCERA: los marcadores de la ejecución ───────────────────────────────────────────────
 * Borrar o mover un marcador (`<estado>/active/`, `<estado>/active.json`, o una carpeta que los contiene), de esta
 * sesión o de otra, frena: la ejecución se cierra con `marker.js clear` o `clear-session`. Cuenta también un guion
 * inline que borra (`unlinkSync`, `os.remove`, `rmtree`…). Con el carril apagado, no.
 */

'use strict';

// Antes de todo módulo del arnés: el hilo principal sólo mira el reloj, y este mismo archivo corre en un hilo aparte
const { isMainThread, workerData, parentPort } = require('worker_threads');
// la salida llega entera, en el hilo que escribe
if (require.main === module && isMainThread) try { require('./lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, como estaba */ }
let relojRoto = null;
if (require.main === module && isMainThread) {
  try {
    require('./lib/gate-clock.js').vigilar({ archivo: __filename });
    return;
  } catch (e) { relojRoto = e; }
}

const fs = require('fs');
const os = require('os');
const path = require('path');

// Las partes del freno (lib/bash-gate-*.js). Si falta una, el freno frena y la nombra: seguir sin ella sería decidir
// sin mirar. Otra falla al cargar sigue su camino de siempre (la segunda lectura, con la red de fallas). Cargado como
// biblioteca (un aviso que usa sus funciones), no termina el proceso de quien lo carga: tira un error que la nombra.
const parte = (cargar) => {
  try { return cargar(); } catch (e) {
    const falta = e && e.code === 'MODULE_NOT_FOUND' && /bash-gate-[\w-]+\.js/.exec(String(e.message).split('\n')[0]);
    if (!falta) throw e;
    const motivo = `al freno de escrituras le falta una parte suya, lib/${falta[0]}`;
    if (require.main !== module) throw new Error(`${motivo} (reinstalá el arnés)`);
    // el renglón va directo a la carpeta del estado: la red carga antes que el registro de más abajo, que con ella
    // ausente todavía no sabe dónde escribir. El aviso de arranque cuenta las fallas por este renglón
    try {
      let dir;
      try { const lib = path.join(__dirname, '..', '..', '..', 'scripts', 'setup', 'harness', 'tycon-home.js'); dir = require(lib).stateDir(os.homedir()); } catch { dir = os.tmpdir(); }
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(path.join(dir, 'hook-errors.log'), `[${new Date().toISOString()}] on-bash-write-gate FRENÓ POR FALLA: ${(e && e.stack) || e}\n\n`, 'utf8');
    } catch { /* sin dónde anotarlo, lo dice el mensaje */ }
    try {
      process.stderr.write(`⛔ tycon-pipeline — ${motivo}: el comando no corrió. Reinstalá el arnés; \`/tycon-harness\` dice si quedó bien instalado.\n`);
    } catch { /* sin dónde decirlo, frena igual */ }
    process.exit(2);
  }
};
const { guionEscribe, NOMBRA_RUTA_DE_HISTORIA, frenaLaRed, textoDeUnaEntradaRota, usarRegistro } = parte(() => require('./lib/bash-gate-net.js'));
// la entrada se lee antes que nada: rota o vacía, sin quien la lea pasaría todo. Cuenta como una parte que falta
const { leerEntradaEstandar } = parte(() => {
  let m = null;
  try { m = require('./lib/bash-gate-stdin.js'); } catch (e) { if (e && e.code === 'MODULE_NOT_FOUND') throw e; }
  if (m && typeof m.leerEntradaEstandar === 'function') return m;
  throw Object.assign(new Error('bash-gate-stdin.js rota o vacía'), { code: 'MODULE_NOT_FOUND' });
});
// las partes registran sus fallas con el registro de este archivo (logHookError, más abajo)
usarRegistro(logHookError);
// sin el lector de rutas no se sabe dónde vive el estado: el registro va a la carpeta temporal, y el mensaje lo dice
const carpetaDelEstado = () => {
  try { return stateDirOf(os.homedir()); } catch { return os.tmpdir(); }
};

function salirPorLaRed(e, texto) {
  // una pieza rota frena todo
  let rota = piezaRota;
  try { rota = rota || require('./lib/bash-gate-words.js').archivoQueNoEsElInstalado(); } catch (e2) { rota = e2; }
  if (rota) salirSinCargar(rota);
  if (frenaLaRed(String(texto || ''))) {
    logHookError(e, 'FRENÓ POR FALLA');
    try {
      process.stderr.write([
        '⛔ tycon-pipeline — EL FRENO FALLÓ Y ESTE COMANDO ESCRIBE UNA HISTORIA O UNA CONSTANCIA',
        `  No pude mirar qué escribe. La falla quedó en ${registroDeFallas()}.`,
        '  Una historia se edita con la herramienta de edición (Edit/Write); una constancia la firma una persona.',
        '',
      ].join('\n'));
    } catch { /* sin dónde decirlo, frena igual */ }
    process.exit(2);
  }
  logHookError(e, 'FAILED OPEN');
  process.exit(0);
}
let entradaCruda = null;
let yaDecidio = false;
function leerEntrada() {
  if (entradaCruda === null) {
    // la segunda lectura recibe el texto que ya leyó el análisis: la entrada estándar no se puede leer dos veces
    if (!isMainThread && workerData && typeof workerData.entrada === 'string') entradaCruda = workerData.entrada;
    // sin texto no hay qué frenar: el comando pasa sin mirarse
    else try { entradaCruda = leerEntradaEstandar(); } catch (e) { entradaCruda = ''; logHookError(e, 'FAILED OPEN'); }
    if (!isMainThread && parentPort) require('./lib/gate-clock.js').entregarEntrada(parentPort, workerData, entradaCruda);
  }
  return entradaCruda;
}
function salirPorLaRedConLaEntrada(e) {
  const cruda = leerEntrada();
  let texto = textoDeUnaEntradaRota(cruda);
  try { texto = JSON.parse(cruda).tool_input.command; } catch { /* entrada rota o sin comando: se lee el texto entero */ }
  salirPorLaRed(e, texto);
}

// ── la pieza rota: el freno que no tiene todas sus piezas ─────────────────────────────────────────
// Sin terminar de cargarse, el freno no decidió nada: frena todo comando y dice qué no cargó. Igual con una pieza rota
// al decidir. La red de fallas queda para lo que se cae con todas las piezas: ahí sabe lo bastante para frenar lo que
// importa.
let cargado = false;
// La primera pieza rota que se pidió al decidir, también la que pide un control dentro de su propia red (un `try` que
// traga el error y sigue sin ella): sin esto, ese control se apagaba callado y el resto decidía sin él. La de más
// adentro queda primero: un archivo que falta hace fallar también a los que lo cargan.
let piezaRota = null;
if (require.main === module) {
  const Module = require('module');
  const cargar = Module._load;
  Module._load = function cargarYAnotar(pedido, padre, ...resto) {
    try { return cargar.call(this, pedido, padre, ...resto); } catch (e) {
      try { if (!piezaRota && esPiezaDelArnes(e, pedido, padre)) piezaRota = e; } catch { /* la parte que la define todavía está cargando */ }
      throw e;
    }
  };
}
function salirSinCargar(e) {
  logHookError(e, 'FRENÓ POR FALLA');
  try {
    // la parte que lo sabe decir puede ser la que no cargó: sin ella, el mensaje sale sin ese detalle
    let roto = null;
    try { roto = archivoQueNoCompila(e); } catch { /* sin la parte de las palabras */ }
    const cual = e && e.instalado ? e.message : roto ? `No cargó: ${roto} (no compila: ${e.message})` : `No cargó: ${String((e && e.stack) || e).split('\n')[0]}`;
    process.stderr.write([
      '⛔ tycon-pipeline — EL FRENO DE ESCRITURAS NO PUDO CARGARSE ENTERO: ningún comando corre hasta repararlo',
      `  ${cual}`,
      `  La falla quedó en ${registroDeFallas()}. Reinstalá el arnés desde tu terminal; \`/tycon-harness\` dice si quedó bien instalado.`,
      '',
    ].join('\n'));
  } catch { /* sin dónde decirlo, frena igual */ }
  process.exit(2);
}
if (require.main === module) {
  // lo que `try` no alcanza: un módulo de los de abajo que no carga, o una falla después de decidir, en los avisos
  process.on('uncaughtException', (e) => {
    if (yaDecidio) { logHookError(e); process.exit(0); }
    if (!cargado) salirSinCargar(e);
    salirPorLaRedConLaEntrada(e);
  });
}

// la carpeta del estado, de una sola pieza. Sin `lib/state-dir.js`: la red de arriba la necesita aunque ese módulo no cargue
const stateDirOf = (() => { const lib = path.join(__dirname, '..', '..', '..', 'scripts', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();
if (relojRoto) logHookError(relojRoto, 'FAILED OPEN');
// la segunda lectura va acá: necesita la carpeta del estado para su renglón, y ninguno de los módulos de abajo
if (require.main === module && !isMainThread && workerData && workerData.modo === 'net') salirPorLaRedConLaEntrada(workerData.falla);
const { isCodeFile, isManifestFile } = require('./lib/story-gate.js');
const { resolveSessionId } = require('./lib/session-id.js');
// ── variables del comando ─────────────────────────────────────
// Las variables las expande `lib/command-vars.js`: con el valor que tenían EN ESE PUNTO del comando, y si el comando no
// las asignó, con el ambiente. Lo que no se puede saber sin ejecutar (`$(…)`, `${VAR:-x}`, una variable que nadie
// define) queda «sin resolver»: se resuelve como siempre (del lado seguro: si cae en el repo, frena) y queda marcado,
// para que el mensaje diga que no se pudo resolver en vez de presentarlo como código del repo sin más.
// (Un lector compartido, `scripts/lib/shell-parse.js`, no sirve acá:
// da rutas falsas — la cabecera de command-vars.js dice por qué.)
const { expandirRuta } = require('./lib/command-vars.js');
// las partes, después del manejador de fallas del arranque y de la carpeta del estado: una que no carga frena con su
// nombre y deja su renglón, como un `require` de arriba del freno entero
const { BORRA_O_MUEVE, MENCIONA_HISTORIA, RAIZ_DEL_ARNES, SHELL_CON_C, archivoQueNoCompila, TOPE_DE_CABECERAS, variantesConSeparador, archivoQueNoEsElInstalado, blancoPorRedireccion, corredoresDeLaOrganizacion, esPiezaDelArnes, expandirLlaves, leadingCd, nativePath, programasPorEntrada, repoConHistorias, splitSegments, subcomandosComoComodin, vaAUnShell } = parte(() => require('./lib/bash-gate-words.js'));
const { algunOpenEscribe, estadoDeHistoria, expandirComodin, inlineStoryText, resolveTarget, sinCierre, sinComentarioAlFinal } = parte(() => require('./lib/bash-gate-expansions.js'));
// el lector común (scripts/lib/shell-parse.js) dice qué escribe cada comando: sin él, frena todo y lo nombra
if (typeof (require('./lib/bash-gate-expansions.js').partidorComun() || {}).leerComando !== 'function') {
  throw new Error('scripts/lib/shell-parse.js no trae el lector común de comandos (leerComando)');
}
const { anotarBorradosDeLaStory, anotarEscriturasConsola, destinosArmados, escritosDelGuion, extractWriteTargets, heredocs, mensajeCarpetaSinSeguir, mensajeRutaSinResolver, modoDeLectura, nameSuggestsStory, quitarCuerposDeHeredoc, salidaAjenaALaRevision, sinBarras, stripNonCommandText } = parte(() => require('./lib/bash-gate-targets.js'));
const { aprobacionesTocadas, buzonTocado, carpetasDelComando, comandosAnidados, comandosPorOtroPrograma, corridasDeRevisoresTocadas, criticosTocados, fotosTocadas, cwdDelComando, destinosBorrados, lanzadasTocadas, marcadoresTocados, marcasDeTerminalTocadas, eleccionesDeModoTocadas, relativosDe, resolverCd, revisionDelPlanTocada } = parte(() => require('./lib/bash-gate-commands.js'));
const { borraEjecucionAbierta, carpetasQueBorraOMueve, cuerposDistintos, destinosResueltos, ejecucionPerdida, estadoPorOtroPrograma, frenoBorrarYArmados, guionesEnArchivo, heredocBodies, igualAlMainDeSuCopia, renameOrCopyOfExistingStory } = parte(() => require('./lib/bash-gate-scripts.js'));
const { constanciasSinHuella, constanciasTocadas, coordinadoraPorConsola, historiasPorConsola } = parte(() => require('./lib/bash-gate-records.js'));
const { escriturasDeGitParaElFreno, frenoDeGitIlegible } = parte(() => require('./lib/bash-gate-git-batch.js'));
const { listasCongeladasPorConsola } = parte(() => require('./lib/bash-gate-frozen.js'));
const { firmasPorConsola, NOMBRA: NOMBRA_FIRMAS, graveFueraDelLector, rutasAlcanzadas, rutasArmadasDelGuion } = parte(() => require('./lib/bash-gate-signed-folders.js'));
const { protegidosEnOtrasCarpetas, trasCdSinResolver } = parte(() => require('./lib/bash-gate-cd-folders.js'));
const { zonaProtegida } = parte(() => require('./lib/bash-gate-zones.js'));

// ── hook ──────────────────────────────────────────────────────────────────────────────────────────

// «FAILED OPEN» es sólo la falla que deja pasar el comando sin mirarlo, y «FRENÓ POR FALLA» la que lo frena sin mirarlo: las
// de arriba de todo. Las demás se atrapan donde pasan, y el freno sigue con lo que sabe
function logHookError(e, rotulo = 'falla atrapada') {
  try {
    const dir = carpetaDelEstado();
    fs.mkdirSync(dir, { recursive: true });
    const desde = esCopiaQueNoEsLaInstalada() ? ` (copia en ${RAIZ_DEL_ARNES})` : '';
    fs.appendFileSync(registroDeFallas(),
      `[${new Date().toISOString()}] on-bash-write-gate${desde} ${rotulo}: ${(e && e.stack) || e}\n\n`, 'utf8');
  } catch { /* noop */ }
}

// En una máquina con el arnés instalado, el registro de fallas (`hook-errors.log`) mide los frenos que corren de verdad:
// una copia que no es la instalada (la de una prueba, la de un laboratorio en la carpeta de trabajo de una sesión) anota
// en un registro aparte, para no ensuciar esa medición. Sin instalación (un clon, o la casa de una prueba), o si no se
// puede saber, el registro de siempre.
function esCopiaQueNoEsLaInstalada() {
  try {
    const arbol = require('./lib/installed-tree.js');
    const raices = arbol.roots({ home: os.homedir() });
    return raices.length > 0 && !arbol.inside(raices, RAIZ_DEL_ARNES);
  } catch { return false; }
}
function registroDeFallas() {
  return path.join(carpetaDelEstado(), esCopiaQueNoEsLaInstalada() ? 'hook-errors-copies.log' : 'hook-errors.log');
}

const { PIPELINE_LISTA } = require('./lib/marker-command.js');
/**
 * Lo que decide el freno sobre un comando. Lo lee dos veces si tiene comentarios: con sus comentarios apagados
 * (`conComentariosApagados`) y sin apagarlos, y frena si cualquiera de las dos frena. Así, apagar los comentarios nunca
 * deja pasar algo que la lectura sin apagarlos frena, aunque algo se tome por comentario sin serlo. La segunda lectura
 * sólo decide: no anota escrituras ni borrados, que ya anotó la primera.
 */
// En qué paso está el análisis, para el reloj (lib/gate-clock.js): si tarda o lo cortan, el registro lo dice. Sin el
// reloj no se lo vuelve a pedir: pedido al decidir, contaría como una pieza rota y frenaría todo
function paso(texto) {
  if (relojRoto) return;
  try { require('./lib/gate-clock.js').anotarPaso(texto); } catch { /* sin reloj, no hay a quién decírselo */ }
}

/**
 * Con una cabecera de bloque sin `;` antes de lo que corre (`for ((…)) do`, `if (…) then`, `while (…) do`, `for x do`,
 * las cortas de zsh: `puntosDeOtrasCabeceras`), el cuerpo corre como un comando: se lee también con el `;`
 * tras las cabeceras (`variantesConSeparador`: todas y cada una sola), y frena si alguna lectura frena. La de
 * tal cual ve lo que un `;` cortaría (un `for ((` citado en un argumento); las otras, el `for` donde corra, también con
 * un señuelo citado en su cuerpo. Con más cabeceras sin `;` que el tope, frena sin leerlas. Las de más sólo deciden y
 * no juzgan otra vez lo de la coordinadora, que leyó todas con el click del dueño (`comandoTalCual`).
 */
function handle(event, opts = {}) {
  // en Windows, `/tmp/a.js` es otro archivo para el bash de Git que para PowerShell: los guiones se buscan como los abre
  // la consola de este comando (lib/path-shape.js). Sin la pieza, la lectura de siempre
  try { require('./lib/path-shape.js').usarConsola(event?.tool_name); } catch (_) { /* sin la pieza */ }
  return require('./lib/bash-gate-decision-memo.js').unaDecision(() => decidir(event, opts));
}

/**
 * La decisión de las reglas del freno y, si ninguna frenó, el «no sé»: una forma que el lector no lee en un comando que
 * nombra una zona protegida. Va al final a propósito: lo que una regla ya sabe frenar sale con su cartel, que dice más.
 */
function decidir(event, opts = {}) {
  const r = decidirPorLasReglas(event, opts);
  if (r && r.block) return r;
  if (!deConsola(event) || !event?.tool_input?.command) return r;
  let zonas = null;
  try {
    const io = require('./lib/story-gate-io.js');
    const installedTree = require('./lib/installed-tree.js');
    const stateDir = opts.stateDir || io.DEFAULT_STATE_DIR;
    const installedRoots = Array.isArray(opts.installedRoots) ? opts.installedRoots : io.defaultInstalledRoots();
    zonas = [stateDir, installedTree.realPath(stateDir), ...installedRoots, ...installedRoots.map((x) => installedTree.realPath(x))];
  } catch (e) {
    // sin poder armar las zonas no se deja de mirar: quedan las carpetas de siempre de la casa
    logHookError(e);
    const casa = opts.home || os.homedir();
    // (la carpeta del estado de antes la nombra la pieza de las rutas del arnés; sin ella, la del estado de hoy)
    let deAntes;
    try { deAntes = require(path.join(__dirname, '..', '..', '..', 'scripts', 'setup', 'harness', 'tycon-home.js')).legacyStateDir(casa); } catch { deAntes = stateDirOf(casa); }
    zonas = [deAntes, path.join(casa, '.tycon')];
  }
  return noSePorFormaSinLeer(event, { zonas, home: opts.home || os.homedir(), lector: opts.lectorComun }) || r;
}

function decidirPorLasReglas(event, opts = {}) {
  const r = handleConComentarios(event, opts);
  if (r && r.block) return r;
  const original = event?.tool_input?.command;
  const variantes = typeof original === 'string' ? variantesConSeparador(original) : [];
  if (!variantes.length) return r;
  if (variantes.demasiadas) {
    return { block: `⛔ tycon-pipeline — DEMASIADAS CABECERAS SIN «;»\n\n  El comando tiene más de ${TOPE_DE_CABECERAS} cabeceras de bloque sin \`;\` antes de lo que corren (\`for ((…)) do\`, \`if (…) then\`, \`while (…) do\`, \`for x do\`): no se puede leer qué corre cada cuerpo.\n  Poné el \`;\` (\`for ((…)); do\`, \`if (…); then\`) o partilo en comandos más chicos.\n` };
  }
  paso('las lecturas con un ; detrás de las cabeceras de bloque');
  const antes = modoDeLectura().soloDecidir;
  modoDeLectura({ soloDecidir: true });
  try {
    for (const v of variantes) {
      const conSeparador = handleConComentarios({ ...event, comandoTalCual: original, tool_input: { ...event.tool_input, command: v } }, opts);
      if (conSeparador && conSeparador.block) return conSeparador;
    }
  } finally {
    modoDeLectura({ soloDecidir: antes });
  }
  return r;
}

function handleConComentarios(event, opts = {}) {
  modoDeLectura({ apagoAlgo: false });
  const r = handleUnaLectura(event, opts);
  if ((r && r.block) || !modoDeLectura().apagoAlgo) return r;
  paso('la segunda lectura, sin los comentarios');
  const antes = modoDeLectura().soloDecidir;
  modoDeLectura({ leerComentarios: false });
  modoDeLectura({ soloDecidir: true });
  try {
    const comoAntes = handleUnaLectura(event, opts);
    if (comoAntes && comoAntes.block) return comoAntes;
  } finally {
    modoDeLectura({ leerComentarios: true });
    modoDeLectura({ soloDecidir: antes });
  }
  return r;
}

function handleUnaLectura(event, opts = {}) {
  {
    let perdida = null;
    paso('mirando si se pierde una ejecución');
    try { perdida = ejecucionPerdida(event); } catch (e) { logHookError(e); perdida = { block: `🔴 EJECUCIÓN PERDIDA — no pude revisar las piezas de la ejecución (${e.message}): frena hasta poder mirarlas.\n` }; }
    if (perdida) return perdida;
  }
  {
    let abierta = null;
    paso('mirando si borra una ejecución abierta');
    try { abierta = borraEjecucionAbierta(event); } catch (e) { logHookError(e); abierta = { block: `🔒 CERRÁ LA EJECUCIÓN ANTES — no pude revisar si el comando borra la carpeta de una ejecución abierta (${e.message}): frena hasta poder mirarlo.\n` }; }
    if (abierta) return abierta;
  }
  {
    let huella = null;
    paso('mirando las constancias de un commit o un empuje');
    try { huella = constanciasSinHuella(event, opts); } catch (e) { logHookError(e); huella = { block: `🔒 CONSTANCIA SIN MIRAR — no pude revisar las constancias antes del commit o del empuje (${e.message}): frena hasta poder mirarlas.\n` }; }
    if (huella) return huella;
  }
  {
    let coordinadora = null;
    paso('mirando lo que se escribe en la carpeta de la coordinadora');
    try { coordinadora = coordinadoraPorConsola(event, opts); } catch (e) { logHookError(e); coordinadora = null; }
    if (coordinadora) return coordinadora;
  }
  {
    // una lista de pendientes congelada no se escribe: los pendientes van al tablero (scripts/lib/frozen-lists.js). Si
    // algo falla, deja pasar y lo anota
    let congelada = null;
    paso('mirando si escribe una lista congelada');
    try { congelada = listasCongeladasPorConsola(event, opts); } catch (e) { logHookError(e); congelada = null; }
    if (congelada) return congelada;
  }
  {
    // las firmas de las exenciones del repo no se borran ni se mueven a mano (T-572). Si el freno falla y el comando
    // nombra su carpeta, frena: no pude mirar no es limpio
    let firmas = null;
    paso('mirando si borra o mueve la firma de una exención');
    try { firmas = firmasPorConsola(event); } catch (e) {
      logHookError(e);
      const cmd = String(event?.tool_input?.command || '');
      firmas = NOMBRA_FIRMAS.test(cmd) && BORRA_O_MUEVE.test(cmd) ? { block: `🔒 FIRMA SIN MIRAR — no pude revisar si el comando borra o mueve la firma de una exención o el registro del modo de trabajo (${e.message}): frena hasta poder mirarlo.\n` } : null;
    }
    if (firmas) return firmas;
  }
  // el stash que se llevaría archivos de otra sesión viva, y el drop/pop/clear de lo que guardó otra
  // (lib/stash-guard.js). Una falla del freno queda en hook-errors.log y deja pasar: el caso de «no pude calcular» lo decide él
  if (deConsola(event)) {
    let stash = null;
    try {
      const cmd = event?.tool_input?.command;
      if (typeof cmd === 'string' && /\bstash\b/.test(cmd)) {
        paso('mirando un stash');
        stash = require('./lib/stash-guard.js').evaluar({
          cmd, cwd: nativePath(event?.cwd || process.cwd()), sessionId: resolveSessionId(event?.session_id),
          stateDir: opts.stateDir || require('./lib/story-gate-io.js').DEFAULT_STATE_DIR,
          avisar: (texto) => logHookError(texto, 'stash-guard sin medir'),
        });
      }
    } catch (e) { logHookError(e, 'stash-guard'); stash = null; }
    if (stash && stash.block) return stash;
  }
  let deprecado = null;
  try {
    const cmd = event?.tool_input?.command;
    if (cmd && deConsola(event)) {
      const baseCwd = nativePath(event?.cwd || process.cwd());
      paso('mirando si escribe código deprecado');
      deprecado = require('./on-deprecated-edit.js').porLaTerminal({
        cmd, cwd: cwdDelComando(cmd, baseCwd),
        // todo destino, sea o no código: lo deprecado puede ser una guía, un esquema o una configuración
        destinos: (c, cwd) => destinosResueltos(c, cwd, process.platform, { keep: () => true, cuentas: leeCuentas(event) }).map((d) => d.abs),
        sessionId: resolveSessionId(event?.session_id),
        stateDir: opts.stateDir || require('./lib/story-gate-io.js').DEFAULT_STATE_DIR,
        via: `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}`,
      });
    }
  } catch (e) { logHookError(e); deprecado = null; }
  if (deprecado && deprecado.block) return deprecado;
  paso('mirando el carril y las historias');
  return handleCarrilEHistoria(event, opts) || deprecado;
}

// Bash, la herramienta PowerShell de Claude Code en Windows y Monitor, que corre su comando de fondo: las tres traen el
// comando en la misma entrada. Un evento sin nombre de herramienta es el de las pruebas y el de Codex
const HERRAMIENTAS_DE_CONSOLA = ['Bash', 'PowerShell', 'Monitor'];
const deConsola = (event) => !event?.tool_name || HERRAMIENTAS_DE_CONSOLA.includes(event.tool_name);

// ── «no sé»: una forma que el lector no lee, en un comando que nombra algo protegido ──────────────
// El freno lee el comando con código propio, y bash tiene cientos de formas de armar una ruta. En vez de seguir cada una,
// el lector común dice cuáles no lee (`FORMAS_SIN_LEER` de scripts/lib/shell-parse.js). Si el comando usa una y además
// nombra una zona protegida, el freno no sabe adónde escribe: frena y lo dice. Sin mención, no mira nada y decide como
// siempre.
const VARIABLE_DEL_SHELL = /\$\{[^{}$]*\}|\$(?:[A-Za-z_]\w*|\d+|[@*#?!-])/g;
// (lo de adentro, sin la barra en la segunda alternativa y con tope de largo: cada letra se lee de una sola manera, y
// miles de `[` sin cerrar no hacen esperar al freno)
// Un `]` pegado a la apertura (o detrás de `!` o `^`) es una letra del corchete, no su cierre: `[]t]`.
const UN_CORCHETE = /\[[!^]?\]?(?:\\.|[^\]\s\\]){0,64}\]/g;
const CUALQUIERA = '\u0001';                              // lo que deja un corchete de comodín: una letra cualquiera
const escaparParaExpresion = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * La zona protegida o la carpeta firmada que el texto del comando nombra, o null. «Nombra» es una mención en el texto, no
 * una ruta resuelta: se mira tal cual y también sin las barras de fin de renglón, sin comillas, sin barras invertidas
 * y sin variables, y con cada corchete de comodín como una letra cualquiera (`.tycon-pipelin[e\]]`). Una zona cuenta
 * escrita absoluta, con `~` o con `$HOME`. Sin mayúsculas ni minúsculas: de más frena, de menos no.
 */
function mencionaZona(cmd, { zonas = [], home = os.homedir() } = {}) {
  const t = String(cmd || '');
  const casa = String(home || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const conCasa = (x) => x.replace(/\$\{HOME\}|\$HOME(?![\w])/g, '~');
  const junto = t.replace(/\\\r?\n/g, '');
  const sinComillas = junto.replace(/['"]/g, '');
  const sinBarras = sinComillas.replace(/\\/g, '');
  const lecturas = new Set();
  for (const x of [t, junto, sinComillas, sinBarras, sinComillas.replace(/\\/g, '/')]) {
    lecturas.add(conCasa(x).toLowerCase());
    lecturas.add(conCasa(x).replace(VARIABLE_DEL_SHELL, '').toLowerCase());
  }
  // un corchete de comodín vale una letra cualquiera: se saca antes que las barras, que son parte de él
  const deCorchetes = junto.includes('[') ? conCasa(sinComillas).replace(UN_CORCHETE, CUALQUIERA).replace(/\\/g, '').toLowerCase() : null;
  // (y también sin las variables, como las demás lecturas: `.tycon-pipelin${X}[e\]]`)
  const conCorchetes = deCorchetes === null ? null : `${deCorchetes}\n${deCorchetes.replace(VARIABLE_DEL_SHELL, '')}`;
  const escritas = [];                                     // cada zona, como se la puede escribir
  for (const z of zonas) {
    const abs = String(z || '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (abs.length < 2) continue;
    escritas.push({ zona: z, texto: abs.toLowerCase() });
    if (casa && abs.toLowerCase().startsWith(`${casa.toLowerCase()}/`)) escritas.push({ zona: z, texto: `~${abs.slice(casa.length)}`.toLowerCase() });
  }
  const borde = (c) => c === undefined || !/[\w-]/.test(c);
  for (const { zona, texto } of escritas) {
    for (const l of lecturas) {
      for (let k = l.indexOf(texto); k >= 0; k = l.indexOf(texto, k + 1)) if (borde(l[k + texto.length])) return zona;
    }
    if (conCorchetes && conCorchetes.includes(CUALQUIERA)) {
      const re = new RegExp(`${[...texto].map((c) => `(?:${escaparParaExpresion(c)}|${CUALQUIERA})`).join('')}(?![\\w-])`);
      const m = re.exec(conCorchetes);
      if (m && m[0].includes(CUALQUIERA)) return zona;
    }
  }
  for (const l of lecturas) { const m = NOMBRA_FIRMAS.exec(l); if (m) return m[0]; }
  // la carpeta firmada con un corchete en el nombre (`.tycon/exemption[s\]]`): `.tycon` y un corchete en la misma palabra
  if (conCorchetes) {
    const tycon = [...'.tycon'].map((c) => `(?:${escaparParaExpresion(c)}|${CUALQUIERA})`).join('');
    const m = new RegExp(`${tycon}[\\\\/]+[\\w.${CUALQUIERA}-]*`).exec(conCorchetes) || new RegExp(`${tycon}`).exec(conCorchetes);
    if (m && m[0].includes(CUALQUIERA)) return m[0].split(CUALQUIERA).join('[…]');
  }
  return null;
}

// una decisión por comando: las lecturas de más del mismo comando (sin comentarios, con un `;` tras las cabeceras) no
// vuelven a leerlo
const noSeYaMirado = new Map();
/**
 * El «no sé» del freno de escrituras: `{ block }` si el comando nombra una zona protegida y usa una forma que el lector
 * común no lee, o si con esa mención el lector no pudo contestar; null si no.
 */
function noSePorFormaSinLeer(event, { zonas, home, lector } = {}) {
  const cmd = String(event?.comandoTalCual || event?.tool_input?.command || '');
  if (!cmd) return null;
  // la carpeta del comando: con ella el lector reconoce el mismo archivo escrito `l` y leído `./l` o `"$PWD/l"`
  // (sin carpeta en el evento, `undefined`: el lector usa la del proceso, que es la de la sesión; con `null` compararía
  // los nombres como están escritos)
  const cwd = typeof event?.cwd === 'string' && event.cwd ? event.cwd : undefined;
  const clave = `${zonas.join('\n')}\n${home}\n${cwd}\n${cmd}`;
  if (!lector && noSeYaMirado.has(clave)) return noSeYaMirado.get(clave);
  const decidir = () => {
    const mencion = mencionaZona(cmd, { zonas, home });
    if (!mencion) return null;
    const cartel = (porque, como) => ({ block: [
      `⛔ tycon-pipeline — no sé adónde escribe este comando: ${porque}, y nombra algo protegido (${String(mencion).slice(0, 160)}).`,
      '',
      '  El freno no sigue cada forma del shell: ante una que no lee y algo protegido, frena en vez de adivinar.',
      `  Cómo seguir: ${como}`,
      '',
    ].join('\n') });
    let formas;
    try {
      const sp = typeof lector === 'function' ? lector() : require('./lib/bash-gate-expansions.js').partidorComun();
      if (!sp || !Array.isArray(sp.FORMAS_SIN_LEER) || typeof sp.leerComando !== 'function') throw new Error('el lector común no trae la lista de formas sin leer');
      formas = sp.leerComando(cmd, { cwd, home }).formasSinLeer;
      if (!Array.isArray(formas)) throw new Error('el lector común no dijo qué formas no lee');
    } catch (e) {
      logHookError(e, 'FRENÓ POR FALLA DEL LECTOR');
      return cartel(`el lector de comandos no pudo leerlo (${String((e && e.message) || e).slice(0, 120)})`,
        'es una falla del freno, no del comando: avisá para que se arregle; mientras tanto, partilo en comandos más simples o escribí con el editor (Edit/Write).');
    }
    if (!formas.length) return null;
    const una = formas[0];
    const mas = formas.length > 1 ? ` (y ${formas.length - 1} más: ${[...new Set(formas.slice(1).map((f) => f.forma))].join(', ')})` : '';
    return cartel(`usa una forma que el freno no lee, «${una.forma}» en «${una.tramo}»${mas}`,
      'partí el comando en pasos que no usen esa forma, o escribí el archivo con el editor (Edit/Write). Una función de ayuda, pasala a un guion en la carpeta temporal y corré el guion en otro comando, con su ruta escrita.');
  };
  const r = decidir();
  if (!lector) { if (noSeYaMirado.size > 64) noSeYaMirado.clear(); noSeYaMirado.set(clave, r); }
  return r;
}

function handleCarrilEHistoria(event, opts = {}) {
  const laneOff = String(process.env.TYCON_STORY_GATE || '').toLowerCase() === 'off';
  const skillOff = String(process.env.TYCON_STORY_SKILL_GATE || '').toLowerCase() === 'off';
  if (!deConsola(event)) return null;
  const cmd = event?.tool_input?.command;
  if (!cmd) return null;
  const baseCwd = nativePath(event?.cwd || process.cwd());
  const io = require('./lib/story-gate-io.js');
  const stateDir = opts.stateDir || io.DEFAULT_STATE_DIR;
  const installedTree = require('./lib/installed-tree.js');
  const installedRoots = Array.isArray(opts.installedRoots) ? opts.installedRoots : io.defaultInstalledRoots();
  const { isInside } = require('./lib/atdd-preedit.js');
  // Con un comando ambiguo (varios cd), de las carpetas donde puede caer una escritura relativa vale la que hace caer en
  // el repo de la corrida una de código o un manifiesto (alcanza con una para frenar); si no hay, la que hace caer
  // cualquiera (una carpeta, un borrado); si tampoco, la primera. El lado que frena
  const carpetas = carpetasDelComando(cmd, baseCwd);
  let cwd = carpetas[0];
  if (carpetas.length > 1) {
    try {
      const marcador = io.readMarker(stateDir, resolveSessionId(event?.session_id));
      const repoCorrida = marcador && marcador.repoPath;
      const relativos = relativosDe(String(cmd), String(cmd)) || [];
      const enRepo = (c, soloCodigo) => repoCorrida && relativos.some((t) => {
        const abs = resolveTarget(expandirRuta(cmd, t).valor, c, process.platform, { homeVariable: true });
        const adentro = isInside(repoCorrida, abs) || isInside(installedTree.realPath(repoCorrida), installedTree.realPath(abs));
        return adentro && (!soloCodigo || isCodeFile(abs) || isManifestFile(abs));
      });
      cwd = carpetas.find((c) => enRepo(c, true)) || carpetas.find((c) => enRepo(c, false)) || carpetas[0];
    } catch (e) { logHookError(e); }
  }
  // el estado y el árbol instalado del arnés se miran por ruta real, sea cual sea la extensión; las constancias de los
  // cambios de control, por su final
  const stateReal = installedTree.realPath(stateDir);
  const { signedRecordKind } = require('./lib/story-gate.js');
  const { protegido, zonas, zonaQueAlcanzaElComodin, conLlaves, keep } = zonaProtegida({ cmd, cwd, stateDir, stateReal, installedRoots });  // las constancias de cambio de control, sin interruptor: como el freno de Edit y Write. Si el lector se cae (un guion
  // que corre el comando y no puede leer), no se sabe qué escribe: frena y lo dice, en vez de dejar pasar sin mirar
  let constancias;
  try { constancias = constanciasTocadas(cmd, cwd, stateDir, baseCwd); } catch (e) {
    logHookError(e, 'FRENÓ POR FALLA DEL LECTOR');
    return { block: [
      `🔒 CONSTANCIA SIN MIRAR — el freno no pudo leer lo que corre este comando (${String((e && e.message) || e).slice(0, 160)}),`,
      '  así que no sabe si escribe una constancia firmada o un registro protegido: el comando no corrió.',
      `  La falla quedó en ${registroDeFallas()}. Es una falla del freno, no del comando: avisá para que se arregle.`,
      '  Mientras tanto, si el comando corre un guion, sus partes se pueden correr por separado.',
      '',
    ].join('\n') };
  }
  // el registro de las aprobaciones de la persona, también al borrarlo o moverlo
  const aprobaciones = constancias.length ? [] : aprobacionesTocadas(cmd, cwd, stateDir);
  if (aprobaciones.length) {
    const sg = require('./lib/story-gate.js');
    const via = `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}`;
    // el comando que nombra el registro (su carpeta, un archivo suyo, su nombre en un texto) recibe su cartel. El que lo
    // alcanza sólo por una carpeta que lo contiene borra el estado entero, con los marcadores: el cartel es el del estado,
    // que dice cómo se cierra una ejecución; el del registro queda para cuando ese freno está apagado (éste no se apaga)
    const directo = aprobaciones.some((a) => /(^|[^\w.-])owner-approvals(?![\w.-])/i.test(String(a)));
    const tocados = directo || laneOff ? [] : marcadoresTocados(cmd, cwd, stateDir);
    return { block: (tocados.length ? sg.markerDeleteMessage(tocados, via) : sg.blockMessage({ kind: 'owner-approvals' }, { filePath: aprobaciones[0], via })) + '\n' };
  }
  // las marcas de las constancias dadas en la terminal, también al borrarlas o moverlas
  const marcasDeTerminal = constancias.length ? [] : marcasDeTerminalTocadas(cmd, cwd, stateDir);
  if (marcasDeTerminal.length) {
    const sg = require('./lib/story-gate.js');
    const via = `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}`;
    // como el registro: el que las alcanza sólo por una carpeta de arriba borra el estado entero y recibe ese cartel
    const directo = marcasDeTerminal.some((a) => /(^|[^\w.-])terminal-acknowledgments(?![\w.-])/i.test(String(a)));
    const tocados = directo || laneOff ? [] : marcadoresTocados(cmd, cwd, stateDir);
    return { block: (tocados.length ? sg.markerDeleteMessage(tocados, via) : sg.blockMessage({ kind: 'terminal-acknowledgments' }, { filePath: marcasDeTerminal[0], via })) + '\n' };
  }
  // el registro del modo de trabajo (las elecciones y las propuestas del estado, y la carpeta del repo), igual
  const elecciones = constancias.length ? [] : eleccionesDeModoTocadas(cmd, cwd, stateDir);
  if (elecciones.length) {
    const sg = require('./lib/story-gate.js');
    const via = `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}`;
    const directo = elecciones.some((a) => /(^|[^\w.-])work-mode-choices(?![\w.-])/i.test(String(a)));
    const tocados = directo || laneOff ? [] : marcadoresTocados(cmd, cwd, stateDir);
    return { block: (tocados.length ? sg.markerDeleteMessage(tocados, via) : sg.blockMessage({ kind: 'work-mode-choices' }, { filePath: elecciones[0], via })) + '\n' };
  }
  // el registro de las sesiones que abrió la coordinadora, también al borrarlo o moverlo
  const lanzadas = constancias.length ? [] : lanzadasTocadas(cmd, cwd, stateDir);
  if (lanzadas.length) {
    const sg = require('./lib/story-gate.js');
    return { block: sg.blockMessage({ kind: 'launched-sessions' }, { filePath: lanzadas[0], via: `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}` }) + '\n' };
  }
  // el buzón de la oficina, también al borrarlo o moverlo
  const buzon = constancias.length ? [] : buzonTocado(cmd, cwd, stateDir);
  if (buzon.length) {
    const sg = require('./lib/story-gate.js');
    const via = `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}`;
    const directo = buzon.some((a) => /(^|[^\w.-])office[\\/](?:inbox|tomados|usados|messages\.jsonl)/i.test(String(a)) || /[\\/]office[\\/]?$/.test(String(a)));
    const tocados = directo || laneOff ? [] : marcadoresTocados(cmd, cwd, stateDir);
    return { block: (tocados.length ? sg.markerDeleteMessage(tocados, via) : sg.blockMessage({ kind: 'office-mailbox' }, { filePath: buzon[0], via })) + '\n' };
  }
  // el registro de los críticos que reportaron los revisores, también al borrarlo o moverlo
  const criticos = constancias.length ? [] : criticosTocados(cmd, cwd, stateDir);
  if (criticos.length) {
    const sg = require('./lib/story-gate.js');
    return { block: sg.blockMessage({ kind: 'reported-criticals' }, { filePath: criticos[0], via: `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}` }) + '\n' };
  }
  // el registro de corridas de los revisores, también al borrarlo o moverlo
  const corridas = constancias.length ? [] : corridasDeRevisoresTocadas(cmd, cwd, stateDir);
  if (corridas.length) {
    const sg = require('./lib/story-gate.js');
    return { block: sg.blockMessage({ kind: 'advisor-runs' }, { filePath: corridas[0], via: `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}` }) + '\n' };
  }
  // las fotos de lo protegido, también al borrarlas o moverlas
  const fotos = constancias.length ? [] : fotosTocadas(cmd, cwd, stateDir);
  if (fotos.length) {
    const sg = require('./lib/story-gate.js');
    return { block: sg.blockMessage({ kind: 'write-photos' }, { filePath: fotos[0], via: `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}` }) + '\n' };
  }
  // la revisión automática del plan, también al borrarla o moverla, o con un `--out` que no es el del corredor del pase
  const ajena = constancias.length ? null : salidaAjenaALaRevision(cmd, cwd, stateDir, installedRoots);
  const revisionDelPlan = constancias.length ? [] : ajena ? [ajena] : revisionDelPlanTocada(cmd, cwd, stateDir);
  if (revisionDelPlan.length) {
    const sg = require('./lib/story-gate.js');
    return { block: sg.blockMessage({ kind: 'plan-review' }, { filePath: revisionDelPlan[0], via: `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}` }) + '\n' };
  }
  if (constancias.length) {
    const sg = require('./lib/story-gate.js');
    // el registro del arnés y la carpeta de una ejecución son estado del pipeline; lo demás, su constancia
    const kind = constancias.map((c) => sg.signedRecordKind(String(c).replace(/ \(.*\)$/, ''))).find(Boolean)
      || (constancias.some((c) => /(^|[\\/])gates\.log$|\(no se puede ver qué trae lo que se descomprime\)$/.test(String(c))) ? 'state-dir' : 'control-approvals');
    return { block: sg.blockMessage({ kind }, { filePath: constancias[0], via: `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}` }) + '\n' };
  }
  // los guiones que corre, para la regla de la ruta grave (más abajo)
  const porNombre = [];
  let guionesDeShell = [];
  // un guion guardado en un archivo (`python3 p.py`, `node p.js <historia>`): lo que escribe se mira como si llegara por
  // la entrada. La constancia frena sin interruptor; la historia, con el freno de historias prendido
  {
    // el guion grande es el del main que trajo su copia: el arnés que frena está atrás (A224)
    const alDia = (archivo) => (igualAlMainDeSuCopia(archivo) ? `  Es el archivo del main que trajo su copia, pero el arnés que frena tiene un main más viejo. Ponelo al día y\n  repetí el comando: node "${path.resolve(__dirname, '..', '..', '..', 'scripts', 'setup', 'harness.js')}" update (en un clon del arnés,\n  git -C "${path.resolve(__dirname, '..', '..', '..')}" fetch origin main).\n` : '');
    // también los que lanza un guion de shell del disco que el comando corre (T-940)
    const SH = require('./lib/bash-gate-shell-test.js');
    guionesDeShell = SH.guionesDeShellQueCorre(cmd, cwd, baseCwd, installedRoots);
    const deShell = SH.renglonesQueLanzan(guionesDeShell);
    for (const g of [cmd, ...deShell].flatMap((t) => guionesEnArchivo(t, [...new Set([cwd, baseCwd])], installedRoots))) {
      const via = `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 100)} (el guion ${path.basename(g.archivo)})`;
      // el de un `(cd X && …)` corre desde X: lo que escribe y sus argumentos se resuelven desde ahí
      const aqui = g.carpeta || cwd;
      // uno muy grande no se lee entero: si escribe y nombra una historia o una constancia, frena. Donde corre y donde
      // vive sin historias, la palabra suelta no cuenta: sí la ruta de una historia y la constancia
      if (g.grande) {
        porNombre.push({ g, aqui, escribe: !!g.texto && (guionEscribe(g.texto) || algunOpenEscribe(g.texto)) });
        // donde no hay historias cuenta la ruta de una, no la palabra; y en un guion de JavaScript, un renglón que es entero
        // un comentario (`// …`, `/* …`, ` * …`) no corre: lo que nombra ahí (un ejemplo de ruta, una clave del tablero) no
        // es una historia que el guion toca. Con historias en el repo, la palabra cuenta en cualquier lado
        const nombra = () => {
          if (repoConHistorias(aqui) || repoConHistorias(path.dirname(g.archivo))) return MENCIONA_HISTORIA.test(g.texto);
          const codigo = /\.[cm]?[jt]s$/i.test(g.archivo) ? String(g.texto).replace(/^[ \t]*(?:\/\/|\/\*|\*).*$/gm, '') : g.texto;
          return NOMBRA_RUTA_DE_HISTORIA.test(codigo);
        };
        if (!g.texto || ((guionEscribe(g.texto) || algunOpenEscribe(g.texto)) && nombra())) {
          return { block: `⛔ tycon-pipeline — GUION QUE NO SE PUEDE LEER ENTERO\n\n  ${g.archivo}\n  (detectado en ${via})\n  Es demasiado grande para ver qué escribe, y nombra una historia o una constancia. Una historia se edita con\n  la herramienta de edición (Edit/Write); una constancia la firma una persona.\n  Cómo seguir: escribí la historia con Edit o Write, o pedile la firma a una persona.\n${alDia(g.archivo)}` };
        }
        continue;
      }
      // el revisado (los bytes de main en otra copia) no se lee entero: lo que escribe ya pasó la revisión de main, y sus
      // argumentos cuentan como destinos (una constancia entre ellos frena)
      const escritos = g.revisado ? { rutas: [], armadosSinSaber: true } : escritosDelGuion(g);
      const resolver = (t) => resolveTarget(t, aqui, process.platform, { homeVariable: true });
      // un destino que arma de un modo que no se lee (`argparse`, un desempaquetado) puede ser cualquier argumento
      const abs = [...[...escritos.rutas, ...(escritos.armadosSinSaber ? g.argv : [])].map(resolver), ...rutasArmadasDelGuion(g, aqui, cmd, escritos.armadosSinSaber)];
      porNombre.push({ abs });
      const constancia = abs.find((p) => signedRecordKind(p) !== null || signedRecordKind(installedTree.realPath(p) || p) !== null);
      if (constancia) {
        const sg = require('./lib/story-gate.js');
        return { block: sg.blockMessage({ kind: sg.signedRecordKind(constancia) || 'control-approvals' }, { filePath: constancia, via }) + '\n' };
      }
      if (skillOff) continue;
      // una historia entre los argumentos cuenta como escrita: lo que el guion hace con ella no se termina de ver desde acá
      // (un modo en una variable, en el lugar, un programa que lanza). También pegada a una opción (`--file=<historia>`,
      // `file:<historia>`, `-o<historia>`), con variables, llaves y comodines del shell, y por un enlace, aunque no
      // termine en `.md`; un comodín que puede traer una historia y tiene más archivos de los que se miran, frena
      let recortado = false;
      const argumentos = g.argv.flatMap((a) => {
        const v = String(a);
        const formas = [v, v.replace(/^[^=:]*[=:]/, '')];
        if (/^-[A-Za-z]./.test(v)) formas.push(v.slice(2));
        return [...new Set(formas)];
      }).flatMap((v) => {
        // `$PWD` es la carpeta desde donde corre el comando
        const valor = String(expandirRuta(cmd, v.replace(/^\$\{?PWD\}?(?=[\\/]|$)/, aqui)).valor ?? v);
        return expandirLlaves(valor).flatMap((x) => {
          if (!/[*?[]/.test(x)) return [x];
          const aviso = {};
          const halladas = expandirComodin(x, aqui, aviso);
          if (aviso.recortado && !/\.(?!md$)[A-Za-z0-9]+$/i.test(x)) recortado = true;
          return halladas;
        });
      });
      const esHistoria = (p) => {
        const real = installedTree.realPath(p) || p;
        let st;
        try { st = fs.statSync(real); } catch { return false; }
        // un archivo grande que no termina en `.md` no se abre para ver si es una historia
        if (!st.isFile() || (st.size > 1024 * 1024 && !/\.md$/i.test(p) && !/\.md$/i.test(real))) return false;
        return estadoDeHistoria(real) !== null;
      };
      const historias = [...new Set([...abs, ...argumentos.map(resolver)])].filter(esHistoria);
      if (recortado) historias.push('(un comodín entre los argumentos con más archivos de los que se miran)');
      if (historias.length) {
        const recibe = historias.some((h) => !abs.includes(h)) ? ' — recibe la historia por argumento: para leerla, la herramienta de lectura' : '';
        return { block: require('./lib/story-gate.js').storyByConsoleMessage(historias, via + recibe) + '\n' };
      }
    }
  }
  if (!laneOff) {
    // los marcadores de la ejecución, de esta sesión o de otra, con la ejecución abierta o no
    const tocados = marcadoresTocados(cmd, cwd, stateDir);
    if (tocados.length) {
      return { block: require('./lib/story-gate.js').markerDeleteMessage(tocados, `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}`) + '\n' };
    }
    const r = frenoBorrarYArmados({
      cmd, cwd, stateDir, sessionId: resolveSessionId(event?.session_id), io, isInside,
      via: `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}`,
      codex: require('./lib/story-skill-gate-io.js').isCodexEvent(event),
    });
    if (r) return r;
    // lo que otro programa escribe en el estado: el portón de carril sólo ve lo escrito a la vista
    const alEstado = estadoPorOtroPrograma(cmd, cwd, baseCwd, (abs) => isInside(stateDir, abs) || isInside(stateReal, installedTree.realPath(abs)));
    if (alEstado) {
      return { block: require('./lib/story-gate.js').blockMessage({ kind: 'state-dir' }, { filePath: alEstado, via: `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)} (lo corre otro programa)` }) + '\n' };
    }
  }
  // un `$(date …)` en el nombre de un informe se lee como un comodín: el destino entero, ya no «sin
  // resolver». La carpeta que se sabe no puede tocar el estado del pipeline ni el árbol instalado
  // desde cada carpeta donde puede estar parado el comando (`cd a || cd b`, dos `cd` seguidos), y siguiendo los enlaces
  // simbólicos que el comodín puede nombrar
  const basesPosibles = [...new Set([cwd, baseCwd, ...carpetas])];
  const sub = subcomandosComoComodin(cmd, (conocida, glob) => {
    // una variable que no se resuelve deja la carpeta sin saber: frena como hoy
    const ex = expandirRuta(cmd, conocida);
    if (ex.sinResolver.length) return false;
    const exGlob = expandirRuta(cmd, glob);
    if (exGlob.sinResolver.length) return false;
    const zonas = [stateDir, stateReal, ...installedRoots, ...installedRoots.map((r) => installedTree.realPath(r))];
    const toca = (p) => { const real = installedTree.realPath(p); return zonas.some((z) => isInside(z, p) || isInside(z, real) || isInside(p, z) || isInside(real, z)); };
    for (const base of basesPosibles) {
      if (toca(resolveTarget(ex.valor, base, process.platform, { homeVariable: true }))) return false;
      // lo que el comodín nombra en el disco, carpeta por carpeta (un enlace que da al estado); con un tramo recortado
      // no se sabe si quedó uno afuera
      const partes = exGlob.valor.split('/');
      for (let i = partes.findIndex((s) => s.includes('*')); i >= 0 && i < partes.length; i++) {
        const aviso = {};
        for (const p of expandirComodin(partes.slice(0, i + 1).join('/') || '.', base, aviso)) if (toca(p)) return false;
        if (aviso.recortado) return false;
      }
    }
    return true;
  });
  const cmdDestinos = sub.cmd;
  // Un destino que no se sabe resolver (una variable o un `$(…)` que no se calcula sin correrlo) no se puede probar fuera
  // del estado. Se mira el texto del destino y el de las asignaciones de las variables que usa (dos niveles): frena si
  // nombra una zona protegida (entera, o desde la casa con `~` o `$HOME`) o la carpeta del arnés en la casa (`~/.tycon`),
  // o si el cuerpo de un `$(…)` o de comillas invertidas, sin lo que va entre comillas simples, nombra la casa (`~`,
  // `$HOME`, un `cd` solo). `$PWD` se lee como la carpeta del comando. Lo que el comando lee de esas carpetas sin
  // escribirlas no cuenta. Se esquiva armando el nombre a pedazos (`$(printf %s .ty con)`) o con una variable que el freno
  // no sigue (`declare`, `read`): límite conocido y aceptado (opción B del dueño, A215)
  {
    const casa = os.homedir();
    const formasDe = (z) => {
      const out = [z];
      if (z && casa && (z === casa || z.startsWith(casa + path.sep))) {
        const resto = z.slice(casa.length);
        out.push(`~${resto}`, `$HOME${resto}`, `\${HOME}${resto}`);
      }
      return out;
    };
    // la carpeta del arnés en la casa cuenta como zona; en Mac y Windows el disco no distingue mayúsculas
    const sinMayusculas = process.platform === 'darwin' || process.platform === 'win32';
    // en Windows la zona viene con barras invertidas y el comando de Git Bash la escribe con barras normales (`C:/…`) o
    // en su forma (`/c/…`): se compara con barras normales, y la forma de Git Bash cuenta como otra forma de la zona
    const enWindows = process.platform === 'win32';
    const comparable = (x) => { const s = enWindows ? String(x).replace(/\\/g, '/') : String(x); return sinMayusculas ? s.toLowerCase() : s; };
    const deGitBash = (z) => (enWindows && /^[A-Za-z]:[\\/]/.test(String(z)) ? [`/${String(z)[0].toLowerCase()}${String(z).slice(2)}`] : []);
    const nombresDeZona = [...zonas().filter(Boolean), ...(casa ? [path.join(casa, '.tycon')] : [])].flatMap(formasDe).flatMap((z) => [z, ...deGitBash(z)]).map(comparable);
    // (`$USERPROFILE` es la casa en Windows)
    const nombraZona = (t) => /(?:~|\$\{?(?:HOME|USERPROFILE)\}?)[\\/]\.tycon\b/i.test(t) || nombresDeZona.some((z) => comparable(t).includes(z));
    // un `cd` solo en el comando deja la carpeta en la casa
    const cdSolo = /(^|[;&|(]\s*)cd\s*(?=$|[;&|)])/.test(String(cmd));
    const nombraCasa = (t) => {
      const sinSimples = String(t).replace(/'[^']*'/g, "''");
      // `pwd` parado en la casa (o en una carpeta que contiene una zona) también la nombra
      return /(^|[^\w~])~(?=[\/\s)`;|&"]|$)|\$\{?(?:HOME|USERPROFILE)\b/.test(sinSimples) || /(^|[;&|(]\s*)cd\s*(?=$|[;&|)])/.test(sinSimples)
        || (/(^|[;&|(\s])pwd\b/.test(sinSimples) && (cdSolo || zonas().some((z) => z && (isInside(cwd, z) || isInside(z, cwd)))))
        // la casa pedida a otro programa: `printenv HOME`, `os.homedir()`, `Path.home()`, `expanduser`, `getenv("HOME")`
        || /\bprintenv\s+HOME\b|\bhomedir\s*\(|\bPath\.home\s*\(|\bexpanduser\b|\bgetenv\s*\(\s*\\?["']?HOME\b|\bENV\s*\[\s*\\?["']HOME/.test(t);
    };
    // los cuerpos de las sustituciones, con paréntesis adentro (`$(python3 -c "print('x')")`); con tope
    const cuerposDe = (texto) => {
      const out = [];
      for (let k = texto.indexOf('$('); k >= 0 && out.length < 100; k = texto.indexOf('$(', k + 2)) {
        let hondo = 0;
        let fin = -1;
        for (let m = k + 1; m < texto.length && m < k + 20000; m++) {
          if (texto[m] === '(') hondo++;
          else if (texto[m] === ')' && --hondo === 0) { fin = m; break; }
        }
        out.push(texto.slice(k + 2, fin < 0 ? Math.min(texto.length, k + 20000) : fin));
      }
      for (const m of texto.matchAll(/`([^`]*)`/g)) out.push(m[1]);
      return out;
    };
    let asigs = [];
    // (sólo si hay algo que resolver: leer las asignaciones recorre los heredocs, y cuesta)
    if (/[$`]/.test(String(cmd))) { try { asigs = require('./lib/command-vars.js').asignaciones(cmd); } catch (e) { logHookError(e); } }
    // ¿el destino arranca adentro de unas comillas dobles? Sí cuando la comilla de antes es de un renglón del comando
    // (no del cuerpo de un heredoc) y abre unas comillas. Leída desde afuera, su comilla de cierre abriría otras y la
    // palabra se comería el resto del comando: `node "$X/m.js" ~/.tycon/h` nombraba la casa del arnés. Si lo anterior
    // no se sabe leer, se lee desde afuera, como antes
    let sinCuerpos = null;
    const arrancaEntreComillas = (texto, desde) => {
      if (desde < 1) return false;
      try {
        const cv = require('./lib/command-vars.js');
        if (sinCuerpos === null) sinCuerpos = cv.sinCuerposDeHeredoc(texto);
        return cv.abreComillasDobles(sinCuerpos, desde - 1);
      } catch (e) { logHookError(e); return false; }
    };
    // la palabra entera del shell desde donde empieza el destino: el lector corta en una comilla o en un blanco adentro
    // de un `$(…)` (`"$HOME"/x/$(echo a)/y` llega como `$HOME`)
    // (adentro de un `${…}` o de comillas invertidas, una comilla doble no cierra la palabra ni un blanco la corta:
    // `"${NOSE:+"x y"}$HOME/…"` es una sola palabra)
    const palabraEntera = (texto, desde) => {
      let modo = arrancaEntreComillas(texto, desde) ? '"' : '';
      let hondo = 0;
      let llaves = 0;
      let invertida = false;
      let k = desde;
      for (; k < texto.length && k < desde + 20000; k++) {
        const ch = texto[k];
        if (modo === "'") { if (ch === "'") modo = ''; continue; }
        if (ch === '\\') { k++; continue; }
        if (ch === '{' && texto[k - 1] === '$') { llaves++; continue; }
        if (ch === '}' && llaves) { llaves--; continue; }
        if (ch === '`') { invertida = !invertida; continue; }
        if (ch === '"' && (llaves || invertida)) continue;
        if (modo === '"') { if (ch === '"') modo = ''; else if (ch === '(' && texto[k - 1] === '$') hondo++; else if (ch === ')' && hondo) hondo--; continue; }
        if (ch === "'" || ch === '"') { modo = ch; continue; }
        if (ch === '(') { hondo++; continue; }
        if (ch === ')') { if (!hondo) break; hondo--; continue; }
        if (!hondo && !llaves && !invertida && /[\s;&|<>]/.test(ch)) break;
      }
      return texto.slice(desde, k);
    };
    // el destino con las variables que tienen una asignación en el comando reemplazadas por su texto (cuatro niveles), y
    // además ese texto suelto: `C=.x; D=~/$C/y` se lee `~/.x/y`
    const textoDe = (t) => {
      const valorDe = new Map();
      for (const a of asigs) valorDe.set(a.nombre, String(a.valor));
      let x = String(t);
      const piezas = [x];
      for (let nivel = 0; nivel < 4; nivel++) {
        const y = x.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (m, a1, a2) => (valorDe.has(a1 || a2) ? valorDe.get(a1 || a2) : m));
        if (y === x || y.length > 20000) break;
        x = y;
        piezas.push(x);
      }
      return piezas.join('\n');
    };
    const texto = String(cmd);
    // sin `$` ni comillas invertidas no hay destino sin resolver: no se vuelve a leer el comando (leerlo cuesta)
    for (const t of (/[$`]/).test(texto) ? [...extractWriteTargets(cmd, { keep: () => true, cuentas: event?.tool_name === 'Bash' }), ...trasCdSinResolver(cmd)] : []) {
      if (!/[$`]/.test(t)) continue;
      const ex = expandirRuta(cmd, t);
      const palabras = [];
      for (let k = texto.indexOf(t); k >= 0 && palabras.length < 20; k = texto.indexOf(t, k + 1)) palabras.push(palabraEntera(texto, k));
      // (la palabra entera también: `"$HOME"/x/$(echo a)` llega como `$HOME`, que sí se resuelve)
      const sinResolver = ex.sinResolver.length > 0 || /\$\(|`/.test(t) || palabras.some((w) => /\$\(|`/.test(w));
      if (!sinResolver) continue;
      // la palabra entera, sin comillas ni escapes y con las barras colapsadas, como las lee el shell (`"$HOME"/x`, `\.x`,
      // `a//b`, `a/./b`, `a/b/../b`)
      // y además con cada barra invertida como barra normal: entre comillas el shell la conserva y en Windows separa
      // carpetas (`"$NOSE$HOME\.tycon\state\x.json"` escribe en el estado)
      const crudo = textoDe([t, ...palabras].join('\n'));
      let suyo = [crudo.replace(/\\(.)/g, '$1'), crudo.replace(/\\/g, '/')].join('\n').replace(/["']/g, '').replace(/\/\.(?=\/)/g, '').replace(/\/{2,}/g, '/');
      const SUBE = /\/(?!\.\.(?:\/|$))[^/\s$`]+\/\.\.(?=\/)/g;
      for (let v = 0; v < 20 && SUBE.test(suyo); v++) { SUBE.lastIndex = 0; suyo = suyo.replace(SUBE, ''); }
      // la casa armada con el nombre de la persona: `/Users/$(whoami)`, `/home/$USER`
      const casaConNombre = /\/(?:Users|home)\/(?:\$\(\s*(?:whoami|logname|id)\b|`\s*(?:whoami|logname|id)\b|\$\{?(?:USER|LOGNAME)\b)/.test(suyo);
      // un `$(…)` con blancos adentro llega cortado (`/Users/$(id`): sus cuerpos se leen del comando entero
      const cortado = (String(t).match(/\$\(/g) || []).length > (String(t).match(/\)/g) || []).length;
      // cada pieza por separado (un `$(…)` sin cerrar de una pieza no se come la siguiente); una pieza relativa se lee
      // también desde la carpeta del comando
      const piezas = suyo.split('\n');
      // (las relativas y las que empiezan con `$PWD`, con la carpeta pegada y sus `..` colapsados)
      const colapsar = (x) => { let y = x; for (let v = 0; v < 20 && SUBE.test(y); v++) { SUBE.lastIndex = 0; y = y.replace(SUBE, ''); } SUBE.lastIndex = 0; return y; };
      // (en Windows la carpeta del comando, con barras normales: si no, sus `..` no se colapsan)
      const cwdB = enWindows ? String(cwd).replace(/\\/g, '/') : cwd;
      const conCarpeta = [
        ...piezas.filter((x) => x && !/^[/~$`]/.test(x)).map((x) => `${cwdB}/${x}`),
        ...piezas.filter((x) => /^\$\{?PWD\b/.test(x)).map((x) => x.replace(/^\$\{PWD\}|^\$PWD\b/, cwdB)),
      ].map((x) => colapsar(x.replace(/\/{2,}/g, '/')));
      let frena = casaConNombre || [...piezas, ...conCarpeta].some(nombraZona) || piezas.some((x) => cuerposDe(x).some(nombraCasa))
        || (cortado && cuerposDe(texto).some(nombraCasa));
      if (!frena && /\$\{?PWD\b/.test(t)) {
        const conCarpeta = String(ex.sinResolver.length ? t : ex.valor).replace(/\$\{PWD\}|\$PWD\b/g, cwd);
        const ex2 = expandirRuta(cmd, conCarpeta);
        if (!ex2.sinResolver.length && !/[$`]/.test(String(ex2.valor))) {
          const abs = resolveTarget(ex2.valor, cwd, process.platform, { homeVariable: true });
          frena = protegido(abs) || zonaQueAlcanzaElComodin(abs) !== null;
        }
      }
      if (frena) {
        return { block: require('./lib/story-gate.js').blockMessage({ kind: 'state-dir' }, { filePath: t, via: `Bash: ${texto.replace(/\s+/g, ' ').slice(0, 120)} (un destino que no se puede resolver y nombra la casa o el arnés)` }) + '\n' };
      }
    }
  }
  // Sin un camino rápido firmado (el mismo criterio que el portón), una ruta de riesgo alto del repo del arnés también se
  // mira aunque no sea código (T-1205). Una relativa, en cada carpeta donde puede caer: un `cd` que el freno no sigue
  // (`(cd .githooks && …)`, `pushd`) la lleva a otra. El carril se lee la primera vez que hace falta
  let sinCarrilFirmado = null;
  const sinCarrilAhora = () => {
    if (sinCarrilFirmado === null) {
      try {
        const sid = resolveSessionId(event?.session_id);
        const a = io.readAdhoc(stateDir, sid);
        sinCarrilFirmado = !(a && a.reason && io.adhocFirmado(stateDir, sid, a));
      } catch (e) { logHookError(e); sinCarrilFirmado = true; }
    }
    return sinCarrilFirmado;
  };
  // la primera ruta grave de la lista, o null: las que no se vieron, en una sola cuenta del riesgo por raíz (con miles
  // de destinos, una por ruta pasaba el plazo del freno)
  const gravesVistos = new Map();
  const lleganA = new Map();
  const primeraGrave = (lista) => {
    const vista = lista.find((a) => gravesVistos.get(a));
    if (vista) return gravesVistos.get(vista);
    const nuevas = [...new Set(lista.filter((a) => !gravesVistos.has(a)))];
    if (!nuevas.length) return null;
    let g;
    try { g = io.primeraGraveSinCarril(nuevas, { llegan: lleganA }); } catch (e) { logHookError(e); g = { abs: nuevas[0] }; }
    if (!g) { for (const a of nuevas) gravesVistos.set(a, false); return null; }
    gravesVistos.set(g.abs, g.raiz && g.file && !g.carpeta && lleganA.get(g.abs) ? path.join(g.raiz, g.file) : g.abs);
    return gravesVistos.get(g.abs);
  };
  // el comando entero en un paréntesis corre como sin él: su `cd` del principio (`(cd /otra && …)`) se sigue igual
  const deLoGrave = (() => {
    const m = /^\s*\(([\s\S]*)\)\s*$/.exec(String(cmd));
    let p = 0;
    for (const ch of m ? m[1].replace(/'[^']*'|"[^"]*"/g, '""') : '') if (ch === '(') p++; else if (ch === ')' && --p < 0) break;
    const c = m && p === 0 ? carpetasDelComando(m[1], baseCwd) : carpetas;
    return c.length === 1 ? c : carpetas;
  })();
  // la ruta grave donde puede caer el destino `v` (ya expandido), o null
  const dondeCae = (v, soloAca = null) => (soloAca ? [soloAca] : (path.isAbsolute(String(v)) ? [cwd] : deLoGrave))
    .flatMap((c) => rutasAlcanzadas(v, logHookError, resolveTarget(v, c, process.platform, { homeVariable: true })));
  const graveDondeCaiga = (v, soloAca = null) => primeraGrave(dondeCae(v, soloAca));
  // con comodines o una variable sin resolver, lo grave que existe donde puede caer (io.rutasDondePuedeCaer)
  const graveDelPatron = (texto, t) => {
    const ex = expandirRuta(texto, t, { parcial: true });
    const l = io.rutasDondePuedeCaer(ex.parcial ?? ex.valor ?? t, deLoGrave);
    return l ? primeraGrave(l) : null;
  };
  const keepConGrave = (t) => keep(t) || (sinCarrilAhora() && (graveDondeCaiga(expandirRuta(cmd, t).valor) !== null || graveDelPatron(cmd, t) !== null));
  // lo que el lector de destinos no ve y escribe, borra o mueve una ruta grave (el pase del #2888): frena igual
  if (!laneOff && sinCarrilAhora()) {
    let grave = null;
    try { grave = graveFueraDelLector({ cmd: cmdDestinos, cwd, guionesDeShell, porNombre, primeraGrave, dondeCae: (raw, c) => dondeCae(expandirRuta(cmdDestinos, raw).valor, c) }); } catch (e) { logHookError(e); }
    if (grave) {
      const rg = io.evaluate({ filePath: grave, sessionId: resolveSessionId(event?.session_id), cwd, stateDir, installedRoots,
        via: `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)} (por un camino que el lector de destinos no ve)` });
      if (rg.verdict.action === 'block') return { block: rg.message + '\n' };
    }
  }
  // una cuenta sin `$` (`(( a > b ))`) es cuenta sólo en un comando de Bash (`sinCuentasSueltas`)
  const targets = extractWriteTargets(cmdDestinos, { keep: keepConGrave, cuentas: leeCuentas(event), vacios: 1 });
  // lo que escriben git apply, am, checkout -- y restore en la copia donde corren: un destino más (bash-gate-git-batch.js)
  const deGit = escriturasDeGitParaElFreno(cmdDestinos, baseCwd, logHookError);
  const enOtras = protegidosEnOtrasCarpetas(cmdDestinos, carpetas, cwd, protegido);
  if (!skillOff) {
    // una historia que existe y no está en borrador no se escribe por consola (con o sin ejecución abierta)
    const historias = historiasPorConsola(cmd, cwd, targets, baseCwd, sub.destinos, 0, installedRoots, deGit.destinos);
    if (historias.length) {
      return { block: require('./lib/story-gate.js').storyByConsoleMessage(historias, `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}`) + '\n' };
    }
  }
  // Lo que un guion escribe a un destino armado (`p = 'src/x.js'` y después `open(p, 'w')`): la ruta que se lee de su
  // asignación o de sus argumentos es un destino más. La que no se lee se juzga abajo, como código en la carpeta donde
  // corre, cuando no hay carril ni ejecución abiertos. Sin esto, sin carril, sólo frenaban las rutas escritas a la vista.
  const armadosAbs = [];
  const armadosSinLeer = [];
  for (const a of destinosArmados(cmd)) {
    const lits = a.literal ? [a.literal] : (a.literales || []);
    if (lits.length) {
      for (const l of lits) {
        const ex = expandirRuta(cmd, l);
        // con una variable que no se resuelve (`"$F"` sin definir) la ruta no se lee: puede ser cualquier archivo
        if (ex.sinResolver.length) armadosSinLeer.push(l);
        else armadosAbs.push(resolveTarget(ex.valor, cwd, process.platform, { homeVariable: true }));
      }
      continue;
    }
    if (a.ext && !isCodeFile(`x${a.ext}`) && !isManifestFile(a.cola)) continue;
    armadosSinLeer.push(a.expr);
  }
  if (!targets.length && !enOtras.length && !armadosAbs.length && !armadosSinLeer.length && !deGit.destinos.length && !deGit.ilegibles.length) return null;

  const sessionId = resolveSessionId(event?.session_id);
  // Con las variables del comando y del ambiente expandidas; lo no resuelto queda anotado para el mensaje
  const resueltos = destinosResueltos(cmdDestinos, cwd, process.platform, { keep: keepConGrave, cuentas: leeCuentas(event), vacios: 1 });
  const absTargets = [...new Set([...resueltos.map((d) => d.abs), ...enOtras, ...armadosAbs, ...deGit.destinos])];
  // un comodín en el destino (`>> /p/est?do/x`, `{a,b}`, `**` y `(a|b)` de zsh): el shell lo expande y puede nombrar un
  // archivo del estado o del árbol instalado. Sin mirar el disco: si el comodín puede llegar adentro de una zona, frena
  // las llaves antes que las variables, como el shell: `{<estado>,$NOSE}` tiene una alternativa que se resuelve
  for (const d of resueltos) {
    for (const alt of (/\{[^{}]*,[^{}]*\}/).test(String(d.raw)) ? expandirLlaves(String(d.raw)) : []) {
      const ex = expandirRuta(cmdDestinos, alt);
      if (ex.sinResolver.length) continue;
      const x = resolveTarget(ex.valor, cwd, process.platform, { homeVariable: true });
      if (!absTargets.includes(x)) absTargets.push(x);
    }
    if (d.sinResolver.length) continue;
    for (const x of conLlaves(expandirRuta(cmdDestinos, d.raw).valor)) if (!absTargets.includes(x)) absTargets.push(x);
  }
  // un destino que el lector cortó en un blanco de un `$(…)`: el comodín se juzga con la palabra entera del shell
  for (const d of resueltos) {
    const raw = String(d.raw);
    if ((raw.match(/\$\(/g) || []).length <= (raw.match(/\)/g) || []).length) continue;
    const textoCmd = String(cmdDestinos);
    for (let k = textoCmd.indexOf(raw), n = 0; k >= 0 && n < 20; k = textoCmd.indexOf(raw, k + 1), n++) {
      let modo = '';
      let hondo = 0;
      let fin = k;
      for (; fin < textoCmd.length && fin < k + 20000; fin++) {
        const ch = textoCmd[fin];
        if (modo === "'") { if (ch === "'") modo = ''; continue; }
        if (ch === '\\') { fin++; continue; }
        if (modo === '"') { if (ch === '"') modo = ''; continue; }
        if (ch === "'" || ch === '"') { modo = ch; continue; }
        if (ch === '(') { hondo++; continue; }
        if (ch === ')') { if (!hondo) break; hondo--; continue; }
        if (!hondo && /[\s;&|<>]/.test(ch)) break;
      }
      const palabra = textoCmd.slice(k, fin).replace(/["']/g, '');
      const zona = zonaQueAlcanzaElComodin(resolveTarget(palabra, cwd, process.platform, { homeVariable: true }));
      if (zona && !absTargets.includes(path.join(zona, 'comodin'))) absTargets.push(path.join(zona, 'comodin'));
    }
  }
  for (const abs of [...absTargets]) {
    const zona = zonaQueAlcanzaElComodin(abs);
    if (zona && !absTargets.includes(path.join(zona, 'comodin'))) absTargets.push(path.join(zona, 'comodin'));
  }
  const sinResolverDe = new Map(resueltos.filter((d) => d.sinResolver.length).map((d) => [d.abs, d]));
  // los destinos relativos, si el comando cambia de carpeta con un `cd` (o `pushd`/`popd`) que `resolverCd` no sigue: su
  // carpeta no se sabe
  const relativosConCdSinSeguir = new Map();
  try {
    const sinCuerpos = String(cmdDestinos).replace(/'[^']*'|"[^"]*"/g, '""');
    if (/(^|[^\w./-])(?:cd|pushd|popd)(?=[\s;&|)]|$)/.test(sinCuerpos)) {
      const forma = resolverCd(cmdDestinos, nativePath(event?.cwd || process.cwd()));
      const seguido = forma.forma === 'minima' || forma.forma === 'medio' || (forma.forma === 'hoy' && leadingCd(cmdDestinos) && !/(^|[^\w./-])(?:pushd|popd)(?=[\s;&|)]|$)/.test(sinCuerpos));
      if (!seguido) {
        for (const d of resueltos) {
          const v = String(expandirRuta(cmdDestinos, d.raw).valor);
          if (!path.isAbsolute(v) && !/^~/.test(v) && !/^[A-Za-z]:[\\/]/.test(v)) relativosConCdSinSeguir.set(d.abs, d);
        }
      }
    }
  } catch (e) { logHookError(e); }
  try { io.anotarLlegadas(lleganA, cmdDestinos, cwd, resueltos, [...enOtras, ...armadosAbs, ...deGit.destinos]); } catch (e) { logHookError(e); lleganA.clear(); }
  // Antes de decidir y aunque los frenos estén apagados: dónde escribió la consola es un dato de la
  // corrida, no una decisión del freno.
  anotarEscriturasConsola(stateDir, sessionId, absTargets);
  if (laneOff && skillOff) return null;
  const via = `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}`;

  // ── Portón de CARRIL (código + estado del pipeline) ──────────────────────────────────────────
  if (!laneOff) {
    const passedCode = [];
    // un carril delegado no escribe una ruta de riesgo alto aunque no sea código (`.tycon/production.json`): sus
    // destinos ya leídos van todos al portón, que decide
    // (y un carril con lista no deja escribir lo que no nombra, sea código o no: también van todos)
    let delegado = false;
    let conLista = false;
    // sin carril, todo destino va al portón: en el repo del arnés frena una ruta de riesgo alto, sea código o no (T-1205)
    try {
      const a = io.readAdhoc(stateDir, sessionId);
      delegado = !!(a && (a.via === 'delegacion' || Array.isArray(a.allowedFiles)));
      conLista = !!(a && Array.isArray(a.allowedFiles));
    } catch (e) { logHookError(e); }
    // un destino armado que no se lee puede ser cualquier archivo: se le pregunta al portón como si fuera código de la
    // carpeta donde corre, y frena lo que no tiene carril y la ejecución a la que le falta una pieza (no dependen del
    // archivo). Con un carril o una ejecución sana pasa: no se sabe qué archivo es, y no se gasta el cupo con uno inventado
    if (armadosSinLeer.length) {
      const r = io.evaluate({ filePath: path.join(cwd, 'destino-armado.js'), sessionId, cwd, stateDir, installedRoots,
        via: `${via} (un guion escribe a una ruta que no se puede leer: ${armadosSinLeer.map((x) => String(x).slice(0, 60)).join(', ')})` });
      if (r.verdict.action === 'block' && (r.verdict.kind === 'no-lane' || r.verdict.kind === 'ejecucion-perdida')) return { block: r.message + '\n' };
    }
    const frenoDeGit = frenoDeGitIlegible({ deGit, io, cwd, sessionId, stateDir, installedRoots, via, conLista, registrarFalla: logHookError });
    if (frenoDeGit) return frenoDeGit;
    // sin carril, lo que git escribe sin que se pueda leer puede ser cualquier archivo de la copia donde corre: si en
    // ella hay algo grave, se juzga eso (T-1325)
    if (deGit.ilegibles.length && sinCarrilAhora()) {
      const grave = primeraGrave(deLoGrave);
      if (grave) {
        const rg = io.evaluate({ filePath: grave, sessionId, cwd, stateDir, installedRoots,
          via: `${via} (git escribe archivos que no se pueden ver antes: ${deGit.ilegibles.map((x) => String(x).slice(0, 60)).join(', ')})` });
        if (rg.verdict.action === 'block') return { block: rg.message + '\n' };
      }
    }
    // de una vez, todas las rutas donde pueden caer: si ninguna es grave, el bucle no vuelve a contar el riesgo
    if (sinCarrilAhora()) primeraGrave(absTargets.flatMap((a) => (relativosConCdSinSeguir.has(a) ? dondeCae(expandirRuta(cmdDestinos, relativosConCdSinSeguir.get(a).raw).valor) : [a])));
    // un destino con comodines o con una variable sin resolver: el texto crudo no es el archivo que escribe
    for (const d of sinCarrilAhora() ? resueltos : []) {
      const g = graveDelPatron(cmdDestinos, d.raw);
      const rg = g && io.evaluate({ filePath: g, sessionId, cwd, via, stateDir, installedRoots });
      if (rg && rg.verdict.action === 'block') return { block: rg.message + '\n' };
    }
    // lo que git sólo devuelve a como está en el último commit, en la copia de la sesión, y ninguna otra parte del
    // comando escribe: fuera de la lista pasa, porque deshacer un efecto lateral propio no afloja nada (T-1294). Sólo en
    // la forma simple (`git [-C <copia>] restore|checkout …`, solo, sin variables, opciones de git ni otros comandos): otro
    // repo, otro índice o un índice cambiado antes en el mismo comando no son la base que se midió. En otra copia (también
    // una anidada dentro del repo) borraría lo que otra sesión no guardó: frena como siempre. Lo demás lo juzga el portón
    const GB = require('./lib/bash-gate-git-batch.js');
    const formaSimple = GB.formaSimpleDeReponer(cmd);
    const otrasEscrituras = new Set([...resueltos.map((d) => d.abs), ...enOtras, ...armadosAbs]);
    const copiaPropia = formaSimple ? GB.raizDeTrabajo(baseCwd) : null;
    const soloALaBase = new Set((formaSimple && copiaPropia ? deGit.aLaBase || [] : [])
      .filter((abs) => !otrasEscrituras.has(abs) && GB.raizDeTrabajo(path.dirname(abs)) === copiaPropia));
    for (const abs of absTargets) {
      // un destino con una variable sin resolver PUEDE ser código aunque su ruta cruda no tenga la extensión
      // (`cat > $F`, `src/x.$EXT`): para el registro cuenta como código
      // …salvo que la extensión ESCRITA (sin variables) diga que no es código: `$OUT/notes.md` pasa como cualquier .md
      const extLiteral = /\.([^./\\$`{}]+)$/.exec(path.basename(abs));
      // un manifiesto o su lock: para el registro es código; para el carril, no
      const quizasCodigo = isCodeFile(abs) || isManifestFile(abs) || (sinResolverDe.has(abs) && !extLiteral);
      const enProtegido = protegido(abs);
      // sin carril, la ruta grave donde cae (con un `cd` que no se sigue, en cualquiera de sus carpetas posibles)
      // (un destino sin resolver, con el texto que se escribió: si nombra su carpeta, la carpeta entera)
      const grave = sinCarrilAhora() ? (relativosConCdSinSeguir.has(abs)
        ? graveDondeCaiga(expandirRuta(cmdDestinos, relativosConCdSinSeguir.get(abs).raw).valor)
        : graveDondeCaiga(sinResolverDe.has(abs) ? expandirRuta(cmdDestinos, sinResolverDe.get(abs).raw).valor : abs, cwd)) : null;
      // la grave de otra carpeta se pregunta aparte: la de la carpeta de partida se sigue juzgando como siempre
      if (grave && grave !== abs) {
        const rg = io.evaluate({ filePath: grave, sessionId, cwd, via, stateDir, installedRoots });
        if (rg.verdict.action === 'block') return { block: rg.message + '\n' };
      }
      if (!quizasCodigo && !enProtegido && !delegado && grave !== abs) continue;
      if (isCodeFile(abs) || enProtegido || delegado || grave === abs) {
        const r = io.evaluate({ filePath: abs, sessionId, cwd, via, stateDir, installedRoots });
        // un destino con una variable sin resolver no es un archivo del repo que se sepa (`$P/probe.js`, con
        // P=$(mktemp -d)): no gasta el cupo del carril. El tope lo vuelve a medir el freno de guardar, con git
        const sinCupo = r.verdict.kind === 'adhoc-cap' && sinResolverDe.has(abs);
        // con lista, una ruta que no se resolvió no se juzga por su texto: `<repo>/$D/x` no es ningún archivo, y una
        // variable con `..` o con una ruta entera lleva a cualquiera (`/tmp/$F` con F=../<repo>/src/x.js), aunque el
        // portón dejaría pasar el texto (la lista nombra `$D/x`, parece papeleo, cae en la carpeta temporal). Frena
        // diciendo eso, en vez de «fuera de la lista». Pasa sólo lo que no lleva barras (`$$`, `$!`): con eso la
        // carpeta se sabe, y el portón ya juzgó el archivo
        // con lista, un destino relativo de un comando que cambia de carpeta con un `cd` que el freno no sigue (adentro de
        // un paréntesis, de un bucle, después de otro comando): no se sabe en qué carpeta cae, y frena diciendo eso
        if (conLista && relativosConCdSinSeguir.has(abs)) {
          try { io.appendLog(stateDir, 'gates.log', sessionId, { name: 'story-gate', status: 'blocked', kind: 'adhoc-path-unresolved', file: abs, via }); } catch (e) { logHookError(e); }
          return { block: mensajeCarpetaSinSeguir(relativosConCdSinSeguir.get(abs), via) };
        }
        const rutaSinResolver = conLista && sinResolverDe.get(abs);
        // (con `$$` y además una variable con nombre, `$D/x$$`, el portón juzgó el texto `$D/…`, no la ruta: tampoco pasa)
        const soloSinBarras = sinBarras(rutaSinResolver ? rutaSinResolver.sinResolver : []) && !/\$\{?[A-Za-z_]/.test(rutaSinResolver.raw);
        if (rutaSinResolver && !soloSinBarras && (r.verdict.action !== 'block' || r.verdict.kind === 'adhoc-out-of-list')) {
          if (r.verdict.action !== 'block') {
            try { io.appendLog(stateDir, 'gates.log', sessionId, { name: 'story-gate', status: 'blocked', kind: 'adhoc-path-unresolved', file: abs, via }); } catch (e) { logHookError(e); }
          }
          return { block: mensajeRutaSinResolver(rutaSinResolver, via) };
        }
        const aLaBase = r.verdict.kind === 'adhoc-out-of-list' && soloALaBase.has(abs);
        if (r.verdict.action === 'block' && !sinCupo && !aLaBase) return { block: r.message + '\n' + GB.pistaDeReponerSolo({ r, abs, cmd, formaSimple, baseCwd, registrarFalla: logHookError }) };
      }
      if (quizasCodigo) passedCode.push(abs);
    }
    // ── TERCERA RESPONSABILIDAD: que el REGISTRO no se quede ciego ────────────────
    // El carril ya dijo que esta sesión PUEDE editar. Falta la otra mitad: si la edición va por
    // Bash con el pipeline abierto, el hook PostToolUse Edit|Write no la ve y `smart-reloop` se
    // queda sin delta (corren 7 revisores en vez de 2-3). Es el conflicto que declara la cabecera de este
    // archivo —"en auto mode el propio arnés INSTRUYE editar con sed/heredocs"— resuelto para el carril y
    // no para el registro. Se frena la edición invisible en vez de enseñarle al arnés a adivinarla.
    if (passedCode.length) {
      const lv = require('./lib/ledger-visible.js');
      const marker = io.readMarker(stateDir, sessionId);
      const vis = lv.evaluarVisibilidad({
        marker,
        codeTargets: passedCode,
        // un destino con una variable sin resolver PUEDE caer en el repo: cuenta como adentro, aunque la ruta cruda
        // anclada al cwd quede afuera (con la sesión parada en otra carpeta, pasaría callado). Por ruta real también: la
        // sesión puede llegar al repo por un enlace y el marcador guarda la ruta real (o al revés)
        dentroDelRepo: (f, repo) => isInside(repo, f) || isInside(installedTree.realPath(repo), installedTree.realPath(f)) || sinResolverDe.has(f),
        off: process.env.TYCON_LEDGER_VISIBLE,
      });
      if (vis.escaped && vis.escaped.length) {
        // El escape del dev deja su línea: el mensaje del freno lo promete, y la línea se escribe.
        try {
          fs.appendFileSync(path.join(stateDir, 'gates.log'), JSON.stringify({
            ts: new Date().toISOString(), sessionId,
            repoPath: (marker && marker.repoPath) || null, name: 'ledger-visible', status: 'escaped',
            storyId: (marker && marker.storyId) || null, files: vis.escaped.length, paths: vis.escaped, via,
            reason: 'TYCON_LEDGER_VISIBLE=off en el ambiente de la sesión',
          }) + '\n', 'utf8');
        } catch (e) { logHookError(e); }
      }
      if (vis.block) {
        try {
          // Constancia en gates.log (misma forma que el resto). El freno NO depende de esto: si el
          // log falla, igual se frena — al revés sería un control que se apaga solo.
          fs.appendFileSync(path.join(stateDir, 'gates.log'), JSON.stringify({
            ts: new Date().toISOString(), sessionId,
            repoPath: (marker && marker.repoPath) || null, name: 'ledger-visible', status: 'blocked',
            storyId: (marker && marker.storyId) || null, files: vis.files.length, via,
            // qué destino frenó, y cuáles por una variable sin resolver: sin esto, después no se puede juzgar si fue falso
            paths: vis.files, sinResolver: vis.files.filter((f) => sinResolverDe.has(f)),
          }) + '\n', 'utf8');
        } catch (e) { logHookError(e); /* el freno no depende del log */ }
        const sinResolver = vis.files.filter((f) => sinResolverDe.has(f))
          .map((f) => ({ file: f, vars: sinResolverDe.get(f).sinResolver }));
        return { block: lv.mensaje(vis.files, marker && marker.storyId, { sinResolver, codex: require('./lib/story-skill-gate-io.js').isCodexEvent(event) }) + '\n' };
      }
      // Un destino sin resolver que pasa (sin corrida abierta, o con el escape) no queda callado: constancia en
      // gates.log con la ruta. No suma al cupo ad-hoc: no se sabe qué archivo es.
      const dudosos = passedCode.filter((f) => sinResolverDe.has(f));
      if (dudosos.length) {
        try {
          fs.appendFileSync(path.join(stateDir, 'gates.log'), JSON.stringify({
            ts: new Date().toISOString(), sessionId,
            repoPath: (marker && marker.repoPath) || null, name: 'ledger-visible', status: 'unresolved-passed',
            storyId: (marker && marker.storyId) || null, files: dudosos.length, paths: dudosos, via,
            reason: vis.reason || 'destino con una variable sin resolver',
          }) + '\n', 'utf8');
        } catch (e) { logHookError(e); }
      }
    }

    // Cupo ad-hoc: Bash no tiene PostToolUse nuestro, así que el registro va acá (best-effort: el
    // comando puede fallar después, pero sin esto un hotfix hecho con heredocs nunca suma al cupo).
    // La sonda de un agente del pase no es del carril, por la consola igual que con la herramienta de edición. No se
    // exime lo que el freno no puede ver hasta el final: un destino con una variable sin resolver, un comando que crea
    // enlaces (el destino puede pasar por uno que todavía no existe) o una ruta con `..` (después de un enlace cae en
    // otra carpeta que la que queda al normalizarla). Ante cualquier falla del criterio, se anota.
    const textoDestinos = String(cmdDestinos);
    const noSeVe = /(^|[\s;&|(])ln\s[^;&|]*-[a-zA-Z]*s/.test(textoDestinos) || /(^|[\s/'"=])\.\.([\\/]|$)/.test(textoDestinos);
    // un destino sin resolver no suma al cupo: no se sabe cuál es. Uno en una carpeta de `mktemp` tampoco: su nombre
    // lleva las `X` del molde, no es un archivo que exista
    const temporales = new Set(resueltos.filter((d) => d.temporal).map((d) => d.abs));
    for (const abs of passedCode.filter((f) => isCodeFile(f) && !sinResolverDe.has(f) && !temporales.has(f))) {
      let sonda = false;
      if (!noSeVe) {
        try { sonda = require('./on-edit.js').esSondaDeSubagente(event, abs, sessionId, stateDir); } catch (e) { logHookError(e); }
      }
      if (sonda) continue;
      try { io.recordAdhocFile(stateDir, sessionId, abs); } catch (e) { logHookError(e); }
    }
  }

  // ── Freno de STORY A MANO — la puerta Bash ─────────────────────────────────────
  if (!skillOff) {
    const mdNew = absTargets.filter((abs) => /\.md$/i.test(abs) && !fs.existsSync(abs));
    // una historia que existe y está en borrador: escribirle encima desde acá puede pasarla a ready-for-dev sin el validador
    const mdDraft = absTargets.filter((abs) => /\.md$/i.test(abs) && fs.existsSync(abs));
    if (mdDraft.length) {
      const sio = require('./lib/story-skill-gate-io.js');
      const hds = heredocs(cmdDestinos);
      const sameFile = (a, b) => String(a).replace(/\\/g, '/').toLowerCase() === String(b).replace(/\\/g, '/').toLowerCase();
      const resolveT = (t) => { const d = resueltos.find((x) => x.raw === t); return d ? d.abs : resolveTarget(t, cwd); };
      for (const abs of mdDraft) {
        // con varios cuerpos para el archivo (dos heredocs en un renglón, dos lecturas), frena si cualquiera frena
        const propios = cuerposDistintos(hds.filter((h) => h.target && sameFile(resolveT(h.target), abs)));
        for (const own of propios.length ? propios : [null]) {
          // con `>>` el cuerpo del heredoc no es el archivo entero: no se sabe qué estado queda
          const r = sio.evaluate({ absPath: abs, content: own && !/>>/.test(cmd) ? own.body : null, sessionId, via, event, stateDir });
          if (r.verdict.action === 'block') return { block: r.message + '\n' };
        }
      }
    }
    if (mdNew.length) {
      const sio = require('./lib/story-skill-gate-io.js');
      let declares = (t) => /^---[\s\S]*?^[ \t]*story[ \t]*:/m.test(t);
      try { ({ declaresStoryIdentity: declares } = require('./lib/story-discovery.js')); } catch (e) { logHookError(e); /* fallback regex */ }
      const hds = heredocs(cmdDestinos);
      const sameFile = (a, b) => String(a).replace(/\\/g, '/').toLowerCase() === String(b).replace(/\\/g, '/').toLowerCase();
      // el mismo destino que se juzgó arriba, con las variables del comando expandidas
      const resolveT = (t) => { const d = resueltos.find((x) => x.raw === t); return d ? d.abs : resolveTarget(t, cwd); };
      // Un cuerpo sin target atribuible sólo se usa si el comando escribe UN solo .md nuevo.
      const orphanBody = hds.filter((h) => !h.target && declares(h.body)).map((h) => h.body)[0] || null;
      const inline = hds.length ? null : inlineStoryText(cmd, declares);
      const renamedStory = renameOrCopyOfExistingStory(cmd, cwd);
      for (const abs of mdNew) {
        // con varios cuerpos para el archivo (dos heredocs en un renglón, dos lecturas), frena si cualquiera frena
        const propios = cuerposDistintos(hds.filter((h) => h.target && sameFile(resolveT(h.target), abs)));
        for (const own of propios.length ? propios : [null]) {
          let content = own ? own.body : null;
          if (!content && !own && mdNew.length === 1) content = orphanBody || inline;
          // `mv`/`cp` desde una story EXISTENTE: es renombrar/duplicar, no crear. Pasa y queda medido.
          if (!content && renamedStory && sameFile(renamedStory.dest, abs)) {
            sio.logUnknown({ absPath: abs, sessionId, via, stateDir, kind: 'unknown-rename', reason: `renombrado/copia de una story existente (${path.basename(renamedStory.src)})` });
            continue;
          }
          const r = sio.evaluate({
            absPath: abs, content, nameHint: !content && nameSuggestsStory(abs),
            sessionId, via, event, stateDir,
          });
          if (r.verdict.action === 'block') return { block: r.message + '\n' };
        }
      }
    }
  }
  return null;
}

// cargado entero: de acá en más, una falla sin prever va por la red de fallas
cargado = true;
/**
 * ¿El `((…))` sin `$` del comando se lee como cuenta? Sólo en la herramienta Bash de Claude Code (bash o zsh). En
 * PowerShell, en lo que corre Monitor y en Codex (que también llega como `Bash`, y en Windows corre PowerShell) son dos
 * paréntesis y lo de adentro corre.
 */
function leeCuentas(event) {
  return event?.tool_name === 'Bash' && !require('./lib/story-skill-gate-io.js').isCodexEvent(event);
}

module.exports = { handle, mencionaZona, programasPorEntrada, sinComentarioAlFinal, sinCierre, blancoPorRedireccion, splitSegments, SHELL_CON_C, BORRA_O_MUEVE, guionesEnArchivo, carpetasQueBorraOMueve, borraEjecucionAbierta, corredoresDeLaOrganizacion, anotarBorradosDeLaStory, resolveTarget, cwdDelComando, destinosResueltos, extractWriteTargets, destinosArmados, destinosBorrados, stripNonCommandText, leadingCd, heredocs, heredocBodies, inlineStoryText, nameSuggestsStory, renameOrCopyOfExistingStory, PIPELINE_LISTA, frenaLaRed, quitarCuerposDeHeredoc, vaAUnShell, comandosAnidados, comandosPorOtroPrograma };

if (require.main === module) {
  const cruda = leerEntrada();
  let event = null;
  try { event = JSON.parse(cruda || 'null'); } catch (e) { salirPorLaRed(e, textoDeUnaEntradaRota(cruda)); }
  let r = null;
  try { r = handle(event || {}); } catch (e) { salirPorLaRed(e, event && event.tool_input && event.tool_input.command); }
  // decidió, pero con una pieza rota que un control pidió dentro de su propia red, o con un archivo que no es el instalado
  const rota = piezaRota || archivoQueNoEsElInstalado();
  if (rota) salirSinCargar(rota);
  // al registro de los frenos (lib/bash-gate-decision-record.js)
  let sinMirar = null;
  try { sinMirar = require('./lib/bash-gate-decision-record.js').alDecidir(r, event); } catch (e) { logHookError(e); }
  if (r && r.block) {
    try { process.stderr.write(r.block); } catch { /* sin dónde decirlo, frena igual */ }
    process.exit(2);
  }
  yaDecidio = true;
  paso('armando los avisos para la persona');
  // Lo que se le muestra a la persona (el plan, el crítico, los criterios, la oferta de la prueba con navegador), en un aviso
  const avisos = [];
  // el código deprecado que se escribe por la terminal con `deprecated.edit: warn`
  if (r && r.aviso) avisos.push({ systemMessage: r.aviso, anotar() {} });
  if (sinMirar) avisos.push({ systemMessage: sinMirar, anotar() {} });
  const pedido = {
    command: event && event.tool_input && event.tool_input.command,
    sessionId: resolveSessionId(event && event.session_id), stateDir: require('./lib/story-gate-io.js').DEFAULT_STATE_DIR,
  };
  try { const pd = require('./lib/plan-display.js').planParaMostrar(pedido); if (pd) avisos.push(pd); } catch (e) { logHookError(e); process.stderr.write(`⚠️  no pude armar el plan para mostrarlo (${e.message})\n`); }
  try { const cd = require('./lib/critical-display.js').paraMostrar(pedido); if (cd) avisos.push(cd); } catch (e) { logHookError(e); process.stderr.write(`⚠️  no pude armar el crítico para mostrarlo (${e.message})\n`); }
  try { const mc = require('./lib/manual-checks.js').paraMostrar(pedido); if (mc) avisos.push(mc); } catch (e) { logHookError(e); process.stderr.write(`⚠️  no pude armar los criterios para mostrarlos (${e.message})\n`); }
  try { const wd = require('./lib/waiver-display.js').paraMostrar(pedido); if (wd) avisos.push(wd); } catch (e) { logHookError(e); process.stderr.write(`⚠️  no pude armar el criterio para mostrarlo (${e.message})\n`); }
  try { const of = require('./lib/browser-test.js').offerToShow(pedido); if (of) avisos.push(of); } catch (e) { logHookError(e); process.stderr.write(`⚠️  no pude decidir si va la oferta de la prueba con navegador (${e.message})\n`); }
  if (avisos.length) {
    process.stdout.write(JSON.stringify({ systemMessage: avisos.map((a) => a.systemMessage).join('\n\n') }));
    for (const a of avisos) { try { a.anotar(); } catch (e) { logHookError(e); } }
  }
  process.exit(0);
}
