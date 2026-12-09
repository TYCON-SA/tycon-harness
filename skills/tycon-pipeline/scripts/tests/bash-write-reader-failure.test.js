'use strict';
// El lector de lo que corre un comando no se cae con un guion grande que asigna y usa muchas veces las mismas variables
// (prod-firewall.test.sh lo rompía: cada valor se sumaba por cada uso), y si igual se cae, el freno frena y dice por qué
// en vez de dejar pasar el comando sin mirarlo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPTS = path.join(__dirname, '..');
const ORIGEN = path.join(SCRIPTS, '..', '..', '..');
const GATE = path.join(SCRIPTS, 'on-bash-write-gate.js');
const RECORDS = path.join(SCRIPTS, 'lib', 'bash-gate-records.js');
const ENV = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };
const CONSTANCIA = '⛔ una constancia de cambio de control no se escribe a mano';
const SIN_MIRAR = /CONSTANCIA SIN MIRAR/;

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

/** Una copia de trabajo (sólo un `.git`) con el guion de prueba dado, y el estado del freno. */
function escena(archivos) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lector-que-falla-')));
  const estado = path.join(raiz, 'estado');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  const copia = path.join(raiz, 'copia');
  fs.mkdirSync(path.join(copia, '.git'), { recursive: true });
  for (const [rel, texto] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(copia, rel)), { recursive: true });
    fs.writeFileSync(path.join(copia, rel), texto);
  }
  return { raiz, estado, copia };
}

/** El freno sobre `command`: la primera línea del bloqueo ('' si pasa). Una excepción del freno es un fallo de la prueba. */
function freno(e, command, gate = require(GATE)) {
  return conEnv(ENV, () => {
    const r = gate.handle({ tool_name: 'Bash', session_id: 'sesion-lector', cwd: e.copia, tool_input: { command } }, { stateDir: e.estado, installedRoots: [] });
    return r && r.block ? r.block.split('\n').find((l) => l.trim()).trim() : '';
  });
}

// T1 ProdFirewall_NoRompeElLector
// 🔴 Falla con: sumar cada valor de una variable por cada uso (prod-firewall.test.sh, del repo, rompía el lector con
//    «Maximum call stack size exceeded» y el gancho dejaba pasar el comando sin mirarlo).
test('T1 ProdFirewall_NoRompeElLector', () => {
  const real = fs.readFileSync(path.join(ORIGEN, 'scripts', 'tests', 'prod-firewall.test.sh'), 'utf8');
  const e = escena({ 'scripts/tests/prod-firewall.test.sh': real });
  assert.equal(freno(e, 'bash scripts/tests/prod-firewall.test.sh'), '', 'el guion real se lee entero y pasa');
  // leído entero: una escritura de una constancia al final del mismo guion frena
  fs.appendFileSync(path.join(e.copia, 'scripts', 'tests', 'prod-firewall.test.sh'), '\necho x >> .tycon/control-changes.jsonl\n');
  assert.equal(freno(e, 'bash scripts/tests/prod-firewall.test.sh'), CONSTANCIA, 'lo que escribe al final se ve');
});

// T2 MuchasAsignacionesYUsos_NoRompeElLector
// 🔴 Falla con: la misma explosión con un guion armado: una variable asignada cientos de veces y usada cientos de veces.
test('T2 MuchasAsignacionesYUsos_NoRompeElLector', () => {
  const asignaciones = Array.from({ length: 400 }, (_, i) => `c="echo paso ${i}"`).join('\n');
  const usos = Array.from({ length: 400 }, () => 'eval "$c"; bash -c "$c"').join('\n');
  const e = escena({ 'scripts/g.sh': `#!/usr/bin/env bash\n${asignaciones}\n${usos}\n` });
  assert.equal(freno(e, 'bash scripts/g.sh'), '', 'pasa sin romperse');
  fs.appendFileSync(path.join(e.copia, 'scripts', 'g.sh'), 'c="cp /tmp/x .tycon/control-changes.jsonl"\neval "$c"\n');
  assert.equal(freno(e, 'bash scripts/g.sh'), CONSTANCIA, 'la constancia escrita por una variable al final frena');
});

