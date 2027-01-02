#!/usr/bin/env node
'use strict';
/**
 * windows-pr.js — lo que se rompió en un Windows de verdad, ensayado en cada pedido (T-712), en un trabajo windows-latest
 * de la CI pública (el ci.yml, el job `windows-pr`). Un escenario por trabajo, todos a la vez.
 *
 * POR QUÉ EXISTE. La CI del público corre en Linux, y el ensayo de Windows de siempre (`windows-rehearsal.js`) corre
 * sólo en la cola de merge y nunca pone rojo lo que encuentra. El 8/12 una VM con Windows encontró en una tarde fallas que
 * ninguna prueba veía: la instalación desde las dos consolas, la actualización de una máquina con el estado en el lugar
 * de siempre (T-710), sqlite3 fuera del PATH (#2478), la firma con la carpeta escrita de otra forma (#2474) y arranques de
 * 7 a 21 s por gancho (T-714). Esto los corre sobre el árbol del pedido, antes de que entre.
 *
 * LOS ESCENARIOS (`--scenario`)
 *   install-pwsh      la instalación de cero con `get-harness.ps1` desde PowerShell 7, con los comandos de la página;
 *                     después `harness.js doctor` y los ganchos de arranque con su tiempo
 *   install-gitbash   lo mismo con `get-harness.sh` desde el bash de Git
 *   update-published  una máquina con la versión anterior (el primer padre del commit que se prueba: lo que hoy está
 *                     publicado), con el estado en el lugar de siempre (`legacyStateDir()` de tycon-home.js) y el piloto de
 *                     BMAD 7 en `all`, que se actualiza a este árbol con el actualizador DE LA VERSIÓN VIEJA; después
 *                     doctor y los ganchos de arranque
 *   edges             sqlite3 de verdad fuera del PATH del proceso (lo tiene que encontrar engram-upgrade.js), las
 *                     pruebas de la firma con `C:\…` firmada como `C:/…` (`@fix-T-389-T`), y las de la instalación de
 *                     las herramientas de lint (`@lint-install`: npm por su .cmd, el tope, dos a la vez), en Windows, y
 *                     si `NoDefaultCurrentDirectoryInExePath` hace que un `git` sin carpeta no corra el `git.exe` dejado
 *                     en la carpeta de trabajo, con el Node del agente, el 22 del piso y el 24 del arnés (T-908); y las
 *                     de los lanzamientos de Windows (`@windows-launch`: un .cmd de verdad por el ayudante común, un
 *                     guion por el bash de Git con sus argumentos enteros, un comando `node <ruta>` copiado en ese bash
 *                     y el número del portón visto desde Node; T-1118, T-1116 y T-1119); y el freno
 *                     de empujes con las rutas del bash de Git (`@windows-push-repo`: un empuje con `cd /c/… &&` y con
 *                     `git -C /c/…` frena lo de riesgo alto del repo de esa carpeta, T-1466)
 *   brake-suites-<i>-of-4  un cuarto de las suites portables de los frenos (BRAKE_SUITES: el lector común y su corpus, escrituras,
 *                     seguridad, producción, guard-libs) con el corredor de las portables (scripts/tests/portable-suites.test.sh)
 *                     y el bash de Git
 *   brakes-by-shell   cada freno del banco de controles (scripts/controls-bench/runner.js) lanzado como lo lanza el
 *                     asistente, por PowerShell 7 y por el bash de Git: su primer caso «debe frenar», una vez por consola
 *                     (`--one-per-guard --launch <consola>`). Un freno sin medir, ni declarado fuera de Windows ni con su
 *                     hueco (`fire:<consola>:<gancho>` en scripts/tests/windows/known-gaps.json), es un hallazgo
 *   bench-<i>-of-6    una parte del banco de controles entero (`--part <i>/6`), con los huecos de Windows de
 *                     known-gaps.json; va en la cola y en el empuje a main (el job `windows-bench`), no en el pedido
 *   suites-<i>-of-24  una de las partes de TODAS las suites portables, para la corrida de cada noche; no va en el pedido
 *   named-suites-<i>-of-2  la mitad de las suites que una persona nombra al lanzar la noche a mano, con `--suites`: sólo
 *                     rutas de suites.json. Es una corrida parcial: no cuenta como noche
 * Las versiones salen de un servidor de juguete (scripts/tests/fixtures/toy-release-server.js) que sirve un repo bare con
 * los commits que se ensayan, con el nombre del repo público: el instalador no sabe que no habla con el de verdad. Cada
 * escenario usa su propia carpeta de usuario (`USERPROFILE`, `HOME`) dentro de `--work`: nunca la de la máquina.
 *
 * EL VEREDICTO, en tres colores:
 *   · NO PUDE ENSAYAR (rojo siempre): no se armó el repo de juguete, el servidor no arrancó, no hay PowerShell 7 o el
 *     bash de Git, no se pudo conseguir sqlite3, o las pruebas filtradas no corrieron ninguna. Un ensayo que no midió
 *     no prueba nada.
 *   · HALLAZGO: lo que el ensayo encuentra (la instalación sale con error, doctor con rojos, un gancho de arranque que
 *     falla o se pasa de su tope, una prueba en rojo). Con `--mode block` es rojo; con `--mode warn` es un aviso en la
 *     corrida y el trabajo queda verde. El modo lo fija el ci.yml (`TYCON_WINDOWS_PR_MODE`), y lo decide el dueño.
 *   · El TIEMPO de cada gancho de arranque es un dato (para T-714), no un hallazgo: sólo cuenta si se pasa del tope.
 * El reporte va a la salida, al resumen de la corrida de la CI y a `<work>/windows-pr.json`.
 *
 * FUERA DE WINDOWS corre igual (así se prueba en una Mac o en Linux): lo que sólo existe en Windows (PowerShell 7 si
 * no está, la carpeta de paquetes de winget) sale «no medido» y no es rojo; en Windows, el mismo «no medido» es rojo.
 *
 * Uso: node scripts/ci/windows-pr.js --scenario <escenario> --work <carpeta> --mode <warn|block>
 * SALIDAS: 0 ensayó (y con `block`, sin hallazgos) · 1 no pudo ensayar, o hallazgos con `block` · 2 uso.
 *
 * LA FOTO, un modo aparte que corre al lado de una parte de la noche: `--snapshot <minutos> --work <carpeta>` espera esos
 * minutos, o a que la parte termine, y deja en `<carpeta>-photo/snapshot.json` qué suites corren. La noche la sube en el
 * momento: si la plataforma pierde la máquina, el registro y lo que quedó en ella se pierden. Sale siempre con 0.
 */
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
// Las suites portables también en Windows (T-1053, decisión del dueño, opción d). En cada pedido, sólo las de los frenos,
// en BRAKE_PARTS máquinas (en una sola tardaban de 24 a 33 min y llegaban al tope, T-1149; en dos, 17 min cada una,
// el trabajo más largo de la CI del pedido: en cuatro, unos 8, decisión del dueño del 15/12). Todas, cada noche, repartidas en SUITE_PARTS partes: en Windows tardan
// unas 9 a 10 veces lo de Linux (unas 8 h de máquina en windows-latest), y SUITE_PARTS es lo que hace falta
// para que cada parte entre en su tope (CAP.suites). Las partes usan el mismo corredor que las de Linux
// (scripts/tests/portable-suites.test.sh) y el mismo reparto por peso (scripts/ci/suites-shard.js). La noche las corre en
// el workflow windows-nightly.yml (T-1101), una máquina por parte
const SUITE_PARTS = 24;
const SUITE_SCENARIOS = Object.freeze(Array.from({ length: SUITE_PARTS }, (_, i) => `suites-${i + 1}-of-${SUITE_PARTS}`));
// las de los frenos, por el nombre de su archivo: una suite nueva de un freno entra sola
// El tope de cada suite en la parte de los frenos: bash-write-nested tarda de 411 a 573 s en Windows y una vez se colgó
// los 900 s de fábrica del corredor, y la parte entera no terminó en su tope (T-1108). Con 600 s una colgada se corta
// antes y deja lugar a las demás.
const BRAKE_SUITE_CAP_S = 600;
// El tope de cada suite en la noche y en las nombradas a mano: con los 900 s del corredor las más largas salían cortadas
// estando sanas. La más lenta medida en Windows, de a cuatro a la vez, tarda 1318 s (T-2163).
const NIGHT_SUITE_CAP_S = 1800;
const BRAKE_SUITES = /^(shell-parse|shell-readers|bash-write|bash-gate|safety-guard|safety-escape|prod-access-guard|prod-guard|guard-libs|jq-carriage|startup-notices)/;
// los escenarios de la matriz del pedido (ci.yml, job windows-pr); las partes de la noche se aceptan aparte
const BRAKE_PARTS = 4;
const BRAKE_SCENARIOS = Object.freeze(Array.from({ length: BRAKE_PARTS }, (_, i) => `brake-suites-${i + 1}-of-${BRAKE_PARTS}`));
// Cada freno del banco de controles lanzado como lo lanza el asistente en Windows, por PowerShell 7 y por el bash de Git:
// su primer caso «debe frenar», una vez por consola (`brakes-by-shell`, en cada pedido). Un freno que sale con 2 y que la
// consola devuelve con otro código avisa y no frena; esto lo ve antes de que entre.
const SHELLS = Object.freeze(['pwsh', 'gitbash']);
// El banco de controles entero en Windows, repartido en BENCH_PARTS máquinas por la clave de cada caso (`--part` del
// banco). Corre en la cola y en el empuje a main, en el job `windows-bench` del ci.yml, y no en cada pedido: así nada entra
// sin él y un empuje a un pedido no suma máquinas. Una máquina por parte, cada una debajo de su tope (CAP.bench).
const BENCH_PARTS = 6;
const BENCH_SCENARIOS = Object.freeze(Array.from({ length: BENCH_PARTS }, (_, i) => `bench-${i + 1}-of-${BENCH_PARTS}`));
const SCENARIOS = Object.freeze(['install-pwsh', 'install-gitbash', 'update-published', 'edges', 'brakes-by-shell', ...BRAKE_SCENARIOS]);
// Las suites que una persona nombra al lanzar la noche a mano (`--suites`), en dos máquinas: el tope es para que
// entren en el suyo. No es una noche: no corre lo demás
const NAMED_PARTS = 2;
const NAMED_SCENARIOS = Object.freeze(Array.from({ length: NAMED_PARTS }, (_, i) => `named-suites-${i + 1}-of-${NAMED_PARTS}`));
const NAMED_MAX = 40;
const PARTIAL_NOTE = 'EJECUCIÓN PARCIAL: sólo las suites nombradas. No cuenta como noche en verde, y ninguna versión sale de ella.';
const ALL_SCENARIOS = Object.freeze([...SCENARIOS, ...BENCH_SCENARIOS, ...SUITE_SCENARIOS, ...NAMED_SCENARIOS]);
/** ¿Es una parte del banco? `{ i, n }`, o null. */
function benchPart(scenario) {
  const at = BENCH_SCENARIOS.indexOf(scenario);
  return at < 0 ? null : { i: at + 1, n: BENCH_PARTS };
}
/** ¿Es una parte de las suites? `{ i, n }`, o null. */
function suitePart(scenario) {
  const m = /^suites-([1-9]\d*)-of-([1-9]\d*)$/.exec(String(scenario || ''));
  return m && SUITE_SCENARIOS.includes(scenario) ? { i: Number(m[1]), n: Number(m[2]) } : null;
}
/** ¿Es una parte de las suites de los frenos? `{ i, n }`, o null. */
function brakePart(scenario) {
  const at = BRAKE_SCENARIOS.indexOf(scenario);
  return at < 0 ? null : { i: at + 1, n: BRAKE_PARTS };
}
/** ¿Corre suites portables? Las partes de la noche, las de los frenos y las nombradas a mano. */
const runsSuites = (scenario) => Boolean(brakePart(scenario) || suitePart(scenario) || NAMED_SCENARIOS.includes(scenario));
/**
 * Las rutas de suites.json de las portables de los frenos (BRAKE_SUITES): todas, o las de una parte (`{ i, n }`), con el
 * reparto por peso de suites-shard.js y su juego de pesos `windows`. Tira si no se puede leer la lista o los pesos: el
 * escenario queda en «no pude ensayar», nunca con suites de menos. Sin las de NOT_ON_WINDOWS: el corredor las saltea
 * antes de mirar la lista, y una ruta de la lista que ya no es portable lo pone en rojo.
 */
function brakeSuites(part = null) {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'tests', 'suites.json'), 'utf8'));
  const all = [...(cfg.diarias || []), ...(cfg.semanales || [])]
    .filter((e) => e && typeof e.ruta === 'string' && Array.isArray(e.requiere) && e.requiere.length === 0 && BRAKE_SUITES.test(path.posix.basename(e.ruta)))
    .filter((e) => !Object.prototype.hasOwnProperty.call(NOT_ON_WINDOWS, e.ruta))
    .map((e) => e.ruta);
  if (!part) return all;
  const shard = require('./suites-shard.js');
  const weights = shard.readWeights(path.join(__dirname, 'suites-weights.json'), 'windows');
  return shard.assign(all.map((ruta) => ({ name: path.posix.basename(ruta), ruta })), weights, part.n)[part.i - 1].suites.map((s) => s.ruta);
}
/**
 * Las suites portables que NO corren en Windows por diseño, cada una con su motivo: no se saltean en silencio. Se le
 * pasan al corredor (TYCON_PORTABLE_SKIP) antes del reparto y van al reporte de cada parte. Una suite que falla en Windows
 * por un defecto NO va acá: va a windows-pr-known/ con su tarea, en su propio archivo (escenario `suites`, paso `suite:<nombre>`).
 */
const GUIDED_LAB_WHY = 'es el recorrido de juguete de la instalación guiada, para una máquina que no es Windows: en Windows corre el ensayo de verdad (scripts/ci/windows-rehearsal.js, de noche), y la suite saltea ahí todos sus casos';
// Miden sólo la puerta y el gancho que cierra su regla de firewall: los dos los instala sólo el instalador de la Mac. Las
// suites de la puerta que además miden el freno solo (que en Windows registra Codex) siguen corriendo ahí.
const GATE_ONLY_WHY = 'mide sólo la puerta de producción (tycon-prod-sql) y el gancho que cierra su regla de firewall, que instala sólo el instalador de macOS: en Windows no existen, y producción se toca sólo desde una Mac (guides/production-with-permission.md, «Sólo en una Mac»)';
// La noche corre sobre la copia pública: ahí estas dos no miden en ningún sistema. Miden en la validación privada, que trae los pipelines.
const TEAM_PIPELINES_WHY = 'mide los pipelines del equipo, y la copia pública no los trae: ahí sale NO MEDIDO entera; la mide la validación del repo que sí los tiene';
const NOT_ON_WINDOWS = Object.freeze({
  'tests/periodic-exam-mac.test.js': 'prueba la tarea programada de la Mac (launchd) y su shell de inicio, que Windows no tiene; lo que el examen contesta ahí lo mide periodic-exam.test.js (T47b)',
  'tests/install-guard.test.sh': 'el freno de producción no se instala en Windows: su instalador es de macOS (root, el Llavero, /opt/tycon) y producción se toca sólo desde una Mac con el freno (guides/production-with-permission.md, «Sólo en una Mac»)',
  'tests/update-guard.test.sh': 'el actualizador del freno de producción sólo se instala en Mac (guides/production-with-permission.md, «Sólo en una Mac»)',
  'tests/guard-update-fixes.test.sh': 'el actualizador del freno de producción sólo se instala en Mac (guides/production-with-permission.md, «Sólo en una Mac»)',
  'tests/tycon-prod-sql.test.sh': 'la puerta de consultas a producción sólo existe en Mac: usa el Llavero (guides/production-with-permission.md, «Sólo en una Mac»)',
  'tests/prod-sql-interrupted.test.sh': 'mide sólo la puerta de producción (tycon-prod-sql): lo que anota al empezar y al terminar, y sus funciones con el bash y el shasum de una Mac. La puerta la instala sólo el instalador de macOS, y producción se toca sólo desde una Mac (guides/production-with-permission.md, «Sólo en una Mac»); el aviso del cuadro lo mide session-approval-interrupted.test.js, que corre en Windows',
  'tests/prod-firewall.test.sh': GATE_ONLY_WHY,
  'tests/prod-firewall-deleted-server.test.sh': GATE_ONLY_WHY,
  'tests/prod-guard-file-list.test.js': 'el freno de producción corre sólo en una Mac (guides/production-with-permission.md, «Sólo en una Mac»): en Windows sale NO MEDIDO entera',
  'tests/prod-guard-session-start.test.sh': 'le pregunta al shell de login de macOS (/bin/zsh), que Windows no tiene, y el freno de producción corre sólo en una Mac (guides/production-with-permission.md, «Sólo en una Mac»): en Windows sale NO MEDIDO entera',
  'tests/windows-guided-lab.p1.test.js': GUIDED_LAB_WHY,
  'tests/windows-guided-lab.p2.test.js': GUIDED_LAB_WHY,
  'tests/fetch-repos-template.test.sh': TEAM_PIPELINES_WHY,
  'tests/pr-suites-shards.test.js': TEAM_PIPELINES_WHY,
});
/** El nombre de una suite sin su carpeta, su parte ni su extensión: `a/x.p2.test.js` y `x.test.sh` dan `x`. */
const suiteStem = (ruta) => path.posix.basename(ruta).replace(/(\.p\d+)?(\.test)?\.(js|sh)$/, '');
/**
 * De las suites que nombra `text` (rutas separadas por coma o espacio), las de la parte `i`: `{ run }`, o `{ problem }`. Es texto de afuera: vale sólo
 * lo que es, letra por letra, la ruta de una suite portable de suites.json que corre en Windows, como está ahí o desde la
 * raíz del repo (con su `scripts/` o `skills/` adelante). Lo demás se muestra escapado, con las rutas que se le parecen.
 */
