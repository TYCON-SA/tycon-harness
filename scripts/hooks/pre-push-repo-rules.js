#!/usr/bin/env node
/**
 * pre-push-repo-rules.js — las reglas que vigilan todo el repo del arnés corren antes de empujar.
 *
 * 🔴 POR QUÉ EXISTE. En la CI pública, 3 de cada 10 empujes salían rojos y cerca del 40 % de esas suites eran cuatro
 * reglas que miran el repo entero: que cada script corrido con `node` arranque por el piso de Node, que toda prueba
 * esté registrada, que `suites.json` y el disco digan lo mismo, y que el SKILL.md del pipeline conserve su contrato.
 * Tardan unos segundos, pero la sesión no las corre: la puerta de pruebas sólo elige las suites que nombran o leen un
 * archivo tocado, y éstas no nombran ninguno. El rojo se veía recién en la CI.
 * Las demás son casos sueltos de suites largas (`CASES`): el contrato que la CI mide sobre el repo entero. La puerta de
 * pruebas del empuje no los corre nunca, porque la suite entera tarda de 20 a 90 s y ella sólo corre las de menos de
 * 15 s; los casos de una suite tardan 5 s como mucho. Son:
 *   · T6b de `site-server.test.js`: la imagen del sitio copia cada archivo que el sitio carga. Un `require` nuevo desde
 *     un módulo que carga el sitio cae fuera de la imagen. En rojo nombra el archivo que falta. Y su T39a, el texto del
 *     sitio sin nombres de una nube fuera de cloud/, auth-providers/ y deploy/: recorre la carpeta entera, así que el
 *     selector no la elige por el archivo tocado, y un comentario que nombraba la nube salía rojo recién en la cola
 *     (#2512, T-1034). Sólo el texto: el arranque sin variables de nube es T39b y pide git http-backend. El T39 de
 *     antes (texto y arranque juntos) no se corre: un commit que todavía lo trae no tiene T39a y lo saltea;
 *   · T16 de `split-contract.test.js`: lo que el despachador partido carga (marker.js, pipeline.js) es sensible;
 *   · T20 de `first-story.test.js`: marker.js corre con las skills en un clon aparte, sin el árbol del arnés al lado;
 *   · T3 de `tycon-home.test.js`: el techo de rutas escritas a mano de la carpeta de configuración del agente no sube;
 *   · tres de `env-switches.test.js`: cada variable que el código lee está en la lista única, con cada archivo que la lee;
 *   · los controles rápidos de todo el árbol (T-1007), que el selector no elige porque no nombran el archivo tocado: T4
 *     de `harness-place.test.js` (el nombre del lugar escrito sin declarar), T8 de `git-language.test.js` (una frase de
 *     git comparada sin fijar el idioma), los dos del repo real de `test-house.test.js` (una prueba que arma su casa a
 *     mano) y T8 del núcleo de `no-hardcoded-paths.test.js` (una ruta o un servicio fijo). De cada suite, sólo los casos
 *     que recorren el árbol: los dos primeros porque ya rompieron en la CI, los otros porque cuestan menos de 1 s. Los
 *     demás casos arman su juguete y los elige el selector.
 *   · `guard-libs-check.js` entero (T-1023): la copia propia del freno de producción contra las bibliotecas compartidas
 *     que copia. Un cambio a una compartida (`shell-parse.js`, dos veces en 7 horas: #2730 y #2734) la dejaba vieja y
 *     recién lo veía la CI, en T34b de `install-guard.test.sh`, una suite larga que el empuje no corre. No es una
 *     prueba: es el mismo control que corre T34b, sale 0 si la copia está al día y 1 si alguien tiene que decidir
 *     (refresh o keep, que dice él). Tarda menos de 1 s, así que corre siempre y no sólo cuando se toca una compartida:
 *     también ve el otro lado, el freno que empieza a usar algo que la copia no tiene.
 *   · el control de CODEOWNERS (T-1333): `run-base-controls.sh code-owners --check`, por su entrada de node. Un pedido
 *     que suma un control a scripts/ci/controls-from-base.json sin escribir de nuevo .github/CODEOWNERS se enteraba
 *     recién en la CI, en el caso CODE-OWNERS de `base-controls.test.sh` (dos veces en una noche: #2894 y #2917). Es
 *     el mismo cálculo de ese caso y tarda unos 2 s: corre siempre, como el anterior, salvo en un commit cuyo guion
 *     todavía no trae `code-owners` (`NEEDS`): ése lo saltea y lo dice.
 *   · las siete reglas que más rojos daban en la CI pública (73 en tres semanas) y recorren archivos o el diff sin armar
 *     procesos: T17 de `nightly-sources.test.js` (nombres nuevos en el núcleo), T1 de `hidden-window.test.js` (cada
 *     proceso lanzado esconde su ventana en Windows), cuatro de `human-words.test.js` (palabras de los textos),
 *     `repo-papers.test.js` entero (las frases de las portadas), T30 de `steps-scheme.test.js`, T1 de
 *     `home-command.test.js` (el comando impreso con su casa) y el núcleo neutral de `platform-texts.test.js`. Unos 9 s
 *     entre las siete. Y los dos T25 de `brakes-path-shape.test.js`: el censo de las comparaciones de rutas hechas a
 *     mano en los frenos, que sólo baja, y su caso sembrado (1,3 s).
 *   · ocho que cuentan en todo el árbol contra una línea de base o una lista (T-2397): el caso del árbol real de
 *     `quality-on-touch`, `growth-census`, `slow-suites-goal`, `team-log-citations`, `script-output`, `escape-expiry` y
 *     `topics`, y `pieces-cards` entero. En ocho días estaban en 26 de las 79 vueltas de pedidos en rojo. De 6 a 10 s entre
 *     las ocho con la máquina cargada. El de `slow-suites-goal` compara con un commit viejo: en un clon recortado no se
 *     mide, se dice y no frena.
 * Un commit cuya suite todavía no trae un caso (una rama sin main al día) no lo corre y lo dice: no es un rojo.
 * Frenan desde el primer día, sin pasar por la sombra de los frenos nuevos (lib/shadow-mode.js): la CI del pedido o la
 * de la cola ya frena el mismo caso, así que no suman una falsa alarma; sólo adelantan el rojo.
 *
 * QUÉ HACE. Lo llama `git-pre-push-global.sh` después del freno de publicación, parado en el repo, con los argumentos y
 * la entrada que git le da al gancho. Si el empuje es del arnés (la misma respuesta del freno, `concernsHarness`, a
 * cualquier remoto), corre las reglas sobre cada commit que viaja: en el árbol si está limpio y su HEAD es ese commit;
 * si no, en una copia temporal (`git worktree add --detach`) que se borra al terminar. Una suite que no viaja en ese
 * commit se saltea y lo dice. Tope total de 90 s, que crece con la carga de la máquina hasta 360 s (`capFor`).
 *
 * Salida: 0 deja salir · 1 frena (una regla en rojo, el tope, o no se pudo medir: lo que no se midió no es verde). Un git
 * que no contesta en ese mismo tope tampoco se midió.
 * No hay variable para saltearlo; `TYCON_PRE_PUSH_RULES_CAP_MS` fija el tope, para las pruebas.
 *
 * LAS PRUEBAS DE LO TOCADO. Con las reglas en verde, en la misma copia corre `scripts/tools/test-changed.js --pre-push`
 * del commit que viaja (si lo trae): las suites de lo tocado que tardan menos de 15 s, con un tope propio de 90 s, aparte
 * del de las reglas (la misma variable sólo lo baja). Por ahora INFORMA y no frena nada: un rojo, un «no medido», un
 * turno ocupado o el tope se dicen en una línea y el empuje sale. El comando anota su resultado en el registro de
 * portones, que es lo que mide si alguna vez tiene que pasar a frenar.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const guard = require('./public-push-guard.js');

const TAG = '[reglas-del-repo]';
// La lista vive acá, sin configuración: es una regla del arnés, no de cada organización. Sumar otra pide su medición.
const SUITES = [
  'scripts/tests/node-floor.test.js',
  'scripts/tests/suites-listed.test.js',
  'scripts/tests/suites-coverage.test.js',
  'skills/tycon-pipeline/scripts/tests/test-skill-contract.js',
  'scripts/tests/site-server.test.js',
  'skills/tycon-pipeline/scripts/tests/split-contract.test.js',
  'scripts/tests/first-story.test.js',
  'scripts/tests/tycon-home.test.js',
  'scripts/tests/env-switches.test.js',
  'scripts/tests/harness-place.test.js',
  'scripts/tests/git-language.test.js',
  'scripts/tests/test-house.test.js',
  'scripts/tests/no-hardcoded-paths.test.js',
  'scripts/production/guard-libs-check.js',
  'scripts/ci/run-base-controls-window.js',
  // las que más rojos daban en la CI y recorren archivos o el diff, sin armar procesos: unos 9 s entre las siete
  'scripts/tests/nightly-sources.test.js',
  'scripts/tests/hidden-window.test.js',
  'scripts/tests/human-words.test.js',
  'scripts/tests/repo-papers.test.js',
  'skills/tycon-pipeline/scripts/tests/steps-scheme.test.js',
  'scripts/tests/home-command.test.js',
  'scripts/tests/platform-texts.test.js',
  'scripts/tests/brakes-path-shape.test.js',
  // cuentan en todo el árbol sin nombrar lo tocado, y el selector de las pruebas de lo tocado no las elige (T-2397)
  'scripts/tests/quality-on-touch.test.js',
  'scripts/tests/growth-census.test.js',
  'scripts/tests/slow-suites-goal.test.js',
  'scripts/tests/team-log-citations.test.js',
  'scripts/tests/pieces-cards.test.js',
  'scripts/tests/script-output.test.js',
  'scripts/tests/escape-expiry.test.js',
  'skills/tycon-pipeline/scripts/tests/topics.test.js',
];
// los argumentos que van detrás de la ruta: el control de CODEOWNERS no es una suite, es un subcomando del guion
const ARGS = {
  'scripts/ci/run-base-controls-window.js': ['code-owners', '--root', '.', '--check', '.github/CODEOWNERS'],
};
// lo que el commit tiene que traer para que la regla corra: la entrada de node viaja desde antes que `code-owners`, y en
// un commit sin main al día saldría con el uso (código 2) y frenaría un empuje sano
const NEEDS = {
  'scripts/ci/run-base-controls-window.js': { file: 'scripts/ci/run-base-controls.sh', text: "cmd === 'code-owners'" },
};
// de una suite que no es entera una regla, sólo sus casos: cómo empieza el nombre de cada uno
const CASES = {
  'scripts/tests/site-server.test.js': ['T6b ', 'T39a '],
  'skills/tycon-pipeline/scripts/tests/split-contract.test.js': ['T16 Split_', 'T16 Pipeline_'],
  'scripts/tests/first-story.test.js': ['8.54 T20 '],
  'scripts/tests/tycon-home.test.js': ['T3 '],
  'scripts/tests/env-switches.test.js': ['T28 ', 'EnvSwitches_EveryNameExplained ', 'EnvSwitches_DeclaredReadersMatchTheTree '],
  'scripts/tests/harness-place.test.js': ['T4 PlaceNames_LiteralCopies_'],
  'scripts/tests/git-language.test.js': ['T8 Inventario_ElArnesNoTieneNinguno'],
  'scripts/tests/test-house.test.js': ['ReglaCasa_Lista_SoloSeAchica ', 'ReglaCasa_RepoReal_Limpio '],
  'scripts/tests/no-hardcoded-paths.test.js': ['T8 Nucleo_SinRutasNiServiciosFijos '],
  'scripts/tests/nightly-sources.test.js': ['T17 Nucleo_SinNombresNuevos '],
  'scripts/tests/hidden-window.test.js': ['T1 '],
  'scripts/tests/human-words.test.js': ['T4 HumanWords_ProgramTextsWithoutCorrida ', 'T49 ', 'T50 ', 'T82 '],
  'skills/tycon-pipeline/scripts/tests/steps-scheme.test.js': ['T30 Steps_NoOldNumbersInWhatAgentsRead '],
  'scripts/tests/home-command.test.js': ['T1 ComandoImpreso_ConHome_EnLasLineas '],
  'scripts/tests/platform-texts.test.js': ['Texts_NeutralInCore '],
  'scripts/tests/brakes-path-shape.test.js': ['@story-10.25 @ac-26 T25 '],
  'scripts/tests/quality-on-touch.test.js': ['T4 QualityOnTouch_LineaDeBase_SoloBaja '],
  'scripts/tests/growth-census.test.js': ['Arbol_NingunContadorPasaSuTecho '],
  'scripts/tests/slow-suites-goal.test.js': ['T19 Lentas_MismosCasos '],
  'scripts/tests/team-log-citations.test.js': ['T15 PublicTree_NoIncidentLogCitation '],
  'scripts/tests/script-output.test.js': ['T3 NingunGuionDeScripts_EscribeYSaleSinSalidaEntera '],
  'scripts/tests/escape-expiry.test.js': ['T5 EscapeExpiry_ListasDelRepo_ConSuForma'],
  'skills/tycon-pipeline/scripts/tests/topics.test.js': ['T20 Topics_NadieLoUsaEnLaCorrida '],
};
const literal = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// lo que va delante de la ruta al correr la suite con node: el filtro de esos casos
const onlyCaseArgs = (casos) => ['--test', `--test-name-pattern=^${casos.length === 1 ? literal(casos[0]) : `(?:${casos.map(literal).join('|')})`}`];
const ONLY_CASE = Object.fromEntries(Object.entries(CASES).map(([suite, casos]) => [suite, onlyCaseArgs(casos)]));
// el color que node le pone a su salida con FORCE_COLOR: delante del ✔ taparía el caso que pasó
const COLOR = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
/**
 * Los casos de `casos` (todos los de la suite, si no se dice) que no se ven pasar en su salida. Un filtro que no
 * encuentra un caso sale 0 sin correrlo: eso no es verde. Sirve para el formato de consola, con o sin color, y para TAP.
 * El único salteo que vale es el que no tiene en este clon el commit contra el que compara: ahí lo mide la CI, y se dice acá
 * para que lo digan los dos que la usan (el empuje y las pruebas de lo tocado).
 */
