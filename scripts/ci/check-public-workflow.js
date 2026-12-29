#!/usr/bin/env node
'use strict';
/**
 * check-public-workflow.js — el control de los flujos de la copia pública (`.github/workflows/`).
 *
 * POR QUÉ EXISTE: el flujo de un repo público corre código de cualquiera que mande un pedido. Un cambio de una línea —el
 * disparador que corre con los permisos del repo de destino, un permiso de escritura, una acción fijada por un tag que
 * alguien puede mover— convierte «correr las pruebas de un desconocido» en «darle el repo». Y el chequeo que las reglas de
 * la rama exigen tiene nombre fijo (`public-ci`): renombrarlo deja los pedidos esperando un chequeo que no llega. Nada de
 * eso da error al escribirlo; por eso se lee el archivo y se verifica, regla por regla.
 *
 * QUÉ MIRA Y QUÉ NO: sólo la seguridad. Va copiado renglón por renglón lo que JUZGA un pedido, lo que ETIQUETA una versión
 * y lo que la PUBLICA; ahí un cambio pide el mismo cambio acá, en el mismo commit, y es a propósito. Lo demás (partes,
 * escenarios, horas, topes, avisos) se cambia sin tocar este archivo.
 *
 * CÓMO LEE: el repo no tiene un lector de YAML. Éste lee un subconjunto chico —una clave o un elemento por renglón, listas en
 * un renglón, bloques `|`— y todo lo que se sale de ahí es rojo (`plain-form`), aunque sea YAML válido: otra forma de
 * escribir lo mismo es donde se esconde lo prohibido. En la copia no cuentan los renglones vacíos ni los de sólo
 * comentario, y en un `uses:` el sha y el tag pueden ser otros.
 *
 * EL LÍMITE: un lector por texto no entiende la consola. Quien cambia un flujo para esconder algo en un `run:` libre (o en
 * lo que deja en `GITHUB_PATH` un paso anterior al que juzga) puede lograrlo. Este control frena la puerta obvia y el
 * descuido; lo otro lo ve quien firma el cambio del flujo.
 *
 * LAS REGLAS de todos los flujos (un id por regla; una línea por regla rota):
 *   plain-form           la forma de arriba; sin `defaults:`, `container:`, `services:` ni un `continue-on-error` de trabajo
 *                        entero, sin `BASH_ENV` ni `GITHUB_ENV`, y `env:` sólo dentro de un paso (salvo los trabajos de
 *                        `JOB_ENV`): una variable puesta arriba puede hacer que cada `run:` salga verde sin correr. Una
 *                        expresión cierra en su renglón, y en un `run:` no va en un comentario: se evalúa igual
 *   triggers             corre cuando dice la tabla `TRIGGERS`, y en nada más
 *   pull-request-target  `pull_request_target` no aparece en ninguna parte (ni en un comentario)
 *   secrets              no lee ningún secreto (ni en un comentario); el token propio, sólo en los pasos de `tokenSteps`
 *   uses-by-sha          cada `uses:` va fijado por el sha completo (40 hex) de su commit, con el tag como comentario
 *   permissions          los de la tabla `PERMISSIONS`, arriba y por trabajo. Un trabajo que escribe no trae el repo ni corre
 *                        comandos y usa sólo acciones de la plataforma, y todo checkout suelta la credencial (`persist-credentials: false`), salvo los de la tabla
 *   aggregate-job        el chequeo `public-ci` sale sólo del trabajo de ese nombre de ci.yml, que va copiado entero (la
 *                        calidad del pedido y el veredicto) y espera por lo menos a `MUST_WAIT`. `continue-on-error`, sólo
 *                        en los pasos de la cobertura y en los dos primeros intentos de bajar el código en ci.yml, con sus
 *                        cinco pasos copiados a la letra (en todos los flujos, menos en el análisis, que no lo mira)
 * Las de ci.yml:
 *   base-controls        el paso de `checks` que corre los controles DE LA BASE va copiado entero, y la matriz trae esa parte
 *   fast-path            el paso que decide si se hereda el verde de la punta anterior va copiado, sale de la base y corre
 *                        antes que nada del pedido; su salida se lee sólo donde sale verde sin correr, o donde la parte
 *                        `checks` corre corta
 * La de code-scanning.yml (`--code-scanning`):
 *   fast-path            el mismo paso, en `analyze` y sólo para la calidad; su salida se lee sólo en el `if:` del aviso de
 *                        calidad, que con la herencia no corre
 * La de version-tag.yml (`--tagger`):
 *   tag-gate             quién decide que hay versión (`plan`), la aprobación de una persona y el trabajo que etiqueta,
 *                        el único que escribe en el repo: va copiado entero
 * Las de npm-publish.yml (`--publisher`):
 *   publisher-enabled    publica sólo desde main y con la variable de repositorio que lo habilita
 *   publisher-npm        npm se instala una vez y en una versión exacta
 *   publisher-stage      publica en etapas, después de mirar lo ya publicado; el paso que publica va copiado, y los de antes,
 *                        que corren con la misma identidad de npm, son los de la huella `BEFORE_PUBLISH`
 * site-image.yml usa dos de estas reglas, y su control vive en scripts/tests/site-image-workflow.test.js. Las descargas sin
 * reintento las mira scripts/tests/ci-downloads.test.js en toda la CI.
 *
 * USO:  node scripts/ci/check-public-workflow.js [--tagger|--publisher|--code-scanning|--windows-nightly] <archivo>
 *   0 = cumple todo · 1 = alguna regla rota (una línea `❌ check-public-workflow: <regla> — <qué>` por regla) ·
 *   2 = no pude leer el archivo (no es un verde)
 * Lo corre scripts/tests/public-ci.test.sh sobre el `ci.yml` real y sobre copias alteradas: por lo menos una por regla y por
 * cada forma prohibida.
 */

const fs = require('fs');
const crypto = require('crypto');

/** Los únicos archivos que puede haber en `.github/workflows/`. */
const WORKFLOWS = ['ci.yml', 'version-tag.yml', 'npm-publish.yml', 'site-image.yml', 'code-scanning.yml', 'windows-nightly.yml'];

// ── las tablas, por flujo ────────────────────────────────────────────────────────────────────────────────────────────
const PR_TYPES = ['opened', 'synchronize', 'reopened', 'ready_for_review'];
const ON_CHANGE = { pull_request: { types: PR_TYPES }, push: { branches: ['main'] }, merge_group: null };
/** Cuándo corre cada flujo: las claves del `on:` y lo que las limita. `ANY`: algo tiene que haber, y no se mira qué. */
const ANY = '(lo que diga)';
const TRIGGERS = {
  ci: ON_CHANGE,
  scanning: ON_CHANGE,
  tagger: { workflow_run: { workflows: ['windows-nightly'], types: ['completed'], branches: ['main'] }, workflow_dispatch: null },
  publisher: { push: { branches: ['main'], paths: ['scripts/setup/npm/**'] }, workflow_dispatch: null },
  nightly: { schedule: ANY, workflow_dispatch: ANY },
};
const READ = { contents: 'read' };
const READ_RUNS = { contents: 'read', actions: 'read' };
/**
 * Los permisos: `top`, los de arriba; `jobs`, los trabajos que pueden llevar los suyos; `runsCode`, los que escriben y además
 * traen el repo (etiquetar, publicar y analizar); `keepsCredential`, los que pueden dejar la credencial del checkout.
 */