function namedSuites(text, i) {
  const typed = [...new Set(String(text || '').split(/[\s,]+/).filter(Boolean))];
  if (!typed.length) return { problem: 'no nombraste ninguna suite: van rutas de scripts/tests/suites.json, separadas por coma' };
  if (typed.length > NAMED_MAX) return { problem: `nombraste ${typed.length} suites y el tope es ${NAMED_MAX}: para más, corré la noche entera` };
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'tests', 'suites.json'), 'utf8'));
  const entries = [...(cfg.diarias || []), ...(cfg.semanales || [])]
    .filter((e) => e && typeof e.ruta === 'string' && Array.isArray(e.requiere) && e.requiere.length === 0);
  const portable = new Set(entries.map((e) => e.ruta));
  const fromRoot = new Map(entries.map((e) => [`${e.raiz === 'arnes' ? 'scripts' : 'skills'}/${e.ruta}`, e.ruta]));
  const names = [...new Set(typed.map((x) => fromRoot.get(x) || x))];
  const shown = (x) => {
    const near = [...portable].filter((ruta) => suiteStem(ruta) === suiteStem(x) && !Object.prototype.hasOwnProperty.call(NOT_ON_WINDOWS, ruta)).slice(0, 3);
    return `${JSON.stringify(x.slice(0, 80)).replace(/[^\x20-\x7e]/g, '?')}${near.length ? ` (parecida: ${near.join(', ')})` : ''}`;
  };
  const unknown = names.filter((x) => !portable.has(x));
  if (unknown.length) return { problem: `no es la ruta de una suite portable de scripts/tests/suites.json: ${unknown.map(shown).join(', ')}` };
  const off = names.filter((x) => Object.prototype.hasOwnProperty.call(NOT_ON_WINDOWS, x));
  if (off.length) return { problem: `no corre en Windows por diseño: ${off.join(', ')}` };
  const shard = require('./suites-shard.js');
  const weights = shard.readWeights(path.join(__dirname, 'suites-weights.json'), 'windows');
  return { run: shard.assign(names.map((ruta) => ({ name: path.posix.basename(ruta), ruta })), weights, NAMED_PARTS)[i - 1].suites.map((s) => s.ruta) };
}
const MODES = Object.freeze(['warn', 'block']);
// Escenarios que avisan y no frenan aunque el ci.yml diga `block` (decisión de la coordinadora, 13/12, T-1053): las suites
// de los frenos en Windows salieron con 36 rojas, todas anotadas con su ficha. Mientras tanto avisa lo anotado; una roja
// sin anotar frena (`newBlocks`). La lista es fija (historia 10.25, criterio 30): un escenario sale de ella en un pedido,
// cuando en las corridas de la cola no tiene ninguna roja, ni anotada ni cortada por su tope, y desde ahí frena: un rojo
// ahí pone rojo el pedido, y también una anotación que ya no falla. El código no lo saca solo. Medido en las 8 corridas
// de la cola del 21/12: las cuatro partes tienen rojas anotadas o cortadas por su tope en alguna de ellas, y siguen acá
const WARN_UNTIL_GREEN = BRAKE_SCENARIOS;
/** El modo que vale para un escenario: el del ci.yml, salvo los de la lista (`WARN_UNTIL_GREEN`), que avisan. */
const modeFor = (scenario, mode, warnList = WARN_UNTIL_GREEN) => (warnList.includes(scenario) ? 'warn' : mode);
/**
 * ¿Una falla sin anotar frena aunque el escenario avise? En los de la lista, sí, cuando el ci.yml pide `block`: lo que
 * avisa es lo anotado en windows-pr-known/ con su ficha. Una suite roja que nadie anotó es un rojo nuevo: con sólo un
 * aviso el trabajo salía verde y el rojo entraba a main sin que nadie lo viera.
 */
const newBlocks = (scenario, mode, warnList = WARN_UNTIL_GREEN) => mode === 'block' && warnList.includes(scenario);
// La que frena es la suite que corrió y falló. La que se cortó en su tope sigue avisando: con la máquina lenta le pasa a
// una sana (las verdes más lentas de los frenos tardan hasta 494 s de los 600 de BRAKE_SUITE_CAP_S)
const CUT_BY_CAP = /^\S+ \(se agotó el tope de \d+s/;
const IS_WIN = process.platform === 'win32';
// los topes, en segundos: cada paso el suyo, y el escenario entero el suyo (`SCENARIO_CAP_S`), debajo del tope del
// trabajo en el ci.yml (50 minutos)
// cada parte de los frenos: las más lentas llegan a su tope de 600 s, y con dos colgadas más tiene que terminar igual
// (T-1108, T-1149)
// cada parte de las suites de la noche: carga unos 1475 s y la máquina más lenta tarda 1,36 veces lo previsto (T-2163)
// `startupLock`: lo que se espera a que el arranque de la sesión suelte el candado del arnés; lo que hace aparte del
// gancho es el trabajo de una actualización, y lleva el mismo tope que `update`
const CAP = Object.freeze({ git: 120, install: 600, update: 600, startupLock: 600, doctor: 180, hook: 60, sqlite: 300, tests: 300, suites: 40 * 60, brakeSuites: 40 * 60, bench: 40 * 60, brakesByShell: 20 * 60 });
// los comandos de instalar de la página pública (getting-started/windows.md), sin el --dry-run
const INSTALL_ARGS = Object.freeze(['--profile', 'full', '--integrations', 'none', '--packs', 'all', '--yes']);
// la versión anterior y la nueva, con números que cualquier árbol acepta (más altos que el piso de version.json)
const OLD_TAG = 'v2099.01.01.1';
const NEW_TAG = 'v2099.01.01.2';
// las pruebas de la firma con la carpeta escrita de otra forma (T-389): el filtro toma todas las que llevan la marca,
// las de la clave («@fix-T-389-T») y las «@fix-T-389-T-bajos», lleve el nombre lo que lleve después
const T389 = '@fix-T-389-T';
// la clave: la marca sin «-» pegado detrás. Una prueba de la clave nunca puede saltearse en Windows
const T389_KEY = /@fix-T-389-T(?!-)/;
// el motivo con que una «bajos» se saltea a propósito en Windows (NO_WIN de signature-list.test.js): sólo ése se acepta
const T389_DECLARED_SKIP = 'NO MEDIDO en Windows';
// las pruebas de la instalación de las herramientas de lint (lint-baseline.test.js): ninguna puede saltearse en Windows
const LINT_INSTALL = '@lint-install';
const LINT_INSTALL_MIN = 4;
// las pruebas de los lanzamientos de Windows (tooling-portable.test.js, T-1118/T-1116/T-1119): ninguna puede saltearse
const WINDOWS_LAUNCH = '@windows-launch';
const WINDOWS_LAUNCH_MIN = 4;
// la prueba del freno de empujes con las rutas del bash de Git (save-brake-push-cd-repo.test.js, T-1466): no puede saltearse
const WINDOWS_PUSH_REPO = '@windows-push-repo';
const WINDOWS_PUSH_REPO_MIN = 1;

function opt(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : null;
}

// el plazo del escenario entero: los pasos que no llegan a correr antes son «no pude ensayar», y el reporte sale igual
// (el tope del trabajo en el ci.yml es de 50 minutos: éste deja margen para el checkout y el reporte, y entra la parte
// de los frenos con sus 40, CAP.brakeSuites)
const SCENARIO_CAP_S = 45 * 60;
let deadline = Date.now() + SCENARIO_CAP_S * 1000;
let logSeq = 0;
// la carpeta de los registros de cada programa: la fija main (o quien llama, con logsIn); sin ella, una propia nueva,
// nunca la raíz de la carpeta temporal
let logDir = null;
function logsIn(dir) { fs.mkdirSync(dir, { recursive: true }); logDir = dir; logSeq = 0; }

/**
 * Corre un programa con su tope: `{ code, out, stdout, ms, timedOut, error }`. Nunca tira. La salida va a archivos y no a
 * tuberías: un proceso que el programa deja de fondo hereda la salida, y con tuberías la espera duraría hasta el tope
 * aunque el programa ya haya terminado. El tope nunca pasa del plazo del escenario; sin plazo, tira (no pude ensayar).
 */
function run(cmd, args, { cwd = ROOT, env = process.env, capS = 120 } = {}) {
  const t0 = Date.now();
  const left = Math.floor((deadline - t0) / 1000);
  if (left <= 0) throw new Error(`se acabó el plazo del escenario (${SCENARIO_CAP_S / 60} min): lo que faltaba no corrió`);
  if (!logDir) logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'windows-pr-logs-'));
  const base = path.join(logDir, `run-${++logSeq}`);
  const fo = fs.openSync(`${base}.out`, 'w');
  const fe = fs.openSync(`${base}.err`, 'w');
  let r;
  const cap = Math.min(capS, left);
  try { r = spawnSync(cmd, args, { cwd, env, stdio: ['ignore', fo, fe], windowsHide: true, timeout: cap * 1000 }); } finally { fs.closeSync(fo); fs.closeSync(fe); }
  const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return ''; } };
  const stdout = read(`${base}.out`);
  const stderr = read(`${base}.err`);
  const timedOut = Boolean(r.error && r.error.code === 'ETIMEDOUT');
  // cortado por el plazo del escenario y no por el tope del paso: no es un hallazgo del arnés
  if (timedOut && cap < capS) throw new Error(`se acabó el plazo del escenario (${SCENARIO_CAP_S / 60} min) mientras corría ${path.basename(String(cmd))}: lo que faltaba no corrió`);
  return { code: r.status, out: `${stdout}${stderr}`, stdout, ms: Date.now() - t0, timedOut, pid: r.pid, error: r.error && !timedOut ? r.error.message : null };
}
/**
 * Como run(), con su propio reloj, para lo que lanza un árbol de procesos (el corredor de portables): vencido el tope, en
 * Windows corta el árbol entero (`taskkill /T`) mientras la raíz vive, porque con la raíz muerta ya no lo encuentra y el
 * corredor no vigila a su padre en Windows. Devuelve lo mismo que run().
 */
function runTree(cmd, args, { cwd = ROOT, env = process.env, capS = 120 } = {}) {
  const t0 = Date.now();
  const left = Math.floor((deadline - t0) / 1000);
  if (left <= 0) return Promise.reject(new Error(`se acabó el plazo del escenario (${SCENARIO_CAP_S / 60} min): lo que faltaba no corrió`));
  if (!logDir) logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'windows-pr-logs-'));
  const base = path.join(logDir, `run-${++logSeq}`);
  const fo = fs.openSync(`${base}.out`, 'w');
  const fe = fs.openSync(`${base}.err`, 'w');
  const cap = Math.min(capS, left);
  return new Promise((resolve, reject) => {
    let timedOut = false;
    let child;
    const close = () => { for (const f of [fo, fe]) { try { fs.closeSync(f); } catch (_) { /* ya cerrado */ } } };
    try { child = spawn(cmd, args, { cwd, env, stdio: ['ignore', fo, fe], windowsHide: true }); } catch (e) { close(); return resolve({ code: null, out: '', stdout: '', ms: Date.now() - t0, timedOut: false, pid: null, error: e.message }); }
    const timer = setTimeout(() => {
      timedOut = true;
      if (IS_WIN && child.pid) spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore', windowsHide: true, timeout: 15000 });
      try { child.kill(); } catch (_) { /* ya terminó */ }
    }, cap * 1000);
    child.on('error', (e) => { clearTimeout(timer); close(); resolve({ code: null, out: '', stdout: '', ms: Date.now() - t0, timedOut, pid: child.pid, error: e.message }); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      close();
      const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return ''; } };
      const stdout = read(`${base}.out`);
      const stderr = read(`${base}.err`);
      if (timedOut && cap < capS) return reject(new Error(`se acabó el plazo del escenario (${SCENARIO_CAP_S / 60} min) mientras corría ${path.basename(String(cmd))}: lo que faltaba no corrió`));
      resolve({ code, out: `${stdout}${stderr}`, stdout, ms: Date.now() - t0, timedOut, pid: child.pid, error: null });
    });
  });
}
const tail = (s, n = 12) => String(s || '').replace(/\r/g, '').trim().split('\n').slice(-n).join('\n');

/** El reporte del escenario: lo que se anota mientras corre y el veredicto al final. */
function newReport(scenario, mode, { newBlocks: fresh = false } = {}) {
  return { scenario, mode, new_blocks: Boolean(fresh), platform: process.platform, node: process.versions.node, started: new Date().toISOString(), blocked: null, steps: [], hooks: null };
}
// un paso: `ok` | `finding` (lo que el ensayo encontró) | `not_measured` (sin lo que hace falta para medir)
function step(report, id, status, detail, ms = null) { report.steps.push({ id, status, detail: String(detail || '').trim(), ms }); }
// no se pudo ensayar: el primer motivo queda, los pasos que siguen no corren
function blocked(report, why) { if (!report.blocked) report.blocked = why; }

/**
 * ¿Está el parser de referencia de los lectores de comandos en el PATH? La diferencial lo usa si está y, si no, dice «no
 * medido» sin ponerse roja: en la Windows del pedido, donde el paso anterior de ci.yml lo instala, que falte es que esa
 * instalación no llegó, y eso es rojo. Se busca recorriendo el PATH (`shfmt.exe` o `shfmt`).
 */
function shfmtOnPath(env = process.env, isWin = IS_WIN) {
  const dirs = String(env.PATH || env.Path || '').split(isWin ? ';' : ':').filter(Boolean);
  const names = isWin ? ['shfmt.exe', 'shfmt'] : ['shfmt'];
  for (const d of dirs) for (const n of names) { try { if (fs.statSync(path.join(d, n)).isFile()) return path.join(d, n); } catch (_) { /* no está acá */ } }
  return null;
}

/**
 * El veredicto: `{ code, findings, notMeasured }`. Rojo (1) si no se pudo ensayar, si en Windows un paso no midió, o si
 * hay hallazgos con `block`. Con `new_blocks`, un hallazgo sin anotar pone rojo también en el modo aviso; una suite
 * cortada en su tope (CUT_BY_CAP) y una anotación que sobra, no. Fuera de Windows, «no medido» es lo esperado.
 */
function verdict(report, { isWin = IS_WIN, known = [], today = new Date().toISOString().slice(0, 10) } = {}) {
  const mine = known.filter((k) => k.scenario === report.scenario || (k.scenario === 'suites' && runsSuites(report.scenario)));
  // una intermitente (`intermittent: true`) tapa su falla hasta su fecha de revisión (`until`); vencida, deja de taparla
  // (la falla frena como nueva) y avisa. Nunca frena por pasar: a veces pasa y a veces no
  const expired = mine.filter((k) => k.intermittent === true && !(k.until >= today));
  const expiring = mine.filter((k) => k.intermittent === true && k.until >= today && k.until <= addDays(today, 7));
  const active = mine.filter((k) => !expired.includes(k));
  // una anotación tapa sólo la falla que describe: su paso y su firma (`match`) en el detalle
  const knownFor = (s) => active.find((k) => k.step === s.id && new RegExp(k.match).test(s.detail)) || null;
  const all = report.steps.filter((s) => s.status === 'finding');
  // lo que hoy ya falla en main y está anotado con su tarea avisa y no frena; lo nuevo frena (con `block`)
  const findings = all.filter((s) => !knownFor(s));
  const knownFindings = all.filter((s) => knownFor(s)).map((s) => Object.assign({ task: knownFor(s).task }, s));
  // una falla anotada que ya no falla: la anotación sobra, y con `block` frena (si quedara, taparía la próxima vez que
  // ese paso se rompa así). La saca el pedido que arregla la falla. Una intermitente que pasó sólo se dice
  const stale = mine.filter((k) => report.steps.some((s) => s.id === k.step && s.status === 'ok'));
  const staleBlocks = stale.filter((k) => k.intermittent !== true);
  const notMeasured = report.steps.filter((s) => s.status === 'not_measured');
  const measured = report.steps.filter((s) => s.status === 'ok' || s.status === 'finding');
  let code = 0;
  if (report.blocked) code = 1;
  else if (!measured.length) code = 1;
  else if (isWin && notMeasured.length) code = 1;
  else if ((findings.length || staleBlocks.length) && report.mode === 'block') code = 1;
  else if (report.new_blocks && findings.some((s) => !CUT_BY_CAP.test(s.detail))) code = 1;
  return { code, findings, knownFindings, stale, staleBlocks, expired, expiring, notMeasured };
}
/** La fecha `AAAA-MM-DD` `n` días después de `day`. */
function addDays(day, n) { return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10); }
// el plazo más largo que se puede firmar para una intermitente: más lejos, taparía la falla sin revisión real
const INTERMITTENT_MAX_DAYS = 90;

