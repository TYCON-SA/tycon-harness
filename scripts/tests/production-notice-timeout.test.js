#!/usr/bin/env node
/**
 * production-notice-timeout.test.js — el aviso del freno de producción no frena el arranque (A490).
 *
 * En la medición del arranque del 3/12 (F19), el aviso se quedó 60 s colgado en 1 de 5 arranques de la Mac: el tope del
 * gancho. No se pudo reproducir con la máquina real, así que acá el cuelgue se arma a propósito con una tubería con
 * nombre (FIFO): leerla no vuelve nunca, igual que una lectura o un proceso trabado. El aviso de arranque tiene que
 * cortar en su propio tope, decirlo y salir 0, sin dejar procesos colgados.
 *
 * Casi todos los casos corren una copia del aviso en un arnés de juguete, con un índice de servidores de mentira: así
 * la salida no depende de la máquina que corre la prueba, y los procesos del caso se reconocen por su carpeta.
 * Todo corre con una casa de prueba (HOME de mkdtemp), nunca con la de la cuenta.
 * Correr: node --test scripts/tests/production-notice-timeout.test.js
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'production-notice.js');
const SIN_FIFO = process.platform === 'win32';
// El índice de servidores del arnés de juguete: un módulo fijo que lee qué hacer de `toy-case.json`, a su lado. Lo que
// cambia de caso en caso son datos, nunca código armado con texto.
const INDICE_DE_JUGUETE = [
  "'use strict';",
  "const fs = require('fs');",
  "const path = require('path');",
  "const conf = JSON.parse(fs.readFileSync(path.join(__dirname, 'toy-case.json'), 'utf8'));",
  "const ROTA = { raiz: null, fuente: 'sin-raiz', catalogos: [], hosts: {}, errores: [{ motivo: 'configuración del arnés ROTA (de juguete)' }] };",
  'function construir() {',
  "  // lanza un proceso que no termina y espera por él, como un `git` trabado",
  "  if (conf.mode === 'grandchild') require('child_process').spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', conf.marker], { windowsHide: true });",
  "  if (conf.mode === 'signal') process.kill(process.pid, 'SIGKILL');",
  "  if (conf.mode === 'record') {",
  "    fs.appendFileSync(conf.log, process.argv.includes('--no-timeout') ? 'aparte\\n' : 'en-linea\\n');",
  "    return { raiz: null, fuente: 'sin-raiz', catalogos: [], hosts: {}, errores: [] };",
  '  }',
  '  return ROTA;',
  '}',
  'module.exports = { construir, guardar: (i) => i };',
  '',
].join('\n');

/** Una casa de prueba y una raíz de repos con un repo cuyo catálogo es `catalogo` ('fifo', un texto, o null). */
function armar(catalogo) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prod-notice-tope-')));
  const home = path.join(base, 'casa');
  const raiz = path.join(base, 'repos');
  const repo = path.join(raiz, 'producto');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  const archivo = path.join(repo, '.tycon', 'production.json');
  if (catalogo === 'fifo') spawnSync('mkfifo', [archivo], { windowsHide: true });
  else if (typeof catalogo === 'string') fs.writeFileSync(archivo, catalogo);
  return { base, home, raiz, archivo };
}

/**
 * El arnés de juguete del caso: la copia del aviso y el índice de juguete con lo que tiene que hacer (`conf`: `mode`
 * 'broken', 'grandchild', 'signal' o 'record', y sus datos). `fifoEn`: rutas del arnés de juguete que son una tubería con nombre.
 * → la ruta de la copia del aviso.
 */
function juguete(lab, conf, fifoEn = []) {
  const arnes = path.join(lab.base, 'arnes');
  fs.mkdirSync(path.join(arnes, 'scripts', 'hooks'), { recursive: true });
  fs.mkdirSync(path.join(arnes, 'scripts', 'production'), { recursive: true });
  const aviso = path.join(arnes, 'scripts', 'hooks', 'production-notice.js');
  fs.copyFileSync(HOOK, aviso);
  fs.writeFileSync(path.join(arnes, 'scripts', 'production', 'production-index.js'), INDICE_DE_JUGUETE);
  fs.writeFileSync(path.join(arnes, 'scripts', 'production', 'toy-case.json'), JSON.stringify(conf));
  for (const rel of fifoEn) {
    fs.mkdirSync(path.dirname(path.join(arnes, rel)), { recursive: true });
    spawnSync('mkfifo', [path.join(arnes, rel)], { windowsHide: true });
  }
  return aviso;
}

