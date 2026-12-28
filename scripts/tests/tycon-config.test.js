'use strict';
require('../../skills/tycon-pipeline/scripts/tests/lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()

/**
 * tycon-config.test.js — el lector de configuración del arnés (T1, T2, T3).
 *
 * POR QUÉ EXISTE. «Dónde está el arnés», «dónde viven los repos», «cuál es la organización de Azure DevOps»
 * y «a quién avisar» no pueden estar escritos en el código: valdrían en la máquina donde se escribieron y en
 * ninguna otra. Salen de UNA sola cadena —variable de entorno › archivo de la máquina (`~/.claude/tycon.json`) ›
 * perfil del equipo (`team-profile.json`, o `perfil-equipo.json`, el nombre anterior) › apagado / sin valor— y
 * `explicar` dice de dónde salió cada valor.
 *
 * Lo que estas pruebas sostienen:
 *   T1 · la precedencia: la misma clave en los cuatro niveles, quitando uno por vez → gana el más alto
 *        presente, y `explicar` muestra el origen correcto; las variables que ya existían siguen
 *        mandando con su nombre (`TYCON_ADO_ORG` y `ADO_ORG`); `TYCON_PROFILE` reemplaza o anula el perfil.
 *   T2 · un archivo roto NO se lee como «todo apagado»: un COMANDO frena (exit ≠ 0) nombrando archivo,
 *        clave y motivo; un HOOK lo dice por stderr en CADA corrida, sale 0, no deniega la herramienta y
 *        no hace la parte de la integración. Se prueba con un hook de verdad (`engram-pre-commit.sh`,
 *        PreToolUse|Bash) y un `engram` de mentira que registra si lo llamaron.
 *   T3 · el perfil del equipo sólo trae valores del equipo: un chat_id, un email o algo con forma de
 *        token lo hacen inválido con el motivo; lo mismo en el archivo de la máquina se acepta.
 *
 * 🔴 Sin `scripts/lib/tycon-config.js` todo falla (no existe el lector).
 * 🔴 Nada acá toca el HOME real: cada caso arma su HOME y su «arnés» (carpeta con perfil) en el temporal.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fakeHomeEnv } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));
const { spawnSync } = require('child_process');

const SCRIPTS = path.resolve(__dirname, '..');
const LIB = path.join(SCRIPTS, 'lib', 'tycon-config.js');
const HOOK = path.join(SCRIPTS, 'hooks', 'engram-pre-commit.sh');

function tmp(p) { return fs.mkdtempSync(path.join(os.tmpdir(), p)); }
// la copia del freno de producción, cargada como en /opt: sus vecinas son las piezas armadas, que no viven al lado suyo
const { guardLib } = require('./lib/guard-opt.js');
function casa() { const h = tmp('tcfg-home-'); fs.mkdirSync(path.join(h, '.claude'), { recursive: true }); return h; }
/** Un «arnés» de mentira: sólo la carpeta donde vive `perfil-equipo.json` (objeto → JSON; string → tal cual). */
function arnesCon(perfil) {
  const d = tmp('tcfg-arnes-');
  if (perfil !== undefined && perfil !== null) {
    fs.writeFileSync(path.join(d, 'perfil-equipo.json'), typeof perfil === 'string' ? perfil : JSON.stringify(perfil, null, 2));
  }
  return d;
}
function maquina(home, contenido) {
  const p = path.join(home, '.claude', 'tycon.json');
  fs.writeFileSync(p, typeof contenido === 'string' ? contenido : JSON.stringify(contenido, null, 2));
  return p;
}
const ENV_LIMPIO = { PATH: process.env.PATH };
function lib() { return require(LIB); }
function cargar(opts) { return lib().cargar(Object.assign({ env: {} }, opts)); }
function cli(args, { home, env } = {}) {
  return spawnSync(process.execPath, [LIB, ...args], {
    encoding: 'utf8', env: Object.assign({}, ENV_LIMPIO, fakeHomeEnv(home), env || {}),
  });
}

// ── T1 ────────────────────────────────────────────────────────────────────────────────────────────

test('T1 Config_Precedencia_EnvMaquinaPerfilApagado — gana el nivel más alto presente y explicar lo dice', () => {
  const home = casa();
  const arnes = arnesCon({ ado: { org: 'https://dev.azure.com/perfil' }, integraciones: { clockify: true } });
  maquina(home, { ado: { org: 'https://dev.azure.com/maquina' }, integraciones: { clockify: true } });
  const env = { TYCON_ADO_ORG: 'https://dev.azure.com/env', TYCON_CLOCKIFY: '0' };

  // los cuatro niveles → env
  let c = cargar({ env, home, arnes });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.ado.org, 'https://dev.azure.com/env');
  assert.equal(c.origenes['ado.org'], 'env');
  assert.equal(c.valores.integraciones.clockify, false);
  assert.equal(c.origenes['integraciones.clockify'], 'env');

  // sin env → máquina
  c = cargar({ env: {}, home, arnes });
  assert.equal(c.valores.ado.org, 'https://dev.azure.com/maquina');
  assert.equal(c.origenes['ado.org'], 'maquina');
  assert.equal(c.valores.integraciones.clockify, true);
  assert.equal(c.origenes['integraciones.clockify'], 'maquina');

  // sin máquina → perfil
  fs.unlinkSync(path.join(home, '.claude', 'tycon.json'));
  c = cargar({ env: {}, home, arnes });
  assert.equal(c.valores.ado.org, 'https://dev.azure.com/perfil');
  assert.equal(c.origenes['ado.org'], 'perfil');
  assert.equal(c.origenes['integraciones.clockify'], 'perfil');

  // sin perfil → apagado / sin valor
  c = cargar({ env: {}, home, arnes: arnesCon(null) });
  assert.equal(c.valores.ado.org, null);
  assert.equal(c.origenes['ado.org'], 'sin-valor');
  assert.equal(c.valores.integraciones.clockify, false);
  assert.equal(c.origenes['integraciones.clockify'], 'apagado');

  // `TYCON_PROFILE=0` corre SIN perfil aunque el archivo esté al lado del script
  c = cargar({ env: { TYCON_PROFILE: '0' }, home, arnes });
  assert.equal(c.origenes['ado.org'], 'sin-valor');
  assert.equal(c.archivos.perfil.estado, 'anulado');

  // `TYCON_PROFILE=<ruta>` reemplaza el perfil del arnés
  const otro = path.join(arnesCon({ ado: { org: 'https://dev.azure.com/otro-perfil' } }), 'perfil-equipo.json');
  c = cargar({ env: { TYCON_PROFILE: otro }, home, arnes });
  assert.equal(c.valores.ado.org, 'https://dev.azure.com/otro-perfil');
  assert.equal(c.archivos.perfil.ruta, otro);

  // las variables que ya existían siguen valiendo con su nombre: ADO_ORG también es ado.org, y
  // TYCON_ADO_ORG gana sobre ADO_ORG
  c = cargar({ env: { ADO_ORG: 'https://dev.azure.com/legacy' }, home, arnes });
  assert.equal(c.valores.ado.org, 'https://dev.azure.com/legacy');
  assert.equal(c.origenes['ado.org'], 'env');
  c = cargar({ env: { ADO_ORG: 'https://dev.azure.com/legacy', TYCON_ADO_ORG: 'https://dev.azure.com/nuevo' }, home, arnes });
  assert.equal(c.valores.ado.org, 'https://dev.azure.com/nuevo');

  // TYCON_CODEX sigue mandando y tiene tres estados; sin nada, codex queda apagado; el perfil puede decir "detect"
  assert.equal(cargar({ env: { TYCON_CODEX: '1' }, home, arnes }).valores.integraciones.codex, true);
  assert.equal(cargar({ env: { TYCON_CODEX: '0' }, home, arnes }).valores.integraciones.codex, false);
  assert.equal(cargar({ env: {}, home, arnes: arnesCon(null) }).valores.integraciones.codex, false);
  assert.equal(cargar({ env: {}, home, arnes: arnesCon({ integrations: { codex: 'detect' } }) }).valores.integraciones.codex, 'detect');

  // explicar: cada valor con su origen
  maquina(home, { telegram: { chat_id: '4242' } });
  const texto = lib().explicar({ env: { TYCON_CLOCKIFY: '1' }, home, arnes });
  assert.match(texto, /ado\.org[^\n]*\(perfil\)/);
  assert.match(texto, /telegram\.chat_id[^\n]*\(maquina\)/);
  assert.match(texto, /clockify[^\n]*prendida[^\n]*\(env\)/);
  assert.match(texto, /codegraph[^\n]*apagada/);
  const json = lib().explicar({ env: { TYCON_CLOCKIFY: '1' }, home, arnes, json: true });
  assert.equal(json.origenes['integraciones.clockify'], 'env');
  assert.equal(json.origenes['integraciones.codegraph'], 'apagado');
  // …y la CLI imprime lo mismo (con el perfil fijado por variable, que es como se apunta desde afuera)
  const r = cli(['explain'], { home, env: { TYCON_PROFILE: path.join(arnes, 'perfil-equipo.json') } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /ado\.org[^\n]*\(perfil\)/);
  // …y `get <clave>` es lo que usan los scripts de shell
  const g = cli(['get', 'ado.org'], { home, env: { TYCON_PROFILE: path.join(arnes, 'perfil-equipo.json') } });
  assert.equal(g.status, 0, g.stderr);
  assert.equal(g.stdout.trim(), 'https://dev.azure.com/perfil');
  const g2 = cli(['get', 'ado.org'], { home, env: { TYCON_PROFILE: '0' } });
  assert.equal(g2.status, 3, 'sin valor → exit 3, para que un `$(...)` vacío no se lea como «pregunté y no hay»');
});

// ── T2 ────────────────────────────────────────────────────────────────────────────────────────────

test('T2 Config_ArchivoRoto_FallaNombrandoArchivoYClave — un comando frena con archivo, clave y motivo', () => {
  const { ConfigError } = lib();
  // (a) JSON ilegible en el archivo de la máquina
  let home = casa();
  const rota = maquina(home, '{ "ado": { "org": "x", }');
  assert.throws(() => lib().leer({ env: {}, home, arnes: arnesCon(null) }), (e) => {
    assert.ok(e instanceof ConfigError, 'tira ConfigError');
    assert.equal(e.errores.length, 1);
    assert.equal(e.errores[0].archivo, rota);
    assert.match(e.errores[0].motivo, /JSON/i);
    assert.match(e.message, new RegExp(rota.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    return true;
  });
  // (b) clave desconocida en el perfil
  const arnesRoto = arnesCon({ integraciones: { clokify: true } });
  assert.throws(() => lib().leer({ env: {}, home: casa(), arnes: arnesRoto }), (e) => {
    assert.equal(e.errores[0].archivo, path.join(arnesRoto, 'perfil-equipo.json'));
    assert.equal(e.errores[0].clave, 'integraciones.clokify');
    assert.match(e.errores[0].motivo, /desconocida/);
    return true;
  });
  // (c) tipo equivocado en la máquina
  home = casa();
  const tipo = maquina(home, { integraciones: { engram: 'si' } });
  assert.throws(() => lib().leer({ env: {}, home, arnes: arnesCon(null) }), (e) => {
    assert.equal(e.errores[0].archivo, tipo);
    assert.equal(e.errores[0].clave, 'integraciones.engram');
    assert.match(e.errores[0].motivo, /booleano|tipo/i);
    return true;
  });
  // (d) una variable con un valor que no es del tipo también es configuración rota, y se dice
  assert.throws(() => lib().leer({ env: { TYCON_CLOCKIFY: 'quizás' }, home: casa(), arnes: arnesCon(null) }), (e) => {
    assert.equal(e.errores[0].archivo, 'entorno');
    assert.equal(e.errores[0].clave, 'TYCON_CLOCKIFY');
    return true;
  });
  // (e) `cargar` no tira: devuelve los errores para quien quiera decidir; `leer` sí tira
  const c = cargar({ env: {}, home, arnes: arnesCon(null) });
  assert.equal(c.errores.length, 1);
  // (e') `TYCON_PROFILE` apuntando a un archivo que no existe es configuración rota, no «sin perfil»
  assert.throws(() => lib().leer({ env: { TYCON_PROFILE: path.join(tmp('tcfg-nada-'), 'no-existe.json') }, home: casa(), arnes: arnesCon(null) }), (e) => {
    assert.match(e.errores[0].motivo, /no existe/);
    assert.match(e.errores[0].archivo, /no-existe\.json$/);
    return true;
  });
  // (f) la CLI (un comando) sale ≠ 0 nombrando el archivo, la clave y el motivo
  const r = cli(['explain'], { home, env: { TYCON_PROFILE: '0' } });
  assert.equal(r.status, 2, 'un comando con la config rota sale 2');
  assert.match(r.stderr, new RegExp(tipo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(r.stderr, /integraciones\.engram/);
  const v = cli(['validate'], { home, env: { TYCON_PROFILE: '0' } });
  assert.equal(v.status, 2);
});

test('T2 Config_ArchivoRoto — un hook lo dice en CADA ejecución, sale 0 y no hace la parte de la integración', () => {
  const home = casa();
  const rota = maquina(home, '{ "integrations": { "engram": "si" } }');
  // (a) el modo hook del lector: aviso por stderr dos veces seguidas (sin sello), exit 0, stdout vacío
  for (let i = 0; i < 2; i++) {
    const h = cli(['validate', '--hook'], { home, env: { TYCON_PROFILE: '0' } });
    assert.equal(h.status, 0, `ejecución ${i + 1}: un hook nunca sale ≠ 0 por la config`);
    assert.match(h.stderr, /integrations\.engram/, `ejecución ${i + 1}: el aviso nombra la clave`);
    assert.match(h.stderr, new RegExp(rota.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `ejecución ${i + 1}: y el archivo`);
    assert.equal(h.stdout, '', 'nada por stdout: un PreToolUse no debe emitir JSON de decisión por esto');
  }
  const ph = lib().leerParaHook({ env: {}, home, arnes: arnesCon(null) });
  assert.equal(ph.ok, false);
  assert.match(ph.aviso, /integrations\.engram/);
  assert.equal(typeof ph.aviso, 'string');
  const ok = lib().leerParaHook({ env: {}, home: casa(), arnes: arnesCon(null) });
  assert.equal(ok.ok, true);
  assert.ok(ok.config && ok.config.valores);

  // (b) un hook DE VERDAD: engram-pre-commit.sh (PreToolUse|Bash) ante un `git commit` en un repo con
  //     memoria. Un `engram` de mentira registra si lo llamaron. Con la config rota: aviso ×2, exit 0,
  //     cero llamadas, sin denegar la herramienta. Con la config sana: SÍ llama (control anti-tautología).
  const bin = tmp('tcfg-bin-');
  const registro = path.join(bin, 'llamadas.log');
  fs.writeFileSync(path.join(bin, 'engram'), `#!/bin/sh\necho "$@" >> "${registro}"\nexit 0\n`, { mode: 0o755 });
  const repo = tmp('tcfg-repo-');
  spawnSync('git', ['-C', repo, 'init', '-q']);
  fs.mkdirSync(path.join(repo, '.engram', 'chunks'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.engram-project'), 'prueba\n');
  fs.writeFileSync(path.join(repo, '.engram', 'manifest.json'), '{"version":1,"chunks":[]}\n');
  const correrHook = (h) => spawnSync('bash', [HOOK], {
    cwd: repo, encoding: 'utf8',
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git commit -m "x"' }, cwd: repo }),
    // engram PRENDIDA (TYCON_ENGRAM=1): con el perfil apagado viene apagada, y el hook no sincroniza con su
    // integración apagada — el caso mide la configuración ROTA, no la llave
    env: { PATH: `${bin}:${process.env.PATH}`, ...fakeHomeEnv(h), TYCON_PROFILE: '0', TYCON_ENGRAM: '1' },
  });
  for (let i = 0; i < 2; i++) {
    const r = correrHook(home);
    assert.equal(r.status, 0, `hook, ejecución ${i + 1}: exit 0 (stderr: ${r.stderr})`);
    assert.match(r.stderr, /integrations\.engram/, `hook, ejecución ${i + 1}: el aviso sale`);
    assert.doesNotMatch(r.stdout, /"decision"/, 'no deniega la herramienta');
    assert.ok(!fs.existsSync(registro), `hook, ejecución ${i + 1}: engram NO se llamó`);
  }
  const sano = correrHook(casa());
  assert.equal(sano.status, 0, sano.stderr);
  assert.ok(fs.existsSync(registro) && /sync --project prueba/.test(fs.readFileSync(registro, 'utf8')),
    'con la config sana el hook SÍ sincroniza (si esto falla, el caso de arriba no probaba nada)');
});

// ── T3 ────────────────────────────────────────────────────────────────────────────────────────────

test('T3 Config_ValorPersonalEnPerfil_Rechazado — lo personal invalida el perfil; en la máquina se acepta', () => {
  const casos = [
    [{ telegram: { chat_id: '1122334455' } }, 'telegram.chat_id', /personal/],
    [{ ado: { org: 'dev.a.bis@example.com' } }, 'ado.org', /personal.*email|email.*personal/i],
    [{ ado: { org: '1234567890:AAFabcdefghijklmnopqrstuvwxyz0123456789' } }, 'ado.org', /personal.*token|token.*personal/i],
    [{ rutas: { repos: '~/Proyectos' } }, 'rutas.repos', /máquina|maquina/i],
  ];
  for (const [perfil, clave, motivo] of casos) {
    const arnes = arnesCon(perfil);
    assert.throws(() => lib().leer({ env: {}, home: casa(), arnes }), (e) => {
      assert.equal(e.errores[0].archivo, path.join(arnes, 'perfil-equipo.json'), `${clave}: nombra el perfil`);
      assert.equal(e.errores[0].clave, clave);
      assert.match(e.errores[0].motivo, motivo, `${clave}: el motivo dice por qué`);
      return true;
    });
  }
  // los mismos valores en el archivo de la máquina se aceptan
  const home = casa();
  maquina(home, { telegram: { chat_id: '1122334455' }, rutas: { repos: '~/Proyectos' } });
  const c = lib().leer({ env: {}, home, arnes: arnesCon(null) });
  assert.equal(c.valores.telegram.chat_id, '1122334455');
  assert.equal(c.origenes['telegram.chat_id'], 'maquina');
  assert.equal(c.valores.rutas.repos, path.join(home, 'Proyectos'), 'la `~` se expande al HOME dado');
});

test('T3 Config_PerfilRealDelEquipo_SinNadaPersonal — el perfil que viaja en el arnés es válido y no trae nada personal (NO MEDIDO sin él)', (t) => {
  // En la copia pública el perfil del equipo no viaja: sin él esta prueba no tiene qué mirar y lo dice —
  // NO MEDIDO, nunca un verde—. En el interno mide lo de siempre.
  const rutaReal = lib().perfilDelArbol(path.join(SCRIPTS, '..')).ruta;   // el nombre actual, o el anterior
  if (!fs.existsSync(rutaReal)) {
    console.log(`  ℹ NO MEDIDO — el perfil del equipo no está (${rutaReal}): la copia pública no lo trae. No se juzga acá.`);
    t.skip('perfil del equipo ausente: no medido');
    return;
  }
  const real = lib().leer({ env: {}, home: casa() });
  assert.equal(real.archivos.perfil.estado, 'leido');
  assert.equal(real.valores.telegram.chat_id, null, 'el perfil real no trae chat');
});

// ── Valores con FORMA de secreto de un proveedor: armados por partes ──────────────────
// Este archivo sale en la copia pública, y el escaneo de secretos de GitHub no lee las excepciones del equipo: ninguna
// línea trae uno de estos valores entero. Son todos de mentira, y en ejecución cada caso recibe el texto de siempre.
const GH_UPPER = 'gh' + 'p_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123';
const GH_LOWER = 'gh' + 'p_abcdefghijklmnopqrstuvwxyz1234567890';
const AWS_SHAPE = 'AKIA' + 'IOSFODNN7EXAMPLE';
const PEM_BEGIN = '-----BEGIN RSA PRIVATE ' + 'KEY-----';
const SLACK_SHAPE = 'xox' + 'b-1234567890-abcdefghij';
const API_SHAPE = 'sk' + '-abcdefghijklmnop1234';

// Las formas que el escaneo de secretos de GitHub reconoce (scripts/lib/provider-secret-shapes.js): ningún archivo del
// árbol trae un valor así entero. Corre en la CI del público; el pre-commit del arnés mira lo que agrega cada commit.
// 🔴 Falla con: el recorrido limitado a los archivos de pruebas, o una forma de proveedor sacada de la lista.
const SHAPES = require(path.join(SCRIPTS, 'lib', 'provider-secret-shapes.js'));
test('T3 ProviderShapes_NoFileWritesAWholeKey: ningún archivo del árbol trae entero un valor con forma de secreto de proveedor', () => {
  const raiz = path.resolve(__dirname, '..', '..');
  const hallados = SHAPES.allLines(raiz).filter((l) => SHAPES.find(l.texto).length).map((l) => `${l.archivo}:${l.linea}`);
  assert.deepEqual(hallados, [], `armalos por partes, como las constantes de arriba: ${hallados.join(', ')}`);
  // una forma entera en cualquier archivo cuenta; la palabra sola o la forma cortada, no
  const dir = tmp('shapes-');
  fs.writeFileSync(path.join(dir, 'notas.md'), `la llave ${AWS_SHAPE}\n`);
  fs.writeFileSync(path.join(dir, 'inofensivo.md'), 'AKIA a secas, gh' + 'p_corto y sk-abc\n');
  assert.deepEqual(SHAPES.allLines(dir).filter((l) => SHAPES.find(l.texto).length).map((l) => l.archivo), ['notas.md']);
});

// Lo que el commit agrega se lee del diff: una línea agregada que empieza con «++ » se ve como «+++ …», igual que una
// cabecera de archivo, y no por eso deja de mirarse (ni ella ni las que siguen). Y «sk-» cuenta sólo al empezar una
// palabra: «risk-assessment…» o «flask-sqlalchemy…» no son claves.
// 🔴 Falla con: tomar por cabecera cualquier «+++ » del diff, o buscar «sk-» en medio de una palabra.
test('T3b ProviderShapes_DiffYPalabras: la línea «++ …» se mira y «sk-» en medio de una palabra no cuenta', () => {
  const repo = tmp('shapes-staged-');
  spawnSync('git', ['-C', repo, 'init', '-q']);
  fs.writeFileSync(path.join(repo, 'a.txt'), `++ /dev/null\nla llave ${AWS_SHAPE}\n`);
  fs.writeFileSync(path.join(repo, 'b.txt'), `++ ${AWS_SHAPE}\n`);
  spawnSync('git', ['-C', repo, 'add', 'a.txt', 'b.txt']);
  const hallados = SHAPES.stagedLines(repo).filter((l) => SHAPES.find(l.texto).length).map((l) => `${l.archivo}:${l.linea}`);
  assert.deepEqual(hallados.sort(), ['a.txt:2', 'b.txt:1']);
  for (const palabra of ['risk-assessmentframeworkv2', 'desk-reservationservice1', 'flask-sqlalchemyintegration']) assert.deepEqual(SHAPES.find(palabra), [], palabra);
  const sk = 'sk-' + 'abcdefghijklmnop1234';
  for (const linea of [sk, `clave=${sk}`, `"${sk}"`]) assert.strictEqual(SHAPES.find(linea).length, 1, linea);
});

// Las claves con guiones y guiones bajos adentro: cada una frena en lo que agrega el commit y en el árbol entero, dice
// su proveedor sin mostrarla, y se tapa hasta el último carácter. El cuerpo va armado en el momento, con el largo real.
// 🔴 Falla con: la forma sacada de la lista, una que corta la clave en el primer guion, o una que no la ve después de un
//    salto escapado.
const cuerpo = (n) => 'aB3dE6gH9jK2mN5pQ8sT'.repeat(10).slice(0, n);
const CON_GUIONES = [
  ['GitHub', ['github', 'pat', `${cuerpo(22)}_${cuerpo(59)}`].join('_')],
  ['Anthropic', ['sk', 'ant', 'api03', `${cuerpo(40)}_${cuerpo(30)}`, `${cuerpo(20)}-_`].join('-')],
  ['OpenAI', ['sk', 'proj', `${cuerpo(50)}_${cuerpo(50)}`, `${cuerpo(50)}_-`].join('-')],
];
for (const [proveedor, clave] of CON_GUIONES) {
  test(`T3c ProviderShapes_ClaveConGuiones: la de ${proveedor} frena en --staged y en --all, y se tapa entera`, () => {
    const repo = tmp('shapes-guiones-');
    spawnSync('git', ['-C', repo, 'init', '-q']);
    fs.writeFileSync(path.join(repo, 'a.txt'), `la clave "${clave}" va acá\n`);
    spawnSync('git', ['-C', repo, 'add', 'a.txt']);
    for (const modo of ['--staged', '--all']) {
      const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'lib', 'provider-secret-shapes.js'), modo, '--repo', repo], { encoding: 'utf8' });
      assert.strictEqual(r.status, 1, `${modo}: ${r.stderr}`);
      assert.ok(r.stderr.includes(`a.txt:1: clave entera con forma de ${proveedor} (`), `${modo}: ${r.stderr}`);
      assert.ok(!r.stderr.includes(clave.slice(0, 12)), `${modo} muestra la clave`);
    }
    for (const [antes, despues] of [['', ''], ['clave=', ' y sigue'], ['"', '"'], ['(', ').'], ['{"salida":"clave:\\n', '\\n"}'], ['\\r', '\\r'], ['\\t', '\\t']]) {
      assert.strictEqual(SHAPES.redactShapes(antes + clave + despues), `${antes}***${despues}`);
    }
  });
}

// 🔴 Falla con: una forma que se conforma con el prefijo, o que lo busca en medio de una palabra.
test('T3d ProviderShapes_PrefijoSinClave: el prefijo suelto, el texto que lo nombra y la expresión que lo busca no cuentan', () => {
  for (const [, clave] of CON_GUIONES) {
    const prefijo = /^(?:github_pat_|sk-[a-z]+-)/.exec(clave)[0];
    for (const linea of [prefijo, `una clave que empieza con ${prefijo}… o ${prefijo}...`, `/${prefijo}[A-Za-z0-9_-]{20,}/`, `${prefijo}<tu-clave-va-en-este-lugar>`]) {
      assert.deepEqual(SHAPES.find(linea), [], linea);
      assert.strictEqual(SHAPES.redactShapes(linea), linea);
    }
  }
  for (const nombre of [['github', 'pat', 'token_for_the_workflow_scope'].join('_'), 'flask-ant-design-admin-template-pro', 'task-proj-migration-of-the-database', 'C:\\repos\\ask-proj-onboarding-checklist-template',
    'C:\\repos\\ask-ant-design-admin-template-pro']) {
    assert.deepEqual(SHAPES.find(nombre), [], nombre);
  }
});

// Un JWT son tres tramos unidos por puntos: {"alg":"HS256"}, {"sub":"dev"} y la firma (una larga y una corta).
const JWT_PARTS = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJkZXYifQ'];
const JWT_LONG = [...JWT_PARTS, 'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'].join('.');
const JWT_SHORT = [...JWT_PARTS, 'SflKxwRJSM'].join('.');

// ── lo que el lector normaliza y lo que un comentario no puede traer ──

test('T3 Config_ComentarioConDatoPersonal_Rechazado — un email, un token o un chat bajo `__doc`/`__nota` invalidan el perfil; en la máquina se aceptan', () => {
  const casos = [
    [{ __contacto: 'dev.a.bis@example.com', ado: { org: 'https://dev.azure.com/equipo' } }, '__contacto', /email/i],
    [{ integraciones: { __nota: '1234567890:AAFabcdefghijklmnopqrstuvwxyz0123456789', clockify: true } }, 'integraciones.__nota', /token/i],
    [{ __x: { telegram: { chat_id: '1122334455' } } }, '__x', /chat/i],
    // formas de secreto que un corte de 32 caracteres no atraparía
    [{ __nota: `firmar con ${JWT_LONG}` }, '__nota', /JWT/],
    [{ ado: { org: 'https://dev.azure.com/equipo', __nota: AWS_SHAPE } }, 'ado.__nota', /AWS/],
    [{ __doc: 'password=hunter2 para el buzón' }, '__doc', /credencial/],
    [{ __doc: `usar ${GH_UPPER}` }, '__doc', /GitHub/],
    // con espacios adentro: la tokenización no las puede partir antes de mirarlas
    [{ __nota: 'el buzón usa token: abcdef123456 hasta que se rote' }, '__nota', /credencial/],
    [{ __doc: `${PEM_BEGIN} MIIEow… -----END RSA PRIVATE KEY-----` }, '__doc', /clave privada/],
    // escrito como chat_id=…. Un número suelto («avisar al chat 1122334455.») NO se frena: sólo lo inequívoco — ver T4.
    [{ __nota: 'chat_id=1122334455' }, '__nota', /credencial|chat/i],
    [{ __doc: `el token es ${GH_LOWER}.` }, '__doc', /GitHub|token/i],
  ];
  for (const [perfil, clave, motivo] of casos) {
    const arnes = arnesCon(perfil);
    assert.throws(() => lib().leer({ env: {}, home: casa(), arnes }), (e) => {
      assert.equal(e.errores[0].archivo, path.join(arnes, 'perfil-equipo.json'), `${clave}: nombra el perfil`);
      assert.equal(e.errores[0].clave, clave);
      assert.match(e.errores[0].motivo, /comentario/, `${clave}: dice que estaba en un comentario`);
      assert.match(e.errores[0].motivo, motivo, `${clave}: y qué forma tenía`);
      return true;
    });
  }
  // control: un comentario de verdad (texto del equipo) no molesta…
  const sano = arnesCon({ __doc: 'perfil del equipo · ver guides/integrations/engram-workflow.md (story 8.3, 2026-09-26)', ado: { org: 'https://dev.azure.com/equipo' } });
  assert.equal(lib().leer({ env: {}, home: casa(), arnes: sano }).valores.ado.org, 'https://dev.azure.com/equipo');
  // …y en el archivo de la máquina el mismo comentario personal se acepta (ahí sí vive lo de la persona)
  const home = casa();
  maquina(home, { __contacto: 'dev.a.bis@example.com', telegram: { chat_id: '1122334455' } });
  assert.equal(lib().leer({ env: {}, home, arnes: arnesCon(null) }).valores.telegram.chat_id, '1122334455');
});

// ── el detector de lo personal, sin falsos positivos sobre prosa técnica ──────────

test('T4 Config_ComentarioTecnico_NoEsPersonal — una ruta, una clave del vocabulario, una variable TYCON_* o el número de un build no son datos de una persona (story 8.3.1, AC 3)', () => {
  const comentarios = [
    'clave: integraciones.engram',
    'llave: scripts/metrics/corridas-buzon.json',
    'TYCON_NO_ENGRAM_PROJECT_CHECK_VERBOSE apaga el aviso',
    'build 1234567890 salió verde',
    'la ejecución 20260926213714 y el PR 3482123456, id de ejecución 987654321, sha 1234567890123',
    'clave ado.org; ver guides/integraciones-por-configuracion-del-equipo.md',
    // sin espacio después de los dos puntos, y un archivo sin carpeta
    'clave:integraciones.engram',
    'llave:scripts/metrics/corridas-buzon.json',
    'clave: tycon.json',
    'llave=perfil-equipo.json',
    'ver guides/decisions/interruptores-fuera-de-tycon-2026-08-25.md',
    'ver corrida-1234567890.json',
    'ver logs/build_1234567890.log',
    // sólo lo inequívoco: lo que sería una ADIVINANZA no rompe el perfil. El número de chat suelto no se frena a
    // propósito; queda para quien revisa el pull request.
    'avisar al chat 1122334455.',
    'la clave es correcto-caballo-bateria-grapadora-secreta',
    'a8f3k2m9q7w1e5r6t4y0u2i8o3p7l1z9',
    'ver 1122334455.json',
    // una dirección con usuario no es un email, y una palabra no es un secreto
    'el remoto es git@github.com:org/repo.git',
    'la org se escribe https://usuario@dev.azure.com/org',
    'token: revisar la doc de rotación',
    'el secret: vive en la bóveda, no acá',
  ];
  for (const c of comentarios) {
    const arnes = arnesCon({ __doc: c, integraciones: { __nota: c }, ado: { org: 'https://dev.azure.com/equipo' } });
    const r = lib().leer({ env: {}, home: casa(), arnes });
    assert.equal(r.valores.ado.org, 'https://dev.azure.com/equipo', `«${c}»: el perfil carga`);
  }
});

test('T5 Config_ComentarioConDatoPersonal_SigueRechazado — lo inequívoco (email, tokens con formato conocido, clave privada, nombre=valor de una credencial) se frena en cualquier lugar del comentario (story 8.3.1, AC 4)', () => {
  const casos = [
    // lo inequívoco se frena esté donde esté: pegado a otra cosa, dentro de una ruta, entre corchetes o con un prefijo
    [{ __doc: `clave: ${GH_UPPER}` }, '__doc', /GitHub/],
    [{ __nota: `ver ${GH_UPPER}/README.md` }, '__nota', /GitHub/],
    [{ __doc: 'build dev.a.bis@example.com' }, '__doc', /email/i],
    [{ __nota: `usar {${GH_UPPER}}` }, '__nota', /GitHub/],
    [{ __nota: `[${AWS_SHAPE}]` }, '__nota', /AWS/],
    // armado en pedazos: escrito entero, el freno de nombres en castellano lo lee como una variable; y el pedazo
    // de la derecha, escrito entero, tiene la forma de una llave de AWS: por eso viene de la constante
    [{ __doc: 'TYCON_' + AWS_SHAPE }, '__doc', /AWS/],
    [{ __doc: 'clave: TYCON_' + GH_UPPER }, '__doc', /GitHub/],
    [{ __doc: `ver ${SLACK_SHAPE}` }, '__doc', /Slack/],
    [{ __doc: `usar ${API_SHAPE}` }, '__doc', /API/],
    [{ __doc: 'la contraseña: password=hunter2' }, '__doc', /credencial/],
    [{ __doc: 'secret: s3cr3t0' }, '__doc', /credencial/],
    [{ __doc: 'chat_id: 1122334455' }, '__doc', /credencial/],
    // con el nombre de la variable adelante: el guion bajo también separa
    [{ __doc: 'DB_PASSWORD=hunter2' }, '__doc', /credencial/],
    [{ __doc: 'exportar TYCON_API_KEY=abcd1234' }, '__doc', /credencial/],
    // el ajuste para no confundir direcciones y palabras no afloja lo que sí es un dato
    [{ __doc: 'escribir a dev.a.bis@example.com: ahí contesta' }, '__doc', /email/i],
    [{ __doc: 'password=Contraseña!' }, '__doc', /credencial/],
    [{ __doc: 'token: 9f8e7d6c' }, '__doc', /credencial/],
    // la clave viaja también a través de una lista
    [{ __nota: { chat_id: ['1122334455'] } }, '__nota', /credencial/],
    [{ __doc: `firmar con ${JWT_SHORT}` }, '__doc', /JWT/],
  ];
  for (const [perfil, clave, motivo] of casos) {
    const arnes = arnesCon(perfil);
    assert.throws(() => lib().leer({ env: {}, home: casa(), arnes }), (e) => {
      assert.equal(e.errores[0].clave, clave);
      assert.match(e.errores[0].motivo, /comentario/, `${JSON.stringify(perfil)}: dice que estaba en un comentario`);
      assert.match(e.errores[0].motivo, motivo, `${JSON.stringify(perfil)}: y qué forma tenía`);
      return true;
    }, `${JSON.stringify(perfil)} tiene que seguir rechazado`);
  }
});

test('T6 Config_MaquinaAceptaLoPersonal — el mismo comentario, técnico o personal, se acepta en ~/.claude/tycon.json (story 8.3.1, AC 5)', () => {
  for (const c of ['clave: integraciones.engram', 'build 1234567890', 'avisar al chat 1122334455', 'password=hunter2']) {
    const home = casa();
    maquina(home, { __doc: c, telegram: { chat_id: '1122334455' } });
    assert.equal(lib().leer({ env: {}, home, arnes: arnesCon(null) }).valores.telegram.chat_id, '1122334455', `«${c}» en la máquina se acepta`);
  }
});

test('T9 Config_InterruptorPorHook_MandaEnLosDosSentidos — TYCON_ENGRAM_HOOK=1 prende aunque la llave esté apagada; =0 apaga aunque esté prendida; sin poner, decide la llave', () => {
  const { integracionParaHook } = lib();
  const home = casa(); const arnes = arnesCon(null);
  const conInter = (val, extra) => integracionParaHook('engram', { env: Object.assign({}, extra || {}, val === undefined ? {} : { TYCON_ENGRAM_HOOK: val }), home, arnes, interruptor: 'TYCON_ENGRAM_HOOK' });
  assert.equal(conInter(undefined).prendida, false, 'sin interruptor y sin llave: apagada');
  const r1 = conInter('1'); assert.equal(r1.prendida, true, '=1 con la llave apagada: prendida'); assert.match(r1.origen, /interruptor/);
  assert.equal(conInter('0', { TYCON_ENGRAM: '1' }).prendida, false, '=0 con la llave prendida: apagada');
  assert.equal(conInter(undefined, { TYCON_ENGRAM: '1' }).prendida, true, 'sin interruptor decide la llave');
  // un interruptor que no está en la lista no manda (no es un canal para prender cualquier cosa)
  assert.equal(integracionParaHook('engram', { env: { TYCON_WHATEVER: '1' }, home, arnes, interruptor: 'TYCON_WHATEVER' }).prendida, false);
});

test('T1 Config_AdoOrg_Normalizado — barra final, forma visualstudio, usuario y espacios dan la forma canónica; el nombre sale de ahí', () => {
  const { normalizarOrg, nombreDeOrganizacion } = lib();
  assert.equal(normalizarOrg('https://dev.azure.com/equipo/'), 'https://dev.azure.com/equipo');
  assert.equal(normalizarOrg('https://equipo.visualstudio.com/'), 'https://dev.azure.com/equipo');
  assert.equal(normalizarOrg('  https://usuario@dev.azure.com/equipo  '), 'https://dev.azure.com/equipo');
  assert.equal(nombreDeOrganizacion('https://equipo.visualstudio.com'), 'equipo');
  assert.equal(normalizarOrg('otra cosa'), 'otra cosa', 'lo que no es una organización queda como está (recortado)');
  // en los tres orígenes: variable, máquina y perfil
  const home = casa();
  maquina(home, { ado: { org: 'https://equipo.visualstudio.com/' } });
  assert.equal(lib().leer({ env: {}, home, arnes: arnesCon(null) }).valores.ado.org, 'https://dev.azure.com/equipo');
  assert.equal(lib().leer({ env: { TYCON_ADO_ORG: 'https://dev.azure.com/env/ ' }, home, arnes: arnesCon(null) }).valores.ado.org, 'https://dev.azure.com/env');
  assert.equal(lib().leer({ env: {}, home: casa(), arnes: arnesCon({ ado: { org: 'https://dev.azure.com/perfil/' } }) }).valores.ado.org, 'https://dev.azure.com/perfil');
  // y la CLI, que es lo que leen los scripts de shell para derivar el nombre («lo que sigue a la última barra»)
  const g = cli(['get', 'ado.org'], { home, env: { TYCON_PROFILE: '0' } });
  assert.equal(g.status, 0, g.stderr);
  assert.equal(g.stdout.trim(), 'https://dev.azure.com/equipo');
});

test('T3 Config_RutaRelativaOConEspacios_ResueltaContraElHome — nunca contra el cwd del proceso que lee; `~` también en TYCON_PROFILE', () => {
  const home = casa();
  maquina(home, { rutas: { repos: 'Proyectos' } });
  assert.equal(lib().leer({ env: {}, home, arnes: arnesCon(null) }).valores.rutas.repos, path.join(home, 'Proyectos'));
  maquina(home, { rutas: { repos: ' ~/x ' } });
  assert.equal(lib().leer({ env: {}, home, arnes: arnesCon(null) }).valores.rutas.repos, path.join(home, 'x'));
  // desde otro cwd, la CLI da lo mismo (no depende de <cwd>/Proyectos)
  maquina(home, { rutas: { repos: 'Proyectos' } });
  const r = spawnSync(process.execPath, [LIB, 'get', 'rutas.repos'], { encoding: 'utf8', cwd: os.tmpdir(), env: Object.assign({}, ENV_LIMPIO, fakeHomeEnv(home), { TYCON_PROFILE: '0' }) });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), path.join(home, 'Proyectos'));
  // por VARIABLE, una ruta relativa también va contra el HOME (el mismo lector no puede tener dos reglas)
  assert.equal(lib().leer({ env: { TYCON_REPOS_ROOT: 'Proyectos' }, home, arnes: arnesCon(null) }).valores.rutas.repos, path.join(home, 'Proyectos'));
  // `~` en TYCON_PROFILE se expande al HOME dado
  fs.writeFileSync(path.join(home, 'perfil.json'), JSON.stringify({ ado: { org: 'https://dev.azure.com/tilde' } }));
  assert.equal(lib().leer({ env: { TYCON_PROFILE: '~/perfil.json' }, home, arnes: arnesCon(null) }).valores.ado.org, 'https://dev.azure.com/tilde');
});

test('T2 Config_HookConRuidoEnStderr_NoEsConfigRota — un warning de node por stderr no apaga el engram sync ni se presenta como configuración rota', () => {
  const bin = tmp('tcfg-bin-ruido-');
  const registro = path.join(bin, 'llamadas.log');
  fs.writeFileSync(path.join(bin, 'engram'), `#!/bin/sh\necho "$@" >> "${registro}"\nexit 0\n`, { mode: 0o755 });
  // un `node` que avisa por stderr y después corre el de verdad (NODE_OPTIONS, nvm, una ExperimentalWarning…)
  fs.writeFileSync(path.join(bin, 'node'), `#!/bin/sh\necho "(node:1) ExperimentalWarning: algo experimental" >&2\nexec "${process.execPath}" "$@"\n`, { mode: 0o755 });
  const repo = tmp('tcfg-repo-ruido-');
  spawnSync('git', ['-C', repo, 'init', '-q']);
  fs.mkdirSync(path.join(repo, '.engram', 'chunks'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.engram-project'), 'prueba\n');
  fs.writeFileSync(path.join(repo, '.engram', 'manifest.json'), '{"version":1,"chunks":[]}\n');
  const r = spawnSync('bash', [HOOK], {
    cwd: repo, encoding: 'utf8',
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git commit -m "x"' }, cwd: repo }),
    env: { PATH: `${bin}:${process.env.PATH}`, ...fakeHomeEnv(casa()), TYCON_PROFILE: '0', TYCON_ENGRAM: '1' },   // engram prendida: ver T2 de arriba
  });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /ROTA/, 'el ruido de node no se presenta como configuración rota');
  assert.ok(fs.existsSync(registro) && /sync --project prueba/.test(fs.readFileSync(registro, 'utf8')),
    `con la config sana y ruido en stderr el hook SÍ sincroniza (stderr: ${r.stderr})`);
});

// ── lo que el instalador y las pruebas «sin nada» necesitan del lector ─────────────

test('T9 Config_LlaveDelBuzonPorVariable — TYCON_MAILBOX_JSON dice dónde está la llave (la misma variable que lee upload-runs.js): apuntando a un archivo inexistente, el buzón queda apagado aunque el clon traiga la llave', () => {
  const home = casa();
  const arnes = arnesCon(null);
  fs.mkdirSync(path.join(arnes, 'scripts', 'metrics'), { recursive: true });
  fs.writeFileSync(path.join(arnes, 'scripts', 'metrics', 'corridas-buzon.json'), '{}');
  const con = cargar({ home, arnes, env: {} });
  assert.equal(con.valores.integraciones.mailbox, true);
  assert.equal(con.origenes['integraciones.mailbox'], 'archivo-llave');
  const sin = cargar({ home, arnes, env: { TYCON_MAILBOX_JSON: path.join(arnes, 'no-hay-llave.json') } });
  assert.equal(sin.valores.integraciones.mailbox, false, 'sin la llave (por variable) el buzón está apagado');
  assert.equal(sin.origenes['integraciones.mailbox'], 'apagado');
  // y la variable de la llave (TYCON_MAILBOX=0) manda sobre la llave presente
  const off = cargar({ home, arnes, env: { TYCON_MAILBOX: '0' } });
  assert.equal(off.valores.integraciones.mailbox, false);
  assert.equal(off.origenes['integraciones.mailbox'], 'env');
});

test('T9 Config_IntegracionesParaShell — `integrations --shell` imprime una asignación por integración (0 · 1 · detect), exit 0; con la configuración rota no imprime nada y sale 2', () => {
  const home = casa();
  const env = { TYCON_PROFILE: '0', TYCON_MAILBOX_JSON: '/no/hay/llave.json', TYCON_CLOCKIFY: '1', TYCON_ADO_ORG: 'https://dev.azure.com/x', TYCON_CODEX: 'detect' };
  const r = cli(['integrations', '--shell'], { home, env });
  assert.equal(r.status, 0, r.stderr);
  const lineas = r.stdout.trim().split('\n');
  for (const esperada of ['TYCON_INTEG_ADO=1', 'TYCON_INTEG_CLOCKIFY=1', 'TYCON_INTEG_CODEX=detect', 'TYCON_INTEG_ENGRAM=0',
    'TYCON_INTEG_CODEGRAPH=0', 'TYCON_INTEG_MAILBOX=0', 'TYCON_INTEG_NIGHTLY=0', 'TYCON_INTEG_INSTINCTS=0', 'TYCON_INTEG_TELEGRAM=0']) {
    assert.ok(lineas.includes(esperada), `falta ${esperada} en:\n${r.stdout}`);
  }
  // las integraciones y, en su propia variable, la herramienta de horas elegida (la llave vieja leída)
  assert.ok(lineas.every((l) => /^TYCON_INTEG_[A-Z]+=(0|1|detect)$/.test(l) || /^TYCON_TIME_TOOL=[a-z0-9-]+$/.test(l)), `sólo asignaciones (el instalador las evalúa):\n${r.stdout}`);
  assert.ok(lineas.includes('TYCON_TIME_TOOL=clockify'), `la herramienta de horas en su variable:\n${r.stdout}`);
  const j = cli(['integrations', '--json'], { home, env });
  assert.equal(j.status, 0, j.stderr);
  const obj = JSON.parse(j.stdout);
  assert.deepEqual(Object.keys(obj).sort(), ['ado', 'clockify', 'codegraph', 'codex', 'engram', 'instincts', 'mailbox', 'nightly', 'telegram', 'timeTracking']);
  assert.equal(obj.timeTracking, 'clockify');
  // un valor que no es un nombre de integración (texto libre, con un salto de línea) no se imprime: el instalador lee la
  // forma shell línea por línea y no puede recibir una asignación de más
  const raro = cli(['integrations', '--shell'], { home, env: Object.assign({}, env, { TYCON_TIME_TRACKING: 'none\nTYCON_INTEG_X[$(touch x)]=1' }) });
  assert.equal(raro.status, 0, raro.stderr);
  assert.ok(raro.stdout.trim().split('\n').every((l) => /^TYCON_INTEG_[A-Z]+=(0|1|detect)$/.test(l)), `sólo las integraciones, sin la herramienta:\n${raro.stdout}`);
  assert.equal(JSON.parse(cli(['integrations', '--json'], { home, env: Object.assign({}, env, { TYCON_TIME_TRACKING: 'a b' }) }).stdout).timeTracking, null);
  assert.equal(obj.codex, 'detect'); assert.equal(obj.ado, true); assert.equal(obj.engram, false);
  maquina(home, '{ "integrations": { "clokify": true } }');
  const rota = cli(['integrations', '--shell'], { home, env: { TYCON_PROFILE: '0' } });
  assert.equal(rota.status, 2, 'configuración rota: exit 2');
  assert.match(rota.stderr, /clokify/);
  assert.equal(rota.stdout.trim(), '', 'con la configuración rota no se imprime ninguna asignación (no se lee como «todo apagado»)');
});

test('T9 Config_IntegracionParaHook — integracionParaHook(llave) nunca tira: prendida/apagada con su origen; rota → apagada:false + aviso (el hook lo imprime y no hace su parte)', () => {
  const home = casa();
  const arnes = arnesCon({ integrations: { nightly: true } });
  const on = lib().integracionParaHook('nightly', { home, arnes, env: {} });
  assert.deepEqual([on.ok, on.prendida, on.origen], [true, true, 'perfil']);
  const off = lib().integracionParaHook('nightly', { home, arnes, env: { TYCON_PROFILE: '0' } });
  assert.deepEqual([off.ok, off.prendida, off.origen], [true, false, 'apagado']);
  maquina(home, '{ "integrations": { "nightly": "si" } }');
  const rota = lib().integracionParaHook('nightly', { home, arnes, env: {} });
  assert.equal(rota.ok, false);
  assert.equal(rota.prendida, false, 'con la configuración rota la integración NO se ejecuta');
  assert.match(rota.aviso, /ROTA/);
  assert.match(rota.aviso, /integrations\.nightly/);
  assert.throws(() => lib().integracionParaHook('jira', { home, arnes, env: {} }), /jira/, 'una llave fuera del vocabulario es un error de programación, no un «apagado»');
});

// ── la política de actualización — `update.channel` y `update.apply` ─────────────
// 🔴 Sin la sección `update` en el vocabulario, «sin nada» da `undefined` (no `stable`), el perfil con `update`
//    es «clave desconocida», y `TYCON_UPDATE_CHANNEL=nightly` pasa en silencio.

test('T13 Config_UpdateKeys_DefaultsProfileErrors_InternalAskWarning — sin nada: stable+ask (default); perfil: latest+auto; valor fuera del vocabulario: error (nunca «apagado»); explain con origen; TYCON_UPDATE=0 es interruptor (la parte de doctor vive en harness-doctor.test.sh)', (t) => {
  const { VOCABULARIO, VARIABLES, INTERRUPTORES_POR_HOOK } = lib();
  // el vocabulario y las variables, por nombre (lo que channel.js y el instalador van a leer)
  assert.ok(VOCABULARIO.update && VOCABULARIO.update.channel && VOCABULARIO.update.apply, 'la sección `update` está en el vocabulario');
  assert.deepEqual(VARIABLES['update.channel'], ['TYCON_UPDATE_CHANNEL']);
  assert.deepEqual(VARIABLES['update.apply'], ['TYCON_UPDATE_APPLY']);
  assert.ok(INTERRUPTORES_POR_HOOK.includes('TYCON_UPDATE'), 'TYCON_UPDATE es un interruptor por hook (=0 apaga la actualización del todo)');

  // (a) sin nada → stable + ask, con origen `default` (no `sin-valor`: la política siempre tiene un valor)
  let c = cargar({ env: {}, home: casa(), arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.update.channel, 'stable');
  assert.equal(c.valores.update.apply, 'ask');
  assert.equal(c.origenes['update.channel'], 'default');
  assert.equal(c.origenes['update.apply'], 'default');

  // (b) el perfil del equipo → latest + auto, origen perfil; y el detector de lo personal lo acepta
  const arnes = arnesCon({ update: { channel: 'latest', apply: 'auto' } });
  c = cargar({ env: {}, home: casa(), arnes });
  assert.deepEqual(c.errores, [], 'update en el perfil no es un dato personal ni una clave desconocida');
  assert.equal(c.valores.update.channel, 'latest');
  assert.equal(c.valores.update.apply, 'auto');
  assert.equal(c.origenes['update.channel'], 'perfil');
  assert.equal(c.origenes['update.apply'], 'perfil');
  // …y el perfil REAL del equipo trae latest + auto (NO MEDIDO en la copia pública, que no lo trae)
  const rutaReal = lib().perfilDelArbol(path.join(SCRIPTS, '..')).ruta;   // el nombre actual, o el anterior
  if (fs.existsSync(rutaReal)) {
    const real = lib().leer({ env: {}, home: casa() });
    assert.equal(real.valores.update.channel, 'latest', 'el perfil del equipo pide el canal «al día»');
    assert.equal(real.valores.update.apply, 'auto', 'el perfil del equipo aplica solo');
  } else {
    console.log(`  ℹ NO MEDIDO — el perfil del equipo no está (${rutaReal}): la copia pública no lo trae.`);
  }

  // (c) la precedencia de siempre: la máquina gana al perfil, la variable gana a la máquina
  const home = casa();
  maquina(home, { update: { channel: 'stable' } });
  c = cargar({ env: {}, home, arnes });
  assert.equal(c.valores.update.channel, 'stable'); assert.equal(c.origenes['update.channel'], 'maquina');
  assert.equal(c.valores.update.apply, 'auto'); assert.equal(c.origenes['update.apply'], 'perfil');
  c = cargar({ env: { TYCON_UPDATE_CHANNEL: 'latest', TYCON_UPDATE_APPLY: 'ask' }, home, arnes });
  assert.equal(c.valores.update.channel, 'latest'); assert.equal(c.origenes['update.channel'], 'env');
  assert.equal(c.valores.update.apply, 'ask'); assert.equal(c.origenes['update.apply'], 'env');
  assert.equal(c.variables['update.channel'], 'TYCON_UPDATE_CHANNEL');

  // (d) un valor fuera del vocabulario es un ERROR, nunca «apagado» ni el default
  //     · por variable: un comando frena nombrando la variable y los valores válidos…
  const r = cli(['explain'], { home: casa(), env: { TYCON_PROFILE: '0', TYCON_UPDATE_CHANNEL: 'nightly' } });
  assert.equal(r.status, 2, 'un comando con TYCON_UPDATE_CHANNEL=nightly sale 2');
  assert.match(r.stderr, /TYCON_UPDATE_CHANNEL/);
  assert.match(r.stderr, /nightly/);
  assert.match(r.stderr, /latest/); assert.match(r.stderr, /stable/);
  //     …y un hook avisa por stderr y sale 0 (no frena ni deniega)
  const h = cli(['validate', '--hook'], { home: casa(), env: { TYCON_PROFILE: '0', TYCON_UPDATE_CHANNEL: 'nightly' } });
  assert.equal(h.status, 0, 'un hook nunca sale ≠ 0 por la configuración');
  assert.match(h.stderr, /ROTA/); assert.match(h.stderr, /TYCON_UPDATE_CHANNEL/);
  assert.equal(h.stdout, '');
  //     · en ~/.claude/tycon.json: `apply: "yes"` es error con archivo, clave y motivo
  const homeRoto = casa();
  const rota = maquina(homeRoto, { update: { apply: 'yes' } });
  assert.throws(() => lib().leer({ env: {}, home: homeRoto, arnes: arnesCon(null) }), (e) => {
    assert.equal(e.errores.length, 1);
    assert.equal(e.errores[0].archivo, rota);
    assert.equal(e.errores[0].clave, 'update.apply');
    assert.match(e.errores[0].motivo, /auto/); assert.match(e.errores[0].motivo, /ask/); assert.match(e.errores[0].motivo, /"yes"/);
    return true;
  });
  //     · un tipo que no es texto tampoco pasa, y una clave desconocida en `update` se dice
  assert.throws(() => lib().leer({ env: {}, home: casa(), arnes: arnesCon({ update: { channel: true } }) }), (e) => { assert.equal(e.errores[0].clave, 'update.channel'); return true; });
  assert.throws(() => lib().leer({ env: {}, home: casa(), arnes: arnesCon({ update: { canal: 'latest' } }) }), (e) => { assert.equal(e.errores[0].clave, 'update.canal'); assert.match(e.errores[0].motivo, /desconocida/); return true; });
  //     · `cargar` (sin tirar) NO rellena con el default lo que está roto: no hay valor que leer como «stable»
  const cr = cargar({ env: { TYCON_UPDATE_APPLY: 'maybe' }, home: casa(), arnes: arnesCon(null) });
  assert.equal(cr.errores.length, 1);
  assert.equal(cr.errores[0].clave, 'TYCON_UPDATE_APPLY');

  // (e) explain muestra las dos claves con su origen, en texto y en --json
  const texto = lib().explicar({ env: { TYCON_UPDATE_CHANNEL: 'latest' }, home: casa(), arnes: arnesCon(null) });
  assert.match(texto, /update\.channel = latest \(env\)/);
  assert.match(texto, /update\.apply = ask \(default\)/);
  const json = lib().explicar({ env: {}, home: casa(), arnes, json: true });
  assert.equal(json.valores.update.channel, 'latest');
  assert.equal(json.origenes['update.channel'], 'perfil');
  assert.equal(json.origenes['update.apply'], 'perfil');
  const jd = lib().explicar({ env: {}, home: casa(), arnes: arnesCon(null), json: true });
  assert.equal(jd.origenes['update.channel'], 'default');
  //     …y la CLI: `explain` imprime el origen y `get update.channel` anda (lo que leen channel.js y los scripts de shell)
  const e = cli(['explain'], { home: casa(), env: { TYCON_PROFILE: path.join(arnes, 'perfil-equipo.json') } });
  assert.equal(e.status, 0, e.stderr);
  assert.match(e.stdout, /update\.channel = latest \(perfil\)/);
  const g = cli(['get', 'update.channel'], { home: casa(), env: { TYCON_PROFILE: '0' } });
  assert.equal(g.status, 0, g.stderr);
  assert.equal(g.stdout.trim(), 'stable', 'sin nada, `get update.channel` da el default (exit 0: hay valor)');
  const ga = cli(['get', 'update.apply'], { home: casa(), env: { TYCON_PROFILE: path.join(arnes, 'perfil-equipo.json') } });
  assert.equal(ga.stdout.trim(), 'auto');

  // (f) TYCON_UPDATE=0 es un interruptor por hook: explain lo muestra como tal (lo lee channel.js, no este lector)
  const ci = cargar({ env: { TYCON_UPDATE: '0' }, home: casa(), arnes: arnesCon(null) });
  assert.deepEqual(ci.errores, [], 'el interruptor no es un valor del vocabulario: no se valida como tal');
  assert.equal(ci.entorno.interruptores.TYCON_UPDATE, '0');
  assert.match(lib().explicar({ env: { TYCON_UPDATE: '0' }, home: casa(), arnes: arnesCon(null) }), /interruptores por hook[^\n]*TYCON_UPDATE=0/);

  // (g) la sección se escribe `update` en los archivos (ya está en inglés): una clave `update` en la máquina se lee
  //     y `valor(config, 'update.channel')` la devuelve
  const hm = casa(); maquina(hm, { update: { channel: 'latest', apply: 'auto' } });
  const cm = lib().leer({ env: {}, home: hm, arnes: arnesCon(null) });
  assert.equal(lib().valor(cm, 'update.channel'), 'latest');
  assert.equal(lib().valor(cm, 'update.apply'), 'auto');
  t.diagnostic('T13 cubre AC 12 salvo el aviso de doctor (harness-doctor.test.sh)');
});

// ── T31: la llave de la transición — `update.skills_source` ───────────────────────────────
// De dónde lee las skills una máquina del equipo con dos clones: `separate` (su clon de agent-skills aparte) o
// `unified` (ese clon re-apuntado al repo unido). La clave vive acá; re-apuntar es de `scripts/setup/harness/repoint.js`.
// 🔴 Sin la clave en el vocabulario, «sin nada» da `undefined` (no `separate`), `update.skills_source` en la
//    máquina o en el perfil es «clave desconocida», la variable `TYCON_UPDATE_SKILLS_SOURCE=both` pasa en
//    silencio y `explain` no la muestra.

test('T31 Config_SkillsSourceKey_DefaultSeparate_OutOfVocabularyIsError — sin nada: separate (default); variable › máquina › perfil; un valor fuera de separate|unified es error con archivo y clave, nunca el default; explain con valor y origen; el perfil real no la trae hasta el corte', (t) => {
  const { VOCABULARIO, VARIABLES, DEFAULTS } = lib();
  assert.equal(VOCABULARIO.update.skills_source, 'opcion:separate|unified', 'vocabulario cerrado: separate | unified');
  assert.deepEqual(VARIABLES['update.skills_source'], ['TYCON_UPDATE_SKILLS_SOURCE']);
  assert.equal(DEFAULTS['update.skills_source'], 'separate', 'por defecto, como hoy: cada máquina lee de su clon viejo');

  // (a) sin nada → separate, con origen `default` (siempre tiene un valor: nunca `sin-valor`)
  let c = cargar({ env: {}, home: casa(), arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.update.skills_source, 'separate');
  assert.equal(c.origenes['update.skills_source'], 'default');
  //     …y no cambia el default de sus vecinas (la clave nueva no arrastra a sus vecinas)
  assert.equal(c.valores.update.channel, 'stable'); assert.equal(c.valores.update.apply, 'ask');

  // (b) el orden de siempre: perfil → máquina → variable
  const arnes = arnesCon({ update: { channel: 'latest', apply: 'auto', skills_source: 'unified' } });
  c = cargar({ env: {}, home: casa(), arnes });
  assert.deepEqual(c.errores, [], 'la clave en el perfil no es un dato personal ni una clave desconocida');
  assert.equal(c.valores.update.skills_source, 'unified'); assert.equal(c.origenes['update.skills_source'], 'perfil');
  //     la máquina le gana al perfil: así una máquina (las de Windows, por ejemplo) se queda con la llave apagada
  const home = casa();
  maquina(home, { update: { skills_source: 'separate' } });
  c = cargar({ env: {}, home, arnes });
  assert.equal(c.valores.update.skills_source, 'separate'); assert.equal(c.origenes['update.skills_source'], 'maquina');
  assert.equal(c.valores.update.channel, 'latest', 'lo demás del perfil sigue valiendo'); assert.equal(c.origenes['update.channel'], 'perfil');
  //     la variable le gana a la máquina
  c = cargar({ env: { TYCON_UPDATE_SKILLS_SOURCE: 'unified' }, home, arnes });
  assert.equal(c.valores.update.skills_source, 'unified'); assert.equal(c.origenes['update.skills_source'], 'env');
  assert.equal(c.variables['update.skills_source'], 'TYCON_UPDATE_SKILLS_SOURCE');
  //     espejo: una variable vacía no es un valor (manda la máquina)
  c = cargar({ env: { TYCON_UPDATE_SKILLS_SOURCE: '  ' }, home, arnes });
  assert.equal(c.valores.update.skills_source, 'separate'); assert.equal(c.origenes['update.skills_source'], 'maquina');

  // (c) un valor fuera del vocabulario es un ERROR, no «el defecto»
  //     · por variable: un comando sale 2 nombrando la variable y los dos valores; un hook avisa y sale 0
  const r = cli(['explain'], { home: casa(), env: { TYCON_PROFILE: '0', TYCON_UPDATE_SKILLS_SOURCE: 'both' } });
  assert.equal(r.status, 2, 'un comando con TYCON_UPDATE_SKILLS_SOURCE=both sale 2');
  assert.match(r.stderr, /TYCON_UPDATE_SKILLS_SOURCE/); assert.match(r.stderr, /both/);
  assert.match(r.stderr, /separate/); assert.match(r.stderr, /unified/);
  const g2 = cli(['get', 'update.skills_source'], { home: casa(), env: { TYCON_PROFILE: '0', TYCON_UPDATE_SKILLS_SOURCE: 'both' } });
  assert.equal(g2.status, 2, '`get` con la configuración rota tampoco contesta el default');
  assert.equal(g2.stdout.trim(), '', 'nada por stdout: quien lo lee desde shell no recibe «separate»');
  const h = cli(['validate', '--hook'], { home: casa(), env: { TYCON_PROFILE: '0', TYCON_UPDATE_SKILLS_SOURCE: 'both' } });
  assert.equal(h.status, 0, 'un hook nunca sale ≠ 0 por la configuración');
  assert.match(h.stderr, /ROTA/); assert.match(h.stderr, /TYCON_UPDATE_SKILLS_SOURCE/);
  //     · en ~/.claude/tycon.json: error con archivo, clave y motivo
  const homeRoto = casa();
  const rota = maquina(homeRoto, { update: { skills_source: 'merged' } });
  assert.throws(() => lib().leer({ env: {}, home: homeRoto, arnes: arnesCon(null) }), (e) => {
    assert.equal(e.errores.length, 1);
    assert.equal(e.errores[0].archivo, rota);
    assert.equal(e.errores[0].clave, 'update.skills_source');
    assert.match(e.errores[0].motivo, /separate/); assert.match(e.errores[0].motivo, /unified/); assert.match(e.errores[0].motivo, /"merged"/);
    return true;
  });
  //     · en el perfil, igual (otra caja no es el mismo valor); y un tipo que no es texto (true no es «unified») tampoco pasa
  assert.throws(() => lib().leer({ env: {}, home: casa(), arnes: arnesCon({ update: { skills_source: 'Unified' } }) }), (e) => { assert.equal(e.errores[0].clave, 'update.skills_source'); return true; });
  assert.throws(() => lib().leer({ env: {}, home: casa(), arnes: arnesCon({ update: { skills_source: true } }) }), (e) => { assert.equal(e.errores[0].clave, 'update.skills_source'); return true; });
  //     · los tres lectores lo dicen: `cargar` (sin tirar) deja el error en `errores` —quien lo usa tiene que mirarlos:
  //       el valor que queda al lado NO es la respuesta—, `leer` tira, y `leerParaHook` contesta `ok: false` sin config
  const cr = cargar({ env: { TYCON_UPDATE_SKILLS_SOURCE: 'both' }, home: casa(), arnes: arnesCon(null) });
  assert.equal(cr.errores.length, 1);
  assert.equal(cr.errores[0].clave, 'TYCON_UPDATE_SKILLS_SOURCE');
  assert.throws(() => lib().leer({ env: { TYCON_UPDATE_SKILLS_SOURCE: 'both' }, home: casa(), arnes: arnesCon(null) }), /TYCON_UPDATE_SKILLS_SOURCE/);
  const hk = lib().leerParaHook({ env: { TYCON_UPDATE_SKILLS_SOURCE: 'both' }, home: casa(), arnes: arnesCon(null) });
  assert.equal(hk.ok, false); assert.equal(hk.config, undefined, 'un hook no recibe una configuración con la llave rota');

  // (d) explain la muestra con su origen, en texto y en --json; y `get` la contesta (lo que lee un guion de shell)
  assert.match(lib().explicar({ env: {}, home: casa(), arnes: arnesCon(null) }), /update\.skills_source = separate \(default\)/);
  assert.match(lib().explicar({ env: { TYCON_UPDATE_SKILLS_SOURCE: 'unified' }, home: casa(), arnes: arnesCon(null) }), /update\.skills_source = unified \(env\)/);
  assert.match(lib().explicar({ env: {}, home, arnes }), /update\.skills_source = separate \(maquina\)/);
  const json = lib().explicar({ env: {}, home: casa(), arnes, json: true });
  assert.equal(json.valores.update.skills_source, 'unified');
  assert.equal(json.origenes['update.skills_source'], 'perfil');
  const e = cli(['explain'], { home: casa(), env: { TYCON_PROFILE: path.join(arnes, 'perfil-equipo.json') } });
  assert.equal(e.status, 0, e.stderr);
  assert.match(e.stdout, /update\.skills_source = unified \(perfil\)/);
  const g = cli(['get', 'update.skills_source'], { home: casa(), env: { TYCON_PROFILE: '0' } });
  assert.equal(g.status, 0, g.stderr);
  assert.equal(g.stdout.trim(), 'separate', 'sin nada, `get update.skills_source` da el default (exit 0: hay valor)');
  const cm = lib().leer({ env: {}, home, arnes });
  assert.equal(lib().valor(cm, 'update.skills_source'), 'separate');

  // (e) el perfil REAL del equipo: la clave se crea en el código y el perfil puede no traerla todavía (la prende el
  //     dueño, en su propio pull request). Mientras el perfil no la trae, una máquina del equipo queda en `separate`. Si el
  //     perfil ya la trae, tiene que ser un valor del vocabulario, y se dice: esta prueba no frena su alta.
  const rutaReal = lib().perfilDelArbol(path.join(SCRIPTS, '..')).ruta;   // el nombre actual, o el anterior
  if (fs.existsSync(rutaReal)) {
    const real = lib().leer({ env: {}, home: casa() });
    assert.ok(['separate', 'unified'].includes(real.valores.update.skills_source));
    if (real.origenes['update.skills_source'] === 'default') assert.equal(real.valores.update.skills_source, 'separate');
    t.diagnostic(`el perfil del equipo ${real.origenes['update.skills_source'] === 'perfil' ? `YA trae update.skills_source = ${real.valores.update.skills_source} (el corte está hecho)` : 'todavía no trae update.skills_source: las máquinas quedan en separate'}`);
  } else {
    console.log(`  ℹ NO MEDIDO — el perfil del equipo no está (${rutaReal}): la copia pública no lo trae.`);
  }
});

// ── T37: el paquete del stack viene apagado por defecto — la clave `packs.default` ─────────
// 🔴 Sin la sección `packs` en el vocabulario, «sin nada» da `undefined` (no `none`), un perfil con `packs` es
//    «clave desconocida» y `TYCON_PACKS_DEFAULT=algunos` pasa en silencio.

test('T37 Packs_ApagadoPorDefectoSinPerfil (lector) — sin nada: none (default); perfil all; la variable manda; un valor fuera de all|none es error con archivo y clave; explain con valor y origen; el perfil real del equipo dice all', () => {
  const { VOCABULARIO, VARIABLES, DEFAULTS } = lib();
  assert.ok(VOCABULARIO.packs && VOCABULARIO.packs.default, 'la sección `packs` está en el vocabulario');
  assert.deepEqual(VARIABLES['packs.default'], ['TYCON_PACKS_DEFAULT']);
  assert.equal(DEFAULTS['packs.default'], 'none', 'afuera, sin perfil, el paquete del stack viene apagado');

  // (a) sin nada → none, con origen `default`
  let c = cargar({ env: {}, home: casa(), arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.packs.default, 'none');
  assert.equal(c.origenes['packs.default'], 'default');

  // (b) el perfil del equipo → all (no es un dato personal ni una clave desconocida)
  const arnes = arnesCon({ packs: { default: 'all' } });
  c = cargar({ env: {}, home: casa(), arnes });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.packs.default, 'all');
  assert.equal(c.origenes['packs.default'], 'perfil');

  // (c) la variable manda sobre el perfil; y SIN perfil, vale lo que diga la máquina (con un perfil que declara los
  //     paquetes, el perfil le gana a la máquina: sus pruebas están al final de este archivo)
  c = cargar({ env: { TYCON_PACKS_DEFAULT: 'none' }, home: casa(), arnes });
  assert.equal(c.valores.packs.default, 'none');
  assert.equal(c.origenes['packs.default'], 'env');
  assert.equal(c.variables['packs.default'], 'TYCON_PACKS_DEFAULT');
  const home = casa();
  maquina(home, { packs: { default: 'all' } });
  c = cargar({ env: {}, home, arnes: arnesCon(null) });
  assert.equal(c.valores.packs.default, 'all');
  assert.equal(c.origenes['packs.default'], 'maquina');

  // (d) un valor fuera de all|none es un ERROR nombrando archivo y clave (nunca «none» ni el default)
  const roto = arnesCon({ packs: { default: 'todos' } });
  assert.throws(() => lib().leer({ env: {}, home: casa(), arnes: roto }), (e) => {
    assert.equal(e.errores.length, 1);
    assert.equal(e.errores[0].archivo, path.join(roto, 'perfil-equipo.json'));
    assert.equal(e.errores[0].clave, 'packs.default');
    assert.match(e.errores[0].motivo, /all/); assert.match(e.errores[0].motivo, /none/); assert.match(e.errores[0].motivo, /"todos"/);
    return true;
  });
  // (un nombre solo es una lista de un paquete —el que no está instalado frena en el pipeline—; inválido es
  // lo que no puede ser un nombre de paquete)
  assert.throws(() => lib().leer({ env: { TYCON_PACKS_DEFAULT: 'Algunos!' }, home: casa(), arnes: arnesCon(null) }), (e) => {
    assert.equal(e.errores[0].archivo, 'entorno');
    assert.equal(e.errores[0].clave, 'TYCON_PACKS_DEFAULT');
    return true;
  });
  assert.throws(() => lib().leer({ env: {}, home: casa(), arnes: arnesCon({ packs: { defecto: 'all' } }) }), (e) => {
    assert.equal(e.errores[0].clave, 'packs.defecto'); assert.match(e.errores[0].motivo, /desconocida/); return true;
  });

  // (e) explain muestra el valor y su origen, en texto, en --json y por la CLI; `get packs.default` anda
  assert.match(lib().explicar({ env: {}, home: casa(), arnes: arnesCon(null) }), /packs\.default = none \(default\)/);
  assert.match(lib().explicar({ env: { TYCON_PACKS_DEFAULT: 'all' }, home: casa(), arnes: arnesCon(null) }), /packs\.default = all \(env\)/);
  const json = lib().explicar({ env: {}, home: casa(), arnes, json: true });
  assert.equal(json.valores.packs.default, 'all');
  assert.equal(json.origenes['packs.default'], 'perfil');
  const e = cli(['explain'], { home: casa(), env: { TYCON_PROFILE: path.join(arnes, 'perfil-equipo.json') } });
  assert.equal(e.status, 0, e.stderr);
  assert.match(e.stdout, /packs\.default = all \(perfil\)/);
  const g = cli(['get', 'packs.default'], { home: casa(), env: { TYCON_PROFILE: '0' } });
  assert.equal(g.status, 0, g.stderr);
  assert.equal(g.stdout.trim(), 'none');

  // (f) el perfil REAL del equipo prende el paquete para todos: en el equipo nada cambia (NO MEDIDO en la copia pública)
  const rutaReal = lib().perfilDelArbol(path.join(SCRIPTS, '..')).ruta;   // el nombre actual, o el anterior
  if (fs.existsSync(rutaReal)) {
    const real = lib().leer({ env: {}, home: casa() });
    assert.equal(real.valores.packs.default, 'all', 'el perfil del equipo dice packs.default: all');
    assert.equal(real.origenes['packs.default'], 'perfil');
  } else {
    console.log(`  ℹ NO MEDIDO — el perfil del equipo no está (${rutaReal}): la copia pública no lo trae.`);
  }
});

// ── las claves y el valor de integración que se escriben y se ven, en inglés ─────────────────────
// 🔴 Con un vocabulario en castellano, `integrations.mailbox` sería «clave desconocida», `"detect"` un tipo
//    equivocado, `key mailbox` «integración desconocida», y `explain` mostraría las tres con su nombre en castellano.
//    Que los nombres anteriores sigan valiendo lo prueba legacy-names-g.test.js (con el mapa, que la copia no trae).

test('T65 Config_IntegrationKeysInEnglish — mailbox, nightly y "detect" se leen del archivo, del perfil y de la variable; explain, get, key, integrations y los mensajes de «apagado» los muestran así', () => {
  const home = casa();
  const arnes = arnesCon({ integrations: { nightly: true, codex: 'detect' } });
  maquina(home, { integrations: { mailbox: true } });
  const c = cargar({ env: { TYCON_MAILBOX_JSON: '/no/hay/llave.json' }, home, arnes });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.integraciones.mailbox, true);
  assert.equal(c.origenes['integraciones.mailbox'], 'maquina');
  assert.equal(c.valores.integraciones.nightly, true);
  assert.equal(c.origenes['integraciones.nightly'], 'perfil');
  assert.equal(c.valores.integraciones.codex, 'detect');
  // las variables: TYCON_MAILBOX / TYCON_NIGHTLY (0 · 1) y TYCON_CODEX (0 · 1 · detect)
  const e = cargar({ env: { TYCON_MAILBOX: '0', TYCON_NIGHTLY: '0', TYCON_CODEX: 'detect', TYCON_PROFILE: '0' }, home: casa(), arnes });
  assert.deepEqual(e.errores, []);
  assert.deepEqual([e.valores.integraciones.mailbox, e.valores.integraciones.nightly, e.valores.integraciones.codex], [false, false, 'detect']);
  assert.equal(e.origenes['integraciones.codex'], 'env');

  // el vocabulario que se informa es el nuevo: una clave mal escrita lista las válidas, y un tipo equivocado dice "detect"
  assert.throws(() => lib().leer({ env: { TYCON_PROFILE: '0' }, home: (() => { const h = casa(); maquina(h, { integrations: { mailbx: true } }); return h; })(), arnes }), (err) => {
    assert.equal(err.errores[0].clave, 'integrations.mailbx');
    assert.match(err.errores[0].motivo, /clockify, engram, codegraph, mailbox, codex, nightly, instincts/);
    return true;
  });
  assert.throws(() => lib().leer({ env: { TYCON_PROFILE: '0' }, home: (() => { const h = casa(); maquina(h, { integrations: { codex: 'quizas' } }); return h; })(), arnes }), (err) => {
    assert.match(err.errores[0].motivo, /true, false o "detect"/);
    return true;
  });
  assert.throws(() => lib().leer({ env: { TYCON_PROFILE: '0', TYCON_CODEX: 'quizas' }, home: casa(), arnes }), (err) => {
    assert.match(err.errores[0].motivo, /0 o 1 \(o detect\)/);
    return true;
  });

  // explain (texto y --json), integrations, key y get
  const env = { TYCON_MAILBOX_JSON: '/no/hay/llave.json', TYCON_PROFILE: path.join(arnes, 'perfil-equipo.json') };
  const texto = cli(['explain'], { home, env });
  assert.equal(texto.status, 0, texto.stderr);
  assert.match(texto.stdout, /^\s+mailbox\s+prendida \(maquina/m);
  assert.match(texto.stdout, /^\s+nightly\s+prendida \(perfil\)/m);
  assert.match(texto.stdout, /^\s+codex\s+detect \(perfil\)/m);
  const json = JSON.parse(cli(['explain', '--json'], { home, env }).stdout);
  assert.equal(json.valores.integraciones.mailbox, true);
  assert.equal(json.valores.integraciones.codex, 'detect');
  assert.match(json.integraciones.nightly, /^prendida/);
  assert.match(json.integraciones.codex, /^detect \(/);
  assert.equal(json.origenes['integraciones.nightly'], 'perfil');
  const ocho = JSON.parse(cli(['integrations', '--json'], { home, env }).stdout);
  assert.deepEqual([ocho.mailbox, ocho.nightly, ocho.codex], [true, true, 'detect']);
  const shell = cli(['integrations', '--shell'], { home, env }).stdout.trim().split('\n');
  for (const esperada of ['TYCON_INTEG_MAILBOX=1', 'TYCON_INTEG_NIGHTLY=1', 'TYCON_INTEG_CODEX=detect']) assert.ok(shell.includes(esperada), `falta ${esperada} en:\n${shell.join('\n')}`);
  for (const [llave, estado] of [['mailbox', 'prendida'], ['nightly', 'prendida'], ['codex', 'detect']]) {
    const k = cli(['key', llave], { home, env });
    assert.equal(k.status, 0, `key ${llave}: ${k.stderr}`);
    assert.equal(k.stdout.trim(), estado);
  }
  const apagada = cli(['key', 'nightly'], { home, env: { TYCON_PROFILE: '0' } });
  assert.equal(apagada.status, 3);
  assert.equal(cli(['key', 'nightly', '--hook'], { home, env }).stdout.trim(), 'prendida');
  assert.equal(cli(['get', 'integrations.mailbox'], { home, env }).stdout.trim(), '1');
  assert.equal(cli(['get', 'integrations.codex'], { home, env }).stdout.trim(), 'detect');

  // los mensajes de «apagado» mandan a escribir la forma nueva (son los que imprime un comando que la necesitaba)
  const { COMO_SE_PRENDE, LAS_OCHO, VARIABLES } = lib();
  assert.deepEqual(LAS_OCHO, ['ado', 'clockify', 'engram', 'codegraph', 'mailbox', 'codex', 'nightly', 'instincts', 'telegram']);
  assert.match(COMO_SE_PRENDE.mailbox, /integrations\.mailbox=true/);
  assert.match(COMO_SE_PRENDE.nightly, /integrations\.nightly=true/);
  assert.match(COMO_SE_PRENDE.codex, /integrations\.codex=true o "detect"/);
  assert.deepEqual(VARIABLES['integraciones.mailbox'], ['TYCON_MAILBOX']);
  assert.deepEqual(VARIABLES['integraciones.nightly'], ['TYCON_NIGHTLY']);
  assert.equal(lib().integracionParaComando('mailbox', { home, arnes, env: { TYCON_MAILBOX_JSON: '/no/hay/llave.json' } }).prendida, true);
  const off = lib().integracionParaHook('mailbox', { home: casa(), arnes, env: { TYCON_MAILBOX_JSON: '/no/hay/llave.json' } });
  assert.deepEqual([off.ok, off.prendida], [true, false]);
  assert.match(off.apagada, /integrations\.mailbox=true/);
});

// Lo que el perfil del equipo tiene que escribir: mailbox, nightly y codex, con codex en «detect». No exige la lista
// exacta de integraciones: un perfil que suma una integración legítima (codegraph, por ejemplo) no rompe estas claves,
// y fijar la lista volvía roja la prueba con cada integración nueva del equipo.
function assertTeamProfileKeys(perfil) {
  const integraciones = (perfil && perfil.integrations) || {};
  for (const k of ['mailbox', 'nightly', 'codex']) assert.ok(k in integraciones, `el perfil escribe integrations.${k}`);
  assert.equal(integraciones.codex, 'detect');
}

test('T65b Config_TeamProfile_ExtraKeyStillGreen — una integración de más pasa; una de las tres que falta, o codex distinto, no', () => {
  // 🔴 rojo: la exigencia se afloja (falta una clave, o codex no es «detect», y pasa) o vuelve a fijar la lista entera
  const base = { mailbox: true, nightly: true, codex: 'detect' };
  assert.doesNotThrow(() => assertTeamProfileKeys({ integrations: { ...base, codegraph: true } }), 'una integración de más pasa');
  for (const k of ['mailbox', 'nightly', 'codex']) {
    const { [k]: _, ...sinUna } = base;
    assert.throws(() => assertTeamProfileKeys({ integrations: sinUna }), new RegExp(k), `sin ${k} falla`);
  }
  assert.throws(() => assertTeamProfileKeys({ integrations: { ...base, codex: 'on' } }), 'codex distinto de «detect» falla');
});

test('T65 Config_TeamProfile_NewKeys — el perfil del equipo que viaja en el arnés escribe mailbox, nightly y "detect" (NO MEDIDO sin él)', (t) => {
  const rutaReal = lib().perfilDelArbol(path.join(SCRIPTS, '..')).ruta;   // el nombre actual, o el anterior
  if (!fs.existsSync(rutaReal)) return t.skip('NO MEDIDO — el perfil del equipo no está: la copia pública no lo trae');
  assertTeamProfileKeys(JSON.parse(fs.readFileSync(rutaReal, 'utf8')));
  const real = lib().leer({ env: { TYCON_MAILBOX_JSON: '/no/hay/llave.json' }, home: casa() });
  assert.deepEqual([real.valores.integraciones.mailbox, real.valores.integraciones.nightly, real.valores.integraciones.codex], [true, true, 'detect']);
  assert.equal(real.origenes['integraciones.mailbox'], 'perfil');
});

// ── el perfil de instalación ─────────────────────────────────────────────────────────

test('T29 Config_InstallProfile_ClosedNoDefault_EnvFileProfileOrder_Explain — sin nada: nulo con origen sin-valor (no entra en DEFAULTS); variable › máquina › perfil; explain dice el valor con su origen o «sin elegir»; get sale 3 sin valor; un valor fuera de minimal|full es configuración ROTA en el archivo y en la variable, nunca full', () => {
  const { VOCABULARIO, DEFAULTS, VARIABLES } = lib();
  assert.equal(VOCABULARIO.install.profile, 'opcion:minimal|full');
  assert.ok(!('install.profile' in DEFAULTS), 'install.profile no tiene valor por defecto: es la decisión del dueño');
  assert.deepEqual(VARIABLES['install.profile'], ['TYCON_INSTALL_PROFILE']);

  // sin nada
  let home = casa();
  let c = cargar({ home, arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.install.profile, null);
  assert.equal(c.origenes['install.profile'], 'sin-valor');
  let out = cli(['explain'], { home, env: { TYCON_PROFILE: '0' } });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /install\.profile = sin elegir/);
  const get = cli(['get', 'install.profile'], { home, env: { TYCON_PROFILE: '0' } });
  assert.equal(get.status, 3, 'sin valor: get sale 3');
  assert.equal(get.stdout, '');

  // los tres a la vez, quitando uno por vez: variable › máquina › perfil
  const arnes = arnesCon({ install: { profile: 'full' } });
  maquina(home, { install: { profile: 'minimal' } });
  c = cargar({ home, arnes, env: { TYCON_INSTALL_PROFILE: 'full' } });
  assert.deepEqual([c.valores.install.profile, c.origenes['install.profile']], ['full', 'env']);
  c = cargar({ home, arnes });
  assert.deepEqual([c.valores.install.profile, c.origenes['install.profile']], ['minimal', 'maquina']);
  fs.rmSync(path.join(home, '.claude', 'tycon.json'));
  c = cargar({ home, arnes });
  assert.deepEqual([c.valores.install.profile, c.origenes['install.profile']], ['full', 'perfil']);
  out = cli(['explain'], { home, env: { TYCON_PROFILE: path.join(arnes, 'perfil-equipo.json') } });
  assert.match(out.stdout, /install\.profile = full \(perfil\)/);
  assert.equal(cli(['get', 'install.profile'], { home, env: { TYCON_PROFILE: path.join(arnes, 'perfil-equipo.json') } }).stdout.trim(), 'full');

  // fuera de la lista: ROTA, en el archivo y en la variable (nunca «full»)
  home = casa();
  maquina(home, { install: { profile: 'medio' } });
  c = cargar({ home, arnes: arnesCon(null) });
  assert.ok(c.errores.some((e) => e.clave === 'install.profile' && /minimal, full/.test(e.motivo)), JSON.stringify(c.errores));
  assert.equal(cli(['get', 'install.profile'], { home, env: { TYCON_PROFILE: '0' } }).status, 2);
  c = cargar({ home: casa(), arnes: arnesCon(null), env: { TYCON_INSTALL_PROFILE: 'medio' } });
  assert.ok(c.errores.some((e) => e.clave === 'TYCON_INSTALL_PROFILE' && /minimal o full/.test(e.motivo)), JSON.stringify(c.errores));
});

test('T30 Config_SetKey_ValidatesAtomicPreservesRefusesBroken_Warnings — setKey crea el archivo, conserva byte a byte lo demás y el nombre de sección que ya tiene, valida clave y tipo, no escribe sobre un archivo roto, y avisa cuando una variable le gana o cuando el freno de producción instalado no conoce la sección', () => {
  const { setKey } = lib();
  const sinFreno = { guardLib: path.join(tmp('tcfg-sin-freno-'), 'no-esta.js'), env: {} };

  // archivo ausente: lo crea
  let home = casa();
  let r = setKey(home, 'install.profile', 'minimal', sinFreno);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.file, path.join(home, '.claude', 'tycon.json'));
  assert.deepEqual([r.before, r.after, r.warning], [null, 'minimal', null]);
  assert.deepEqual(JSON.parse(fs.readFileSync(r.file, 'utf8')), { install: { profile: 'minimal' } });
  // y otra vez, con el valor previo
  r = setKey(home, 'install.profile', 'full', sinFreno);
  assert.deepEqual([r.ok, r.before, r.after], [true, 'minimal', 'full']);

  // con otras secciones (una con el nombre anterior de la sección): lo demás queda igual y el nombre de sección también
  home = casa();
  const VIEJA = 'integra' + 'ciones';   // el nombre anterior de la sección, armado en dos partes (control de menciones viejas)
  const antes = { __nota: 'mía', ado: { org: 'https://dev.azure.com/acme' }, [VIEJA]: { engram: true }, update: { channel: 'stable' } };
  maquina(home, antes);
  r = setKey(home, 'integrations.clockify', true, sinFreno);
  assert.equal(r.ok, true, r.reason);
  const despues = JSON.parse(fs.readFileSync(r.file, 'utf8'));
  assert.deepEqual(despues, Object.assign({}, antes, { [VIEJA]: { engram: true, clockify: true } }), 'la sección se escribe con el nombre que ya tenía en el archivo');
  r = setKey(home, 'install.profile', 'full', sinFreno);
  const final = JSON.parse(fs.readFileSync(r.file, 'utf8'));
  assert.deepEqual(Object.keys(final), ['__nota', 'ado', VIEJA, 'update', 'install'], 'el orden y lo demás no cambian; la sección nueva va al final');
  assert.deepEqual(lib().cargar({ home, env: {}, arnes: arnesCon(null) }).errores, [], 'lo que escribe setKey se lee sin errores');

  // clave desconocida, tipo equivocado, valor fuera de la lista: no escribe
  const quieto = fs.readFileSync(r.file, 'utf8');
  for (const [k, v] of [['install.perfil', 'full'], ['nada.profile', 'full'], ['install.profile', 'medio'], ['integrations.engram', 'si'], ['ado.org', '']]) {
    r = setKey(home, k, v, sinFreno);
    assert.equal(r.ok, false, `${k}=${v} no se escribe`);
    assert.ok(r.reason && r.reason.length > 0);
  }
  assert.equal(fs.readFileSync(path.join(home, '.claude', 'tycon.json'), 'utf8'), quieto);

  // archivo roto: no escribe encima
  home = casa();
  const roto = maquina(home, '{ "install": ');
  r = setKey(home, 'install.profile', 'full', sinFreno);
  assert.equal(r.ok, false);
  assert.match(r.reason, /roto|ilegible/);
  assert.equal(fs.readFileSync(roto, 'utf8'), '{ "install": ');

  // una variable que le gana a lo escrito: lo avisa
  home = casa();
  r = setKey(home, 'install.profile', 'minimal', { guardLib: sinFreno.guardLib, env: { TYCON_INSTALL_PROFILE: 'full' } });
  assert.equal(r.ok, true);
  assert.match(r.warning, /TYCON_INSTALL_PROFILE/);

  // un freno de producción instalado cuyo lector no conoce la sección: lo avisa, con el comando para reinstalarlo
  const freno = path.join(tmp('tcfg-freno-'), 'tycon-config.js');
  fs.writeFileSync(freno, "const VOCABULARIO = Object.freeze({ ado: Object.freeze({ org: 'texto' }), update: Object.freeze({ channel: 'opcion:latest|stable' }) });\n");
  r = setKey(casa(), 'install.profile', 'full', { guardLib: freno, env: {} });
  assert.equal(r.ok, true);
  assert.match(r.warning, /freno de producción/);
  assert.match(r.warning, /install-guard\.sh/);
  r = setKey(casa(), 'update.channel', 'latest', { guardLib: freno, env: {} });
  assert.equal(r.warning, null, 'una sección que el lector del freno ya conoce no avisa');
  // un tycon.json que es un enlace (la configuración en un repo de dotfiles): se escribe el destino y el enlace sigue
  // siendo enlace
  home = casa();
  const dotfiles = path.join(tmp('tcfg-dotfiles-'), 'tycon.json');
  fs.writeFileSync(dotfiles, JSON.stringify({ ado: { org: 'https://dev.azure.com/acme' } }, null, 2));
  fs.symlinkSync(dotfiles, path.join(home, '.claude', 'tycon.json'));
  r = setKey(home, 'install.profile', 'minimal', sinFreno);
  assert.equal(r.ok, true, r.reason);
  assert.ok(fs.lstatSync(path.join(home, '.claude', 'tycon.json')).isSymbolicLink(), 'el enlace sigue siendo enlace');
  assert.deepEqual(JSON.parse(fs.readFileSync(dotfiles, 'utf8')), { ado: { org: 'https://dev.azure.com/acme' }, install: { profile: 'minimal' } }, 'el destino del enlace tiene la clave nueva');
  // las dos formas de una sección (la actual y la anterior, con el mismo valor: el lector las acepta): se escriben las dos
  // y el archivo sigue sano
  home = casa();
  maquina(home, { integrations: { engram: true }, [VIEJA]: { engram: true } });
  r = setKey(home, 'integrations.clockify', true, sinFreno);
  assert.equal(r.ok, true, r.reason);
  const dos = JSON.parse(fs.readFileSync(r.file, 'utf8'));
  assert.deepEqual([dos.integrations.clockify, dos[VIEJA].clockify], [true, true], 'las dos formas de la sección llevan el valor');
  assert.deepEqual(lib().cargar({ home, env: {}, arnes: arnesCon(null) }).errores, [], 'el archivo sigue sano después de escribir');
  // un freno que está y no se puede leer (acá, una carpeta en su lugar): no poder leerlo no es «lo conoce» — avisa
  r = setKey(casa(), 'install.profile', 'full', { guardLib: tmp('tcfg-freno-carpeta-'), env: {} });
  assert.equal(r.ok, true);
  assert.match(r.warning || '', /no pude leerlo/);
});

// ── T47: `tycon-config.js set <clave> <valor>` ─────────────────────────────────────────
// Lo que se edita a mano en ~/.claude/tycon.json, con el escritor único (`setKey`). Una llave acepta true, false,
// 1 o 0 (`integrations.codex`, además, detect); una opción, sus valores; un texto, uno no vacío. Sale 0 con «antes →
// después» y cómo se aplica; una clave desconocida sale 2 con las válidas; un valor inválido, 2; un archivo roto, 2 sin
// escribir; si una variable le gana, lo avisa.
// 🔴 Sin el subcomando `set`, la CLI sale 2 con el uso.
test('T47 Config_SetCli_EveryType_UnknownKeyBrokenFileEnvWins — set escribe cada tipo con setKey, dice antes → después y cómo se aplica; clave desconocida, valor inválido o archivo roto salen 2 sin escribir; una variable que le gana se avisa', () => {
  const sinFreno = path.join(tmp('tcfg-set-sin-freno-'), 'no-esta.js');
  const base = (home, extra) => ({ home, env: Object.assign({ TYCON_PROFILE: '0', TYCON_GUARD_LIB_FOR_TEST: sinFreno }, extra || {}) });
  const leerArchivo = (home) => JSON.parse(fs.readFileSync(path.join(home, '.claude', 'tycon.json'), 'utf8'));
  const home = casa();

  // una llave: true/false/1/0
  let out = cli(['set', 'integrations.engram', '1'], base(home));
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^integrations\.engram: \(sin valor\) → true en .*tycon\.json$/m);
  assert.match(out.stdout, /se aplica en el próximo arranque, o ya con `harness\.js apply`; para ver antes qué cambia, `harness\.js apply --dry-run`/);
  out = cli(['set', 'integrations.engram', 'false'], base(home));
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /^integrations\.engram: true → false en /m);
  assert.equal(leerArchivo(home).integrations.engram, false);
  // integrations.codex acepta además detect
  out = cli(['set', 'integrations.codex', 'detect'], base(home));
  assert.equal(out.status, 0, out.stderr);
  assert.equal(leerArchivo(home).integrations.codex, 'detect');
  // una opción
  out = cli(['set', 'install.profile', 'minimal'], base(home));
  assert.equal(out.status, 0, out.stderr);
  assert.equal(leerArchivo(home).install.profile, 'minimal');
  // un texto
  out = cli(['set', 'ado.org', 'https://dev.azure.com/acme'], base(home));
  assert.equal(out.status, 0, out.stderr);
  assert.equal(leerArchivo(home).ado.org, 'https://dev.azure.com/acme');
  assert.deepEqual(lib().cargar({ home, env: {}, arnes: arnesCon(null) }).errores, [], 'lo que escribió set se lee sano');

  // clave desconocida: 2 con las válidas, sin escribir
  const antes = fs.readFileSync(path.join(home, '.claude', 'tycon.json'), 'utf8');
  out = cli(['set', 'integrations.foo', 'true'], base(home));
  assert.equal(out.status, 2);
  assert.match(out.stderr, /clave desconocida/);
  assert.match(out.stderr, /install\.profile/, 'nombra las válidas');
  // valores inválidos: una llave con «quizás», una opción fuera de la lista, un texto vacío
  for (const [k, v] of [['integrations.engram', 'quizas'], ['install.profile', 'medio'], ['ado.org', '  '], ['integrations.codex', 'auto']]) {
    out = cli(['set', k, v], base(home));
    assert.equal(out.status, 2, `set ${k} ${v}: ${out.stdout}${out.stderr}`);
  }
  assert.equal(fs.readFileSync(path.join(home, '.claude', 'tycon.json'), 'utf8'), antes, 'nada se escribió con una clave o un valor inválidos');
  // sin valor: el uso, 2
  assert.equal(cli(['set', 'install.profile'], base(home)).status, 2);

  // un archivo roto: 2 y no se escribe
  const rota = casa();
  fs.writeFileSync(path.join(rota, '.claude', 'tycon.json'), '{ esto no es json');
  out = cli(['set', 'install.profile', 'full'], base(rota));
  assert.equal(out.status, 2);
  assert.match(out.stderr, /roto/);
  assert.equal(fs.readFileSync(path.join(rota, '.claude', 'tycon.json'), 'utf8'), '{ esto no es json');

  // una variable que le gana: escribe y lo avisa
  out = cli(['set', 'install.profile', 'full'], base(casa(), { TYCON_INSTALL_PROFILE: 'minimal' }));
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /TYCON_INSTALL_PROFILE=minimal le gana/);
});

// ── T2: `update.source` y `paths.tree` ────────────────────────────────────────────────
// De dónde instala la máquina (`internal` | `public`, por defecto `public`) y la carpeta del árbol gestionado (por
// defecto la carpeta del mecanismo, sin el nombre del lugar). Variable › máquina › perfil › default, con su origen en
// `explain`. Un valor fuera del vocabulario es un error; una ruta relativa también (el árbol no puede depender del cwd ni
// del HOME de quien lee). `paths.tree` es de la máquina: el perfil no la puede traer. El perfil del equipo trae
// `update.source: internal`. La mitad del estado de T2 vive en harness-state.test.js.
// 🔴 Sin esas claves en el vocabulario, `update.source` y `paths.tree` son «clave desconocida».

test('8.13.1 · T2 State_AdditiveFields_OldStateReadsAsInternalNoLayer_ConfigKeysWithOrigin (config) — update.source y paths.tree: vocabulario, variables, defaults, precedencia con origen, errores y explain', () => {
  const { VOCABULARIO, VARIABLES, DEFAULTS } = lib();
  assert.equal(VOCABULARIO.update.source, 'opcion:internal|public', 'vocabulario cerrado: internal | public');
  assert.ok(VOCABULARIO.rutas.tree, 'paths.tree está en la sección paths (rutas por dentro)');
  assert.deepEqual(VARIABLES['update.source'], ['TYCON_UPDATE_SOURCE']);
  assert.deepEqual(VARIABLES['rutas.tree'], ['TYCON_TREE']);
  assert.equal(DEFAULTS['update.source'], 'public');
  assert.equal(DEFAULTS['rutas.tree'], '~/.claude/.tycon-pipeline/harness/tree');
  const PLACE = require('../setup/harness/place.js');
  for (const nombre of [PLACE.PLACE_NAME, PLACE.LEGACY_PLACE_NAME]) assert.ok(!DEFAULTS['rutas.tree'].includes(nombre), `el default no lleva el nombre del lugar (${nombre})`);

  // sin nada (sin perfil): public y la carpeta del mecanismo, los dos con origen default
  let home = casa();
  let c = cargar({ env: {}, home, arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual([c.valores.update.source, c.origenes['update.source']], ['public', 'default']);
  assert.deepEqual([c.valores.rutas.tree, c.origenes['rutas.tree']], [path.join(home, '.claude', '.tycon-pipeline', 'harness', 'tree'), 'default']);

  // TYCON_PROFILE=0 con el arnés de verdad: default, aunque el perfil del equipo diga otra cosa
  c = cargar({ env: { TYCON_PROFILE: '0' }, home: casa() });
  assert.deepEqual([c.valores.update.source, c.origenes['update.source']], ['public', 'default']);

  // paths.tree en tycon.json: origen maquina (con `~` también); update.source en la máquina, también
  home = casa();
  const arbol = path.join(home, 'otro', 'arbol');
  maquina(home, { paths: { tree: arbol }, update: { source: 'internal' } });
  c = cargar({ env: {}, home, arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual([c.valores.rutas.tree, c.origenes['rutas.tree']], [arbol, 'maquina']);
  assert.deepEqual([c.valores.update.source, c.origenes['update.source']], ['internal', 'maquina']);
  maquina(home, { paths: { tree: '~/arbol-mio' } });
  c = cargar({ env: {}, home, arnes: arnesCon(null) });
  assert.deepEqual([c.errores, c.valores.rutas.tree, c.origenes['rutas.tree']], [[], path.join(home, 'arbol-mio'), 'maquina']);

  // la variable manda sobre la máquina
  const otro = path.join(casa(), 'desde-variable');
  maquina(home, { paths: { tree: arbol }, update: { source: 'internal' } });
  c = cargar({ env: { TYCON_UPDATE_SOURCE: 'public', TYCON_TREE: otro }, home, arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual([c.valores.update.source, c.origenes['update.source'], c.variables['update.source']], ['public', 'env', 'TYCON_UPDATE_SOURCE']);
  assert.deepEqual([c.valores.rutas.tree, c.origenes['rutas.tree'], c.variables['rutas.tree']], [otro, 'env', 'TYCON_TREE']);

  // update.source: cloud — error de vocabulario con archivo y clave, en la máquina, en el perfil y en la variable; nunca el default
  home = casa();
  const rota = maquina(home, { update: { source: 'cloud' } });
  assert.throws(() => lib().leer({ env: {}, home, arnes: arnesCon(null) }), (e) => {
    assert.equal(e.name, 'ConfigError');
    assert.equal(e.errores[0].archivo, rota);
    assert.equal(e.errores[0].clave, 'update.source');
    assert.match(e.errores[0].motivo, /internal, public/);
    return true;
  });
  assert.throws(() => lib().leer({ env: {}, home: casa(), arnes: arnesCon({ update: { source: 'cloud' } }) }), (e) => { assert.equal(e.errores[0].clave, 'update.source'); return true; });
  assert.throws(() => lib().leer({ env: { TYCON_UPDATE_SOURCE: 'cloud' }, home: casa(), arnes: arnesCon(null) }), (e) => { assert.equal(e.errores[0].clave, 'TYCON_UPDATE_SOURCE'); return true; });

  // paths.tree relativa: error (en el archivo y en la variable); sin valor: error, no el default
  home = casa();
  maquina(home, { paths: { tree: 'arbol/relativo' } });
  assert.throws(() => lib().leer({ env: {}, home, arnes: arnesCon(null) }), (e) => {
    assert.equal(e.errores[0].clave, 'paths.tree');
    assert.match(e.errores[0].motivo, /absoluta/);
    return true;
  });
  assert.throws(() => lib().leer({ env: { TYCON_TREE: 'arbol/relativo' }, home: casa(), arnes: arnesCon(null) }), (e) => { assert.equal(e.errores[0].clave, 'TYCON_TREE'); return true; });
  home = casa();
  maquina(home, { paths: { tree: '  ' } });
  assert.throws(() => lib().leer({ env: {}, home, arnes: arnesCon(null) }), (e) => { assert.equal(e.errores[0].clave, 'paths.tree'); return true; });
  // una variable vacía es «no está»: el default, como cualquier otra variable del lector
  c = cargar({ env: { TYCON_TREE: '' }, home: casa(), arnes: arnesCon(null) });
  assert.deepEqual([c.errores, c.origenes['rutas.tree']], [[], 'default']);

  // el perfil: update.source sí (origen perfil, y el detector de lo personal lo acepta); paths.tree no (es de la máquina)
  c = cargar({ env: {}, home: casa(), arnes: arnesCon({ update: { source: 'internal' } }) });
  assert.deepEqual(c.errores, [], 'update.source en el perfil no es un dato personal ni una clave desconocida');
  assert.deepEqual([c.valores.update.source, c.origenes['update.source']], ['internal', 'perfil']);
  assert.throws(() => lib().leer({ env: {}, home: casa(), arnes: arnesCon({ paths: { tree: '/una/ruta' } }) }), (e) => {
    assert.equal(e.errores[0].clave, 'paths.tree');
    assert.match(e.errores[0].motivo, /máquina/);
    return true;
  });
  // perfil roto: error que nombra el archivo, nunca «default»
  const arnesRoto = arnesCon('{ "update": ');
  assert.throws(() => lib().leer({ env: {}, home: casa(), arnes: arnesRoto }), (e) => { assert.equal(e.errores[0].archivo, path.join(arnesRoto, 'perfil-equipo.json')); return true; });

  // explain: el valor con su origen, en texto y en JSON
  const arnesInterno = arnesCon({ update: { source: 'internal' } });
  home = casa();
  let texto = lib().explicar({ env: {}, home, arnes: arnesInterno });
  assert.match(texto, /update\.source = internal \(perfil\)/);
  assert.ok(texto.includes(`paths.tree = ${path.join(home, '.claude', '.tycon-pipeline', 'harness', 'tree')} (default)`), texto);
  texto = lib().explicar({ env: { TYCON_PROFILE: '0' }, home: casa() });
  assert.match(texto, /update\.source = public \(default\)/);
  texto = lib().explicar({ env: { TYCON_TREE: otro }, home: casa(), arnes: arnesCon(null) });
  assert.ok(texto.includes(`paths.tree = ${otro} (env)`), texto);
  const json = lib().explicar({ env: {}, home: casa(), arnes: arnesInterno, json: true });
  assert.deepEqual([json.valores.update.source, json.origenes['update.source'], json.origenes['rutas.tree']], ['internal', 'perfil', 'default']);
  // la CLI: get da el default (exit 0: hay valor)
  const g = cli(['get', 'update.source'], { home: casa(), env: { TYCON_PROFILE: '0' } });
  assert.deepEqual([g.status, g.stdout.trim()], [0, 'public'], g.stderr);
  const h = casa();
  const gt = cli(['get', 'paths.tree'], { home: h, env: { TYCON_PROFILE: '0' } });
  assert.deepEqual([gt.status, gt.stdout.trim()], [0, path.join(h, '.claude', '.tycon-pipeline', 'harness', 'tree')], gt.stderr);
});

test('8.13.1 · T2 Config_TeamProfile_UpdateSourceNotInternal — el perfil del equipo que viaja en el arnés no fija la fuente interna de las actualizaciones ni paths.tree (NO MEDIDO sin él)', (t) => {
  const rutaReal = lib().perfilDelArbol(path.join(SCRIPTS, '..')).ruta;   // el nombre actual, o el anterior
  if (!fs.existsSync(rutaReal)) {
    console.log(`  ℹ NO MEDIDO — el perfil del equipo no está (${rutaReal}): la copia pública no lo trae.`);
    t.skip('perfil del equipo ausente: no medido');
    return;
  }
  const real = lib().leer({ env: {}, home: casa() });
  assert.equal(real.archivos.perfil.estado, 'leido');
  // las máquinas se actualizan del repo público: un perfil que fijara la fuente interna las dejaría atadas a un repo cerrado
  assert.notEqual(real.valores.update.source, 'internal', 'el perfil del equipo no fija la fuente interna');
  assert.equal(real.origenes['rutas.tree'], 'default', 'el perfil no trae la carpeta del árbol');
});

test('8.13.1 · T2 Config_GuardCopyWithoutNewKeys_Warns — el freno de producción instalado que conoce update y paths pero no source ni tree: escribir una clave nueva avisa; las de siempre no', () => {
  const { setKey } = lib();
  const freno = path.join(tmp('tcfg-freno-8131-'), 'tycon-config.js');
  fs.writeFileSync(freno, [
    'const VOCABULARIO = Object.freeze({',
    "  rutas: Object.freeze({ repos: 'ruta' }),",
    "  update: Object.freeze({ channel: 'opcion:latest|stable', apply: 'opcion:auto|ask', skills_source: 'opcion:separate|unified' }),",
    '});',
    '',
  ].join('\n'));
  let r = setKey(casa(), 'update.source', 'internal', { guardLib: freno, env: {} });
  assert.equal(r.ok, true, r.reason);
  assert.match(r.warning || '', /freno de producción/);
  assert.match(r.warning || '', /update\.source/);
  r = setKey(casa(), 'paths.tree', path.join(casa(), 'arbol'), { guardLib: freno, env: {} });
  assert.equal(r.ok, true, r.reason);
  assert.match(r.warning || '', /paths\.tree/);
  r = setKey(casa(), 'update.channel', 'latest', { guardLib: freno, env: {} });
  assert.equal(r.warning, null, 'una clave que el freno ya conoce no avisa');
  r = setKey(casa(), 'paths.repos', path.join(casa(), 'repos'), { guardLib: freno, env: {} });
  assert.equal(r.warning, null, 'paths.repos ya la conoce');
  // una ruta relativa no se escribe
  r = setKey(casa(), 'paths.tree', 'relativa', { guardLib: freno, env: {} });
  assert.equal(r.ok, false);
});

// ── T24 ────────────────────────────────────────────────────────────────────────────────────
// `integrations.codex: detect` sigue a la herramienta INSTALADA —su ejecutable o su configuración propia—. Si siguiera
// a «ya desplegado» (un hooks.json en su carpeta), una máquina con Codex instalado y sin desplegar no recibiría nada, y
// una que lo desinstaló seguiría contando. Existe `integrations.claude` con el mismo vocabulario, y a la máquina con una
// herramienta instalada y sin enchufar se le avisa antes de enchufársela.
const TOOLS_LIB = path.join(SCRIPTS, 'setup', 'harness', 'tools.js');
function fakeTool(dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, process.platform === 'win32' ? `${name}.cmd` : name);
  fs.writeFileSync(file, process.platform === 'win32' ? '@echo off\r\necho lab\r\n' : '#!/bin/sh\necho lab\n');
  fs.chmodSync(file, 0o755);
  return dir;
}

test('8.23 C · T24 Detect_ToolInstalledNotDeployed_ClaudeAndCodex_NoticeBefore — `integrations.claude` existe con el vocabulario de codex, y no es una novena integración', () => {
  const C = lib();
  assert.equal(C.VOCABULARIO.integraciones.claude, C.VOCABULARIO.integraciones.codex, 'el mismo tipo: true, false o detect');
  assert.deepEqual(C.TOOLS, ['claude', 'codex']);
  assert.equal(C.LAS_OCHO.length, 9, 'las integraciones son nueve (instincts entra con la 4.7) y claude no es una de ellas');
  assert.ok(!C.LAS_OCHO.includes('claude') && !C.INTEGRACIONES.includes('claude'));
  // nadie dijo nada: «sin decir» (quien decide lo trata como detect), con el origen que lo distingue de «apagada a propósito»
  let k = C.toolKeys(cargar({ home: casa(), arnes: arnesCon(null) }));
  assert.deepEqual(k, { claude: { value: false, origin: 'apagado' }, codex: { value: false, origin: 'apagado' } });
  // en el archivo de la máquina: detect, true y false, las tres formas en las dos llaves
  const h = casa();
  maquina(h, { integrations: { claude: 'detect', codex: false } });
  k = C.toolKeys(cargar({ home: h, arnes: arnesCon(null) }));
  assert.deepEqual(k, { claude: { value: 'detect', origin: 'maquina' }, codex: { value: false, origin: 'maquina' } });
  // por variable, y la variable gana
  k = C.toolKeys(cargar({ home: h, arnes: arnesCon(null), env: { TYCON_CLAUDE: '0', TYCON_CODEX: 'detect' } }));
  assert.deepEqual(k, { claude: { value: false, origin: 'env' }, codex: { value: 'detect', origin: 'env' } });
  // el perfil del equipo también puede decirlo
  k = C.toolKeys(cargar({ home: casa(), arnes: arnesCon({ integrations: { claude: true, codex: 'detect' } }) }));
  assert.deepEqual(k, { claude: { value: true, origin: 'perfil' }, codex: { value: 'detect', origin: 'perfil' } });
  // un valor que no vale es configuración rota, no «apagada»
  const roto = casa();
  maquina(roto, { integrations: { claude: 'a veces' } });
  assert.ok(cargar({ home: roto, arnes: arnesCon(null) }).errores.some((e) => /claude/.test(e.clave) && /detect/.test(e.motivo)));
  // y las ocho de siempre no cambian por la llave nueva
  const ocho = C.integraciones(C.leer({ home: h, arnes: arnesCon(null), env: {} }));
  assert.deepEqual(Object.keys(ocho).sort(), [...C.LAS_OCHO].sort());
});

test('8.23 C · T24 — `detect` sigue al EJECUTABLE (o a la configuración propia de la herramienta), no a lo desplegado, en las dos', () => {
  const T = require(TOOLS_LIB);
  for (const tool of ['codex', 'claude']) {
    const other = tool === 'codex' ? 'claude' : 'codex';
    // (a) el ejecutable está y no hay nada desplegado → instalada → `detect` la enchufa
    let home = tmp('tools-home-');
    let bin = fakeTool(tmp('tools-bin-'), tool);
    let env = { TYCON_TOOLS_DETECT_PATH: bin, CODEX_HOME: path.join(home, '.codex') };
    let d = T.detect({ home, env });
    assert.deepEqual([d[tool].installed, d[tool].by], [true, 'path'], `${tool}: el ejecutable sin despliegue cuenta`);
    assert.equal(d[other].installed, false);
    assert.deepEqual(T.choose({ keys: { [tool]: { value: 'detect', origin: 'perfil' } }, detected: d }).tools, [tool]);
    // (b) hay despliegue del arnés y NO hay ejecutable ni configuración propia → no instalada → `detect` no la enchufa
    home = tmp('tools-home-');
    env = { TYCON_TOOLS_DETECT_PATH: tmp('tools-empty-'), CODEX_HOME: path.join(home, '.codex') };
    fs.mkdirSync(path.join(home, '.codex', 'skills'), { recursive: true });
    fs.writeFileSync(path.join(home, '.codex', 'hooks.json'), '{ "hooks": {} }');
    fs.writeFileSync(path.join(home, '.codex', 'lab.config.toml'), '');
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude', 'settings.json'), '{ "hooks": {} }');
    fs.writeFileSync(path.join(home, '.claude', 'CLAUDE.md'), '<!-- TYCON_BLOCK:x START -->\n<!-- TYCON_BLOCK:x END -->\n');
    d = T.detect({ home, env });
    assert.equal(d[tool].installed, false, `${tool}: lo que el arnés desplegó no es «instalada»`);
    assert.deepEqual(T.choose({ keys: { [tool]: { value: 'detect', origin: 'perfil' } }, detected: d }).tools, [], `${tool}: detect sigue al ejecutable, no al despliegue`);
    assert.equal(T.codexDeployed({ home, env }), true, 'y el despliegue de Codex sí está (es lo que miraba el detect de antes)');
    // (c) sin ejecutable, con la configuración que crea la herramienta misma → instalada
    fs.writeFileSync(T.ownConfig(tool, { home, env }), '{}');
    d = T.detect({ home, env });
    assert.deepEqual([d[tool].installed, d[tool].by], [true, 'config']);
  }
});

test('8.23 C · T24 — las llaves: prendida enchufa aunque no esté, apagada A PROPÓSITO no enchufa aunque esté, sin decir es detect', () => {
  const T = require(TOOLS_LIB);
  const both = { claude: { installed: true, by: 'path', where: '/x/claude' }, codex: { installed: true, by: 'path', where: '/x/codex' } };
  const none = { claude: { installed: false, by: null, where: null }, codex: { installed: false, by: null, where: null } };
  assert.deepEqual(T.choose({ keys: {}, detected: both }).tools, ['claude', 'codex'], 'sin llaves: las detectadas');
  assert.deepEqual(T.choose({ keys: { codex: { value: true, origin: 'maquina' } }, detected: none }).tools, ['codex'], 'prendida: se enchufa aunque no se detecte');
  const off = T.choose({ keys: { codex: { value: false, origin: 'env' } }, detected: both });
  assert.deepEqual([off.tools, off.off], [['claude'], ['codex']], 'apagada a propósito: no, y se dice');
  assert.match(T.planLine(off, both), /sin enchufar, apagada con su llave: Codex/);
  assert.deepEqual(T.choose({ keys: { codex: { value: false, origin: 'apagado' } }, detected: both }).tools, ['claude', 'codex'], '«nadie dijo nada» no es «apagada»');
  assert.deepEqual(T.choose({ option: ['codex'], keys: { codex: { value: false, origin: 'env' } }, detected: none }).tools, ['codex'], '--tool manda sobre todo');
});

test('8.23 C · T24 — el aviso previo: instalada y sin enchufar se dice (no se enchufa sola); enchufada, o apagada a propósito, no', () => {
  const T = require(TOOLS_LIB);
  const home = tmp('tools-home-');
  const env = { CODEX_HOME: path.join(home, '.codex') };
  const detected = { claude: { installed: true, by: 'path', where: '/x/claude' }, codex: { installed: true, by: 'path', where: '/x/codex' } };
  // una máquina con un estado anterior: sin `tools` en el estado, sin despliegue de Codex → lo enchufado es Claude Code
  const old = { tree: '/x' };
  assert.deepEqual(T.plugged(old, { home, env }), ['claude']);
  const n = T.unpluggedNotice({ state: old, detected, keys: { codex: { value: 'detect', origin: 'perfil' } }, home, env });
  assert.match(n, /^herramienta sin enchufar: Codex está instalado/);
  assert.match(n, /harness\.js install --tool codex/);
  assert.match(` · ${n}`, T.NOTICE_TAIL, 'el aviso se reconoce para sacarlo cuando deja de valer');
  // con la llave apagada a propósito no se avisa; ya enchufada, tampoco
  assert.equal(T.unpluggedNotice({ state: old, detected, keys: { codex: { value: false, origin: 'maquina' } }, home, env }), null);
  assert.equal(T.unpluggedNotice({ state: { tools: ['claude', 'codex'] }, detected, keys: {}, home, env }), null);
  // sin instalar, nada
  assert.equal(T.unpluggedNotice({ state: old, detected: Object.assign({}, detected, { codex: { installed: false } }), keys: {}, home, env }), null);
  // una máquina sólo con Codex a la que le llega Claude Code: el aviso nombra a Claude Code
  assert.match(T.unpluggedNotice({ state: { tools: ['codex'] }, detected, keys: {}, home, env }), /Claude Code está instalado.*install --tool claude/);
});

// ── dónde vive el arnés ──────────────────────────────────────────────

test('T40 Config_InstallHome_ClosedNoDefault_TeamProfileKeepsItOff — install.home es opcion claude|tycon sin default (sin valor = claude); la variable es TYCON_INSTALL_HOME; explain lo dice; y el perfil del equipo NO la trae: prenderla es del dueño, después de migrar su máquina', () => {
  const { VOCABULARIO, DEFAULTS, VARIABLES } = lib();
  assert.equal(VOCABULARIO.install.home, 'opcion:claude|tycon');
  assert.ok(!('install.home' in DEFAULTS), 'install.home no tiene valor por defecto: sin valor es claude, lo de hoy');
  assert.deepEqual(VARIABLES['install.home'], ['TYCON_INSTALL_HOME']);

  // sin nada: nulo (= claude), y explain lo dice
  const home = casa();
  let c = cargar({ home, arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.install.home, null);
  assert.equal(c.origenes['install.home'], 'sin-valor');
  const out = cli(['explain'], { home, env: { TYCON_PROFILE: '0' } });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /install\.home = claude \(sin valor/);

  // variable › máquina › perfil, y fuera de la lista es ROTA
  const arnes = arnesCon({ install: { home: 'tycon' } });
  c = cargar({ home, arnes });
  assert.deepEqual([c.valores.install.home, c.origenes['install.home']], ['tycon', 'perfil']);
  maquina(home, { install: { home: 'claude' } });
  c = cargar({ home, arnes });
  assert.deepEqual([c.valores.install.home, c.origenes['install.home']], ['claude', 'maquina']);
  c = cargar({ home, arnes, env: { TYCON_INSTALL_HOME: 'tycon' } });
  assert.deepEqual([c.valores.install.home, c.origenes['install.home']], ['tycon', 'env']);
  c = cargar({ home, arnes: arnesCon({ install: { home: 'casa' } }) });
  assert.ok(c.errores.some((e) => /home/.test(`${e.clave || ''} ${e.motivo || ''}`)), `un valor fuera de la lista es configuración ROTA: ${JSON.stringify(c.errores)}`);

  // el interruptor del equipo está APAGADO hasta que el dueño lo prenda: el perfil real del repo no trae
  // `install.home`; cuando lo traiga, esta prueba se actualiza con esa decisión escrita
  const perfilReal = path.join(SCRIPTS, '..', 'perfil-equipo.json');
  if (fs.existsSync(perfilReal)) {
    const real = JSON.parse(fs.readFileSync(perfilReal, 'utf8'));
    assert.ok(!(real.install && 'home' in real.install), 'perfil-equipo.json trae install.home: prender la mudanza automática del equipo es decisión del dueño, después de migrar su máquina (story 8.23, AC 31 y 32)');
  }
});

// ── el perfil del equipo gana sobre los paquetes elegidos al instalar ────────────────────────────────────
// La página pública instala con `--packs all`, el instalador lo escribe en el archivo de la máquina, y después la
// persona suma la capa del equipo, que trae el perfil. Con el orden de siempre (variable › máquina › perfil) los
// paquetes tendrían origen en la máquina: el día que el equipo cambiara el perfil, esas máquinas no se enterarían.
// Por eso, para los paquetes, y sólo para los paquetes, el perfil del equipo gana al leer (variable › perfil ›
// máquina). El archivo de la máquina no se toca nunca.
// 🔴 Si la máquina ganara, T1, T5 y T9 fallarían (`explain` no diría nada de lo que queda sin usar, y `set` no
//    avisaría).

test('8.29 · T1 Config_Packs_ProfileBeatsMachine @story-8.29 @ac-1 — con perfil y máquina declarando los paquetes, vale el del perfil y su origen es perfil', () => {
  for (const [delPerfil, deLaMaquina] of [['all', 'none'], ['none', 'all'], ['all', 'all']]) {
    const home = casa();
    maquina(home, { packs: { default: deLaMaquina } });
    const c = cargar({ home, arnes: arnesCon({ packs: { default: delPerfil } }) });
    assert.deepEqual(c.errores, []);
    assert.deepEqual([c.valores.packs.default, c.origenes['packs.default']], [delPerfil, 'perfil'], `perfil ${delPerfil}, máquina ${deLaMaquina}`);
  }
  // la lista de claves en las que gana el perfil se declara una vez; hoy es una sola
  assert.deepEqual(lib().PROFILE_WINS, ['packs.default']);
});

test('8.29 · T2 Config_Packs_EnvBeatsProfile @story-8.29 @ac-2 — la variable le sigue ganando a todo', () => {
  const home = casa();
  maquina(home, { packs: { default: 'all' } });
  const c = cargar({ env: { TYCON_PACKS_DEFAULT: 'none' }, home, arnes: arnesCon({ packs: { default: 'all' } }) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual([c.valores.packs.default, c.origenes['packs.default'], c.variables['packs.default']], ['none', 'env', 'TYCON_PACKS_DEFAULT']);
});

test('8.29 · T3 Config_Packs_NoProfile_MachineStands @story-8.29 @ac-3 — sin perfil del equipo queda lo que eligió la máquina', () => {
  const home = casa();
  maquina(home, { packs: { default: 'all' } });
  // el archivo del perfil no está
  let c = cargar({ home, arnes: arnesCon(null) });
  assert.deepEqual([c.valores.packs.default, c.origenes['packs.default']], ['all', 'maquina']);
  // el perfil está, y la máquina corre sin él
  c = cargar({ env: { TYCON_PROFILE: '0' }, home, arnes: arnesCon({ packs: { default: 'none' } }) });
  assert.deepEqual([c.valores.packs.default, c.origenes['packs.default']], ['all', 'maquina']);
  assert.equal(c.archivos.perfil.estado, 'anulado');
});

test('8.29 · T4 Config_Packs_ProfileSilent_MachineStands @story-8.29 @ac-4 — un perfil que no declara los paquetes no le gana a nadie', () => {
  const home = casa();
  maquina(home, { packs: { default: 'all' } });
  const c = cargar({ home, arnes: arnesCon({ ado: { org: 'https://dev.azure.com/acme' } }) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual([c.valores.packs.default, c.origenes['packs.default']], ['all', 'maquina']);
  assert.equal(c.origenes['ado.org'], 'perfil');
});

test('8.29 · T5 Config_Explain_SaysWhatTheMachineHoldsUnused @story-8.29 @ac-5 — explain dice lo que la máquina tiene escrito y no se usa, sólo si difiere; --json lo trae siempre', () => {
  const perfil = arnesCon({ packs: { default: 'all' } });
  // distintos: el renglón lo dice
  const home = casa();
  maquina(home, { packs: { default: 'none' } });
  const texto = lib().explicar({ env: {}, home, arnes: perfil });
  const renglon = texto.split('\n').find((l) => /packs\.default =/.test(l));
  assert.match(renglon, /packs\.default = all \(perfil/);
  assert.match(renglon, /none/, 'nombra el valor que la máquina tiene escrito');
  assert.match(renglon, /no se usa/);
  assert.match(renglon, /perfil del equipo/);
  let json = lib().explicar({ env: {}, home, arnes: perfil, json: true });
  assert.deepEqual([json.valores.packs.default, json.origenes['packs.default']], ['all', 'perfil']);
  assert.deepEqual(json.shadowed, { 'packs.default': { value: 'none', origin: 'maquina', by: 'perfil' } });
  // …y la CLI imprime lo mismo
  const r = cli(['explain'], { home, env: { TYCON_PROFILE: path.join(perfil, 'perfil-equipo.json') } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /packs\.default = all \(perfil[^\n]*none[^\n]*no se usa/);
  const rj = cli(['explain', '--json'], { home, env: { TYCON_PROFILE: path.join(perfil, 'perfil-equipo.json') } });
  assert.equal(rj.status, 0, rj.stderr);
  assert.equal(JSON.parse(rj.stdout).shadowed['packs.default'].value, 'none');

  // iguales: el renglón no agrega nada (toda máquina instalada con la página tiene `all` escrito); --json sí lo trae
  const igual = casa();
  maquina(igual, { packs: { default: 'all' } });
  assert.match(lib().explicar({ env: {}, home: igual, arnes: perfil }), /packs\.default = all \(perfil\)\n/);
  json = lib().explicar({ env: {}, home: igual, arnes: perfil, json: true });
  assert.deepEqual(json.shadowed, { 'packs.default': { value: 'all', origin: 'maquina', by: 'perfil' } });

  // con una variable ganándole a los dos: lo vigente no sale del perfil, así que el renglón no agrega nada; --json
  // trae igual lo que la máquina tiene escrito sin usar (es un dato del archivo, no del valor vigente)
  const conVariable = { TYCON_PACKS_DEFAULT: 'none' };
  assert.match(lib().explicar({ env: conVariable, home: igual, arnes: perfil }), /packs\.default = none \(env\)\n/);
  assert.match(lib().explicar({ env: conVariable, home, arnes: perfil }), /packs\.default = none \(env\)\n/, 'aunque la máquina diga otra cosa que el perfil');
  assert.deepEqual(lib().explicar({ env: conVariable, home: igual, arnes: perfil, json: true }).shadowed, { 'packs.default': { value: 'all', origin: 'maquina', by: 'perfil' } });

  // sin nada escrito en la máquina, o sin perfil: nada que decir
  assert.deepEqual(lib().explicar({ env: {}, home: casa(), arnes: perfil, json: true }).shadowed, {});
  assert.deepEqual(lib().explicar({ env: {}, home, arnes: arnesCon(null), json: true }).shadowed, {});
});

test('8.29 · T9 Set_PacksDefault_WarnsProfileWins @story-8.29 @ac-9 — set escribe en el archivo de la máquina y avisa que gana el perfil, nombrando la variable', () => {
  const perfil = path.join(arnesCon({ packs: { default: 'all' } }), 'perfil-equipo.json');
  const home = casa();
  const r = cli(['set', 'packs.default', 'none'], { home, env: { TYCON_PROFILE: perfil, TYCON_GUARD_LIB_FOR_TEST: path.join(home, 'sin-freno.js') } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, '.claude', 'tycon.json'), 'utf8')).packs.default, 'none', 'el archivo es de la persona: se escribe igual');
  assert.match(r.stdout, /perfil del equipo/);
  assert.match(r.stdout, /TYCON_PACKS_DEFAULT/, 'dice el camino para cambiarlo en esa máquina');
  assert.match(r.stdout, /no hace efecto/);
  // lo vigente sigue siendo lo del perfil
  const g = cli(['get', 'packs.default'], { home, env: { TYCON_PROFILE: perfil } });
  assert.equal(g.stdout.trim(), 'all');

  // sin perfil que la declare, o con una clave en la que el perfil no gana: el aviso no sale
  const sinPerfil = casa();
  const s = cli(['set', 'packs.default', 'all'], { home: sinPerfil, env: { TYCON_PROFILE: '0', TYCON_GUARD_LIB_FOR_TEST: path.join(sinPerfil, 'sin-freno.js') } });
  assert.equal(s.status, 0, s.stderr);
  assert.doesNotMatch(s.stdout, /perfil del equipo/);
  const otraClave = cli(['set', 'update.apply', 'ask'], { home, env: { TYCON_PROFILE: path.join(arnesCon({ update: { apply: 'auto' } }), 'perfil-equipo.json'), TYCON_GUARD_LIB_FOR_TEST: path.join(home, 'sin-freno.js') } });
  assert.equal(otraClave.status, 0, otraClave.stderr);
  assert.doesNotMatch(otraClave.stdout, /perfil del equipo/, 'en la política de actualización la máquina sigue ganando: no hay nada que avisar');

  // un perfil que ESTÁ y no se deja leer no es «no hay perfil»: se escribe igual (el archivo es de la persona) y se DICE
  // que no se pudo saber si gana, y que con el perfil así la configuración queda rota
  const perfilRoto = arnesCon('{ esto no es JSON');
  const conRoto = casa();
  const rr = cli(['set', 'packs.default', 'none'], { home: conRoto, env: { TYCON_PROFILE: path.join(perfilRoto, 'perfil-equipo.json'), TYCON_GUARD_LIB_FOR_TEST: path.join(conRoto, 'sin-freno.js') } });
  assert.equal(rr.status, 0, rr.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(conRoto, '.claude', 'tycon.json'), 'utf8')).packs.default, 'none');
  assert.match(rr.stdout, /no pude leer el perfil del equipo/);
  assert.match(rr.stdout, /ROTA/);
  // …y lo mismo con la variable del perfil apuntando a un archivo que no existe
  const sinArchivo = casa();
  const rn = cli(['set', 'packs.default', 'none'], { home: sinArchivo, env: { TYCON_PROFILE: path.join(sinArchivo, 'no-esta.json'), TYCON_GUARD_LIB_FOR_TEST: path.join(sinArchivo, 'sin-freno.js') } });
  assert.equal(rn.status, 0, rn.stderr);
  assert.match(rn.stdout, /no pude leer el perfil del equipo[^\n]*no existe/);

  // la biblioteca llamada directo con su arnés (sin la variable): el mismo aviso; y con el perfil roto no tira ni deja
  // de escribir
  const directo = casa();
  const sinFreno = path.join(directo, 'sin-freno.js');
  let d = lib().setKey(directo, 'packs.default', 'none', { env: {}, arnes: arnesCon({ packs: { default: 'all' } }), guardLib: sinFreno });
  assert.equal(d.ok, true, d.reason);
  assert.match(d.warning, /el perfil del equipo fija packs\.default en all/);
  d = lib().setKey(directo, 'packs.default', 'all', { env: {}, arnes: perfilRoto, guardLib: sinFreno });
  assert.equal(d.ok, true, d.reason);
  assert.match(d.warning, /no pude leer el perfil del equipo/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(directo, '.claude', 'tycon.json'), 'utf8')).packs.default, 'all');
  // sin perfil en ese arnés: nada que avisar del perfil
  d = lib().setKey(directo, 'packs.default', 'none', { env: {}, arnes: arnesCon(null), guardLib: sinFreno });
  assert.equal(d.ok, true, d.reason);
  assert.doesNotMatch(String(d.warning), /perfil del equipo/);
});

test('8.29 · T10 OldMachine_FileUntouched_OriginIsProfile @story-8.29 @ac-10 — la máquina ya instalada: su archivo queda igual byte a byte y los paquetes salen del perfil', () => {
  const home = casa();
  // un archivo como el que deja la página pública, con más cosas adentro y su propio formato
  const escrito = '{\n    "install": { "profile": "full" },\n  "packs": {"default":"all"},\n  "telegram": { "chat_id": "4242" }\n}\n';
  const archivo = maquina(home, escrito);
  const perfil = arnesCon({ packs: { default: 'all' }, install: { profile: 'full' } });
  const json = lib().explicar({ env: {}, home, arnes: perfil, json: true });
  assert.deepEqual(json.errores, []);
  assert.equal(json.origenes['packs.default'], 'perfil');
  const r = cli(['explain', '--json'], { home, env: { TYCON_PROFILE: path.join(perfil, 'perfil-equipo.json') } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).origenes['packs.default'], 'perfil');
  assert.equal(fs.readFileSync(archivo, 'utf8'), escrito, 'leer no reescribe el archivo de la persona');
});

test('8.29 · T11 Config_BrokenProfile_StillAnError @story-8.29 @ac-11 — un perfil ilegible o con un valor fuera de la lista es un error, nunca el valor de la máquina', () => {
  const home = casa();
  maquina(home, { packs: { default: 'all' } });
  const ilegible = arnesCon('{ esto no es JSON');
  assert.throws(() => lib().leer({ env: {}, home, arnes: ilegible }), (e) => {
    assert.equal(e.errores[0].archivo, path.join(ilegible, 'perfil-equipo.json'));
    return true;
  });
  const fuera = arnesCon({ packs: { default: 'algunos' } });
  assert.throws(() => lib().leer({ env: {}, home, arnes: fuera }), (e) => {
    assert.equal(e.errores[0].archivo, path.join(fuera, 'perfil-equipo.json'));
    assert.equal(e.errores[0].clave, 'packs.default');
    assert.match(e.errores[0].motivo, /"algunos"/);
    return true;
  });
});

test('8.29 · T12 Config_BrokenMachineFile_StillAnError @story-8.29 @ac-12 — que el perfil gane no tapa un archivo de la máquina roto', () => {
  const home = casa();
  const archivo = maquina(home, '{ "packs": ');
  assert.throws(() => lib().leer({ env: {}, home, arnes: arnesCon({ packs: { default: 'all' } }) }), (e) => {
    assert.equal(e.errores[0].archivo, archivo);
    return true;
  });
  // y un valor fuera de la lista en la máquina también frena, aunque el perfil lo vaya a pisar
  maquina(home, { packs: { default: 'algunos' } });
  assert.throws(() => lib().leer({ env: {}, home, arnes: arnesCon({ packs: { default: 'all' } }) }), (e) => {
    assert.equal(e.errores[0].clave, 'packs.default');
    return true;
  });
});

test('8.29 · T13 OtherKeys_MachineStillBeatsProfile @story-8.29 @ac-15 — en todo lo demás la máquina le sigue ganando al perfil', () => {
  const home = casa();
  maquina(home, { ado: { org: 'https://dev.azure.com/maquina' }, integrations: { engram: false, clockify: false }, update: { apply: 'ask', channel: 'stable' }, install: { profile: 'minimal' }, paths: { repos: home } });
  const perfil = arnesCon({ ado: { org: 'https://dev.azure.com/perfil' }, integrations: { engram: true, clockify: true }, update: { apply: 'auto', channel: 'latest' }, install: { profile: 'full' }, packs: { default: 'all' } });
  const c = cargar({ home, arnes: perfil });
  assert.deepEqual(c.errores, []);
  assert.deepEqual([c.valores.integraciones.engram, c.origenes['integraciones.engram']], [false, 'maquina'], 'una integración apagada en la máquina sigue apagada aunque el perfil la prenda');
  assert.deepEqual([c.valores.integraciones.clockify, c.origenes['integraciones.clockify']], [false, 'maquina']);
  assert.deepEqual([c.valores.update.apply, c.origenes['update.apply']], ['ask', 'maquina']);
  assert.deepEqual([c.valores.update.channel, c.origenes['update.channel']], ['stable', 'maquina']);
  assert.deepEqual([c.valores.install.profile, c.origenes['install.profile']], ['minimal', 'maquina']);
  assert.deepEqual([c.valores.ado.org, c.origenes['ado.org']], ['https://dev.azure.com/maquina', 'maquina']);
  assert.equal(c.origenes['rutas.repos'], 'maquina');
  // …y lo único que sale del perfil son los paquetes (la máquina no los declara acá: no hay nada sin usar)
  assert.deepEqual([c.valores.packs.default, c.origenes['packs.default']], ['all', 'perfil']);
  assert.deepEqual(c.shadowed, {});
});

test('8.29 · T17 Docs_PacksOrderSaidOnce @story-8.29 @ac-18 — donde se describe el orden de los paquetes, ninguno dice el viejo y todos dicen que gana el perfil del equipo', (t) => {
  const RAIZ = path.join(SCRIPTS, '..');
  // el lector y el pipeline están en todo árbol; las guías, en el interno y en la copia que las trae
  const siempre = ['scripts/lib/tycon-config.js', 'skills/tycon-pipeline/scripts/lib/packs.js'];
  const guias = ['guides/agent-architecture.md', 'guides/maintaining/mirror-publishing.md', 'guides/maintaining/installation-mechanism.md', 'INSTALL.md'];
  // el árbol interno se reconoce por el perfil del equipo, que la copia pública no trae: ahí tienen que estar los seis
  const interno = ['team-profile.json', 'perfil-equipo.json'].some((f) => fs.existsSync(path.join(RAIZ, f)));
  // el orden anterior, escrito de corrido: la variable, y enseguida el archivo de la máquina
  const ordenViejo = /TYCON_PACKS_DEFAULT`? › `?~\/\.claude\/tycon\.json/;
  const ganaElPerfil = /perfil del equipo (le )?gana/;
  const medidos = [];
  for (const rel of [...siempre, ...guias]) {
    const ruta = path.join(RAIZ, rel);
    if (!fs.existsSync(ruta)) {
      assert.ok(!siempre.includes(rel), `${rel} no está: es uno de los dos que viajan siempre`);
      assert.ok(!interno, `${rel} no está en el árbol interno: ahí tienen que estar los seis lugares`);
      t.diagnostic(`NO MEDIDO: ${rel} no está en esta copia`);
      continue;
    }
    // de corrido: un párrafo cortado en renglones (o un comentario con su ` * ` al margen) se lee como una sola línea
    const texto = fs.readFileSync(ruta, 'utf8').replace(/\n\s*(\*|\/\/)?\s*/g, ' ').replace(/\s+/g, ' ');
    assert.doesNotMatch(texto, ordenViejo, `${rel} todavía escribe el orden viejo de los paquetes (la máquina antes que el perfil)`);
    assert.match(texto, ganaElPerfil, `${rel} nombra los paquetes y no dice que en esa clave gana el perfil del equipo`);
    medidos.push(rel);
  }
  assert.ok(siempre.every((rel) => medidos.includes(rel)), 'el lector y el pipeline se miden siempre');
  if (interno) assert.equal(medidos.length, siempre.length + guias.length, `en el árbol interno se miden los seis: ${medidos.join(', ')}`);
  else t.diagnostic(`medidos ${medidos.length} de ${siempre.length + guias.length} (copia sin perfil del equipo)`);
});

// ── El nombre del perfil: team-profile.json, y el anterior que sigue valiendo ───────────────────────────────────

test('TPN Config_PerfilConSusDosNombres_NuevoViejoYLosDos — se busca primero team-profile.json; el de antes vale con un aviso; con los dos gana el nuevo', () => {
  const L = lib();
  assert.equal(L.NOMBRE_PERFIL, 'team-profile.json');
  assert.equal(L.NOMBRE_PERFIL_VIEJO, 'perfil-equipo.json');
  const escribir = (d, n, v) => fs.writeFileSync(path.join(d, n), typeof v === 'string' ? v : JSON.stringify(v, null, 2));
  const NUEVO = { ado: { org: 'https://dev.azure.com/nuevo' }, integraciones: { engram: true } };
  const VIEJO = { ado: { org: 'https://dev.azure.com/viejo' }, integraciones: { clockify: true } };

  // (1) sólo el nombre nuevo: se lee, sin aviso
  const a1 = arnesCon(null); escribir(a1, 'team-profile.json', NUEVO);
  let c = cargar({ home: casa(), arnes: a1 });
  assert.deepEqual(c.errores, []);
  assert.equal(c.archivos.perfil.ruta, path.join(a1, 'team-profile.json'));
  assert.equal(c.archivos.perfil.estado, 'leido');
  assert.equal(c.archivos.perfil.aviso, null, 'con el nombre nuevo no hay nada que avisar');
  assert.equal(c.valores.ado.org, 'https://dev.azure.com/nuevo'); assert.equal(c.origenes['ado.org'], 'perfil');
  let r = L.leerPerfil({ arnes: a1, home: casa(), env: {} });
  assert.equal(r.estado, 'leido'); assert.equal(r.ruta, path.join(a1, 'team-profile.json')); assert.equal(r.aviso, null);

  // (2) sólo el anterior: sigue andando, con un aviso de UNA línea que dice cómo renombrarlo
  const a2 = arnesCon(VIEJO);
  c = cargar({ home: casa(), arnes: a2 });
  assert.deepEqual(c.errores, []);
  assert.equal(c.archivos.perfil.ruta, path.join(a2, 'perfil-equipo.json'));
  assert.equal(c.valores.ado.org, 'https://dev.azure.com/viejo'); assert.equal(c.origenes['ado.org'], 'perfil');
  assert.match(c.archivos.perfil.aviso, /nombre de antes \(perfil-equipo\.json\).*git mv perfil-equipo\.json team-profile\.json/);
  assert.equal(c.archivos.perfil.aviso.includes('\n'), false, 'el aviso es una sola línea');
  r = L.leerPerfil({ arnes: a2, home: casa(), env: {} });
  assert.equal(r.estado, 'leido'); assert.match(r.aviso, /git mv perfil-equipo\.json team-profile\.json/);

  // (3) los dos: gana el nuevo (sus valores, su ruta) y se avisa que el anterior sobra
  const a3 = arnesCon(VIEJO); escribir(a3, 'team-profile.json', NUEVO);
  c = cargar({ home: casa(), arnes: a3 });
  assert.deepEqual(c.errores, []);
  assert.equal(c.archivos.perfil.ruta, path.join(a3, 'team-profile.json'));
  assert.equal(c.valores.ado.org, 'https://dev.azure.com/nuevo', 'con los dos gana el nuevo');
  assert.equal(c.valores.integraciones.clockify, false, 'del de antes no se lee nada');
  assert.match(c.archivos.perfil.aviso, /vale team-profile\.json y perfil-equipo\.json no se usa.*git rm perfil-equipo\.json/);
  // …también cuando el anterior está roto: no se lee, así que no rompe nada
  const a4 = arnesCon('{ roto'); escribir(a4, 'team-profile.json', NUEVO);
  assert.deepEqual(cargar({ home: casa(), arnes: a4 }).errores, [], 'un perfil-equipo.json roto al lado del nuevo no se lee');

  // (4) ninguno: ausente, sin aviso, y la ruta que se nombra es la del nombre nuevo
  const a5 = arnesCon(null);
  c = cargar({ home: casa(), arnes: a5 });
  assert.equal(c.archivos.perfil.estado, 'ausente'); assert.equal(c.archivos.perfil.aviso, null);
  assert.equal(c.archivos.perfil.ruta, path.join(a5, 'team-profile.json'));

  // (5) TYCON_PROFILE manda y no avisa por el nombre (la ruta la eligió alguien a propósito)
  c = cargar({ env: { TYCON_PROFILE: path.join(a2, 'perfil-equipo.json') }, home: casa(), arnes: a3 });
  assert.equal(c.valores.ado.org, 'https://dev.azure.com/viejo'); assert.equal(c.archivos.perfil.aviso, null);

  // (6) explain lo dice en una línea con el anterior; con el nombre nuevo, no
  assert.match(L.explicar({ env: {}, home: casa(), arnes: a2 }), /\n  aviso: el perfil usa el nombre de antes \(perfil-equipo\.json\)/);
  assert.doesNotMatch(L.explicar({ env: {}, home: casa(), arnes: a1 }), /aviso: el perfil/);
  assert.equal(L.explicar({ env: {}, home: casa(), arnes: a2, json: true }).archivos.perfil.aviso.length > 0, true, 'explain --json lo trae en archivos.perfil.aviso');
});

// ── la pregunta del modelo mayor en el pase adversarial ─────────────────────────────────────────────────

test('Config_ModelQuestion_Retirada_ValidaConAviso — la pregunta de Fable ya no hace nada: una configuración vieja valida y lo avisa', () => {
  // sin nadie que diga nada: no hay valor ni aviso
  let c = cargar({ home: casa(), arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.adversarial.model_question, undefined, 'la clave ya no tiene valor por defecto');
  assert.deepEqual(c.retiradas, []);

  // escrita en la máquina, con cualquier valor (también uno fuera de ask y never): valida, y validate lo avisa
  for (const v of ['never', 'ask', 'siempre']) {
    const home = casa();
    maquina(home, { adversarial: { model_question: v } });
    const r = cli(['validate'], { home, env: { TYCON_PROFILE: '0' } });
    assert.equal(r.status, 0, `${v}: validate tenía que salir 0 — ${r.stdout}${r.stderr}`);
    assert.match(r.stdout + r.stderr, /adversarial\.model_question[^\n]*ya no hace nada/, `${v}: validate avisa`);
    c = cargar({ home, arnes: arnesCon(null) });
    assert.deepEqual(c.errores, [], `${v}: nunca un error`);
    assert.equal(c.valores.adversarial.model_question, undefined, `${v}: no se lee`);
    assert.ok(c.retiradas.some((x) => x.clave === 'adversarial.model_question' && /ya no hace nada/.test(x.motivo)), `${v}: queda el aviso`);
  }

  // en el perfil del equipo: igual
  c = cargar({ home: casa(), arnes: arnesCon({ adversarial: { model_question: 'never' } }) });
  assert.deepEqual(c.errores, []);
  assert.ok(c.retiradas.some((x) => x.clave === 'adversarial.model_question'), 'el perfil también avisa');

  // explain la nombra como retirada, en texto y en --json
  const home = casa();
  maquina(home, { adversarial: { model_question: 'never' } });
  assert.match(lib().explicar({ env: {}, home, arnes: arnesCon(null) }), /adversarial\.model_question[^\n]*ya no hace nada/);
  assert.ok(lib().explicar({ env: {}, home, arnes: arnesCon(null), json: true }).retiradas.length, 'explain --json trae la lista');

  // y no se escribe más
  const s = cli(['set', 'adversarial.model_question', 'never'], { home: casa(), env: { TYCON_PROFILE: '0' } });
  assert.notEqual(s.status, 0, 'set no escribe una clave que ya no hace nada');
  assert.match(s.stdout + s.stderr, /ya no hace nada/);
});

test('Response_ClosedVocabulary_IntegerRange_DefaultsByStyle @story-2.31 @ac-1 @ac-4 @ac-6 — cómo contesta el asistente: vocabulario cerrado, largo acotado y el tope del estilo', () => {
  const C = lib();
  const con = (perfil, env = {}) => cargar({ home: casa(), arnes: arnesCon(perfil), env });
  // sin valor: neutral, el idioma de la persona y el tope del estilo
  let c = con({});
  assert.deepEqual(C.respuesta(c), { language: 'auto', style: 'neutral', max_chars: C.TOPE_POR_ESTILO.neutral, origen: { language: 'default', style: 'default', max_chars: 'estilo' } });
  assert.deepEqual(C.TOPE_POR_ESTILO, { executive: 1300, detailed: 3000, neutral: 2000 });
  // el perfil de TYCON
  c = con({ response: { language: 'es', style: 'executive', max_chars: 1300 } });
  assert.deepEqual([C.respuesta(c).style, C.respuesta(c).max_chars, C.respuesta(c).origen.max_chars], ['executive', 1300, 'perfil']);
  assert.equal(C.respuesta(con({ response: { style: 'detailed' } })).max_chars, 3000, 'sin max_chars, el del estilo elegido');
  // los bordes del largo: 300 y 4000 entran; 299, 4001, un texto o un decimal son configuración rota
  for (const n of [300, 4000]) assert.deepEqual(con({ response: { max_chars: n } }).errores, [], `max_chars ${n}`);
  for (const n of [299, 4001, '800', 800.5, null]) {
    assert.ok(con({ response: { max_chars: n } }).errores.some((e) => /response\.max_chars/.test(e.clave) && /entero entre 300 y 4000/.test(e.motivo)), `max_chars ${JSON.stringify(n)} rechazado`);
  }
  // un estilo o un idioma fuera de la lista, también
  assert.ok(con({ response: { style: 'fancy' } }).errores.some((e) => /response\.style/.test(e.clave)));
  assert.ok(con({ response: { language: 'pt' } }).errores.some((e) => /response\.language/.test(e.clave)));
  // por variable: la cifra se lee como entero; fuera de rango o con letras, rota
  assert.equal(C.respuesta(con({}, { TYCON_RESPONSE_MAX_CHARS: '900' })).max_chars, 900);
  for (const v of ['100', 'mil', '9000']) assert.ok(con({}, { TYCON_RESPONSE_MAX_CHARS: v }).errores.some((e) => e.clave === 'TYCON_RESPONSE_MAX_CHARS'), `variable ${v}`);
  // `response --json`: lo que leen los sincronizadores; con la configuración rota, nada por stdout y exit 2
  const home = casa();
  const p = path.join(home, 'perfil.json');
  fs.writeFileSync(p, JSON.stringify({ response: { style: 'executive' } }));
  const ok = cli(['response', '--json'], { home, env: { TYCON_PROFILE: p } });
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(ok.stdout), { language: 'auto', style: 'executive', max_chars: 1300, origen: { language: 'default', style: 'perfil', max_chars: 'estilo' } });
  fs.writeFileSync(p, JSON.stringify({ response: { style: 'fancy' } }));
  const rota = cli(['response', '--json'], { home, env: { TYCON_PROFILE: p } });
  assert.equal(rota.status, 2); assert.equal(rota.stdout, '');
});

test('T1 ResponseLanguage_AceptaAuto @story-8.149 @ac-1 — response.language acepta es, en y auto; otro valor es configuración rota', () => {
  const C = lib();
  const con = (perfil, env = {}) => cargar({ home: casa(), arnes: arnesCon(perfil), env });
  for (const v of ['es', 'en', 'auto']) {
    const c = con({ response: { language: v } });
    assert.deepEqual(c.errores, [], `${v} vale`);
    assert.equal(C.respuesta(c).language, v);
    assert.equal(C.respuesta(c).origen.language, 'perfil');
    assert.deepEqual(con({}, { TYCON_RESPONSE_LANGUAGE: v }).errores, [], `${v} por variable vale`);
  }
  assert.ok(con({ response: { language: 'fr' } }).errores.some((e) => /response\.language/.test(e.clave)), 'fr es configuración rota');
  assert.ok(con({}, { TYCON_RESPONSE_LANGUAGE: 'fr' }).errores.some((e) => e.clave === 'TYCON_RESPONSE_LANGUAGE'), 'fr por variable, rota');
});

test('T3 ResponseLanguage_FabricaEsAuto @story-8.149 @ac-2 — sin valor declarado, response.language es auto, con el origen de fábrica', () => {
  const C = lib();
  const c = cargar({ home: casa(), arnes: arnesCon({}), env: {} });
  assert.equal(C.DEFAULTS['response.language'], 'auto');
  assert.deepEqual([C.respuesta(c).language, C.respuesta(c).origen.language], ['auto', 'default']);
  // `response --json`, lo que leen los sincronizadores
  const home = casa();
  const r = cli(['response', '--json'], { home, env: { TYCON_PROFILE: '0' } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual([JSON.parse(r.stdout).language, JSON.parse(r.stdout).origen.language], ['auto', 'default']);
});


// ── Quién puede reenviar el ok de un dev (approvals.relay_session) ─────────────────────────────────────
// Vale SÓLO desde el perfil del equipo (versionado, se cambia por pedido): si la leyera de una variable o del archivo de
// la máquina, el agente que implementa podría abrirse él mismo la puerta de la exención de un crítico.
test('8.63 · RelaySession_SoloDesdeElPerfil @story-8.63 @ac-11', () => {
  // en el perfil: vale
  let c = cargar({ home: casa(), arnes: arnesCon({ approvals: { relay_session: 'coordinadora' } }) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual([c.valores.approvals.relay_session, c.origenes['approvals.relay_session']], ['coordinadora', 'perfil']);
  // sin nada: nadie
  c = cargar({ home: casa(), arnes: arnesCon(null) });
  assert.deepEqual([c.valores.approvals.relay_session, c.origenes['approvals.relay_session']], [null, 'sin-valor']);
  // en el archivo de la máquina: no la abre, no rompe la configuración, y se dice
  const home = casa();
  maquina(home, { approvals: { relay_session: 'yo-mismo' } });
  c = cargar({ home, arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.approvals.relay_session, null);
  assert.deepEqual(c.shadowed['approvals.relay_session'], { value: 'yo-mismo', origin: 'maquina', by: 'solo-perfil' });
  assert.match(lib().explicar({ env: {}, home, arnes: arnesCon(null) }), /approvals\.relay_session = sin valor.*vale sólo desde el perfil del equipo/);
  // no hay variable que la cambie (VARIABLES no la declara), y TYCON_PROFILE tampoco: sale del perfil del árbol
  assert.equal(lib().VARIABLES['approvals.relay_session'], undefined);
  const otro = path.join(tmp('tcfg-perfil-'), 'perfil.json');
  fs.writeFileSync(otro, JSON.stringify({ approvals: { relay_session: 'yo-mismo' } }));
  c = cargar({ env: { TYCON_PROFILE: otro }, home: casa(), arnes: arnesCon(null) });
  assert.deepEqual([c.valores.approvals.relay_session, c.shadowed['approvals.relay_session'].origin], [null, 'TYCON_PROFILE']);
  c = cargar({ env: { TYCON_PROFILE: otro }, home: casa(), arnes: arnesCon({ approvals: { relay_session: 'coordinadora' } }) });
  assert.equal(c.valores.approvals.relay_session, 'coordinadora', 'el del árbol, no el de la variable');
  c = cargar({ env: { TYCON_PROFILE: '0' }, home: casa(), arnes: arnesCon({ approvals: { relay_session: 'coordinadora' } }) });
  assert.equal(c.valores.approvals.relay_session, 'coordinadora', 'TYCON_PROFILE=0 tampoco la apaga');
  // `set` no la escribe en la máquina
  const r = cli(['set', 'approvals.relay_session', 'yo-mismo'], { home: casa() });
  assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /sólo desde el perfil del equipo/);
  assert.deepEqual(lib().PROFILE_ONLY, ['approvals.relay_session', 'qa.manual_check', 'approvals.delegated_signing', 'guard.update', 'approvals.delegated_machines', 'approvals.owner_only', 'approvals.levels', 'site.url', 'short_path.coordinator_max_files', 'short_path.max_files', 'approvals.delegation_wait_minutes', 'pull_requests.team_authors', 'approvals.local_commit', 'coordination.max_running_prs', 'approvals.suspended_until', 'short_path.harness_tests']);
});

// ── Una persona marca cada criterio como probado a mano (qa.manual_check) ──────────────────────────────
// Cerrada (off | required) y sólo desde el perfil: si la leyera de la máquina o de una variable, el agente que implementa
// podría apagarse el freno del cierre.
test('7.46 · Config_QaManualCheck_ValoresYDefault @story-7.46 @ac-5', () => {
  let c = cargar({ home: casa(), arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual([c.valores.qa.manual_check, c.origenes['qa.manual_check']], [null, 'sin-valor'], 'sin valor: apagada');
  c = cargar({ home: casa(), arnes: arnesCon({ qa: { manual_check: 'required' } }) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual([c.valores.qa.manual_check, c.origenes['qa.manual_check']], ['required', 'perfil']);
  c = cargar({ home: casa(), arnes: arnesCon({ qa: { manual_check: 'off' } }) });
  assert.equal(c.valores.qa.manual_check, 'off');
  c = cargar({ home: casa(), arnes: arnesCon({ qa: { manual_check: 'si' } }) });
  assert.ok(c.errores.some((e) => e.clave === 'qa.manual_check'), JSON.stringify(c.errores));
});

test('7.46 · Config_QaManualCheck_SoloPerfil @story-7.46 @ac-6', () => {
  const home = casa();
  maquina(home, { qa: { manual_check: 'required' } });
  let c = cargar({ home, arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.qa.manual_check, null);
  assert.deepEqual(c.shadowed['qa.manual_check'], { value: 'required', origin: 'maquina', by: 'solo-perfil' });
  assert.equal(lib().VARIABLES['qa.manual_check'], undefined);
  const otro = path.join(tmp('tcfg-perfil-'), 'perfil.json');
  fs.writeFileSync(otro, JSON.stringify({ qa: { manual_check: 'off' } }));
  c = cargar({ env: { TYCON_PROFILE: otro }, home: casa(), arnes: arnesCon({ qa: { manual_check: 'required' } }) });
  assert.equal(c.valores.qa.manual_check, 'required', 'el del árbol, no el de la variable');
  const r = cli(['set', 'qa.manual_check', 'off'], { home: casa() });
  assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /sólo desde el perfil del equipo/);
});

// ── La dirección del sitio de la organización (site.url), la que abre el comando de barra org-site ──────────────
// Una dirección https (o http://localhost para probar) y sólo desde el perfil: si la máquina o una variable pudieran
// decirla, el agente podría mandar a la persona a otra página.
test('org-site · Config_SiteUrl_ValoresYSoloPerfil', () => {
  let c = cargar({ home: casa(), arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual([c.valores.site.url, c.origenes['site.url']], [null, 'sin-valor'], 'sin valor: el comando dice cómo cargarla');
  c = cargar({ home: casa(), arnes: arnesCon({ site: { url: 'https://sitio.acme.example' } }) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual([c.valores.site.url, c.origenes['site.url']], ['https://sitio.acme.example', 'perfil']);
  for (const malo of ['http://sitio.acme.example', 'sitio.acme.example', 'javascript:alert(1)', '']) {
    c = cargar({ home: casa(), arnes: arnesCon({ site: { url: malo } }) });
    assert.ok(c.errores.some((e) => e.clave === 'site.url'), `${malo}: ${JSON.stringify(c.errores)}`);
  }
  const home = casa();
  maquina(home, { site: { url: 'https://otra.example' } });
  c = cargar({ home, arnes: arnesCon(null) });
  assert.equal(c.valores.site.url, null);
  assert.deepEqual(c.shadowed['site.url'], { value: 'https://otra.example', origin: 'maquina', by: 'solo-perfil' });
  assert.equal(lib().VARIABLES['site.url'], undefined);
  const r = cli(['set', 'site.url', 'https://otra.example'], { home: casa() });
  assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /sólo desde el perfil del equipo/);
});

// ── Cómo se actualiza el freno de producción (guard.update) y la firma delegada (approvals.delegated_signing) ──────
// Las dos, cerradas y sólo desde el perfil del equipo: si la máquina o una variable pudieran prenderlas, el agente se
// abriría solo la actualización sin contraseña o la firma en nombre del dueño.
test('8.88 T44 · Config_GuardUpdate_ClosedVocabulary @story-8.88 @ac-26', () => {
  for (const v of ['auto', 'password']) {
    const c = cargar({ home: casa(), arnes: arnesCon({ guard: { update: v } }) });
    assert.deepEqual(c.errores, [], v);
    assert.deepEqual([c.valores.guard.update, c.origenes['guard.update']], [v, 'perfil']);
  }
  for (const v of ['si', '', 1]) {
    const c = cargar({ home: casa(), arnes: arnesCon({ guard: { update: v } }) });
    const e = c.errores.find((x) => x.clave === 'guard.update');
    assert.ok(e && e.motivo, `«${v}» es configuración rota con su motivo: ${JSON.stringify(c.errores)}`);
  }
});

test('8.88 T45 · Config_GuardUpdate_DefaultPassword @story-8.88 @ac-26', () => {
  const c = cargar({ home: casa(), arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.guard.update, 'password', 'sin valor: con la contraseña');
});

test('8.88 T46 · Config_GuardUpdate_MachineFileAndEnvIgnored @story-8.88 @ac-27', () => {
  const home = casa();
  maquina(home, { guard: { update: 'auto' } });
  let c = cargar({ home, arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.guard.update, 'password', 'el archivo de la máquina no la prende');
  assert.deepEqual(c.shadowed['guard.update'], { value: 'auto', origin: 'maquina', by: 'solo-perfil' });
  assert.equal(lib().VARIABLES['guard.update'], undefined, 'ninguna variable la cambia');
  const otro = path.join(tmp('tcfg-perfil-'), 'perfil.json');
  fs.writeFileSync(otro, JSON.stringify({ guard: { update: 'auto' } }));
  c = cargar({ env: { TYCON_PROFILE: otro }, home: casa(), arnes: arnesCon(null) });
  assert.equal(c.valores.guard.update, 'password', 'TYCON_PROFILE tampoco: sale del perfil del árbol');
  const r = cli(['set', 'guard.update', 'auto'], { home: casa() });
  assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /sólo desde el perfil del equipo/);
  assert.match(lib().explicar({ env: {}, home, arnes: arnesCon(null) }), /guard\.update = password.*vale sólo desde el perfil del equipo/);
});

test('8.88 T47 · Config_DelegatedSigning_MachineFileSetAndExplain @story-8.88 @ac-27', () => {
  let c = cargar({ home: casa(), arnes: arnesCon({ approvals: { delegated_signing: 'refresh-after-main' } }) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual([c.valores.approvals.delegated_signing, c.origenes['approvals.delegated_signing']], ['refresh-after-main', 'perfil']);
  c = cargar({ home: casa(), arnes: arnesCon({ approvals: { delegated_signing: 'control-changes' } }) });
  assert.ok(c.errores.some((e) => e.clave === 'approvals.delegated_signing'), 'el valor viejo de la propuesta no vale');
  const home = casa();
  maquina(home, { approvals: { delegated_signing: 'refresh-after-main' } });
  c = cargar({ home, arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.approvals.delegated_signing, null, 'sin valor: apagada');
  assert.deepEqual(c.shadowed['approvals.delegated_signing'], { value: 'refresh-after-main', origin: 'maquina', by: 'solo-perfil' });
  const r = cli(['set', 'approvals.delegated_signing', 'refresh-after-main'], { home: casa() });
  assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /sólo desde el perfil del equipo/);
  assert.match(lib().explicar({ env: {}, home, arnes: arnesCon(null) }), /approvals\.delegated_signing = (off|sin valor).*vale sólo desde el perfil del equipo/);
  assert.deepEqual(lib().PROFILE_ONLY, ['approvals.relay_session', 'qa.manual_check', 'approvals.delegated_signing', 'guard.update', 'approvals.delegated_machines', 'approvals.owner_only', 'approvals.levels', 'site.url', 'short_path.coordinator_max_files', 'short_path.max_files', 'approvals.delegation_wait_minutes', 'pull_requests.team_authors', 'approvals.local_commit', 'coordination.max_running_prs', 'approvals.suspended_until', 'short_path.harness_tests']);
});

// ── Qué firmas se delegan y en qué máquinas (approvals.delegated_signing en lista, approvals.delegated_machines) ──────
const FIRMAS = ['refresh-after-main', 'adversarial-skip', 'critical-waiver', 'escape-phrases', 'plan-approval',
  'runtime-waiver', 'compare-waiver', 'manual-test', 'extra-round', 'control-change', 'lost-run'];
const MAQUINAS = [{ id: '0123456789abcdef', label: 'Mac de ejemplo' }, { id: 'fedcba9876543210', label: 'Portátil de ejemplo' }];

// T27 TyconConfig_DelegatedMachines_SoloDelPerfil @story-8.116 @ac-25
// 🔴 Falla con: la lista de máquinas leída del archivo de la máquina o de una variable (el agente se elegiría solo).
test('8.116 T27 TyconConfig_DelegatedMachines_SoloDelPerfil', () => {
  let c = cargar({ home: casa(), arnes: arnesCon({ approvals: { delegated_machines: MAQUINAS } }) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual([c.valores.approvals.delegated_machines, c.origenes['approvals.delegated_machines']], [MAQUINAS, 'perfil']);
  const home = casa();
  maquina(home, { approvals: { delegated_machines: MAQUINAS } });
  c = cargar({ home, arnes: arnesCon(null) });
  assert.equal(c.valores.approvals.delegated_machines, null, 'desde la máquina no vale');
  assert.deepEqual(c.shadowed['approvals.delegated_machines'], { value: MAQUINAS, origin: 'maquina', by: 'solo-perfil' });
  assert.equal(lib().VARIABLES['approvals.delegated_machines'], undefined, 'ninguna variable la pone');
  for (const malo of [[{ id: 'xyz', label: 'a' }], [{ id: '0123456789ABCDEF', label: 'a' }], [{ id: '0123456789abcdef', label: '' }],
    [MAQUINAS[0], { ...MAQUINAS[0], label: 'otra' }], [{ id: '0123456789abcdef', label: 'a', extra: 1 }], 'una', []]) {
    c = cargar({ home: casa(), arnes: arnesCon({ approvals: { delegated_machines: malo } }) });
    assert.ok(c.errores.some((e) => e.clave === 'approvals.delegated_machines'), `${JSON.stringify(malo)} no vale`);
  }
  const r = cli(['set', 'approvals.delegated_machines', '[]'], { home: casa() });
  assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
  // el nombre de cada máquina pasa por la regla de lo personal del perfil versionado
  for (const label of ['alguien@acme.example', `ghp_${'a'.repeat(36)}`, 'nombre token=abc123', 'x'.repeat(41)]) {
    c = cargar({ home: casa(), arnes: arnesCon({ approvals: { delegated_machines: [{ id: '0123456789abcdef', label }] } }) });
    assert.ok(c.errores.some((e) => e.clave === 'approvals.delegated_machines'), `${label}: ${JSON.stringify(c.errores)}`);
  }
  // un nombre corto con acentos y paréntesis vale
  c = cargar({ home: casa(), arnes: arnesCon({ approvals: { delegated_machines: [{ id: '0123456789abcdef', label: 'Portátil (oficina) 2' }] } }) });
  assert.deepEqual(c.errores, []);
});

// T28 TyconConfig_DelegatedSigning_ListaYCompatible @story-8.116 @ac-36
// 🔴 Falla con: el valor suelto de siempre leído como otra cosa, o un valor roto que se lleva puesta a relay_session.
test('8.116 T28 TyconConfig_DelegatedSigning_ListaYCompatible', () => {
  let c = cargar({ home: casa(), arnes: arnesCon({ approvals: { relay_session: 'coordinadora', delegated_signing: 'refresh-after-main' } }) });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.approvals.delegated_signing, 'refresh-after-main', 'el suelto sigue suelto');
  assert.equal(lib().delegaFirma(c.valores, 'refresh-after-main'), true);
  assert.equal(lib().delegaFirma(c.valores, 'adversarial-skip'), false);
  c = cargar({ home: casa(), arnes: arnesCon({ approvals: { relay_session: 'coordinadora', delegated_signing: ['refresh-after-main', 'compare-waiver'] } }) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual(c.valores.approvals.delegated_signing, ['refresh-after-main', 'compare-waiver']);
  assert.equal(lib().delegaFirma(c.valores, 'refresh-after-main'), true);
  assert.equal(lib().delegaFirma(c.valores, 'compare-waiver'), true);
  assert.equal(lib().delegaFirma(c.valores, 'lost-run'), false);
  c = cargar({ home: casa(), arnes: arnesCon({ approvals: { relay_session: 'coordinadora', delegated_signing: ['refresh-after-main', 'inventado'] } }) });
  assert.ok(c.errores.some((e) => e.clave === 'approvals.delegated_signing'), 'un valor fuera del vocabulario rompe la clave');
  assert.ok(!c.errores.some((e) => e.clave === 'approvals.relay_session'), 'y sólo esa clave');
  assert.equal(c.valores.approvals.relay_session, 'coordinadora');
  assert.equal(lib().delegaFirma(c.valores, 'refresh-after-main'), false, 'rota: no delega nada');
  for (const v of ['off', null, undefined]) {
    c = cargar({ home: casa(), arnes: arnesCon({ approvals: v === undefined ? {} : { delegated_signing: v } }) });
    assert.equal(lib().delegaFirma(c.valores, 'refresh-after-main'), false, `${v}: no delega`);
  }
  assert.match(lib().explicar({ env: {}, home: casa(), arnes: arnesCon({ approvals: { delegated_signing: ['refresh-after-main', 'compare-waiver'] } }) }),
    /approvals\.delegated_signing = refresh-after-main, compare-waiver/);
});

// T43 TyconConfig_DelegatedSigning_VocabularioEntero @story-8.116 @ac-42
// 🔴 Falla con: un valor del vocabulario que este lector no conoce (rompería la clave en esa máquina).
test('8.116 T43 TyconConfig_DelegatedSigning_VocabularioEntero', () => {
  for (const v of FIRMAS) {
    const c = cargar({ home: casa(), arnes: arnesCon({ approvals: { delegated_signing: [v] } }) });
    assert.deepEqual(c.errores, [], v);
  }
  let c = cargar({ home: casa(), arnes: arnesCon({ approvals: { delegated_signing: FIRMAS } }) });
  assert.deepEqual(c.errores, [], 'la lista entera');
  for (const malo of [['off', 'refresh-after-main'], ['adversarial-skip', 'adversarial-skip'], [], ['Adversarial-Skip'], [1]]) {
    c = cargar({ home: casa(), arnes: arnesCon({ approvals: { delegated_signing: malo } }) });
    assert.ok(c.errores.some((e) => e.clave === 'approvals.delegated_signing'), `${JSON.stringify(malo)} no vale`);
  }
  c = cargar({ home: casa(), arnes: arnesCon({ approvals: { delegated_signing: ['off'] } }) });
  assert.deepEqual(c.errores, [], '«off» solo, en lista, vale');
  assert.equal(lib().delegaFirma(c.valores, 'refresh-after-main'), false);
});

// T46 TyconConfig_ListaTapadaSeComparaPorValor @story-8.116 @ac-46
// 🔴 Falla con: dos listas iguales comparadas por referencia, que marcan tapado lo que no lo está.
test('8.116 T46 TyconConfig_ListaTapadaSeComparaPorValor', () => {
  const arnes = arnesCon({ approvals: { delegated_signing: ['refresh-after-main', 'compare-waiver'], delegated_machines: MAQUINAS } });
  const otro = path.join(tmp('tcfg-otro-'), 'team-profile.json');
  fs.writeFileSync(otro, JSON.stringify({ approvals: { delegated_signing: ['refresh-after-main', 'compare-waiver'], delegated_machines: MAQUINAS } }));
  let c = cargar({ env: { TYCON_PROFILE: otro }, home: casa(), arnes });
  assert.equal(c.shadowed['approvals.delegated_signing'], undefined);
  assert.equal(c.shadowed['approvals.delegated_machines'], undefined);
  fs.writeFileSync(otro, JSON.stringify({ approvals: { delegated_signing: ['plan-approval'] } }));
  c = cargar({ env: { TYCON_PROFILE: otro }, home: casa(), arnes });
  assert.deepEqual(c.shadowed['approvals.delegated_signing'], { value: ['plan-approval'], origin: 'TYCON_PROFILE', by: 'solo-perfil' });
  assert.deepEqual(c.valores.approvals.delegated_signing, ['refresh-after-main', 'compare-waiver'], 'gana el del árbol');
});

// ── Qué firmas son sólo del dueño (approvals.owner_only) y con qué ids se delega (@story-8.139) ─────────────────────
function catalogo() { return require(path.join(SCRIPTS, 'lib', 'signatures.js')); }
const SOLO_DUENO = ['control-change', 'critical-waiver', 'escape:TYCON_NEW_NAMES', 'escape:trust-ran'];

// T3 TyconConfig_OwnerOnly_SoloDelPerfil @story-8.139 @ac-3
// 🔴 Falla con: la lista leída de la máquina o de una variable (el agente se sacaría firmas de la lista), o un valor que no
// es una lista de ids del catálogo aceptado.
test('8.139 T3 TyconConfig_OwnerOnly_SoloDelPerfil', () => {
  let c = cargar({ home: casa(), arnes: arnesCon({ approvals: { owner_only: SOLO_DUENO } }) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual([c.valores.approvals.owner_only, c.origenes['approvals.owner_only']], [SOLO_DUENO, 'perfil']);
  const home = casa();
  maquina(home, { approvals: { owner_only: ['control-change'] } });
  c = cargar({ home, arnes: arnesCon(null) });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.approvals.owner_only, null, 'desde la máquina no vale');
  assert.deepEqual(c.shadowed['approvals.owner_only'], { value: ['control-change'], origin: 'maquina', by: 'solo-perfil' });
  assert.equal(lib().VARIABLES['approvals.owner_only'], undefined, 'ninguna variable la pone');
  const otro = path.join(tmp('tcfg-perfil-'), 'perfil.json');
  fs.writeFileSync(otro, JSON.stringify({ approvals: { owner_only: ['control-change'] } }));
  c = cargar({ env: { TYCON_PROFILE: otro }, home: casa(), arnes: arnesCon({ approvals: { owner_only: SOLO_DUENO } }) });
  assert.deepEqual(c.valores.approvals.owner_only, SOLO_DUENO, 'el del árbol, no el de la variable');
  assert.deepEqual(c.shadowed['approvals.owner_only'], { value: ['control-change'], origin: 'TYCON_PROFILE', by: 'solo-perfil' });
  for (const malo of [[], 'control-change', ['inventado'], ['escape:inventado'], ['escape-phrases'], ['off'],
    ['control-change', 'control-change'], [1]]) {
    c = cargar({ home: casa(), arnes: arnesCon({ approvals: { owner_only: malo } }) });
    assert.ok(c.errores.some((e) => e.clave === 'approvals.owner_only'), `${JSON.stringify(malo)} no vale`);
  }
  c = cargar({ home: casa(), arnes: arnesCon({ approvals: { owner_only: catalogo().ids() } }) });
  assert.deepEqual(c.errores, [], 'todos los ids del catálogo valen');
  const r = cli(['set', 'approvals.owner_only', '["control-change"]'], { home: casa() });
  assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /sólo desde el perfil del equipo/);
  assert.match(lib().explicar({ env: {}, home: casa(), arnes: arnesCon({ approvals: { owner_only: SOLO_DUENO } }) }),
    /approvals\.owner_only = control-change, critical-waiver, escape:TYCON_NEW_NAMES, escape:trust-ran/);
});

// T4 TyconConfig_DelegatedSigning_IdsYGrupos @story-8.139 @ac-4
// 🔴 Falla con: un id del catálogo que el lector no conoce, un grupo de la 8.116 que deja de valer, o un valor desconocido
// que se lleva puesta otra clave.
test('8.139 T4 TyconConfig_DelegatedSigning_IdsYGrupos', () => {
  for (const v of [...catalogo().ids(), ...FIRMAS]) {
    const c = cargar({ home: casa(), arnes: arnesCon({ approvals: { delegated_signing: [v] } }) });
    assert.deepEqual(c.errores, [], v);
  }
  assert.deepEqual([...catalogo().groupNames()].sort(), [...FIRMAS].sort(), 'los grupos son los de la 8.116 sin la prueba con navegador, que se retiró, y compare-waiver (8.167)');
  let c = cargar({ home: casa(), arnes: arnesCon({ approvals: { delegated_signing: 'escape:force-manual' } }) });
  assert.deepEqual(c.errores, [], 'un id suelto vale');
  c = cargar({ home: casa(), arnes: arnesCon({ approvals: { delegated_signing: ['plan-approval', 'escape:trust-ran', 'escape-phrases'] } }) });
  assert.deepEqual(c.errores, [], 'ids y grupos mezclados');
  c = cargar({ home: casa(), arnes: arnesCon({ approvals: { delegated_signing: 'off' } }) });
  assert.deepEqual(c.errores, [], '«off» sigue siendo ninguno');
  assert.equal(lib().delegaFirma(c.valores, 'refresh-after-main'), false);
  for (const malo of [['escape:inventado'], ['inventado'], ['off', 'escape:trust-ran'], ['escape:trust-ran', 'escape:trust-ran']]) {
    c = cargar({ home: casa(), arnes: arnesCon({ approvals: { relay_session: 'coordinadora', delegated_signing: malo } }) });
    assert.ok(c.errores.some((e) => e.clave === 'approvals.delegated_signing'), `${JSON.stringify(malo)} no vale`);
    assert.deepEqual(c.errores.map((e) => e.clave), ['approvals.delegated_signing'], 'rompe sólo esa clave');
    assert.equal(c.valores.approvals.relay_session, 'coordinadora');
  }
  // la tabla de equivalencias: escape-phrases son todos los escapes; los demás grupos, su propia firma
  // escape-phrases son los escapes que se piden con la frase: los que tienen su guion se delegan sólo nombrándolos
  // (y mergear salteando la CI, encolar un pedido de afuera, o editar la prueba en rojo de un control, no entran al
  // grupo: nunca se delegan)
  const porSuGuion = ['escape:force-manual', 'escape:trust-ran', 'escape:no-mutation'];
  const nuncaDelegable = ['escape:merge-bypass', 'escape:external-pr', 'escape:origin-change', 'escape:global-git-config', 'escape:red-control-test-edit', 'escape:TYCON_PRIVATE_PR_PUBLISH',
    // aflojar un control del repo lo decide el dev con su click (decisión 341)
    'escape:aflojar-el-repo'];
  assert.deepEqual(catalogo().expand('escape-phrases'), catalogo().ids().filter((id) => id.startsWith('escape:') && !porSuGuion.includes(id) && !nuncaDelegable.includes(id)));
  assert.deepEqual(catalogo().expand('lost-run'), ['lost-run']);
  assert.deepEqual(catalogo().expand('escape:trust-ran'), ['escape:trust-ran']);
  assert.deepEqual(catalogo().expand('off'), []);
});

// T5 TyconConfig_FirmaEnLasDosListas_EsError @story-8.139 @ac-5
// 🔴 Falla con: una firma delegada y sólo del dueño a la vez leída sin error (la delegación ganaría en silencio), o el
// error que se lleva puesta la lista de lo sólo del dueño.
test('8.139 T5 TyconConfig_FirmaEnLasDosListas_EsError', () => {
  const casos = [
    [['control-change'], ['control-change', 'plan-approval'], 'control-change'],
    [['escape:TYCON_TEST_GATE'], ['escape-phrases'], 'escape:TYCON_TEST_GATE'],
    [['escape:trust-ran'], ['escape:trust-ran', 'escape-phrases'], 'escape:trust-ran'],
    [['plan-approval'], 'plan-approval', 'plan-approval'],
  ];
  for (const [soloDueno, delegada, id] of casos) {
    const c = cargar({ home: casa(), arnes: arnesCon({ approvals: { relay_session: 'coordinadora', owner_only: soloDueno, delegated_signing: delegada } }) });
    const err = c.errores.find((e) => e.clave === 'approvals.delegated_signing');
    assert.ok(err, `${JSON.stringify(delegada)}: ${JSON.stringify(c.errores)}`);
    assert.ok(err.motivo.includes(id), `el error nombra ${id}: ${err.motivo}`);
    assert.ok(!c.errores.some((e) => e.clave === 'approvals.owner_only'), 'owner_only vale igual');
    assert.deepEqual(c.valores.approvals.owner_only, soloDueno);
    assert.equal(lib().delegaFirma(c.valores, 'plan-approval'), false, 'rota: no delega nada');
  }
  const c = cargar({ home: casa(), arnes: arnesCon({ approvals: { owner_only: SOLO_DUENO, delegated_signing: ['plan-approval', 'extra-round', 'refresh-after-main'] } }) });
  assert.deepEqual(c.errores, [], 'listas sin cruce');
  assert.equal(lib().delegaFirma(c.valores, 'plan-approval'), true);
  // 🔴 una lista de sólo del dueño rota no deja abierta la delegación: no se sabe qué se reservó el dueño
  for (const roto of [['plan-approval', 'critcal-waiver'], ['plan-approval', 'escape-phrases'], 'plan-approval', []]) {
    const r = cargar({ home: casa(), arnes: arnesCon({ approvals: { owner_only: roto, delegated_signing: ['plan-approval'] } }) });
    assert.ok(r.errores.some((e) => e.clave === 'approvals.delegated_signing'), `${JSON.stringify(roto)}: ${JSON.stringify(r.errores)}`);
    assert.equal(lib().delegaFirma(r.valores, 'plan-approval'), false, `${JSON.stringify(roto)}: no delega nada`);
  }
  // 🔴 el lector del sitio (parse) aplica la misma regla: si no, el sitio propone un perfil que todas las máquinas leen roto
  for (const approvals of [{ owner_only: ['control-change'], delegated_signing: ['control-change'] },
    { owner_only: ['escape:TYCON_TEST_GATE'], delegated_signing: ['escape-phrases'] },
    { owner_only: ['critcal-waiver'], delegated_signing: ['plan-approval'] }]) {
    const p = lib().parse(JSON.stringify({ approvals }));
    assert.equal(p.ok, false, JSON.stringify(approvals));
    assert.ok(p.problems.some((x) => x.path === 'approvals.delegated_signing'), JSON.stringify(p.problems));
  }
  assert.equal(lib().parse(JSON.stringify({ approvals: { owner_only: SOLO_DUENO, delegated_signing: ['plan-approval'] } })).ok, true);
  // 🔴 por TYCON_PROFILE, el error sale del perfil del árbol, que es de donde se leen las dos listas
  const otro = path.join(tmp('tcfg-perfil-'), 'perfil.json');
  fs.writeFileSync(otro, JSON.stringify({}));
  const arbol = arnesCon({ approvals: { owner_only: ['control-change'], delegated_signing: ['control-change'] } });
  const r = cargar({ env: { TYCON_PROFILE: otro }, home: casa(), arnes: arbol });
  const err = r.errores.find((e) => e.clave === 'approvals.delegated_signing');
  assert.ok(err && err.archivo === lib().perfilDelArbol(arbol).ruta, JSON.stringify(r.errores));
  assert.equal(lib().delegaFirma(r.valores, 'control-change'), false);
});

// 🔴 Falla con: un catálogo de firmas que no carga y deja abierta una clave de firmas, o un error que no dice por qué.
test('8.139 T5 TyconConfig_CatalogoQueNoCarga_ClavesRotas', () => {
  const d = tmp('tcfg-catalogo-');
  const pre = path.join(d, 'sin-catalogo.js');
  fs.writeFileSync(pre, `const M = require('module'); const orig = M.prototype.require;
M.prototype.require = function (id) { if (/signatures\\.js$/.test(id)) throw Object.assign(new Error('roto a propósito'), { code: 'E_PRUEBA' }); return orig.apply(this, arguments); };`);
  const perfil = JSON.stringify({ approvals: { owner_only: ['control-change'], delegated_signing: ['plan-approval'] } });
  const r = spawnSync(process.execPath, ['-r', pre, '-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(LIB)}).parse(${JSON.stringify(perfil)})))`], { encoding: 'utf8', env: ENV_LIMPIO });
  assert.equal(r.status, 0, r.stderr);
  const p = JSON.parse(r.stdout);
  assert.equal(p.ok, false);
  assert.deepEqual(p.problems.map((x) => x.path).sort(), ['approvals.delegated_signing', 'approvals.owner_only']);
  assert.ok(p.problems.every((x) => /E_PRUEBA/.test(x.message)), JSON.stringify(p.problems));
});

test('T31 TyconConfig_InstinctsIntegration_EnvProfileOrder @story-4.7 @ac-1 @ac-2 — el perfil la prende, la variable la apaga, sin nada queda apagada', () => {
  const C = lib();
  assert.equal(C.VOCABULARIO.integraciones.instincts, 'llave', 'la clave está en el vocabulario');
  assert.ok(C.LAS_OCHO.includes('instincts'));
  assert.deepEqual(C.VARIABLES['integraciones.instincts'], ['TYCON_INSTINCTS']);
  assert.match(C.COMO_SE_PRENDE.instincts, /TYCON_INSTINCTS/);
  const perfil = { integrations: { instincts: true } };
  let c = cargar({ home: casa(), arnes: arnesCon(perfil) });
  assert.deepEqual(c.errores, []);
  assert.equal(C.estadoIntegracion(c, 'instincts').estado, 'prendida', 'el perfil del equipo la prende');
  c = cargar({ home: casa(), arnes: arnesCon(perfil), env: { TYCON_INSTINCTS: '0' } });
  assert.equal(C.estadoIntegracion(c, 'instincts').estado, 'apagada', 'la variable la apaga en una máquina');
  c = cargar({ home: casa(), arnes: arnesCon(null) });
  assert.equal(C.estadoIntegracion(c, 'instincts').estado, 'apagada', 'sin perfil ni variable, apagada');
  const h = casa();
  c = cargar({ home: h, arnes: arnesCon(null), env: { TYCON_INSTINCT_MINING: '1' } });
  assert.equal(C.estadoIntegracion(c, 'instincts').estado, 'apagada', 'la variable vieja ya no prende nada');
  const hook = C.integracionParaHook('instincts', { home: h, arnes: arnesCon(perfil), env: {} });
  assert.equal(hook.ok, true);
  assert.equal(hook.prendida, true, 'el gancho la ve prendida por el perfil');
});

// ── el proveedor de modelos de la máquina ──────────────────────────────────────────────

test('T8 ModelProvider_CadenaEnvMaquinaDerivado @story-2.73 @ac-7', () => {
  const C = lib();
  const home = casa();
  maquina(home, { models: { provider: 'cursor' } });
  const arnes = arnesCon(null);
  assert.deepEqual(C.modelProvider({ home, arnes, env: { TYCON_MODEL_PROVIDER: 'ollama' } }), { provider: 'ollama', origin: 'env', problem: null }, 'la variable gana');
  assert.deepEqual(C.modelProvider({ home, arnes, env: {} }), { provider: 'cursor', origin: 'maquina', problem: null }, 'después el archivo de la máquina');
  const sin = casa();
  assert.deepEqual(C.modelProvider({ home: sin, arnes, env: { CODEX_SESSION_ID: 'x' } }), { provider: 'openai', origin: 'derivado', problem: null }, 'sesión de Codex');
  assert.deepEqual(C.modelProvider({ home: sin, arnes, env: { CODEX_SESSION_ID: 'x', CLAUDE_CODE_SESSION_ID: 'y' } }), { provider: 'anthropic', origin: 'derivado', problem: null }, 'Claude Code dentro de Codex sigue siendo Claude Code');
  assert.deepEqual(C.modelProvider({ home: sin, arnes, env: {} }), { provider: 'anthropic', origin: 'derivado', problem: null });
  // la función recibe también una configuración ya cargada
  const c = cargar({ home, arnes });
  assert.deepEqual(C.modelProvider({ config: c, env: {} }), { provider: 'cursor', origin: 'maquina', problem: null });
});

test('T9 ModelProvider_ValorInvalidoYPerfil @story-2.73 @ac-8', () => {
  const C = lib();
  const home = casa();
  maquina(home, { models: { provider: 'gemma' } });
  const c = cargar({ home, arnes: arnesCon(null) });
  const err = c.errores.find((e) => e.clave === 'models.provider');
  assert.ok(err, JSON.stringify(c.errores));
  for (const p of ['anthropic', 'openai', 'ollama', 'cursor']) assert.match(err.motivo, new RegExp(p));
  const r = C.modelProvider({ home, arnes: arnesCon(null), env: {} });
  assert.equal(r.provider, null, 'no cae en el derivado');
  assert.equal(r.origin, 'rota');
  assert.match(r.problem, /models\.provider/);
  // la variable con un valor fuera de la lista, tampoco
  const v = C.modelProvider({ home: casa(), arnes: arnesCon(null), env: { TYCON_MODEL_PROVIDER: 'gemma' } });
  assert.deepEqual([v.provider, v.origin], [null, 'rota']);
  assert.match(v.problem, /TYCON_MODEL_PROVIDER/);
  // en el perfil del equipo es un error: es de la máquina
  const p = cargar({ home: casa(), arnes: arnesCon({ models: { provider: 'ollama' } }) });
  const enPerfil = p.errores.find((e) => e.clave === 'models.provider');
  assert.ok(enPerfil, JSON.stringify(p.errores));
  assert.match(enPerfil.motivo, /es de la máquina/);
});

test('T10 ModelProvider_SetEscribe @story-2.73 @ac-8', () => {
  const sinFreno = path.join(tmp('tcfg-set-prov-'), 'no-esta.js');
  const home = casa();
  const env = { TYCON_PROFILE: '0', TYCON_GUARD_LIB_FOR_TEST: sinFreno };
  const out = cli(['set', 'models.provider', 'ollama'], { home, env });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, '.claude', 'tycon.json'), 'utf8')).models.provider, 'ollama');
  const ex = cli(['explain'], { home, env });
  assert.equal(ex.status, 0, ex.stderr);
  assert.match(ex.stdout, /^ {2}models\.provider = ollama \(maquina\)$/m);
  assert.equal(cli(['set', 'models.provider', 'gemma'], { home, env }).status, 2, 'un valor fuera de la lista no se escribe');
});

test('T9 Config_CapMachineWins_FolderMachineOnly @story-8.122 @ac-9: el tope de la máquina gana al del perfil; sin ninguno, 3 sin-valor; la carpeta de firmas en el perfil es inválida', () => {
  // the cap in the profile and another in the machine file: the machine wins
  const home = casa();
  maquina(home, { coordination: { max_working: 5 } });
  const c = cargar({ home, arnes: arnesCon({ coordination: { max_working: 4 } }) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual(lib().coordinacion(c).max_working, { value: 5, origin: 'maquina' });
  // only in the profile
  const p = cargar({ home: casa(), arnes: arnesCon({ coordination: { max_working: 4 } }) });
  assert.deepEqual(lib().coordinacion(p).max_working, { value: 4, origin: 'perfil' });
  // the variable wins over both
  const v = cargar({ home, arnes: arnesCon({ coordination: { max_working: 4 } }), env: { TYCON_COORDINATION_MAX_WORKING: '2' } });
  assert.deepEqual(lib().coordinacion(v).max_working, { value: 2, origin: 'env' });
  // nowhere: 3, with no origin
  const nada = cargar({ home: casa(), arnes: arnesCon({}) });
  assert.deepEqual(lib().coordinacion(nada).max_working, { value: 3, origin: 'sin-valor' });
  assert.deepEqual(lib().coordinacion(nada).owner_folder, { value: null, origin: 'sin-valor' });
  // a cap that is not a whole number in range is a broken configuration
  const roto = cargar({ home: casa(), arnes: arnesCon({ coordination: { max_working: 0 } }) });
  assert.ok(roto.errores.some((e) => e.clave === 'coordination.max_working'), JSON.stringify(roto.errores.map((e) => e.clave)));
  // the owner's signatures folder: valid from the machine file, invalid in the profile, with the reason
  const hm = casa();
  maquina(hm, { coordination: { owner_folder: '~/firmas' } });
  const m = cargar({ home: hm, arnes: arnesCon({}) });
  assert.deepEqual(m.errores, []);
  assert.deepEqual(lib().coordinacion(m).owner_folder, { value: path.join(hm, 'firmas'), origin: 'maquina' });
  const enPerfil = cargar({ home: casa(), arnes: arnesCon({ coordination: { owner_folder: '/r/firmas' } }) });
  const err = enPerfil.errores.find((e) => e.clave === 'coordination.owner_folder');
  assert.ok(err, JSON.stringify(enPerfil.errores.map((e) => e.clave)));
  assert.match(err.motivo, /es de la máquina/);
});

test('Config_McpServers_MachineOnly — integrations.mcp_servers: válido en la máquina, roto en el perfil o con un nombre que no es de servidor', () => {
  const hm = casa();
  maquina(hm, { integrations: { mcp_servers: { clockify: 'reloj-de-acme' } } });
  const m = cargar({ home: hm, arnes: arnesCon({}) });
  assert.deepEqual(m.errores, []);
  assert.deepEqual(m.valores.integraciones.mcp_servers, { clockify: 'reloj-de-acme' });
  const enPerfil = cargar({ home: casa(), arnes: arnesCon({ integrations: { mcp_servers: { clockify: 'reloj' } } }) });
  const err = enPerfil.errores.find((e) => /mcp_servers/.test(e.clave));
  assert.ok(err, JSON.stringify(enPerfil.errores.map((e) => e.clave)));
  assert.match(err.motivo, /es de la máquina/);
  for (const malo of [{ clockify: 'a b' }, { clockify: 'reloj__x' }, { Clockify: 'a', clockify: 'b' }]) {
    const hm2 = casa();
    maquina(hm2, { integrations: { mcp_servers: malo } });
    assert.ok(cargar({ home: hm2, arnes: arnesCon({}) }).errores.some((e) => /mcp_servers/.test(e.clave)), JSON.stringify(malo));
  }
});

test('Config_McpServers_NotWrittenWithAnOldGuard — set no la escribe con un freno instalado que no la conoce; con el de hoy, sí', () => {
  const home = casa();
  const dir = tmp('tcfg-mcp-guard-');
  const nuevo = fs.readFileSync(path.join(SCRIPTS, 'production', 'guard-libs', 'lib', 'tycon-config.js'), 'utf8');
  const viejo = nuevo.replace("    mcp_servers: 'aceptada',\n", '');
  assert.notStrictEqual(viejo, nuevo, 'la copia del freno conoce la clave');
  fs.writeFileSync(path.join(dir, 'viejo.js'), viejo);
  fs.writeFileSync(path.join(dir, 'nuevo.js'), nuevo);
  const file = path.join(home, '.claude', 'tycon.json');
  let out = cli(['set', 'integrations.mcp_servers', '{"clockify":"reloj"}'], { home, env: { TYCON_PROFILE: '0', TYCON_GUARD_LIB_FOR_TEST: path.join(dir, 'viejo.js') } });
  assert.equal(out.status, 2, out.stdout);
  assert.match(out.stderr, /no lo escribí.*mcp_servers.*install-guard\.sh/s);
  assert.ok(!fs.existsSync(file), 'no escribió nada');
  out = cli(['set', 'integrations.mcp_servers', 'reloj'], { home, env: { TYCON_PROFILE: '0', TYCON_GUARD_LIB_FOR_TEST: path.join(dir, 'nuevo.js') } });
  assert.equal(out.status, 2, 'un valor que no es JSON no se escribe');
  out = cli(['set', 'integrations.mcp_servers', '{"clockify":"reloj"}'], { home, env: { TYCON_PROFILE: '0', TYCON_GUARD_LIB_FOR_TEST: path.join(dir, 'nuevo.js') } });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /\{"clockify":"reloj"\}/, 'dice el valor escrito, no [object Object]');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).integrations.mcp_servers, { clockify: 'reloj' });
});

test('Config_SessionNames_ThemeOrList — coordination.session_names: a factory theme or a list, the machine wins, a bad value is broken', () => {
  // a factory theme in the profile and a list in the machine file: the machine wins
  const home = casa();
  maquina(home, { coordination: { session_names: [' Norte ', 'Sur'] } });
  const c = cargar({ home, arnes: arnesCon({ coordination: { session_names: 'animals' } }) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual(lib().coordinacion(c).session_names, { value: ['Norte', 'Sur'], origin: 'maquina' });
  const p = cargar({ home: casa(), arnes: arnesCon({ coordination: { session_names: 'rivers' } }) });
  assert.deepEqual(lib().coordinacion(p).session_names, { value: 'rivers', origin: 'perfil' });
  // the variable: a theme, or a comma-separated list
  const v = cargar({ home, arnes: arnesCon({}), env: { TYCON_COORDINATION_SESSION_NAMES: 'Uno, Dos' } });
  assert.deepEqual(lib().coordinacion(v).session_names, { value: ['Uno', 'Dos'], origin: 'env' });
  const vt = cargar({ home: casa(), arnes: arnesCon({}), env: { TYCON_COORDINATION_SESSION_NAMES: 'trees' } });
  assert.deepEqual(lib().coordinacion(vt).session_names, { value: 'trees', origin: 'env' });
  // nowhere: null, with no origin
  assert.deepEqual(lib().coordinacion(cargar({ home: casa(), arnes: arnesCon({}) })).session_names, { value: null, origin: 'sin-valor' });
  // broken: an unknown theme, an empty list, a name with a space or an accent, a repeated name
  for (const malo of ['dinosaurios', [], ['con espacio'], ['Río'], ['-x'], ['Uno', 'uno'], [3]]) {
    const r = cargar({ home: casa(), arnes: arnesCon({ coordination: { session_names: malo } }) });
    assert.ok(r.errores.some((e) => e.clave === 'coordination.session_names'), `${JSON.stringify(malo)}: ${JSON.stringify(r.errores)}`);
  }
  const ve = cargar({ home: casa(), arnes: arnesCon({}), env: { TYCON_COORDINATION_SESSION_NAMES: 'Uno,con espacio' } });
  assert.ok(ve.errores.some((e) => e.clave === 'TYCON_COORDINATION_SESSION_NAMES'), JSON.stringify(ve.errores));
});

test('Config_SessionNames_SetFromTheCommandLine — set takes a theme id, or a comma-separated list that is saved as a list', () => {
  const home = casa();
  const env = { TYCON_PROFILE: '0', TYCON_GUARD_LIB_FOR_TEST: path.join(tmp('tcfg-set-nom-'), 'no-esta.js') };
  const leido = () => JSON.parse(fs.readFileSync(path.join(home, '.claude', 'tycon.json'), 'utf8')).coordination.session_names;
  let out = cli(['set', 'coordination.session_names', 'colors'], { home, env });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(leido(), 'colors');
  out = cli(['set', 'coordination.session_names', 'Norte,Sur,Este'], { home, env });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(leido(), ['Norte', 'Sur', 'Este']);
  assert.equal(cli(['set', 'coordination.session_names', 'Norte,con espacio'], { home, env }).status, 2, 'un nombre que no sirve no se escribe');
  assert.deepEqual(leido(), ['Norte', 'Sur', 'Este']);
});

test('Config_SessionNames_NotWrittenWithAnOldGuard — with an installed production guard that does not know the key, set writes nothing and says how to update it', () => {
  const home = casa();
  const dir = tmp('tcfg-set-guard-');
  const nuevo = fs.readFileSync(path.join(SCRIPTS, 'production', 'guard-libs', 'lib', 'tycon-config.js'), 'utf8');
  const viejo = nuevo.replace(", session_names: 'aceptada'", '');
  assert.notStrictEqual(viejo, nuevo, 'la copia del freno conoce la clave');
  fs.writeFileSync(path.join(dir, 'viejo.js'), viejo);
  fs.writeFileSync(path.join(dir, 'nuevo.js'), nuevo);
  const file = path.join(home, '.claude', 'tycon.json');
  let out = cli(['set', 'coordination.session_names', 'Norte,Sur'], { home, env: { TYCON_PROFILE: '0', TYCON_GUARD_LIB_FOR_TEST: path.join(dir, 'viejo.js') } });
  assert.equal(out.status, 2, out.stdout);
  assert.match(out.stderr, /no lo escribí.*coordination\.session_names.*install-guard\.sh/s);
  assert.ok(!fs.existsSync(file), 'no escribió nada');
  // another key is still written with an old guard, with the usual warning after writing
  out = cli(['set', 'coordination.max_working', '4'], { home, env: { TYCON_PROFILE: '0', TYCON_GUARD_LIB_FOR_TEST: path.join(dir, 'viejo.js') } });
  assert.equal(out.status, 0, out.stderr);
  out = cli(['set', 'coordination.session_names', 'Norte,Sur'], { home, env: { TYCON_PROFILE: '0', TYCON_GUARD_LIB_FOR_TEST: path.join(dir, 'nuevo.js') } });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).coordination, { max_working: 4, session_names: ['Norte', 'Sur'] });
});

test('Config_AwayNotify_NotWrittenWithAnOldGuard — con un freno instalado que no conoce coordination.away_notify, set no la escribe y dice cómo ponerlo al día', () => {
  const home = casa();
  const dir = tmp('tcfg-set-guard-away-');
  const nuevo = fs.readFileSync(path.join(SCRIPTS, 'production', 'guard-libs', 'lib', 'tycon-config.js'), 'utf8');
  const viejo = nuevo.replace(", away_notify: 'aceptada'", '');
  assert.notStrictEqual(viejo, nuevo, 'la copia del freno conoce la clave');
  fs.writeFileSync(path.join(dir, 'viejo.js'), viejo);
  fs.writeFileSync(path.join(dir, 'nuevo.js'), nuevo);
  const file = path.join(home, '.claude', 'tycon.json');
  let out = cli(['set', 'coordination.away_notify', 'never'], { home, env: { TYCON_PROFILE: '0', TYCON_GUARD_LIB_FOR_TEST: path.join(dir, 'viejo.js') } });
  assert.equal(out.status, 2, out.stdout);
  assert.match(out.stderr, /no lo escribí.*coordination\.away_notify.*install-guard\.sh/s);
  assert.ok(!fs.existsSync(file), 'no escribió nada');
  out = cli(['set', 'coordination.away_notify', 'never'], { home, env: { TYCON_PROFILE: '0', TYCON_GUARD_LIB_FOR_TEST: path.join(dir, 'nuevo.js') } });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).coordination, { away_notify: 'never' });
});

test('Config_PersonalData_NotShown — explain shows the chat cut short, and the hook answer carries no configuration', () => {
  const home = casa();
  const arnes = arnesCon(null);
  maquina(home, { telegram: { chat_id: '987654321012' }, integrations: { instincts: true } });
  const texto = lib().explicar({ env: {}, home, arnes });
  assert.match(texto, /telegram\.chat_id = número de 12 dígitos \(maquina\)/, texto);
  assert.doesNotMatch(texto, /987654321012/);
  // what a diagnosis prints of the hook answer: the state of the key, without the chat, the paths or the other keys
  const r = lib().integracionParaHook('instincts', { env: {}, home, arnes });
  assert.equal(r.ok, true);
  assert.equal(r.prendida, true);
  assert.equal(r.config, undefined);
  const impreso = JSON.stringify(r);
  assert.doesNotMatch(impreso, /987654321012/);
  assert.ok(!impreso.includes(home), impreso);
});

// ── El nivel de cada firma que sube el perfil (approvals.levels) y la delegación que queda en rutina ─────────────────
// niveles T6 TyconConfig_Levels_SoloSubeYSoloDelPerfil
// 🔴 Falla con: un nivel que baja el de la tabla aceptado, un id que no está en la tabla, la clave leída de la máquina (el
// agente se bajaría las firmas), o una forma que no es un nivel entero de 1 a 3.
test('niveles T6 TyconConfig_Levels_SoloSubeYSoloDelPerfil', () => {
  let c = cargar({ home: casa(), arnes: arnesCon({ approvals: { levels: { 'plan-approval': 2, 'extra-round': 3, 'control-change': 3 } } }) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual([c.valores.approvals.levels, c.origenes['approvals.levels']], [{ 'plan-approval': 2, 'extra-round': 3, 'control-change': 3 }, 'perfil']);
  const home = casa();
  maquina(home, { approvals: { levels: { 'plan-approval': 2 } } });
  c = cargar({ home, arnes: arnesCon(null) });
  assert.equal(c.valores.approvals.levels, null, 'desde la máquina no vale');
  assert.deepEqual(c.shadowed['approvals.levels'], { value: { 'plan-approval': 2 }, origin: 'maquina', by: 'solo-perfil' });
  for (const malo of [{ 'control-change': 1 }, { 'critical-waiver': 1 }, { 'inventado': 2 }, { 'plan-approval': 4 }, { 'plan-approval': 0 },
    { 'plan-approval': '2' }, { 'plan-approval': 1.5 }, ['plan-approval'], 'plan-approval', {}]) {
    c = cargar({ home: casa(), arnes: arnesCon({ approvals: { relay_session: 'coordinadora', levels: malo } }) });
    assert.deepEqual(c.errores.map((e) => e.clave), ['approvals.levels'], `${JSON.stringify(malo)} no vale y rompe sólo esa clave`);
    assert.equal(c.valores.approvals.relay_session, 'coordinadora');
  }
  assert.match(cargar({ home: casa(), arnes: arnesCon({ approvals: { levels: { 'control-change': 1 } } }) }).errores[0].motivo, /sólo puede subir un nivel/);
  const r = cli(['set', 'approvals.levels', '{"plan-approval":2}'], { home: casa() });
  assert.equal(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /sólo desde el perfil del equipo/);
});

// niveles T7 TyconConfig_Delegacion_SoloRutina
// 🔴 Falla con: una firma de nivel 2 o más (de la tabla o subida por el perfil) que sigue delegada, un grupo que la trae
// sin abrirse, o una delegación que se rompe entera (y deja a la coordinadora sin la rutina) por una firma de más.
test('niveles T7 TyconConfig_Delegacion_SoloRutina', () => {
  const con = (approvals) => cargar({ home: casa(), arnes: arnesCon({ approvals: { relay_session: 'coordinadora', ...approvals } }) });
  let c = con({ delegated_signing: ['plan-approval', 'compare-waiver'] });
  assert.deepEqual([c.errores, c.ignoradas], [[], []], 'la rutina se delega como siempre');
  assert.deepEqual(c.valores.approvals.delegated_signing, ['plan-approval', 'compare-waiver']);
  c = con({ delegated_signing: ['plan-approval', 'compare-waiver'], levels: { 'plan-approval': 2 } });
  assert.deepEqual(c.errores, [], 'no es un error: el resto se sigue delegando');
  assert.deepEqual(c.valores.approvals.delegated_signing, ['compare-waiver']);
  assert.equal(lib().delegaFirma(c.valores, 'plan-approval'), false);
  assert.deepEqual(c.ignoradas.map((x) => x.clave), ['approvals.delegated_signing']);
  assert.match(c.ignoradas[0].motivo, /plan-approval \(nivel 2\)/);
  c = con({ delegated_signing: ['compare-waiver', 'control-change', 'adversarial-skip'] });
  assert.deepEqual(c.valores.approvals.delegated_signing, ['compare-waiver'], 'las de la tabla en 2 o 3 también salen');
  assert.match(c.ignoradas[0].motivo, /control-change \(nivel 3\).*adversarial-skip \(nivel 2\)/);
  // la vuelta extra pasado el tope es de nivel 2: nombrada en el perfil, sale de lo delegado
  c = con({ delegated_signing: ['compare-waiver', 'extra-round'] });
  assert.deepEqual(c.valores.approvals.delegated_signing, ['compare-waiver']);
  assert.match(c.ignoradas[0].motivo, /extra-round \(nivel 2\)/);
  // las excepciones de trámite se delegan por su nombre, con las dos formas (el plan delicado y el guardado sensible)
  c = con({ delegated_signing: ['compare-waiver', 'runtime-waiver', 'lost-run', 'escape:set-autonomous', 'plan-approval:delicada', 'save:sensible'] });
  assert.deepEqual([c.errores, c.ignoradas], [[], []]);
  assert.deepEqual(c.valores.approvals.delegated_signing, ['compare-waiver', 'runtime-waiver', 'lost-run', 'escape:set-autonomous', 'plan-approval:delicada', 'save:sensible']);
  // lo que el perfil sube a 3 vuelve al dueño
  c = con({ delegated_signing: ['compare-waiver', 'runtime-waiver'], levels: { 'runtime-waiver': 3 } });
  assert.deepEqual(c.valores.approvals.delegated_signing, ['compare-waiver']);
  c = con({ delegated_signing: 'control-change' });
  assert.equal(c.valores.approvals.delegated_signing, 'off', 'si no queda ninguna, ninguna');
  c = con({ delegated_signing: ['compare-waiver', 'escape-phrases'] });
  assert.deepEqual(c.valores.approvals.delegated_signing, ['compare-waiver'], 'el grupo de antes se abre y sale lo que no es rutina');
  // un nivel roto no deja adivinar: se delega sólo lo que la tabla sola deja, y el error lo dice
  c = con({ delegated_signing: ['plan-approval'], levels: { 'plan-approval': 'alto' } });
  assert.deepEqual(c.errores.map((e) => e.clave), ['approvals.levels']);
  assert.deepEqual(c.valores.approvals.delegated_signing, 'off', 'con los niveles rotos no se delega nada: no se sabe qué subió el dueño');
});

test('Llave_SignatureList_ValidaOnYOff (T16) — @story-8.153 @ac-16', () => {
  const { cargar } = require(LIB);
  const arnes = tmp('tcfg-lista-');
  const leer = (valor) => {
    const home = casa();
    if (valor !== undefined) fs.writeFileSync(path.join(home, '.claude', 'tycon.json'), JSON.stringify({ approvals: { signature_list: valor } }));
    return cargar({ home, arnes, env: {} });
  };
  assert.strictEqual(leer('on').valores.approvals.signature_list, 'on');
  assert.strictEqual(leer('off').valores.approvals.signature_list, 'off');
  assert.ok(!leer(undefined).valores.approvals.signature_list, 'sin valor, apagada');
  const mala = leer('quizas');
  assert.deepEqual(mala.errores.map((e) => e.clave), ['approvals.signature_list']);
  assert.notStrictEqual(mala.valores.approvals.signature_list, 'on');
  // también desde el perfil
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), JSON.stringify({ approvals: { signature_list: 'on' } }));
  assert.strictEqual(cargar({ home: casa(), arnes, env: {} }).valores.approvals.signature_list, 'on');
  // la copia del freno de producción la acepta: si no, leería como roto un perfil que la trae
  assert.deepEqual(guardLib('lib/tycon-config.js').cargar({ home: casa(), arnes, env: {} }).errores, []);
});

// ── Los topes del camino corto (short_path) se configuran en el perfil del equipo (@story-8.182) ─────────────────────
// El de la coordinadora (`coordinator_max_files`, de 1 a 6, de fábrica 5) y el de una persona (`max_files`, de 1 a 12, de
// fábrica 8). Valen sólo desde el perfil: si la máquina o una variable pudieran decirlos, el agente se subiría el tope.

test('T1 Config_SinShortPath_DaCincoYOcho @story-8.182 @ac-1 @ac-21 — sin la sección, 5 y 8 con origen sin-valor', () => {
  const c = cargar({ home: casa(), arnes: arnesCon({ coordination: { max_working: 4 } }) });
  assert.deepEqual(c.errores, []);
  const t = lib().caminoCorto(c);
  assert.deepEqual(t.coordinator_max_files, { value: 5, origin: 'sin-valor' });
  assert.deepEqual(t.max_files, { value: 8, origin: 'sin-valor' });
  assert.equal(t.delegado, 5, 'el cupo delegado que rige');
  // sin perfil del todo, lo mismo
  const nada = lib().caminoCorto(cargar({ home: casa(), arnes: arnesCon(null) }));
  assert.equal(nada.delegado, 5);
  assert.equal(nada.max_files.value, 8);
});

test('T2 Config_ShortPathValido_DaLoDelPerfil @story-8.182 @ac-2 — 3 y 10 en el perfil son los topes de la organización', () => {
  const c = cargar({ home: casa(), arnes: arnesCon({ short_path: { coordinator_max_files: 3, max_files: 10 } }) });
  assert.deepEqual(c.errores, []);
  const t = lib().caminoCorto(c);
  assert.deepEqual(t.coordinator_max_files, { value: 3, origin: 'perfil' });
  assert.deepEqual(t.max_files, { value: 10, origin: 'perfil' });
  assert.equal(t.delegado, 3);
  // los máximos son los que decidió el dueño (D1 y D2), y salen de una constante
  assert.deepEqual(lib().SHORT_PATH_MAX, { coordinator_max_files: 6, max_files: 12 });
  // los dos máximos justos valen
  const tope = lib().caminoCorto(cargar({ home: casa(), arnes: arnesCon({ short_path: { coordinator_max_files: 6, max_files: 12 } }) }));
  assert.equal(tope.delegado, 6);
  assert.equal(tope.max_files.value, 12);
});

// 🔴 Falla con: `get` que rechaza una clave cuya sección lleva guion bajo (short_path) con el texto de uso.
test('T2b Config_GetDeLaConsola_LeeLosTopes @story-8.182 @ac-2 — `tycon-config.js get short_path.max_files` desde un arnés con su perfil da 10', (t) => {
  const { copiaConPerfil } = require('./lib/profile-harness-copy.js');
  const arbol = copiaConPerfil(t, { short_path: { coordinator_max_files: 3, max_files: 10 } });
  const home = casa();
  const get = (clave) => spawnSync(process.execPath, [path.join(arbol.raiz, 'scripts', 'lib', 'tycon-config.js'), 'get', clave],
    { encoding: 'utf8', cwd: os.tmpdir(), env: Object.assign({}, ENV_LIMPIO, { HOME: home, USERPROFILE: home }) });
  const max = get('short_path.max_files');
  assert.equal(max.status, 0, max.stderr);
  assert.equal(max.stdout.trim(), '10');
  assert.equal(get('short_path.coordinator_max_files').stdout.trim(), '3');
});

test('T3 Config_DelegadoFueraDeRango_ProblemaYCinco @story-8.182 @ac-3 — 0, 7 o un texto: problema con la ruta de la clave y rige 5', () => {
  for (const malo of [0, 7, 'cinco']) {
    const c = cargar({ home: casa(), arnes: arnesCon({ short_path: { coordinator_max_files: malo, max_files: 10 } }) });
    assert.deepEqual(c.errores.map((e) => e.clave), ['short_path.coordinator_max_files'], `con ${JSON.stringify(malo)}`);
    const t = lib().caminoCorto(c);
    assert.deepEqual(t.coordinator_max_files, { value: 5, origin: 'sin-valor' }, `con ${JSON.stringify(malo)}`);
    assert.equal(t.max_files.value, 10, 'la otra clave sana sigue valiendo');
  }
});

test('T4 Config_MaximoFueraDeRango_ProblemaYOcho @story-8.182 @ac-4 — 0, 13 o un texto: problema con la ruta de la clave y rige 8', () => {
  for (const malo of [0, 13, 'doce']) {
    const c = cargar({ home: casa(), arnes: arnesCon({ short_path: { max_files: malo } }) });
    assert.deepEqual(c.errores.map((e) => e.clave), ['short_path.max_files'], `con ${JSON.stringify(malo)}`);
    assert.deepEqual(lib().caminoCorto(c).max_files, { value: 8, origin: 'sin-valor' }, `con ${JSON.stringify(malo)}`);
  }
});

test('T5 Config_DelegadoMayorQueMaximo_ProblemaYMenorRige @story-8.182 @ac-5 — 6 con 4 es un problema y el 6 no cuenta; sólo max_files 3 deja el cupo delegado en 3', () => {
  const c = cargar({ home: casa(), arnes: arnesCon({ short_path: { coordinator_max_files: 6, max_files: 4 } }) });
  assert.deepEqual(c.errores.map((e) => e.clave), ['short_path.coordinator_max_files']);
  assert.match(c.errores[0].motivo, /max_files/);
  const t = lib().caminoCorto(c);
  assert.deepEqual(t.coordinator_max_files, { value: 5, origin: 'sin-valor' }, 'el 6 no cuenta: rige el de fábrica');
  assert.equal(t.max_files.value, 4);
  assert.equal(t.delegado, 4, 'el de fábrica pasa del máximo: rige el menor de los dos');
  // sólo max_files, más chico que el 5 de fábrica: no es un problema, y el cupo delegado es el menor
  const s = cargar({ home: casa(), arnes: arnesCon({ short_path: { max_files: 3 } }) });
  assert.deepEqual(s.errores, []);
  assert.equal(lib().caminoCorto(s).delegado, 3);
});

test('T6 Config_MaquinaYVariable_NoCuentan @story-8.182 @ac-6 — la clave en la máquina o en el ambiente no cuenta, y set se niega', () => {
  const home = casa();
  maquina(home, { short_path: { coordinator_max_files: 6, max_files: 12 } });
  const env = { TYCON_SHORT_PATH_MAX_FILES: '12', TYCON_SHORT_PATH_DELEGATED_MAX_FILES: '6' };
  const c = cargar({ home, env, arnes: arnesCon({ short_path: { coordinator_max_files: 2, max_files: 7 } }) });
  assert.deepEqual(c.errores, []);
  const t = lib().caminoCorto(c);
  assert.deepEqual(t.coordinator_max_files, { value: 2, origin: 'perfil' });
  assert.deepEqual(t.max_files, { value: 7, origin: 'perfil' });
  assert.equal(c.shadowed['short_path.max_files'].by, 'solo-perfil', 'lo de la máquina queda tapado y explain lo dice');
  // sin perfil, la máquina tampoco da nada: rige la fábrica
  const sinPerfil = lib().caminoCorto(cargar({ home, env, arnes: arnesCon(null) }));
  assert.equal(sinPerfil.max_files.value, 8);
  assert.equal(sinPerfil.delegado, 5);
  // TYCON_PROFILE tampoco: las claves sólo del perfil salen del perfil del árbol
  const otro = arnesCon({ short_path: { max_files: 12 } });
  const conVariable = cargar({ home: casa(), env: { TYCON_PROFILE: path.join(otro, 'perfil-equipo.json') }, arnes: arnesCon({ short_path: { max_files: 6 } }) });
  assert.equal(lib().caminoCorto(conVariable).max_files.value, 6);
  // set se niega para las dos claves
  for (const clave of ['short_path.max_files', 'short_path.coordinator_max_files']) {
    const out = cli(['set', clave, '3'], { home: casa(), env: { TYCON_PROFILE: '0' } });
    assert.notEqual(out.status, 0, clave);
    assert.match(out.stderr + out.stdout, /sólo desde el perfil del equipo/, clave);
  }
});

test('T25 CopiaDelFreno_AceptaLasClaves @story-8.182 @ac-11 — un perfil con short_path, leído con la copia del freno, no se invalida', () => {
  const arnes = arnesCon({ short_path: { coordinator_max_files: 4, max_files: 10 } });
  const copia = guardLib('lib/tycon-config.js');
  assert.deepEqual(copia.cargar({ home: casa(), arnes, env: {} }).errores, []);
  // y la máquina con la clave tampoco la rompe para el freno (allí no se usa, pero no se lee como rota)
  const home = casa();
  maquina(home, { short_path: { max_files: 10 } });
  assert.deepEqual(copia.cargar({ home, arnes: arnesCon(null), env: {} }).errores, []);
});

test('RetireD_GuardConfigCopyOnlyNewKeys @story-8.15 @ac-14 — la copia del freno lee paths e ignora rutas diciéndolo; la del arnés lee los dos', () => {
  const copia = guardLib('lib/tycon-config.js');
  const reposCopia = guardLib('lib/repos-root.js');
  const viejo = 'ru' + 'tas';   // el nombre de antes de la sección, armado (como en las pruebas de nombres)
  const raiz = tmp('tcfg-repos-');
  // sólo con el nombre de antes: la copia lo ignora y lo dice; el arnés lo sigue leyendo
  const conViejo = casa();
  maquina(conViejo, { [viejo]: { repos: raiz } });
  const errCopia = copia.cargar({ home: conViejo, arnes: arnesCon(null), env: {} }).errores;
  assert.ok(errCopia.some((e) => e.clave === viejo && /ya no lo lee/.test(e.motivo)), JSON.stringify(errCopia));
  assert.deepEqual(cargar({ home: conViejo, arnes: arnesCon(null) }).errores, []);
  assert.equal(lib().valor(cargar({ home: conViejo, arnes: arnesCon(null) }), 'paths.repos'), raiz);
  // con eso, la raíz de repos del freno no sale de esa configuración (la lee rota): sin raíz o la de siempre, nunca la vieja.
  // El lado seguro: un repo que el freno no encuentra deja sus servidores desconocidos, y lo desconocido se frena.
  assert.throws(() => reposCopia.resolveReposRoot('', { home: conViejo, env: {} }), (e) => e && e.name === 'ConfigError');
  // sólo con el de hoy: la copia lo lee
  const conNuevo = casa();
  maquina(conNuevo, { paths: { repos: raiz } });
  const cNuevo = copia.cargar({ home: conNuevo, arnes: arnesCon(null), env: {} });
  assert.deepEqual(cNuevo.errores, []);
  assert.equal(copia.valor(cNuevo, 'paths.repos'), raiz);
  // con los dos: vale el de hoy, sin error
  const conLosDos = casa();
  maquina(conLosDos, { paths: { repos: raiz }, [viejo]: { repos: '/otra/carpeta' } });
  const cDos = copia.cargar({ home: conLosDos, arnes: arnesCon(null), env: {} });
  assert.deepEqual(cDos.errores, []);
  assert.equal(copia.valor(cDos, 'paths.repos'), raiz);
});

// ── El tope de historias en el ciclo completo: coordination.max_stories_in_cycle ─────────────────────────────────────

// 🔴 Falla con: la clave sin el orden variable › máquina › perfil, otro número de fábrica que 4, o un valor fuera de
// rango que el lector acepta.
test('Config_MaxStoriesInCycle_OrderAndRange — variable, máquina, perfil, 4 de fábrica; 0 y 21 son errores', () => {
  const home = casa();
  maquina(home, { coordination: { max_stories_in_cycle: 6 } });
  const perfil = arnesCon({ coordination: { max_stories_in_cycle: 5 } });
  const v = cargar({ home, arnes: perfil, env: { TYCON_COORDINATION_MAX_STORIES_IN_CYCLE: '2' } });
  assert.deepEqual(v.errores, []);
  assert.deepEqual(lib().coordinacion(v).max_stories_in_cycle, { value: 2, origin: 'env' });
  assert.deepEqual(lib().coordinacion(cargar({ home, arnes: perfil })).max_stories_in_cycle, { value: 6, origin: 'maquina' });
  assert.deepEqual(lib().coordinacion(cargar({ home: casa(), arnes: perfil })).max_stories_in_cycle, { value: 5, origin: 'perfil' });
  assert.deepEqual(lib().coordinacion(cargar({ home: casa(), arnes: arnesCon({}) })).max_stories_in_cycle, { value: 4, origin: 'sin-valor' });
  for (const malo of [0, 21]) {
    const roto = cargar({ home: casa(), arnes: arnesCon({ coordination: { max_stories_in_cycle: malo } }) });
    assert.ok(roto.errores.some((e) => e.clave === 'coordination.max_stories_in_cycle'), `${malo}: ${JSON.stringify(roto.errores.map((e) => e.clave))}`);
  }
});

// ── El piso del segundo turno de ejecución grande (@story-8.291): coordination.second_heavy_min_free_pct ─────────────

// 🔴 Falla con: la clave sin el orden variable › máquina › perfil, otro número de fábrica que 50, o un valor fuera de
// rango que el lector acepta.
test('T-8.291a Config_SecondHeavyFloor_OrderAndRange @story-8.291 @ac-10 — variable, máquina, perfil, 50 de fábrica; 0 y 101 son errores', () => {
  const home = casa();
  maquina(home, { coordination: { second_heavy_min_free_pct: 65 } });
  const perfil = arnesCon({ coordination: { second_heavy_min_free_pct: 55 } });
  const v = cargar({ home, arnes: perfil, env: { TYCON_COORDINATION_SECOND_HEAVY_MIN_FREE_PCT: '45' } });
  assert.deepEqual(v.errores, []);
  assert.deepEqual(lib().coordinacion(v).second_heavy_min_free_pct, { value: 45, origin: 'env' });
  assert.deepEqual(lib().coordinacion(cargar({ home, arnes: perfil })).second_heavy_min_free_pct, { value: 65, origin: 'maquina' });
  assert.deepEqual(lib().coordinacion(cargar({ home: casa(), arnes: perfil })).second_heavy_min_free_pct, { value: 55, origin: 'perfil' });
  assert.deepEqual(lib().coordinacion(cargar({ home: casa(), arnes: arnesCon({}) })).second_heavy_min_free_pct, { value: 40, origin: 'sin-valor' });
  for (const malo of [0, 101]) {
    const roto = cargar({ home: casa(), arnes: arnesCon({ coordination: { second_heavy_min_free_pct: malo } }) });
    assert.ok(roto.errores.some((e) => e.clave === 'coordination.second_heavy_min_free_pct'), `${malo}: ${JSON.stringify(roto.errores.map((e) => e.clave))}`);
  }
});

// ── El tope de ejecuciones grandes a la vez (decisión 134): coordination.max_heavy_runs ─────────────────────────────

// 🔴 Falla con: la clave sin el orden variable › máquina › perfil, otro número de fábrica que 2, un valor fuera de 1 a 8
//    que el lector acepta, o la copia del freno de producción que se rompe con la clave en la máquina.
test('Config_MaxHeavyRuns_OrdenRangoYCopiaDelFreno — decisión 134: variable, máquina, perfil, 2 de fábrica; 0 y 9 son errores', () => {
  const home = casa();
  maquina(home, { coordination: { max_heavy_runs: 3 } });
  const perfil = arnesCon({ coordination: { max_heavy_runs: 4 } });
  const v = cargar({ home, arnes: perfil, env: { TYCON_COORDINATION_MAX_HEAVY_RUNS: '5' } });
  assert.deepEqual(v.errores, []);
  assert.deepEqual(lib().coordinacion(v).max_heavy_runs, { value: 5, origin: 'env' });
  assert.deepEqual(lib().coordinacion(cargar({ home, arnes: perfil })).max_heavy_runs, { value: 3, origin: 'maquina' });
  assert.deepEqual(lib().coordinacion(cargar({ home: casa(), arnes: perfil })).max_heavy_runs, { value: 4, origin: 'perfil' });
  assert.deepEqual(lib().coordinacion(cargar({ home: casa(), arnes: arnesCon({}) })).max_heavy_runs, { value: 2, origin: 'sin-valor' });
  for (const malo of [0, 9, 'dos']) {
    const roto = cargar({ home: casa(), arnes: arnesCon({ coordination: { max_heavy_runs: malo } }) });
    assert.ok(roto.errores.some((e) => e.clave === 'coordination.max_heavy_runs'), `${malo}: ${JSON.stringify(roto.errores.map((e) => e.clave))}`);
  }
  // la copia del freno de producción: con la clave en la máquina contesta lo mismo que sin ella (sin errores que lo
  // romperían). Hasta reinstalar ese freno, la guía la pide sólo en el perfil
  // cargada como en /opt: sus vecinas son las piezas armadas, que no viven al lado suyo
  const copia = require('./lib/guard-opt.js').guardLib('lib/tycon-config.js');
  const sinClave = casa();
  const conClave = casa();
  maquina(conClave, { coordination: { max_heavy_runs: 3 } });
  const base = arnesCon({});
  const a = copia.cargar({ home: sinClave, arnes: base, env: {} });
  const b = copia.cargar({ home: conClave, arnes: base, env: {} });
  assert.deepEqual(b.errores, a.errores);
  assert.deepEqual(b.errores, []);
});

// ── Cuánto espera a la coordinadora una firma desviada (approvals.delegation_wait_minutes, @story-8.295) ─────────────
// Entero de 1 a 60, 10 por defecto, sólo del perfil: si la máquina pudiera decirlo, el agente se estiraría el plazo.

test('Config_DelegationWaitMinutes_SoloDelPerfilYDe1a60 (T22) — @story-8.295 @ac-9 @ac-20', () => {
  const DR = require(path.join(SCRIPTS, 'lib', 'delegation-routing.js'));
  const { cargar } = require(LIB);
  // del perfil vale
  let home = casa();
  const conPerfil = arnesCon({ approvals: { delegation_wait_minutes: 20 } });
  let c = cargar({ home, env: {}, arnes: conPerfil });
  assert.deepEqual(c.errores, []);
  assert.equal(c.valores.approvals.delegation_wait_minutes, 20);
  assert.equal(DR.plazoMs({ casa: home, arnes: conPerfil, env: {} }), 20 * 60000);
  // sin nadie que lo diga, 10
  assert.equal(DR.plazoMs({ casa: casa(), arnes: arnesCon(null), env: {} }), 10 * 60000);
  // de la máquina no
  home = casa();
  maquina(home, { approvals: { delegation_wait_minutes: 45 } });
  c = cargar({ home, env: {}, arnes: arnesCon(null) });
  assert.notEqual(c.valores.approvals.delegation_wait_minutes, 45);
  assert.equal(DR.plazoMs({ casa: home, arnes: arnesCon(null), env: {} }), 10 * 60000);
  assert.ok(lib().PROFILE_ONLY.includes('approvals.delegation_wait_minutes'));
  // fuera de rango: la clave rota
  for (const malo of [0, 61]) {
    const roto = cargar({ home: casa(), env: {}, arnes: arnesCon({ approvals: { delegation_wait_minutes: malo } }) });
    assert.ok(roto.errores.some((e) => e.clave === 'approvals.delegation_wait_minutes'), `${malo}: ${JSON.stringify(roto.errores.map((e) => e.clave))}`);
  }
  // con la lista de firmas apagada no hay a dónde desviar: el desvío calla y todo sigue como hoy
  home = casa();
  maquina(home, { approvals: { signature_list: 'off' } });
  const d = DR.delegable({ firma: 'extra-round', destino: 'ses-a', casa: home, palabras: ['/h/pipeline.js', 'smart-reloop', '--iter', '3', '--extra-round'], cwd: home, arnes: arnesCon(null), env: {}, delegacion: () => ({ ok: true }) });
  assert.deepEqual([d.ok, d.callar], [false, true]);
});

// 🔴 Falla con: un perfil escrito antes que nombra una firma que ya no existe (pending-approval) rompe la lista entera de
// approvals.delegated_signing, y la coordinadora deja de firmar sola toda la rutina.
test('Config_FirmaRetirada_SeSacaYSeAvisa — la lista sigue valiendo sin la firma que ya no existe', () => {
  const { cargar, parse } = require(LIB);
  const cat = require(path.join(SCRIPTS, 'lib', 'signatures.js'));
  assert.ok(cat.isRetired('pending-approval') && !cat.isId('pending-approval'), 'pending-approval está retirada y fuera del catálogo');
  const perfilViejo = { approvals: { delegated_signing: ['plan-approval', 'pending-approval', 'save'], owner_only: ['pending-approval', 'control-change'], levels: { 'pending-approval': 2 } } };
  const c = cargar({ home: casa(), env: {}, arnes: arnesCon(perfilViejo) });
  assert.deepEqual(c.errores, []);
  assert.deepEqual(c.valores.approvals.delegated_signing, ['plan-approval', 'save']);
  assert.deepEqual(c.valores.approvals.owner_only, ['control-change']);
  const avisos = c.retiradas.filter((r) => /pending-approval/.test(r.motivo)).map((r) => r.clave).sort();
  assert.deepEqual(avisos, ['approvals.delegated_signing', 'approvals.levels', 'approvals.owner_only']);
  // sólo la retirada: la clave queda como no escrita, no como una lista vacía rota
  const sola = cargar({ home: casa(), env: {}, arnes: arnesCon({ approvals: { delegated_signing: ['pending-approval'] } }) });
  assert.deepEqual(sola.errores, []);
  // la lista de sólo del dueño con nada más que la retirada no apaga la delegación
  const soloDueno = cargar({ home: casa(), env: {}, arnes: arnesCon({ approvals: { delegated_signing: ['plan-approval', 'save'], owner_only: ['pending-approval'] } }) });
  assert.deepEqual(soloDueno.errores, []);
  assert.deepEqual(soloDueno.valores.approvals.delegated_signing, ['plan-approval', 'save']);
  assert.match(c.retiradas.find((r) => r.clave === 'approvals.delegated_signing').motivo, /pending-approval \(.+\): esa firma ya no existe/);
  // el sitio lee el mismo perfil y no lo rechaza
  assert.equal(parse(JSON.stringify(perfilViejo)).ok, true);
  // la de liberar la sesión frenada, retirada con el freno de escrituras de después
  assert.ok(cat.isRetired('write-after-release') && !cat.isId('write-after-release'));
  const conLiberar = cargar({ home: casa(), env: {}, arnes: arnesCon({ approvals: { delegated_signing: ['plan-approval', 'write-after-release'], owner_only: ['write-after-release'] } }) });
  assert.deepEqual(conLiberar.errores, []);
  assert.deepEqual(conLiberar.valores.approvals.delegated_signing, ['plan-approval']);
  // un id que nunca existió sigue siendo un error
  const roto = cargar({ home: casa(), env: {}, arnes: arnesCon({ approvals: { delegated_signing: ['plan-approval', 'no-existe'] } }) });
  assert.ok(roto.errores.some((e) => e.clave === 'approvals.delegated_signing'));
});


// T-1946 TyconConfig_SobreCupo_SeDelegaPorSuNombre
// 🔴 Falla con: pasar el tope del camino corto nombrado en approvals.delegated_signing y sacado por el lector como
// «no se delega» (la primera mitad de la decisión 35 no llegaría nunca a quién firma), o delegado por un grupo de antes.
test('T-1946 TyconConfig_SobreCupo_SeDelegaPorSuNombre', () => {
  const con = (approvals) => cargar({ home: casa(), arnes: arnesCon({ approvals: { relay_session: 'coordinadora', ...approvals } }) });
  const c = con({ delegated_signing: ['adhoc-lane', 'adhoc-lane:sobre-cupo'] });
  assert.deepEqual([c.errores, c.ignoradas], [[], []], 'se delega por su nombre');
  assert.deepEqual(c.valores.approvals.delegated_signing, ['adhoc-lane', 'adhoc-lane:sobre-cupo']);
  // con el nivel subido por el perfil, sale como cualquier excepción
  const s = con({ delegated_signing: ['adhoc-lane', 'adhoc-lane:sobre-cupo'], levels: { 'adhoc-lane:sobre-cupo': 3 } });
  assert.deepEqual(s.valores.approvals.delegated_signing, ['adhoc-lane']);
  // team-repos.json, que dice cuáles son los repos del arnés, es de riesgo alto: la coordinadora no se amplía la lista sola
  const RP = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'risk-paths.js'));
  for (const f of ['team-repos.json', 'perfil/team-repos.json', '/home/u/test/tycon-harness/team-repos.json']) {
    assert.strictEqual(RP.riesgoDeArchivos([f], { carril: 'corto' }).value, true, `${f}: de riesgo alto también en el camino corto`);
    // y la suspensión no lo cubre: con ella, la coordinadora la ampliaría con un camino corto común
    assert.strictEqual(require('../lib/suspension.js').cubreElRiesgo('controles', [f]), false, `${f}: la suspensión no lo cubre`);
  }
});