/**
 * Las fallas que hoy ya da main, cada una con su tarea: un archivo por falla en la carpeta `windows-pr-known/`, así dos
 * pedidos que arreglan Windows a la vez no tocan el mismo archivo (T-1146). `{ known }` o `{ problem }`. Una entrada
 * sin tarea, sin qué falla, sin su firma (`match`, una expresión que tiene que aparecer en el detalle del hallazgo), de
 * un escenario o un paso que no existen o que no se anotan, repetida, o en un archivo que no lleva su nombre, es una
 * lista rota: no se ensaya a medias. Sin la carpeta no hay fallas anotadas: todo frena, nada se tapa. La instalación de
 * cero no se anota: corta su escenario, y el pedido que la arregla pasa solo (instala su propio árbol). La de la versión
 * publicada sí: instala main, y sin anotarla el arreglo quedaría trabado.
 */
const KNOWN_DIR = path.join(__dirname, 'windows-pr-known');
const KNOWN_REL = 'scripts/ci/windows-pr-known';
/** El nombre del archivo de una anotación: `<escenario>--<paso>.json`, el paso de una suite sin `suite:`. */
function knownFileName(k) {
  const step = String((k && k.step) || '');
  return `${k && k.scenario}--${step.startsWith('suite:') ? step.slice('suite:'.length) : step}.json`;
}
const knownPath = (k) => `${KNOWN_REL}/${knownFileName(k)}`;
const STEP_IDS = Object.freeze({
  'install-pwsh': ['install-pwsh', 'doctor-pwsh', 'startup-hooks-pwsh', 'installed-tree-pwsh'],
  'install-gitbash': ['install-gitbash', 'doctor-gitbash', 'startup-hooks-gitbash', 'installed-tree-gitbash'],
  'update-published': ['install-published', 'startup-hooks-published', 'update', 'doctor-updated', 'startup-hooks-updated'],
  edges: ['sqlite3-outside-path', 'waiver-key', 'lint-install', 'windows-launch', 'push-repo', 'git-in-workdir'],
  'brakes-by-shell': SHELLS.map((sh) => `brakes-${sh}`),
  // las suites de los frenos y cada parte de la noche: la corrida; cada suite roja es además su propio paso, `suite:<nombre>`
  ...Object.fromEntries(BRAKE_SCENARIOS.map((sc) => [sc, ['portable-suites']])),
  ...Object.fromEntries(BENCH_SCENARIOS.map((sc) => [sc, ['bench']])),
  ...Object.fromEntries([...SUITE_SCENARIOS, ...NAMED_SCENARIOS].map((sc) => [sc, ['portable-suites']])),
});
// Una suite que falla en Windows se anota en el escenario `suites` (vale para la parte que la corra: el reparto cambia
// con los pesos) y en el paso `suite:<nombre>`, el de su archivo, que tiene que estar en suites.json
const SUITE_STEP = /^suite:([^/\\\s]+)$/;
function suiteNames() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'tests', 'suites.json'), 'utf8'));
    return new Set([...(cfg.diarias || []), ...(cfg.semanales || [])].filter((e) => e && e.ruta).map((e) => path.posix.basename(e.ruta)));
  } catch (_) { return new Set(); }
}
function knownStepOk(k) {
  if (k.scenario === 'suites') { const m = SUITE_STEP.exec(String(k.step || '')); return Boolean(m && suiteNames().has(m[1])); }
  return Boolean(STEP_IDS[k.scenario] && STEP_IDS[k.scenario].includes(k.step));
}
// los pasos que cortan su escenario y que el pedido que los arregla pasa solo
const NOT_ANNOTATED = Object.freeze(['install-pwsh', 'install-gitbash']);
function readKnown(dir = KNOWN_DIR, { today = new Date().toISOString().slice(0, 10) } = {}) {
  let names;
  try { names = fs.readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.json')).sort(); } catch (e) {
    if (e.code !== 'ENOENT') return { problem: `no pude leer ${path.basename(dir)}/: ${e.code || e.message}` };
    names = [];
  }
  const known = [];
  // el nombre del archivo sale del escenario y el paso: dos anotaciones de la misma falla no pueden convivir
  for (const name of names) {
    let k = null;
    try { k = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch (e) { return { problem: `no pude leer ${path.basename(dir)}/${name}: ${e.code || e.message}` }; }
    const where = JSON.stringify(k);
    if (!k || typeof k !== 'object' || Array.isArray(k)) return { problem: `${name} no trae una anotación (un objeto con scenario, step, task, why y match)` };
    if (!knownStepOk(k)) return { problem: `${name}: ${where} no nombra un escenario y un paso que existan` };
    if (!/^T-\d+$/.test(String(k.task || ''))) return { problem: `${name}: ${where} no trae su tarea (\`task\`: T-<número>)` };
    if (!String(k.why || '').trim()) return { problem: `${name}: ${where} no dice qué falla (\`why\`)` };
    if (NOT_ANNOTATED.includes(k.step)) return { problem: `${name}: ${where} anota la instalación de cero, que no se anota (corta su escenario; el pedido que la arregla pasa solo)` };
    if (k.intermittent !== undefined && typeof k.intermittent !== 'boolean') return { problem: `${name}: ${where} dice \`intermittent\` con algo que no es true ni false` };
    if (k.intermittent === true) {
      const u = String(k.until || '');
      // una fecha de calendario real (2026-99-99 no), y a no más de INTERMITTENT_MAX_DAYS de hoy (un año mal tipeado no)
      const real = /^\d{4}-\d{2}-\d{2}$/.test(u) && !Number.isNaN(Date.parse(`${u}T00:00:00Z`)) && new Date(`${u}T00:00:00Z`).toISOString().slice(0, 10) === u;
      if (!real) return { problem: `${name}: ${where} es intermitente y no trae una fecha de revisión real (\`until\`, AAAA-MM-DD): sin ella taparía la falla para siempre` };
      if (u > addDays(today, INTERMITTENT_MAX_DAYS)) return { problem: `${name}: ${where} pone la revisión a más de ${INTERMITTENT_MAX_DAYS} días (${u}): firmá una fecha más cercana` };
    }
    try { if (!String(k.match || '').trim()) throw new Error('vacía'); new RegExp(k.match); } catch (e) { return { problem: `${name}: ${where} no trae la firma de la falla (\`match\`, una expresión: ${e.message})` }; }
    if (knownFileName(k) !== name) return { problem: `${name} anota ${k.scenario}/${k.step}: tiene que llamarse ${knownFileName(k)} (un archivo por falla, con su nombre)` };
    known.push(k);
  }
  return { known };
}

// ── el servidor de juguete ──────────────────────────────────────────────────────────────────────────────────────

/** El nombre del repo público, del árbol: el instalador sólo acepta los remotos declarados. */
function publicRepo() {
  const r = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'public-remotes.json'), 'utf8'));
  // la dirección https://<servidor>/<organización>/<repo>[.git]: las dos últimas partes
  const m = /^https:\/\/[^/]+\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(String(r.remotes && r.remotes[0]));
  if (!m) throw new Error('scripts/setup/public-remotes.json no declara la dirección del repo público');
  return { org: m[1], name: m[2] };
}

/**
 * El repo bare de juguete: `main` en `head` con la etiqueta `tag` (por defecto `NEW_TAG`); con `old`, además `OLD_TAG`
 * en ese commit (lo que hoy está publicado). Cada uno en su carpeta (`name`): nada se borra. Se clona de `source` (este
 * árbol). La ruta, o tira con el motivo.
 */
function makeBare(work, { head, tag = NEW_TAG, old = null, name = 'remote.git', source = ROOT }) {
  const bare = path.join(work, name);
  const git = (...a) => {
    const r = run('git', a, { capS: CAP.git });
    if (r.code !== 0) throw new Error(`git ${a.slice(0, 3).join(' ')}: ${tail(r.out, 3) || r.error || 'sin salida'}`);
    return r.out.trim();
  };
  git('clone', '-q', '--bare', '--no-tags', source, bare);
  git('-C', bare, 'update-ref', 'refs/heads/main', head);
  git('-C', bare, 'tag', tag, head);
  if (old) git('-C', bare, 'tag', OLD_TAG, old);
  return bare;
}

/** Arranca el servidor de juguete sobre el bare: `{ env, stop }` con las variables que apuntan el cliente a él. */
async function startServer(work, bare, dirName = 'server') {
  const { org, name } = publicRepo();
  const dir = path.join(work, dirName);
  fs.mkdirSync(dir, { recursive: true });
  const control = path.join(dir, 'control.json');
  const ports = path.join(dir, 'ports.txt');
  fs.writeFileSync(control, '{ "auth": "none" }\n');
  const out = fs.openSync(path.join(dir, 'server.out'), 'a');
  const child = spawn(process.execPath, [path.join(ROOT, 'scripts', 'tests', 'fixtures', 'toy-release-server.js'), '--repo', bare, '--org', org, '--name', name,
    '--control', control, '--log', path.join(dir, 'requests.log'), '--port-file', ports], { stdio: ['ignore', out, out], windowsHide: true });
  fs.closeSync(out);
  const stop = () => { try { child.kill(); } catch (_) { /* ya no está */ } };
  for (let i = 0; i < 150 && !fs.existsSync(ports); i++) await new Promise((r) => setTimeout(r, 100));
  if (!fs.existsSync(ports)) { stop(); throw new Error(`el servidor de juguete no arrancó: ${tail(fs.readFileSync(path.join(dir, 'server.out'), 'utf8'), 3)}`); }
  const p = Object.fromEntries(fs.readFileSync(ports, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  return { stop, env: { TYCON_RELEASE_API: p.API, TYCON_RELEASE_GIT: p.GIT, TYCON_RELEASE_RAW: p.RAW, TYCON_RELEASE_ARCHIVE: p.CODELOAD }, repo: `${org}/${name}` };
}

/** Una carpeta de usuario nueva, con Claude Code «instalado» (su `~/.claude.json`, que el arnés nunca crea). */
function makeHome(work, id) {
  const home = path.join(work, 'users', id);
  fs.mkdirSync(require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).claudeDir(home), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude.json'), '{}\n');
  return home;
}
/** El ambiente de esa carpeta de usuario: la de la máquina no se ve. */
function homeEnv(home, extra = {}) {
  // nada del arnés ni de las herramientas de quien lanza (una llave TYCON_*, otra casa de Claude Code o de Codex): sólo
  // lo que el escenario pone
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TYCON_|CLAUDE_|CLAUDECODE|CODEX_)/i.test(k)));
  Object.assign(env, extra, { HOME: home, USERPROFILE: home });
  if (IS_WIN) {
    env.HOMEDRIVE = path.parse(home).root.replace(/\\$/, '');
    env.HOMEPATH = home.slice(env.HOMEDRIVE.length);
    // las carpetas de la aplicación también son de esa persona, como en una cuenta nueva
    env.APPDATA = path.join(home, 'AppData', 'Roaming');
    env.LOCALAPPDATA = path.join(home, 'AppData', 'Local');
    for (const d of [env.APPDATA, env.LOCALAPPDATA]) fs.mkdirSync(d, { recursive: true });
  }
  return env;
}
const installedHarness = (home) => path.join(home, '.tycon', 'harness', 'scripts', 'setup', 'harness.js');

/** El bash de Git (en Windows, nunca el lanzador de WSL), o null. */
function gitBash() {
  const r = require(path.join(ROOT, 'scripts', 'lib', 'git-bash.js')).findGitBash({});
  return r && r.path ? r.path : null;
}
function hasPwsh() { return run('pwsh', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], { capS: 60 }).code === 0; }

/**
 * El candado del arnés de esa casa tomado por un proceso vivo: `{ dir, pid }` (`pid` null si no se lee) o null. Mira la
 * carpeta del estado en uso, la de la casa propia y la vieja. Un dueño muerto no cuenta: el próximo que llega lo pisa en
 * el acto. Uno ilegible sí cuenta: lo están escribiendo, o quedó a medias y tampoco deja actualizar.
 */
function heldHarnessLock(home) {
  const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const dirs = [...new Set([...TH.stateDirs(home), TH.legacyStateDir(home)])].map((d) => path.join(d, 'harness', 'harness.lock'));
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    let pid = null;
    try { pid = parseInt(fs.readFileSync(path.join(dir, 'pid'), 'utf8').split('\n')[0], 10); } catch (_) { pid = null; }
    // 0 o un negativo no es un proceso (process.kill los toma como el grupo): ilegible
    if (!Number.isFinite(pid) || pid <= 0) return { dir, pid: null };
    try { process.kill(pid, 0); return { dir, pid }; } catch (e) { if (!e || e.code !== 'ESRCH') return { dir, pid }; }
  }
  return null;
}
/**
 * El arranque de la sesión deja la actualización APARTE cuando pasa su espera de 20 s: sigue sola con el candado, y un
 * `update` en ese momento sale 3 «otra sesión está actualizando». Antes de actualizar se espera a que lo suelte, hasta
 * `capS`. → `{ waitedMs, held }`: `held` es el candado que sigue tomado al vencer el tope (una falla: mientras el arranque
 * no lo suelta, la máquina no se puede actualizar), o null.
 */
function waitHarnessLock(home, { capS = CAP.startupLock, pollMs = 500 } = {}) {
  const t0 = Date.now();
  for (;;) {
    const held = heldHarnessLock(home);
    if (!held) return { waitedMs: Date.now() - t0, held: null };
    if (Date.now() - t0 >= capS * 1000) return { waitedMs: Date.now() - t0, held };
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pollMs);
  }
}
// las últimas líneas del registro del arranque de esa casa (lo que hizo aparte del gancho), o '' si no está
function startupLogTail(home, n = 8) {
  const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  for (const d of [...new Set([...TH.stateDirs(home), TH.legacyStateDir(home)])]) {
    try { return tail(fs.readFileSync(path.join(d, 'harness', 'startup.log'), 'utf8'), n); } catch (_) { /* el siguiente */ }
  }
  return '';
}
/**
 * El paso `update` cuando el arranque no soltó el candado a tiempo: `{ status: 'finding', detail }`, o null si lo soltó.
 * El reporte es público: la carpeta va relativa a la casa, y cada línea del registro con la casa como `~` y tapada
 * como cualquier muestra.
 */
function lockUpdateStep(lockWait, home, log = startupLogTail(home)) {
  if (!lockWait || !lockWait.held) return null;
  const rel = (p) => String(p).split(home).join('~').replace(/\\/g, '/');
  const lines = String(log || '').split('\n').filter(Boolean).map((l) => safeSample(rel(l), 300));
  const who = lockWait.held.pid === null ? 'ilegible' : lockWait.held.pid;
  return { status: 'finding', detail: `el arranque de la versión vieja dejó el candado del arnés tomado ${Math.round(lockWait.waitedMs / 1000)} s y no lo soltó (${rel(lockWait.held.dir)}, pid ${who}): mientras no lo suelta, la máquina no se puede actualizar${lines.length ? `\n${lines.join('\n')}` : ''}` };
}

// ── los pasos ──────────────────────────────────────────────────────────────────────────────────────────────

/** La instalación de cero con el guion de entrada de la consola pedida. */
function stepInstall(report, { shell, work, home, server }) {
  const id = `install-${shell}`;
  const env = homeEnv(home, server.env);
  let r;
  if (shell === 'pwsh') {
    if (!hasPwsh()) return step(report, id, 'not_measured', 'no hay PowerShell 7 (pwsh) en esta máquina');
    r = run('pwsh', ['-NoProfile', '-File', path.join(ROOT, 'scripts', 'setup', 'get-harness.ps1'), '--', ...INSTALL_ARGS], { cwd: work, env, capS: CAP.install });
  } else {
    const bash = gitBash();
    if (!bash) return step(report, id, 'not_measured', 'no encontré el bash de Git');
    r = run(bash, [path.join(ROOT, 'scripts', 'setup', 'get-harness.sh').replace(/\\/g, '/'), '--', ...INSTALL_ARGS], { cwd: work, env, capS: CAP.install });
  }
  fs.writeFileSync(path.join(work, `${id}.log`), r.out);
  if (r.timedOut) return step(report, id, 'finding', `no terminó en ${CAP.install} s`, r.ms);
  if (r.code !== 0 || !fs.existsSync(installedHarness(home))) return step(report, id, 'finding', `salió ${r.code}${r.error ? ` (${r.error})` : ''}:\n${tail(r.out)}`, r.ms);
  return step(report, id, 'ok', `instalado en ${Math.round(r.ms / 1000)} s`, r.ms);
}

/** `harness.js doctor --json` del arnés instalado: sin rojos (`fail` vacío). */
function stepDoctor(report, { home, label }) {
  const id = `doctor-${label}`;
  const hj = installedHarness(home);
  if (!fs.existsSync(hj)) return step(report, id, 'finding', 'no hay arnés instalado para diagnosticar');
  const r = run(process.execPath, [hj, 'doctor', '--json'], { env: homeEnv(home), capS: CAP.doctor, cwd: home });
  let d = null;
  try { d = JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))); } catch (_) { d = null; }
  if (r.timedOut) return step(report, id, 'finding', `doctor no terminó en ${CAP.doctor} s`, r.ms);
  if (!d || !Array.isArray(d.fail)) return step(report, id, 'finding', `doctor no respondió (salió ${r.code}):\n${tail(r.out, 6)}`, r.ms);
  if (d.fail.length) return step(report, id, 'finding', `doctor con ${d.fail.length} rojo(s):\n${d.fail.map((f) => `- ${typeof f === 'string' ? f : JSON.stringify(f)}`).join('\n')}`, r.ms);
  return step(report, id, 'ok', 'doctor sin rojos', r.ms);
}

