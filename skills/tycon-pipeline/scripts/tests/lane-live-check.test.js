#!/usr/bin/env node
'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * lane-live-check.test.js — probar en vivo un cambio sin historia (lane-live-check.js).
 *
 *   T1  en verde deja la constancia en el carril, atada a su código, y no pisa lo demás del carril
 *   T2  si el código cambia después, la constancia deja de valer
 *   T3  una corrida roja pisa a la verde, y una verde vuelve a valer
 *   T4  salir 0 diciendo NO MEDIDO no es pasar
 *   T5  correr sólo las pruebas automáticas, o un comando que no hace nada, no es probar en vivo
 *   T6  un guion que simula el servidor no es probar en vivo
 *   T7  si el código cambia mientras corre, no vale
 *   T8  sin lo que tiene que pasar, sin comando, sin carril firmado o con una corrida que manda, no corre ni anota
 *   T9  lo que pide criterios de una historia se dice salteado; con un modo, sólo lo que ese modo prende
 *   T10 los secretos del comando no quedan en la constancia
 *   T11 si el carril se cierra mientras corre, no se vuelve a crear, y otro abierto en su lugar no hereda la prueba
 *   T12 lo que el registro de la máquina no confirma, o sin su salida guardada, no cuenta
 *   T13 lo que otra parte anota en el carril mientras se mide el código queda
 *   T14 un comando que no muestra nada no es pasar
 *   T15 los argumentos del comando llegan enteros: espacios, comillas, `$` y `*`
 *   T16 si no hay con qué lanzar el envoltorio, no corre ni anota, y dice por qué
 *
 * stable-data: crea repos de git y casas en carpetas temporales; nunca toca el repo real.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/lane-live-check.test.js < /dev/null
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const GUION = path.join(SCRIPTS, 'lane-live-check.js');
const base = require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
const { sinLaMaquina } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));

const SID = 'ses-vivo';
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const estadoDe = (h) => path.join(h, '.claude', '.tycon-pipeline');
const archivo = (l) => path.join(estadoDe(l.casa), 'adhoc', `${SID}.json`);
const carril = (l) => JSON.parse(fs.readFileSync(archivo(l), 'utf8'));
const vale = (l) => { const c = carril(l); return c.enVivo.paso === true && base.estadoDeLaConstancia(c.enVivo, c).vigente; };

/** Un repo con su origen y una rama de trabajo, y un carril firmado con `src/a.js` tocado. */
function lab(extra = {}, { firmado = true } = {}) {
  // con un espacio y una comilla: la carpeta de la evidencia y la del repo llegan enteras al envoltorio
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "vi vo'-")));
  const casa = path.join(raiz, 'casa');
  const dir = path.join(raiz, 'producto');
  const origen = path.join(raiz, 'origen.git');
  fs.mkdirSync(path.join(estadoDe(casa), 'adhoc'), { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen], { windowsHide: true });
  execFileSync('git', ['init', '-q', '-b', 'main', dir], { windowsHide: true });
  git(dir, 'remote', 'add', 'origin', origen);
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), 'module.exports = 1;\n');
  git(dir, 'add', '.');
  git(dir, '-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'base');
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'switch', '-q', '-c', 'wt/arreglo');
  const a = path.join(dir, 'src', 'a.js');
  fs.writeFileSync(a, 'module.exports = 2;\n');
  const ts = new Date().toISOString();
  const l = { casa, dir, a };
  fs.writeFileSync(archivo(l), JSON.stringify({ reason: 'arreglo del combo', maxFiles: 5, allowedFiles: [a], files: [a], declaredAt: ts, lastTouch: ts, firmadaEn: ts,
    datos: 'sin-cambio', cwd: dir, bases: { [dir]: { sha: git(dir, 'rev-parse', 'origin/main'), traida: true, origen } }, ...extra }));
  if (firmado) fs.writeFileSync(path.join(estadoDe(casa), 'gates.log'), `${JSON.stringify({ ts, name: 'adhoc-lane-signed', status: 'ok', destino: SID })}\n`);
  return l;
}
const PASA = ['--pass-if', 'responde 201 con el id del pedido'];
const correr = (l, args, deNode = []) => spawnSync(process.execPath, [...deNode, GUION, ...args],
  { cwd: l.dir, encoding: 'utf8', input: '', windowsHide: true, env: { ...sinLaMaquina(process.env, l.casa), CLAUDE_CODE_SESSION_ID: SID } });
