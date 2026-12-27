'use strict';
/**
 * build/lint/rules.cjs — las reglas de lint del arnés: sólo corrección, nada de estilo.
 *
 * POR QUÉ EXISTE. Un error que sólo aparece al correr (una variable sin definir, un require a un archivo que no está,
 * una expresión regular que puede colgarse) apaga un freno sin que nadie se entere: los ganchos dejan pasar ante una
 * excepción. Estas reglas lo ven antes de correr. Lo que ya había el día que entraron está en baseline.json y no frena;
 * frena sólo lo nuevo (scripts/ci/lint-baseline.js).
 *
 * POR QUÉ ES UNA FUNCIÓN. No carga ningún módulo: recibe los complementos que le pasa lint-baseline.js, que los saca de
 * donde estén instalados (build/lint/node_modules en la CI, la carpeta compartida de la máquina en un commit). Así la
 * misma configuración sirve en los dos lugares.
 *
 * Qué reglas y dónde: diez en todo el alcance; la de expresiones que pueden colgarse, sólo en
 * los frenos, donde un cuelgue apaga un control; la de nombres repetidos, afuera (es estilo).
 *
 * Casos: scripts/tests/lint-baseline.test.js
 */

// Los frenos: los ganchos, la copia del freno de producción con sus bibliotecas y los ganchos del pipeline.
const BRAKES = [
  'scripts/hooks/**/*.js',
  'scripts/production/**/*.js',
  'skills/tycon-pipeline/scripts/hook-*.js',
  'skills/tycon-pipeline/scripts/on-*.js',
];

// Código que corre en un navegador: la página de la oficina, el sitio, y lo que se le pasa a `page.evaluate`.
const BROWSER = [
  'scripts/tools/office/page.js',
  'scripts/site/static/**/*.js',
  'scripts/nightly/dashboard/runs.js',
  'scripts/tools/site-guide-captures.js',
  'skills/tycon-pipeline/scripts/lib/layer-probe.js',
  'skills/tycon-pipeline/scripts/lib/mockup-shots.js',
];

// Las copias de bibliotecas que lleva el freno de producción cargan una vecina que en el repo no está a su lado:
// instalado, ese lugar lo ocupa la compartida de scripts/lib. Para esa carga, pedida desde esa carpeta, el
// resolvedor de la regla de cargas sin archivo mira la compartida; cualquier otra carga se resuelve como siempre. No
// usa la ruta de este archivo, que en la CI se lee desde una carpeta temporal.
const GUARD_LIBS = 'scripts/production/guard-libs/lib';
const INSTALLED_NEIGHBORS = ['./skills-dir.js'];
const installedNeighbors = {
  apply(resolver) {
    const hook = resolver.getHook('resolve');
    hook.tapAsync({ name: 'guard-libs-installed-neighbors', stage: -100 }, (request, resolveContext, callback) => {
      const dir = String(request.path || '').split('\\').join('/');
      if (!dir.endsWith(`/${GUARD_LIBS}`) || !INSTALLED_NEIGHBORS.includes(request.request)) return callback();
      const shared = { ...request, request: `../../../lib/${request.request.slice(2)}` };
      return resolver.doResolve(hook, shared, `${request.request}: la compartida de scripts/lib`, resolveContext, callback);
    });
  },
};

module.exports = function lintConfig({ n, regexp, globals }) {
  return [
    // un comentario dentro del archivo (`eslint-disable`, `global`) no apaga nada: si lo hiciera, un archivo nuevo
    // callaría una regla sin dejar rastro. Toda excepción va en este archivo, con su motivo; el pedido que la suma pide la
    // firma del dueño sólo si las reglas de la base dan rojo con él
    { linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' } },
    {
      files: ['**/*.js', '**/*.cjs'],
      languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: { ...globals.node } },
      plugins: { n },
      rules: {
        // un nombre que no existe: en un freno, una excepción al correr y el freno que deja pasar
        'no-undef': 'error',
        // una variable que nadie lee suele ser un resultado que se calculó y no se usó. Los argumentos y el error de un
        // `catch` sin usar no cuentan: son la forma de la función, no un descuido
        'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
        // la segunda clave pisa a la primera sin avisar
        'no-dupe-keys': 'error',
        // código después de un return o un throw: nunca corre
        'no-unreachable': 'error',
        // un case que sigue en el siguiente sin decirlo
        'no-fallthrough': 'error',
        // un bloque vacío que no es un `catch`: casi siempre falta el cuerpo. El `catch` vacío es a propósito en el arnés
        'no-empty': ['error', { allowEmptyCatch: true }],
        // la segunda declaración pisa a la primera
        'no-redeclare': 'error',
        // una condición que siempre da lo mismo: la rama que no corre nunca
        'no-constant-condition': 'error',
        // `typeof x === 'strng'`: la comparación que nunca es verdadera
        'valid-typeof': 'error',
        // un require con ruta literal a un archivo que no está: el módulo no carga
        'n/no-missing-require': ['error', { allowModules: ['jest-environment-node'] }],
      },
    },
    {
      // una expresión que puede tardar mucho con una entrada armada a propósito: en un freno, un cuelgue apaga el control
      files: BRAKES,
      plugins: { regexp },
      rules: { 'regexp/no-super-linear-backtracking': 'error' },
    },
    {
      files: BROWSER,
      languageOptions: { globals: { ...globals.browser } },
    },
    {
      // el texto que estos dos archivos le dan a la página del sitio usa la función de hora del sitio si existe (la mira
      // con `typeof` antes de llamarla)
      files: ['scripts/nightly/dashboard/runs.js', 'scripts/lib/org-config.js'],
      languageOptions: { globals: { horaLocalDelSitio: 'readonly' } },
    },
    {
      // corre dentro de jest, que define `expect`
      files: ['scripts/ci/test-setup/live-handles.js'],
      languageOptions: { globals: { expect: 'readonly' } },
    },
    {
      // el freno de producción busca la biblioteca de registro también con su nombre de antes, dentro de un try: que
      // falte es lo esperado. Es una excepción de este archivo, no un cambio al freno
      files: ['scripts/hooks/prod-access-guard.js'],
      rules: { 'n/no-missing-require': 'off' },
    },
    {
      // las copias del freno de producción: sus dos vecinas instaladas se buscan en las compartidas (ver arriba). La
      // regla sigue prendida para todo lo demás que cargan
      files: [`${GUARD_LIBS}/*.js`],
      settings: { n: { resolverConfig: { plugins: [installedNeighbors] } } },
    },
  ];
};

module.exports.BRAKES = BRAKES;
module.exports.BROWSER = BROWSER;