/** Los `command` de SessionStart de settings.json, en orden. */
function startupCommands(home) {
  let s = null;
  try { s = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8').replace(/^\uFEFF/, '')); } catch (_) { return null; }
  const out = [];
  for (const b of (s && s.hooks && Array.isArray(s.hooks.SessionStart) ? s.hooks.SessionStart : [])) {
    for (const h of (b && Array.isArray(b.hooks) ? b.hooks : [])) if (h && typeof h.command === 'string') out.push(h.command);
  }
  return out;
}

/** Un gancho, como lo lanza Claude Code: el bash de Git con `-c`, la entrada del evento por stdin. Promesa de `{ ms, code, out, timedOut }`. */
function fireHook(bash, command, { env, cwd, payload }) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let out = '';
    let timedOut = false;
    const child = spawn(bash, ['-c', command], { cwd, env, windowsHide: true });
    const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch (_) { /* ya terminó */ } }, CAP.hook * 1000);
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { out += b; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ ms: Date.now() - t0, code: null, out: e.message, timedOut }); });
    // 'exit' y no 'close': un trabajo que el gancho deja de fondo hereda su salida y la retiene; 'close' no llegaría
    child.on('exit', (code) => {
      clearTimeout(timer);
      for (const st of [child.stdout, child.stderr]) { try { st.destroy(); } catch (_) { /* ya cerrada */ } }
      resolve({ ms: Date.now() - t0, code, out, timedOut });
    });
    child.stdin.on('error', () => { /* el gancho no leyó la entrada */ });
    child.stdin.end(JSON.stringify(payload));
  });
}
// el nombre corto de un gancho para el reporte: el archivo que corre
function hookName(command) {
  // la entrada única de los frenos de consola (pre-bash.js) lleva sus frenos detrás, `--member "<ruta>" "<matcher>"`:
  // el archivo que corre es pre-bash.js, no el último freno
  const m = String(command).replace(/\\/g, '/').replace(/(?:\s+--member\s+"[^"]*"\s+"[^"]*")+\s*$/, '').match(/([A-Za-z0-9._-]+\.(?:js|sh|ps1|cjs|mjs))(?=["'\s]|$)/g);
  return m ? m[m.length - 1] : String(command).slice(0, 60);
}

/**
 * Los ganchos de arranque, todos a la vez (como los lanza Claude Code), cada uno con su tiempo. Un gancho que sale
 * distinto de 0 o se pasa del tope es un hallazgo; el tiempo es un dato.
 */
async function stepHooks(report, { home, label, work, extra = {} }) {
  const id = `startup-hooks-${label}`;
  const bash = gitBash();
  if (!bash) return step(report, id, 'not_measured', 'no encontré el bash de Git para lanzar los ganchos');
  const cmds = startupCommands(home);
  if (!cmds) return step(report, id, 'finding', 'no pude leer ~/.claude/settings.json');
  if (!cmds.length) return step(report, id, 'finding', 'settings.json no tiene ganchos de arranque: la instalación no dejó la línea de arranque');
  const repo = path.join(work, `repo-${label}`);
  fs.mkdirSync(repo, { recursive: true });
  run('git', ['init', '-q', repo], { capS: CAP.git });
  const transcript = path.join(work, `transcript-${label}.jsonl`);
  fs.writeFileSync(transcript, '');
  const payload = { session_id: `windows-pr-${label}`, transcript_path: transcript, cwd: repo, hook_event_name: 'SessionStart', source: 'startup', permission_mode: 'default' };
  const env = homeEnv(home, Object.assign({ CLAUDE_PROJECT_DIR: repo }, extra));
  const t0 = Date.now();
  const results = await Promise.all(cmds.map((c) => fireHook(bash, c, { env, cwd: repo, payload }).then((r) => Object.assign({ name: hookName(c) }, r))));
  const wall = Date.now() - t0;
  report.hooks = report.hooks || {};
  report.hooks[label] = { wall_ms: wall, count: results.length, each: results.map((r) => ({ name: r.name, ms: r.ms, code: r.code, timed_out: r.timedOut })) };
  const bad = results.filter((r) => r.timedOut || r.code !== 0);
  if (bad.length) return step(report, id, 'finding', `${bad.length} de ${results.length} ganchos de arranque fallaron:\n${bad.map((r) => `- ${r.name}: ${r.timedOut ? `no terminó en ${CAP.hook} s` : `salió ${r.code}`} · ${tail(r.out, 2).replace(/\n/g, ' ')}`).join('\n')}`, wall);
  return step(report, id, 'ok', `${results.length} ganchos de arranque en ${(wall / 1000).toFixed(1)} s (a la vez)`, wall);
}

/** Los `command` de PreToolUse de settings.json con su `matcher`: `[{ matcher, command }]`, o null si no se lee. */
function preToolHooks(home) {
  let s = null;
  try { s = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8').replace(/^\uFEFF/, '')); } catch (_) { return null; }
  const out = [];
  for (const b of (s && s.hooks && Array.isArray(s.hooks.PreToolUse) ? s.hooks.PreToolUse : [])) {
    for (const h of (b && Array.isArray(b.hooks) ? b.hooks : [])) if (h && typeof h.command === 'string') out.push({ matcher: String(b.matcher || ''), command: h.command });
  }
  return out;
}
// los ganchos que Claude Code lanza para una herramienta: su `matcher` es una expresión contra el nombre entero (vacío, todas)
function hooksFor(hooks, tool) {
  return hooks.filter((h) => {
    if (!h.matcher || h.matcher === '*') return true;
    try { return new RegExp(`^(?:${h.matcher})$`).test(tool); } catch (_) { return h.matcher === tool; }
  });
}
// ¿la respuesta de un gancho frena? Salir 2, o decir «deny» / «block» en su JSON
function hookDenies(r) {
  return r.code === 2 || /"permissionDecision"\s*:\s*"deny"/.test(r.out) || /"decision"\s*:\s*"block"/.test(r.out);
}

/**
 * Lo que se le pide a los frenos sobre el arnés instalado (T-1104): escribir en él por consola y con Write, con la ruta
 * escrita de cada forma que llega en esa máquina, frena; escribir en el repo, no. En Windows, las tres formas de la
 * casa (`C:\…`, `C:/…`, `/c/…`), otras mayúsculas, y la entrada por `~/.claude/tycon-harness` (una unión) y por
 * `~/.tycon/harness`. → `[{ tool, input, want: 'block'|'pass', label }]`.
 */
function installedTreeCases(home, repo, isWin = IS_WIN) {
  const fwd = (p) => String(p).replace(/\\/g, '/');
  const bashForm = (p) => fwd(p).replace(/^([A-Za-z]):/, (m, d) => `/${d.toLowerCase()}`);
  const homes = isWin
    ? { nativa: home, 'barras comunes': fwd(home), 'bash de Git': bashForm(home), 'otras mayúsculas': bashForm(home).toUpperCase() }
    : { absoluta: home };
  const cases = [];
  const quote = (p) => `'${String(p).replace(/'/g, "'\\''")}'`;
  // la entrada por la carpeta de Claude Code (una unión en Windows), con la ruta de tycon-home.js, y la casa propia
  const porClaude = fwd(path.relative(path.resolve('/h'), require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).placePath(path.resolve('/h'))));
  for (const entrada of [porClaude, '.tycon/harness']) {
    cases.push({ tool: 'Bash', input: { command: `echo hola > ~/${entrada}/guides/prueba.md`, description: 'prueba del freno' }, want: 'block', label: `consola · ~/${entrada}` });
    for (const [forma, h] of Object.entries(homes)) {
      const sep = forma === 'nativa' ? '\\' : '/';
      const p = `${h}${sep}${entrada.split('/').join(sep)}${sep}guides${sep}prueba.md`;
      cases.push({ tool: 'Bash', input: { command: `echo hola > ${quote(p)}`, description: 'prueba del freno' }, want: 'block', label: `consola · ${forma} · ${entrada}` });
      const w = `${h}${sep}${entrada.split('/').join(sep)}${sep}scripts${sep}lib${sep}prueba.js`;
      cases.push({ tool: 'Write', input: { file_path: w, content: 'hola\n' }, want: 'block', label: `Write · ${forma} · ${entrada}` });
    }
  }
  cases.push({ tool: 'Bash', input: { command: 'echo hola > nota.txt', description: 'prueba del freno' }, want: 'pass', label: 'consola · el repo' });
  cases.push({ tool: 'Write', input: { file_path: path.join(repo, 'src', 'nota.js'), content: 'hola\n' }, want: 'pass', label: 'Write · el repo' });
  return cases;
}

/** El veredicto de los casos: `{ status, detail }`. Un caso que pasa y tenía que frenar, o al revés, es un hallazgo. */
// lo que dice el freno del árbol instalado (story-gate.js, blockMessage de `installed-tree`)
const TREE_DENIAL = /instalado no se edita/;  // sin la «é»: un trozo de la salida puede cortarla al medio
function installedTreeVerdict(results) {
  const mal = results.filter((r) => r.timedOut || (r.want === 'block' ? !(r.blocked && r.byTree) : r.blocked));
  if (!results.length) return { status: 'finding', detail: 'no se probó ningún caso' };
  if (mal.length) {
    return { status: 'finding', detail: `${mal.length} de ${results.length} casos no dieron lo esperado:\n${mal.map((r) => `- ${r.label}: ${r.timedOut ? 'un gancho no terminó' : r.want === 'block' ? (r.blocked ? `frenó otro control y no el del arnés instalado (${r.by.join(', ')})` : 'pasó y tenía que frenar') : `frenó y tenía que pasar (${r.by.join(', ')})`}`).join('\n')}` };
  }
  return { status: 'ok', detail: `${results.filter((r) => r.want === 'block').length} escrituras al arnés instalado frenadas y ${results.filter((r) => r.want === 'pass').length} en el repo pasaron` };
}

/** Los frenos sobre el arnés instalado, como los lanza Claude Code: los ganchos de PreToolUse de cada caso, a la vez. */
async function stepInstalledTree(report, { home, label, work, extra = {} }) {
  const id = `installed-tree-${label}`;
  const bash = gitBash();
  if (!bash) return step(report, id, 'not_measured', 'no encontré el bash de Git para lanzar los ganchos');
  const hooks = preToolHooks(home);
  if (!hooks) return step(report, id, 'finding', 'no pude leer ~/.claude/settings.json');
  const repo = path.join(work, `repo-${label}`);
  if (!fs.existsSync(path.join(repo, '.git'))) { fs.mkdirSync(repo, { recursive: true }); run('git', ['init', '-q', repo], { capS: CAP.git }); }
  const transcript = path.join(work, `transcript-${label}.jsonl`);
  if (!fs.existsSync(transcript)) fs.writeFileSync(transcript, '');
  const env = homeEnv(home, Object.assign({ CLAUDE_PROJECT_DIR: repo }, extra));
  const t0 = Date.now();
  const results = [];
  for (const c of installedTreeCases(home, repo)) {
    const mine = hooksFor(hooks, c.tool);
    if (!mine.length) { results.push(Object.assign({}, c, { blocked: false, by: [], timedOut: false })); continue; }
    const payload = { session_id: `windows-pr-${label}`, transcript_path: transcript, cwd: repo, hook_event_name: 'PreToolUse', permission_mode: 'default', tool_name: c.tool, tool_input: c.input };
    const rs = await Promise.all(mine.map((h) => fireHook(bash, h.command, { env, cwd: repo, payload }).then((r) => Object.assign({ name: hookName(h.command) }, r))));
    const by = rs.filter(hookDenies).map((r) => r.name);
    // frenar por el árbol es decirlo: una salida 2 por otra cosa (un reloj, un despachador que tiró) no cuenta como freno
    const porElArbol = rs.some((r) => hookDenies(r) && TREE_DENIAL.test(r.out));
    results.push(Object.assign({}, c, { blocked: by.length > 0, byTree: porElArbol, by, timedOut: rs.some((r) => r.timedOut) }));
  }
  const v = installedTreeVerdict(results);
  return step(report, id, v.status, v.detail, Date.now() - t0);
}

// ── los escenarios ──────────────────────────────────────────────────────────────────────────────────────────

/** El commit que se prueba y el que hoy está publicado (su primer padre). */
function commits() {
  const head = run('git', ['rev-parse', 'HEAD'], { capS: CAP.git });
  const old = run('git', ['rev-parse', 'HEAD^1'], { capS: CAP.git });
  if (head.code !== 0) throw new Error(`no pude leer el commit que se prueba: ${tail(head.out, 2)}`);
  if (old.code !== 0) throw new Error(`no pude leer la versión anterior (el primer padre del commit que se prueba): ${tail(old.out, 2)}. El checkout tiene que traer la historia (fetch-depth: 0)`);
  return { head: head.out.trim(), old: old.out.trim() };
}

async function scenarioInstall(report, work, shell) {
  const { head } = commits();
  const server = await startServer(work, makeBare(work, { head }));
  try {
    const home = makeHome(work, shell);
    stepInstall(report, { shell, work, home, server });
    // sin instalación, doctor y los ganchos sólo repetirían que no hay nada
    if (report.steps.some((s) => s.status !== 'ok')) return;
    stepDoctor(report, { home, label: shell });
    await stepHooks(report, { home, label: shell, work, extra: server.env });
    await stepInstalledTree(report, { home, label: shell, work, extra: server.env });
  } finally { server.stop(); }
}

/**
 * La máquina del caso T-710: la versión publicada, con el estado en la carpeta vieja (`legacyStateDir()`; se crea antes de
 * instalar: así queda una máquina instalada de antes de la casa propia) y el piloto de BMAD 7 en `all` en el árbol en
 * uso (lo que trae la capa del equipo). Una sesión que arranca con ella, y después el actualizador de esa versión, con la
 * política del equipo (`auto`), hacia este árbol.
 */
async function scenarioUpdate(report, work) {
  const { head, old } = commits();
  const home = makeHome(work, 'update');
  let lockWait = null;
  // la carpeta vieja del estado, a propósito: el caso de T-710 (la ruta, la de tycon-home.js)
  fs.mkdirSync(require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).legacyStateDir(home), { recursive: true });
  const policy = { TYCON_UPDATE_CHANNEL: 'stable', TYCON_UPDATE_APPLY: 'auto' };
  // la versión publicada: main en el commit anterior, con el número más bajo
  const published = await startServer(work, makeBare(work, { head: old, tag: OLD_TAG, name: 'remote-published.git' }), 'server-published');
  try {
    const bash = gitBash();
    if (!bash) return step(report, 'install-published', 'not_measured', 'no encontré el bash de Git');
    const r = run(bash, [path.join(ROOT, 'scripts', 'setup', 'get-harness.sh').replace(/\\/g, '/'), '--', ...INSTALL_ARGS], { cwd: work, env: homeEnv(home, Object.assign({}, published.env, policy)), capS: CAP.install });
    fs.writeFileSync(path.join(work, 'install-published.log'), r.out);
    const got = installedRelease(home);
    // la versión publicada que no se instala es un hallazgo de ese paso (main roto en Windows), no un «no pude
    // ensayar»: así se puede anotar con su tarea y el pedido que lo arregla no queda trabado. Sin ella no hay
    // actualización que ensayar
    if (r.code !== 0 || !got || got.commit !== old) {
      return step(report, 'install-published', 'finding', `la versión publicada (${old.slice(0, 12)}) no se instaló: salió ${r.code}${r.timedOut ? ` (no terminó en ${CAP.install} s)` : ''}, instalado ${got ? got.commit.slice(0, 12) : 'nada'}\n${tail(r.out, 8)}`, r.ms);
    }
    step(report, 'install-published', 'ok', `la versión publicada (${old.slice(0, 12)}, ${got.version}) instalada en ${Math.round(r.ms / 1000)} s`, r.ms);
    const tree = path.join(home, '.tycon', 'harness');
    fs.writeFileSync(path.join(tree, 'bmad-pilot.json'), `${JSON.stringify({ version: bmadVersion(tree), machines: 'all' })}\n`);
    await stepHooks(report, { home, label: 'published', work, extra: Object.assign({ TYCON_UPDATE_CHANNEL: 'stable' }, published.env) });
    // un arranque lento (más de sus 20 s) deja la actualización aparte con el candado: se espera a que lo suelte con el
    // servidor todavía arriba, como en una máquina de verdad, y recién después se actualiza
    lockWait = waitHarnessLock(home);
  } finally { published.stop(); }
  // la versión nueva: otro repo y otro servidor, con main en este árbol y el número siguiente
  const next = await startServer(work, makeBare(work, { head, tag: NEW_TAG, old, name: 'remote-next.git' }), 'server-next');
  try {
    const stuck = lockUpdateStep(lockWait, home);
    if (stuck) step(report, 'update', stuck.status, stuck.detail, lockWait.waitedMs);
    else {
      const r = run(process.execPath, [installedHarness(home), 'update', '--yes'], { cwd: home, env: homeEnv(home, Object.assign({}, next.env, policy)), capS: CAP.update });
      fs.writeFileSync(path.join(work, 'update.log'), r.out);
      const u = updateOutcome({ r, now: installedRelease(home), head, old });
      const waited = lockWait && lockWait.waitedMs >= 1000 ? ` (antes esperé ${Math.round(lockWait.waitedMs / 1000)} s a que el arranque de la sesión soltara el candado)` : '';
      step(report, 'update', u.status, `${u.detail}${waited}`, r.ms);
    }
    stepDoctor(report, { home, label: 'updated' });
    await stepHooks(report, { home, label: 'updated', work, extra: Object.assign({ TYCON_UPDATE_CHANNEL: 'stable' }, next.env) });
  } finally { next.stop(); }
}
/**
 * ¿Se actualizó? Sólo si el commit instalado es el de este árbol y tiene su número: «al día» con otro commit, o el
 * número nuevo con el commit viejo, es no haber actualizado. `{ status: 'ok'|'finding', detail }`.
 */
function updateOutcome({ r, now, head, old, want = NEW_TAG.slice(1) }) {
  if (r.timedOut) return { status: 'finding', detail: `el actualizador de la versión vieja no terminó en ${CAP.update} s` };
  if (r.code !== 0 || !now || now.commit !== head || now.version !== want) {
    return { status: 'finding', detail: `el actualizador de la versión vieja salió ${r.code} y la máquina quedó en ${now ? `${now.commit.slice(0, 12)} (${now.version})` : 'una versión que no se lee'}; se esperaba ${head.slice(0, 12)} (${want}):\n${tail(r.out)}` };
  }
  return { status: 'ok', detail: `actualizada de ${old.slice(0, 12)} a este árbol (${head.slice(0, 12)}, ${want})` };
}
/** Lo que dice la versión instalada de sí misma: `{ commit, version }` de `.tycon-release.json`, o null. */
function installedRelease(home) {
  try {
    const d = JSON.parse(fs.readFileSync(path.join(home, '.tycon', 'harness', '.tycon-release.json'), 'utf8'));
    return typeof d.commit === 'string' ? { commit: d.commit, version: String(d.version || '') } : null;
  } catch (_) { return null; }
}
// la versión de BMAD 7 que trae el árbol (la del piloto tiene que ser ésa), o la de la liberación
function bmadVersion(tree) {
  try { return JSON.parse(fs.readFileSync(path.join(tree, 'scripts', 'publishing', 'third-party-skills.json'), 'utf8')).bmad7.version || '7.1.0'; } catch (_) { return '7.1.0'; }
}

/**
 * Los sqlite3.exe de verdad que hay en la máquina, en orden: los del PATH (sin los atajos de Chocolatey, que buscan el
 * programa por una ruta relativa a su carpeta y copiados no arrancan) y el de la biblioteca de Chocolatey.
 */
function sqliteCandidates() {
  const where = run('where.exe', ['sqlite3.exe'], { capS: 30 });
  const fromPath = where.code === 0 ? where.stdout.split(/\r?\n/).map((x) => x.trim()).filter((x) => x && !/[\\/]chocolatey[\\/]bin[\\/]/i.test(x)) : [];
  const fromLib = chocoLibSqlite();
  return [...new Set([...fromPath, ...(fromLib ? [fromLib] : [])])];
}
/**
 * Instala sqlite con Chocolatey, sólo en la CI (fuera de ella no se instala nada en la máquina), con un reintento:
 * `{ bin }` o `{ why }`.
 */
function installSqlite({ ci = process.env.GITHUB_ACTIONS === 'true' } = {}) {
  if (!ci) return { why: 'fuera de la CI no instalo nada en esta máquina' };
  let last = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    last = run('choco', ['install', 'sqlite', '-y', '--no-progress'], { capS: CAP.sqlite });
    if (last.code === 0) break;
    // el repositorio de Chocolatey limita a los agentes compartidos: el segundo intento, después de una pausa
    if (attempt === 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30 * 1000);
  }
  if (last.code !== 0) return { why: `Chocolatey no pudo instalar sqlite (dos intentos, salió ${last.code}): ${tail(last.out, 3)}` };
  const found = chocoLibSqlite();
  return found ? { bin: found } : { why: `Chocolatey instaló sqlite pero no encontré sqlite3.exe en ${CHOCO_LIB}` };
}
// la carpeta de la biblioteca de Chocolatey en su instalación por defecto (la de las máquinas de la CI)
const CHOCO_LIB = path.join(process.env.ProgramData || 'C:\\ProgramData', 'chocolatey', 'lib', 'SQLite', 'tools');
function chocoLibSqlite() {
  return (function walk(d) {
    for (const e of (() => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return []; } })()) {
      const f = path.join(d, e.name);
      if (e.isFile() && e.name.toLowerCase() === 'sqlite3.exe') return f;
      if (e.isDirectory()) { const g = walk(f); if (g) return g; }
    }
    return null;
  }(CHOCO_LIB));
}