const SIN_EL_COMMIT = 'NO MEDIDO: .*sin el commit de antes';
function casesNotRun(suite, salida, casos = CASES[suite] || []) {
  const limpia = String(salida || '').replace(COLOR, '');
  if (new RegExp(SIN_EL_COMMIT).test(limpia)) decir(`${suite}: no se midió, este clon no tiene el commit contra el que compara; lo mide la CI.`);
  return casos.filter((c) => !new RegExp(`^[ \\t]*(?:(?:✔ |ok \\d+ - )${literal(c)}|﹣ ${literal(c)}.*${SIN_EL_COMMIT})`, 'm').test(limpia));
}
/** Los casos de la suite que el archivo de este commit nombra entre comillas: uno que todavía no existe no se corre. */
function casesInFile(suite, texto) {
  return (CASES[suite] || []).filter((c) => ["'", '"', '`'].some((q) => String(texto || '').includes(`${q}${c}`)));
}
// el renglón de `node --test` cuando una señal lo corta: cancela lo que corría y sale 1, igual que con un rojo. Sin él (un
// Node que no lo escribe) el corte se dice como un rojo; frena igual
const INTERRUPTED = /^\W*Interrupted while running:/m;
// lo que la suite dice del rojo y va primero en el motivo: el archivo que la imagen no copia
const NAMES_FILE = /no los copia: |no los deja entrar: /;
/**
 * El tope de las reglas: 90 s con la máquina holgada, y más cuanto más cargada esté. En una Mac de 8 núcleos con la
 * carga en 8,4, las reglas sanas pasan de 60 s: 90 les deja lugar. Recorren el árbol y leen miles de archivos: con la
 * carga de un minuto por encima de los núcleos (8 sesiones, o fseventsd y replicatord indexando el disco) tardan de 3
 * a 5 veces más sin estar rotas, y un tope fijo frena empujes sanos.
 * Crece con la carga por núcleo hasta 4 veces (360 s): más allá, algo está colgado y no lento. Se mide una vez, al
 * arrancar el gancho. `TYCON_PRE_PUSH_RULES_CAP_MS` lo fija tal cual, para las pruebas.
 */
