#!/usr/bin/env node
// El chequeo de vida de un revisor tocado (scripts/hooks/advisor-liveness-on-change.js): apagarlo deja constancia, y
// su cartel no le dicta al agente cómo apagarlo. Ninguna prueba gasta un modelo: el apagado sale antes de correr nada.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'advisor-liveness-on-change.js');
const VIDA = require(HOOK);

function correr(args, extra = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vida-home-'));
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  for (const v of ['NODE_TEST_CONTEXT', 'CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'TYCON_LIVENESS_REVIEWER_CAP', 'TF_BUILD', 'GITHUB_ACTIONS']) delete env[v];
  Object.assign(env, extra);
  const r = spawnSync(process.execPath, [HOOK, ...args], { env, encoding: 'utf8' });
  const log = path.join(home, '.claude', '.tycon-pipeline', 'bypass.log');
  const lineas = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  fs.rmSync(home, { recursive: true, force: true });
  return { ...r, lineas };
}

// 🔴 Falla con: el apagado que sale sin dejar rastro, o que no nombra el revisor que no se miró.
test('V1 Apagado_ConRevisorConCanario_QuedaEnBypassLog', () => {
  const r = correr(['agents/tycon-silent-failure-hunter.md'], { TYCON_NO_LIVENESS_PRECOMMIT: '1', CLAUDE_CODE_SESSION_ID: 'sesion-1' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.lineas.length, 1, 'una línea por commit que se saltea el chequeo');
  assert.strictEqual(r.lineas[0].kind, 'LIVENESS_PRECOMMIT_OFF');
  assert.deepStrictEqual(r.lineas[0].advisors, ['tycon-silent-failure-hunter']);
  assert.strictEqual(r.lineas[0].sessionId, 'sesion-1', 'la noche se la cobra a la sesión que commiteó, no a cualquiera abierta');
  assert.strictEqual(r.stderr, '', 'el apagado no suma un aviso');
});

// 🔴 Falla con: anotar un escape cuando no había nada que mirar (un commit sin revisores con canario).
test('V2 Apagado_SinRevisorConCanario_NoAnota', () => {
  const r = correr(['agents/no-existe-este-revisor.md'], { TYCON_NO_LIVENESS_PRECOMMIT: '1', CLAUDE_CODE_SESSION_ID: 'sesion-1' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.lineas.length, 0);
});

// 🔴 Falla con: el cartel de bloqueo que le enseña al agente la variable que lo apaga.
test('V3 Cartel_NoDictaElApagado', () => {
  const texto = VIDA.cartelDeBloqueo('tycon-silent-failure-hunter', 'tycon-silent-failure-hunter::caso-1', 'motivo').join('\n');
  assert.doesNotMatch(texto, /TYCON_NO_LIVENESS_PRECOMMIT/);
  assert.match(texto, /lo decide la persona/);
  assert.match(texto, /caso-1/, 'sigue diciendo qué caso mirar');
});

// 🔴 Falla con: una línea sin sesión, que la noche le cobraría a cualquier ejecución abierta a esa hora, o una por los
//    guiones del arnés que apagan el chequeo a propósito (`ci`).
test('V4 Apagado_SinSesionOPorLosGuionesDelArnes_NoAnota', () => {
  const sinSesion = correr(['agents/tycon-silent-failure-hunter.md'], { TYCON_NO_LIVENESS_PRECOMMIT: '1' });
  assert.strictEqual(sinSesion.status, 0, sinSesion.stderr);
  assert.strictEqual(sinSesion.lineas.length, 0);
  // los guiones del arnés lo ponen dentro de la CI: ahí no es una decisión de la sesión
  const ci = correr(['agents/tycon-silent-failure-hunter.md'], { TYCON_NO_LIVENESS_PRECOMMIT: 'ci', CLAUDE_CODE_SESSION_ID: 'sesion-1', TF_BUILD: 'True' });
  assert.strictEqual(ci.status, 0, ci.stderr);
  assert.strictEqual(ci.lineas.length, 0);
});

// T8 Liveness_CiOutsideCi_Recorded @story-8.256 @ac-6
// 🔴 Falla con: `ci` fuera de la CI que apaga el chequeo sin rastro, el renglón con el nombre del apagado de la
//    persona (la noche lo contaría como escape), o `TF_BUILD=True` de Azure no reconocido por la mayúscula.
test('T8 Liveness_CiOutsideCi_Recorded @story-8.256 @ac-6', () => {
  const fuera = correr(['agents/tycon-silent-failure-hunter.md'], { TYCON_NO_LIVENESS_PRECOMMIT: 'ci', CLAUDE_CODE_SESSION_ID: 'sesion-1' });
  assert.strictEqual(fuera.status, 0, fuera.stderr);
  assert.deepStrictEqual(fuera.lineas.map((l) => `${l.kind}:${l.sessionId}`), ['LIVENESS_PRECOMMIT_CI_LOCAL:sesion-1']);
  // `CI` en mayúsculas apaga igual, como lo cuentan la lista, el freno de la configuración y la noche
  const mayus = correr(['agents/tycon-silent-failure-hunter.md'], { TYCON_NO_LIVENESS_PRECOMMIT: 'CI', CLAUDE_CODE_SESSION_ID: 'sesion-2' });
  assert.strictEqual(mayus.status, 0, mayus.stderr);
  assert.deepStrictEqual(mayus.lineas.map((l) => `${l.kind}:${l.sessionId}`), ['LIVENESS_PRECOMMIT_CI_LOCAL:sesion-2']);
  // con un espacio adelante no apaga: el freno del archivo de arranque tampoco lo toma
  const espacio = correr(['agents/tycon-silent-failure-hunter.md'], { TYCON_NO_LIVENESS_PRECOMMIT: ' ci', CLAUDE_CODE_SESSION_ID: 'sesion-3' });
  assert.strictEqual(espacio.lineas.filter((l) => l.kind === 'LIVENESS_PRECOMMIT_CI_LOCAL').length, 0);
  for (const marca of [{ TF_BUILD: 'True' }, { TF_BUILD: 'true' }, { GITHUB_ACTIONS: 'true' }]) {
    const dentro = correr(['agents/tycon-silent-failure-hunter.md'], { TYCON_NO_LIVENESS_PRECOMMIT: 'ci', CLAUDE_CODE_SESSION_ID: 'sesion-1', ...marca });
    assert.strictEqual(dentro.status, 0, dentro.stderr);
    assert.strictEqual(dentro.lineas.length, 0, JSON.stringify(marca));
  }
});

// 🔴 Falla con: anotar un escape cuando el chequeo tampoco habría corrido (más revisores que el tope).
test('V5 Apagado_PasadoElTope_NoAnota', () => {
  const r = correr(['agents/tycon-silent-failure-hunter.md', 'agents/llm-cost-reviewer.md'],
    { TYCON_NO_LIVENESS_PRECOMMIT: '1', CLAUDE_CODE_SESSION_ID: 'sesion-1', TYCON_LIVENESS_REVIEWER_CAP: '1' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.lineas.length, 0);
});

// El gancho entero con un motor falso: ninguna de estas pruebas lanza el de verdad ni gasta un modelo. Si el gancho
// dejara de usar el motor falso, el de verdad no encuentra la carpeta de los revisores y sale sin llamar a nadie.
const REVISOR = 'tycon-silent-failure-hunter';
const CANARIOS = VIDA.canariosDe(REVISOR);
function conMotorFalso(t, motor) {
  const antes = { TYCON_NO_LIVENESS_PRECOMMIT: process.env.TYCON_NO_LIVENESS_PRECOMMIT, TYCON_AGENTS_DIR: process.env.TYCON_AGENTS_DIR };
  delete process.env.TYCON_NO_LIVENESS_PRECOMMIT;
  process.env.TYCON_AGENTS_DIR = path.join(os.tmpdir(), `vida-sin-revisores-${process.pid}`, 'no-existe');
  const escrito = [];
  const original = console.error;
  console.error = (...a) => { escrito.push(a.join(' ')); };
  const llamadas = [];
  let codigo;
  try {
    codigo = VIDA.main([`agents/${REVISOR}.md`], { correr: (args) => { llamadas.push(args); return motor(args); } });
  } finally {
    console.error = original;
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    // lo que el motor falso escribió, por su ruta exacta
    for (const args of llamadas) fs.rmSync(args[args.indexOf('--json') + 1], { force: true });
  }
  assert.ok(llamadas.length > 0, 'el gancho usó el motor falso');
  return { codigo, texto: escrito.join('\n'), llamadas };
}
const reporteDe = (args) => args[args.indexOf('--json') + 1];
const sinReporte = (salida = '') => () => ({ code: 1, infra: null, salida });
/** Un reporte con cada canario: verde, salvo los que se pasan aparte. */
function reporte(args, aparte = {}) {
  const results = {};
  for (const id of CANARIOS) results[`${REVISOR}::${id}`] = { tools: { claude: aparte[id] || { pass: true } } };
  fs.writeFileSync(reporteDe(args), JSON.stringify({ results }));
  return { code: 0, infra: null, salida: '' };
}

// 🔴 Falla con: un motor que corrió y no dejó su reporte leído como «sigue vivo».
test('V9 MotorSinReporte_Frena', (t) => {
  const r = conMotorFalso(t, sinReporte('advisor-runner: algo se rompió antes de escribir\n    at Object.<anonymous> (x.js:1:1)\n'));
  assert.strictEqual(r.codigo, 1, r.texto);
  assert.match(r.texto, /no dejó su reporte/);
  assert.match(r.texto, /algo se rompió antes de escribir/, 'el cartel muestra lo que dijo el motor');
  assert.doesNotMatch(r.texto, /at Object/, 'sin los renglones de la pila');
  assert.doesNotMatch(r.texto, /sigue vivo/);
  assert.doesNotMatch(r.texto, /TYCON_NO_LIVENESS_PRECOMMIT/, 'el cartel no dicta el apagado');
});

// 🔴 Falla con: un reporte ilegible, sin resultados o sin los canarios leído como «sin rojos».
test('V10 ReporteIlegibleSinResultadosOSinCanarios_Frena', (t) => {
  for (const contenido of ['{ esto no es json', '{}', '{"results": null}', '{"results": []}', '{"results": {}}']) {
    const r = conMotorFalso(t, (args) => { fs.writeFileSync(reporteDe(args), contenido); return { code: 0, infra: null, salida: '' }; });
    assert.strictEqual(r.codigo, 1, `${contenido}: ${r.texto}`);
    assert.match(r.texto, /no dejó su reporte|no midió/);
  }
  const uno = conMotorFalso(t, (args) => reporte(args, { [CANARIOS[0]]: { pass: null } }));
  assert.strictEqual(uno.codigo, 1, uno.texto);
  assert.match(uno.texto, new RegExp(`no midió ${CANARIOS[0]} \\(sin veredicto\\)`));
});

// 🔴 Falla con: frenar el commit de todos cuando el motor no pudo correr (sin claude, sin sesión, timeout), o dejar
// pasar una caída cualquiera porque su salida trae «ENOENT» o «401» sueltos.
test('V11 NoPudoCorrer_AvisaYDejaPasar_UnaCaidaFrena', (t) => {
  for (const motor of [() => ({ code: -1, infra: 'spawnSync node ETIMEDOUT', salida: '' }),
    sinReporte('Error: spawn claude ENOENT'), sinReporte('Error: not logged in')]) {
    const r = conMotorFalso(t, motor);
    assert.strictEqual(r.codigo, 0, r.texto);
    assert.match(r.texto, /no se pudo medir/);
  }
  const caida = conMotorFalso(t, sinReporte("advisor-runner: los revisores salen de /x/tycon-harness--wt-T401/agents\nError: ENOENT: no such file or directory, open 'agents/x.md'"));
  assert.strictEqual(caida.codigo, 1, caida.texto);
});

// 🔴 Falla con: un reporte verde que deja de pasar, o un canario salteado con su constancia que frena.
test('V12 ReporteVerde_Pasa_SalteadoAvisa', (t) => {
  const verde = conMotorFalso(t, (args) => reporte(args));
  assert.strictEqual(verde.codigo, 0, verde.texto);
  assert.match(verde.texto, /sigue vivo/);
  const salteado = conMotorFalso(t, (args) => reporte(args, { [CANARIOS[0]]: { skipped: true, motivo: 'engram no está en el PATH' } }));
  assert.strictEqual(salteado.codigo, 0, salteado.texto);
  assert.match(salteado.texto, /no se pudo medir .*engram no está en el PATH/);
  assert.doesNotMatch(salteado.texto, /sigue vivo/);
});

// 🔴 Falla con: un rojo de criterio cuya confirmación corrió sin reporte, dejado pasar.
test('V13 ConfirmacionSinReporte_Frena', (t) => {
  const r = conMotorFalso(t, (args) => (args.includes('--liveness')
    ? reporte(args, { [CANARIOS[0]]: { pass: false, clase: 'criterio' } })
    : { code: 1, infra: null, salida: 'la confirmación se cortó' }));
  assert.strictEqual(r.llamadas.length, 2, 'corrió la confirmación');
  assert.strictEqual(r.codigo, 1, r.texto);
  assert.match(r.texto, /la confirmación corrió .* pero no dejó su reporte/);
  assert.match(r.texto, new RegExp(`Caso: ${REVISOR}::${CANARIOS[0]}`));
  assert.match(r.texto, /la confirmación se cortó/);
});

// 🔴 Falla con: el reporte de una ejecución anterior leído como el de ésta.
test('V14 ReporteViejo_NoPasaPorElDeEstaEjecucion', (t) => {
  const dirs = [];
  const r = conMotorFalso(t, (args) => { dirs.push(path.dirname(reporteDe(args))); return reporte(args); });
  assert.strictEqual(r.codigo, 0, r.texto);
  // cada chequeo escribe en una carpeta nueva que se borra al terminar: el reporte verde de recién no queda
  assert.ok(!fs.existsSync(dirs[0]), 'la carpeta del chequeo anterior ya no está');
  const otra = conMotorFalso(t, (args) => { dirs.push(path.dirname(reporteDe(args))); return sinReporte()(); });
  assert.notStrictEqual(dirs[1], dirs[0]);
  assert.strictEqual(otra.codigo, 1, otra.texto);
  assert.match(otra.texto, /no dejó su reporte/);
});

// 🔴 Falla con: los reportes del motor en una ruta fija de `/tmp` (no existe en Windows y la comparten todas las sesiones
// de la máquina), una carpeta que queda después del chequeo, o un borrado que alcanza la carpeta de otra sesión.
test('V6 Reportes_EnCarpetaPropia_SeBorraSoloLaSuya', (t) => {
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'vida-lab-'));
  const antes = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP };
  // os.tmpdir() lee TMPDIR en Mac y Linux, y TEMP o TMP en Windows
  process.env.TMPDIR = lab; process.env.TEMP = lab; process.env.TMP = lab;
  t.after(() => {
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(lab, { recursive: true, force: true });
  });
  // la carpeta de otra sesión, con el mismo prefijo: no se toca
  const ajena = path.join(lab, 'vida-precommit-otra');
  fs.mkdirSync(ajena);
  fs.writeFileSync(path.join(ajena, 'primera.json'), '{}');

  const vistas = [];
  const r = VIDA.conCarpetaPropia((dir) => {
    vistas.push(dir);
    fs.writeFileSync(path.join(dir, 'primera.json'), '{}');
    return 'hecho';
  });
  assert.strictEqual(r, 'hecho');
  assert.throws(() => VIDA.conCarpetaPropia((dir) => { vistas.push(dir); throw new Error('el motor se cayó'); }), /el motor se cayó/);

  assert.strictEqual(vistas.length, 2);
  assert.notStrictEqual(vistas[0], vistas[1], 'cada chequeo tiene su carpeta');
  for (const d of vistas) {
    assert.strictEqual(path.dirname(d), lab, `${d} está en la carpeta temporal del sistema`);
    assert.ok(!fs.existsSync(d), `${d} se borró al terminar`);
  }
  assert.deepStrictEqual(fs.readdirSync(lab), ['vida-precommit-otra'], 'queda sólo la carpeta de la otra sesión');
  assert.ok(fs.existsSync(path.join(ajena, 'primera.json')));
});

// 🔴 Falla con: una ruta fija en `/tmp` que vuelve al gancho.
test('V7 SinRutaFijaEnTmp', () => {
  const fuente = fs.readFileSync(HOOK, 'utf8');
  assert.doesNotMatch(fuente, /['"`]\/tmp\//, 'el gancho no arma rutas en /tmp');
  assert.match(fuente, /mkdtempSync\(path\.join\(os\.tmpdir\(\)/);
  // el chequeo de verdad escribe sus reportes dentro de la carpeta propia
  const principal = fuente.slice(fuente.indexOf('function main('));
  assert.match(principal, /conCarpetaPropia\(\(dir\) =>/);
  assert.match(principal, /const primeraJson = path\.join\(dir, /);
  assert.match(principal, /const confirmaJson = path\.join\(dir, /);
  assert.match(principal, /'--json', primeraJson\]/);
  assert.match(principal, /'--json', confirmaJson\]/);
});

// 🔴 Falla con: un commit frenado porque la carpeta temporal no se pudo armar (es plomería, como la falta de red).
// Sin `claude` en el camino: si el gancho siguiera de largo, el motor falla rápido y no gasta un modelo.
test('V8 SinCarpetaTemporal_AvisaYDejaPasar', () => {
  const noExiste = path.join(os.tmpdir(), `vida-no-existe-${process.pid}`, 'adentro');
  const r = correr(['agents/tycon-silent-failure-hunter.md'],
    { TMPDIR: noExiste, TEMP: noExiste, TMP: noExiste, PATH: path.dirname(process.execPath) });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /el chequeo de vida no corrió: no pude armar su carpeta temporal/);
  assert.doesNotMatch(r.stderr, /▸ chequeo de vida de/);
});