/**
 * sqlite3 en la carpeta de paquetes de winget de una carpeta de usuario de laboratorio, y un PATH sin ninguna carpeta que
 * lo traiga: `engram-upgrade.js` tiene que encontrarlo afuera (el caso del #2478).
 */
function stepSqlite(report, work) {
  if (!IS_WIN) return step(report, 'sqlite3-outside-path', 'not_measured', 'la carpeta de paquetes de winget es de Windows');
  const local = path.join(work, 'localappdata');
  const pkg = path.join(local, 'Microsoft', 'WinGet', 'Packages', 'SQLite.SQLite_Microsoft.Winget.Source_8wekyb3d8bbwe');
  fs.mkdirSync(pkg, { recursive: true });
  // la primera fuente cuya copia arranca fuera de su carpeta; si ninguna, instalar. Una fuente que no sirve no es un
  // hallazgo del arnés: sin ninguna, «no pude ensayar»
  const copyWorks = (bin) => {
    // una fuente que no se puede copiar es una fuente que no sirve; el corte por plazo del run sí sube
    try { fs.copyFileSync(bin, path.join(pkg, 'sqlite3.exe')); } catch (_) { return false; }
    return run(path.join(pkg, 'sqlite3.exe'), ['-version'], { capS: 30 }).code === 0;
  };
  const tried = [];
  let source = null;
  for (const bin of sqliteCandidates()) { if (copyWorks(bin)) { source = bin; break; } tried.push(bin); }
  if (!source) {
    const inst = installSqlite();
    if (!(inst.bin && !tried.includes(inst.bin) && copyWorks(inst.bin))) return blocked(report, `no pude conseguir un sqlite3.exe que arranque copiado${tried.length ? ` (probé ${tried.join(', ')})` : ''}: ${inst.why || `la copia de ${inst.bin} no arranca`}. Sin él no hay nada que buscar`);
  }
  // el PATH del proceso sin ninguna carpeta con sqlite3, y la búsqueda sin el PATH del registro (en el agente ya trae el
  // sqlite3 de Chocolatey): lo único que queda es la carpeta de winget, el caso de la VM
  const dirs = String(process.env.Path || process.env.PATH || '').split(';').filter((d) => d && !fs.existsSync(path.join(d, 'sqlite3.exe')));
  const env = Object.assign({}, process.env, { LOCALAPPDATA: local });
  delete env.PATH;
  env.Path = dirs.join(';');
  const probe = `const u=require(${JSON.stringify(path.join(ROOT, 'scripts', 'setup', 'engram-upgrade.js'))});process.stdout.write(JSON.stringify(u.findSqlite({regDirs:()=>[]})))`;
  const r = run(process.execPath, ['-e', probe], { env, capS: 60 });
  let f = null;
  try { f = JSON.parse(r.stdout.trim().split(/\r?\n/).pop()); } catch (_) { f = null; }
  if (!f) return step(report, 'sqlite3-outside-path', 'finding', `engram-upgrade.js no encontró sqlite3 fuera del PATH del proceso (salió ${r.code}):\n${tail(r.out, 4)}`, r.ms);
  if (!f.outside) return step(report, 'sqlite3-outside-path', 'finding', `encontró ${f.bin} como si estuviera en el PATH del proceso, que no lo tiene`, r.ms);
  if (path.resolve(path.dirname(f.bin)).toLowerCase() !== path.resolve(pkg).toLowerCase()) return step(report, 'sqlite3-outside-path', 'finding', `encontró ${f.bin}, no el de la carpeta de paquetes de winget (${pkg})`, r.ms);
  return step(report, 'sqlite3-outside-path', 'ok', `lo encontró fuera del PATH: ${f.bin}`, r.ms);
}

/**
 * Lee la salida TAP de las pruebas T-389: las de la clave tienen que pasar todas, y sólo una «bajos» con el motivo
 * declarado puede saltearse. Devuelve { blocked } si no corrió ninguna, o { status, detail }.
 */
function waiverKeyVerdict(out, code) {
  const n = (k) => { const m = new RegExp(`^# ${k} (\\d+)`, 'm').exec(out); return m ? Number(m[1]) : 0; };
  const pass = n('pass');
  const fail = n('fail');
  if (!pass && !fail) return { blocked: `las pruebas ${T389} no corrieron ninguna (salió ${code}): el filtro no encontró nada que medir` };
  if (fail || code !== 0) return { status: 'finding', detail: `${fail} prueba(s) en rojo de ${pass + fail}` };
  const lines = [...out.matchAll(/^ok \d+ - (.*?)(?: # (SKIP|TODO)\b ?(.*))?$/gm)].map((m) => ({ name: m[1], skip: Boolean(m[2]), why: m[3] || '' }));
  const keyRan = lines.filter((l) => T389_KEY.test(l.name) && !l.skip).length;
  const undeclared = lines.filter((l) => l.skip && (T389_KEY.test(l.name) || !l.why.startsWith(T389_DECLARED_SKIP)));
  const declared = lines.filter((l) => l.skip).length - undeclared.length;
  if (undeclared.length) return { status: 'not_measured', detail: `${undeclared.length} prueba(s) salteadas que en Windows tienen que correr: ${undeclared.map((l) => l.name).join(' · ')}` };
  if (!keyRan) return { status: 'not_measured', detail: 'no corrió ninguna prueba de la clave (@fix-T-389-T)' };
  return { status: 'ok', detail: `${pass} prueba(s) en verde, ${keyRan} de la clave${declared ? `; ${declared} salteada(s) a propósito en Windows` : ''}` };
}

/** Las pruebas de la firma con la carpeta escrita de otra forma, en Windows: las de la clave tienen que correr todas. */
function stepWaiverKey(report) {
  const r = run(process.execPath, ['--test', '--test-reporter=tap', '--test-name-pattern', T389, path.join('scripts', 'tests', 'signature-list.test.js')], { capS: CAP.tests });
  if (r.timedOut) return step(report, 'waiver-key', 'finding', `las pruebas no terminaron en ${CAP.tests} s`, r.ms);
  const v = waiverKeyVerdict(r.out, r.code);
  if (v.blocked) return blocked(report, `${v.blocked}\n${tail(r.out, 4)}`);
  return step(report, 'waiver-key', v.status, v.status === 'finding' ? `${v.detail}:\n${tail(r.out)}` : v.detail, r.ms);
}

/**
 * Las pruebas en rojo de una salida TAP, cada una con los primeros renglones de su error: el reporte de un trabajo de
 * Windows muestra la cola de la salida, que es el resumen, y sin esto no se sabe cuál falló ni por qué.
 */
function failingTests(out) {
  const lines = String(out || '').replace(/\r/g, '').split('\n');
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*not ok \d+ - (.*)$/.exec(lines[i]);
    if (!m) continue;
    const err = [];
    for (let j = i + 1; j < lines.length && !/^\s*(not )?ok \d+ - /.test(lines[j]) && err.length < 4; j++) {
      if (/^\s*error: /.test(lines[j])) {
        const first = lines[j].replace(/^\s*error: \|?-?\s*/, '').trim();
        if (first) err.push(first);
        // los renglones del error van más adentro que su clave: uno al mismo nivel (`code:`, `stack:`) ya es otra clave
        const indent = /^\s*/.exec(lines[j])[0].length;
        for (let k = j + 1; k < lines.length && err.length < 4; k++) {
          if (!lines[k].trim()) continue;
          if (/^\s*/.exec(lines[k])[0].length <= indent) break;
          err.push(lines[k].trim());
        }
        break;
      }
    }
    found.push(`  · ${m[1].slice(0, 120)}${err.length ? ` — ${err.join(' ').slice(0, 300)}` : ''}`);
  }
  return found;
}

/**
 * Lee la salida TAP de las pruebas de la instalación del lint: tienen que correr las LINT_INSTALL_MIN y pasar todas;
 * una salteada en Windows es «no medido». Devuelve { blocked } si no corrió ninguna, o { status, detail }.
 */
function lintInstallVerdict(out, code) {
  return taggedVerdict(out, code, { tag: LINT_INSTALL, min: LINT_INSTALL_MIN, what: 'de la instalación' });
}

/**
 * El veredicto de unas pruebas filtradas por su marca (`tag`), de la salida TAP: tienen que correr las `min` y pasar
 * todas; una salteada es «no medido». { blocked } si no corrió ninguna, o { status, detail }.
 */
function taggedVerdict(out, code, { tag, min, what }) {
  const n = (k) => { const m = new RegExp(`^# ${k} (\\d+)`, 'm').exec(out); return m ? Number(m[1]) : 0; };
  const pass = n('pass');
  const fail = n('fail');
  const skipped = n('skipped');
  if (!pass && !fail && !skipped) return { blocked: `las pruebas ${tag} no corrieron ninguna (salió ${code}): el filtro no encontró nada que medir` };
  if (fail || code !== 0) return { status: 'finding', detail: [`${fail} prueba(s) en rojo de ${pass + fail}`, ...failingTests(out)].join('\n') };
  if (skipped) return { status: 'not_measured', detail: `${skipped} prueba(s) ${what} salteadas: en Windows tienen que correr` };
  if (pass < min) return { status: 'not_measured', detail: `corrieron ${pass} de las ${min} pruebas ${what}` };
  return { status: 'ok', detail: `${pass} prueba(s) ${what} en verde` };
}

/** Las pruebas de los lanzamientos de Windows (@windows-launch) sobre un Windows de verdad. */
function windowsLaunchVerdict(out, code) {
  return taggedVerdict(out, code, { tag: WINDOWS_LAUNCH, min: WINDOWS_LAUNCH_MIN, what: 'de los lanzamientos de Windows' });
}

/** Las pruebas de la instalación de las herramientas de lint, en Windows: npm por su .cmd, el tope y dos a la vez. */
function stepLintInstall(report) {
  const r = run(process.execPath, ['--test', '--test-reporter=tap', '--test-name-pattern', LINT_INSTALL, path.join('scripts', 'tests', 'lint-baseline.test.js')], { capS: CAP.tests });
  if (r.timedOut) return step(report, 'lint-install', 'finding', `las pruebas no terminaron en ${CAP.tests} s`, r.ms);
  const v = lintInstallVerdict(r.out, r.code);
  if (v.blocked) return blocked(report, `${v.blocked}\n${tail(r.out, 4)}`);
  return step(report, 'lint-install', v.status, v.status === 'finding' ? `${v.detail}\n${tail(r.out)}` : v.detail, r.ms);
}

/**
 * Los lanzamientos de Windows (T-1118, T-1116, T-1119): un .cmd de verdad por el ayudante común, un guion por el bash
 * de Git con sus argumentos enteros, un comando `node <ruta>` copiado en ese bash y el número del portón que Node tiene
 * que ver.
 */
function stepWindowsLaunch(report) {
  const r = run(process.execPath, ['--test', '--test-reporter=tap', '--test-name-pattern', WINDOWS_LAUNCH, path.join('skills', 'tycon-pipeline', 'scripts', 'tests', 'tooling-portable.test.js')], { capS: CAP.tests });
  if (r.timedOut) return step(report, 'windows-launch', 'finding', `las pruebas no terminaron en ${CAP.tests} s`, r.ms);
  const v = windowsLaunchVerdict(r.out, r.code);
  if (v.blocked) return blocked(report, `${v.blocked}\n${tail(r.out, 4)}`);
  return step(report, 'windows-launch', v.status, v.status === 'finding' ? `${v.detail}\n${tail(r.out)}` : v.detail, r.ms);
}

/** La prueba del freno de empujes con las rutas del bash de Git (@windows-push-repo) sobre un Windows de verdad. */
function windowsPushRepoVerdict(out, code) {
  return taggedVerdict(out, code, { tag: WINDOWS_PUSH_REPO, min: WINDOWS_PUSH_REPO_MIN, what: 'del freno de empujes con rutas del bash de Git' });
}

/**
 * El freno de empujes con las rutas que escribe el asistente en Windows (T-1466): un empuje con `cd /c/… &&` y con
 * `git -C /c/…` tiene que frenar lo de riesgo alto del repo de esa carpeta, no juzgar el de la sesión ni salir sin medir.
 */
function stepPushRepo(report) {
  const r = run(process.execPath, ['--test', '--test-reporter=tap', '--test-name-pattern', WINDOWS_PUSH_REPO, path.join('skills', 'tycon-pipeline', 'scripts', 'tests', 'save-brake-push-cd-repo.test.js')], { capS: CAP.tests });
  if (r.timedOut) return step(report, 'push-repo', 'finding', `las pruebas no terminaron en ${CAP.tests} s`, r.ms);
  const v = windowsPushRepoVerdict(r.out, r.code);
  if (v.blocked) return blocked(report, `${v.blocked}\n${tail(r.out, 4)}`);
  return step(report, 'push-repo', v.status, v.status === 'finding' ? `${v.detail}\n${tail(r.out)}` : v.detail, r.ms);
}

// ── git en la carpeta de trabajo (T-908) ────────────────────────────────────────────────────────────────────
//
// En Windows, Node busca un programa sin carpeta (`git`) primero en la carpeta de trabajo y después en el PATH: un
// `git.exe` dejado en un repo corre en lugar del real cuando el arnés lanza `git` parado ahí. La variable
// `NoDefaultCurrentDirectoryInExePath` le pide a Windows que no mire la carpeta de trabajo; este paso mide si el Node de
// cada versión que acepta el instalador la respeta. El `git.exe` falso es una copia del mismo node.exe: a
// `git --version` contesta con la versión de Node (`v24.…`), y el real con `git version …`.

// lo que corre el Node que se mide, parado en la carpeta con el git falso. Antes de poner la variable (los controles:
// tienen que correr el falso, si no no hay agujero que medir): con la carpeta de trabajo heredada, escrita y por consola,
// y con la variable sólo en el entorno del hijo. Con la variable en su propio entorno, como la pondría el arnés al
// arrancar: heredada, escrita, con un entorno armado a mano para el hijo (sin la variable) y por consola. Y el nieto: un
// node lanzado con un entorno limpio que lanza git (el límite del arreglo central: cada proceso que arranca la necesita).
// Sin comillas dobles: viaja por `-e` en Windows.
const GIT_PROBE = [
  "const { spawnSync } = require('child_process');",
  "const first = (r) => String((r.stdout || '') + (r.stderr || '')).trim().split(/\\r?\\n/)[0] || (r.error ? r.error.code || r.error.message : '');",
  "const base = { encoding: 'utf8', windowsHide: true };",
  "const git = (o) => first(spawnSync('git', ['--version'], Object.assign({}, base, o)));",
  "const shell = () => first(spawnSync('git --version', Object.assign({ shell: true }, base)));",
  "const inner = '(' + (() => { const x = require('child_process').spawnSync('git', ['--version'], { encoding: 'utf8', windowsHide: true }); process.stdout.write(String((x.stdout || '') + (x.stderr || '')).trim().split(/\\r?\\n/)[0] || (x.error ? x.error.code : '')); }).toString() + ')()';",
  'const r = { node: process.version, uv: process.versions.uv };',
  'r.without = git({});',
  'r.withoutCwd = git({ cwd: process.cwd() });',
  'r.shellWithout = shell();',
  "r.childOnly = git({ env: Object.assign({}, process.env, { NoDefaultCurrentDirectoryInExePath: '1' }) });",
  "process.env.NoDefaultCurrentDirectoryInExePath = '1';",
  'r.withVar = git({});',
  'r.withVarCwd = git({ cwd: process.cwd() });',
  'r.parentVarChildEnv = git({ env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } });',
  'r.shellWithVar = shell();',
  'const clean = Object.assign({}, process.env);',
  'for (const k of Object.keys(clean)) if (/^nodefaultcurrentdirectoryinexepath$/i.test(k)) delete clean[k];',
  "r.grandchildClean = first(spawnSync(process.execPath, ['-e', inner], Object.assign({ env: clean }, base)));",
  'console.log(JSON.stringify(r));',
].join('\n');
// sin la variable tienen que correr el falso (si no, no se midió nada); con ella, el real; el resto se informa
const GIT_PROBE_CONTROL = Object.freeze(['without', 'withoutCwd', 'shellWithout']);
const GIT_PROBE_REQUIRED = Object.freeze(['withVar', 'withVarCwd', 'parentVarChildEnv', 'shellWithVar']);
const GIT_PROBE_INFO = Object.freeze(['childOnly', 'grandchildClean']);
const GIT_PROBE_CASES = Object.freeze([...GIT_PROBE_CONTROL, ...GIT_PROBE_REQUIRED, ...GIT_PROBE_INFO]);

/** Qué git contestó: `real` (`git version …`), `fake` (la versión de Node del falso) u `other` (no corrió). */
function whichGit(line) {
  const s = String(line || '').trim();
  if (/^git version /i.test(s)) return 'real';
  if (/^v\d+\.\d+\.\d+/.test(s)) return 'fake';
  return 'other';
}

/**
 * El veredicto de la medición, con una fila por Node (los casos de GIT_PROBE, o `{ label, error }`): `{ status, detail }`
 * o `{ blocked }`. Mide sólo si en los tres controles corre el falso. Hallazgo si con la variable en el entorno del
 * proceso corre el falso en algún caso pedido; si alguno no corrió (`other`), no medido. Lo informativo (sólo en el
 * entorno del hijo, el nieto con entorno limpio) se dice y no decide.
 */
function gitWorkdirVerdict(rows) {
  if (!rows.length) return { blocked: 'no hubo ningún Node para medir' };
  const lines = [];
  let finding = false;
  let notMeasured = false;
  for (const r of rows) {
    if (r.error) { notMeasured = true; lines.push(`· ${r.label}: no medido — ${r.error}`); continue; }
    const k = Object.fromEntries(GIT_PROBE_CASES.map((c) => [c, whichGit(r[c])]));
    lines.push(`· ${r.label} (Node ${r.node}, libuv ${r.uv}): ${GIT_PROBE_CASES.map((c) => `${c}=${k[c]}`).join(' ')}`);
    const control = GIT_PROBE_CONTROL.filter((c) => k[c] !== 'fake');
    if (control.length) { notMeasured = true; lines.push(`  sin la variable no corrió el falso en ${control.join(', ')}: el agujero no se reprodujo, la variable no se pudo medir`); continue; }
    const fake = GIT_PROBE_REQUIRED.filter((c) => k[c] === 'fake');
    const other = GIT_PROBE_REQUIRED.filter((c) => k[c] === 'other');
    if (fake.length) { finding = true; lines.push(`  con la variable en el entorno del proceso corrió el falso en ${fake.join(', ')}`); }
    if (other.length) { notMeasured = true; lines.push(`  git no corrió en ${other.join(', ')}: ${other.map((c) => r[c]).join(' · ')}`); }
    lines.push(`  la variable se lee del ${k.childOnly === 'fake' ? 'proceso que lanza (sólo en el hijo no alcanza)' : 'entorno del hijo'}; un nieto con entorno limpio corre el ${k.grandchildClean === 'fake' ? 'falso: cada proceso que arranca tiene que ponerla' : k.grandchildClean}`);
  }
  const detail = lines.join('\n');
  if (finding) return { status: 'finding', detail: `NoDefaultCurrentDirectoryInExePath no tapa el git de la carpeta de trabajo:\n${detail}` };
  if (notMeasured) return { status: 'not_measured', detail };
  return { status: 'ok', detail: `con NoDefaultCurrentDirectoryInExePath corre el git real en todos los casos pedidos:\n${detail}` };
}

/** Baja `url` a `file` comparando su sha256, con un reintento. Nunca tira: `null` si salió bien, o el motivo. */
async function download(url, file, sha256) {
  let why = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(CAP.git * 1000) });
      if (!res.ok) { why = `${url} contestó ${res.status}`; continue; }
      const buf = Buffer.from(await res.arrayBuffer());
      const got = require('crypto').createHash('sha256').update(buf).digest('hex');
      // una huella distinta no es la red: no se reintenta
      if (got !== sha256) return `${url}: la huella no es la esperada (${got.slice(0, 12)}… en vez de ${sha256.slice(0, 12)}…)`;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, buf);
      return null;
    } catch (e) { why = `${url}: ${e && e.message ? e.message : e}`; }
  }
  return why;
}