const BASE_CAP_MS = 90000;
const MAX_LOAD_FACTOR = 4;
function capFor({ env = process.env, carga = os.loadavg()[0], nucleos = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length } = {}) {
  if (Number(env.TYCON_PRE_PUSH_RULES_CAP_MS) > 0) return { ms: Number(env.TYCON_PRE_PUSH_RULES_CAP_MS), carga: null, nucleos: null };
  const porNucleo = nucleos > 0 && Number.isFinite(carga) ? carga / nucleos : 1;
  const factor = Math.min(MAX_LOAD_FACTOR, Math.max(1, porNucleo));
  return { ms: Math.round(BASE_CAP_MS * factor), carga: Math.round(carga * 100) / 100, nucleos };
}
const CAP = capFor();
const CAP_MS = CAP.ms;
// cómo se dice el tope: con la carga que lo hizo crecer, si creció
const topeDicho = (cap = CAP) => `${Math.round(cap.ms / 1000)} s${cap.carga !== null && cap.ms > BASE_CAP_MS ? ` (carga ${String(cap.carga).replace('.', ',')} con ${cap.nucleos} núcleos)` : ''}`;
// Las pruebas de lo tocado: el comando del commit que viaja y su tope propio, que la misma variable sólo puede bajar
const TEST_CHANGED = 'scripts/tools/test-changed.js';
const SHADOW_GUARD = 'pre-push-repo-rules';
const SHADOW_RULE = 'pruebas-de-lo-tocado';
const TEST_CHANGED_CAP_MS = Number(process.env.TYCON_PRE_PUSH_RULES_CAP_MS) > 0 ? Math.min(90000, CAP_MS) : 90000;
// el comando corta solo al llegar a su presupuesto; este margen le deja limpiar (el portón anotado, su carpeta) antes de
// que el gancho lo corte a él
const TEST_CHANGED_GRACE_MS = 10000;
const ZERO = /^0+$/;
const TAIL = 15;