const nodo = (codigo) => ['--', process.execPath, '-e', codigo];
const VERDE = [...PASA, ...nodo("console.log('201 id=7')")];

test('T1 EnVerde_DejaLaConstanciaAtadaAlCodigo', () => {
  const l = lab({ revisores: { huella: 'x' } });
  const r = correr(l, VERDE);
  assert.equal(r.status, 0, r.stderr);
  const c = carril(l);
  assert.deepEqual([c.enVivo.paso, c.enVivo.motivo, c.enVivo.codigo, c.enVivo.pasaSi], [true, null, 0, PASA[1]]);
  assert.equal(c.enVivo.huella, base.huellaDelCarril(c));
  assert.ok(c.enVivo.sello && c.enVivo.at && c.enVivo.comando);
  assert.match(fs.readFileSync(c.enVivo.salida, 'utf8'), /201 id=7/);
  assert.ok(vale(l));
  assert.deepEqual(c.revisores, { huella: 'x' }, 'lo demás del carril queda');
  assert.equal(git(l.dir, 'status', '--porcelain'), 'M src/a.js', 'no deja archivos en el repo');
});

test('T2 CodigoCambiadoDespues_YaNoVale', () => {
  const l = lab();
  assert.equal(correr(l, VERDE).status, 0);
  fs.writeFileSync(l.a, 'module.exports = 3;\n');
  assert.equal(vale(l), false);
});

test('T3 UnaRoja_PisaALaVerde_YUnaVerdeVuelveAValer', () => {
  const l = lab();
  correr(l, VERDE);
  assert.equal(correr(l, [...PASA, ...nodo('process.exit(3)')]).status, 1);
  assert.deepEqual([carril(l).enVivo.paso, carril(l).enVivo.codigo], [false, 3]);
  assert.match(carril(l).enVivo.motivo, /salió con 3/);
  assert.equal(correr(l, VERDE).status, 0);
  assert.ok(vale(l));
});

test('T4 NoMedido_NoEsPasar', () => {
  const l = lab();
  assert.equal(correr(l, [...PASA, ...nodo("console.log('⏭ humo: NO MEDIDO — sin servidor')")]).status, 1);
  assert.equal(carril(l).enVivo.paso, false);
  assert.match(carril(l).enVivo.motivo, /no midió/);
});

test('T5 SoloPruebasAutomaticas_ONada_NoEsProbarEnVivo', () => {
  const l = lab();
  fs.writeFileSync(path.join(l.dir, 'src', 'a.test.js'), "require('node:test')('x', () => {});\n");
  fs.writeFileSync(path.join(l.dir, 'correr.js'), "const { execSync } = require('child_process');\nexecSync('node --test src/a.test.js', { stdio: 'inherit' });\n");
  for (const comando of [['node', '--test', 'src/a.test.js'], ['node', 'correr.js'], ['echo', 'listo']]) {
    assert.equal(correr(l, [...PASA, '--', ...comando]).status, 1, comando.join(' '));
    assert.equal(carril(l).enVivo.paso, false);
    assert.match(carril(l).enVivo.motivo, /no ejercita la aplicación/);
  }
});