const PERMISSIONS = {
  ci: { top: READ, jobs: { checks: READ_RUNS, 'windows-pr': READ_RUNS, 'coverage-xml': READ_RUNS, 'public-ci': { ...READ_RUNS, checks: 'read' }, 'coverage-main': { contents: 'read', 'code-quality': 'write' } } },
  scanning: { top: { ...READ_RUNS, 'security-events': 'write' }, jobs: {}, runsCode: ['analyze'] },
  tagger: { top: READ, jobs: { plan: READ_RUNS, tag: { contents: 'write' } }, runsCode: ['tag'], keepsCredential: ['plan', 'tag'] },
  publisher: { top: READ, jobs: { publish: { contents: 'read', 'id-token': 'write' } }, runsCode: ['publish'] },
  nightly: { top: READ, jobs: {} },
};
/** Los trabajos que llevan `env:` propio: los tres de version-tag.yml, y `tag-gate` dice cuál. */
const JOB_ENV = { tagger: ['plan', 'urgent-approval', 'tag'] };
/** Lo que el veredicto espera por lo menos: sin uno de éstos, un pedido entra sin que lo hayan juzgado. */
const MUST_WAIT = ['checks', 'installer-floor', 'windows', 'windows-pr', 'windows-bench'];
/** Lo único que deja correr el trabajo que baja la cobertura con el token: el código ya está en main. */
const COVERAGE_IF = "github.event_name == 'push' && github.actor == 'github-merge-queue[bot]'";
const COVERAGE_JOBS = ['coverage-xml', 'coverage-main'];

// ── lo copiado: lo que juzga, lo que etiqueta y lo que publica ───────────────────────────────────────────────────────
/**
 * Los dos guiones que los pasos copiados sacan de la BASE: el que hereda un verde y el que juzga la calidad. Van cada uno en
 * su texto, con la ruta sola: así run-base-controls.sh los cuenta como código de este control y siguen en CODEOWNERS.
 */
const FAST_PATH = 'integrations/github/scripts/ci-fast-path.js';
const QUALITY_GATE = 'integrations/github/scripts/pr-quality-gate.js';
/**
 * El paso que decide si se hereda el verde de la punta anterior (T-737), con el guion de la BASE: el del pedido podría
 * decir que sí. `@JOB` es el nombre de la parte y `@MORE`, lo que su `if:` suma. Qué parte hereda lo decide ese guion.
 */
const INHERIT_STEP = [
  '      - name: El verde de la punta anterior, si este commit sólo suma una constancia',
  '        id: heredar',
  '        if: github.event_name == \'pull_request\' && github.event.action == \'synchronize\'@MORE',
  '        shell: bash',
  '        env:',
  '          GH_TOKEN: ${{ github.token }}',
  '          TYCON_CI_JOB: @JOB',
  '          BASE_REF: ${{ github.base_ref }}',
  '        run: |',
  '          BASE="$(git rev-parse --verify "origin/${BASE_REF}^{commit}")" || { echo "corre entera: no encuentro la base"; exit 0; }',
  '          git cat-file -e "${BASE}:' + FAST_PATH + '" || { echo "corre entera: la base no trae ' + FAST_PATH + '"; exit 0; }',
  '          git show "${BASE}:' + FAST_PATH + '" > "${RUNNER_TEMP}/ci-fast-path.js" || { echo "corre entera: no pude sacar el guion de la base"; exit 0; }',
  '          DECISION="$(cd "${RUNNER_TEMP}" && node ci-fast-path.js --root "${GITHUB_WORKSPACE}")" && SALIO=0 || SALIO=$?',
  '          MOSTRAR="${DECISION:-corre entera, el guion no contestó}"',
  '          echo "${MOSTRAR//[#:]/ }"',
  '          if [ "${SALIO}" = 0 ] && [ "${DECISION%% *}" = "hereda" ]; then echo "hereda=si" >> "${GITHUB_OUTPUT}"; fi',
];
const INHERIT_JOBS = {
  checks: ['Node ${{ matrix.node }} · ${{ matrix.part }}', ''],
  'windows-pr': ['Windows en cada pedido · ${{ matrix.scenario }}', ''],
  'public-ci': ['Calidad del pedido', ''],
};
const inheritCopy = ([job, more]) => INHERIT_STEP.map((l) => l.replace('@JOB', () => job).replace('@MORE', () => more));
const inheritStep = (id) => inheritCopy(INHERIT_JOBS[id]);
/**
 * El de `analyze`, en code-scanning.yml: decide por la misma parte que la calidad de `public-ci`, sólo en JavaScript, y trae
 * antes la base y las dos puntas (su checkout trae sólo el commit de mezcla). Sin poder traerlas, «corre entera».
 */
const SCANNING_INHERIT_STEP = inheritCopy(['Calidad del pedido', " && matrix.language == 'javascript-typescript'"]).flatMap((l) => (l !== '        run: |' ? [l] : [
  '          HEAD_SHA: ${{ github.event.pull_request.head.sha }}',
  l,
  '          git fetch --no-tags --depth=1 origin "+refs/heads/${BASE_REF}:refs/remotes/origin/${BASE_REF}" || { echo "corre entera: no pude traer la base"; exit 0; }',
  '          git fetch --no-tags --depth=2 origin "${HEAD_SHA}" || { echo "corre entera: no pude traer las dos puntas"; exit 0; }',
]));
/** Cómo termina el único `if:` que lee esa salida en code-scanning.yml: el del aviso de calidad, que con la herencia no corre. */
const SCANNING_READER = / && steps\.heredar\.outputs\.hereda != 'si'$/;
/** Lo que nombra la herencia: fuera de su lugar es rojo. */
const INHERIT_WORDS = /ci-fast-path|steps\s*\.\s*heredar\b|\bhereda\b|\bINHERIT\b/;
const INHERIT_ENV = '          INHERIT: ${{ steps.heredar.outputs.hereda }}';
const INHERIT_GUARD = 'if ($env:INHERIT -eq \'si\') { Write-Output "verde heredado de la ejecución de la punta anterior: este commit sólo suma una constancia (T-737)"; exit 0 }';
/**
 * Los cinco pasos que bajan el código, hasta tres veces (T-2416). Los dos primeros intentos son los únicos pasos, fuera de los
 * de la cobertura, que pueden fallar sin poner rojo el trabajo, y sólo copiados a la letra: el tercero no puede.
 */