const decir = (texto) => console.error(`${TAG} ${texto}`);
function frenar(texto) {
  console.error(`⛔ EMPUJE FRENADO — ${texto}`);
  return 1;
}
const gitLib = () => require(path.join(__dirname, '..', 'lib', 'clean-git-env.js'));
/** Lo que git contestó, con el tope de las reglas. Sin respuesta, tira: leído como «no es un commit» o «no trae las
 *  reglas», su silencio dejaría salir el empuje sin medir. */
function git(cwd, args) {
  const r = gitLib().spawnGit(cwd, args, { timeout: CAP_MS });
  if (r.status === null) throw new Error(`git ${args[0]} ${r.error && r.error.code === 'ETIMEDOUT' ? `no contestó en ${topeDicho()}` : `no corrió (${r.error ? r.error.message : r.signal})`}`);
  return r;
}
/** Un `git worktree` con tope: git lanza otros procesos para armar la copia, y al vencer se cortan todos. */
const gitWorktree = (repo, args, timeout) => gitLib().spawnGitCuttingTree(['-C', repo, 'worktree', ...args], { encoding: 'utf8', timeout });
// lo que se espera a git para borrar la copia: si no contesta, la carpeta se borra igual
const CLEANUP_MS = Math.min(CAP_MS, 30000);