test('T6 ServidorSimulado_NoEsProbarEnVivo', () => {
  const l = lab();
  fs.writeFileSync(path.join(l.dir, 'humo.js'), "const f = (page) => page.route('**/api/pedidos', (r) => r.fulfill({ status: 201 }));\nconsole.log(typeof f);\n");
  assert.equal(correr(l, [...PASA, '--', 'node', 'humo.js']).status, 1);
  assert.equal(carril(l).enVivo.paso, false);
  assert.match(carril(l).enVivo.motivo, /simula el servidor.*humo\.js:1/);
});

test('T7 CodigoCambiadoMientrasCorre_NoVale', () => {
  const l = lab();
  assert.equal(correr(l, [...PASA, ...nodo("require('fs').writeFileSync('src/a.js', 'module.exports = 9;\\n'); console.log('201')")]).status, 1);
  assert.equal(carril(l).enVivo.paso, false);
  assert.match(carril(l).enVivo.motivo, /cambió mientras corría/);
});

test('T8 SinLoQueHaceFalta_NoCorreNiAnota', () => {
  const testigo = (l) => path.join(l.dir, '..', 'corrio');
  const toca = (l) => nodo(`require('fs').writeFileSync(${JSON.stringify(testigo(l))}, '')`);
  const casos = [
    ['sin --pass-if', lab(), (l) => toca(l), /--pass-if/],
    ['sin comando', lab(), () => PASA, /comando/],
    ['una bandera que no conoce', lab(), (l) => [...PASA, '--acs', '1', ...toca(l)], /--acs/],
    ['sin firma', lab({}, { firmado: false }), (l) => [...PASA, ...toca(l)], /camino corto abierto/],
    ['con una corrida que manda', lab(), (l) => [...PASA, ...toca(l)], /ejecución abierta/],
  ];
  const conCorrida = casos[4][1];
  fs.mkdirSync(path.join(estadoDe(conCorrida.casa), 'active'), { recursive: true });
  fs.writeFileSync(path.join(estadoDe(conCorrida.casa), 'active', `${SID}.json`), JSON.stringify({ storyId: '1.1', repoPath: conCorrida.dir, startedAt: new Date().toISOString() }));
  for (const [nombre, l, args, texto] of casos) {
    const r = correr(l, args(l));
    assert.equal(r.status, 2, `${nombre}: ${r.stderr}`);
    assert.match(r.stderr, texto, nombre);
    assert.equal(fs.existsSync(testigo(l)), false, `${nombre}: no corrió`);
    assert.equal(carril(l).enVivo, undefined, `${nombre}: no anotó`);
  }
});

test('T9 LoQuePideHistoria_SeDiceSalteado', () => {
  const l = lab();
  const r = correr(l, VERDE);
  assert.deepEqual(carril(l).enVivo.salteado.map((x) => x.id), ['criteria_matrix', 'tester_guide', 'manual_check']);
  assert.match(r.stderr, /sin historia no corre: matriz por criterio, guía para el tester, prueba a mano por una persona/);
  const conModo = lab({ workMode: { id: 'x', nombre: 'X', pasos: ['implement', 'live-check'], checks: { criteria_matrix: true, tester_guide: false, manual_check: false } } });
  correr(conModo, VERDE);
  assert.deepEqual(carril(conModo).enVivo.salteado, [{ id: 'criteria_matrix', nombre: 'matriz por criterio' }]);
});

test('T10 LosSecretosDelComando_NoQuedan', () => {
  const l = lab();
  const valor = require('crypto').randomBytes(12).toString('hex');
  correr(l, [...PASA, ...nodo("console.log('ok')"), ['--password', valor].join('=')]);
  assert.ok(carril(l).enVivo.comando.includes('--password'));
  assert.equal(JSON.stringify(carril(l).enVivo).includes(valor), false);
});

test('T11 CarrilCerradoMientrasCorre_NoSeVuelveACrear', () => {
  const l = lab();
  const r = correr(l, [...PASA, ...nodo(`require('fs').unlinkSync(${JSON.stringify(archivo(l))})`)]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /se cerró mientras corría/);
  assert.equal(fs.existsSync(archivo(l)), false);
  const otro = lab();
  assert.equal(correr(otro, [...PASA, ...anotarMientras(otro, { reason: 'otro trabajo' })]).status, 1);
  assert.equal(carril(otro).enVivo, undefined, 'el carril nuevo no hereda la prueba');
});