// T2b ElRepetidoSigueEnLaLista
// 🔴 Falla con: sacar de la lista el texto que se repite en vez de sólo no volver a abrirlo. La regla de la copia a una
//    carpeta temporal mira si otra copia viene «después», y el repetido era ese después: una carpeta con constancias
//    que sale a /tmp dentro de un `sh -c` (o un `eval`) y vuelve pasaba.
test('T2b ElRepetidoSigueEnLaLista', () => {
  for (const sale of ["sh -c 'cp -R otro /tmp/m'", "eval 'cp -R otro /tmp/m'"]) {
    const e = escena({ 'scripts/g.sh': `#!/usr/bin/env bash\n${sale}\ncp -R /tmp/m/. .\n`, 'otro/.tycon/control-changes.jsonl': '{}\n' });
    assert.match(freno(e, 'bash scripts/g.sh'), /⛔|🔒/, sale);
  }
});

// T2c LosCdRepetidosCuentan
// 🔴 Falla con: dejar un solo `cd ..` de varios iguales que corren por un `eval` o una variable: la regla que encadena
//    los `cd` cuenta cuántos corren, y la constancia tres carpetas más arriba pasaba.
test('T2c LosCdRepetidosCuentan', () => {
  for (const sube of ["eval 'cd ..'", '$up']) {
    const e = escena({ 'scripts/g.sh': '' });
    const hondo = path.join(e.copia, '.tycon', 'a', 'b', 'c');
    fs.mkdirSync(hondo, { recursive: true });
    fs.writeFileSync(path.join(hondo, 'g.sh'), `#!/usr/bin/env bash\nup='cd ..'\n${sube}\n${sube}\n${sube}\necho x >> control-changes.jsonl\n`);
    const r = conEnv(ENV, () => require(GATE).handle({ tool_name: 'Bash', session_id: 'sesion-lector', cwd: hondo, tool_input: { command: 'bash g.sh' } }, { stateDir: e.estado, installedRoots: [] }));
    assert.ok(r && r.block, `${sube} tres veces sube tres carpetas y frena`);
  }
});

// T3 ElLectorSeCae_Frena
// 🔴 Falla con: dejar pasar el comando cuando el lector de constancias se cae (el gancho salía 0 sin mirarlo).
test('T3 ElLectorSeCae_Frena', () => {
  const e = escena({ 'scripts/g.sh': '#!/usr/bin/env bash\necho hola\n' });
  // un freno cargado con el lector roto: se carga aparte, sin tocar el de las otras pruebas
  for (const k of Object.keys(require.cache)) if (k.startsWith(SCRIPTS + path.sep)) delete require.cache[k];
  const records = require(RECORDS);
  const original = records.constanciasTocadas;
  records.constanciasTocadas = () => { throw new RangeError('Maximum call stack size exceeded'); };
  try {
    const gate = require(GATE);
    const dijo = conEnv(ENV, () => gate.handle({ tool_name: 'Bash', session_id: 'sesion-lector', cwd: e.copia, tool_input: { command: 'bash scripts/g.sh' } }, { stateDir: e.estado, installedRoots: [] }));
    assert.ok(dijo && dijo.block, 'el comando se frena');
    assert.match(dijo.block, SIN_MIRAR, 'dice que no pudo mirar');
    assert.match(dijo.block, /Maximum call stack size exceeded/, 'dice por qué');
    assert.match(dijo.block, /falla del freno/, 'dice que es del freno, no del comando');
  } finally {
    records.constanciasTocadas = original;
    for (const k of Object.keys(require.cache)) if (k.startsWith(SCRIPTS + path.sep)) delete require.cache[k];
  }
});