/**
 * Una copia temporal de ese commit, siempre: el árbol de trabajo nunca dice con certeza lo mismo que el commit (lo
 * ignorado, lo marcado assume-unchanged o skip-worktree y un checkout parcial no salen en `git status`, y las reglas
 * recorren el disco).
 */
function lugarPara(repo, sha) {
  let dir;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tycon-reglas-'));
  } catch (e) {
    throw new Error(`no pude armar la copia temporal del commit ${sha.slice(0, 8)}: ${e.message}`);
  }
  const borrar = () => {
    gitWorktree(repo, ['remove', '--force', dir], CLEANUP_MS);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ya no está */ }
    gitWorktree(repo, ['prune'], CLEANUP_MS);
  };
  const r = gitWorktree(repo, ['add', '--detach', '--quiet', dir, sha], CAP_MS);
  if (r.status !== 0) {
    borrar();
    throw new Error(`no pude armar la copia temporal del commit ${sha.slice(0, 8)}: ${r.timedOut ? `git worktree no contestó en ${topeDicho()}` : (r.stderr || '').trim().split('\n').pop()}`);
  }
  decir(`corro las reglas en una copia temporal del commit que viaja (${sha.slice(0, 8)}).`);
  return { dir, borrar };
}

/**
 * El entorno de las suites que corren sobre el commit que viaja. Sin las variables que git le pone al gancho: apuntan al
 * repo que se empuja, y en la copia temporal un `git` de la suite leería ése. Sin las del arnés (TYCON_SKILLS_DIR y
 * compañía), que llevan a una suite a medir otra carpeta y no el commit que viaja. Y con la carpeta interna de git que git
 * le antepone al PATH del gancho al final (clean-git-env.js `gitCoreLast`): un `git` tomado de ahí no encuentra sus
 * plantillas y los repos de prueba nacen sin `.git/hooks`.
 */
