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
const HABLA_POR_GUION = new RegExp(String.raw`\bnode\s+"?[^\s"]*push-nightly-data\.js"?\s+(save|sync)\b|\b(${POR_DENTRO})\b`, 'g');
// un git que habla con un remoto. Lo lee como git: sin las redirecciones (`2>/dev/null`, `> "$LOG"`) ni el comentario,
// salteando el valor de las opciones que lo llevan aparte (`--filter blob:none`, `--depth "$N"`), la primera palabra que
// queda es el remoto. Sin remoto escrito, el de por defecto: origin. La dirección de operaciones en su variable
// (`$OPS_URL`, `$BUILD_REPOSITORY_URI`) también es origin. Cualquier otro nombre, dirección o variable es otro repo.
// Contra errores, no contra quien lo esconde
const GIT_REMOTO = /\bgit\b(?:\s+-C\s+\S+)?\s+(?:fetch|push|pull|ls-remote)\b([^\n;|)]*)/g;
const OPCIONES_CON_VALOR = /^(?:--depth|--deepen|--shallow-since|--shallow-exclude|--filter|--refmap|-o|--push-option|--server-option|-X|-s|--strategy|--strategy-option|--sort|-j|--jobs|--upload-pack|--receive-pack|--exec|--negotiation-tip|--recurse-submodules-default|--repo)$/;
// también la macro de Azure (`$(Build.Repository.Uri)`; la lectura del comando corta en su `)`)
const OPERACIONES = /^\$\{?(?:OPS_URL|BUILD_REPOSITORY_URI)\}?$|^\$\(Build\.Repository\.Uri\)?$/;
function hablaConOrigin(args) {
  const crudas = args.replace(/(?:^|\s)#.*$/, '').replace(/\\\s*$/, '').replace(/&&.*$/, '').trim().split(/\s+/).filter(Boolean);
  const w = [];
  for (let i = 0; i < crudas.length; i += 1) {
    const x = crudas[i];
    if (/^(?:\d*>>?|&>>?|<|\d*>&)$/.test(x)) { i += 1; continue; } // el operador solo: su destino es la palabra siguiente
    if (/^(?:\d*>>?|&>>?|<|\d*>&)/.test(x)) continue; // pegado a su destino (`>/dev/null`, `2>&1`)
    w.push(x.replace(/^["']|["']$/g, ''));
  }
  if (w.some((x) => x === 'origin' || OPERACIONES.test(x))) return true;
  for (let i = 0; i < w.length; i += 1) {
    if (w[i] === '--') return i + 1 >= w.length;
    if (OPCIONES_CON_VALOR.test(w[i])) { i += 1; continue; }
    if (!w[i].startsWith('-')) return false;
  }
  return true;
}
/** Dónde empieza, en el texto del paso, cada comando que habla con origin. */
function charlasConOrigin(paso) {
  const lugares = [];
  for (const m of paso.matchAll(HABLA_POR_GUION)) lugares.push(m.index);
  for (const m of paso.matchAll(GIT_REMOTO)) if (hablaConOrigin(m[1])) lugares.push(m.index);
  return lugares.sort((a, b) => a - b);
}
const TOKEN_EN_EL_ENV = /^\s*OPS_TOKEN\s*:\s*\$\(System\.AccessToken\)\s*$/m;
// la cabecera, desde su clave hasta su valor (en un `export` puede seguir en el renglón de abajo, con `\`)
const CABECERA = String.raw`GIT_CONFIG_KEY_(\d+)="?http\.\$BUILD_REPOSITORY_URI\.extraheader"?(?:[^\n\\]|\\\n|\\.)*?GIT_CONFIG_VALUE_\1="AUTHORIZATION: bearer \$OPS_TOKEN"`;
const CABECERA_A_OPERACIONES = new RegExp(CABECERA);
// exportada: vale para todo lo que sigue en el paso
const CABECERA_EXPORTADA = new RegExp(String.raw`\bexport\s(?:[^\n\\]|\\\n|\\.)*?${CABECERA}`, 'g');
const CUENTA = /\bGIT_CONFIG_COUNT=["']?(\d+)/g;
/**
 * ¿Le llega la cabecera hacia operaciones al comando que empieza en `donde`? Exportada antes en el paso, o escrita en el
 * mismo renglón antes del comando; y con el último GIT_CONFIG_COUNT de antes llegando a su índice.
 */
function cabeceraAntes(paso, donde) {
  const antes = paso.slice(0, donde);
  // el renglón del comando, con los de arriba que siguen en él con `\`
  let inicio = antes.lastIndexOf('\n');
  while (inicio > 0 && /\\\s*$/.test(antes.slice(antes.lastIndexOf('\n', inicio - 1) + 1, inicio))) inicio = antes.lastIndexOf('\n', inicio - 1);
  const renglon = antes.slice(inicio + 1);
  const exportadas = [...antes.matchAll(CABECERA_EXPORTADA)];
  const m = CABECERA_A_OPERACIONES.exec(renglon) || (exportadas.length ? exportadas[exportadas.length - 1] : null);
  if (!m) return false;
  const cuentas = [...antes.matchAll(CUENTA)];
  return cuentas.length > 0 && Number(cuentas[cuentas.length - 1][1]) > Number(m[1]);
}
function pasosSinCredencial(rel, texto) {
  const lineas = texto.split('\n');
  const inicios = [];
  lineas.forEach((l, i) => { if (/^\s*- (script|bash|task|template|checkout|powershell|pwsh)\b/.test(l)) inicios.push(i); });
  inicios.push(lineas.length);
  const malos = [];
  for (let n = 0; n + 1 < inicios.length; n += 1) {
    const paso = lineas.slice(inicios[n], inicios[n + 1]).filter((l) => !/^\s*#/.test(l)).join('\n');
    const charlas = charlasConOrigin(paso);
    if (!charlas.length) continue;
    if (!TOKEN_EN_EL_ENV.test(paso) || !charlas.every((c) => cabeceraAntes(paso, c))) malos.push(`${rel}:${inicios[n] + 1}`);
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
  // 🔴 A396: la cabecera después del comando no le llega
  const despues = bien.replace(/( {6}export[^\n]*\n[^\n]*\n)( {6}node[^\n]*\n)/, '$2$1');
  assert.notStrictEqual(despues, bien);
  assert.deepStrictEqual(pasosSinCredencial('x.yml', despues), ['x.yml:1'], 'el export después del comando');
  // 🔴 A396: un GIT_CONFIG_COUNT que no llega al índice de la cabecera la deja afuera
  assert.deepStrictEqual(pasosSinCredencial('x.yml', bien.replace('GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=', 'GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_2=').replace('GIT_CONFIG_VALUE_0=', 'GIT_CONFIG_VALUE_2=')), ['x.yml:1'], 'la cabecera en un índice que la cuenta no alcanza');
  assert.deepStrictEqual(pasosSinCredencial('x.yml', bien.replace('GIT_CONFIG_COUNT=2', 'GIT_CONFIG_COUNT=0')), ['x.yml:1'], 'con la cuenta en cero');
  // 🔴 A396: sin remoto escrito, git habla con origin; tampoco lo sacan de origin el valor de una opción, una redirección
  // ni un comentario (Fable)
  for (const c of ['git fetch --quiet', 'git -C "$S" pull --ff-only', 'git push', 'git fetch --depth 1', 'git fetch --filter blob:none origin main',
    'git push --push-option ci.skip origin HEAD', 'git fetch --filter blob:none', 'ERR=$(git -C "$S" pull --ff-only 2>&1)', 'git fetch --quiet 2>/dev/null',
    'git push >/dev/null', 'git fetch --quiet # trae main', 'git fetch --quiet \\',
    // una variable que no es el remoto (segunda vuelta de Fable)
    'git fetch --quiet > "$LOG" 2>&1', 'git ls-remote --heads > "$(Agent.TempDirectory)/heads.txt"', 'git fetch --depth "$N"',
    // la dirección de operaciones en su variable
    'git -C "$S" push "$OPS_URL" HEAD:main', 'git fetch "$BUILD_REPOSITORY_URI" main', 'git push "$(Build.Repository.Uri)" HEAD:main']) {
    assert.deepStrictEqual(pasosSinCredencial('x.yml', `  - script: |\n      ${c}\n`), ['x.yml:1'], c);
  }
  // otro remoto (otro repo, con su nombre, su dirección o en una variable) no es operaciones
  for (const c of ['git -C "$d" fetch --depth 1 "$URL" main', 'git fetch https://example.invalid/x.git main', 'git push git@example.invalid:o/x.git HEAD',
    'git fetch "$REMOTO" main', 'git fetch harness main', 'git fetch --quiet --no-tags "$URL" 2>/dev/null']) {
    assert.deepStrictEqual(pasosSinCredencial('x.yml', `  - script: |\n      ${c}\n`), [], c);
  }
  // la cabecera en línea, partida con `\` antes del git, le llega (la forma de dependency-audit.yml)
  assert.deepStrictEqual(pasosSinCredencial('x.yml', '  - script: |\n      GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="http.$BUILD_REPOSITORY_URI.extraheader" \\\n        GIT_CONFIG_VALUE_0="AUTHORIZATION: bearer $OPS_TOKEN" \\\n        git fetch --quiet origin main\n    env:\n      OPS_TOKEN: $(System.AccessToken)\n'), [], 'en línea, partida con \\');
  // la cabecera puesta en el mismo renglón del comando, antes de git, le llega
  const enLinea = '  - script: |\n      GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0="http.$BUILD_REPOSITORY_URI.extraheader" GIT_CONFIG_VALUE_0="AUTHORIZATION: bearer $OPS_TOKEN" git fetch --quiet origin main\n    env:\n      OPS_TOKEN: $(System.AccessToken)\n';
  assert.deepStrictEqual(pasosSinCredencial('x.yml', enLinea), [], 'en el mismo renglón');
  // 🔴 A396: pero sólo a ése: un guardar de más abajo, sin la cabecera exportada, no la tiene (Fable)
  assert.deepStrictEqual(pasosSinCredencial('x.yml', enLinea.replace('origin main\n', 'origin main\n      node scripts/ci/push-nightly-data.js save -- x\n')), ['x.yml:1'], 'el segundo comando del paso');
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