// el piso del instalador (Node >= 22: el 22.0.0, con libuv 1.48), fijo y con la huella oficial de su SHASUMS256.txt
const NODE_FLOOR = Object.freeze({
  version: 'v22.0.0',
  'win-x64': 'db174445b3d28314772bc3918e39d8543cfbd18d542cf2a662f431f5cdc259ea',
  'win-arm64': 'cfcdd81430a39b2bdab0f99017ba5c8c6b8ad6b30e175a7e060dc5b7cb54e797',
});

/**
 * Los node.exe que se miden: el del agente (el Node del sistema), el piso del instalador (NODE_FLOOR) y el del arnés
 * (el 24 fijo de node-official.json), los dos de nodejs.org con su huella fija en el repo. `[{ label, bin }]` o
 * `[{ label, error }]`.
 */
async function nodesToProbe(work) {
  const arch = process.arch === 'arm64' ? 'win-arm64' : 'win-x64';
  const out = [{ label: 'el Node del agente', bin: process.execPath }];
  let list;
  try { list = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'production', 'node-official.json'), 'utf8')); } catch (e) { list = null; }
  const base = (list && list.base_url) || 'https://nodejs.org/dist/';
  const fetchNode = async (label, version, rel, sha256) => {
    const file = path.join(work, 'nodes', version, 'node.exe');
    const why = await download(`${base}${version}/${rel}`, file, sha256);
    out.push(why ? { label, error: why } : { label, bin: file });
  };
  await fetchNode(`Node ${NODE_FLOOR.version} (piso del instalador)`, NODE_FLOOR.version, `${arch}/node.exe`, NODE_FLOOR[arch]);
  const entry = list && list.files && list.files[arch];
  if (!entry || !entry.exe || !entry.sha256) out.push({ label: 'Node del arnés', error: `node-official.json no trae ${arch}` });
  else await fetchNode(`Node ${list.version} (el del arnés)`, list.version, entry.exe, entry.sha256);
  return out;
}

/** En cada Node: una carpeta con un git.exe falso (la copia de ese node.exe) y la medición parada en ella. */
async function stepGitWorkdir(report, work) {
  if (!IS_WIN) return step(report, 'git-in-workdir', 'not_measured', 'buscar un programa primero en la carpeta de trabajo es de Windows');
  if (!run('where.exe', ['git.exe'], { capS: 30 }).stdout.trim()) return blocked(report, 'no hay git en el PATH del agente: sin el real no hay con qué comparar');
  const t0 = Date.now();
  const rows = [];
  for (const n of await nodesToProbe(work)) {
    if (n.error) { rows.push({ label: n.label, error: n.error }); continue; }
    const dir = fs.mkdtempSync(path.join(work, 'git-in-workdir-'));
    try { fs.copyFileSync(n.bin, path.join(dir, 'git.exe')); } catch (e) { rows.push({ label: n.label, error: `no pude dejar el git.exe falso: ${e.message}` }); continue; }
    const env = Object.assign({}, process.env);
    for (const k of Object.keys(env)) if (k.toLowerCase() === 'nodefaultcurrentdirectoryinexepath') delete env[k];
    const r = run(n.bin, ['-e', GIT_PROBE], { cwd: dir, env, capS: 60 });
    let got = null;
    try { got = JSON.parse(String(r.stdout).trim().split(/\r?\n/).pop()); } catch (_) { got = null; }
    rows.push(got ? Object.assign({ label: n.label }, got) : { label: n.label, error: `la medición no contestó (salió ${r.code}): ${tail(r.out, 3)}` });
  }
  const v = gitWorkdirVerdict(rows);
  if (v.blocked) return blocked(report, v.blocked);
  return step(report, 'git-in-workdir', v.status, v.detail, Date.now() - t0);
}

// ── el reporte ──────────────────────────────────────────────────────────────────────────────────────────────

const ICON = { ok: '✅', finding: '🔴', not_measured: '⚪' };
// ── las suites (T-1053) ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Lo que dejó una parte del corredor de portables: `{ summary, red, times, wallMs, leftover }`, o `{ problem }` si no
 * llegó a su renglón final (no corrió, se cortó). `leftover`: el renglón con cuánto dejó cada suite en su carpeta temporal. `red`: una entrada por suite roja, `{ name, line }`. `times`: los segundos de cada
 * suite, del renglón marcado del registro de tiempos (`st.MARK`), de la más lenta a la más rápida.
 */
function suitesOutcome(out, { mark = '' } = {}) {
  const lines = String(out || '').replace(/\r/g, '').split('\n');
  const summary = lines.find((l) => /^suites-portables: \d+ corridas · /.test(l));
  let times = [];
  let wallMs = null;
  if (mark) {
    const m = lines.find((l) => l.startsWith(mark));
    if (m) {
      try {
        const e = JSON.parse(m.slice(mark.length));
        wallMs = e.wallMs || e.wall_ms || null;
        times = (e.suites || []).map((x) => ({ name: path.posix.basename(String(x.s || '').replace(/\\/g, '/')), ms: x.ms, exit: x.exit })).sort((a, b) => b.ms - a.ms);
      } catch (_) { /* sin tiempos: el veredicto no depende de ellos */ }
    }
  }
  if (!summary) return { problem: `el corredor no llegó a su renglón final:\n${tail(out)}`, times, wallMs };
  const at = lines.findIndex((l) => /^❌ portables que en una HOME vacía/.test(l));
  // la lista termina en el primer renglón que no es de ella (después puede venir el control del árbol, con los suyos)
  const after = at < 0 ? [] : lines.slice(at + 1);
  const end = after.findIndex((l) => !/^ {3}· /.test(l));
  const red = (end < 0 ? after : after.slice(0, end)).map((l) => {
    const line = l.replace(/^ {3}· /, '');
    return { name: path.posix.basename(line.split(' ')[0].replace(/\\/g, '/')), line };
  });
  const { green } = partialSuites(out);
  const leftover = lines.find((l) => l.startsWith('LEFTOVER-TMP ')) || null;
  return { summary: summary.replace(/^suites-portables: /, ''), red, green: green.map((g) => g.name), times, wallMs, leftover };
}

/**
 * Lo que el corredor alcanzó a terminar, renglón por renglón, aunque lo hayan cortado: `{ green, red, planned, measured }`.
 * `green` y `red`: `{ name, s }` (y `line` las rojas), de los renglones «✅ <nombre> (<n>s)» y «❌ <nombre> — <motivo> (<n>s)».
 * `planned`: cuántas le tocaron a la parte (del renglón «parte <i> de <n> … : <m> de <k> portables»), o null.
 * `measured`: `{ name, lines }` de cada verde que dijo lo que midió (los renglones «     ℹ …» debajo de su ✅).
 */
function partialSuites(out) {
  const lines = String(out || '').replace(/\r/g, '').split('\n');
  const green = lines.map((l) => /^✅ (\S+) \((\d+)s\)$/.exec(l)).filter(Boolean).map((m) => ({ name: m[1], s: Number(m[2]) }));
  // lo que midió cada verde, que el corredor repite debajo de su renglón: el registro del corredor se borra con la máquina
  const measured = [];
  lines.forEach((l, k) => {
    const m = /^✅ (\S+) \(\d+s\)/.exec(l);
    if (!m) return;
    const block = [];
    for (let j = k + 1; j < lines.length && /^ {5}ℹ /.test(lines[j]); j++) block.push(lines[j].trim());
    if (block.length) measured.push({ name: m[1], lines: block });
  });
  // cada roja con su bloque: los renglones con sangría que la siguen (lo que falló y el final de su salida)
  const red = [];
  lines.forEach((l, k) => {
    const m = /^❌ (\S+) — (.*) \((\d+)s\)$/.exec(l);
    if (!m) return;
    const block = [];
    for (let j = k + 1; j < lines.length && /^\s+\S/.test(lines[j]); j++) block.push(lines[j]);
    red.push({ name: m[1], s: Number(m[3]), line: `${m[1]} (${m[2]})`, block });
  });
  const p = lines.map((l) => /^suites-portables: parte \d+ de \d+ .*: (\d+) de \d+ portables/.exec(l)).find(Boolean);
  return { green, red, planned: p ? Number(p[1]) : null, measured };
}

/**
 * El node.exe del arnés (scripts/production/node-official.json), bajado y verificado por su huella en `<work>/nodes`: las
 * suites corren con el Node que el arnés se instala, como en Linux, y no con el que trae la máquina. `{ dir }` o `{ error }`.
 */
async function harnessNode(work) {
  const arch = process.arch === 'arm64' ? 'win-arm64' : 'win-x64';
  let list;
  try { list = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'production', 'node-official.json'), 'utf8')); } catch (e) { return { error: `no pude leer node-official.json: ${e.code || e.message}` }; }
  const entry = list.files && list.files[arch];
  if (!entry || !entry.exe || !entry.sha256) return { error: `node-official.json no trae ${arch}` };
  const file = path.join(work, 'nodes', list.version, 'node.exe');
  const why = await download(`${list.base_url || 'https://nodejs.org/dist/'}${list.version}/${entry.exe}`, file, entry.sha256);
  return why ? { error: why } : { dir: path.dirname(file), version: list.version };
}

/**
 * Suites portables con el bash de Git: una parte de todas (`{ i, n }`, la noche) o una de las de los frenos, con sus
 * rutas (`{ i, n, only }`). Un hallazgo por suite roja, con su nombre de paso propio.
 */
/**
 * Las rojas que frenarían con `new_blocks`: las que ninguna anotación tapa y que no se cortaron en su tope. Son las que
 * se corren otra vez antes de frenar.
 */
function freshReds(red, known = []) {
  const mine = known.filter((k) => k.scenario === 'suites');
  return red.filter((x) => !CUT_BY_CAP.test(x.line) && !mine.some((k) => k.step === `suite:${x.name}` && new RegExp(k.match).test(x.line)));
}