const CHECKOUT_TRIES = [1, 2, 3].flatMap((n) => {
  const again = n > 1 ? [`        if: steps.code-${n - 1}.outcome == 'failure'`] : [];
  return [
    ...(n > 1 ? [
      `      - name: Una carpeta nueva, porque el intento ${n - 1} no bajó el código`,
      ...again,
      '        shell: bash',
      '        working-directory: ${{ runner.temp }}',
      '        run: |',
      `          echo "::warning::descarga del código: el intento ${n - 1} falló o no terminó, va el ${n} en una carpeta nueva"`,
      '          rm -f git-credentials-*.config', // la credencial que un intento cortado deja en la carpeta temporal
      `          mv "\${GITHUB_WORKSPACE}" "\${RUNNER_TEMP}/stuck-checkout-${n - 1}"`,
      '          mkdir "${GITHUB_WORKSPACE}"',
    ] : []),
    '      - uses: actions/checkout@SHA',
    ...(n < 3 ? [`        id: code-${n}`] : []),
    ...again,
    ...(n < 3 ? ['        continue-on-error: true'] : []),
    '        timeout-minutes: 3',
    '        with:',
    '          fetch-depth: 0',
    '          persist-credentials: false',
  ];
});
/** El trabajo `public-ci` de ci.yml, sin su `needs:`: la calidad del pedido (T-862) y el veredicto. */
const VERDICT_JOB = [
  '  public-ci:',
  '    if: always() && (github.event_name != \'push\' || github.actor != \'github-merge-queue[bot]\')',
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 50',
  '    permissions:',
  '      contents: read',
  '      actions: read',
  '      checks: read',
  '    steps:',
  ...CHECKOUT_TRIES,
  ...inheritStep('public-ci'),
  '      - name: Calidad del pedido',
  '        id: calidad',
  '        if: needs.checks.result != \'skipped\'',
  '        env:',
  '          INHERIT: ${{ steps.heredar.outputs.hereda }}',
  '          GH_TOKEN: ${{ github.token }}',
  '          BASE_REF: ${{ github.base_ref }}',
  '          BASE_SHA: ${{ github.event.merge_group.base_sha }}',
  '        run: |',
  '          if [ "${INHERIT:-}" = "si" ]; then echo "verde heredado de la ejecución de la punta anterior: este commit sólo suma una constancia (T-737)"; exit 0; fi',
  '          if [ "${GITHUB_EVENT_NAME}" != "pull_request" ] && [ "${GITHUB_EVENT_NAME}" != "merge_group" ]; then echo "fuera de un pedido y de la cola no hay nada que mirar"; exit 0; fi',
  '          BASE="$(git rev-parse --verify "${BASE_SHA:-origin/${BASE_REF}}^{commit}")" || { echo "::error::no pude correr: no encuentro la base"; exit 1; }',
  '          git cat-file -e "${BASE}:' + QUALITY_GATE + '" || { echo "::notice::la base todavía no trae ' + QUALITY_GATE + ': la calidad de este pedido no se exige"; exit 0; }',
  '          git show "${BASE}:' + QUALITY_GATE + '" > "${RUNNER_TEMP}/pr-quality-gate.js" || exit 1',
  '          cd "${RUNNER_TEMP}" && node pr-quality-gate.js',
  '      - name: Todos los jobs terminaron bien',
  '        env:',
  '          RESULTS: ${{ join(needs.*.result, \' \') }}',
  '          CHECKS: ${{ needs.checks.result }}',
  '          WINDOWS_PR: ${{ needs.windows-pr.result }}',
  '          QUALITY: ${{ steps.calidad.conclusion }}',
  '          DRAFT: ${{ github.event.pull_request.draft == true }}',
  '        run: |',
  '          if [ "${DRAFT}" = "true" ]; then echo "::error::pedido en borrador: la CI no corrió; corre entera al sacarlo del borrador"; exit 1; fi',
  '          echo "resultados: ${RESULTS}"',
  '          [ -n "${RESULTS}" ] || exit 1',
  '          [ "${QUALITY}" = "success" ] || exit 1',
  '          if [ "${GITHUB_EVENT_NAME}" = "pull_request" ]; then',
  '            [ "${CHECKS}" = "success" ] || exit 1',
  '            [ "${WINDOWS_PR}" = "success" ] || exit 1',
  '            for r in ${RESULTS}; do',
  '              [ "${r}" = "success" ] || [ "${r}" = "skipped" ] || exit 1',
  '            done',
  '            exit 0',
  '          fi',
  '          for r in ${RESULTS}; do',
  '            [ "${r}" = "success" ] || exit 1',
  '          done',
];
/** El paso que lee qué Node instalar: corre antes de lo que decide y en el trabajo que etiqueta. */
const NODE_STEP = [
  '      - name: El Node fijo del arnés',
  '        id: node-fijo',
  '        shell: bash',
  '        run: |',
  '          VERSION="$(jq -er \'.version\' scripts/production/node-official.json)" || { echo "::error::no pude leer la versión de scripts/production/node-official.json"; exit 1; }',
  '          [[ "${VERSION}" =~ ^v[0-9]+\\.[0-9]+\\.[0-9]+$ ]] || { echo "::error::scripts/production/node-official.json no trae una versión (vN.N.N)"; exit 1; }',
  '          echo "version=${VERSION}" >> "${GITHUB_OUTPUT}"',
];
/** El paso de `checks` que corre los controles: el guion y las reglas salen de la base, nunca del pedido. */
const BASE_STEP = [
  '      - name: Los pasos de la CI pública que le tocan a esta parte',
  '        env:',
  '          INHERIT: ${{ steps.heredar.outputs.hereda }}',
  '          TYCON_PUBLIC_CI_OUT: ${{ runner.temp }}/public-ci',
  '          TYCON_PUBLIC_CI_PART: ${{ matrix.part }}',
  '          BASE_REF: ${{ github.base_ref || github.event.merge_group.base_ref }}',
  '          BASE_SHA: ${{ github.event.merge_group.base_sha }}',
  '          TYCON_COVERAGE_OUT: ${{ runner.temp }}/coverage/${{ matrix.part }}.lcov',
  '        run: |',
  '          if [ "${INHERIT:-}" = "si" ] && [ "${TYCON_PUBLIC_CI_PART}" = "checks" ]; then echo "este commit sólo suma una constancia y la punta anterior salió entera en verde: checks corre sólo lo que mira el rango y los commits"; export TYCON_PUBLIC_CI_SHORT=1; elif [ "${INHERIT:-}" = "si" ]; then echo "verde heredado de la ejecución de la punta anterior: este commit sólo suma una constancia (T-737)"; exit 0; fi',
  '          export TYCON_PUBLIC_CI_EVENT="${GITHUB_EVENT_NAME}"',
  '          if [ "${GITHUB_EVENT_NAME}" = "pull_request" ] || [ "${GITHUB_EVENT_NAME}" = "merge_group" ]; then',
  '            BASE="${BASE_SHA:-$(git rev-parse --verify "origin/${BASE_REF#refs/heads/}^{commit}")}" || exit 1',
  '            git cat-file -e "${BASE}^{commit}" || exit 1',
  '            git cat-file -e "${BASE}:scripts/ci/run-base-controls.sh" || { echo "::error::no pude correr: la base no trae scripts/ci/run-base-controls.sh; los controles de un pedido salen de la base, nunca del pedido"; exit 1; }',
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
  '            export TYCON_FROM_FORK',
  '            bash "${RUNNER_TEMP}/public-ci-base.sh" --root . --clean-machine --range "${BASE}...HEAD" --base "${BASE}"',
  '          else',
  '            bash scripts/ci/public-ci.sh --clean-machine',
  '          fi',
];
/** version-tag.yml: lo que decide que hay versión, quién la aprueba y el trabajo que etiqueta. */
const PLAN_JOB = {
  if: 'github.event_name == \'workflow_run\' && github.event.workflow_run.conclusion == \'success\'',
  env: { TAG_SHA: '${{ github.event.workflow_run.head_sha }}' },
  outputs: { next: '${{ steps.plan.outputs.next }}' },
};
const PLAN_STEP = {
  id: 'plan',
  env: { GITHUB_TOKEN: '${{ github.token }}', RUN_ID: '${{ github.event.workflow_run.id }}' },
  run: 'node scripts/ci/version-tag.js plan --sha "${TAG_SHA}" --run "${RUN_ID}"',
};
const APPROVAL_JOB = [
  '  urgent-approval:',
  '    needs: [plan, windows-short]',
  '    if: ${{ !cancelled() && (needs.windows-short.result == \'success\' || needs.plan.outputs.next == \'approval\') }}',
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 10',
  '    environment: urgent-version',
  '    env:',
  '      TAG_SHA: ${{ github.event.workflow_run.head_sha || github.sha }}',
  '    steps:',
  '      - name: La versión está aprobada',
  '        run: echo "versión aprobada para ${TAG_SHA}"',
];
const RELEASE_RUN = 'node scripts/ci/weekly-release.js --sha "${TAG_SHA}"';
/** El único trabajo que escribe en el repo. */
const TAG_JOB = [
  '  tag:',
  '    needs: [plan, urgent-approval]',
  '    if: ${{ !cancelled() && (needs.plan.outputs.next == \'tag\' || needs.urgent-approval.result == \'success\') }}',
  '    runs-on: ubuntu-latest',
  '    timeout-minutes: 10',
  '    concurrency:',
  '      group: version-tag',
  '      cancel-in-progress: false',
  '    env:',
  '      TAG_SHA: ${{ github.event.workflow_run.head_sha || github.sha }}',
  '      APPROVED: ${{ needs.urgent-approval.result == \'success\' }}',
  '    permissions:',
  '      contents: write',
  '    steps:',
  '      - uses: actions/checkout@SHA',
  '        with:',
  '          fetch-depth: 0',
  ...NODE_STEP,
  '      - uses: actions/setup-node@SHA',
  '        with:',
  '          node-version: ${{ steps.node-fijo.outputs.version }}',
  '      - name: La etiqueta con el número de esta versión',
  '        run: node scripts/ci/version-tag.js tag --sha "${TAG_SHA}" --approved "${APPROVED}"',
  '      - name: La versión de la semana, si pasaron 7 días desde la última',
  '        env:',
  '          GITHUB_TOKEN: ${{ github.token }}',
  '          MAINTAINER_LOGINS: ${{ vars.MAINTAINER_LOGINS }}',
  `        run: ${RELEASE_RUN}`,
];
/** npm-publish.yml: desde dónde se publica y el paso que publica. */
const PUBLISH_ONLY_MAIN = "github.ref == 'refs/heads/main'";
const PUBLISH_STEP = [
  '      - name: Publicar en etapas (la aprueba una persona con 2FA)',
  '        if: steps.preflight.outputs.publish == \'yes\'',
  '        working-directory: scripts/setup/npm',
  '        run: |',
  '          set -euo pipefail',
  '          npm stage publish',
];
/**
 * La huella de los pasos de antes, sin comentarios y con el sha de cada acción: un comando de más ahí, o una acción traída de
 * otro commit, podría publicar con la identidad de la ejecución.
 */