function entornoDeLaCopia(base = process.env) {
  const env = require(path.join(__dirname, '..', 'lib', 'clean-git-env.js')).gitCoreLast(base);
  delete env.NODE_TEST_CONTEXT;   // corrido desde una prueba, el hijo escribiría en el formato interno de node --test
  for (const k of Object.keys(env)) if (/^(GIT_|TYCON_)/.test(k)) delete env[k];
  return env;
}

/** Corre las reglas en `dir` hasta `deadline`. Devuelve null si todas pasaron, o el motivo para frenar. */
function correrReglas(dir, deadline) {
  const env = entornoDeLaCopia();
  let corridas = 0;
  for (const suite of SUITES) {
    if (!fs.existsSync(path.join(dir, suite))) { decir(`${suite}: no viaja en este commit, la salteo.`); continue; }
    if (NEEDS[suite]) {
      let trae = '';
      try { trae = fs.readFileSync(path.join(dir, NEEDS[suite].file), 'utf8'); } catch (_) { /* no viaja: no la trae */ }
      if (!trae.includes(NEEDS[suite].text)) { decir(`${suite}: este commit no trae lo que la regla usa (${NEEDS[suite].file}), la salteo (lo corre la CI con main).`); continue; }
    }
    const queda = deadline - Date.now();
    if (queda <= 0) return `pasó el tope de ${topeDicho()} antes de correr ${suite}.`;
    let casos = null;
    if (CASES[suite]) {
      let texto = '';
      try { texto = fs.readFileSync(path.join(dir, suite), 'utf8'); } catch (e) { return `no pude leer ${suite}: ${e.message}`; }
      casos = casesInFile(suite, texto);
      const faltan = CASES[suite].filter((c) => !casos.includes(c));
      if (faltan.length) decir(`${suite}: este commit no trae el caso «${faltan.map((c) => c.trim()).join('», «')}», lo salteo (lo corre la CI con main).`);
      if (!casos.length) continue;
    }
    const previos = casos ? onlyCaseArgs(casos) : [];
    const detras = ARGS[suite] || [];
    const r = spawnSync(process.execPath, [...previos, suite, ...detras], { windowsHide: true, cwd: dir, env, encoding: 'utf8', timeout: queda, killSignal: 'SIGKILL' });
    if (r.error && r.error.code === 'ETIMEDOUT') return `pasó el tope de ${topeDicho()} con ${suite} corriendo.`;
    if (r.error) return `no pude correr ${suite}: ${r.error.message}`;
    if (r.signal || cortado || (r.status !== 0 && INTERRUPTED.test(`${r.stdout || ''}\n${r.stderr || ''}`.replace(COLOR, '')))) return `el empuje se cortó con ${suite} corriendo.`;
    if (r.status !== 0) {
      const salida = `${r.stdout || ''}${r.stderr || ''}`.trimEnd().split('\n');
      const lineas = salida.slice(-TAIL).map((l) => `   ${l}`).join('\n');
      // el archivo que falta va primero: en la cola del rojo de node --test no siempre entra
      const falta = [...new Set(salida.filter((l) => NAMES_FILE.test(l)).map((l) => l.replace(/^.*?(el sitio carga)/, '$1').trim()))];
      const primero = falta.length ? `${falta.map((l) => `   ${l}`).join('\n')}\n   (sumalo al COPY de scripts/site/Dockerfile y a su lista en Dockerfile.dockerignore, o cargalo desde lo que ya copia)\n` : '';
      return `la regla ${suite} salió en rojo (código ${r.status}).\n${primero}Sus últimas líneas:\n${lineas}\n` +
        `   Para correrla sola, en la raíz del repo: node ${[...previos.map((a) => (/\s/.test(a) ? `"${a}"` : a)), suite, ...detras].join(' ')}`;
    }
    const sinCorrer = casos ? casesNotRun(suite, `${r.stdout || ''}${r.stderr || ''}`, casos) : [];
    if (sinCorrer.length) {
      return `la regla ${suite} salió 0 sin correr su caso «${sinCorrer.map((c) => c.trim()).join('», «')}» (${previos.join(' ')}): ¿se renombró? Para mirarla, en la raíz del repo: ` +
        `node ${[...previos.map((a) => (/\s/.test(a) ? `"${a}"` : a)), suite].join(' ')}`;
    }
    if (!new RegExp(SIN_EL_COMMIT).test(r.stdout || '')) corridas += 1;
  }
  decir(`${corridas} de ${corridas} en verde.`);
  return null;
}