function correr({ home, raiz }, env = {}, args = [], hook = HOOK) {
  const base = { ...process.env, HOME: home, USERPROFILE: home, TYCON_REPOS_ROOT: raiz, TYCON_PRODUCTION_AUTOINSTALL: '0', ...env };
  // la casa propia del arnés sale de la casa de prueba, y el aviso no está apagado por el ambiente de quien corre
  for (const k of ['TYCON_HOME', 'TYCON_PRODUCTION_NOTICE']) delete base[k];
  for (const [k, v] of Object.entries(base)) if (v === '') delete base[k];
  // stable-data: el reloj sólo mide cuánto tardó el aviso; no se compara con ninguna fecha
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [hook, ...args], { input: '{}', encoding: 'utf8', windowsHide: true, timeout: 30000, env: base });
  return { ...r, ms: Date.now() - t0 };
}

/** Los procesos que nombran `texto` en su comando: `[{ pid, linea }]`. */
function vivosCon(texto) {
  const r = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', windowsHide: true });
  return String(r.stdout || '').split('\n').filter((l) => l.includes(texto) && !l.includes('ps -axo'))
    .map((l) => ({ pid: Number(l.trim().split(/\s+/)[0]), linea: l.trim() }));
}

/** Los procesos vivos que nombran `texto`, esperando hasta 2 s a que terminen de morir. */
function procesosCon(texto) {
  let vivos = [];
  for (let i = 0; i < 20; i++) {
    vivos = vivosCon(texto);
    if (!vivos.length) return [];
    spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 100)'], { windowsHide: true });
  }
  return vivos.map((v) => v.linea);
}

/** Al terminar un caso: mata lo que haya quedado (para no dejar procesos si la prueba da rojo) y borra la carpeta. */
function limpiar(lab) {
  if (!SIN_FIFO) for (const v of vivosCon(lab.base)) { try { process.kill(v.pid, 'SIGKILL'); } catch (_) { /* ya no está */ } }
  fs.rmSync(lab.base, { recursive: true, force: true });
}

// 🔴 Falla con el aviso de antes del arreglo: lee el catálogo en el mismo proceso, sin tope, y se queda colgado hasta
// que lo corta el tope de la prueba (30 s), como el arranque de la Mac hasta el del gancho (60 s). Con el aviso de
// verdad y el índice de verdad: el catálogo de un repo es la tubería.
test('T1 CatalogoQueNoVuelve_ElAvisoCortaEnSuTope — sale 0 antes de su tope más un margen y lo dice', { skip: SIN_FIFO && 'sin tuberías con nombre' }, () => {
  const lab = armar('fifo');
  try {
    const r = correr(lab, { TYCON_PRODUCTION_NOTICE_TIMEOUT_MS: '1500' });
    assert.notStrictEqual(r.signal, 'SIGTERM', `el aviso se quedó colgado hasta el tope de la prueba (${r.ms} ms)`);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(r.ms < 1500 + 4000, `tardó ${r.ms} ms con un tope de 1500`);
    assert.match(r.stdout, /freno de producción: el chequeo no terminó en 1,5 s/);
    assert.match(r.stdout, /--report/, 'dice cómo mirarlo a mano');
  } finally { limpiar(lab); }
});

// 🔴 Falla con (revisión de Fable): matar sólo al hijo deja vivo lo que él lanzó (un `git` o un `security` a mitad de
// camino, ya sin quien le cuente su tope). El índice de juguete lanza un proceso que no termina y espera por él.
test('T2 AlCortar_NoQuedaNadaVivo — ni el chequeo ni lo que el chequeo lanzó', { skip: SIN_FIFO && 'sin ps' }, () => {
  const lab = armar(null);
  try {
    const marca = path.join(lab.base, 'grandchild');
    const aviso = juguete(lab, { mode: 'grandchild', marker: marca });
    const r = correr(lab, { TYCON_PRODUCTION_NOTICE_TIMEOUT_MS: '1500' }, [], aviso);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /el chequeo no terminó en 1,5 s/);
    assert.deepStrictEqual(procesosCon(lab.base), [], 'quedó vivo el chequeo o lo que lanzó');
  } finally { limpiar(lab); }
});