/** Un comando que, mientras corre, cambia el carril como lo haría otra parte del arnés. */
const anotarMientras = (l, cambio) => nodo(`const fs = require('fs'); const f = ${JSON.stringify(archivo(l))};
fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), ...${JSON.stringify(cambio)} })); console.log('201');`);

test('T12 SinConfirmarOSinSalida_NoCuenta', () => {
  const { porQueNo } = require(GUION);
  const confirmado = { mirrored: true, salidaProblema: null, evidenceKind: 'app-run' };
  const bien = { e: { cmd: 'node' }, codigo: 0, muestra: true, comando: ['node'], confirmado };
  assert.equal(porQueNo(bien), null);
  assert.match(porQueNo({ ...bien, e: null }), /no quedó registrada/);
  assert.match(porQueNo({ ...bien, confirmado: undefined }), /no confirma/);
  assert.match(porQueNo({ ...bien, confirmado: { ...confirmado, mirrored: false } }), /no confirma/);
  assert.match(porQueNo({ ...bien, confirmado: { ...confirmado, salidaProblema: 'salida ausente' } }), /salida ausente/);
});

test('T13 LoAnotadoMientrasSeMide_Queda', () => {
  const l = lab();
  // otra parte anota en el carril justo al medir el código, después del comando y antes de escribir la constancia
  const previo = path.join(l.dir, '..', 'anota-al-medir.js');
  fs.writeFileSync(previo, `const fs = require('fs');
const base = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'adhoc-base.js'))});
const medir = base.estadoDeLaConstancia;
base.estadoDeLaConstancia = (...a) => {
  const f = ${JSON.stringify(archivo(l))};
  fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), pruebas: { huella: 'z' } }));
  return medir(...a);
};
`);
  assert.equal(correr(l, VERDE, ['--require', previo]).status, 0);
  assert.deepEqual(carril(l).pruebas, { huella: 'z' });
  assert.equal(carril(l).enVivo.paso, true);
});

test('T14 SinNadaQueVer_NoEsPasar', () => {
  const l = lab();
  assert.equal(correr(l, [...PASA, ...nodo('')]).status, 1);
  assert.match(carril(l).enVivo.motivo, /no mostró nada/);
});

test('T15 LosArgumentosDelComando_LleganEnteros', () => {
  const l = lab();
  const raros = ['con espacio', 'com"illa', "d'a", '$HOME', '*', '; echo no', '', '\\\\srv\\x y', 'fin b\\', '{a,b}', '~', 'a\nb'];
  const codigo = "console.log('ARGS' + JSON.stringify(process.argv.slice(1))); console.log('HEREDA' + ('BASH_SCRIPT_CALL' in process.env))";
  assert.equal(correr(l, [...PASA, ...nodo(codigo), ...raros]).status, 0);
  const salida = fs.readFileSync(carril(l).enVivo.salida, 'utf8');
  assert.ok(salida.includes(`ARGS${JSON.stringify(raros)}`), salida);
  assert.match(salida, /HEREDAfalse/, 'el comando no hereda la variable con los argumentos');
});

test('T16 SiNoSePuedeLanzar_NoCorreYDiceElMotivo', () => {
  const l = lab();
  const previo = path.join(l.dir, '..', 'sin-lanzador.js');
  fs.writeFileSync(previo, `const t = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'portable-tools.js'))});
t.scriptLaunch = () => ({ file: null, args: [], env: {}, error: 'no hay con qué lanzarlo' });
`);
  const r = correr(l, VERDE, ['--require', previo]);
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /no hay con qué lanzarlo; no corrí nada/);
  assert.equal(carril(l).enVivo, undefined, 'no anotó');
});