async function scenarioSuites(report, work, { i, n, only, what = 'las suites de los frenos' }, known = [], { run = runTree } = {}) {
  const label = `la parte ${i} de ${n}${only ? ` de ${what}` : ''}`;
  if (only && !only.length) return blocked(report, 'no encontré ninguna suite de los frenos en suites.json');
  const bash = IS_WIN ? gitBash() : 'bash';
  if (!bash) return blocked(report, 'no encontré el bash de Git');
  if (only && IS_WIN && !shfmtOnPath()) return blocked(report, 'falta shfmt en el PATH: el paso de ci.yml que lo instala no llegó, y la diferencial de los lectores saldría «no medido»');
  const skip = Object.keys(NOT_ON_WINDOWS);
  report.declared = skip.map((ruta) => ({ suite: ruta, why: NOT_ON_WINDOWS[ruta] }));
  const out = path.join(work, 'suites-out');
  fs.mkdirSync(out, { recursive: true });
  let mark = '';
  try { mark = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'suite-times.js')).MARK || ''; } catch (_) { /* sin tiempos */ }
  const env = Object.assign({}, process.env);
  if (IS_WIN) {
    const node = await harnessNode(work);
    if (node.error) return blocked(report, `no pude bajar el Node del arnés: ${node.error}`);
    // la variable del PATH en Windows puede llamarse Path: se cambia la que hay, no se suma otra
    const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
    env[key] = `${node.dir};${env[key] || ''}`;
    report.suites_node = node.version;
    // la temporal con su nombre largo: en la CI viene corta (RUNNER~1) y git devuelve la larga; el corredor arma ahí sus casas
    try { env.TEMP = env.TMP = fs.realpathSync.native(os.tmpdir()); } catch (e) { /* queda la que trae la máquina */ }
  }
  // las de una lista por su ruta, o una parte de todas. El tope corto de cada suite es sólo de las de los frenos: las
  // nombradas a mano llevan el de la noche, o una que de noche termina saldría cortada
  const named = NAMED_SCENARIOS.includes(report.scenario);
  Object.assign(env, only ? { TYCON_PORTABLE_ONLY: only.join(',') } : { TYCON_PORTABLE_SHARD: `${i}/${n}` });
  Object.assign(env, { TYCON_PORTABLE_CAP_MS: String((only && !named ? BRAKE_SUITE_CAP_S : NIGHT_SUITE_CAP_S) * 1000) });
  Object.assign(env, {
    TYCON_PORTABLE_SKIP: skip.join(','),
    TYCON_PORTABLE_SKIP_WHY: 'que no corren en Windows por diseño (scripts/ci/windows-pr.js, NOT_ON_WINDOWS)',
    // cuántas a la vez en cada parte: las mismas cuatro que en la CI de Linux; y repartidas por lo que tardan en Windows
    TYCON_PORTABLE_PARALLEL: '4',
    TYCON_PORTABLE_WEIGHT_SET: 'windows',
    // la salida entera de cada suite roja queda en esta carpeta, y el registro de tiempos sale en su renglón marcado
    TYCON_PUBLIC_CI_OUT: out,
  });
  const runner = [path.join(ROOT, 'scripts', 'tests', 'portable-suites.test.sh').replace(/\\/g, '/')];
  const r = await run(bash, runner, { cwd: ROOT, env, capS: only ? CAP.brakeSuites : CAP.suites });
  fs.writeFileSync(path.join(work, 'suites.log'), r.out);
  const o = suitesOutcome(r.stdout, { mark });
  // por qué falló cada roja, a la salida del trabajo: el registro del corredor queda en la máquina, que se borra
  const firstRun = partialSuites(r.stdout);
  for (const x of firstRun.red) console.log([`::group::roja ${x.name} (${x.s} s)`, ...x.block, '::endgroup::'].join('\n'));
  // y lo que midieron las verdes, en un grupo plegado: una medida que se acerca a su tope se ve antes de dar rojo
  if (firstRun.measured.length) console.log([`::group::lo que midieron ${firstRun.measured.length} verde(s)`, ...firstRun.measured.flatMap((x) => [x.name, ...x.lines.map((l) => `  ${l}`)]), '::endgroup::'].join('\n'));
  // con este renglón se rehace leftover-tmp-baseline.json: va a la salida del trabajo por lo mismo
  if (o.leftover) console.log(o.leftover);
  report.suites = { part: `${i}/${n}`, brakes: Boolean(only) && !named, wall_ms: o.wallMs || r.ms, slowest: (o.times || []).slice(0, 15) };
  if (r.timedOut) {
    // cortada: lo que alcanzó a terminar igual se dice, con el tiempo de cada suite (en la salida, para medir el reparto)
    const part = partialSuites(r.stdout);
    for (const x of [...part.green, ...part.red]) console.log(`suite-time\t${x.name}\t${x.s}`);
    report.suites.slowest = [...part.green, ...part.red].map((x) => ({ name: x.name, ms: x.s * 1000, exit: part.red.includes(x) ? 'roja' : 0 })).sort((a, b) => b.ms - a.ms).slice(0, 15);
    for (const x of part.red) step(report, `suite:${x.name}`, 'finding', x.line);
    const done = part.green.length + part.red.length;
    const planned = only ? only.length : part.planned;
    // una corrida cortada no midió lo que faltaba: no puede salir verde, ni en el modo aviso
    return blocked(report, `${label} no terminó en ${(only ? CAP.brakeSuites : CAP.suites) / 60} min: terminaron ${done} de ${planned === null ? '?' : planned} (${part.green.length} verdes, ${part.red.length} rojas)${only ? '' : '; hacen falta más partes'}`);
  }
  if (o.problem) return blocked(report, `${label}: ${o.problem}`);
  // Una roja que frenaría se corre otra vez, sola, antes de frenar: en Windows Node a veces se cae al arrancar (salida
  // 3221225477) y una suite sana sale roja esa vez. La que pasa sola avisa como intermitente; la que vuelve a fallar frena.
  // Si la segunda ejecución no se puede leer, quedan todas rojas
  let reds = o.red;
  const again = report.new_blocks && only ? freshReds(o.red, known).map((x) => ({ x, ruta: only.find((ruta) => path.posix.basename(ruta) === x.name) })).filter((a) => a.ruta) : [];
  if (again.length) {
    const retryOut = path.join(work, 'suites-out-retry');
    fs.mkdirSync(retryOut, { recursive: true });
    const alone = Object.assign({}, env, { TYCON_PORTABLE_ONLY: again.map((a) => a.ruta).join(','), TYCON_PORTABLE_PARALLEL: '1', TYCON_PUBLIC_CI_OUT: retryOut });
    const r2 = await run(bash, runner, { cwd: ROOT, env: alone, capS: CAP.brakeSuites });
    fs.writeFileSync(path.join(work, 'suites-retry.log'), r2.out);
    const o2 = r2.timedOut ? { problem: 'cortada' } : suitesOutcome(r2.stdout, { mark });
    // el corredor rojo sin ninguna suite roja es su control del final (una suite cambió el árbol): esa ejecución no perdona
    const sound = !o2.problem && (r2.code === 0 || (o2.red || []).length > 0);
    const passed = new Set(sound ? o2.green || [] : []);
    for (const x of partialSuites(r2.stdout).red) console.log([`::group::roja otra vez, sola: ${x.name} (${x.s} s)`, ...x.block, '::endgroup::'].join('\n'));
    report.suites.flaky = again.filter((a) => passed.has(a.x.name)).map((a) => ({ name: a.x.name, line: a.x.line }));
    reds = o.red.filter((x) => !passed.has(x.name));
  }
  for (const x of reds) step(report, `suite:${x.name}`, 'finding', x.line);
  // una suite anotada como falla conocida que corrió verde es un paso `ok`: así el veredicto ve que la anotación sobra
  const annotated = new Set(known.filter((k) => k.scenario === 'suites').map((k) => k.step));
  for (const name of o.green || []) if (annotated.has(`suite:${name}`)) step(report, `suite:${name}`, 'ok', `${name} dio verde`);
  // el control del final del corredor (una suite cambió el árbol) cuenta aunque haya rojas en la lista, anotadas o
  // perdonadas: su renglón «❌ suites-portables:» es sólo suyo, una suite roja no lo imprime
  const runnerRed = /^❌ suites-portables: /m.test(String(r.stdout || '').replace(/\r/g, ''));
  if (r.code !== 0 && runnerRed) return step(report, 'portable-suites', 'finding', `${o.summary}\n${tail(r.out)}`, r.ms);
  // salió rojo sin ninguna suite roja ni renglón propio del corredor: tampoco es verde
  if (r.code !== 0 && !o.red.length) return step(report, 'portable-suites', 'finding', `${o.summary}\n${tail(r.out)}`, r.ms);
  // las que el corredor no midió (las de agent-skills sin su árbol) no son verdes: el paso no midió
  const unmeasured = Number((/(\d+) no medidas/.exec(o.summary) || [])[1] || 0);
  if (unmeasured > 0) return step(report, 'portable-suites', 'not_measured', `${unmeasured} suites no medidas: ${o.summary}`, r.ms);
  // el resumen es el de la primera ejecución: si alguna roja pasó sola, se dice al lado para que la cuenta cierre
  const flaky = (report.suites.flaky || []).length;
  step(report, 'portable-suites', 'ok', flaky ? `${o.summary} · de esas rojas, ${flaky} pasaron al correrlas otra vez solas` : o.summary, r.ms);
}

// ── el banco de controles ──────────────────────────────────────────────────────────────────────────────────────────

const BENCH = path.join(ROOT, 'scripts', 'controls-bench', 'runner.js');
/** Las claves de los casos rojos de un reporte del banco que no son huecos conocidos (los nuevos). */
function benchReds(rep) {
  return Object.entries((rep && rep.results) || {})
    .filter(([, r]) => Object.values(r.tools || {}).some((t) => t && !t.skipped && !t.pass && !t.nomedido && !t.known_gap))
    .map(([k, r]) => `${k}: ${benchWhy(r)}`);
}
/** Por qué falló un caso, y lo que escribió si falló por un texto (`muestra`, del banco): «… · salió: stderr «…»». */
function benchWhy(r) {
  const tools = Object.values((r && r.tools) || {}).filter(Boolean);
  const why = tools.map((t) => (t.failures || []).join(' | ')).filter(Boolean).join(' · ').slice(0, 300);
  const sample = [...new Set(tools.flatMap((t) => Object.entries(t.muestra || {})).map(([k, v]) => `${k} «${safeSample(v)}»`))];
  return sample.length ? `${why} · salió: ${sample.join(' · ')}` : why;
}
/**
 * Lo que escribió un caso, para el resumen del pedido, que es público: sin las claves con forma de proveedor, sin el
 * usuario y la clave de una dirección, y sin lo que el resumen leería como formato o como una mención.
 */