/**
 * Un rojo de las pruebas de lo tocado es lo que esta regla frenaría. Está en sombra desde el código (lib/shadow-mode.js,
 * `IN_CODE`): se anota como `sombra` en el registro de frenos, con su muestra, y el empuje sale. Devuelve lo que se dice.
 */
function anotarEnSombra(sha) {
  try {
    const shadow = require('../lib/shadow-mode.js');
    const e = shadow.IN_CODE.find((x) => x.guard === SHADOW_GUARD && x.rule === SHADOW_RULE);
    // la muestra guarda qué commit habría frenado: con eso se puede volver a correr y juzgar si el rojo era de verdad
    shadow.recordShadow({ guard: SHADOW_GUARD, rule: SHADOW_RULE, cmd: `git push (commit ${String(sha || '').slice(0, 12)})`, session: null });
    return e ? `la regla está en sombra hasta el ${e.until} (decide ${e.decides}): quedó anotado y el empuje sale` : 'quedó anotado y el empuje sale';
  } catch (e) {
    return `no pude anotarlo en la sombra (${e.message}); el empuje sale igual`;
  }
}

/**
 * Las pruebas de lo tocado sobre el commit que viaja (`dir`), con su tope. Nunca frena: dice lo que pasó y devuelve
 * null, o el motivo si el empuje se cortó (Ctrl-C), que frena como con las reglas.
 */
function probarLoTocado(dir, deadline, sha) {
  const guion = path.join(dir, TEST_CHANGED);
  if (!fs.existsSync(guion)) return null;
  const queda = deadline - Date.now();
  if (queda <= 0) { decir(`pruebas de lo tocado: no quedó tiempo de su tope de ${TEST_CHANGED_CAP_MS / 1000} s; las corre la CI.`); return null; }
  const env = entornoDeLaCopia();
  const r = spawnSync(process.execPath, [guion, '--pre-push', '--budget', String(Math.max(1, Math.floor(queda / 1000))), '--repo', dir],
    { windowsHide: true, cwd: dir, env, stdio: ['ignore', 2, 2], timeout: queda + TEST_CHANGED_GRACE_MS, killSignal: 'SIGKILL' });
  if (cortado) return 'el empuje se cortó con las pruebas de lo tocado corriendo.';
  const nota = 'por ahora sólo informa: el empuje sale';
  if (r.error && r.error.code === 'ETIMEDOUT') decir(`pruebas de lo tocado: pasaron su tope de ${TEST_CHANGED_CAP_MS / 1000} s y quedaron sin medir (${nota}).`);
  else if (r.error) decir(`pruebas de lo tocado: no pude correrlas (${r.error.message}); ${nota}.`);
  else if (r.status === 1) decir(`pruebas de lo tocado: ROJO arriba. Este empuje lo habría frenado; ${anotarEnSombra(sha)}. Arreglalo antes de que lo encuentre la CI.`);
  else if (r.status === 77) decir(`pruebas de lo tocado: no medidas (arriba, por qué); ${nota}.`);
  else if (r.status !== 0 && r.status !== 3) decir(`pruebas de lo tocado: salieron ${r.status === null ? `con la señal ${r.signal}` : r.status} (arriba, por qué); ${nota}.`);
  return null;
}

