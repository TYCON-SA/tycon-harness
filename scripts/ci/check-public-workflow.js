#!/usr/bin/env node
'use strict';
/**
 * check-public-workflow.js — el control del `ci.yml` de la copia pública.
 *
 * POR QUÉ EXISTE: el workflow de un repo público corre código de cualquiera que mande un pull request. Un cambio de una
 * línea —el disparador que corre con los permisos del repo de destino, un permiso de escritura, una acción fijada por un
 * tag que alguien puede mover— convierte «correr las pruebas de un desconocido» en «darle el repo». Y el chequeo que las
 * reglas de la rama exigen tiene nombre fijo (`public-ci`): renombrarlo deja los merges esperando un chequeo que no
 * llega. Nada de eso da error al escribirlo; por eso se lee el archivo y se verifica, regla por regla.
 *
 * CÓMO LEE: por TEXTO, línea por línea y por sangría. El repo no tiene un lector de YAML y no lo gana por esto. La
 * contracara: el control exige UNA forma de escribir cada cosa (la del `ci.yml` que hay); otra forma válida de YAML para
 * decir lo mismo sale roja, a propósito.
 *
 * LAS REGLAS (un id por regla; una línea por regla rota). Las diecisiete primeras dicen POR QUÉ algo está mal:
 *   triggers             corre en `pull_request`, en `merge_group` (la cola de merge) y en `push` a `main`, y en nada más;
 *                        el pedido, también al salir del borrador (`ready_for_review`)
 *   pull-request-target  `pull_request_target` no aparece en ninguna parte (ni en un comentario)
 *   secrets              no lee ningún secreto: ni el contexto de secretos ni el token por otro camino (ni en un comentario).
 *                        Las únicas excepciones son un renglón fijo en el trabajo `coverage-main` (`COVERAGE_TOKEN_LINE`)
 *                        y el mismo renglón en el paso que decide si se hereda el verde (`FAST_PATH_STEP`), dentro de
 *                        `checks`, de `windows-pr` y de `quality`; y en el paso de `quality` que mira (`QUALITY_STEP`)
 *   uses-by-sha          cada `uses:` va fijado por el sha completo (40 hex) de su commit, con el tag como comentario
 *   permissions          un bloque `permissions` arriba de todo, con `contents: read` y nada más; aparte, sólo el trabajo
 *                        `public-ci` lleva el suyo, con `contents: read` y `code-quality: write` (subir la cobertura), y
 *                        `coverage-main` el suyo, con `contents: read`, `actions: read` y `code-quality: write`. Esos
 *                        dos no hacen checkout ni corren código del repo. `checks` y `windows-pr` llevan el suyo con
 *                        `contents: read` y `actions: read` y nada más: leen la ejecución de la punta anterior (T-737).
 *                        `quality`, además, `checks: read`: lee las anotaciones del análisis (T-862)
 *   fetch-depth          el checkout trae la historia completa (`fetch-depth: 0`): la necesita `--range`
 *   node-matrix          la matriz nombra el mayor del Node fijo del arnés (scripts/production/node-official.json) y se
 *                        instala esa versión exacta, la que lee el paso `node-fijo` (T-1886); aparte, el job
 *                        `installer-floor` instala Node 22 (el piso del instalador) y es el único que no instala el fijo
 *   range                en un pull request y en la cola, `public-ci.sh` corre con `--range origin/<base>...HEAD`
 *   base-controls        en un pull request y en la cola corre el `public-ci.sh` DE LA BASE (sacado con `git show`) con
 *                        `--base`, y en la cola la base es la del grupo
 *   clean-machine        toda llamada a `public-ci.sh` lleva `--clean-machine`
 *   aggregate-job        el job `public-ci` corre siempre, depende de todos los demás y falla si alguno no terminó bien
 *                        (en un pedido acepta «salteado» sólo de `installer-floor` y `windows`, que ahí no corren;
 *                        `windows-pr` y `quality`, nunca). No espera a `windows-bench-scope` ni a `windows-bench-pr`
 *                        (el banco de Windows del pedido, T-1527): sólo avisan, y esperarlos haría esperar al pedido.
 *                        `continue-on-error` va sólo en un paso de la cobertura: en `public-ci`, después del veredicto;
 *                        en otro trabajo, uno que sólo mueve la cobertura o cualquiera de un trabajo de la cobertura
 *                        (`COVERAGE_JOBS`), siempre con su `timeout-minutes`. Nunca a nivel de trabajo. `coverage-main` no lo espera: corre sólo cuando
 *                        `public-ci` se saltea
 *   parts                la matriz parte la corrida en `checks`, `controls-bench`, `controls-bench-base` y
 *                        `suites-1-of-<n>` … `suites-<n>-of-<n>`, todas, en orden y una vez, y la parte llega a
 *                        public-ci.sh desde la matriz (`TYCON_PUBLIC_CI_PART: ${{ matrix.part }}`): una parte que falta
 *                        deja pasos sin correr —sin `controls-bench`, el banco de controles; sin `controls-bench-base`, el
 *                        banco con los casos de la base— y el veredicto igual verde. La única
 *                        otra parte es la fija `installer-floor`, del job del mismo nombre
 *   after-queue          cada job se saltea en el push a main que hace la cola de merge, y SÓLO en ése: la cola ya probó
 *                        ese commit. La condición es exacta: una que saltea más (todo push, o un pedido) deja
 *                        sin correr un merge directo de un administrador —la salida de urgencia—; el job `public-ci` la
 *                        suma detrás de `always()`, que en los demás eventos sigue mandando. Los demás jobs además no
 *                        corren en un pedido en borrador (`github.event.pull_request.draft != true`, que fuera de un
 *                        pedido es verdadera: la cola nunca se saltea); `public-ci` sí corre ahí, y sale rojo.
 *                        `installer-floor` y `windows` llevan otra: no corren en ningún pedido (no piden máquina para
 *                        terminar al instante), y en la cola y en el push a main corren enteros. `coverage-main` lleva
 *                        la opuesta: corre SÓLO en el push a main de la cola (sube la cobertura de main).
 *                        `quality` lleva la suya (`QUALITY_IF`): espera a `checks`, se saltea donde ella y corre
 *                        también si sale rojo. `coverage-xml` no lleva ninguna: espera sólo a `checks` y se saltea donde
 *                        ella se saltea. `windows-pr` lleva la de `checks` y no la espera: arranca a la par.
 *                        `windows-bench-scope` corre sólo en un pedido que no es borrador, y `windows-bench-pr` sólo
 *                        si aquél dice que el pedido toca los frenos
 *   windows              el ensayo de Windows de la cola: los escenarios de windows-rehearsal.js, sólo en la cola
 *   windows-pr           Windows en cada pedido (T-712): los escenarios de windows-pr.js en windows-latest, con el modo
 *                        que decidió el dueño (`WINDOWS_PR_MODE`), con la condición de `checks` y sin esperarla (corre
 *                        donde ella corre, a la par: en cada pedido que no es borrador), y el veredicto lo exige en verde
 *   quality              la calidad del pedido (T-862): un trabajo que corre el guion del conector
 *                        (`pr-quality-gate.js`) sacado de la BASE con `git show`, nunca el del pedido, con su paso tal cual
 *                        (`QUALITY_STEP`), en un pedido y en la cola, y el veredicto lo exige en verde: sin él, un hallazgo
 *                        de calidad que el análisis anotó entra a main con todo en verde
 *   fast-path            el commit que sólo suma una constancia (T-737): en `checks`, `windows-pr` y `quality`, un paso
 *                        `heredar`, sólo en un pedido en `synchronize`, que corre `integrations/github/scripts/ci-fast-path.js` sacado de
 *                        la BASE con `git show` (nunca el del pedido) antes de cualquier código del pedido; el paso que
 *                        corre la parte sale verde sin correr la parte sólo con su salida `hereda=si` (en `checks`,
 *                        entre los dos sólo va la instalación de lint, tal cual). Qué parte puede
 *                        heredar y cuándo lo decide ese guion, no este archivo
 * …y la decimoctava es la red:
 *   shape                las líneas de código del archivo son EXACTAMENTE las de `SHAPE` (abajo), en ese orden
 *
 * 🔴 POR QUÉ `shape`. Una regla que
 *    busca «lo prohibido» por texto siempre deja pasar OTRA forma de escribirlo: la opción dentro de un comentario de
 *    shell, la llamada con otra ruta, un `|| true` que se traga el rojo, un `exclude` en la matriz, un `if:` en el paso,
 *    un job en estilo flujo (`{ … }`), el token por índice, un escape `\x65`, un retorno de carro suelto que para YAML es
 *    un salto de línea y para un lector por texto no. Perseguirlas una por una no termina. Entonces el control lleva
 *    adentro LA FORMA EXACTA del `ci.yml` que hay: sacadas las líneas vacías y las que son sólo comentario, las líneas
 *    del archivo tienen que ser ésas, literales (con su sangría, sin un comentario al final que la forma no tenga), y en
 *    ese orden. Sólo en las líneas `uses:` el sha (40 hex) y el tag del comentario (`# vX.Y.Z`) son un patrón. Antes
 *    de partir en líneas, un `\r` que no va seguido de `\n`, un tabulador o un carácter de control son rojo (un `\r\n`
 *    de Windows se acepta). Lo que ninguna regla con nombre ve, lo frena `shape`.
 * 🔴 CONSECUENCIA BUSCADA: cambiar el `ci.yml` obliga a cambiar `SHAPE` acá, en el mismo commit. No es un descuido que
 *    haya que arreglar relajando la regla: es el punto. Quien cambia lo que corre la CI pública lo dice dos veces, y la
 *    segunda es en un archivo que tiene sus pruebas.
 *
 * EL OTRO WORKFLOW (`--tagger`): `version-tag.yml`, el que le pone la etiqueta con su número a la versión del día. Es el
 * único con permiso de escritura (sólo para empujar esa etiqueta): se controla con su propia forma exacta
 * (`TAGGER_SHAPE`) y con las reglas que valen para cualquier workflow de un repo público.
 *
 * EL TERCERO (`--publisher`): `npm-publish.yml`, el que publica el instalador de npm con trusted publishing.
 * Es el único que pide la identidad de la corrida (`id-token: write`): su forma exacta (`PUBLISHER_SHAPE`), las reglas de
 * cualquier workflow público y cinco propias (`publisher-trigger`, `publisher-enabled`, `publisher-permissions`,
 * `publisher-npm`, `publisher-stage`). EL CUARTO, `site-image.yml`, publica la imagen del sitio de la
 * organización; su control vive en scripts/tests/site-image-workflow.test.js.
 *
 * EL QUINTO (`--code-scanning`): `code-scanning.yml`, el análisis de CodeQL, que corre también en los pedidos desde un
 * fork. Es el único que sube resultados (`security-events: write`) y corre sobre código de afuera: su forma exacta
 * (`SCANNING_SHAPE`), las reglas de cualquier workflow público y cuatro propias (`scanning-trigger`,
 * `scanning-permissions`, `scanning-checkout`, `scanning-languages`).
 *
 * EL SEXTO (`--windows-nightly`): `windows-nightly.yml`, todo Windows cada noche (T-1101): las suites portables, los
 * ensayos, el banco y el instalador, en `block`. Sólo lee: su forma exacta (`NIGHTLY_SHAPE`), las reglas de cualquier workflow
 * público y cuatro propias (`nightly-trigger`, `nightly-permissions`, `nightly-parts`,
 * `nightly-bench`). `WORKFLOWS` son los únicos seis
 * archivos que puede haber en `.github/workflows/`.
 *
 * USO:  node scripts/ci/check-public-workflow.js [--tagger|--publisher|--code-scanning|--windows-nightly] <archivo>
 *   0 = cumple todo · 1 = alguna regla rota (una línea `❌ check-public-workflow: <regla> — <qué>` por regla) ·
 *   2 = no pude leer el archivo (no es un verde)
 * Lo corre scripts/tests/public-ci.test.sh sobre el `ci.yml` real y sobre copias alteradas: una por regla y una por cada
 * forma de evasión conocida.
 */

const fs = require('fs');
const path = require('path');

// el guion del árbol, o el de la base que un pedido saca con `git show`
const INVOCATION = /\bbash\s+(?:scripts\/ci\/public-ci\.sh\b|"\$\{RUNNER_TEMP\}\/public-ci-base\.sh")/;

/**
 * La condición de cada job: verdadera en todo evento menos el push a main que hace la cola de merge al entrar un pedido
 * (quien empuja es su bot). Ese commit ya lo probó la cola; cualquier otro push a main corre entero.
 */
const AFTER_QUEUE = "github.event_name != 'push' || github.actor != 'github-merge-queue[bot]'";
/**
 * La condición de cada job que trabaja (todos menos `public-ci`): la de la cola, y además no corre en un pedido en
 * borrador. Fuera de un pedido (`push`, `merge_group`) no hay pedido y la primera mitad es verdadera: la cola nunca se
 * saltea. `public-ci` no la lleva: en un borrador corre y sale rojo, porque un chequeo salteado cuenta como aprobado.
 */
const NOT_DRAFT = 'github.event.pull_request.draft != true';
const JOB_IF = `${NOT_DRAFT} && (${AFTER_QUEUE})`;
/**
 * Los trabajos que no corren en un pedido: su `if:` los saltea antes de pedir máquina (en un pedido, aun terminando al
 * instante, cada uno esperaba de 15 a 20 minutos una máquina de la plataforma). Corren enteros en la cola y en el push a main
 * que no hizo la cola; el veredicto acepta «salteado» sólo para ellos y sólo en un pedido. Un pedido nunca es borrador
 * acá: la condición ya lo deja afuera.
 */
const QUEUE_ONLY_JOBS = ['installer-floor', 'windows', 'windows-bench'];
/**
 * Windows en cada pedido (T-712, scripts/ci/windows-pr.js): con la condición de `checks` y sin esperarla (arranca a la
 * par: esperarla sumaba de 11 a 17 minutos, decisión del dueño del 15/12) corre donde ella corre —en cada pedido que no
 * es borrador, en la cola y en el push a main que no hizo la cola— y el veredicto no acepta que se saltee en un pedido. Sus escenarios son
 * los del guion, y el modo lo decidió el dueño el 8/12: `block` (lo nuevo frena; lo que main ya tenía se anota con su
 * tarea en scripts/ci/windows-pr-known/, un archivo por falla). Cambiar el modo es cambiar esta línea y la del ci.yml, con su firma.
 */
// T-1053: más las suites portables de los frenos en Windows, en cuatro partes (BRAKE_SUITES de windows-pr.js; todas van de noche)
// y cada freno del banco lanzado por PowerShell y por el bash de Git (`brakes-by-shell`)
const WINDOWS_PR_SCENARIOS = ['install-pwsh', 'install-gitbash', 'update-published', 'edges', 'brakes-by-shell', 'brake-suites-1-of-4', 'brake-suites-2-of-4', 'brake-suites-3-of-4', 'brake-suites-4-of-4'];
const WINDOWS_PR_MODE = 'block';
/**
 * El banco de controles entero en Windows (`windows-bench`): las partes `bench-<i>-of-<n>` de scripts/ci/windows-pr.js, una
 * máquina por parte, con la condición de `windows` (no pide máquina en un pedido; corre en la cola y en el push a main) y
 * el modo de `windows-pr`. En un pedido el veredicto lo acepta salteado, como a `windows`.
 */
const WINDOWS_BENCH_SCENARIOS = Array.from({ length: 6 }, (_, k) => `bench-${k + 1}-of-6`);
// la variable del evento es la misma de la condición de la cola (su primer tramo): así el nombre de la plataforma no se
// escribe otra vez en el núcleo
const EVENT_NAME = AFTER_QUEUE.split(' ')[0];
const QUEUE_ONLY_IF = `${EVENT_NAME} != 'pull_request' && (${AFTER_QUEUE})`;
/**
 * El banco de Windows también en el pedido, sólo avisando (T-1527, decisión del dueño del 17/12). `windows-bench-scope`
 * corre sólo en un pedido que no es borrador y mira en Linux, sin pedir máquina de Windows, si el pedido toca un freno,
 * un caso del banco o la lista de huecos de Windows; si toca, `windows-bench-pr` corre las partes de `windows-bench` con
 * `--mode warn` y sale siempre verde. El veredicto no los espera: no están en su `needs`, y la regla `aggregate-job` lo
 * exige, porque un aviso que el veredicto espera ya traba el pedido. La cola sigue con `windows-bench`, que frena.
 */
const WINDOWS_BENCH_PR_JOBS = ['windows-bench-scope', 'windows-bench-pr'];
const WINDOWS_BENCH_SCOPE_IF = `${EVENT_NAME} == 'pull_request' && ${NOT_DRAFT}`;
const WINDOWS_BENCH_PR_IF = "needs.windows-bench-scope.outputs.corre == 'si'";
/**
 * Lo que hace correr el banco en el pedido: las rutas del banco de la base en public-ci.sh, más lo que el banco usa en
 * Windows (scripts/tests/windows/, con la lista de huecos known-gaps.json, y windows-pr.js). Un `.md` no cuenta.
 */
const WINDOWS_BENCH_PR_PATHS = "'^(scripts/(hooks|lib|production|controls-bench|setup)/|skills/|integrations/|adapters/|\\.githooks/|scripts/tests/windows/|scripts/ci/windows-pr\\.js$)'";
/**
 * Los trabajos de la cobertura de código (T-588): no deciden nada. `coverage-xml` la arma sin permisos (y `public-ci` lo
 * espera, como a todos); `coverage-main` la sube a main en el push que hace la cola, el único evento en que corre.
 */
const COVERAGE_JOBS = ['coverage-xml', 'coverage-main'];
/** La condición de `coverage-main`: la opuesta a la de la cola, sólo el push a main que hace su bot. */
const COVERAGE_MAIN_IF = AFTER_QUEUE.replace(/ != /g, ' == ').replace(' || ', ' && ');
/**
 * El único renglón que lee el token, en el paso de `coverage-main` que busca la corrida de la cola y baja su archivo.
 * Ese trabajo no hace checkout ni corre código del repo, y corre sólo en un push a main.
 */
const COVERAGE_TOKEN_LINE = '          GH_TOKEN: ${{ github.token }}';
/**
 * El paso que decide si una parte hereda el verde de la ejecución de la punta anterior (T-737), con la sangría con que va:
 * el mismo en `checks`, en `windows-pr` y en `quality`, salvo el nombre del trabajo que le pasa al guion. El guion sale de la base y
 * lo que no se pudo leer es «corre entera» (sale 0 sin `hereda=si`). Es el único paso de esos trabajos con el token, y
 * corre antes que cualquier código del pedido.
 */