const BEFORE_PUBLISH = '7df38ddc3f2796dfbe59f1553ceb958b29d63e83bcaafa99c523b6f77583d02c';

// ── el lector ────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Un `\r` que no va seguido de `\n`, un tabulador o un carácter de control: los de C0 menos `\n` y `\r`, DEL, y los tres
 * saltos de línea de Unicode (0x85, 0x2028 y 0x2029), que para YAML pueden esconder un renglón detrás de un comentario.
 */
const ODD_CHARACTER = new RegExp(`\\r(?!\\n)|[\\x00-\\x09\\x0B\\x0C\\x0E-\\x1F\\x7F\\x85${String.fromCharCode(0x2028, 0x2029)}]`);
/** Una expresión entera en su renglón. Un `}}` entre comillas simples no la cierra. */
const EXPRESSION = /\$\{\{((?:[^'}]|'[^']*')*)\}\}/g;
/** Un renglón vacío o de sólo comentario. Sólo el espacio es sangría: otro blanco adelante es código. */
const NOT_CODE = /^ *(#|$)/;
const KEY_LINE = /^( *)(- +)?([A-Za-z_][\w-]*):(?: +(.*))?$/;
const ITEM_LINE = /^( *)- +(.+)$/;

/** El valor de un renglón, sin su comentario; tira un error si está escrito de una forma que este lector no lee. */
function scalar(raw, item) {
  const v = raw.startsWith("'") ? raw.replace(/^('(?:[^']|'')*') +#.*$/, '$1').trim() : raw.replace(/(?:^| +)#.*$/, '').trim();
  if (v === '' || v === '|') return v || null;
  if (v.startsWith("'")) {
    if (!/^'(?:[^']|'')*'$/.test(v)) throw new Error('comillas simples que no cierran en su renglón');
    return v.slice(1, -1).replace(/''/g, "'");
  }
  if (v.startsWith('[')) {
    if (!/^\[[\w./ ,-]*\]$/.test(v)) throw new Error('una lista en un renglón lleva sólo nombres, y cierra ahí');
    return v.slice(1, -1).split(',').map((x) => x.trim()).filter(Boolean);
  }
  if (/^["{&*>!%@`?|]|^- /.test(v)) throw new Error(`un valor no empieza con «${v[0]}»`);
  if (item && /:( |$)/.test(v)) throw new Error('una clave escrita de otra forma');
  return v;
}

/** El archivo leído: { doc, rows, span, inBlock }. `inBlock`, los renglones de adentro de un `|`. `span` da los renglones [desde, hasta) de cada trabajo y cada paso. */
function parse(text) {
  const rows = text.split(/\r?\n/);
  const fail = (row, why) => { throw new Error(`línea ${row + 1}: ${why}`); };
  const odd = ODD_CHARACTER.exec(text);
  if (odd) fail(text.slice(0, odd.index).split('\n').length - 1, `hay un tabulador, un retorno de carro suelto o un carácter de control (código ${odd[0].charCodeAt(0)})`);
  const tokens = [];
  const inBlock = new Set();
  for (let i = 0; i < rows.length; i++) {
    if (NOT_CODE.test(rows[i])) continue;
    const row = i;
    const key = KEY_LINE.exec(rows[i]);
    const item = key ? null : ITEM_LINE.exec(rows[i]);
    if (!key && !item) fail(row, 'no es `clave: valor` ni `- valor` (sin comillas en la clave, y el valor en el mismo renglón)');
    const col = (key || item)[1].length;
    let value;
    try { value = scalar((key ? key[4] : item[2]) || '', !!item); } catch (e) { fail(row, e.message); }
    if (item || key[2]) tokens.push({ row, col, dash: true, value: item ? value : undefined });
    if (item && (value === null || value === '|')) fail(row, 'un elemento de lista lleva su valor en el mismo renglón');
    if (item) continue;
    const own = col + (key[2] || '').length;
    if (value === '|') {
      const block = [];
      while (i + 1 < rows.length && (/^ *$/.test(rows[i + 1]) || rows[i + 1].search(/[^ ]/) > own)) { block.push(rows[++i]); inBlock.add(i); }
      const base = Math.max(0, (block.find((r) => r.trim()) || '').search(/[^ ]/));
      value = block.map((r) => r.slice(base)).join('\n').trim();
    }
    tokens.push({ row, col: own, dash: false, key: key[3], value });
  }
  const span = new Map();
  let p = 0;
  const node = () => {
    const { col, dash } = tokens[p];
    const out = dash ? [] : Object.create(null);
    while (tokens[p] && tokens[p].col === col && tokens[p].dash === dash) {
      const t = tokens[p++];
      if (!dash && t.key in out) fail(t.row, `la clave \`${t.key}\` está dos veces`);
      let value = t.value;
      if (value === undefined || (value === null && tokens[p] && tokens[p].col > col)) {
        value = node();
        span.set(value, [t.row, tokens[p] ? tokens[p].row : rows.length]);
      }
      if (dash) out.push(value); else out[t.key] = value;
    }
    return out;
  };
  if (!tokens.length || tokens[0].col || tokens[0].dash) throw new Error('no empieza con una clave sin sangría');
  const doc = node();
  if (p < tokens.length) fail(tokens[p].row, 'cuelga de un renglón que ya tiene valor, o su sangría no cierra con la de arriba');
  return { doc, rows, span, inBlock };
}

// ── lo que comparten las reglas ──────────────────────────────────────────────────────────────────────────────────────
const isMap = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const at = (rows) => rows.map((r) => r + 1).join(', ');
const jobsOf = (f) => (isMap(f.doc.jobs) ? Object.entries(f.doc.jobs).filter(([, j]) => isMap(j)) : []);
const jobOf = (f, id) => (jobsOf(f).find(([name]) => name === id) || [])[1];
const stepsOf = (job) => (job && Array.isArray(job.steps) ? job.steps.filter(isMap) : []);
const runOf = (step) => (typeof step.run === 'string' ? step.run : '');
const usesOf = (step) => (typeof step.uses === 'string' ? step.uses : '');
/** Un paso sin su nombre, que es para las personas. */
const bare = (step) => Object.fromEntries(Object.entries(step).filter(([k]) => k !== 'name'));
/** Los números de los renglones de código de un trabajo o de un paso. */
function codeRows(f, node) {
  const [from, to] = f.span.get(node) || [0, 0];
  return Array.from({ length: to - from }, (_, k) => from + k).filter((r) => !NOT_CODE.test(f.rows[r]));
}
/** Lo primero en que los renglones `have` difieren de la copia, dicho para una persona; null si son los mismos. */
function differs(f, have, copy) {
  for (let k = 0; k < Math.max(have.length, copy.length); k++) {
    const line = k < have.length ? f.rows[have[k]].replace(/@[0-9a-f]{40} # v[\d.]+$/, '@SHA') : null;
    if (line === copy[k]) continue;
    if (line === null) return `falta «${copy[k].trim()}»`;
    return `línea ${have[k] + 1}: hay «${line.trim()}»${copy[k] === undefined ? ', de más' : ` y la copia dice «${copy[k].trim()}»`}`;
  }
  return null;
}
const CHANGE_BOTH = 'Si el cambio es a propósito, cambiá la copia de scripts/ci/check-public-workflow.js en el mismo commit';

/** Los pasos de `job` que son la descarga del código copiada a la letra, o ninguno. El análisis baja un solo commit. */
function checkoutTries(f, job, mode) {
  const steps = stepsOf(job);
  const from = steps.findIndex((s) => s.id === 'code-1');
  const tries = from < 0 ? [] : steps.slice(from, from + 5);
  const copy = mode === 'scanning' ? CHECKOUT_TRIES.filter((l) => !l.includes('fetch-depth')) : CHECKOUT_TRIES;
  return differs(f, tries.flatMap((s) => codeRows(f, s)), copy) ? [] : tries;
}

/** Los pasos que pueden llevar el token propio: deciden con un guion de la base, o no corren código del repo. */
function tokenSteps(f, mode) {
  if (mode === 'tagger') return [...stepsOf(jobOf(f, 'plan')), ...stepsOf(jobOf(f, 'tag'))].filter((s) => [PLAN_STEP.run, RELEASE_RUN].includes(s.run));
  if (mode === 'scanning') return stepsOf(jobOf(f, 'analyze')).filter((s) => s.id === 'heredar');
  if (mode !== 'ci') return [];
  return [
    ...Object.keys(INHERIT_JOBS).flatMap((id) => stepsOf(jobOf(f, id)).filter((s) => s.id === 'heredar')),
    ...stepsOf(jobOf(f, 'public-ci')).filter((s) => s.id === 'calidad'),
    ...stepsOf(jobOf(f, 'coverage-xml')).filter((s) => jobOf(f, 'coverage-xml').if === COVERAGE_IF && /^for intento in [\d ]+; do\n/.test(runOf(s)) && !/scripts\//.test(runOf(s))),
  ];
}
const TOKEN_LINE = /^ {10}(?:GH|GITHUB)_TOKEN: \$\{\{ github\.token \}\}$/;

// ── las reglas ───────────────────────────────────────────────────────────────────────────────────────────────────────
/** Las que leen el texto: corren también si el archivo no se pudo leer entero. */
const TEXT_RULES = [
  {
    id: 'pull-request-target',
    check(f) {
      const hits = f.rows.flatMap((l, r) => (/pull_request_target/i.test(l) ? [r] : []));
      return hits.length ? `aparece \`pull_request_target\` (línea ${at(hits)}): corre el código del pedido con los permisos del repo` : null;
    },
  },
  {
    id: 'secrets',
    check(f, mode) {
      // el contexto de secretos, y el token por cualquier camino: con punto, por índice, o volcando el contexto entero
      const allowed = f.doc ? new Set(tokenSteps(f, mode).flatMap((s) => codeRows(f, s))) : null;
      const whole = (l) => [...l.matchAll(EXPRESSION)].some((m) => /(?<![\w.-])github(?!\s*\.\s*[a-z_]|[\w-])/i.test(m[1].replace(/'[^']*'/g, "''")));
      const hits = f.rows.flatMap((l, r) => ((!/\bsecrets\b|\bgithub\s*\.\s*token\b|\bgithub\s*\[/i.test(l) && !whole(l))
        || (TOKEN_LINE.test(l) && (!allowed || allowed.has(r))) ? [] : [r]));
      return hits.length ? `lee un secreto (línea ${at(hits)}): los flujos públicos no usan ninguno, y el token propio va sólo en los pasos que lo necesitan` : null;
    },
  },
  {
    id: 'uses-by-sha',
    check(f) {
      // la clave `uses` venga detrás de lo que venga (un espacio, `{`, `[`, una coma, una comilla): no una lista de formas
      const pinned = /^ *(?:- +)?uses: +[A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+@[0-9a-f]{40} +# *v\d+(?:\.\d+){0,2}$/;
      const bad = f.rows.flatMap((l, r) => (!NOT_CODE.test(l) && /(^|[^A-Za-z0-9_-])uses["']?\s*:/.test(l) && !pinned.test(l) ? [r] : []));
      return bad.length ? `\`uses:\` sin fijar por el sha completo de su commit con el tag como comentario (línea ${at(bad)})` : null;
    },
  },
];

const PLAIN_FORM = {
  id: 'plain-form',
  check(f, mode) {
    if (f.problem) return f.problem;
    const code = f.rows.map((l, r) => [l, r]).filter(([l]) => !NOT_CODE.test(l));
    const open = f.rows.findIndex((l, r) => l.replace(EXPRESSION, '').includes('${{') || (f.inBlock.has(r) && NOT_CODE.test(l) && l.includes('${{')));
    if (open >= 0) return `línea ${open + 1}: una expresión que no cierra en su renglón, o en un comentario de un \`run:\` (se evalúa igual)`;
    const env = code.find(([l]) => /\b(?:BASH_ENV|GITHUB_ENV)\b/.test(l));
    if (env) return `línea ${env[1] + 1}: \`BASH_ENV\` y \`GITHUB_ENV\` cambian lo que corren los pasos que siguen`;
    const odd = [f.doc, f.doc.jobs, ...jobsOf(f).flatMap(([, j]) => [j, ...stepsOf(j)])].flatMap((n) => Object.keys(n || {})).find((k) => /[A-Z]/.test(k));
    if (odd) return `la clave \`${odd}\` va en minúsculas`;
    for (const [where, node, banned] of [['arriba', f.doc, ['defaults', 'env']], ...jobsOf(f).map(([id, j]) => [`en \`${id}\``, j, ['defaults', 'container', 'services', 'continue-on-error', ...((JOB_ENV[mode] || []).includes(id) ? [] : ['env'])]])]) {
      const key = banned.find((k) => k in node);
      if (key) return `\`${key}:\` ${where}: vale para todos los pasos, también para el que juzga`;
    }
    return null;
  },
};

const COMMON_RULES = [
  {
    id: 'triggers',
    check(f, mode) {
      const on = isMap(f.doc.on) ? f.doc.on : {};
      const seen = Object.fromEntries(Object.entries(on).map(([k, v]) => [k, TRIGGERS[mode][k] === ANY && v !== null ? ANY : v]));
      return same(seen, TRIGGERS[mode]) ? null : `el \`on:\` es ${JSON.stringify(TRIGGERS[mode])}, en ese orden y nada más, y dice ${JSON.stringify(f.doc.on)}`;
    },
  },
  {
    id: 'permissions',
    check(f, mode) {
      const table = PERMISSIONS[mode];
      if (!same(f.doc.permissions, table.top)) return `arriba de todo van \`permissions\` ${JSON.stringify(table.top)} y nada más`;
      for (const [id, job] of jobsOf(f)) {
        if ('permissions' in job && !(id in table.jobs)) return `el trabajo \`${id}\` no lleva permisos propios`;
        if ('permissions' in job && !same(job.permissions, table.jobs[id])) return `el trabajo \`${id}\` lleva ${JSON.stringify(table.jobs[id])} y nada más`;
        const checkouts = stepsOf(job).filter((s) => /^actions\/checkout@/i.test(usesOf(s)));
        const writes = Object.values(job.permissions || table.top).includes('write');
        if (writes && !(table.runsCode || []).includes(id) && (checkouts.length || stepsOf(job).some((s) => 'run' in s))) return `el trabajo \`${id}\` escribe: no trae el repo ni corre comandos`;
        const foreign = writes && [job, ...stepsOf(job)].find((s) => 'uses' in s && (s === job || !/^(?:actions(?!\/github-script)|github)(?:\/[\w-]+)+@/i.test(usesOf(s))));
        if (foreign) return `el trabajo \`${id}\` escribe: usa sólo acciones de \`actions/\` o \`github/\` (y no \`github-script\`, que corre lo que le pasen), y trae \`${usesOf(foreign)}\``;
        if (!(table.keepsCredential || []).includes(id) && checkouts.some((s) => !isMap(s.with) || s.with['persist-credentials'] !== 'false' || /[A-Z]/.test(Object.keys(s.with)))) return `el checkout de \`${id}\` deja guardada la credencial: lleva \`persist-credentials: false\``;
      }
      return null;
    },
  },
  {
    id: 'aggregate-job',
    check(f, mode) {
      // una expresión en el nombre puede valer cualquier cosa
      const shows = (name) => /public-ci/i.test(name) || new RegExp(`^${name.replace(EXPRESSION, '\0').replace(/[^\w\0]/g, '\\$&').replace(/\0/g, '.*')}$`, 'i').test('public-ci');
      const twin = jobsOf(f).find(([id, j]) => (id === 'public-ci' ? mode !== 'ci' || 'name' in j : shows(String(j.name))));
      if (twin) return `el trabajo \`${twin[0]}\` se mostraría con el nombre del chequeo exigido, o se lo cambia: \`public-ci\` sale sólo del trabajo \`public-ci\` de ci.yml, sin otro nombre`;
      // un paso que tapa su rojo pone verde la noche o la prueba corta, y de ese verde sale una versión
      for (const [id, j] of mode === 'scanning' ? [] : jobsOf(f)) {
        const tries = mode === 'ci' ? checkoutTries(f, j, mode) : [];
        const quiet = mode === 'ci' && COVERAGE_JOBS.includes(id) ? null : stepsOf(j).find((s) => 'continue-on-error' in s && !tries.includes(s) && !/^actions\/upload-artifact@/.test(usesOf(s)));
        if (quiet) return `un paso de \`${id}\` deja pasar su rojo (\`continue-on-error\`, línea ${codeRows(f, quiet)[0] + 1}): eso va sólo en los de la cobertura de ci.yml y en los dos primeros intentos de bajar el código, con sus cinco pasos copiados. ${CHANGE_BOTH}`;
      }
      if (mode !== 'ci') return null;
      const job = jobOf(f, 'public-ci');
      if (!job) return 'falta el trabajo `public-ci`, el chequeo con nombre estable';
      const missing = MUST_WAIT.filter((id) => !Array.isArray(job.needs) || !job.needs.includes(id));
      if (missing.length) return `el trabajo \`public-ci\` no espera (\`needs\`) a: ${missing.join(', ')}`;
      const problem = differs(f, codeRows(f, job).filter((r) => !/^ {4}needs: /.test(f.rows[r])), VERDICT_JOB);
      if (problem) return `el trabajo \`public-ci\` juzga el pedido y va copiado: ${problem}. ${CHANGE_BOTH}`;
      return null;
    },
  },
];

const CI_RULES = [
  {
    id: 'base-controls',
    check(f) {
      const job = jobOf(f, 'checks');
      const matrix = job && isMap(job.strategy) && isMap(job.strategy.matrix) ? job.strategy.matrix : {};
      if (!Array.isArray(matrix.part) || !matrix.part.includes('checks') || 'exclude' in matrix) return 'la matriz de `checks` trae la parte `checks`, la que corre los controles, y no excluye ninguna';
      const steps = stepsOf(job).filter((s) => /TYCON_PUBLIC_CI_PART/.test(JSON.stringify(s)));
      if (steps.length !== 1) return 'el trabajo `checks` tiene un paso, y uno solo, que corre los controles de la base';
      const problem = differs(f, codeRows(f, steps[0]), BASE_STEP);
      return problem ? `el paso de \`checks\` que corre los controles de la base va copiado: ${problem}. ${CHANGE_BOTH}` : null;
    },
  },
  {
    id: 'fast-path',
    check(f) {
      const own = new Set([...codeRows(f, jobOf(f, 'public-ci')), ...stepsOf(jobOf(f, 'checks')).filter((s) => /TYCON_PUBLIC_CI_PART/.test(JSON.stringify(s))).flatMap((s) => codeRows(f, s))]);
      for (const id of Object.keys(INHERIT_JOBS)) {
        const steps = stepsOf(jobOf(f, id));
        const k = steps.findIndex((s) => s.id === 'heredar');
        if (k < 0) return `el trabajo \`${id}\` no tiene el paso que decide si se hereda (\`id: heredar\`)`;
        const problem = differs(f, codeRows(f, steps[k]), inheritStep(id));
        if (problem) return `el paso de \`${id}\` que decide si se hereda va copiado: ${problem}. ${CHANGE_BOTH}`;
        const tries = checkoutTries(f, jobOf(f, id), 'ci');
        if (steps.slice(0, k).filter((s) => !tries.includes(s)).some((s) => ('run' in s ? differs(f, codeRows(f, s), NODE_STEP) : !/^actions\/(?:checkout|setup-node)@/.test(usesOf(s))))) return `en \`${id}\` corre algo antes del paso que decide si se hereda`;
        for (const r of codeRows(f, steps[k])) own.add(r);
      }
      const reader = stepsOf(jobOf(f, 'windows-pr')).find((s) => isMap(s.env) && 'INHERIT' in s.env);
      if (!reader || !runOf(reader).startsWith(`${INHERIT_GUARD}\n`)) return 'el paso de `windows-pr` que corre el escenario sale verde en su primera línea sólo con `hereda=si`';
      for (const r of codeRows(f, reader)) if (f.rows[r] === INHERIT_ENV || f.rows[r].trim() === INHERIT_GUARD) own.add(r);
      const stray = f.rows.flatMap((l, r) => (!NOT_CODE.test(l) && !own.has(r) && INHERIT_WORDS.test(l) ? [r] : []));
      return stray.length ? `lo del paso que decide si se hereda se nombra fuera de su lugar (línea ${at(stray)})` : null;
    },
  },
];

const SCANNING_RULES = [{
  id: 'fast-path',
  check(f) {
    const steps = stepsOf(jobOf(f, 'analyze'));
    const k = steps.findIndex((s) => s.id === 'heredar');
    if (k < 0) return 'el trabajo `analyze` no tiene el paso que decide si se hereda la calidad (`id: heredar`)';
    const problem = differs(f, codeRows(f, steps[k]), SCANNING_INHERIT_STEP);
    if (problem) return `el paso de \`analyze\` que decide si se hereda la calidad va copiado: ${problem}. ${CHANGE_BOTH}`;
    const tries = checkoutTries(f, jobOf(f, 'analyze'), 'scanning');
    if (steps.slice(0, k).some((s) => !tries.includes(s))) return 'en `analyze` corre algo más que la descarga del código, copiada a la letra, antes del paso que decide si se hereda la calidad';
    const own = new Set(codeRows(f, steps[k]));
    const readers = f.rows.flatMap((l, r) => (!NOT_CODE.test(l) && !own.has(r) && INHERIT_WORDS.test(l) ? [r] : []));
    return readers.length === 1 && /^ {8}if: /.test(f.rows[readers[0]]) && SCANNING_READER.test(f.rows[readers[0]]) ? null : `la salida del paso que decide se lee una sola vez, en el aviso de calidad (línea ${at(readers) || 'ninguna'})`;
  },
}];

const TAGGER_RULES = [{
  id: 'tag-gate',
  check(f) {
    const [plan, approval, tag] = ['plan', 'urgent-approval', 'tag'].map((id) => jobOf(f, id));
    if (!plan || !approval || !tag) return 'faltan `plan`, `urgent-approval` o `tag`';
    // quién decide que hay versión: la noche entera y en verde, preguntada a la plataforma
    if (!same([plan.if, plan.env, plan.outputs], [PLAN_JOB.if, PLAN_JOB.env, PLAN_JOB.outputs])) return `\`plan\` lleva este \`if\`, \`env\` y \`outputs\`: ${JSON.stringify(PLAN_JOB)}`;
    const decides = stepsOf(plan).filter((s) => s.id === 'plan');
    if (decides.length !== 1 || !same(bare(decides[0]), PLAN_STEP)) return `el paso que decide en \`plan\` es ${JSON.stringify(PLAN_STEP)}`;
    const problem = differs(f, codeRows(f, approval), APPROVAL_JOB) || differs(f, codeRows(f, tag), TAG_JOB);
    return problem ? `quién aprueba y quién etiqueta van copiados: ${problem}. ${CHANGE_BOTH}` : null;
  },
}];

const PUBLISHER_RULES = [
  {
    id: 'publisher-enabled',
    check(f) {
      const [enabled, publish] = [jobOf(f, 'enabled') || {}, jobOf(f, 'publish') || {}];
      if (enabled.if !== PUBLISH_ONLY_MAIN) return `\`enabled\` lleva \`if: ${PUBLISH_ONLY_MAIN}\`: a mano, sólo sobre main`;
      if (!stepsOf(enabled).some((s) => s.id === 'flag' && isMap(s.env) && s.env.ENABLED === '${{ vars.NPM_PUBLISH_ENABLED }}')) return 'la habilitación se lee de la variable de repositorio `NPM_PUBLISH_ENABLED` (`vars.`, no un secreto)';
      return publish.needs === 'enabled' && publish.if === "needs.enabled.outputs.enabled == 'yes'" ? null : "`publish` lleva `needs: enabled` e `if: needs.enabled.outputs.enabled == 'yes'`: sin la variable sale salteado";
    },
  },
  {
    id: 'publisher-npm',
    check(f) {
      const inst = f.rows.filter((l) => !NOT_CODE.test(l) && /\bnpm\s+(?:install|i)\b.*\bnpm@/.test(l)).map((l) => l.trim());
      const m = inst.length === 1 && /^npm install -g npm@(\d+)\.(\d+)\.\d+$/.exec(inst[0]);
      if (!m) return `npm se instala UNA vez y en una versión exacta (\`npm install -g npm@x.y.z\`), nunca @latest ni un rango: ${inst.join(' · ') || 'no se instala'}`;
      return Number(m[1]) > 11 || (Number(m[1]) === 11 && Number(m[2]) >= 15) ? null : `${inst[0]}: es viejo, \`npm stage publish\` pide 11.15.0 o más`;
    },
  },
  {
    id: 'publisher-stage',
    check(f) {
      const code = f.rows.filter((l) => !NOT_CODE.test(l)).join('\n');
      if (/\bnpm\s+(?:-\S+\s+)*pub(?:lish)?\b/.test(code)) return 'publica con `npm publish` directo: va en etapas (`npm stage publish`), la aprueba una persona con 2FA';
      const steps = stepsOf(jobOf(f, 'publish'));
      const last = steps[steps.length - 1];
      const problem = last ? differs(f, codeRows(f, last), PUBLISH_STEP) : 'no hay pasos';
      if (problem || steps.slice(0, -1).some((s) => /npm\s+stage\b/.test(runOf(s)))) return `publica el último paso de \`publish\`, y va copiado: ${problem || 'publica otro antes'}. ${CHANGE_BOTH}`;
      const before = steps.slice(0, -1).map(runOf).join('\n');
      if (!before.includes('cp LICENSE scripts/setup/npm/LICENSE')) return 'copia LICENSE a la carpeta del paquete antes de empaquetar (npm no empaqueta rutas de afuera)';
      if (!before.includes('dist.integrity')) return 'mira lo ya publicado (`dist.integrity`) antes de publicar';
      const rows = steps.slice(0, -1).flatMap((s) => codeRows(f, s)).map((r) => f.rows[r]);
      const print = crypto.createHash('sha256').update(rows.join('\n')).digest('hex');
      return print === BEFORE_PUBLISH ? null : `cambió un paso de antes del que publica, y corren con la misma identidad de npm. Si es a propósito, poné \`BEFORE_PUBLISH = '${print}'\` en scripts/ci/check-public-workflow.js en el mismo commit`;
    },
  },
];

const rulesOf = (mode) => [...TEXT_RULES, PLAIN_FORM, ...COMMON_RULES, ...({ ci: CI_RULES, scanning: SCANNING_RULES, tagger: TAGGER_RULES, publisher: PUBLISHER_RULES }[mode] || [])];

/** @returns {{rule: string, detail: string}[]} las reglas rotas. Un archivo que no se pudo leer entero trae `plain-form`. */
function check(text, { tagger = false, publisher = false, scanning = false, nightly = false } = {}) {
  const mode = nightly ? 'nightly' : scanning ? 'scanning' : publisher ? 'publisher' : tagger ? 'tagger' : 'ci';
  let f;
  try { f = parse(text); } catch (e) { f = { rows: text.split(/\r?\n/), problem: e.message }; }
  const broken = [];
  for (const rule of f.problem ? [...TEXT_RULES, PLAIN_FORM] : rulesOf(mode)) {
    let detail = null;
    try { detail = rule.check(f, mode); } catch (e) { detail = `no pude evaluarla (${e.message})`; }
    if (detail) broken.push({ rule: rule.id, detail });
  }
  return broken;
}

/** Lo que hay en `.github/workflows/` y no es uno de los flujos conocidos (`WORKFLOWS`). */
function strayWorkflows(names) { return (names || []).filter((n) => !WORKFLOWS.includes(n)).sort(); }

const OPTIONS = { '--tagger': 'tagger', '--publisher': 'publisher', '--code-scanning': 'scanning', '--windows-nightly': 'nightly' };

function main(argv) {
  const mode = OPTIONS[argv[0]];
  const [file, ...more] = mode ? argv.slice(1) : argv;
  if (!file || more.length) {
    process.stderr.write(`uso: node scripts/ci/check-public-workflow.js [${Object.keys(OPTIONS).join('|')}] <archivo>\n`);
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
  const broken = check(text, mode ? { [mode]: true } : {});
  const total = rulesOf(mode || 'ci').length;
  for (const b of broken) console.log(`❌ check-public-workflow: ${b.rule} — ${b.detail}`);
  if (broken.length) {
    console.log(`❌ check-public-workflow: ${file}: ${broken.length} de ${total} reglas rotas`);
    return 1;
  }
  console.log(`✅ check-public-workflow: ${file} cumple las ${total} reglas`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { check, WORKFLOWS, strayWorkflows };