/** Los commits distintos que viajan, uno por árbol: una marca y su rama, o dos ramas en el mismo árbol, se miden una vez. */
function commitsPorArbol(repo, lines) {
  const porArbol = new Map();
  for (const l of lines) {
    if (ZERO.test(l.localSha)) continue;   // borra una ref remota: no viaja nada
    const c = git(repo, ['rev-parse', '--verify', '--quiet', `${l.localSha}^{commit}`]);
    const t = git(repo, ['rev-parse', '--verify', '--quiet', `${l.localSha}^{tree}`]);
    if (c.status !== 0 || t.status !== 0) { decir(`${l.localRef || l.localSha}: no es un commit, no tiene reglas que correr.`); continue; }
    if (!porArbol.has(t.stdout.trim())) porArbol.set(t.stdout.trim(), c.stdout.trim());
  }
  return [...porArbol.values()];
}

let cortado = false;

function main(argv) {
  const [, url, flag] = argv;   // <remoto> <url> [--input-unreadable]
  const cwd = process.cwd();
  const top = guard.toplevel(cwd);
  const repo = top || cwd;
  if (flag === '--input-unreadable') {
    // sin la entrada no se sabe qué viaja: si el árbol o el remoto dicen que es del arnés, eso no es verde
    let delArnes;
    try { delArnes = guard.isHarnessTree(top) || guard.concernsHarness({ repo, top, lines: [], url, env: process.env }); } catch (_) { delArnes = true; }
    return delArnes ? frenar('no pude leer qué se empuja, así que no pude correr las reglas del repo.') : 0;
  }
  let lines;
  try {
    lines = guard.parseLines(fs.readFileSync(0, 'utf8'));
    if (!guard.concernsHarness({ repo, top, lines, url, env: process.env })) return 0;
  } catch (e) {
    return frenar(`no pude decidir si el empuje es del arnés, así que no corrí las reglas del repo: ${e.message}`);
  }
  // un corte (Ctrl-C) mata a la suite que corre; el proceso sigue hasta borrar la copia y después frena
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { cortado = true; });
  try { return measurePushed(repo, lines); } catch (e) { return frenar(`no pude correr las reglas del repo: ${e.message}`); }
}

/** Las reglas y las pruebas de lo tocado, sobre cada commit que viaja: 0 deja salir, 1 frena. Tira si algo no se pudo medir. */
function measurePushed(repo, lines) {
  git(repo, ['worktree', 'prune']);   // registros de copias de un corte anterior cuya carpeta ya no está
  const shas = commitsPorArbol(repo, lines);
  const deadline = Date.now() + CAP_MS;
  let deadlineProbar = null;
  for (const sha of shas) {
    // un commit que no trae ninguna de las reglas ni el comando no tiene nada que correr: sale callado, sin armar la copia
    if (![...SUITES, TEST_CHANGED].some((s) => git(repo, ['cat-file', '-e', `${sha}:${s}`]).status === 0)) continue;
    const lugar = lugarPara(repo, sha);
    try {
      const motivo = correrReglas(lugar.dir, deadline);
      if (motivo) return frenar(motivo);
      // el tope de las pruebas de lo tocado arranca con la primera y vale para todos los commits que viajan
      if (deadlineProbar === null) deadlineProbar = Date.now() + TEST_CHANGED_CAP_MS;
      const corte = probarLoTocado(lugar.dir, deadlineProbar, sha);
      if (corte) return frenar(corte);
    } finally {
      lugar.borrar();
    }
  }
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { SUITES, ARGS, NEEDS, CASES, ONLY_CASE, casesNotRun, casesInFile, main, entornoDeLaCopia, capFor, topeDicho, BASE_CAP_MS, MAX_LOAD_FACTOR };
