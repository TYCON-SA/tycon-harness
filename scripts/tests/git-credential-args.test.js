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
    renglon: /^\s*git -C "\$S" config --local "http\.\$OPS_URL\.extraheader" "AUTHORIZATION: bearer \$SYSTEM_ACCESSTOKEN"\s*$/,
    motivo: 'el árbol de la corrida apunta su origin a operaciones, y guardar el punto del día empuja desde ahí en otro paso (push-nightly-data.js) con esa credencial',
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
  // la excepción de ops-data.yml vale para su renglón con la variable, no con el token escrito
  const ex = GRABADA_A_PROPOSITO['pipelines/operations/templates/ops-data.yml'].renglon;
  assert.ok(ex.test('      git -C "$S" config --local "http.$OPS_URL.extraheader" "AUTHORIZATION: bearer $SYSTEM_ACCESSTOKEN"'));
  assert.ok(!ex.test('      git -C "$S" config --local "http.$OPS_URL.extraheader" "AUTHORIZATION: bearer $(System.AccessToken)"'));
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