// el objeto del contexto del workflow, sacado de la condición de la cola como EVENT_NAME: el nombre no se escribe otra vez
const CONTEXT = EVENT_NAME.split('.')[0];
const FAST_PATH_IF = `${EVENT_NAME} == 'pull_request' && ${CONTEXT}.event.action == 'synchronize'`;
// en `checks`, el paso ni corre para las partes que leen las constancias: el guion tampoco las deja heredar
const FAST_PATH_IF_CHECKS = `${FAST_PATH_IF} && matrix.part != 'checks' && matrix.part != 'controls-bench-base'`;
const FAST_PATH_STEP = (job, cond = FAST_PATH_IF) => [
  '      - name: El verde de la punta anterior, si este commit sólo suma una constancia',
  '        id: heredar',
  `        if: ${cond}`,
  '        shell: bash',
  '        env:',
  COVERAGE_TOKEN_LINE,
  `          TYCON_CI_JOB: ${job}`,
  '          BASE_REF: ${{ ' + CONTEXT + '.base_ref }}',
  '        run: |',
  '          BASE="$(git rev-parse --verify "origin/${BASE_REF}^{commit}")" || { echo "corre entera: no encuentro la base"; exit 0; }',
  '          git cat-file -e "${BASE}:integrations/github/scripts/ci-fast-path.js" || { echo "corre entera: la base no trae integrations/github/scripts/ci-fast-path.js"; exit 0; }',
  '          git show "${BASE}:integrations/github/scripts/ci-fast-path.js" > "${RUNNER_TEMP}/ci-fast-path.js" || { echo "corre entera: no pude sacar el guion de la base"; exit 0; }',
  '          DECISION="$(cd "${RUNNER_TEMP}" && node ci-fast-path.js --root "${GITHUB_WORKSPACE}")" && SALIO=0 || SALIO=$?',
  '          MOSTRAR="${DECISION:-corre entera, el guion no contestó}"',
  '          echo "${MOSTRAR//[#:]/ }"',
  '          if [ "${SALIO}" = 0 ] && [ "${DECISION%% *}" = "hereda" ]; then echo "hereda=si" >> "${GITHUB_OUTPUT}"; fi',
];
const FAST_PATH_ENV = '          INHERIT: ${{ steps.heredar.outputs.hereda }}';
const FAST_PATH_GUARD_BASH = '          if [ "${INHERIT:-}" = "si" ]; then echo "verde heredado de la ejecución de la punta anterior: este commit sólo suma una constancia (T-737)"; exit 0; fi';
const FAST_PATH_GUARD_PWSH = "          if ($env:INHERIT -eq 'si') { Write-Output \"verde heredado de la ejecución de la punta anterior: este commit sólo suma una constancia (T-737)\"; exit 0 }";
// el parser de referencia de la prueba diferencial de los lectores de comandos: lo instala sólo la CI (Linux y la
// Windows de cada pedido), sin token, con la versión y la suma del módulo fijas; si la suma no coincide, el paso falla
const SHFMT_STEP = [
  '      - name: El parser de referencia de los lectores de comandos, con versión y suma fijas',
  '        shell: bash',
  '        env:',
  '          SHFMT_VERSION: v3.10.0',
  '          SHFMT_SUM: h1:v9z7N1DLZ7owyLM/SXZQkBSXcwr2IGMm2LY2pmhVXj4=',
  '        run: |',
  // tres intentos: un corte de sum.golang.org (la base de sumas, un minuto sin contestar) tiraba el pedido de la cola;
  // la suma fijada se compara igual después. Si la red no contesta en ninguno, el paso lo dice. El bucle va en
  // el paso y no por el ayudante de reintento de scripts/ci: este paso corre antes del public-ci.sh de la base y de la
  // guarda del verde heredado, y ahí no corre código del pedido
  '          for intento in 1 2 3; do',
  '            GOBIN="${RUNNER_TEMP}/shfmt-bin" go install "mvdan.cc/sh/v3/cmd/shfmt@${SHFMT_VERSION}" && break',
  '            if [ "${intento}" = 3 ]; then echo "::error::la red no contestó después de 3 intentos: no pude bajar shfmt ${SHFMT_VERSION}"; exit 1; fi',
  '            sleep $((intento * 20))',
  '          done',
  '          grep -qxF "${SHFMT_SUM}" "$(go env GOMODCACHE)/cache/download/mvdan.cc/sh/v3/@v/${SHFMT_VERSION}.ziphash"',
  '          echo "${RUNNER_TEMP}/shfmt-bin" >> "${GITHUB_PATH}"',
];
// shellcheck con su versión, el binario de la página de versiones del proyecto fijado por su suma, y la imagen de bash
// 3.2 por su huella, sin token: en la parte `checks` (el paso shell) y en las de suites (la prueba de shell-check, que sin ellos
// deja sus casos pendientes). Cada una baja por su lado con tres intentos, como shfmt y por lo mismo: el paso corre antes
// del public-ci.sh de la base. bash 3.2 baja por la pieza común (scripts/ci/pull-pinned-image.sh, T-1959): su copia de
// public.ecr.aws, después mirror.gcr.io y Docker Hub, siempre por la misma huella, comprobada otra vez en lo bajado. Si
// una no baja de ninguna fuente, la parte sigue con un aviso y una línea en el resumen, corre todo, y lo que la usa
// termina en rojo con su nombre: nunca un verde callado (T-1782). Una suma de shellcheck que no coincide sigue frenando
// el paso
const SHELL_TOOLS_STEP = [
  '      - name: Shellcheck y bash 3.2, con las versiones fijas',
  '        if: matrix.part == \'checks\' || startsWith(matrix.part, \'suites-\')',
  '        run: |',
  '          mkdir -p "${RUNNER_TEMP}/shellcheck"',
  '          faltan=""',
  '          bajar_shellcheck() {',
  '            for intento in 1 2 3; do',
  '              curl -fsSL --max-time 120 -o "${RUNNER_TEMP}/shellcheck.tar.xz" "${GITHUB_SERVER_URL}/koalaman/shellcheck/releases/download/v0.12.0/shellcheck-v0.12.0.linux.x86_64.tar.xz" && break',
  '              if [ "${intento}" = 3 ]; then echo "::warning::shellcheck: la página de versiones no contestó en 3 intentos"; return 1; fi',
  '              sleep $((intento * 20))',
  '            done',
  '          }',
  '          bajar_shellcheck || faltan="shellcheck"',
  '          if [ -z "${faltan}" ]; then',
  '            echo "28827970d4166f58329182a0593f506ea54b40e34f18414ff43392baff9dc754  ${RUNNER_TEMP}/shellcheck.tar.xz" | sha256sum -c -',
  '            tar -xJf "${RUNNER_TEMP}/shellcheck.tar.xz" -C "${RUNNER_TEMP}/shellcheck" --strip-components=1 shellcheck-v0.12.0/shellcheck',
  '            echo "${RUNNER_TEMP}/shellcheck" >> "${GITHUB_PATH}"',
  '          fi',
  '          HUELLA_BASH32=sha256:cf0cad9724a4ef6abc3a94e83bb3b7622770ed3063f4a4827339c0ab62d2b643',
  '          bash scripts/ci/pull-pinned-image.sh "public.ecr.aws/docker/library/bash:3.2@${HUELLA_BASH32}" || faltan="${faltan:+${faltan} y }bash 3.2"',
  '          if [ -n "${faltan}" ]; then',
  '            echo "::warning::sin ${faltan} en esta parte: ninguna fuente lo dio. La parte corre igual; lo que lo usa no se mide y termina en rojo con su nombre (los casos de shell-check en las suites, el paso shell en checks)"',
  '            printf \'### Sin %s en esta parte\\n\\nNinguna fuente lo dio (los avisos de arriba dicen cuál falló). La parte corre igual, pero lo que lo usa no se mide y termina en rojo con su nombre: en las suites, los casos «no medido» de `scripts/tests/shell-check.test.js`; en `checks`, el paso shell de public-ci.sh («no pude correr»). Volvé a correr la parte cuando las fuentes contesten.\\n\' "${faltan}" >> "${GITHUB_STEP_SUMMARY}"',
  '          fi',
];
// los pasos que pueden ir entre el que decide y el que corre la parte, por job: cada uno, entero y tal cual
const FAST_PATH_BETWEEN = {
  checks: [[
    '      - name: Las herramientas de lint, con las versiones fijas',
    '        run: npm ci --ignore-scripts --no-audit --no-fund --prefix build/lint',
  ], SHFMT_STEP, SHELL_TOOLS_STEP],
  'windows-pr': [SHFMT_STEP],
};
const QUALITY_JOB_NAME = 'Calidad del pedido';
// corre donde corre `checks`, y también con `checks` en rojo: el commit que trae la firma que faltaba hereda su verde
const QUALITY_IF = "needs.checks.result != 'skipped' && !cancelled()";
const FAST_PATH_JOBS = { checks: 'Node ${{ matrix.node }} · ${{ matrix.part }}', 'windows-pr': 'Windows en cada pedido · ${{ matrix.scenario }}', quality: QUALITY_JOB_NAME };
const FAST_PATH_IFS = { checks: FAST_PATH_IF_CHECKS, 'windows-pr': FAST_PATH_IF, quality: FAST_PATH_IF };
const FAST_PATH_GUARDS = { checks: FAST_PATH_GUARD_BASH, 'windows-pr': FAST_PATH_GUARD_PWSH, quality: FAST_PATH_GUARD_BASH };
// los permisos propios de cada uno de esos trabajos, en orden y nada más
const FAST_PATH_PERMISSIONS = { checks: ['contents: read', 'actions: read'], 'windows-pr': ['contents: read', 'actions: read'], quality: ['contents: read', 'actions: read', 'checks: read'] };
/**
 * El paso de la calidad del pedido (T-862), entero y con su sangría. El guion sale de la base: el del pedido podría decir
 * que sí. Una base que no se encuentra es rojo; una que todavía no trae el guion, no (es la de antes de que existiera). El
 * token va sólo acá y en el paso que decide si se hereda, y este trabajo no corre nada del pedido.
 */
const QUALITY_GATE = 'integrations/github/scripts/pr-quality-gate.js';
const QUALITY_STEP = [
  '      - name: Los hallazgos de calidad que agrega el pedido',
  '        env:',
  FAST_PATH_ENV,
  COVERAGE_TOKEN_LINE,
  '          BASE_REF: ${{ ' + CONTEXT + '.base_ref }}',
  '          BASE_SHA: ${{ ' + CONTEXT + '.event.merge_group.base_sha }}',
  '        run: |',
  FAST_PATH_GUARD_BASH,
  '          if [ "${GITHUB_EVENT_NAME}" != "pull_request" ] && [ "${GITHUB_EVENT_NAME}" != "merge_group" ]; then echo "fuera de un pedido y de la cola no hay nada que mirar"; exit 0; fi',
  '          BASE="$(git rev-parse --verify "${BASE_SHA:-origin/${BASE_REF}}^{commit}")" || { echo "::error::no pude correr: no encuentro la base"; exit 1; }',
  '          git cat-file -e "${BASE}:' + QUALITY_GATE + '" || { echo "::notice::la base todavía no trae ' + QUALITY_GATE + ': la calidad de este pedido no se exige"; exit 0; }',
  '          git show "${BASE}:' + QUALITY_GATE + '" > "${RUNNER_TEMP}/pr-quality-gate.js" || exit 1',
  '          cd "${RUNNER_TEMP}" && node pr-quality-gate.js',
];
// T-1886: el trabajo de las pruebas instala el Node exacto que fija el arnés, leído con jq (un dato, no código del pedido)
// de la lista del instalador; el número no se repite en el workflow
const PINNED_NODE_STEP = [
  '      - name: El Node fijo del arnés',
  '        id: node-fijo',
  '        shell: bash',
  '        run: |',
  `          VERSION="$(jq -er '.version' scripts/production/node-official.json)" || { echo "::error::no pude leer la versión de scripts/production/node-official.json"; exit 1; }`,
  '          [[ "${VERSION}" =~ ^v[0-9]+\\.[0-9]+\\.[0-9]+$ ]] || { echo "::error::scripts/production/node-official.json no trae una versión (vN.N.N)"; exit 1; }',
  '          echo "version=${VERSION}" >> "${GITHUB_OUTPUT}"',
];

/** El mayor del Node fijo del arnés (scripts/production/node-official.json, la lista del instalador): `{ major }` o `{ reason }`. */
function pinnedMajor() {
  const file = path.join(__dirname, '..', 'production', 'node-official.json');
  try {
    const m = /^v(\d+)\.\d+\.\d+$/.exec(JSON.parse(fs.readFileSync(file, 'utf8')).version);
    return m ? { major: m[1] } : { reason: `${file} no trae una versión (vN.N.N)` };
  } catch (e) { return { reason: `no pude leer ${file} (${e.code || e.message})` }; }
}

const READ_RUNS_PERMISSIONS = ['    permissions:', '      contents: read', '      actions: read'];

/** El disparador de un pedido: los de siempre más `ready_for_review`, que corre todo al sacarlo del borrador. */
const PR_TYPES = ['opened', 'synchronize', 'reopened', 'ready_for_review'];

/**
 * El freno de un pedido sin el guion de la revisión en la base: rojo «no pude correr», nunca los controles del pedido.
 * Está en la forma y la regla `base-controls` lo exige; con la sangría con que va en el paso.
 */
const BASE_SCRIPT_GUARD = '            git cat-file -e "${BASE}:scripts/ci/run-base-controls.sh" || { echo "::error::no pude correr: la base no trae scripts/ci/run-base-controls.sh; los controles de un pedido salen de la base, nunca del pedido"; exit 1; }';

/** Una línea `uses:` de la forma: la acción es fija; el sha completo y el tag del comentario son un patrón. */
const pinned = (prefix, action) => ({
  re: new RegExp(`^${`${prefix}${action}`.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}@[0-9a-f]{40} # v\\d+\\.\\d+\\.\\d+$`),
  shown: `${prefix}${action}@<sha de 40 hex> # vX.Y.Z`,
});

/** El título de cada ejecución: el del pedido y, al final, de qué pedido y contra qué base es. La CI y el análisis llevan el mismo. */
const RUN_NAME = `run-name: \${{ ${EVENT_NAME} == 'pull_request' && format('{0} · pedido {1} → {2}', ${CONTEXT}.event.pull_request.title, ${CONTEXT}.event.pull_request.number, ${CONTEXT}.base_ref) || '' }}`;

/**
 * LA FORMA del `ci.yml`: sus líneas de código (ni las vacías ni las que son sólo comentario), literales y en orden.
 * Cambiar el `ci.yml` es cambiar esto en el mismo commit (ver la cabecera).
 */
