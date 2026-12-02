'use strict';
// git-credential-args.test.js — ninguna llamada a git del arnés lleva la credencial en sus argumentos.
//
// `git -c http.extraheader=AUTHORIZATION: …` deja el token a la vista de cualquiera que mire la lista de procesos de la
// máquina mientras dura el clon. La forma del arnés es el entorno de ese proceso de git (GIT_CONFIG_COUNT, _KEY_n y
// _VALUE_n, como pipelines/operations/github/operations-auth.sh). Esta prueba mira el código que se ejecuta (pipelines,
// guiones, integraciones y skills) y frena una cabecera de credencial pasada con `-c`.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const CARPETAS = ['pipelines', 'scripts', 'integrations', 'skills'];
const TERMINACIONES = /\.(js|cjs|mjs|sh|ps1|ya?ml)$/;

// Lo que todavía pasa la credencial por argumento, con el motivo. Una excepción que ya no hace falta, frena.
const PENDIENTES = {};

function archivos(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'tests' || e.name === 'fixtures') continue;
      out.push(...archivos(abs));
    } else if (TERMINACIONES.test(e.name)) out.push(abs);
  }
  return out;
}

// `-c http.extraheader=…` en un comando de shell, o `'-c', `http.extraheader=…`` en una lista de argumentos
const CON_C = /-c\s+["']?http\.[^\s"'=]*extraheader|['"]-c['"]\s*,\s*[`'"]http\.[^`'"]*extraheader/i;

test('GitCredencial_NingunaLlamadaLaPasaEnLosArgumentos', () => {
  const hallados = new Set();
  const lineas = [];
  for (const c of CARPETAS) {
    for (const abs of archivos(path.join(ROOT, c))) {
      const rel = path.relative(ROOT, abs).split(path.sep).join('/');
      fs.readFileSync(abs, 'utf8').split('\n').forEach((l, i) => {
        if (CON_C.test(l)) { hallados.add(rel); if (!PENDIENTES[rel]) lineas.push(`${rel}:${i + 1}`); }
      });
    }
  }
  assert.deepStrictEqual(lineas, [], 'la credencial va en el entorno de ese git (GIT_CONFIG_*, como operations-auth.sh), no en sus argumentos');
  const sobran = Object.keys(PENDIENTES).filter((f) => !hallados.has(f));
  assert.deepStrictEqual(sobran, [], 'ya no pasan la credencial por argumento: sacalos de PENDIENTES');
});

// `git config [--local|--global|--add] http…extraheader <valor>`: la credencial en los argumentos y además grabada en el
// .git/config. En shell o en una lista de argumentos.
const AL_DISCO = /\bconfig\s+(?:--(?:local|global|add|replace-all)\s+)*["']?http\.[^\s"'=]*extraheader["']?\s+["'$A-Za-z]|['"]config['"]\s*,\s*(?:['"]--(?:local|global|add|replace-all)['"]\s*,\s*)*[`'"]http\.[^`'"]*extraheader[`'"]\s*,/i;
// En un yml, `$(System.AccessToken)` fuera de una entrada `NOMBRE: $(System.AccessToken)` (el env: del paso): Azure expande
// el macro en el guion que guarda en el disco del agente antes de correrlo. También en un comentario dentro del guion.
const ENTRADA_ENV = /^\s*[A-Za-z_][A-Za-z0-9_]*\s*:\s*\$\(System\.AccessToken\)\s*(#.*)?$/;
const EN_EL_TEXTO = (linea) => /\$\(System\.AccessToken\)/.test(linea) && !ENTRADA_ENV.test(linea);

// Lo que todavía la graba a propósito: el archivo, el renglón exacto (con el token por la variable del env: del paso) y
// el motivo. Vale para un solo renglón así; otro renglón que la grabe, o ése con el token escrito, frena. Una excepción
// que ya no hace falta, también.
const GRABADA_A_PROPOSITO = {
  'pipelines/operations/templates/ops-data.yml': {
    renglon: /^\s*git -C "\$S" config --local "http\.\$BUILD_REPOSITORY_URI\.extraheader" "AUTHORIZATION: bearer \$OPS_TOKEN" \|\| red "[^"]*"\s*$/,
    motivo: 'sólo para una copia vieja de un modelo, que no le pasa credentialInEnv: true y cuyos pasos esperan la credencial en el árbol; avisa que hay que actualizarla. Se saca cuando las copias de operaciones estén al día (A395)',
  },
};

test('GitCredencial_NiGrabadaEnElCloneNiEnElTextoDelPaso', () => {
  const hallados = new Map();
  const lineas = [];
  for (const c of CARPETAS) {
    for (const abs of archivos(path.join(ROOT, c))) {
      const rel = path.relative(ROOT, abs).split(path.sep).join('/');
      const yml = /\.ya?ml$/.test(rel);
      fs.readFileSync(abs, 'utf8').split('\n').forEach((l, i) => {
        if (AL_DISCO.test(l)) {
          const ex = GRABADA_A_PROPOSITO[rel];
          if (ex && ex.renglon.test(l)) hallados.set(rel, (hallados.get(rel) || 0) + 1);
          else lineas.push(`${rel}:${i + 1} (grabada en el .git/config)`);
        }
        if (yml && EN_EL_TEXTO(l)) lineas.push(`${rel}:${i + 1} (en el texto del guion del paso)`);
      });
    }
  }
  assert.deepStrictEqual(lineas, [], 'la credencial va en el entorno de ese git (GIT_CONFIG_*), y en Azure entra al paso por su env: (SYSTEM_ACCESSTOKEN)');
  const mal = Object.keys(GRABADA_A_PROPOSITO).filter((f) => hallados.get(f) !== 1);
  assert.deepStrictEqual(mal, [], 'cada excepción de GRABADA_A_PROPOSITO es un solo renglón que sigue estando: si ya no la graba, sacala');
});

test('GitCredencial_LaPruebaReconoceElDiscoYElTexto', () => {
  for (const si of [
    'git config http.extraHeader "AUTHORIZATION: bearer $(System.AccessToken)"',
    'git -C "$d" config --local http.https://dev.azure.com/.extraheader "AUTHORIZATION: x"',
    "spawnSync('git', ['config', '--local', 'http.extraheader', cab])",
  ]) assert.ok(AL_DISCO.test(si), si);
  for (const si of [
    '          export AZURE_DEVOPS_EXT_PAT="$(System.AccessToken)"',
    '          # el token es $(System.AccessToken)',
  ]) assert.ok(EN_EL_TEXTO(si), si);
  for (const no of [
    "git -C dir config --local --get-regexp '^http\\\\..*\\\\.extraheader$'",
    'git config --unset-all http.extraheader',
    '          SYSTEM_ACCESSTOKEN: $(System.AccessToken)   # sólo para leer el estado',
    '          CLONE_TOKEN: $(System.AccessToken)',
  ]) assert.ok(!AL_DISCO.test(no) && !EN_EL_TEXTO(no), no);
});

// Los nocturnos de Azure que traen los datos de operaciones (templates/ops-data.yml) guardan y traen desde el árbol de la
// corrida, cuyo origin es el repo de operaciones. La credencial no queda grabada en ese árbol: cada paso que habla con
// origin la recibe por su env: (OPS_TOKEN, el mismo nombre que en GitHub) y se la da a ese git por GIT_CONFIG_*, sólo hacia la dirección de
// operaciones ($BUILD_REPOSITORY_URI, que Azure deja en el entorno de cada paso). Sin esto, sacar la credencial del árbol dejaría a la noche sin guardar.
// Los guiones que hablan con origin POR DENTRO (el paso no lo dice en su texto): un paso que llama a uno de éstos
// también recibe la credencial. Un guion nuevo que llama a guardar (push-nightly-data.js) por dentro tiene que estar acá.
const HABLAN_POR_DENTRO = {
  'scripts/ci/open-pr-per-finding.sh': 'empuja la rama de cada hallazgo y trae main de origin para mergear lo aceptado',
  'scripts/instincts/instinct-nightly.js': 'trae y guarda los aprendizajes con push-nightly-data.js (sync y save)',
};
const POR_DENTRO = Object.keys(HABLAN_POR_DENTRO).map((r) => path.basename(r).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const HABLA_CON_ORIGIN = new RegExp(String.raw`\bnode\s+"?[^\s"]*push-nightly-data\.js"?\s+(save|sync)\b|\bgit\b(?:\s+-C\s+\S+)?\s+(fetch|push|pull|ls-remote)\b[^\n]*\borigin\b|\b(${POR_DENTRO})\b`);
const TOKEN_EN_EL_ENV = /^\s*OPS_TOKEN\s*:\s*\$\(System\.AccessToken\)\s*$/m;
const CABECERA_A_OPERACIONES = /GIT_CONFIG_KEY_(\d+)="?http\.\$BUILD_REPOSITORY_URI\.extraheader"?[\s\S]*?GIT_CONFIG_VALUE_\1="AUTHORIZATION: bearer \$OPS_TOKEN"/;
function pasosSinCredencial(rel, texto) {
  const lineas = texto.split('\n');
  const inicios = [];
  lineas.forEach((l, i) => { if (/^\s*- (script|bash|task|template|checkout|powershell|pwsh)\b/.test(l)) inicios.push(i); });
  inicios.push(lineas.length);
  const malos = [];
  for (let n = 0; n + 1 < inicios.length; n += 1) {
    const paso = lineas.slice(inicios[n], inicios[n + 1]).filter((l) => !/^\s*#/.test(l)).join('\n');
    if (!HABLA_CON_ORIGIN.test(paso)) continue;
    if (!TOKEN_EN_EL_ENV.test(paso) || !CABECERA_A_OPERACIONES.test(paso)) malos.push(`${rel}:${inicios[n] + 1}`);
  }
  return malos;
}
const NOCTURNOS_DE_AZURE = () => fs.readdirSync(path.join(ROOT, 'pipelines', 'operations'))
  .filter((n) => /\.ya?ml$/.test(n))
  .map((n) => `pipelines/operations/${n}`)
  .filter((rel) => /^\s*- template:\s*(?:pipelines\/operations\/)?templates\/ops-data\.yml(?:@\w+)?\s*$/m.test(fs.readFileSync(path.join(ROOT, rel), 'utf8')))
  .concat('pipelines/operations/templates/ops-data.yml');

test('GitCredencial_CadaPasoQueHablaConOperacionesLaRecibePorSuEntorno', () => {
  const lista = NOCTURNOS_DE_AZURE();
  // los que guardan en operaciones están en lo que se mira (sin esto, una lista vacía daría verde)
  for (const r of ['pipelines/operations/team-dashboard.yml', 'pipelines/operations/stage-metrics.yml', 'pipelines/operations/dependency-audit.yml']) assert.ok(lista.includes(r), `se mira ${r}`);
  const malos = lista.flatMap((rel) => pasosSinCredencial(rel, fs.readFileSync(path.join(ROOT, rel), 'utf8')));
  assert.deepStrictEqual(malos, [], 'el paso recibe OPS_TOKEN por su env: y la exporta en GIT_CONFIG_* hacia $BUILD_REPOSITORY_URI');
  // los modelos le piden a ops-data.yml que no grabe la credencial (sin esto, la plantilla seguiría grabándola para ellos)
  const sinParametro = lista.filter((rel) => rel !== 'pipelines/operations/templates/ops-data.yml')
    .filter((rel) => !/^\s*- template:\s*(?:pipelines\/operations\/)?templates\/ops-data\.yml(?:@\w+)?\s*\n\s+parameters:\s*\n\s+credentialInEnv:\s*true\b/m.test(fs.readFileSync(path.join(ROOT, rel), 'utf8')));
  assert.deepStrictEqual(sinParametro, [], 'el modelo le pasa credentialInEnv: true a ops-data.yml');
});

test('GitCredencial_QuienGuardaPorDentroEstaDeclarado', () => {
  // quien lanza push-nightly-data.js desde su código habla con origin sin que el paso lo diga: va en HABLAN_POR_DENTRO
  const LANZA = /path\.join\([^)]*['"]push-nightly-data\.js['"]|push-nightly-data\.js"?\s+(save|sync)\b/;
  const lanzan = [];
  for (const c of ['scripts', 'skills', 'integrations']) {
    for (const abs of archivos(path.join(ROOT, c))) {
      const rel = path.relative(ROOT, abs).split(path.sep).join('/');
      if (rel === 'scripts/ci/push-nightly-data.js') continue;
      const texto = fs.readFileSync(abs, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|#|\*)/.test(l)).join('\n');
      if (LANZA.test(texto)) lanzan.push(rel);
    }
  }
  assert.ok(lanzan.includes('scripts/instincts/instinct-nightly.js'), 'se ve a quien guarda por dentro (sin esto, una búsqueda que no encuentra nada daría verde)');
  assert.deepStrictEqual(lanzan.filter((r) => !HABLAN_POR_DENTRO[r]), [], 'guarda por dentro: sumalo a HABLAN_POR_DENTRO con su motivo');
  const faltan = Object.keys(HABLAN_POR_DENTRO).filter((r) => !fs.existsSync(path.join(ROOT, r)));
  assert.deepStrictEqual(faltan, [], 'una entrada de HABLAN_POR_DENTRO que ya no existe sobra');
});

test('GitCredencial_LaPruebaReconoceUnPasoSinCredencial', () => {
  const bien = [
    '  - script: |',
    '      export GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0="http.$BUILD_REPOSITORY_URI.extraheader" GIT_CONFIG_VALUE_0="AUTHORIZATION: bearer $OPS_TOKEN" \\',
    '             GIT_CONFIG_KEY_1=http.followRedirects GIT_CONFIG_VALUE_1=false',
    '      node scripts/ci/push-nightly-data.js save --message x -- .dashboard',
    '    env:',
    '      OPS_TOKEN: $(System.AccessToken)',
  ].join('\n');
  assert.deepStrictEqual(pasosSinCredencial('x.yml', bien), []);
  assert.deepStrictEqual(pasosSinCredencial('x.yml', bien.replace(/\n {4}env:\n.*$/, '')), ['x.yml:1'], 'sin el env: del paso');
  assert.deepStrictEqual(pasosSinCredencial('x.yml', bien.replace(/ {6}export[^\n]*\n[^\n]*\n/, '')), ['x.yml:1'], 'sin la cabecera');
  assert.deepStrictEqual(pasosSinCredencial('x.yml', '  - script: |\n      git fetch --quiet origin main\n'), ['x.yml:1'], 'un git fetch suelto');
  assert.deepStrictEqual(pasosSinCredencial('x.yml', '  - script: |\n      bash scripts/ci/open-pr-per-finding.sh --queue q\n'), ['x.yml:1'], 'el que abre pedidos empuja ramas por dentro');
  assert.deepStrictEqual(pasosSinCredencial('x.yml', '  - task: AzureCLI@2\n    inputs:\n      inlineScript: |\n        node scripts/instincts/instinct-nightly.js --today x\n'), ['x.yml:1'], 'el que guarda por dentro, también en una tarea');
  assert.deepStrictEqual(pasosSinCredencial('x.yml', '  - script: |\n      node "$S/scripts/ci/push-nightly-data.js" save -- x\n'), ['x.yml:1'], 'con la ruta entre comillas');
  assert.deepStrictEqual(pasosSinCredencial('x.yml', '  - script: |\n      # node scripts/ci/push-nightly-data.js save\n      echo hola\n'), [], 'un comentario no habla con nadie');
  // la excepción de ops-data.yml vale para su renglón con la variable, no con el token escrito
  const ex = GRABADA_A_PROPOSITO['pipelines/operations/templates/ops-data.yml'].renglon;
  assert.ok(ex.test('          git -C "$S" config --local "http.$BUILD_REPOSITORY_URI.extraheader" "AUTHORIZATION: bearer $OPS_TOKEN" || red "x"'));
  assert.ok(!ex.test('          git -C "$S" config --local "http.$BUILD_REPOSITORY_URI.extraheader" "AUTHORIZATION: bearer $(System.AccessToken)" || red "x"'));
});

test('GitCredencial_LaPruebaReconoceLasDosFormas', () => {
  for (const si of [
    'git -c http.extraheader="AUTHORIZATION: bearer $T" clone x',
    "git -c 'http.https://dev.azure.com/.extraheader=AUTHORIZATION: x' fetch",
    "spawnSync('git', ['-c', `http.extraheader=AUTHORIZATION: basic ${b}`, 'clone'])",
  ]) assert.ok(CON_C.test(si), si);
  for (const no of [
    'GIT_CONFIG_KEY_0="http.${ORG}.extraheader" git clone x',
    "export \"GIT_CONFIG_KEY_${n}=http.${url}.extraheader\"",
    "git -C dir config --local --get-regexp '^http\\\\..*\\\\.extraheader$'",
  ]) assert.ok(!CON_C.test(no), no);
});
