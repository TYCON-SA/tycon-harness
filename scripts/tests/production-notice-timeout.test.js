#!/usr/bin/env node
/**
 * production-notice-timeout.test.js — el aviso del freno de producción no frena el arranque (A490).
 *
 * En la medición del arranque del 3/12 (F19), el aviso se quedó 60 s colgado en 1 de 5 arranques de la Mac: el tope del
 * gancho. No se pudo reproducir con la máquina real, así que acá el cuelgue se arma a propósito: un catálogo de
 * producción que es una tubería con nombre (FIFO). Leerlo no vuelve nunca, igual que una lectura o un proceso trabado.
 * El aviso de arranque tiene que cortar en su propio tope, decirlo y salir 0, sin dejar un proceso colgado.
 *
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

/** Una casa de prueba y una raíz de repos con un repo cuyo catálogo es `catalogo` ('fifo', un texto, o null). */
function armar(catalogo) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'prod-notice-tope-'));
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

/** ¿Quedó vivo algún proceso que lee esa ruta? (el hijo colgado que el aviso tenía que cortar) */
function procesosCon(texto) {
  const r = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', windowsHide: true });
  return String(r.stdout || '').split('\n').filter((l) => l.includes(texto) && !l.includes('ps -axo'));
}

// 🔴 Falla con el aviso de antes del arreglo: lee el catálogo en el mismo proceso, sin tope, y se queda colgado hasta
// que lo corta el tope de la prueba (30 s), como el arranque de la Mac hasta el del gancho (60 s).
test('T1 CatalogoQueNoVuelve_ElAvisoCortaEnSuTope — sale 0 antes de su tope más un margen, lo dice y no deja el chequeo colgado', { skip: SIN_FIFO && 'sin tuberías con nombre' }, () => {
  const lab = armar('fifo');
  try {
    const r = correr(lab, { TYCON_PRODUCTION_NOTICE_TIMEOUT_MS: '1500' });
    assert.notStrictEqual(r.signal, 'SIGTERM', `el aviso se quedó colgado hasta el tope de la prueba (${r.ms} ms)`);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(r.ms < 1500 + 4000, `tardó ${r.ms} ms con un tope de 1500`);
    assert.match(r.stdout, /freno de producción: el chequeo no terminó en 1,5 s/);
    assert.match(r.stdout, /--report/, 'dice cómo mirarlo a mano');
    assert.deepStrictEqual(procesosCon(lab.base), [], 'quedó un chequeo colgado');
  } finally { fs.rmSync(lab.base, { recursive: true, force: true }); }
});

// Lo que dice el chequeo, el aviso lo sigue diciendo igual. Con un arnés de juguete (la copia del aviso y un índice de
// servidores que siempre trae la configuración del arnés rota, un aviso que sale tenga o no producción la máquina), la
// salida no depende de la máquina que corre la prueba.
test('T2 ChequeoNormal_DiceLoMismoQueAntes — lo que imprime el chequeo llega al arranque, sin el aviso del tope', () => {
  const lab = armar(null);
  try {
    const juguete = path.join(lab.base, 'arnes');
    fs.mkdirSync(path.join(juguete, 'scripts', 'hooks'), { recursive: true });
    fs.mkdirSync(path.join(juguete, 'scripts', 'production'), { recursive: true });
    const aviso = path.join(juguete, 'scripts', 'hooks', 'production-notice.js');
    fs.copyFileSync(HOOK, aviso);
    fs.writeFileSync(path.join(juguete, 'scripts', 'production', 'production-index.js'),
      "module.exports = { construir: () => ({ raiz: null, fuente: 'sin-raiz', catalogos: [], hosts: {}, errores: [{ motivo: 'configuración del arnés ROTA (de juguete)' }] }), guardar: (i) => i };\n");
    const r = correr(lab, {}, [], aviso);
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /configuración del arnés ROTA \(de juguete\)/, `el arranque no dijo lo del chequeo: ${r.stdout}`);
    assert.doesNotMatch(r.stdout, /no terminó en/);
    const enLinea = correr(lab, {}, ['--no-timeout'], aviso);
    assert.strictEqual(r.stdout, enLinea.stdout, 'el arranque con tope dice distinto que el chequeo en línea');
  } finally { fs.rmSync(lab.base, { recursive: true, force: true }); }
});

// Con 0, el chequeo corre en línea como antes: para quien prefiera esperar a que termine. El índice de juguete anota si
// corrió en el proceso del chequeo aparte (`--no-timeout`) o en el del aviso.
test('T3 TopeEnCero_ChequeoEnLinea — con TYCON_PRODUCTION_NOTICE_TIMEOUT_MS=0 no lanza el chequeo aparte; sin él, sí', () => {
  const lab = armar(null);
  try {
    const juguete = path.join(lab.base, 'arnes');
    fs.mkdirSync(path.join(juguete, 'scripts', 'hooks'), { recursive: true });
    fs.mkdirSync(path.join(juguete, 'scripts', 'production'), { recursive: true });
    const aviso = path.join(juguete, 'scripts', 'hooks', 'production-notice.js');
    const anota = path.join(lab.base, 'donde.txt');
    fs.copyFileSync(HOOK, aviso);
    fs.writeFileSync(path.join(juguete, 'scripts', 'production', 'production-index.js'),
      `module.exports = { construir: () => { require('fs').appendFileSync(${JSON.stringify(anota)}, process.argv.includes('--no-timeout') ? 'aparte\\n' : 'en-linea\\n'); return { raiz: null, fuente: 'sin-raiz', catalogos: [], hosts: {}, errores: [] }; }, guardar: (i) => i };\n`);
    assert.strictEqual(correr(lab, { TYCON_PRODUCTION_NOTICE_TIMEOUT_MS: '0' }, [], aviso).status, 0);
    assert.strictEqual(correr(lab, {}, [], aviso).status, 0);
    assert.deepStrictEqual(fs.readFileSync(anota, 'utf8').trim().split('\n'), ['en-linea', 'aparte']);
  } finally { fs.rmSync(lab.base, { recursive: true, force: true }); }
});