const SHAPE = [
  'name: public-ci',
  RUN_NAME,
  'on:',
  '  pull_request:',
  `    types: [${PR_TYPES.join(', ')}]`,
  '  push:',
  '    branches: [main]',
  '  merge_group:',
  'concurrency:',
  "  group: public-ci-${{ github.event_name == 'push' && github.actor == 'github-merge-queue[bot]' && github.sha || github.ref }}",
  "  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}",
  'permissions:',
  '  contents: read',
  'jobs:',
  '  checks:',
  '    name: Node ${{ matrix.node }} · ${{ matrix.part }}',
  `    if: ${JOB_IF}`,
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 90',
  ...READ_RUNS_PERMISSIONS,
  '    strategy:',
  '      fail-fast: false',
  '      matrix:',
  '        node: [24]',
  '        part: [checks, controls-bench, controls-bench-base, suites-1-of-5, suites-2-of-5, suites-3-of-5, suites-4-of-5, suites-5-of-5]',
  '    steps:',
  pinned('      - uses: ', 'actions/checkout'),
  '        with:',
  '          fetch-depth: 0',
  '          persist-credentials: false',
  ...PINNED_NODE_STEP,
  pinned('      - uses: ', 'actions/setup-node'),
  '        with:',
  '          node-version: ${{ steps.node-fijo.outputs.version }}',
  ...FAST_PATH_STEP(FAST_PATH_JOBS.checks, FAST_PATH_IF_CHECKS),
  '      - name: Las herramientas de lint, con las versiones fijas',
  '        run: npm ci --ignore-scripts --no-audit --no-fund --prefix build/lint',
  // el parser de referencia de la prueba diferencial de los lectores de comandos: versión y suma del módulo fijas
  ...SHFMT_STEP,
  ...SHELL_TOOLS_STEP,
  '      - name: Los pasos de la CI pública que le tocan a esta parte',
  '        env:',
  FAST_PATH_ENV,
  '          TYCON_PUBLIC_CI_OUT: ${{ runner.temp }}/public-ci',
  '          TYCON_PUBLIC_CI_PART: ${{ matrix.part }}',
  '          BASE_REF: ${{ github.base_ref || github.event.merge_group.base_ref }}',
  '          BASE_SHA: ${{ github.event.merge_group.base_sha }}',
  '          TYCON_COVERAGE_OUT: ${{ runner.temp }}/coverage/${{ matrix.part }}.lcov',
  '        run: |',
  FAST_PATH_GUARD_BASH,
  '          export TYCON_PUBLIC_CI_EVENT="${GITHUB_EVENT_NAME}"',
  '          if [ "${GITHUB_EVENT_NAME}" = "pull_request" ] || [ "${GITHUB_EVENT_NAME}" = "merge_group" ]; then',
  '            BASE="${BASE_SHA:-$(git rev-parse --verify "origin/${BASE_REF#refs/heads/}^{commit}")}" || exit 1',
  '            git cat-file -e "${BASE}^{commit}" || exit 1',
  BASE_SCRIPT_GUARD,
  '            git show "${BASE}:scripts/ci/public-ci.sh" > "${RUNNER_TEMP}/public-ci-base.sh"',
  '            if [ "${TYCON_PUBLIC_CI_PART}" = "controls-bench" ] && ! grep -q -- \'|controls-bench)\' "${RUNNER_TEMP}/public-ci-base.sh"; then',
  '              echo "la base todavía corre el banco de controles dentro de la parte checks: esta parte no tiene nada que correr"',
  '              exit 0',
  '            fi',
  '            if [ "${TYCON_PUBLIC_CI_PART}" = "controls-bench-base" ] && ! grep -q -- \'controls-bench-base)\' "${RUNNER_TEMP}/public-ci-base.sh"; then',
  '              echo "la base todavía no conoce la parte del banco de la base: esta parte no tiene nada que correr"',
  '              exit 0',
  '            fi',
  "            TYCON_FROM_FORK=\"$(BASE=\"${BASE}\" node -e 'const e = require(process.env.GITHUB_EVENT_PATH); let ajeno = true; if (e.pull_request) { const p = e.pull_request; ajeno = !(p.head && p.head.repo && p.head.repo.full_name === process.env.GITHUB_REPOSITORY); } else { try { const g = (...a) => require(\"child_process\").execFileSync(\"git\", a, { encoding: \"utf8\" }); const propias = new Set(g(\"for-each-ref\", \"--format=%(objectname) %(refname)\", \"refs/remotes/origin/\").split(\"\\n\").filter((l) => l && !/ refs\\/remotes\\/origin\\/(gh-readonly-queue\\/|HEAD$)/.test(l)).map((l) => l.split(\" \")[0])); const mezclas = g(\"rev-list\", \"--first-parent\", \"--parents\", process.env.BASE + \"..HEAD\").split(\"\\n\").filter(Boolean).map((l) => l.split(\" \")); ajeno = !mezclas.length || mezclas.some((p) => p.length !== 3 || !propias.has(p[2])); } catch (_e) { ajeno = true; } } process.stdout.write(String(ajeno))')\" || exit 1",
  "            export TYCON_FROM_FORK",
  '            bash "${RUNNER_TEMP}/public-ci-base.sh" --root . --clean-machine --range "${BASE}...HEAD" --base "${BASE}"',
  '          else',
  '            bash scripts/ci/public-ci.sh --clean-machine',
  '          fi',
  '      - name: La salida completa de cada paso (sólo si algo quedó en rojo)',
  '        if: failure()',
  '        env:',
  '          TYCON_PUBLIC_CI_OUT: ${{ runner.temp }}/public-ci',
  '        run: |',
  '          for f in "${TYCON_PUBLIC_CI_OUT}"/*.log "${TYCON_PUBLIC_CI_OUT}"/agent-skills-suites/*.log; do',
  '            [ -f "${f}" ] || continue',
  '            echo "::group::${f##*/}"',
  '            tr \'\\r\' \' \' < "${f}" | sed -e \':a\' -e \'s/::/: :/\' -e \'ta\' -e \':b\' -e \'s/##/# #/\' -e \'tb\'',
  '            echo "::endgroup::"',
  '          done',
  pinned('      - uses: ', 'actions/upload-artifact'),
  "        if: startsWith(matrix.part, 'suites-')",
  '        continue-on-error: true',
  '        timeout-minutes: 5',
  '        with:',
  '          name: coverage-${{ matrix.part }}',
  '          path: |',
  '            ${{ runner.temp }}/coverage/${{ matrix.part }}.lcov',
  '            ${{ runner.temp }}/coverage/${{ matrix.part }}.lcov.no-medida',
  '          if-no-files-found: ignore',
  '  installer-floor:',
  '    name: Node 22 · installer-floor',
  `    if: ${QUEUE_ONLY_IF}`,
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 60',
  '    steps:',
  pinned('      - uses: ', 'actions/checkout'),
  '        with:',
  '          fetch-depth: 0',
  '          persist-credentials: false',
  pinned('      - uses: ', 'actions/setup-node'),
  '        with:',
  '          node-version: 22',
  '      - name: Las suites de la instalación y la actualización, con el Node más viejo que acepta el instalador',
  '        env:',
  '          TYCON_PUBLIC_CI_OUT: ${{ runner.temp }}/public-ci',
  '          TYCON_PUBLIC_CI_PART: installer-floor',
  '        run: |',
  '          bash scripts/ci/public-ci.sh --clean-machine',
  '      - name: La salida completa de cada paso (sólo si algo quedó en rojo)',
  '        if: failure()',
  '        env:',
  '          TYCON_PUBLIC_CI_OUT: ${{ runner.temp }}/public-ci',
  '        run: |',
  '          for f in "${TYCON_PUBLIC_CI_OUT}"/*.log; do',
  '            [ -f "${f}" ] || continue',
  '            echo "::group::${f##*/}"',
  '            tr \'\\r\' \' \' < "${f}" | sed -e \':a\' -e \'s/::/: :/\' -e \'ta\' -e \':b\' -e \'s/##/# #/\' -e \'tb\'',
  '            echo "::endgroup::"',
  '          done',
  '  windows:',
  '    name: Windows · ${{ matrix.scenario }}',
  `    if: ${QUEUE_ONLY_IF}`,
  '    runs-on: windows-latest',
  '    timeout-minutes: 150',
  '    strategy:',
  '      fail-fast: false',
  '      matrix:',
  '        scenario: [all, waiver, old-node, npx]',
  '    steps:',
  pinned('      - uses: ', 'actions/checkout'),
  '        with:',
  '          fetch-depth: 0',
  '          persist-credentials: false',
  '      - name: Los comandos de la ejecución perdida en las tres consolas de Windows',
  '        run: |',
  '          node --test --test-name-pattern "T13 " skills/tycon-pipeline/scripts/tests/lost-run-loop.test.js',
  '          exit $LASTEXITCODE',
  '      - name: El ensayo de Windows de este escenario',
  '        env:',
  '          SCENARIO: ${{ matrix.scenario }}',
  '          WORK: ${{ runner.workspace }}\\tycon-rehearsal',
  '        run: |',
  '          node scripts/ci/windows-rehearsal.js --scenario "$env:SCENARIO" --work "$env:WORK"',
  '          exit $LASTEXITCODE',
  '  windows-pr:',
  '    name: Windows en cada pedido · ${{ matrix.scenario }}',
  `    if: ${JOB_IF}`,
  '    runs-on: windows-latest',
  '    timeout-minutes: 50',
  ...READ_RUNS_PERMISSIONS,
  '    strategy:',
  '      fail-fast: false',
  '      matrix:',
  `        scenario: [${WINDOWS_PR_SCENARIOS.join(', ')}]`,
  '    steps:',
  pinned('      - uses: ', 'actions/checkout'),
  '        with:',
  '          fetch-depth: 0',
  '          persist-credentials: false',
  ...FAST_PATH_STEP(FAST_PATH_JOBS['windows-pr']),
  ...SHFMT_STEP,
  '      - name: El escenario de Windows de este pedido',
  '        env:',
  FAST_PATH_ENV,
  '          SCENARIO: ${{ matrix.scenario }}',
  '          WORK: ${{ runner.temp }}\\windows-pr',
  `          TYCON_WINDOWS_PR_MODE: ${WINDOWS_PR_MODE}`,
  '        run: |',
  FAST_PATH_GUARD_PWSH,
  '          node scripts/ci/windows-pr.js --scenario "$env:SCENARIO" --work "$env:WORK" --mode "$env:TYCON_WINDOWS_PR_MODE"',
  '          exit $LASTEXITCODE',
  '  windows-bench:',
  '    name: Windows · banco · ${{ matrix.scenario }}',
  `    if: ${QUEUE_ONLY_IF}`,
  '    runs-on: windows-latest',
  '    timeout-minutes: 50',
  '    strategy:',
  '      fail-fast: false',
  '      matrix:',
  `        scenario: [${WINDOWS_BENCH_SCENARIOS.join(', ')}]`,
  '    steps:',
  pinned('      - uses: ', 'actions/checkout'),
  '        with:',
  '          fetch-depth: 0',
  '          persist-credentials: false',
  '      - name: Una parte del banco de controles en Windows',
  '        env:',
  '          SCENARIO: ${{ matrix.scenario }}',
  '          WORK: ${{ runner.temp }}\\windows-bench',
  `          TYCON_WINDOWS_PR_MODE: ${WINDOWS_PR_MODE}`,
  '        run: |',
  '          node scripts/ci/windows-pr.js --scenario "$env:SCENARIO" --work "$env:WORK" --mode "$env:TYCON_WINDOWS_PR_MODE"',
  '          exit $LASTEXITCODE',
  '  windows-bench-scope:',
  '    name: Windows · banco del pedido · ¿toca los frenos?',
  `    if: ${WINDOWS_BENCH_SCOPE_IF}`,
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 10',
  '    outputs:',
  '      corre: ${{ steps.mira.outputs.corre }}',
  '    steps:',
  pinned('      - uses: ', 'actions/checkout'),
  '        with:',
  '          fetch-depth: 0',
  '          persist-credentials: false',
  '      - name: Lo que toca el pedido',
  '        id: mira',
  '        env:',
  `          BASE_REF: \${{ ${CONTEXT}.base_ref }}`,
  '        run: |',
  '          if ! cambia="$(git diff --name-only --no-renames "origin/${BASE_REF}...HEAD")"; then echo "corre=si" >> "${GITHUB_OUTPUT}"; echo "no pude leer lo que cambia el pedido: el banco corre"; exit 0; fi',
  `          if printf '%s\\n' "\${cambia}" | grep -v '\\.md$' | grep -E ${WINDOWS_BENCH_PR_PATHS} > /dev/null; then echo "corre=si" >> "\${GITHUB_OUTPUT}"; echo "toca los frenos: el banco corre, sólo avisando"; exit 0; fi`,
  '          echo "corre=no" >> "${GITHUB_OUTPUT}"',
  '          echo "no toca los frenos, el banco ni lo que el banco usa en Windows: el banco no corre en el pedido"',
  '  windows-bench-pr:',
  '    name: Windows · banco del pedido (avisa) · ${{ matrix.scenario }}',
  '    needs: [windows-bench-scope]',
  `    if: ${WINDOWS_BENCH_PR_IF}`,
  '    runs-on: windows-latest',
  '    timeout-minutes: 50',
  '    strategy:',
  '      fail-fast: false',
  '      matrix:',
  `        scenario: [${WINDOWS_BENCH_SCENARIOS.join(', ')}]`,
  '    steps:',
  pinned('      - uses: ', 'actions/checkout'),
  '        with:',
  '          fetch-depth: 0',
  '          persist-credentials: false',
  '      - name: Una parte del banco de controles en Windows, sólo avisando',
  '        env:',
  '          SCENARIO: ${{ matrix.scenario }}',
  '          WORK: ${{ runner.temp }}\\windows-bench',
  '        run: |',
  '          node scripts/ci/windows-pr.js --scenario "$env:SCENARIO" --work "$env:WORK" --mode warn',
  '          if ($LASTEXITCODE -ne 0) { Write-Output "::warning::no pude ensayar $env:SCENARIO (salió $LASTEXITCODE): en el pedido es un aviso; en la cola, windows-bench frena" }',
  '          exit 0',
  '  quality:',
  `    name: ${QUALITY_JOB_NAME}`,
  `    if: ${QUALITY_IF}`,
  '    needs: [checks]',
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 50',
  '    permissions:',
  ...FAST_PATH_PERMISSIONS.quality.map((p) => `      ${p}`),
  '    steps:',
  pinned('      - uses: ', 'actions/checkout'),
  '        with:',
  '          fetch-depth: 0',
  '          persist-credentials: false',
  ...FAST_PATH_STEP(FAST_PATH_JOBS.quality),
  ...QUALITY_STEP,
  '  coverage-xml:',
  '    needs: [checks]',
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 20',
  '    outputs:',
  '      xml: ${{ steps.xml.outputs.xml }}',
  '    steps:',
  pinned('      - uses: ', 'actions/checkout'),
  '        continue-on-error: true',
  '        timeout-minutes: 5',
  '        with:',
  '          fetch-depth: 0',
  '          persist-credentials: false',
  pinned('      - uses: ', 'actions/download-artifact'),
  '        continue-on-error: true',
  '        timeout-minutes: 4',
  '        with:',
  '          pattern: coverage-suites-*',
  '          merge-multiple: true',
  '          path: ${{ runner.temp }}/coverage',
  '      - name: La cobertura de las partes suites, en Cobertura XML',
  '        id: xml',
  '        continue-on-error: true',
  '        timeout-minutes: 4',
  '        run: |',
  '          set -- "${RUNNER_TEMP}"/coverage/*.lcov',
  '          if [ -n "$(find "${RUNNER_TEMP}/coverage" -name \'*.no-medida\' 2>/dev/null)" ]; then',
  '            echo "::notice::la cobertura no se mide en este pedido: corren sólo las suites de lo que toca, y una medición parcial se leería como una caída (la mide la cola de merge)"',
  '          elif [ -e "$1" ]; then',
  '            cat "$@" > "${RUNNER_TEMP}/coverage.lcov"',
  '            if node scripts/ci/lcov-to-xml.js "${RUNNER_TEMP}/coverage.lcov" --out coverage.xml --root .; then echo "xml=si" >> "${GITHUB_OUTPUT}"; exit 0; fi',
  '            echo "::warning::no pude armar coverage.xml con la cobertura de las partes: esta ejecución no sube su cobertura"',
  '          else',
  '            echo "::warning::ninguna parte de las suites dejó su cobertura: esta ejecución no la mide (el registro de cada parte dice por qué)"',
  '          fi',
  '          echo "xml=no" >> "${GITHUB_OUTPUT}"',
  pinned('      - uses: ', 'actions/upload-artifact'),
  '        continue-on-error: true',
  '        timeout-minutes: 4',
  '        with:',
  '          name: coverage-cobertura',
  '          path: coverage.xml',
  '          if-no-files-found: ignore',
  '  public-ci:',
  `    if: always() && (${AFTER_QUEUE})`,
  '    needs: [checks, installer-floor, windows, windows-pr, windows-bench, quality, coverage-xml]',
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 10',
  '    permissions:',
  '      contents: read',
  '      code-quality: write',
  '    steps:',
  '      - name: Todos los jobs terminaron bien',
  '        env:',
  "          RESULTS: ${{ join(needs.*.result, ' ') }}",
  '          CHECKS: ${{ needs.checks.result }}',
  '          WINDOWS_PR: ${{ needs.windows-pr.result }}',
  '          QUALITY: ${{ needs.quality.result }}',
  '          DRAFT: ${{ github.event.pull_request.draft == true }}',
  '        run: |',
  '          if [ "${DRAFT}" = "true" ]; then echo "::error::pedido en borrador: la CI no corrió; corre entera al sacarlo del borrador"; exit 1; fi',
  '          echo "resultados: ${RESULTS}"',
  '          [ -n "${RESULTS}" ] || exit 1',
  '          if [ "${GITHUB_EVENT_NAME}" = "pull_request" ]; then',
  '            [ "${CHECKS}" = "success" ] || exit 1',
  '            [ "${WINDOWS_PR}" = "success" ] || exit 1',
  '            [ "${QUALITY}" = "success" ] || exit 1',
  '            for r in ${RESULTS}; do',
  '              [ "${r}" = "success" ] || [ "${r}" = "skipped" ] || exit 1',
  '            done',
  '            exit 0',
  '          fi',
  '          for r in ${RESULTS}; do',
  '            [ "${r}" = "success" ] || exit 1',
  '          done',
  pinned('      - uses: ', 'actions/download-artifact'),
  "        if: needs.coverage-xml.outputs.xml == 'si'",
  '        continue-on-error: true',
  '        timeout-minutes: 3',
  '        with:',
  '          name: coverage-cobertura',
  pinned('      - uses: ', 'actions/upload-code-coverage'),
  "        if: needs.coverage-xml.outputs.xml == 'si'",
  '        continue-on-error: true',
  '        timeout-minutes: 5',
  '        with:',
  '          file: coverage.xml',
  '          language: JavaScript',
  '          label: code-coverage/node',
  '          fail-on-error: false',
  '  coverage-main:',
  `    if: ${COVERAGE_MAIN_IF}`,
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 10',
  '    permissions:',
  '      contents: read',
  '      actions: read',
  '      code-quality: write',
  '    steps:',
  '      - name: La cobertura que armó la cola para este commit (coverage-cobertura)',
  '        continue-on-error: true',
  '        timeout-minutes: 4',
  '        env:',
  COVERAGE_TOKEN_LINE,
  '        run: |',
  '          for intento in 1 2 3 4 5 6; do',
  "            RUN=\"$(gh run list --repo \"${GITHUB_REPOSITORY}\" --workflow ci.yml --event merge_group --commit \"${GITHUB_SHA}\" --limit 1 --json databaseId --jq '.[0].databaseId // empty')\" || RUN=\"\"",
  '            if [ -n "${RUN}" ] && gh run download "${RUN}" --repo "${GITHUB_REPOSITORY}" --name coverage-cobertura --dir .; then exit 0; fi',
  '            sleep 20',
  '          done',
  '          echo "::warning::no encontré la cobertura de la cola para ${GITHUB_SHA}: main queda sin la de este commit"',
  '          exit 1',
  pinned('      - uses: ', 'actions/upload-code-coverage'),
  '        continue-on-error: true',
  '        timeout-minutes: 5',
  '        with:',
  '          file: coverage.xml',
  '          language: JavaScript',
  '          label: code-coverage/node',
  '          fail-on-error: false',
];

/**
 * LA FORMA de `version-tag.yml` (`--tagger`): el workflow que le pone la etiqueta con su número a la versión del día
 * (scripts/ci/version-tag.js). Es el ÚNICO con permiso de escritura, y sólo en su job: corre cuando la noche de Windows
 * termina en verde sobre `main`, o a mano con la prueba corta y la aprobación (nunca con el código de un pedido), uno por vez, y no lee ningún secreto (empuja la etiqueta con la credencial que
 * deja el checkout). Cambiarlo es cambiar esto en el mismo commit, como el `ci.yml`.
 * Después de etiquetar publica la versión de la semana (scripts/ci/weekly-release.js), y ése es el único paso con el token de
 * la corrida: crear una release es una llamada a la API, no un empuje. Es el mismo token que ya deja el checkout, en un
 * renglón fijo (`TAGGER_TOKEN_LINE`); la regla `secrets` lo deja pasar ahí y en ningún otro lado.
 */
const TAGGER_TOKEN_LINE = '          GITHUB_TOKEN: ${{ github.token }}';
const TAGGER_RELEASE_RUN = '        run: node scripts/ci/weekly-release.js --sha "${TAG_SHA}"';
/** ¿El renglón `i` es el token del paso que publica la versión de la semana? El renglón fijo, y su paso corre ese guion. */
function isWeeklyReleaseToken(lines, i) {
  if (lines[i].raw !== TAGGER_TOKEN_LINE) return false;
  for (let j = i + 1; j < lines.length; j++) {
    if (/^\s*-\s/.test(lines[j].raw)) return false;
    if (/^\s*run:/.test(lines[j].raw)) return lines[j].raw === TAGGER_RELEASE_RUN;
  }
  return false;
}
// T-1908: el que etiqueta y el que publica instalan, como el trabajo de las pruebas, el Node exacto que fija el arnés: el
// mismo paso `node-fijo` (PINNED_NODE_STEP) y setup-node con su versión, no «la última 24.x»
const RELEASE_PINNED_NODE_SETUP = [
  ...PINNED_NODE_STEP,
  '      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0',
  '        with:',
  '          node-version: ${{ steps.node-fijo.outputs.version }}',
];
const TAGGER_SHAPE = [
  'name: version-tag',
  'on:',
  '  workflow_run:',
  '    workflows: [windows-nightly]',
  '    types: [completed]',
  '    branches: [main]',
  '  workflow_dispatch:',
  'permissions:',
  '  contents: read',
  'jobs:',
  '  windows-short:',
  `    if: ${CONTEXT}.event_name == 'workflow_dispatch' && ${CONTEXT}.ref == 'refs/heads/main'`,
  '    runs-on: windows-latest',
  '    timeout-minutes: 50',
  '    strategy:',
  '      matrix:',
  '        scenario: [install-pwsh, update-published, brakes-by-shell]',
  '    steps:',
  '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
  '        with:',
  '          fetch-depth: 0',
  '          persist-credentials: false',
  '      - name: La prueba corta de Windows',
  '        env:',
  '          SCENARIO: ${{ matrix.scenario }}',
  '          WORK: ${{ runner.temp }}\\windows-short',
  '        run: |',
  '          node scripts/ci/windows-pr.js --scenario "$env:SCENARIO" --work "$env:WORK" --mode block',
  '          exit $LASTEXITCODE',
  '  urgent-approval:',
  '    needs: [windows-short]',
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 10',
  '    environment: urgent-version',
  '    steps:',
  '      - name: La versión urgente está aprobada',
  '        run: echo "versión urgente aprobada para ${GITHUB_SHA}"',
  '  tag:',
  '    needs: [urgent-approval]',
  `    if: \${{ !cancelled() && (${CONTEXT}.event.workflow_run.conclusion == 'success' || needs.urgent-approval.result == 'success') }}`,
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 10',
  '    concurrency:',
  '      group: version-tag',
  '      cancel-in-progress: false',
  '    env:',
  `      TAG_SHA: \${{ ${CONTEXT}.event.workflow_run.head_sha || ${CONTEXT}.sha }}`,
  '    permissions:',
  '      contents: write',
  '    steps:',
  // con permiso de escritura, las acciones van con el sha EXACTO (no un patrón: uno de un fork también tiene 40 hex):
  // cambiar de versión es cambiar esto
  '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
  '        with:',
  '          fetch-depth: 0',
  ...RELEASE_PINNED_NODE_SETUP,
  '      - name: La etiqueta con el número de esta versión',
  '        run: node scripts/ci/version-tag.js tag --sha "${TAG_SHA}"',
  // después de etiquetar: si falla, la etiqueta ya está. El token de la corrida sólo acá (TAGGER_TOKEN_LINE)
  '      - name: La versión de la semana, si pasaron 7 días desde la última',
  '        env:',
  TAGGER_TOKEN_LINE,
  '          MAINTAINER_LOGINS: ${{ vars.MAINTAINER_LOGINS }}',
  TAGGER_RELEASE_RUN,
];