// 🔴 Falla con (revisión de Fable): el aviso cargaba sus bibliotecas y leía el disco ANTES de armar el reloj, así que
// un cuelgue ahí seguía siendo de 60 s. La biblioteca que dice dónde está el estado es una tubería: cargarla no vuelve.
test('T3 LoQueElAvisoCargaAntes_TambienQuedaBajoElTope — una biblioteca que no carga no cuelga el arranque', { skip: SIN_FIFO && 'sin tuberías con nombre' }, () => {
  const lab = armar(null);
  try {
    const aviso = juguete(lab, { mode: 'broken' }, [path.join('scripts', 'setup', 'harness', 'tycon-home.js')]);
    const r = correr(lab, { TYCON_PRODUCTION_NOTICE_TIMEOUT_MS: '1500' }, [], aviso);
    assert.notStrictEqual(r.signal, 'SIGTERM', `el aviso se quedó colgado hasta el tope de la prueba (${r.ms} ms)`);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /el chequeo no terminó en 1,5 s/);
  } finally { limpiar(lab); }
});

// Lo que dice el chequeo, el aviso lo sigue diciendo igual: la configuración del arnés rota sale tenga o no producción
// la máquina, y llega al arranque a través del chequeo aparte, idéntica a la del chequeo en línea.
test('T4 ChequeoNormal_DiceLoMismoQueAntes — lo que imprime el chequeo llega al arranque, sin el aviso del tope', () => {
  const lab = armar(null);
  try {
    const aviso = juguete(lab, { mode: 'broken' });
    const r = correr(lab, {}, [], aviso);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /configuración del arnés ROTA \(de juguete\)/, `el arranque no dijo lo del chequeo: ${r.stdout}`);
    assert.doesNotMatch(r.stdout, /no terminó en|se cortó/);
    const enLinea = correr(lab, {}, ['--no-timeout'], aviso);
    assert.strictEqual(r.stdout, enLinea.stdout, 'el arranque con tope dice distinto que el chequeo en línea');
  } finally { limpiar(lab); }
});

// 🔴 Falla con (revisión de Fable): un chequeo que muere solo, sin decir nada, daba un arranque callado: lo mismo que
// «el freno está bien».
test('T5 ChequeoQueMuere_LoDice — un chequeo que termina por una señal no se confunde con «todo bien»', { skip: SIN_FIFO && 'sin señales' }, () => {
  const lab = armar(null);
  try {
    const aviso = juguete(lab, { mode: 'signal' });
    const r = correr(lab, {}, [], aviso);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /freno de producción: el chequeo se cortó solo \(SIGKILL\)/);
    assert.match(r.stdout, /--report/);
  } finally { limpiar(lab); }
});

// 🔴 Falla con (revisión de Fable): un tope de más de 2^31 ms el reloj lo toma como 1 ms y corta siempre. El tope se
// acota debajo del del gancho (60 s): más alto no sirve de nada.
test('T6 TopeEnorme_SeAcota — un número muy grande no corta el chequeo enseguida', () => {
  const lab = armar(null);
  try {
    const aviso = juguete(lab, { mode: 'broken' });
    const r = correr(lab, { TYCON_PRODUCTION_NOTICE_TIMEOUT_MS: '9999999999' }, [], aviso);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /configuración del arnés ROTA \(de juguete\)/);
    assert.doesNotMatch(r.stdout, /no terminó en/);
  } finally { limpiar(lab); }
});

// Con 0, el chequeo corre en línea como antes: para quien prefiera esperar a que termine. El índice de juguete anota si
// corrió en el proceso del chequeo aparte (`--no-timeout`) o en el del aviso.
test('T7 TopeEnCero_ChequeoEnLinea — con TYCON_PRODUCTION_NOTICE_TIMEOUT_MS=0 no lanza el chequeo aparte; sin él, sí', () => {
  const lab = armar(null);
  try {
    const anota = path.join(lab.base, 'donde.txt');
    const aviso = juguete(lab, { mode: 'record', log: anota });
    assert.strictEqual(correr(lab, { TYCON_PRODUCTION_NOTICE_TIMEOUT_MS: '0' }, [], aviso).status, 0);
    assert.strictEqual(correr(lab, {}, [], aviso).status, 0);
    assert.deepStrictEqual(fs.readFileSync(anota, 'utf8').trim().split('\n'), ['en-linea', 'aparte']);
  } finally { limpiar(lab); }
});