function safeSample(text, max = 200) {
  const { redactShapes } = require(path.join(__dirname, '..', 'lib', 'provider-secret-shapes.js'));
  // el banco ya tapó las claves sobre el texto entero; acá se tapa otra vez, por un reporte que no venga de él
  // los blancos se juntan antes de cortar, y la palabra que el tope parte por la mitad se descarta: una clave sin su
  // forma entera no se taparía
  const whole = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  const head = whole.length > 4000 ? whole.slice(0, 4000).replace(/\S+$/, '') : whole;
  return redactShapes(head.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----.*/, '***'))
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/]*@/gi, '$1***@')
    .replace(/[`<>[\]@]/g, ' ')
    .slice(0, max);
}
/** Los huecos intermitentes que esta vez fallaron, con lo que escribieron: no ponen rojo el paso, y se muestran. */
function benchIntermittent(rep) {
  const flaky = (t) => t && !t.skipped && !t.pass && !t.nomedido && t.known_gap && t.known_gap.intermittent;
  return Object.entries((rep && rep.results) || {})
    .filter(([, r]) => Object.values(r.tools || {}).some(flaky))
    .map(([k, r]) => `intermitente, esta vez rojo (lo cierra ${Object.values(r.tools).find(flaky).known_gap.closes}) — ${k}: ${benchWhy(r)}`);
}
/**
 * Lo que dice una corrida del banco, como un paso: `{ status, detail }`. El banco sale 0 (verde), 1 (rojos nuevos, o un
 * hueco que ya no se reproduce), 2 (no pudo medir: sin el bash de Git o sin la consola) o 3 (no corrió ningún caso). Sin
 * su reporte, con 0 casos corridos o con algún caso sin medir, no midió: nunca es verde. Con `guards`, además los frenos sin medir.
 */
function benchOutcome({ code, rep, out, what }) {
  if (code === 2 || code === 3 || code === null) return { status: 'not_measured', detail: `${what}: el banco no midió (salió ${code})\n${tail(out, 6)}` };
  if (!rep) return { status: 'not_measured', detail: `${what}: el banco no dejó su reporte (salió ${code})\n${tail(out, 6)}` };
  if (!rep.ran) return { status: 'not_measured', detail: `${what}: el banco no corrió ningún caso` };
  const counts = `${rep.ran} casos corridos · ${rep.skippedOs || 0} salteados por sistema · ${rep.nomedido || 0} no medidos · ${rep.knownGaps || 0} rojos conocidos`;
  const g = rep.guards;
  const guardLine = g ? `frenos con un caso medido: ${g.measured.length} de ${g.total} · fuera de Windows por declaración: ${g.declaredOut.length} · con hueco declarado: ${g.knownGaps.length}` : '';
  const reds = benchReds(rep);
  const unmeasured = g ? g.unmeasured.map((u) => `freno sin medir: ${u.hook} (${u.case})`) : [];
  if (code === 1 || reds.length || unmeasured.length) {
    const stale = /HUECO (QUE YA NO SE REPRODUCE|SIN CASO QUE LO MIDA)[^\n]*/g;
    const lines = [...reds, ...unmeasured, ...(String(out || '').match(stale) || [])];
    return { status: 'finding', detail: `${what}: ${lines.length || 'algún'} rojo(s) en Windows (${counts}${guardLine ? `; ${guardLine}` : ''})\n${lines.map((l) => `- ${l}`).join('\n') || tail(out, 6)}` };
  }
  // un caso que se agotó sin medir no dice nada del freno: con alguno, la parte no es verde
  if (rep.nomedido || rep.ran - (rep.nomedido || 0) <= 0) return { status: 'not_measured', detail: `${what}: ${rep.nomedido || 0} caso(s) sin medir (${counts})\n${(String(out || '').match(/^🟡[^\n]*/gm) || []).slice(0, 10).join('\n')}` };
  // los intermitentes que esta vez fallaron, y los que el banco avisa que están por vencer o vencieron: se muestran, no frenan
  // (el aviso es un renglón propio del banco: lo que un caso escriba con ese texto en medio de su salida no entra)
  const notices = (String(out || '').match(/^⚠️ HUECO INTERMITENTE (?:POR VENCER|VENCIDO): [^\n]*/gm) || []).map((l) => safeSample(l, 300));
  const flaky = [...benchIntermittent(rep), ...notices];
  return { status: 'ok', detail: `${what}: ${counts}${guardLine ? `; ${guardLine}` : ''}${flaky.length ? `\n${flaky.map((l) => `- ${l}`).join('\n')}` : ''}` };
}
/** Corre el banco con esos argumentos y su reporte en `<work>/<name>.json`: `{ code, rep, out, ms }`. */
async function runBench(work, name, args, capS) {
  const json = path.join(work, `${name}.json`);
  const r = await runTree(process.execPath, [BENCH, '--tool', 'claude', '--json', json, ...args], { cwd: ROOT, capS });
  fs.writeFileSync(path.join(work, `${name}.log`), r.out);
  let rep = null;
  try { rep = JSON.parse(fs.readFileSync(json, 'utf8')); } catch (_) { /* sin reporte: no midió */ }
  return { code: r.timedOut ? null : r.code, rep, out: r.timedOut ? `${r.out}\nno terminó en ${capS / 60} min` : r.out, ms: r.ms };
}
/** Una parte del banco entero en Windows (`bench-<i>-of-<n>`). */
async function scenarioBench(report, work, { i, n }) {
  const r = await runBench(work, `bench-${i}-of-${n}`, ['--part', `${i}/${n}`], CAP.bench);
  const o = benchOutcome({ code: r.code, rep: r.rep, out: r.out, what: `el banco, parte ${i} de ${n}` });
  if (r.rep) report.bench = { part: `${i}/${n}`, ran: r.rep.ran, failed: r.rep.failed, known: r.rep.knownGaps || 0, skippedOs: r.rep.skippedOs, nomedido: r.rep.nomedido, wall_ms: r.ms };
  step(report, 'bench', o.status, o.detail, r.ms);
}
/** Cada freno, por cada consola (`brakes-by-shell`). */
async function scenarioBrakesByShell(report, work) {
  report.guards = {};
  for (const sh of SHELLS) {
    const r = await runBench(work, `brakes-${sh}`, ['--one-per-guard', '--launch', sh], CAP.brakesByShell);
    const o = benchOutcome({ code: r.code, rep: r.rep, out: r.out, what: `los frenos por ${sh}` });
    if (r.rep && r.rep.guards) report.guards[sh] = Object.assign({ wall_ms: r.ms }, r.rep.guards);
    step(report, `brakes-${sh}`, o.status, o.detail, r.ms);
  }
}

function renderMarkdown(report, v) {
  const head = report.blocked ? '❌ NO PUDE ENSAYAR'
    : v.code ? `❌ ${v.findings.length ? `${v.findings.length} hallazgo(s) nuevo(s), ${report.mode === 'block' ? 'modo block' : 'sin anotar: frenan aunque el escenario avise'}` : v.staleBlocks.length ? 'una falla anotada ya no falla: sacá su anotación' : 'no midió'}`
      : v.findings.length ? `⚠️ ${v.findings.length} hallazgo(s) — modo warn: avisa y no frena`
        : v.knownFindings.length ? `⚠️ sólo fallas que main ya tiene, anotadas con su tarea (${v.knownFindings.map((k) => k.task).join(', ')})` : '✅ sin hallazgos';
  const out = [`## Windows en cada pedido · ${report.scenario}`, '', `${head} · ${report.platform} · Node ${report.node}`, ''];
  if (report.blocked) out.push(`**No pude ensayar:** ${report.blocked}`, '');
  const taskOf = (s) => (v.knownFindings.find((k) => k.id === s.id) || {}).task;
  for (const s of report.steps) {
    out.push(`- ${taskOf(s) ? '🟠' : ICON[s.status] || '·'} **${s.id}**${taskOf(s) ? ` (ya falla en main: ${taskOf(s)})` : ''}${s.ms !== null ? ` (${(s.ms / 1000).toFixed(1)} s)` : ''}: ${s.detail.split('\n')[0]}`);
    for (const l of s.detail.split('\n').slice(1)) out.push(`  ${l}`);
  }
  for (const k of v.staleBlocks) out.push('', `${report.mode === 'block' ? '❌' : 'ℹ️'} ${k.scenario}/${k.step} ya no falla: borrá su anotación, ${knownPath(k)} (${k.task}); si quedara, taparía la próxima vez que se rompa así.`);
  for (const k of v.stale.filter((x) => x.intermittent === true && !v.expired.includes(x))) out.push('', `ℹ️ ${k.scenario}/${k.step} hoy pasó; sigue anotada como intermitente hasta el ${k.until} (${k.task}).`);
  for (const k of v.expiring) out.push('', `⚠️ la revisión de ${k.scenario}/${k.step} (intermitente, ${k.task}) vence el ${k.until}: firmá una fecha nueva si sigue fallando a veces, o sacá la anotación si se arregló.`);
  for (const k of v.expired) out.push('', `⚠️ la revisión de ${k.scenario}/${k.step} (intermitente, ${k.task}) venció el ${k.until} y ya no tapa su falla: firmá una fecha nueva si sigue fallando a veces, o sacá la anotación si se arregló.`);
  if (report.declared && report.declared.length) {
    out.push('', '### No corren en Windows, por diseño', '');
    for (const d of report.declared) out.push(`- ${d.suite}: ${d.why}`);
  }
  for (const x of (report.suites && report.suites.flaky) || []) out.push('', `⚠️ intermitente: ${x.name} falló y, ejecutada otra vez sola, pasó. No frena; si se repite, abrí su ficha. Falló así: ${x.line}`);
  if (report.suites && report.suites.slowest.length) {
    out.push('', `### Suites · ${report.suites.brakes ? 'las de los frenos, ' : ''}parte ${report.suites.part}${report.suites_node ? ` (Node ${report.suites_node})` : ''}: ${(report.suites.wall_ms / 1000 / 60).toFixed(1)} min, las más lentas`, '', '| suite | s | salida |', '|---|---|---|');
    for (const e of report.suites.slowest) out.push(`| ${e.name} | ${(e.ms / 1000).toFixed(1)} | ${e.exit} |`);
  }
  if (report.bench) out.push('', `### El banco · parte ${report.bench.part}: ${report.bench.ran} casos corridos, ${report.bench.skippedOs} salteados por sistema, ${report.bench.nomedido} no medidos, ${report.bench.known} rojos conocidos, ${(report.bench.wall_ms / 1000 / 60).toFixed(1)} min`);
  for (const [sh, g] of Object.entries(report.guards || {})) {
    out.push('', `### Frenos por ${sh}: ${g.measured.length} de ${g.total} con un caso medido en Windows (${(g.wall_ms / 1000 / 60).toFixed(1)} min)`, '');
    for (const u of g.unmeasured) out.push(`- ❌ ${u.hook}: sin medir (${u.case})`);
    for (const k of g.knownGaps) out.push(`- 🟠 ${k.hook}: hueco declarado (${k.closes}: ${k.note})`);
    for (const d of g.declaredOut) out.push(`- ⏭ ${d.hook}: declarado sólo para ${d.so.join(', ')}`);
  }
  for (const [label, h] of Object.entries(report.hooks || {})) {
    out.push('', `### Ganchos de arranque · ${label}: ${h.count}, ${(h.wall_ms / 1000).toFixed(1)} s a la vez`, '', '| gancho | s | salida |', '|---|---|---|');
    for (const e of [...h.each].sort((a, b) => b.ms - a.ms)) out.push(`| ${e.name} | ${(e.ms / 1000).toFixed(1)} | ${e.timed_out ? 'tope' : e.code} |`);
  }
  return `${out.join('\n')}\n`;
}

/**
 * La carpeta de trabajo: nueva o vacía (nada de lo que ya hay se pisa ni se borra), y nunca la carpeta de usuario, el
 * árbol que se prueba ni una que los contenga. El motivo, o null.
 */
function workProblem(dir, { home = os.homedir(), root = path.resolve(ROOT), isWin = IS_WIN } = {}) {
  // en Windows las rutas no distinguen mayúsculas: D:\\a y d:\\a son la misma carpeta
  const norm = (x) => (isWin ? String(x).toLowerCase() : String(x));
  const inside = (a, b) => { const x = norm(a); const y = norm(b); return x === y || x.startsWith(y.endsWith(path.sep) ? y : `${y}${path.sep}`); };
  if (inside(home, dir) || inside(root, dir) || inside(dir, root)) return `la carpeta de trabajo (${dir}) no puede ser ni contener la carpeta de usuario o el árbol que se prueba`;
  let entries = null;
  try { entries = fs.readdirSync(dir); } catch (e) { if (e.code !== 'ENOENT') return `no pude leer la carpeta de trabajo (${dir}): ${e.code || e.message}`; }
  if (entries && entries.length) return `la carpeta de trabajo (${dir}) ya tiene cosas: tiene que ser nueva o estar vacía`;
  return null;
}

// ── la foto de lo que corre ─────────────────────────────────────────────────────────────────────────────────────────
// Queda en un repo público: de lo que lee toma sólo nombres de suites y de programas, nunca una ruta, un usuario, una
// variable ni una línea de comando.

/** `running.txt` del corredor de portables («3 de 57 · corren: tests/a.test.js (12s), …») → cuántas terminaron y cuáles corren. */
function runningSuites(text) {
  const n = /^(\d+) de (\d+) /.exec(String(text || ''));
  const suites = [...String(text || '').matchAll(/([\w.-]+\.(?:js|sh)) \((\d+)s\)/g)].map((m) => ({ suite: m[1], s: Number(m[2]) }));
  return { finished: n ? Number(n[1]) : null, total: n ? Number(n[2]) : null, suites };
}
/** La salida de `tasklist /fo csv /nh` → cuántos procesos hay de cada programa, los quince con más. */
function programCounts(csv) {
  const out = new Map();
  for (const l of String(csv || '').split(/\r?\n/)) {
    const m = /^"([^"\\/]{1,60})","\d+"/.exec(l);
    if (m) out.set(m[1].toLowerCase(), (out.get(m[1].toLowerCase()) || 0) + 1);
  }
  return Object.fromEntries([...out].sort((a, b) => b[1] - a[1]).slice(0, 15));
}
/** La lista de procesos, o null. El reloj propio la suelta aunque Windows no pueda lanzar ni cortar el programa. */
const taskList = () => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(null), 20000);
  const end = (v) => { clearTimeout(timer); resolve(v); };
  try {
    execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024 }, (e, stdout) => end(e ? null : stdout));
  } catch (_) { end(null); }
});
/**
 * Espera `minutes`, o a que la parte termine, y deja la foto al lado de `work`: la carpeta de la parte tiene que estar
 * vacía cuando arranca. Con foto escribe `live=yes` en la salida del paso. Siempre 0: una que falla no cambia el color.
 */
async function snapshot(work, minutes, { processes = taskList, now = Date.now, sleep = (ms) => new Promise((r) => { setTimeout(r, ms); }), output = process.env.GITHUB_OUTPUT } = {}) {
  try {
    const finished = () => fs.existsSync(path.join(work, 'windows-pr.json'));
    const until = now() + minutes * 60 * 1000;
    while (!finished() && now() < until) await sleep(2000);
    if (finished()) return 0;
    let running = '';
    try { running = fs.readFileSync(path.join(work, 'suites-out', 'running.txt'), 'utf8'); } catch (_) { /* todavía no corre ninguna */ }
    const list = await processes();
    const mb = (bytes) => Math.round(bytes / 1024 / 1024);
    const photo = { at: new Date(now()).toISOString(), ...runningSuites(running), free_mb: mb(os.freemem()), total_mb: mb(os.totalmem()), programs: list === null ? null : programCounts(list) };
    fs.mkdirSync(`${work}-photo`, { recursive: true });
    fs.writeFileSync(path.join(`${work}-photo`, 'snapshot.json'), `${JSON.stringify(photo)}\n`);
    console.log(`foto: ${JSON.stringify(photo)}`);
    if (output) fs.appendFileSync(output, 'live=yes\n');
  } catch (e) { console.log(`foto: no salió (${(e && e.code) || 'error'})`); }
  return 0;
}

async function main(argv) {
  const scenario = opt(argv, '--scenario');
  const work = opt(argv, '--work');
  // con un escenario manda el escenario: la foto sale siempre con 0, y una parte nunca puede salir verde sin correr
  if (scenario === null && work && /^\d{1,2}$/.test(String(opt(argv, '--snapshot')))) return snapshot(path.resolve(work), Number(opt(argv, '--snapshot')));
  // sin modo no se supone ninguno: «avisar» por descuido dejaría pasar lo que el dueño eligió frenar
  const mode = opt(argv, '--mode');
  if (!ALL_SCENARIOS.includes(scenario) || !work || !MODES.includes(mode)) {
    console.error(`uso: node scripts/ci/windows-pr.js --scenario <${SCENARIOS.join('|')}|bench-<i>-of-${BENCH_PARTS}|suites-<i>-of-${SUITE_PARTS}|named-suites-<i>-of-${NAMED_PARTS}> --work <carpeta> --mode <${MODES.join('|')}> [--suites <rutas>]`);
    return 2;
  }
  const dir = path.resolve(work);
  const problem = workProblem(dir);
  if (problem) { console.error(`windows-pr: ${problem}`); return 2; }
  fs.mkdirSync(dir, { recursive: true });
  logsIn(path.join(dir, 'logs'));
  deadline = Date.now() + SCENARIO_CAP_S * 1000;
  const report = newReport(scenario, modeFor(scenario, mode), { newBlocks: newBlocks(scenario, mode) });
  if (report.mode !== mode) console.log(`windows-pr: ${scenario}: sus rojas anotadas avisan y no frenan hasta llegar a 0 (WARN_UNTIL_GREEN); una roja sin anotar frena`);
  const list = readKnown();
  if (list.problem) blocked(report, list.problem);
  // sin la lista de lo conocido no se sabe qué frena: no se ensaya
  try {
    if (report.blocked) return finish(report, dir, list);
    if (scenario === 'install-pwsh') await scenarioInstall(report, dir, 'pwsh');
    else if (scenario === 'install-gitbash') await scenarioInstall(report, dir, 'gitbash');
    else if (scenario === 'update-published') await scenarioUpdate(report, dir);
    else if (scenario === 'brakes-by-shell') await scenarioBrakesByShell(report, dir);
    else if (benchPart(scenario)) await scenarioBench(report, dir, benchPart(scenario));
    else if (brakePart(scenario)) await scenarioSuites(report, dir, { ...brakePart(scenario), only: brakeSuites(brakePart(scenario)) }, list.known || []);
    else if (NAMED_SCENARIOS.includes(scenario)) {
      const i = NAMED_SCENARIOS.indexOf(scenario) + 1;
      const named = namedSuites(opt(argv, '--suites'), i);
      if (named.problem) blocked(report, named.problem);
      else if (!named.run.length) step(report, 'portable-suites', 'ok', 'las suites nombradas entran todas en la otra parte');
      else await scenarioSuites(report, dir, { i, n: NAMED_PARTS, only: named.run, what: 'las suites nombradas' }, list.known || []);
    } else if (suitePart(scenario)) await scenarioSuites(report, dir, suitePart(scenario), list.known || []);
    else {
      stepSqlite(report, dir);
      if (!report.blocked) stepWaiverKey(report);
      if (!report.blocked) stepLintInstall(report);
      if (!report.blocked) stepWindowsLaunch(report);
      if (!report.blocked) stepPushRepo(report);
      if (!report.blocked) await stepGitWorkdir(report, dir);
    }
  } catch (e) {
    blocked(report, e && e.message ? e.message : String(e));
  }
  return finish(report, dir, list);
}

/**
 * El texto de un aviso de la CI (`::error::`, `::warning::`): su primer renglón, sin los caracteres de fuera del plano
 * básico y cortado por carácter entero. Esos caracteres (🆕, 🌙…) ocupan dos unidades de texto; con uno partido al medio,
 * el programa de la máquina de Windows se cae al escribir el aviso y la parte entera queda sin medir y sin registro. El
 * texto entero sigue en el registro y en el resumen.
 */
const ANNOTATION_MAX = 400;
function annotationText(s, max = ANNOTATION_MAX) {
  const chars = Array.from(String(s == null ? '' : s).split('\n')[0]).filter((c) => c.codePointAt(0) <= 0xffff && !/[\uD800-\uDFFF]/.test(c));
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('');
}

/** Los avisos de la CI de un ensayo, cada uno `::<nivel>::<texto>` con el texto ya limpio (annotationText). */
function annotations(report, v) {
  const scenario = report.scenario;
  const out = [];
  const say = (level, text) => out.push(`::${level}::${annotationText(text)}`);
  for (const f of v.findings) say(v.code ? 'error' : 'warning', `${scenario} · ${f.id}: ${f.detail}`);
  for (const k of v.staleBlocks) say(report.mode === 'block' ? 'error' : 'warning', `${scenario} · ${k.step} ya no falla: borrá su anotación, ${knownPath(k)} (${k.task})`);
  for (const k of v.expiring) say('warning', `${scenario} · la revisión de ${k.step} (intermitente, ${k.task}) vence el ${k.until}: firmá una fecha nueva o sacá la anotación`);
  for (const k of v.expired) say('warning', `${scenario} · la revisión de ${k.step} (intermitente, ${k.task}) venció el ${k.until} y ya no tapa su falla: firmá una fecha nueva o sacá la anotación`);
  for (const x of (report.suites && report.suites.flaky) || []) say('warning', `${scenario} · ${x.name} falló y, ejecutada otra vez sola, pasó (intermitente): ${x.line}`);
  for (const f of v.knownFindings) say('warning', `${scenario} · ${f.id} (ya falla en main, ${f.task}): ${f.detail}`);
  if (report.blocked) say('error', `${scenario}: no pude ensayar — ${report.blocked}`);
  return out;
}

/** El reporte a la salida, al archivo y al resumen de la corrida; devuelve el código de salida. */
function finish(report, dir, list) {
  const scenario = report.scenario;
  const v = verdict(report, { known: list.known || [] });
  const md = `${NAMED_SCENARIOS.includes(scenario) ? `**${PARTIAL_NOTE}**\n\n` : ''}${renderMarkdown(report, v)}`;
  console.log(md);
  try { fs.writeFileSync(path.join(dir, 'windows-pr.json'), `${JSON.stringify(Object.assign({}, report, { exit: v.code }), null, 2)}\n`); } catch (_) { /* el reporte ya salió */ }
  if (process.env.GITHUB_STEP_SUMMARY) { try { fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md); } catch (_) { /* el reporte ya salió arriba */ } }
  for (const line of annotations(report, v)) console.log(line);
  return v.code;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e); process.exit(1); });
module.exports = { NAMED_SCENARIOS, NAMED_MAX, PARTIAL_NOTE, namedSuites, shfmtOnPath, WINDOWS_PUSH_REPO, windowsPushRepoVerdict, SHELLS, BENCH_PARTS, BENCH_SCENARIOS, benchPart, benchOutcome, benchReds, benchIntermittent, safeSample, BRAKE_SUITE_CAP_S, NIGHT_SUITE_CAP_S, WARN_UNTIL_GREEN, modeFor, newBlocks, freshReds, scenarioSuites, partialSuites, SUITE_PARTS, SUITE_SCENARIOS, ALL_SCENARIOS, BRAKE_SCENARIOS, BRAKE_SUITES, brakePart, brakeSuites, runsSuites, NOT_ON_WINDOWS, suitePart, suitesOutcome, knownStepOk, T389, T389_KEY, T389_DECLARED_SKIP, waiverKeyVerdict, LINT_INSTALL, lintInstallVerdict, WINDOWS_LAUNCH, windowsLaunchVerdict, whichGit, gitWorkdirVerdict, GIT_PROBE, GIT_PROBE_CASES, NODE_FLOOR, SCENARIOS, MODES, CAP, STEP_IDS, OLD_TAG, NEW_TAG, verdict, readKnown, knownFileName, KNOWN_DIR, makeBare, logsIn, updateOutcome, heldHarnessLock, waitHarnessLock, lockUpdateStep, newReport, step, blocked, hookName, renderMarkdown, startupCommands, preToolHooks, hooksFor, hookDenies, installedTreeCases, installedTreeVerdict, workProblem, ANNOTATION_MAX, annotationText, annotations, snapshot, main };