/**
 * LA FORMA de `npm-publish.yml` (`--publisher`): el workflow que publica el instalador de npm
 * (scripts/setup/npm/) con trusted publishing. Es el ÚNICO que pide la identidad de la corrida (`id-token: write`), y sólo
 * en su job: corre en un push a `main` que toca la carpeta del paquete o a mano sobre `main`, nunca en un pedido; se
 * habilita con la variable de repositorio `NPM_PUBLISH_ENABLED=true` (sin ella, salteado en verde con un aviso; con ella,
 * cualquier error es rojo); no lee ningún secreto; instala npm en una versión EXACTA; mira lo ya publicado antes de
 * publicar y publica EN ETAPAS (`npm stage publish`: la aprueba una persona con 2FA). Sus pasos de shell los corre
 * npm-publish-workflow.test.js con un npm de mentira. Cambiarlo es cambiar esto en el mismo commit.
 */
const NPM_PINNED = '11.19.1';   // ≥ 11.15.0 (lo pide `npm stage publish`); nunca @latest: es la cadena de suministro
const PUBLISHER_SHAPE = [
  'name: npm-publish',
  'on:',
  '  push:',
  '    branches: [main]',
  '    paths:',
  "      - 'scripts/setup/npm/**'",
  '  workflow_dispatch:',
  'concurrency:',
  '  group: npm-publish',
  '  cancel-in-progress: false',
  'permissions:',
  '  contents: read',
  'jobs:',
  // la habilitación: una VARIABLE de repositorio (no un secreto), leída en un job sin la identidad de la corrida; sin ella
  // el que publica sale salteado, en verde, con el aviso de qué falta configurar
  '  enabled:',
  "    if: github.ref == 'refs/heads/main'",
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 5',
  '    outputs:',
  '      enabled: ${{ steps.flag.outputs.enabled }}',
  '    steps:',
  '      - name: La publicación está habilitada',
  '        id: flag',
  '        env:',
  '          ENABLED: ${{ vars.NPM_PUBLISH_ENABLED }}',
  '        run: |',
  '          set -euo pipefail',
  '          if [ "${ENABLED:-}" = "true" ]; then',
  '            echo "enabled=yes" >> "${GITHUB_OUTPUT}"',
  '            exit 0',
  '          fi',
  '          echo "::warning::falta configurar npm: la organización tyconsa, el publicador de confianza (TYCON-SA / tycon-harness / npm-publish.yml, sólo en etapas) y la variable de repositorio NPM_PUBLISH_ENABLED=true. No se publica nada (tareas del dueño, story 8.40)"',
  '          echo "enabled=no" >> "${GITHUB_OUTPUT}"',
  '  publish:',
  '    needs: enabled',
  "    if: needs.enabled.outputs.enabled == 'yes'",
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 15',
  '    permissions:',
  '      contents: read',
  '      id-token: write',
  '    steps:',
  // con la identidad de la corrida, las acciones van con el sha EXACTO, como en el que etiqueta
  '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1',
  '        with:',
  '          persist-credentials: false',
  ...RELEASE_PINNED_NODE_SETUP,
  '      - name: npm en una versión exacta',
  '        run: |',
  '          set -euo pipefail',
  `          npm install -g npm@${NPM_PINNED}`,
  '          have="$(npm --version)"',
  `          if [ "\${have}" != "${NPM_PINNED}" ]; then`,
  `            echo "::error::npm viejo o distinto: hay \${have} y la publicación en etapas pide npm ${NPM_PINNED} (11.15.0 o más)"`,
  '            exit 1',
  '          fi',
  '          echo "npm ${have}"',
  '      - name: El paquete, la versión y lo que ya está publicado',
  '        id: preflight',
  '        run: |',
  '          set -euo pipefail',
  '          cp LICENSE scripts/setup/npm/LICENSE',
  '          cd scripts/setup/npm',
  "          name=\"$(node -p \"require('./package.json').name\")\"",
  "          version=\"$(node -p \"require('./package.json').version\")\"",
  // ¿la versión ya está? La lista de versiones del paquete: E404 es «el paquete no existe» (la primera publicación, que
  // también va en etapas); otro error, o una respuesta que no se entiende, es rojo; listada, se compara la integridad
  '          if ! npm view "${name}" versions --json > "${RUNNER_TEMP}/npm-versions.json" 2> "${RUNNER_TEMP}/npm-view.err"; then',
  "            if grep -q 'E404' \"${RUNNER_TEMP}/npm-versions.json\" \"${RUNNER_TEMP}/npm-view.err\"; then",
  '              echo "${name} todavía no existe en npm: es la primera publicación, en etapas"',
  '              echo "publish=yes" >> "${GITHUB_OUTPUT}"',
  '              exit 0',
  '            fi',
  '            echo "::error::no pude preguntarle al registro por ${name}: $(head -c 400 "${RUNNER_TEMP}/npm-view.err")"',
  '            exit 1',
  '          fi',
  '          listed=0',
  `          node -e 'const v=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit([].concat(v).includes(process.argv[2])?0:3)' "\${RUNNER_TEMP}/npm-versions.json" "\${version}" || listed=$?`,
  '          if [ "${listed}" = 3 ]; then',
  '            echo "${name}@${version} es nueva: se publica en etapas"',
  '            echo "publish=yes" >> "${GITHUB_OUTPUT}"',
  '            exit 0',
  '          fi',
  '          if [ "${listed}" != 0 ]; then',
  '            echo "::error::no entiendo la lista de versiones de ${name} que contestó el registro: $(head -c 400 "${RUNNER_TEMP}/npm-versions.json")"',
  '            exit 1',
  '          fi',
  '          seen="$(npm view "${name}@${version}" dist.integrity)"',
  "          mine=\"$(npm pack --dry-run --json | node -e 'let s=\"\";process.stdin.on(\"data\",(d)=>{s+=d}).on(\"end\",()=>{process.stdout.write(JSON.parse(s)[0].integrity)})')\"",
  '          if [ -n "${seen}" ] && [ "${mine}" = "${seen}" ]; then',
  '            echo "${name}@${version} ya publicada con este mismo contenido: no hay nada que publicar"',
  '            echo "publish=no" >> "${GITHUB_OUTPUT}"',
  '            exit 0',
  '          fi',
  '          echo "::error::${name}@${version} ya está publicada con otro contenido: subí version en scripts/setup/npm/package.json"',
  '          exit 1',
  '      - name: Publicar en etapas (la aprueba una persona con 2FA)',
  "        if: steps.preflight.outputs.publish == 'yes'",
  '        working-directory: scripts/setup/npm',
  // con la publicación habilitada, CUALQUIER error es rojo (también la identidad que npm no acepta: E401/E403/OIDC)
  '        run: |',
  '          set -euo pipefail',
  '          npm stage publish',
];

/**
 * LA FORMA de `code-scanning.yml` (`--code-scanning`): el análisis de CodeQL. Corre con `pull_request` (también desde un
 * fork, una vez aprobada la corrida: sólo lectura y sin secretos), en la cola y en el push a main; en un pedido en
 * borrador no corre. Sube los resultados (`security-events: write`), así que el checkout no deja la credencial guardada.
 * Analiza los tres lenguajes de la configuración de fábrica sin compilar, con sus mismas categorías.
 */
const SCANNING_SHAPE = [
  'name: code-scanning',
  RUN_NAME,
  'on:',
  '  pull_request:',
  `    types: [${PR_TYPES.join(', ')}]`,
  '  push:',
  '    branches: [main]',
  '  merge_group:',
  'concurrency:',
  '  group: code-scanning-${{ github.ref }}',
  "  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}",
  'permissions:',
  '  contents: read',
  '  actions: read',
  '  security-events: write',
  'jobs:',
  '  analyze:',
  '    name: Analyze (${{ matrix.language }})',
  `    if: ${NOT_DRAFT}`,
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 60',
  '    strategy:',
  '      fail-fast: false',
  '      matrix:',
  '        language: [actions, javascript-typescript, python]',
  '    steps:',
  pinned('      - uses: ', 'actions/checkout'),
  '        with:',
  '          persist-credentials: false',
  pinned('      - uses: ', 'github/codeql-action/init'),
  '        id: init',
  '        with:',
  '          languages: ${{ matrix.language }}',
  '          build-mode: none',
  pinned('      - uses: ', 'github/codeql-action/analyze'),
  '        with:',
  '          category: /language:${{ matrix.language }}',
  // el aviso de los hallazgos de calidad que el pedido agrega (scripts/ci/new-quality-findings.js): nunca rojo
  '      - name: Calidad nueva del pedido (aviso, no frena)',
  "        if: (github.event_name == 'pull_request' || github.event_name == 'merge_group') && matrix.language == 'javascript-typescript'",
  '        continue-on-error: true',
  '        env:',
  '          CODEQL: ${{ steps.init.outputs.codeql-path }}',
  '          GROUP_BASE: ${{ github.event.merge_group.base_sha }}',
  '        run: |',
  '          git fetch --no-tags --depth=2 origin "${GITHUB_SHA}" || true',
  '          if [ -n "${GROUP_BASE}" ]; then git fetch --no-tags --depth=1 origin "${GROUP_BASE}" || true; fi',
  '          BASE="$(git rev-parse --verify --quiet "${GROUP_BASE:-${GITHUB_SHA}^1}")" || BASE=""',
  '          timeout 900 "${CODEQL}" database analyze "${RUNNER_TEMP}/codeql_databases/javascript" codeql/javascript-queries:codeql-suites/javascript-code-quality.qls --format=sarif-latest --output="${RUNNER_TEMP}/calidad.sarif" --threads=0 || true',
  '          node scripts/ci/new-quality-findings.js --sarif "${RUNNER_TEMP}/calidad.sarif" --base "${BASE}"',
];

/** Los únicos workflows del repo público: la CI, el que etiqueta, el que publica el instalador de npm y el análisis de
 *  CodeQL. Otro archivo en `.github/workflows/` es rojo (lo mira scripts/tests/version-by-merge.test.js). */
// `site-image.yml` publica la imagen del sitio; su control (sus reglas propias y dos de las de acá) vive en
// scripts/tests/site-image-workflow.test.js
const WORKFLOWS = ['ci.yml', 'version-tag.yml', 'npm-publish.yml', 'site-image.yml', 'code-scanning.yml', 'windows-nightly.yml'];

/**
 * LA FORMA de `windows-nightly.yml` (`--windows-nightly`): todo Windows, cada noche (T-1101). Corre a la hora fija y a
 * mano, nunca en un pedido; sólo lee el repo, sin secretos y sin dejar la credencial guardada. `scenarios` corre una
 * máquina por escenario de scripts/ci/windows-pr.js: las suites portables y los ensayos (sin las
 * `brake-suites`, que ya están en las suites); `rehearsal`, el ensayo del instalador; `bench`, el banco de controles. Con `block`: una falla nueva es una
 * noche en rojo, y sin la noche en verde no sale versión.
 */
// escritos: la regla `nightly-parts` los compara con los guiones
const NIGHTLY_SCENARIOS = [...Array.from({ length: 24 }, (_, i) => `suites-${i + 1}-of-24`), 'install-pwsh', 'install-gitbash', 'update-published', 'edges', 'brakes-by-shell'];
const NIGHTLY_REHEARSALS = ['all', 'waiver', 'old-node', 'npx'];
const NIGHTLY_CRON = "    - cron: '17 0 * * *'";
const NIGHTLY_TRIGGERS = [
  '  schedule:',
  NIGHTLY_CRON,
  '  workflow_dispatch:',
  '    inputs:',
  '      suites:',
  "        description: 'Vacío, la noche entera. O rutas de scripts/tests/suites.json, separadas por coma: corre sólo esas'",
  '        required: false',
  '        type: string',
];
const NIGHTLY_FULL_IF = '    if: ${{ !inputs.suites }}';
// la programada, todas a la vez; a mano, un tope: dos ramas juntas no llenan las máquinas de la organización
const nightlyParallel = (full, manual) => `      max-parallel: \${{ ${EVENT_NAME} == 'schedule' && ${full} || ${manual} }}`;
const NIGHTLY_CHECKOUT = [
  pinned('      - uses: ', 'actions/checkout'),
  '        with:',
  '          fetch-depth: 0',
  '          persist-credentials: false',
];
const NIGHTLY_SHAPE = [
  'name: windows-nightly',
  "run-name: ${{ inputs.suites && 'windows-nightly · PARCIAL, no cuenta como noche' || 'windows-nightly' }}",
  'on:',
  ...NIGHTLY_TRIGGERS,
  'concurrency:',
  `  group: windows-nightly-\${{ ${EVENT_NAME} }}-\${{ ${CONTEXT}.ref }}\${{ inputs.suites && '-suites' || '' }}`,
  '  cancel-in-progress: false',
  'permissions:',
  '  contents: read',
  'jobs:',
  '  scenarios:',
  NIGHTLY_FULL_IF,
  '    name: Windows de noche · ${{ matrix.scenario }}',
  '    runs-on: windows-latest',
  '    timeout-minutes: 50',
  '    strategy:',
  '      fail-fast: false',
  nightlyParallel(NIGHTLY_SCENARIOS.length, 18),
  '      matrix:',
  `        scenario: [${NIGHTLY_SCENARIOS.join(', ')}]`,
  '    steps:',
  ...NIGHTLY_CHECKOUT,
  ...SHFMT_STEP,
  '      - name: Un escenario de Windows',
  '        env:',
  '          SCENARIO: ${{ matrix.scenario }}',
  '          WORK: ${{ runner.temp }}\\windows-pr',
  '        run: |',
  '          if ("$env:SCENARIO" -like \'suites-*\') { npm ci --ignore-scripts --no-audit --no-fund --prefix build/lint }',
  '          node scripts/ci/windows-pr.js --scenario "$env:SCENARIO" --work "$env:WORK" --mode block',
  '          exit $LASTEXITCODE',
  '  rehearsal:',
  NIGHTLY_FULL_IF,
  '    name: Windows de noche · instalador · ${{ matrix.scenario }}',
  '    runs-on: windows-latest',
  '    timeout-minutes: 150',
  '    strategy:',
  '      fail-fast: false',
  nightlyParallel(NIGHTLY_REHEARSALS.length, 2),
  '      matrix:',
  `        scenario: [${NIGHTLY_REHEARSALS.join(', ')}]`,
  '    steps:',
  ...NIGHTLY_CHECKOUT,
  '      - name: Los comandos de la ejecución perdida en las tres consolas de Windows',
  '        run: |',
  '          node --test --test-name-pattern "T13 " skills/tycon-pipeline/scripts/tests/lost-run-loop.test.js',
  '          exit $LASTEXITCODE',
  '      - name: El ensayo de Windows de este escenario',
  '        env:',
  '          SCENARIO: ${{ matrix.scenario }}',
  '          WORK: ${{ runner.workspace }}\\tycon-rehearsal',
  '        run: |',
  '          node scripts/ci/windows-rehearsal.js --scenario "$env:SCENARIO" --work "$env:WORK"',
  '          exit $LASTEXITCODE',
  // el banco de controles entero, en las partes de windows-pr.js (BENCH_SCENARIOS): la regla `nightly-bench` las compara
  '  bench:',
  NIGHTLY_FULL_IF,
  '    name: Windows de noche · ${{ matrix.scenario }}',
  '    runs-on: windows-latest',
  '    timeout-minutes: 50',
  '    strategy:',
  '      fail-fast: false',
  nightlyParallel(WINDOWS_BENCH_SCENARIOS.length, 4),
  '      matrix:',
  `        scenario: [${WINDOWS_BENCH_SCENARIOS.join(', ')}]`,
  '    steps:',
  pinned('      - uses: ', 'actions/checkout'),
  '        with:',
  '          fetch-depth: 0',
  '          persist-credentials: false',
  // el banco corre los frenos con el Node de la máquina: el Node exacto que fija el arnés (T-1886). En Windows, el jq
  // termina la línea con «\r\n»: el paso saca el «\r» antes de validar la versión
  ...PINNED_NODE_STEP.slice(0, 5),
  `          VERSION="\${VERSION%$'\\r'}"`,
  ...PINNED_NODE_STEP.slice(5),
  pinned('      - uses: ', 'actions/setup-node'),
  '        with:',
  '          node-version: ${{ steps.node-fijo.outputs.version }}',
  '      - name: Una parte del banco de controles en Windows',
  '        env:',
  '          SCENARIO: ${{ matrix.scenario }}',
  '          WORK: ${{ runner.temp }}\\windows-bench',
  '        run: |',
  '          node scripts/ci/windows-pr.js --scenario "$env:SCENARIO" --work "$env:WORK" --mode block',
  '          exit $LASTEXITCODE',
  '  named:',
  '    if: ${{ inputs.suites }}',
  '    name: Windows · ${{ matrix.scenario }} (parcial, no cuenta como noche)',
  '    runs-on: windows-latest',
  '    timeout-minutes: 50',
  '    strategy:',
  '      fail-fast: false',
  '      matrix:',
  '        scenario: [named-suites-1-of-2, named-suites-2-of-2]',
  '    steps:',
  ...NIGHTLY_CHECKOUT,
  ...SHFMT_STEP,
  '      - name: Las suites nombradas',
  '        env:',
  '          SCENARIO: ${{ matrix.scenario }}',
  '          SUITES: ${{ inputs.suites }}',
  '          WORK: ${{ runner.temp }}\\windows-pr',
  '        run: |',
  '          npm ci --ignore-scripts --no-audit --no-fund --prefix build/lint',
  '          node scripts/ci/windows-pr.js --scenario "$env:SCENARIO" --work "$env:WORK" --mode block --suites "$env:SUITES"',
  '          exit $LASTEXITCODE',
];

