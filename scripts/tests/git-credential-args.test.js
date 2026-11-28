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
const PENDIENTES = {
  'pipelines/operations/github/clone-repos.sh': 'el clon de GitHub de la noche: lo mueve a integrations/github/scripts/repos.js un pedido de afuera en revisión; se arregla ahí, con la misma forma',
};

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