/**
 * Un `\r` que no va seguido de `\n`, un tabulador o un carácter de control: los de C0 menos `\n` y `\r`, DEL, y los tres
 * saltos de línea de Unicode (NEL, separador de línea y separador de párrafo: 0x85, 0x2028 y 0x2029). Los dos últimos se
 * arman por código para que este archivo no los lleve escritos.
 */
const ODD_CHARACTER = new RegExp(`\\r(?!\\n)|[\\x00-\\x09\\x0B\\x0C\\x0E-\\x1F\\x7F\\x85${String.fromCharCode(0x2028, 0x2029)}]`);

/** Lo primero que el archivo tiene distinto de la forma, dicho para una persona; null si coincide. */
function shapeProblem(text, shape = SHAPE) {
  // Antes de partir en líneas: lo que YAML lee distinto que un lector por texto. Para YAML un `\r` suelto (y U+0085,
  // U+2028, U+2029 en algunos lectores) es un salto de línea: detrás de un comentario esconde una línea entera.
  const odd = ODD_CHARACTER.exec(text);
  if (odd) {
    const n = text.slice(0, odd.index).split('\n').length;
    const what = odd[0] === '\r' ? 'un retorno de carro suelto (sin `\\n` detrás)' : odd[0] === '\t' ? 'un tabulador'
      : `un carácter de control (U+${odd[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')})`;
    return `línea ${n}: hay ${what}; YAML lo lee distinto que un lector por texto`;
  }
  // sólo espacios cuentan como sangría: una línea que «parece» vacía o comentario con otro blanco adelante es código
  const code = [];
  text.split(/\r?\n/).forEach((raw, i) => { if (!/^ *(#|$)/.test(raw)) code.push({ n: i + 1, raw }); });
  const shown = (w) => (typeof w === 'string' ? w : w.shown);
  for (let k = 0; k < Math.max(code.length, shape.length); k++) {
    const have = code[k];
    const want = shape[k];
    if (!want) return `línea ${have.n}: sobra «${have.raw}» (la forma termina en la línea anterior)`;
    if (!have) return `falta «${shown(want)}» después de la línea ${code.length ? code[code.length - 1].n : 0} (el archivo termina antes que la forma)`;
    if (!(typeof want === 'string' ? have.raw === want : want.re.test(have.raw))) return `línea ${have.n}: hay «${have.raw}» y la forma espera «${shown(want)}»`;
  }
  return null;
}

/** El archivo, línea por línea: número, sangría, texto sin los bordes, y si es código (ni vacía ni sólo comentario). */
function read(text) {
  return text.split(/\r?\n/).map((raw, i) => {
    const body = raw.trim();
    return { n: i + 1, raw, body, indent: raw.length - raw.trimStart().length, code: body !== '' && !body.startsWith('#') };
  });
}

/** El valor de una línea `clave: valor`, sin el comentario del final. */
const valueOf = (body) => body.replace(/^[^:]*:/, '').replace(/\s+#.*$/, '').trim();
const unquote = (s) => s.trim().replace(/^["']|["']$/g, '');

/** Las líneas de código que cuelgan de la línea `i` (más sangría), hasta la primera con igual o menos sangría. */
function blockOf(lines, i) {
  const out = [];
  for (let j = i + 1; j < lines.length; j++) {
    if (!lines[j].code) continue;
    if (lines[j].indent <= lines[i].indent) break;
    out.push(lines[j]);
  }
  return out;
}
/** La línea de código de la que cuelga la línea `i`: la anterior más cercana con menos sangría; null si no hay. */
function parentOf(lines, i) {
  for (let j = i - 1; j >= 0; j--) if (lines[j].code && lines[j].indent < lines[i].indent) return lines[j];
  return null;
}
/** De un bloque, las líneas hijas directas (las de menor sangría); de un bloque vacío, ninguna. */
function childrenOf(block) {
  if (!block.length) return [];
  const min = Math.min(...block.map((l) => l.indent));
  return block.filter((l) => l.indent === min);
}
/** El índice de la línea de código, sin sangría, que abre la clave `key` (con o sin comillas); -1 si no hay una sola. */
function topLevel(lines, key) {
  const re = new RegExp(`^["']?${key}["']?\\s*:`);
  const found = lines.filter((l) => l.code && l.indent === 0 && re.test(l.body));
  return found.length === 1 ? lines.indexOf(found[0]) : -1;
}
/** Una lista escrita en la misma línea (`[a, b]`), suelta (`a`) o como bloque (`- a`), debajo de la línea `i`. */
function listAt(lines, i) {
  const v = valueOf(lines[i].body);
  if (v.startsWith('[') && v.endsWith(']')) return v.slice(1, -1).split(',').map(unquote).filter(Boolean);
  if (v) return [unquote(v)];
  return blockOf(lines, i).filter((l) => l.body.startsWith('- ')).map((l) => unquote(l.body.slice(2).replace(/\s+#.*$/, '')));
}
const at = (ls) => ls.map((l) => l.n).join(', ');
/**
 * Las líneas `scenario:` del trabajo `job` de windows-nightly.yml (el que cuelga de `jobs:` con ese nombre). Ninguna si el
 * trabajo no está, o si `jobs:` no está una sola vez.
 */
function nightlyMatrix(lines, job) {
  return nightlyJob(lines, job).filter((l) => /^scenario\s*:/.test(l.body));
}
/** Las líneas de código del trabajo `job` de windows-nightly.yml; ninguna si no está una sola vez debajo de `jobs:`. */
function nightlyJob(lines, job) {
  const j = topLevel(lines, 'jobs');
  if (j < 0) return [];
  const own = childrenOf(blockOf(lines, j)).filter((l) => new RegExp(`^["']?${job}["']?\\s*:\\s*$`).test(l.body));
  return own.length === 1 ? blockOf(lines, lines.indexOf(own[0])) : [];
}

/** Las líneas del job `id` (vacío si no está). */
function jobBlock(lines, id) {
  const i = topLevel(lines, 'jobs');
  if (i < 0) return [];
  const job = childrenOf(blockOf(lines, i)).find((l) => unquote(l.body.replace(/\s*:.*$/, '')) === id);
  return job ? blockOf(lines, lines.indexOf(job)) : [];
}

/**
 * El paso que decide si se hereda (T-737) dentro del job `id`: su línea `- name:` y lo que cuelga de ella. Vacío si el
 * job no lo tiene una sola vez.
 */
function fastPathStep(lines, id) {
  const job = jobBlock(lines, id);
  const heads = job.filter((l) => l.raw === FAST_PATH_STEP('')[0]);
  if (heads.length !== 1) return [];
  return [heads[0], ...blockOf(lines, lines.indexOf(heads[0]))];
}

/** Los renglones del paso que mira la calidad del pedido (QUALITY_STEP), dentro de su trabajo, o []. */
function qualityStep(lines) {
  const heads = jobBlock(lines, 'quality').filter((l) => l.raw === QUALITY_STEP[0]);
  return heads.length === 1 ? [heads[0], ...blockOf(lines, lines.indexOf(heads[0]))] : [];
}

// un renglón que baja algo de la red con una herramienta que no reintenta sola: un corte de un minuto del otro lado tira
// el pedido de la cola (la base de sumas de Go lo hacía). `go install` y `docker pull` van dentro de un bucle de intentos
// (`for intento in …; do … && break`) o pasan por el ayudante único de reintento de scripts/ci; curl, wget e
// Invoke-WebRequest, por el ayudante o con el reintento de su herramienta. npm reintenta solo (fetch-retries). Un paso que
// corre antes del public-ci.sh de la base (el parser de referencia) usa el bucle: ahí no corre código del pedido. La usan
// esta regla, en todos los workflows, y la prueba de las descargas de la CI (scripts/tests/ci-downloads.test.js), sobre
// toda la CI del arnés. La ruta del ayudante no va entre comillas en este archivo: run-base-controls.sh tomaría todo
// archivo nombrado así por parte de la regla.
// Un reintento es de dos intentos o más: `--retry 0`, `--tries=1` o `-MaximumRetryCount 0` no cuentan. El bucle cuenta
// sólo si sale con error en el último intento (`exit` o `return` distinto de 0 antes del `done`): sin eso termina en 0 y
// el paso sigue sin lo que no bajó. El ayudante exime sólo su comando, no lo que va después de un `;`, `&&`, `||` o `|`.
const RETRY_LOOP_HEAD = /^for intento in [^;\s]+(?:\s+[^;\s]+)+; do\b/; // dos intentos o más
const VIA_HELPER = /(?:^|[\s/])with-retry\.js\s+--tries\s+(?:[2-9]|[1-9]\d+)\b/; // dos intentos o más
const HELPER = 'el ayudante de reintento de scripts/ci («with-retry», con --tries N --pause S --)';
const LOOP = 'dentro de `for intento in 1 2 3; do … && break`, con una salida con error en el último intento,';
// un texto entre comillas corre como comando cuando es el de `-c`, `-Command`, `eval` o un `run:` de una línea, o cuando
// empieza con una descarga
const RUNS_QUOTED_AFTER = /(?:^|\s)(?:-[A-Za-z]*c|-Command|eval|run:)\s*$/; // -c, -lc, -ec, -xc…
const STARTS_WITH_DOWNLOAD = /^\s*(?:curl|wget|go\s+install|docker\s+(?:image\s+)?pull|Invoke-WebRequest|iwr)\b/;
/** De un texto entre comillas dobles, sólo lo que corre: cada `$( … )` y cada `` ` … ` ``, separados por un espacio. */
function runsInside(s) {
  const parts = [];
  for (let k = 0; k < s.length; k++) {
    if (s[k] === '`') {
      const j = s.indexOf('`', k + 1);
      parts.push(s.slice(k, j < 0 ? s.length : j + 1));
      k = j < 0 ? s.length : j;
    } else if (s[k] === '$' && s[k + 1] === '(') {
      let depth = 0;
      let j = k + 1;
      for (; j < s.length; j++) {
        if (s[j] === '(') depth++;
        else if (s[j] === ')' && --depth === 0) break;
      }
      parts.push(s.slice(k, j + 1));
      k = j;
    }
  }
  return parts.join(' ');
}
/**
 * Lo que corre de un renglón: sin el comentario del final (un `#` después de un espacio, fuera de comillas) y sin el
 * texto entre comillas que no ejecuta nada (el de un `echo`); de un texto entre comillas dobles quedan sólo sus `$( … )`
 * y sus comillas invertidas, que corren. Así un mensaje o un comentario que nombra curl no cuenta como una descarga. Un
 * texto entre comillas que corre como comando (RUNS_QUOTED_AFTER, STARTS_WITH_DOWNLOAD) queda entero, y una comilla sin
 * cerrar queda como un carácter más: no tapa lo que sigue.
 */
function commandText(body) {
  let out = '';
  for (let k = 0; k < body.length; k++) {
    const c = body[k];
    if (c === '\\') { out += body.slice(k, k + 2); k++; continue; }
    if (c === '#' && (k === 0 || /\s/.test(body[k - 1]))) break;
    if (c === "'" || c === '"') {
      let j = k + 1;
      while (j < body.length && body[j] !== c) j += c === '"' && body[j] === '\\' ? 2 : 1;
      if (j >= body.length) { out += c; continue; }
      const inner = body.slice(k + 1, j);
      if (RUNS_QUOTED_AFTER.test(out) || STARTS_WITH_DOWNLOAD.test(inner)) out += `${c}${commandText(inner)}${c}`;
      else out += c === '"' ? `"${runsInside(inner)}"` : "''";
      k = j;
      continue;
    }
    out += c;
  }
  return out;
}
/**
 * Los comandos de un texto ya limpio: lo separado por `;`, `&&`, `||`, `|` o un `&` suelto (el de mandar al fondo, no
 * el de `2>&1` ni `&>`), fuera de comillas. Con `keepAnd`, una cadena de `&&` queda junta.
 */
function commandsOf(text, keepAnd = false) {
  const out = [];
  let cur = '';
  let quote = null;
  const cut = () => { out.push(cur); cur = ''; };
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (quote) { cur += c; if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (c === '&' && text[k + 1] === '&') { if (keepAnd) cur += '&&'; else cut(); k++; continue; }
    if (c === '&' && (/[<>]/.test(text[k - 1] || '') || text[k + 1] === '>')) { cur += c; continue; }
    if (c === ';' || c === '|' || c === '&') { cut(); if (c === '|' && text[k + 1] === '|') k++; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}
/** Lo que corre antes que el comando: cada `$( … )` y cada `` ` … ` `` de su texto. */
function substitutionsOf(cmd) {
  return [...(cmd.match(/\$\([^()]*\)/g) || []).map((s) => s.slice(2, -1)), ...(cmd.match(/`[^`]*`/g) || []).map((s) => s.slice(1, -1))];
}
/**
 * Si el bucle sale con error en su último intento: un `exit` o `return` distinto de 0 en un renglón que compara el
 * intento con el último valor de la lista (`"${intento}" = 3`, `-eq 3`), antes del `done` que cierra el bucle (esté
 * donde esté en el renglón). `lines`: lo que sigue al `&& break`, primero lo del mismo renglón.
 */
function lastTryFails(lines, last) {
  const isLast = new RegExp(`\\bintento\\}?"?\\s*(?:==?|-eq|-ge)\\s*"?${last}\\b`);
  for (const l of lines.slice(0, 4)) {
    const cmds = commandsOf(commandText(l));
    const end = cmds.findIndex((c) => /^\s*done\b/.test(c));
    const inside = (end >= 0 ? cmds.slice(0, end) : cmds).join(' ; ');
    const raw = end >= 0 ? l.slice(0, l.search(/(?:^|[;\s])done\b/) + 1) : l;
    if (/\b(?:exit|return)\s+[1-9]/.test(inside) && isLast.test(raw)) return true;
    if (end >= 0) return false;
  }
  return false;
}
/**
 * Qué le falta a un renglón de código que baja algo de la red, o null. `previous` y `following`: los renglones de código
 * de antes y de después (el bucle de intentos se juzga con los dos).
 */
function downloadWithoutRetry(raw, previous = [], following = []) {
  const body = commandText(raw);
  // en un bucle de intentos que sale con error, se reintenta sólo la cadena de `&&` que termina en el `break`
  let rest = body;
  const brk = body.indexOf(' && break');
  const head = [body, ...previous.slice(-3).reverse()].map((p) => p.match(RETRY_LOOP_HEAD)).find(Boolean);
  if (brk >= 0 && head) {
    const last = head[0].replace(/; do$/, '').trim().split(/\s+/).pop();
    const afterRaw = raw.slice(raw.indexOf(' && break') + ' && break'.length);
    const after = body.slice(brk + ' && break'.length);
    if (lastTryFails([afterRaw, ...following], last)) rest = [...commandsOf(body.slice(0, brk), true).slice(0, -1), after].join(' ; ');
  }
  for (const cmd of commandsOf(rest)) {
    if (VIA_HELPER.test(cmd)) {
      // el ayudante reintenta su comando, no lo que corre antes de lanzarlo
      for (const inner of substitutionsOf(cmd)) {
        const falta = downloadWithoutRetry(inner);
        if (falta) return falta;
      }
      continue;
    }
    if (/\bgo install\b/.test(cmd)) return `\`go install\` sin reintento: va ${LOOP} o por ${HELPER}`;
    if (/\bdocker\s+(?:image\s+)?pull\b/.test(cmd)) return `\`docker pull\` sin reintento: va ${LOOP} o por ${HELPER}`;
    if (/\bcurl\b/.test(cmd) && !/\s--retry\s+[1-9]/.test(cmd)) return `\`curl\` sin \`--retry N\` de 1 o más (o por ${HELPER})`;
    if (/\bwget\b/.test(cmd) && !/\s--tries=(?:[2-9]|[1-9]\d+)\b/.test(cmd)) return `\`wget\` sin \`--tries=N\` de 2 o más (o por ${HELPER})`;
    if (/\b(Invoke-WebRequest|iwr)\b/.test(cmd) && !/\s-MaximumRetryCount\s+[1-9]/.test(cmd)) return `\`Invoke-WebRequest\` sin \`-MaximumRetryCount N\` de 1 o más (o por ${HELPER})`;
  }
  return null;
}
const NETWORK_RETRY = {
  id: 'network-retry',
  check(lines) {
    const code = lines.filter((l) => l.code);
    for (let i = 0; i < code.length; i++) {
      const falta = downloadWithoutRetry(code[i].body, code.slice(Math.max(0, i - 3), i).map((l) => l.body), code.slice(i + 1, i + 4).map((l) => l.body));
      if (falta) return `${falta} (línea ${code[i].n}); un corte de la red del otro lado tira el pedido de la cola (T-1555)`;
    }
    return null;
  },
};

const RULES = [
  NETWORK_RETRY,
  {
    id: 'triggers',
    check(lines) {
      const i = topLevel(lines, 'on');
      if (i < 0) return 'no hay un único `on:` arriba de todo';
      if (valueOf(lines[i].body)) return `\`on:\` se escribe como bloque, con un disparador por línea (línea ${lines[i].n})`;
      const kids = childrenOf(blockOf(lines, i));
      const names = kids.map((l) => l.body.replace(/\s*:.*$/, '')).sort();
      if (names.join(',') !== 'merge_group,pull_request,push') return `los disparadores son pull_request, merge_group y push, y hay: ${names.join(', ') || 'ninguno'}`;
      // el pedido, con `ready_for_review`: sin él, sacar un pedido del borrador no corre nada y queda con el rojo del borrador
      const pr = lines.indexOf(kids.find((l) => l.body.startsWith('pull_request')));
      const inPr = childrenOf(blockOf(lines, pr));
      if (inPr.map((l) => l.body.replace(/\s*:.*$/, '')).join(',') !== 'types') return `\`pull_request\` lleva sólo \`types: [${PR_TYPES.join(', ')}]\` (línea ${lines[pr].n})`;
      const types = listAt(lines, lines.indexOf(inPr[0]));
      if (types.join(',') !== PR_TYPES.join(',')) return `\`pull_request\` corre en ${PR_TYPES.join(', ')}, y dice: ${types.join(', ') || 'nada'} (línea ${inPr[0].n})`;
      const push = lines.indexOf(kids.find((l) => l.body.startsWith('push')));
      const inPush = childrenOf(blockOf(lines, push));
      const keys = inPush.map((l) => l.body.replace(/\s*:.*$/, ''));
      if (keys.join(',') !== 'branches') return `\`push\` lleva sólo \`branches: [main]\` (línea ${lines[push].n})`;
      const branches = listAt(lines, lines.indexOf(inPush[0]));
      if (branches.join(',') !== 'main') return `\`push\` corre sólo en main, y dice: ${branches.join(', ') || 'nada'} (línea ${inPush[0].n})`;
      return null;
    },
  },
  {
    id: 'pull-request-target',
    check(lines) {
      const hits = lines.filter((l) => /pull_request_target/i.test(l.raw));
      return hits.length ? `aparece \`pull_request_target\` (línea ${at(hits)}): corre el código del pull request con los permisos del repo` : null;
    },
  },
  {
    id: 'secrets',
    check(lines) {
      // el contexto de secretos, y el token por cualquier camino: con punto, por índice, o volcando el contexto entero
      // salvo el renglón fijo del trabajo `coverage-main`, literal y dentro de ese trabajo, y el mismo renglón dentro del
      // paso que decide si se hereda (T-737) y del que mira la calidad (T-862)
      const main = jobBlock(lines, 'coverage-main');
      const heredar = Object.keys(FAST_PATH_JOBS).flatMap((id) => fastPathStep(lines, id));
      const calidad = qualityStep(lines);
      const hits = lines.filter((l) => !(l.raw === COVERAGE_TOKEN_LINE && (main.includes(l) || heredar.includes(l) || calidad.includes(l)))
        && (/\bsecrets\b/i.test(l.raw) || /\bgithub\s*\.\s*token\b/i.test(l.raw)
        || /\bgithub\s*\[/i.test(l.raw) || /\btojson\s*\(\s*github\s*\)/i.test(l.raw)));
      return hits.length ? `lee un secreto (línea ${at(hits)}): la CI pública no usa ninguno` : null;
    },
  },
  {
    id: 'uses-by-sha',
    check(lines) {
      // la clave `uses` venga detrás de lo que venga (un espacio, `{`, `[`, una coma, una comilla): no una lista de formas
      const uses = lines.filter((l) => l.code && /(^|[^A-Za-z0-9_-])uses["']?\s*:/.test(l.body));
      const pinned = /^(?:-\s+)?uses:\s+[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+@[0-9a-f]{40}\s+#\s*v\d+(?:\.\d+){0,2}$/;
      const bad = uses.filter((l) => !pinned.test(l.body));
      return bad.length ? `\`uses:\` sin fijar por el sha completo de su commit con el tag como comentario (línea ${at(bad)})` : null;
    },
  },
  {
    id: 'permissions',
    check(lines) {
      const all = lines.filter((l) => l.code && /^(?:-\s+)?["']?permissions["']?\s*:/.test(l.body));
      // el bloque de arriba, y a lo sumo uno en cada trabajo que sube la cobertura (T-588): `public-ci` y `coverage-main`
      const propio = (id) => {
        const job = jobBlock(lines, id);
        return all.filter((l) => l.indent === 4 && job.includes(l) && childrenOf(job).includes(l));
      };
      const own = propio('public-ci');
      const delMain = propio('coverage-main');
      // los que leen la ejecución de la punta anterior (T-737)
      const leen = Object.keys(FAST_PATH_JOBS).map((id) => [id, propio(id)]);
      const deLosQueLeen = leen.flatMap(([, ls]) => ls);
      const top = all.filter((l) => !own.includes(l) && !delMain.includes(l) && !deLosQueLeen.includes(l));
      if (top.length !== 1 || top[0].indent !== 0 || own.length > 1 || delMain.length > 1 || leen.some(([, ls]) => ls.length > 1)) {
        return all.length ? `\`permissions\` va una vez arriba de todo y, aparte, sólo en los trabajos \`public-ci\`, \`coverage-main\`, \`checks\`, \`windows-pr\` y \`quality\` (línea ${at(all)})` : 'falta `permissions: contents: read` arriba de todo';
      }
      const inside = (l) => blockOf(lines, lines.indexOf(l)).map((x) => x.body.replace(/\s+#.*$/, ''));
      const arriba = inside(top[0]);
      if (valueOf(top[0].body) || arriba.length !== 1 || !/^contents:\s*read$/.test(arriba[0])) {
        return `\`permissions\` lleva \`contents: read\` y nada más (línea ${top[0].n})`;
      }
      // el de `public-ci`: leer el repo y subir la cobertura de código, y nada más
      if (own.length) {
        const suyo = inside(own[0]);
        if (valueOf(own[0].body) || suyo.length !== 2 || !/^contents:\s*read$/.test(suyo[0]) || !/^code-quality:\s*write$/.test(suyo[1])) {
          return `el trabajo \`public-ci\` lleva \`contents: read\` y \`code-quality: write\` y nada más (línea ${own[0].n})`;
        }
      }
      // un trabajo con el permiso de subir no hace checkout ni corre código del repo (T-597): el XML lo arma `coverage-xml`
      const corre = [...jobBlock(lines, 'public-ci'), ...jobBlock(lines, 'coverage-main')]
        .filter((l) => l.code && (/uses:\s+actions\/checkout@/.test(l.body) || /(^|[\s;&|(])(node|bash|sh|python3?|npx|npm)\s/.test(l.body)));
      if (corre.length) return `un trabajo con \`code-quality: write\` hace checkout o corre código del repo (línea ${at(corre)}): eso va en \`coverage-xml\`, sin permisos`;
      // los de `checks`, `windows-pr` y `quality`: leer el repo, las ejecuciones y, el último, las anotaciones; nada más
      for (const [id, ls] of leen) {
        if (!ls.length) continue;
        const suyo = inside(ls[0]);
        if (valueOf(ls[0].body) || suyo.join('|') !== FAST_PATH_PERMISSIONS[id].join('|')) {
          return `el trabajo \`${id}\` lleva ${FAST_PATH_PERMISSIONS[id].map((p) => `\`${p}\``).join(', ')} y nada más (línea ${ls[0].n})`;
        }
      }
      // el de `coverage-main`: además, leer las corridas, para bajar la cobertura que armó la cola
      if (delMain.length) {
        const suyo = inside(delMain[0]);
        if (valueOf(delMain[0].body) || suyo.join('|') !== 'contents: read|actions: read|code-quality: write') {
          return `el trabajo \`coverage-main\` lleva \`contents: read\`, \`actions: read\` y \`code-quality: write\` y nada más (línea ${delMain[0].n})`;
        }
      }
      return null;
    },
  },
  {
    id: 'fetch-depth',
    check(lines) {
      const checkouts = lines.filter((l) => l.code && /uses:\s+actions\/checkout@/.test(l.body));
      if (!checkouts.length) return 'no hay un paso con actions/checkout';
      const bad = checkouts.filter((l) => {
        // el paso: desde el `- ` que lo abre (puede ser esta misma línea) hasta la próxima línea con su sangría o menos
        let start = lines.indexOf(l);
        while (start > 0 && !(lines[start].code && lines[start].body.startsWith('- ') && lines[start].indent <= l.indent)) start--;
        return !blockOf(lines, start).some((x) => /^fetch-depth:\s*0$/.test(x.body.replace(/\s+#.*$/, '')));
      });
      return bad.length ? `el checkout no trae la historia completa: falta \`fetch-depth: 0\` (línea ${at(bad)})` : null;
    },
  },
  {
    id: 'node-matrix',
    check(lines) {
      const matrix = lines.filter((l) => l.code && /^node:\s*\[.*\]/.test(l.body));
      const versions = matrix.length === 1 ? listAt(lines, lines.indexOf(matrix[0])).sort() : [];
      // la matriz nombra el trabajo con el mayor del Node fijo del arnés: si la lista sube de mayor, el nombre la sigue
      const pin = pinnedMajor();
      if (!pin.major) return `no sé qué Node fija el arnés: ${pin.reason}`;
      if (versions.join(',') !== pin.major) return `la matriz es \`node: [${pin.major}]\`, el mayor del Node fijo del arnés (scripts/production/node-official.json)${matrix.length ? ` (línea ${at(matrix)})` : ''}`;
      // la lista tiene que colgar de `strategy: matrix:`; en cualquier otra clave es una lista suelta y el job corre una sola vez
      const parents = [parentOf(lines, lines.indexOf(matrix[0]))];
      parents.push(parents[0] ? parentOf(lines, lines.indexOf(parents[0])) : null);
      if (!parents[0] || !/^matrix\s*:$/.test(parents[0].body.replace(/\s+#.*$/, '')) || !parents[1] || !/^strategy\s*:$/.test(parents[1].body.replace(/\s+#.*$/, ''))) {
        return `\`node: [${pin.major}]\` no cuelga de \`strategy: matrix:\` (línea ${at(matrix)}): así no es una matriz`;
      }
      // el piso del instalador: un solo `node-version: 22`, y sólo dentro del job `installer-floor`
      const floorJob = jobBlock(lines, 'installer-floor');
      const installed = lines.filter((l) => l.code && /^node-version\s*:/.test(l.body));
      const floor = installed.filter((l) => valueOf(l.body) === '22');
      if (floor.length !== 1 || !floorJob.includes(floor[0])) return `el job \`installer-floor\` instala Node 22 (el piso del instalador), una vez y sólo ahí${floor.length ? ` (línea ${at(floor)})` : ''}`;
      // T-1886: el que se instala es el fijo del arnés, el que lee el paso `node-fijo`; `matrix.node` sería «la última 24.x»
      const bad = installed.filter((l) => l !== floor[0] && !/^\$\{\{\s*steps\.node-fijo\.outputs\.version\s*\}\}$/.test(valueOf(l.body)));
      if (installed.length < 2 || bad.length) return `el Node que se instala es el fijo del arnés: \`node-version: \${{ steps.node-fijo.outputs.version }}\`${bad.length ? ` (línea ${at(bad)})` : ''}`;
      return null;
    },
  },
  {
    id: 'range',
    check(lines) {
      const calls = lines.filter((l) => l.code && INVOCATION.test(l.body));
      // desde la rama destino, o desde la base que corre los controles (que en un pedido es la punta de esa rama)
      const ranged = calls.filter((l) => /--range[ =]["']?(?:origin\/\S+|\$\{BASE\})\.\.\.HEAD\b/.test(l.body));
      // el evento se mira donde se elige el rango: `quality` y los `if:` de otros pasos también lo nombran, para otra cosa
      const enChecks = jobBlock(lines, 'checks').filter((l) => !/^if\s*:/.test(l.body));
      const onPr = enChecks.some((l) => l.code && /(GITHUB_EVENT_NAME|github\.event_name)\b.*=.*\bpull_request\b/.test(l.body));
      if (!ranged.length) return 'ninguna llamada a public-ci.sh lleva `--range origin/<base>...HEAD`';
      if (!onPr) return 'no se ve que `--range` se pase cuando el evento es pull_request';
      // la cola de merge prueba lo mismo que un pedido: sin `--range` ahí, el freno de nombres no corre antes de main
      const onQueue = enChecks.some((l) => l.code && /(GITHUB_EVENT_NAME|github\.event_name)\b.*=.*\bmerge_group\b/.test(l.body));
      if (!onQueue) return 'no se ve que `--range` se pase cuando el evento es merge_group (la cola de merge)';
      return null;
    },
  },
  {
    // En un pedido y en la cola los controles salen de la base: corre el public-ci.sh de la base (sacado con `git show`),
    // con `--base`, y en la cola la base es la del grupo. El hueco que queda (un pedido que borra esto corre su propio
    // ci.yml) lo dice guides/harness-pieces.md §scripts/ci/run-base-controls.sh.
    id: 'base-controls',
    check(lines) {
      const code = lines.filter((l) => l.code).map((l) => l.body);
      // cada job que corre el guion de la base lo saca de la base: tantas líneas `git show` como llamadas (el piso
      // del instalador también lo corre de la base)
      const shows = code.filter((b) => b === 'git show "${BASE}:scripts/ci/public-ci.sh" > "${RUNNER_TEMP}/public-ci-base.sh"').length;
      const baseRuns = code.filter((b) => /^bash "\$\{RUNNER_TEMP\}\/public-ci-base\.sh" /.test(b)).length;
      if (!shows || shows < baseRuns) return 'el public-ci.sh que corre en un pedido no sale de la base (`git show "${BASE}:scripts/ci/public-ci.sh"`)';
      if (!code.some((b) => /^bash "\$\{RUNNER_TEMP\}\/public-ci-base\.sh" .* --base "\$\{BASE\}"$/.test(b))) return 'el public-ci.sh de la base no corre con `--base "${BASE}"`';
      // el rango sale de la misma base: en la cola, desde main se colarían los cambios del grupo de adelante
      if (!code.some((b) => /^bash "\$\{RUNNER_TEMP\}\/public-ci-base\.sh" .* --range "\$\{BASE\}\.\.\.HEAD" /.test(b))) return 'el public-ci.sh de la base no corre con `--range "${BASE}...HEAD"` (el rango sale de la misma base)';
      if (!code.some((b) => b === 'git cat-file -e "${BASE}^{commit}" || exit 1')) return 'una base que no se lee no frena antes de elegir qué guion corre (`git cat-file -e "${BASE}^{commit}" || exit 1`)';
      // sin el guion en la base, rojo: ninguna llamada al public-ci.sh del pedido con `--range` (la rama que corre los
      // controles del propio pedido)
      if (!code.some((b) => b === BASE_SCRIPT_GUARD.trim())) return 'una base sin scripts/ci/run-base-controls.sh no frena en rojo «no pude correr»';
      const own = lines.filter((l) => l.code && /^bash scripts\/ci\/public-ci\.sh .*--range\b/.test(l.body));
      if (own.length) return `en un pedido corre el public-ci.sh del pedido (línea ${at(own)}): los controles salen de la base, nunca del pedido`;
      // la de `checks`, que es quien los corre: `quality` lleva la suya
      if (!jobBlock(lines, 'checks').some((l) => l.code && l.body === 'BASE_SHA: ${{ github.event.merge_group.base_sha }}')) return 'en la cola la base no es la del grupo (`BASE_SHA: ${{ github.event.merge_group.base_sha }}`)';
      return null;
    },
  },
  {
    id: 'clean-machine',
    check(lines) {
      const calls = lines.filter((l) => l.code && INVOCATION.test(l.body));
      if (!calls.length) return 'ningún paso corre `bash scripts/ci/public-ci.sh`';
      const bad = calls.filter((l) => !/\s--clean-machine(\s|$)/.test(l.body));
      return bad.length ? `una llamada a public-ci.sh va sin \`--clean-machine\` (línea ${at(bad)})` : null;
    },
  },
  {
    id: 'aggregate-job',
    check(lines) {
      // `continue-on-error` deja pasar un rojo. Se acepta sólo en un PASO de la cobertura (T-588): en el trabajo
      // `public-ci`, después del paso del veredicto, que ya decidió; en otro trabajo, uno que sólo mueve la cobertura
      // (dice `coverage` y no corre public-ci.sh, una prueba ni el ensayo). Nunca a nivel de trabajo
      const veredicto = lines.findIndex((l) => l.code && /needs\.\*\.result/.test(l.body));
      const delVeredicto = jobBlock(lines, 'public-ci');
      const deCobertura = COVERAGE_JOBS.flatMap((id) => jobBlock(lines, id));
      const tolerant = lines.filter((l) => {
        if (!l.code || !/continue-on-error/.test(l.body)) return false;
        const paso = parentOf(lines, lines.indexOf(l));
        if (l.body !== 'continue-on-error: true' || !paso || !paso.body.startsWith('- ')) return true;
        const texto = [paso, ...blockOf(lines, lines.indexOf(paso))].map((x) => x.body).join('\n');
        if (delVeredicto.includes(l)) return veredicto < 0 || !delVeredicto.includes(lines[veredicto]) || lines.indexOf(paso) < veredicto;
        return (!/coverage/.test(texto) && !deCobertura.includes(l)) || /public-ci\.sh|node --test|windows-rehearsal|windows-pr/.test(texto);
      });
      if (tolerant.length) return `\`continue-on-error\` deja pasar un rojo (línea ${at(tolerant)}): sólo va en un paso de la cobertura`;
      // y lleva su propio tope (T-597): un paso colgado llega al tope del trabajo, y un trabajo cancelado es rojo
      const sinTope = lines.filter((l) => {
        if (!l.code || l.body !== 'continue-on-error: true') return false;
        const paso = parentOf(lines, lines.indexOf(l));
        return !blockOf(lines, lines.indexOf(paso)).some((x) => x.indent === l.indent && /^timeout-minutes:\s*\d+$/.test(x.body));
      });
      if (sinTope.length) return `un paso con \`continue-on-error\` sin su \`timeout-minutes\` (línea ${at(sinTope)}): colgado, se lleva el trabajo entero`;
      const i = topLevel(lines, 'jobs');
      if (i < 0) return 'no hay un único `jobs:` arriba de todo';
      const jobs = childrenOf(blockOf(lines, i));
      const ids = jobs.map((l) => unquote(l.body.replace(/\s*:.*$/, '')));
      const job = jobs[ids.indexOf('public-ci')];
      if (!job) return `falta el job \`public-ci\`, el chequeo con nombre estable (hay: ${ids.join(', ') || 'ninguno'})`;
      const block = blockOf(lines, lines.indexOf(job));
      const kids = childrenOf(block);
      const kid = (key) => kids.find((l) => new RegExp(`^${key}\\s*:`).test(l.body));
      const name = kid('name');
      if (name && unquote(valueOf(name.body)) !== 'public-ci') return `el job \`public-ci\` se muestra con otro nombre (línea ${name.n}): el chequeo exigido dejaría de llegar`;
      const cond = kid('if');
      if (!cond || !/^(\$\{\{\s*)?always\(\)(\s*&&.*?)?(\s*\}\})?$/.test(valueOf(cond.body))) return 'el job `public-ci` lleva `if: always()`: sin eso se saltea cuando otro falla, y un chequeo salteado cuenta como aprobado';
      const needs = kid('needs');
      const waits = needs ? listAt(lines, lines.indexOf(needs)) : [];
      // `coverage-main` corre sólo en el push a main de la cola, cuando éste se saltea: esperarlo lo dejaría rojo en todo lo demás
      const missing = ids.filter((id) => id !== 'public-ci' && id !== 'coverage-main' && !WINDOWS_BENCH_PR_JOBS.includes(id) && !waits.includes(id));
      if (missing.length) return `el job \`public-ci\` no depende (\`needs\`) de: ${missing.join(', ')}`;
      // el banco del pedido sólo avisa (T-1527): si el veredicto lo esperara, el pedido esperaría al banco entero
      const avisos = waits.filter((id) => WINDOWS_BENCH_PR_JOBS.includes(id));
      if (avisos.length) return `el job \`public-ci\` no espera (\`needs\`) a ${avisos.join(', ')}: el banco del pedido sólo avisa`;
      const text = block.map((l) => l.body).join('\n');
      // la lista entera (`needs.*.result`): nombrar el resultado de algunos jobs uno por uno no alcanza, porque uno que se
      // suma después quedaría sin mirar
      const looks = /needs\.\*\.result/.test(text);
      if (!looks || !/\bsuccess\b/.test(text) || !/\bexit 1\b/.test(text)) return 'el job `public-ci` no mira el resultado de cada job (`needs.*.result`) ni falla si alguno no dio `success`';
      return null;
    },
  },
  {
    id: 'parts',
    check(lines) {
      const decl = lines.filter((l) => l.code && /^part\s*:/.test(l.body));
      if (decl.length !== 1) {
        return decl.length ? `hay más de una lista \`part:\` (línea ${at(decl)})` : 'falta la lista `part:` de la matriz: la ejecución no se reparte en partes que juntas sean la entera';
      }
      const parts = listAt(lines, lines.indexOf(decl[0]));
      const fixedParts = ['checks', 'controls-bench', 'controls-bench-base'];
      const n = parts.filter((p) => !fixedParts.includes(p)).length;
      const want = [...fixedParts, ...Array.from({ length: n }, (_, k) => `suites-${k + 1}-of-${n}`)];
      if (!n || parts.join(',') !== want.join(',')) {
        return `la matriz parte la ejecución en \`checks\`, \`controls-bench\`, \`controls-bench-base\` y \`suites-1-of-<n>\` … \`suites-<n>-of-<n>\`, todas, en orden y una vez (una que falta deja pasos sin correr: sin \`controls-bench\`, el banco de controles; sin \`controls-bench-base\`, el banco con los casos de la base), y dice: ${parts.join(', ') || 'nada'} (línea ${decl[0].n})`;
      }
      const all = lines.filter((l) => l.code && /^TYCON_PUBLIC_CI_PART\s*:/.test(l.body));
      // la única parte fija es la del piso del instalador, dentro de su job
      const floorJob = jobBlock(lines, 'installer-floor');
      const fixed = all.filter((l) => valueOf(l.body) === 'installer-floor' && floorJob.includes(l));
      const env = all.filter((l) => !fixed.includes(l));
      if (env.length !== 1 || !/^\$\{\{\s*matrix\.part\s*\}\}$/.test(valueOf(env[0].body))) {
        return `la parte que corre cada trabajo sale de la matriz: \`TYCON_PUBLIC_CI_PART: \${{ matrix.part }}\`${env.length ? ` (línea ${at(env)})` : ''}`;
      }
      return null;
    },
  },
  {
    id: 'after-queue',
    check(lines) {
      const i = topLevel(lines, 'jobs');
      if (i < 0) return 'no hay un único `jobs:` arriba de todo';
      const jobs = childrenOf(blockOf(lines, i));
      if (!jobs.length) return 'no hay ningún job';
      const bad = jobs.filter((job) => {
        const id = unquote(job.body.replace(/\s*:.*$/, ''));
        const cond = childrenOf(blockOf(lines, lines.indexOf(job))).find((l) => /^if\s*:/.test(l.body));
        // `coverage-xml` no lleva `if:`: espera sólo a `checks` y hereda su salteo (el implícito «si terminó bien»)
        if (id === 'coverage-xml') {
          const kids = childrenOf(blockOf(lines, lines.indexOf(job)));
          const needs = kids.find((l) => /^needs\s*:/.test(l.body));
          return Boolean(cond) || !needs || listAt(lines, lines.indexOf(needs)).join(',') !== 'checks';
        }
        const want = id === 'public-ci' ? `always() && (${AFTER_QUEUE})` : id === 'coverage-main' ? COVERAGE_MAIN_IF
          : QUEUE_ONLY_JOBS.includes(id) ? QUEUE_ONLY_IF : id === 'quality' ? QUALITY_IF
          : id === 'windows-bench-scope' ? WINDOWS_BENCH_SCOPE_IF : id === 'windows-bench-pr' ? WINDOWS_BENCH_PR_IF : JOB_IF;
        return !cond || valueOf(cond.body) !== want;
      });
      return bad.length ? `el job ${bad.map((l) => `\`${unquote(l.body.replace(/\s*:.*$/, ''))}\``).join(', ')} no lleva \`if: ${JOB_IF}\` (\`public-ci\`, \`if: always() && (${AFTER_QUEUE})\`; \`quality\`, \`if: ${QUALITY_IF}\`; \`coverage-xml\`, ninguno y \`needs: [checks]\`): se saltea sólo el push a main de la cola, que ya probó ese commit, y un pedido en borrador; \`public-ci\` corre siempre (línea ${at(bad)})` : null;
    },
  },
  {
    // el ensayo de Windows: un trabajo windows-latest por escenario, los cuatro que corre scripts/ci/windows-rehearsal.js
    id: 'windows',
    check(lines) {
      const job = jobBlock(lines, 'windows');
      if (!job.length) return 'falta el job `windows`, el ensayo de Windows sobre el árbol del pedido';
      if (!job.some((l) => l.body === 'runs-on: windows-latest')) return 'el job `windows` corre en `windows-latest`';
      const decl = job.filter((l) => /^scenario\s*:/.test(l.body));
      const want = require('./windows-rehearsal.js').SCENARIOS;
      const have = decl.length === 1 ? listAt(lines, lines.indexOf(decl[0])) : [];
      if (have.join(',') !== want.join(',')) return `el job \`windows\` ensaya los escenarios ${want.join(', ')}, todos y una vez (uno que falta queda sin ensayar), y dice: ${have.join(', ') || 'nada'}${decl.length ? ` (línea ${at(decl)})` : ''}`;
      if (!job.some((l) => /^node scripts\/ci\/windows-rehearsal\.js --scenario "\$env:SCENARIO" /.test(l.body))) return 'el job `windows` corre `node scripts/ci/windows-rehearsal.js` con el escenario de la matriz';
      // los comandos de la ejecución perdida en las tres consolas (8.318, AC 12), con el código de la prueba
      const consolas = job.findIndex((l) => l.body === 'node --test --test-name-pattern "T13 " skills/tycon-pipeline/scripts/tests/lost-run-loop.test.js');
      if (consolas < 0 || !job[consolas + 1] || job[consolas + 1].body !== 'exit $LASTEXITCODE') return 'el job `windows` corre la T13 de `lost-run-loop.test.js` (los comandos de la ejecución perdida en PowerShell 5.1, PowerShell 7 y cmd) y sale con su código';
      // en un pedido no corre: su `if:` lo saltea antes de pedir máquina (la regla after-queue mira la condición). Ningún
      // paso vuelve a mirar el evento: en la cola y en el push a main corre entero
      const cond = job.find((l) => /^if\s*:/.test(l.body));
      if (!cond || valueOf(cond.body) !== QUEUE_ONLY_IF) return `el job \`windows\` lleva \`if: ${QUEUE_ONLY_IF}\`: no pide máquina en un pedido, y corre entero en la cola y en el push a main`;
      const evento = job.filter((l) => /GITHUB_EVENT_NAME|github\.event_name/.test(l.body) && !/^if\s*:/.test(l.body));
      if (evento.length) return `un paso del job \`windows\` mira el evento (línea ${at(evento)}): el trabajo no corre en un pedido, y en la cola y en el push a main corre entero`;
      return null;
    },
  },
  {
    // Windows en cada pedido (T-712): un trabajo windows-latest por escenario de scripts/ci/windows-pr.js, que corre en
    // cada pedido y que el veredicto exige en verde
    id: 'windows-pr',
    check(lines) {
      const job = jobBlock(lines, 'windows-pr');
      if (!job.length) return 'falta el job `windows-pr`: lo que se rompe en Windows no se vería antes de entrar a main';
      if (!job.some((l) => l.body === 'runs-on: windows-latest')) return 'el job `windows-pr` corre en `windows-latest`';
      const decl = job.filter((l) => /^scenario\s*:/.test(l.body));
      const want = require('./windows-pr.js').SCENARIOS;
      const have = decl.length === 1 ? listAt(lines, lines.indexOf(decl[0])) : [];
      if (want.join(',') !== WINDOWS_PR_SCENARIOS.join(',') || have.join(',') !== want.join(',')) return `el job \`windows-pr\` corre los escenarios ${want.join(', ')}, todos y una vez (uno que falta queda sin ensayar), y dice: ${have.join(', ') || 'nada'}${decl.length ? ` (línea ${at(decl)})` : ''}`;
      const call = job.findIndex((l) => /^node scripts\/ci\/windows-pr\.js --scenario "\$env:SCENARIO" .*--mode "\$env:TYCON_WINDOWS_PR_MODE"$/.test(l.body));
      if (call < 0 || !job[call + 1] || job[call + 1].body !== 'exit $LASTEXITCODE') return 'el job `windows-pr` corre `node scripts/ci/windows-pr.js` con el escenario de la matriz y el modo, y sale con su código';
      const mode = job.filter((l) => /^TYCON_WINDOWS_PR_MODE\s*:/.test(l.body));
      if (mode.length !== 1 || valueOf(mode[0].body) !== WINDOWS_PR_MODE) return `el modo de \`windows-pr\` es \`${WINDOWS_PR_MODE}\`, el que decidió el dueño (cambiarlo es cambiar \`WINDOWS_PR_MODE\` acá, con su firma)${mode.length ? ` (línea ${at(mode)})` : ''}`;
      // corre en un pedido: con la condición de `checks` (la regla after-queue la mira también) y sin esperar a nadie:
      // arranca a la par de Linux. Ningún paso lo esquiva
      const cond = childrenOf(job).find((l) => /^if\s*:/.test(l.body));
      const needs = childrenOf(job).find((l) => /^needs\s*:/.test(l.body));
      if (!cond || valueOf(cond.body) !== JOB_IF || needs) return `el job \`windows-pr\` lleva \`if: ${JOB_IF}\`, la de \`checks\`, y no espera a ningún trabajo (sin \`needs:\`): arranca a la par de Linux y corre donde ella corre, en cada pedido que no es borrador, en la cola y en el push a main`;
      const evento = job.filter((l) => /_EVENT_NAME\b|\.event_name\b/.test(l.body) && !/^if\s*:/.test(l.body));
      if (evento.length) return `un paso del job \`windows-pr\` mira el evento (línea ${at(evento)}): corre entero donde corre`;
      // el veredicto: en un pedido acepta «salteado» de otros, nunca de éste
      const verdict = jobBlock(lines, 'public-ci').map((l) => l.body);
      // sin el job del veredicto lo dice aggregate-job
      if (verdict.length && (!verdict.includes('WINDOWS_PR: ${{ needs.windows-pr.result }}') || !verdict.includes('[ "${WINDOWS_PR}" = "success" ] || exit 1'))) return 'el veredicto (`public-ci`) no exige `windows-pr` en verde en un pedido: salteado pasaría como aprobado';
      return null;
    },
  },
  {
    // el banco de controles entero en Windows: una máquina por parte de scripts/ci/windows-pr.js, sólo en la cola y el
    // push a main, con el modo de `windows-pr`; el veredicto lo espera
    id: 'windows-bench',
    check(lines) {
      const job = jobBlock(lines, 'windows-bench');
      if (!job.length) return 'falta el job `windows-bench`: el banco de controles no correría en Windows antes de entrar a main';
      if (!job.some((l) => l.body === 'runs-on: windows-latest')) return 'el job `windows-bench` corre en `windows-latest`';
      const decl = job.filter((l) => /^scenario\s*:/.test(l.body));
      const want = require('./windows-pr.js').BENCH_SCENARIOS;
      const have = decl.length === 1 ? listAt(lines, lines.indexOf(decl[0])) : [];
      if (want.join(',') !== WINDOWS_BENCH_SCENARIOS.join(',') || have.join(',') !== want.join(',')) return `el job \`windows-bench\` corre las partes ${want.join(', ')}, todas y una vez (una que falta deja casos sin correr), y dice: ${have.join(', ') || 'nada'}${decl.length ? ` (línea ${at(decl)})` : ''}`;
      const call = job.findIndex((l) => /^node scripts\/ci\/windows-pr\.js --scenario "\$env:SCENARIO" .*--mode "\$env:TYCON_WINDOWS_PR_MODE"$/.test(l.body));
      if (call < 0 || !job[call + 1] || job[call + 1].body !== 'exit $LASTEXITCODE') return 'el job `windows-bench` corre `node scripts/ci/windows-pr.js` con la parte de la matriz y el modo, y sale con su código';
      const mode = job.filter((l) => /^TYCON_WINDOWS_PR_MODE\s*:/.test(l.body));
      if (mode.length !== 1 || valueOf(mode[0].body) !== WINDOWS_PR_MODE) return `el modo de \`windows-bench\` es el de \`windows-pr\`, \`${WINDOWS_PR_MODE}\`${mode.length ? ` (línea ${at(mode)})` : ''}`;
      const cond = childrenOf(job).find((l) => /^if\s*:/.test(l.body));
      if (!cond || valueOf(cond.body) !== QUEUE_ONLY_IF) return `el job \`windows-bench\` lleva \`if: ${QUEUE_ONLY_IF}\`: no pide máquina en un pedido, y corre entero en la cola y en el push a main`;
      const evento = job.filter((l) => /_EVENT_NAME\b|\.event_name\b/.test(l.body) && !/^if\s*:/.test(l.body));
      if (evento.length) return `un paso del job \`windows-bench\` mira el evento (línea ${at(evento)}): corre entero donde corre`;
      // el banco del pedido (T-1527): las mismas partes, con `--mode warn` y siempre verde, detrás de su mirada en Linux
      const pr = jobBlock(lines, 'windows-bench-pr');
      if (!pr.length || !jobBlock(lines, 'windows-bench-scope').length) return 'faltan `windows-bench-scope` y `windows-bench-pr`: el banco de Windows no avisaría en el pedido que toca los frenos';
      const prDecl = pr.filter((l) => /^scenario\s*:/.test(l.body));
      const prHave = prDecl.length === 1 ? listAt(lines, lines.indexOf(prDecl[0])) : [];
      if (prHave.join(',') !== want.join(',')) return `el job \`windows-bench-pr\` corre las partes de \`windows-bench\`, todas y una vez, y dice: ${prHave.join(', ') || 'nada'}${prDecl.length ? ` (línea ${at(prDecl)})` : ''}`;
      const prCall = pr.findIndex((l) => l.body === 'node scripts/ci/windows-pr.js --scenario "$env:SCENARIO" --work "$env:WORK" --mode warn');
      if (prCall < 0 || !pr[prCall + 2] || pr[prCall + 2].body !== 'exit 0') return 'el job `windows-bench-pr` corre `node scripts/ci/windows-pr.js` con `--mode warn` y sale verde: en el pedido el banco sólo avisa';
      return null;
    },
  },
  {
    // la calidad del pedido (T-862): el paso que la mira sale de la base, tal cual, y el veredicto la exige en un pedido
    id: 'quality',
    check(lines) {
      const job = jobBlock(lines, 'quality');
      if (!job.length) return 'falta el job `quality`: un hallazgo de calidad que el análisis anota en verde entraría a main';
      const step = qualityStep(lines).filter((l) => l.code);
      if (step.length !== QUALITY_STEP.length || step.some((l, k) => l.raw !== QUALITY_STEP[k])) {
        return `el job \`quality\` no tiene, una vez y tal cual, el paso que mira los hallazgos del análisis, con el guion de la base${step.length ? ` (línea ${step[0].n})` : ''}`;
      }
      const verdict = jobBlock(lines, 'public-ci').map((l) => l.body);
      if (verdict.length && (!verdict.includes('QUALITY: ${{ needs.quality.result }}') || !verdict.includes('[ "${QUALITY}" = "success" ] || exit 1'))) return 'el veredicto (`public-ci`) no exige `quality` en verde en un pedido: salteado pasaría como aprobado';
      return null;
    },
  },
  {
    // el commit que sólo suma una constancia (T-737): el paso que decide, en cada trabajo de FAST_PATH_JOBS, sale de la base,
    // corre antes del código del pedido, y el paso que corre la parte sólo se saltea con su salida
    id: 'fast-path',
    check(lines) {
      // los únicos renglones que pueden nombrar el guion o la salida: el paso que decide y, en el paso que le sigue,
      // su renglón `INHERIT` y la salida temprana
      const propios = new Set();
      for (const [id, nombre] of Object.entries(FAST_PATH_JOBS)) {
        const job = jobBlock(lines, id);
        if (!job.length) return `falta el job \`${id}\``;
        const step = fastPathStep(lines, id);
        const want = FAST_PATH_STEP(nombre, FAST_PATH_IFS[id]);
        if (step.length !== want.length || step.some((l, k) => l.raw !== want[k])) {
          return `el job \`${id}\` no tiene, una vez y tal cual, el paso que decide si se hereda (\`id: heredar\`, sólo en un pedido en synchronize, con el guion de la base)${step.length ? ` (línea ${step[0].n})` : ''}`;
        }
        // antes que cualquier código del pedido: sólo el checkout (y en `checks`, el paso que lee con jq la versión del Node
        // fijo, un dato y no código del pedido, y setup-node; T-1886) van antes
        const steps = childrenOf(job.filter((l) => l.indent >= 6)).filter((l) => l.body.startsWith('- '));
        const antes = steps.slice(0, steps.indexOf(step[0])).map((l) => l.body.replace(/@.*$/, ''));
        const permitido = id === 'checks' ? ['- uses: actions/checkout', '- name: El Node fijo del arnés', '- uses: actions/setup-node'] : ['- uses: actions/checkout'];
        if (antes.join('|') !== permitido.join('|')) return `en el job \`${id}\` el paso que decide si se hereda va justo después de ${id === 'checks' ? 'checkout, el Node fijo y setup-node' : 'checkout'}: antes no corre nada del pedido (línea ${step[0].n})`;
        // el paso que corre la parte: el siguiente, con la salida del que decide y la salida temprana como primera línea.
        // Entre los dos sólo pueden ir la instalación de las herramientas de lint, en `checks` (sin token, con el lock y
        // sin correr código al instalarse), la del parser de referencia, en `checks` y `windows-pr` (sin token, con
        // versión y suma fijas), y la de shellcheck y bash 3.2, en `checks` (sin token, con versión y huella fijas): la
        // forma exacta de esos pasos la fija SHAPE
        let k = steps.indexOf(step[0]) + 1;
        const entero = (st) => [st.raw, ...blockOf(lines, lines.indexOf(st)).map((l) => l.raw)].join('\n');
        const entre = (FAST_PATH_BETWEEN[id] || []).map((p) => p.join('\n'));
        while (steps[k] && entre.includes(entero(steps[k]))) k++;
        const sig = steps[k];
        const cuerpo = sig ? blockOf(lines, lines.indexOf(sig)) : [];
        const run = cuerpo.findIndex((l) => l.body === 'run: |');
        const guard = FAST_PATH_GUARDS[id];
        if (!cuerpo.some((l) => l.raw === FAST_PATH_ENV) || run < 0 || !cuerpo[run + 1] || cuerpo[run + 1].raw !== guard) {
          return `en el job \`${id}\` el paso que corre la parte lee la salida del que decide (\`INHERIT\`) y su primera línea sale verde sólo con \`hereda=si\`${sig ? ` (línea ${sig.n})` : ''}`;
        }
        for (const l of step) propios.add(l);
        propios.add(cuerpo.find((l) => l.raw === FAST_PATH_ENV));
        propios.add(cuerpo[run + 1]);
      }
      // el guion nunca sale del pedido, y la salida no se lee en otro lado
      const guion = lines.filter((l) => l.code && /ci-fast-path\.js/.test(l.raw) && !propios.has(l));
      if (guion.length) return `\`ci-fast-path.js\` aparece fuera del paso que decide (línea ${at(guion)}): el guion sale de la base, nunca del pedido`;
      const salida = lines.filter((l) => l.code && /steps\s*\.\s*heredar\b|\bhereda\b|\bINHERIT\b/.test(l.raw) && !propios.has(l));
      if (salida.length) return `la salida del paso que decide se lee fuera de su lugar (línea ${at(salida)})`;
      return null;
    },
  },
  {
    // la red: lo que ninguna regla de arriba ve (ver la cabecera). Mira el texto entero, no las líneas ya partidas.
    id: 'shape',
    check(_lines, text) {
      const problem = shapeProblem(text);
      return problem ? `${problem}. El archivo no tiene la forma exacta que este control lleva adentro: si el cambio es a propósito, cambiá \`SHAPE\` en scripts/ci/check-public-workflow.js en el mismo commit` : null;
    },
  },
];

/**
 * Las reglas del workflow que etiqueta: las que valen para cualquier workflow de un repo público (sin el disparador
 * peligroso, sin secretos, acciones por sha) y su forma exacta. La de secretos, sin contar el renglón del token cuando
 * está en el paso que publica la versión de la semana (`isWeeklyReleaseToken`): en cualquier otro lado es rojo.
 */
const TAGGER_RULES = [
  NETWORK_RETRY,
  ...RULES.filter((r) => ['pull-request-target', 'secrets', 'uses-by-sha'].includes(r.id)).map((r) => (r.id !== 'secrets' ? r : {
    id: r.id,
    check: (lines, text) => r.check(lines.filter((_l, i) => !isWeeklyReleaseToken(lines, i)), text),
  })),
  {
    id: 'shape',
    check(_lines, text) {
      const problem = shapeProblem(text, TAGGER_SHAPE);
      return problem ? `${problem}. El archivo no tiene la forma exacta que este control lleva adentro: si el cambio es a propósito, cambiá \`TAGGER_SHAPE\` en scripts/ci/check-public-workflow.js en el mismo commit` : null;
    },
  },
];

/**
 * Las reglas del workflow que publica en npm: las de cualquier workflow público, cuatro que dicen POR QUÉ algo está mal
 * (cuándo corre, qué permisos pide, qué npm instala, cómo publica) y su forma exacta.
 */
const PUBLISHER_RULES = [
  NETWORK_RETRY,
  ...RULES.filter((r) => ['pull-request-target', 'secrets', 'uses-by-sha'].includes(r.id)),
  {
    id: 'publisher-trigger',
    check(lines, text) {
      if (/\bpull_request\b/.test(text)) return 'corre en un pedido (`pull_request`): publicar es sólo desde main';
      if (!/^ {2}push:\n {4}branches: \[main\]\n {4}paths:\n {6}- 'scripts\/setup\/npm\/\*\*'\n {2}workflow_dispatch:$/m.test(text.replace(/\r\n/g, '\n'))) {
        return 'corre en un push a main que toca `scripts/setup/npm/**` y a mano (`workflow_dispatch`), y en nada más';
      }
      if (!lines.some((l) => l.code && l.raw === "    if: github.ref == 'refs/heads/main'")) return "el job lleva `if: github.ref == 'refs/heads/main'`: a mano, sólo sobre main";
      return null;
    },
  },
  {
    id: 'publisher-enabled',
    check(lines) {
      // la publicación se habilita con una VARIABLE de repositorio, leída en un job aparte; el que publica depende de él
      const has = (raw) => lines.some((l) => l.code && l.raw === raw);
      if (!has('          ENABLED: ${{ vars.NPM_PUBLISH_ENABLED }}')) return 'la habilitación se lee de la variable de repositorio `NPM_PUBLISH_ENABLED` (`vars.`, no un secreto)';
      if (!/^ {4}needs: enabled\n {4}if: needs\.enabled\.outputs\.enabled == 'yes'$/m.test(lines.map((l) => l.raw).join('\n'))) {
        return "el job que publica lleva `needs: enabled` e `if: needs.enabled.outputs.enabled == 'yes'`: sin la variable sale salteado";
      }
      return null;
    },
  },
  {
    id: 'publisher-permissions',
    check(_lines, text) {
      const t = text.replace(/\r\n/g, '\n');
      const all = t.split('\n').filter((l) => /^\s*permissions\s*:/.test(l));
      if (all.length !== 2 || !/^permissions:\n {2}contents: read\njobs:/m.test(t) || !/^ {4}permissions:\n {6}contents: read\n {6}id-token: write\n {4}steps:/m.test(t)) {
        return '`permissions: contents: read` arriba y, en el job, `contents: read` e `id-token: write` y nada más';
      }
      return null;
    },
  },
  {
    id: 'publisher-npm',
    check(lines) {
      const inst = lines.filter((l) => l.code && /\bnpm (install|i)\b.*\bnpm@/.test(l.body));
      const m = inst.length === 1 && /^npm install -g npm@(\d+)\.(\d+)\.(\d+)$/.exec(inst[0].body);
      if (!m) return `npm se instala UNA vez y en una versión exacta (\`npm install -g npm@x.y.z\`), nunca @latest ni un rango${inst.length ? ` (línea ${at(inst)})` : ''}`;
      const [maj, min] = [Number(m[1]), Number(m[2])];
      if (maj < 11 || (maj === 11 && min < 15)) return `npm ${m.slice(1).join('.')} es viejo: \`npm stage publish\` pide 11.15.0 o más (línea ${inst[0].n})`;
      return null;
    },
  },
  {
    id: 'publisher-stage',
    check(lines, text) {
      if (/\bnpm (publish|pub)\b/.test(text.replace(/npm stage publish/g, ''))) return 'publica con `npm publish` directo: va en etapas (`npm stage publish`), la aprueba una persona con 2FA';
      if (!/npm stage publish/.test(text)) return 'falta `npm stage publish`';
      if (!lines.some((l) => l.raw === '        working-directory: scripts/setup/npm')) return 'publica desde la carpeta del paquete (`working-directory: scripts/setup/npm`)';
      if (!/cp LICENSE scripts\/setup\/npm\/LICENSE/.test(text)) return 'copia LICENSE a la carpeta del paquete antes de empaquetar (npm no empaqueta rutas de afuera)';
      const code = lines.filter((l) => l.code).map((l) => l.raw).join('\n');   // el orden de los PASOS, no el de la cabecera
      if (!(code.indexOf('dist.integrity') >= 0 && code.indexOf('dist.integrity') < code.indexOf('npm stage publish'))) return 'mira lo ya publicado (`dist.integrity`) antes de publicar';
      return null;
    },
  },
  {
    id: 'shape',
    check(_lines, text) {
      const problem = shapeProblem(text, PUBLISHER_SHAPE);
      return problem ? `${problem}. El archivo no tiene la forma exacta que este control lleva adentro: si el cambio es a propósito, cambiá \`PUBLISHER_SHAPE\` en scripts/ci/check-public-workflow.js en el mismo commit` : null;
    },
  },
];

/**
 * Las reglas del análisis de CodeQL: las de cualquier workflow público, cuatro que dicen POR QUÉ algo está mal (cuándo
 * corre, qué permisos pide, cómo hace el checkout, qué analiza) y su forma exacta. Las de `ci.yml` que no le sirven
 * (`permissions` con sólo `contents: read`, `fetch-depth: 0`) no se le piden.
 */
const SCANNING_RULES = [
  NETWORK_RETRY,
  ...RULES.filter((r) => ['pull-request-target', 'secrets', 'uses-by-sha'].includes(r.id)),
  {
    id: 'scanning-trigger',
    check(lines) {
      const i = topLevel(lines, 'on');
      const want = ['  pull_request:', `    types: [${PR_TYPES.join(', ')}]`, '  push:', '    branches: [main]', '  merge_group:'];
      const have = i < 0 ? [] : blockOf(lines, i).map((l) => l.raw);
      if (have.join('\n') !== want.join('\n')) return `corre en \`pull_request\` (${PR_TYPES.join(', ')}), en \`push\` a main y en la cola (\`merge_group\`), y en nada más`;
      if (!lines.some((l) => l.code && l.raw === `    if: ${NOT_DRAFT}`)) return `el job lleva \`if: ${NOT_DRAFT}\`: en un pedido en borrador no corre`;
      return null;
    },
  },
  {
    id: 'scanning-permissions',
    check(lines) {
      const all = lines.filter((l) => l.code && /^(?:-\s+)?["']?permissions["']?\s*:/.test(l.body));
      // sólo las líneas de código: un comentario dentro del bloque no cambia los permisos
      const code = lines.filter((l) => l.code).map((l) => l.raw).join('\n');
      if (all.length !== 1 || !/^permissions:\n {2}contents: read\n {2}actions: read\n {2}security-events: write\njobs:/m.test(code)) {
        return 'un solo bloque `permissions`, arriba de todo, con `contents: read`, `actions: read` y `security-events: write`, y nada más';
      }
      return null;
    },
  },
  {
    id: 'scanning-checkout',
    check(lines) {
      // corre con permiso de subir resultados: el checkout no deja la credencial guardada en la copia
      const code = lines.filter((l) => l.code);
      const k = code.findIndex((l) => /^- uses: actions\/checkout@/.test(l.body));
      const ok = k >= 0 && code[k + 1] && code[k + 1].raw === '        with:' && code[k + 2] && code[k + 2].raw === '          persist-credentials: false';
      return ok ? null : 'el checkout va con `persist-credentials: false`';
    },
  },
  {
    id: 'scanning-languages',
    check(lines) {
      const has = (raw) => lines.filter((l) => l.code && l.raw === raw).length === 1;
      const code = lines.filter((l) => l.code).map((l) => l.raw).join('\n');
      if (!has('        language: [actions, javascript-typescript, python]')) return 'analiza los tres lenguajes de la configuración de fábrica: `actions`, `javascript-typescript` y `python`';
      if (!has('          build-mode: none') || /\b(autobuild|manual)\b/.test(code)) return 'sin compilar (`build-mode: none`): compilar es correr código de afuera';
      if (!has('          category: /language:${{ matrix.language }}')) return 'la categoría de cada lenguaje es `/language:<lenguaje>`, la de la configuración de fábrica: con otra, las alertas dejan de ser las mismas';
      return null;
    },
  },
  {
    id: 'shape',
    check(_lines, text) {
      const problem = shapeProblem(text, SCANNING_SHAPE);
      return problem ? `${problem}. El archivo no tiene la forma exacta que este control lleva adentro: si el cambio es a propósito, cambiá \`SCANNING_SHAPE\` en scripts/ci/check-public-workflow.js en el mismo commit` : null;
    },
  },
];

/**
 * Las reglas de Windows de noche: las de cualquier workflow público, cuatro que dicen POR QUÉ algo está mal (cuándo corre,
 * qué permisos pide, qué partes de las suites y del banco corre) y su forma exacta.
 */
const NIGHTLY_RULES = [
  NETWORK_RETRY,
  ...RULES.filter((r) => ['pull-request-target', 'secrets', 'uses-by-sha'].includes(r.id)),
  {
    id: 'nightly-trigger',
    check(lines) {
      const i = topLevel(lines, 'on');
      const have = i < 0 ? [] : blockOf(lines, i).map((l) => l.raw);
      const want = NIGHTLY_TRIGGERS;
      return have.join('\n') === want.join('\n') ? null : 'corre a la hora fija (`schedule`) y a mano (`workflow_dispatch`), y en nada más: en un pedido correría el código de afuera, y todas las suites no entran en un pedido';
    },
  },
  {
    id: 'nightly-permissions',
    check(lines) {
      const all = lines.filter((l) => l.code && /^(?:-\s+)?["']?permissions["']?\s*:/.test(l.body));
      const code = lines.filter((l) => l.code).map((l) => l.raw).join('\n');
      const codigo = lines.filter((l) => l.code);
      const checkouts = codigo.map((l, k) => (/^- uses: actions\/checkout@/.test(l.body) ? codigo.slice(k + 1, k + 4).map((x) => x.raw) : null)).filter(Boolean);
      if (all.length !== 1 || !/^permissions:\n {2}contents: read\njobs:/m.test(code)) return 'un solo bloque `permissions`, arriba de todo, con `contents: read` y nada más: sólo lee el repo';
      if (!checkouts.length || checkouts.some((tras) => tras[0] !== '        with:' || !tras.includes('          persist-credentials: false'))) return 'el checkout va con `persist-credentials: false`';
      return null;
    },
  },
  {
    id: 'nightly-parts',
    check(lines) {
      const W = require('./windows-pr.js');
      const runs = (id, want, call) => {
        const job = jobBlock(lines, id);
        const decl = job.filter((l) => /^scenario\s*:/.test(l.body));
        const have = decl.length === 1 ? listAt(lines, lines.indexOf(decl[0])) : [];
        if (have.join(',') !== want.join(',')) return `el job \`${id}\` corre los ${want.length} escenarios de su guion, todos y una vez (uno que falta queda sin correr en Windows), y dice: ${have.join(', ') || 'nada'}${decl.length ? ` (línea ${at(decl)})` : ''}`;
        const k = job.findIndex((l) => l.body === call);
        if (k < 0 || !job[k + 1] || job[k + 1].body !== 'exit $LASTEXITCODE') return `el job \`${id}\` corre \`${call}\` y sale con su código: una falla nueva es una noche en rojo`;
        return null;
      };
      // las suites de los frenos (`brake-suites-…`) ya están en las partes de las suites
      const want = [...W.SUITE_SCENARIOS, ...W.SCENARIOS.filter((x) => !W.BRAKE_SCENARIOS.includes(x))];
      return runs('scenarios', want, 'node scripts/ci/windows-pr.js --scenario "$env:SCENARIO" --work "$env:WORK" --mode block')
        || runs('rehearsal', require('./windows-rehearsal.js').SCENARIOS, 'node scripts/ci/windows-rehearsal.js --scenario "$env:SCENARIO" --work "$env:WORK"')
        // los comandos de la ejecución perdida en las tres consolas (8.318, AC 12), con el código de la prueba
        || runs('rehearsal', require('./windows-rehearsal.js').SCENARIOS, 'node --test --test-name-pattern "T13 " skills/tycon-pipeline/scripts/tests/lost-run-loop.test.js');
    },
  },
  {
    // el banco de controles entero, cada noche (historia 10.25, criterio 32): sin el trabajo, o con partes de menos, el
    // banco de Windows sólo corría en la cola, y lo que cambia sin un pedido no se veía
    id: 'nightly-bench',
    check(lines) {
      const want = require('./windows-pr.js').BENCH_SCENARIOS;
      const decl = nightlyMatrix(lines, 'bench');
      const have = decl.length === 1 ? listAt(lines, lines.indexOf(decl[0])) : [];
      if (have.join(',') !== want.join(',')) return `corre el banco de controles entero en las ${want.length} partes de scripts/ci/windows-pr.js (\`bench\`), todas y una vez (una que falta deja casos sin correr), y dice: ${have.join(', ') || 'nada'}${decl.length ? ` (línea ${at(decl)})` : ''}`;
      if (!nightlyJob(lines, 'bench').some((l) => l.body === 'node scripts/ci/windows-pr.js --scenario "$env:SCENARIO" --work "$env:WORK" --mode block')) return 'el banco corre `node scripts/ci/windows-pr.js` con la parte de la matriz y `--mode block` y sale con su código: una falla nueva es una noche en rojo';
      return null;
    },
  },
  {
    id: 'shape',
    check(_lines, text) {
      const problem = shapeProblem(text, NIGHTLY_SHAPE);
      return problem ? `${problem}. El archivo no tiene la forma exacta que este control lleva adentro: si el cambio es a propósito, cambiá \`NIGHTLY_SHAPE\` en scripts/ci/check-public-workflow.js en el mismo commit` : null;
    },
  },
];

/** Lo que hay en `.github/workflows/` y no es uno de los workflows conocidos (`WORKFLOWS`). */
function strayWorkflows(names) { return (names || []).filter((n) => !WORKFLOWS.includes(n)).sort(); }

/** Las reglas de un modo: las de `ci.yml`, las del que etiqueta, las del que publica, las del análisis o las de la noche. */
const rulesOf = ({ tagger = false, publisher = false, scanning = false, nightly = false } = {}) =>
  (nightly ? NIGHTLY_RULES : scanning ? SCANNING_RULES : publisher ? PUBLISHER_RULES : tagger ? TAGGER_RULES : RULES);

/** @returns {{rule: string, detail: string}[]} las reglas rotas, en el orden de RULES (o de TAGGER_RULES / PUBLISHER_RULES / SCANNING_RULES / NIGHTLY_RULES) */
function check(text, { tagger = false, publisher = false, scanning = false, nightly = false } = {}) {
  const lines = read(text);
  const broken = [];
  for (const rule of rulesOf({ tagger, publisher, scanning, nightly })) {
    let detail = null;
    try { detail = rule.check(lines, text); } catch (e) { detail = `no pude evaluarla (${e.message})`; }
    if (detail) broken.push({ rule: rule.id, detail });
  }
  return broken;
}

function main(argv) {
  const tagger = argv[0] === '--tagger';
  const publisher = argv[0] === '--publisher';
  const scanning = argv[0] === '--code-scanning';
  const nightly = argv[0] === '--windows-nightly';
  const args = tagger || publisher || scanning || nightly ? argv.slice(1) : argv;
  const file = args[0];
  if (!file || args.length !== 1) {
    process.stderr.write('uso: node scripts/ci/check-public-workflow.js [--tagger|--publisher|--code-scanning|--windows-nightly] <archivo>\n');
    return 2;
  }
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    process.stderr.write(`⛔ check-public-workflow: no pude leer ${file} (${e.code || e.message})\n`);
    return 2;
  }
  if (!text.trim()) {
    process.stderr.write(`⛔ check-public-workflow: ${file} está vacío\n`);
    return 2;
  }
  const broken = check(text, { tagger, publisher, scanning, nightly });
  const total = rulesOf({ tagger, publisher, scanning, nightly }).length;
  for (const b of broken) console.log(`❌ check-public-workflow: ${b.rule} — ${b.detail}`);
  if (broken.length) {
    console.log(`❌ check-public-workflow: ${file}: ${broken.length} de ${total} reglas rotas`);
    return 1;
  }
  console.log(`✅ check-public-workflow: ${file} cumple las ${total} reglas`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { check, downloadWithoutRetry, RULES, SHAPE, TAGGER_RULES, TAGGER_SHAPE, PUBLISHER_RULES, PUBLISHER_SHAPE, SCANNING_RULES, SCANNING_SHAPE, NIGHTLY_RULES, NIGHTLY_SHAPE, NPM_PINNED, WORKFLOWS, strayWorkflows };
