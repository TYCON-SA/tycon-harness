#!/usr/bin/env node
'use strict';
/**
 * modeled-files.js — avisa cuando un cambio toca un archivo que describe un modelo formal de docs/signature-model/.
 *
 * Los modelos TLA+ de esa carpeta describen cómo se porta el código de unos pocos archivos, pero no lo leen: si el
 * archivo cambia, el modelo sigue diciendo «se cumple» sobre algo que puede haber dejado de ser así. La lista de esos
 * archivos vive al lado de los modelos, en docs/signature-model/modeled-files.json (`models`: modelo → archivos), y este
 * guion la cruza con lo que trae el cambio. Por cada archivo tocado que tiene modelo sale una línea
 * «⚠️ modeled-files: <archivo> tiene modelo (<modelos>): ¿sigue valiendo?». Avisa y nunca frena: la
 * CI pública lo corre con el rango del pedido y sube cada aviso como `::warning::` (scripts/ci/public-ci.sh).
 *
 * Sin la lista no hay nada que cruzar: sale 2 y lo dice, para que la CI lo muestre como «no pude medir». Una lista que
 * nombra un archivo que ya no existe también se dice, como aviso: un modelo de un archivo borrado o renombrado se
 * quedó sin código que describir.
 *
 * Uso:
 *   node scripts/ci/modeled-files.js [--root <repo>] --range <base>...<punta>
 *   node scripts/ci/modeled-files.js [--root <repo>] --files <archivo> [<archivo>…]   (los archivos dados, sin git)
 * Sale 0 si pudo mirar, con avisos o sin ellos; 2 si un argumento no se entiende o no pudo leer la lista o el rango.
 * Casos: scripts/tests/modeled-files.test.js
 */
const fs = require('fs');
const path = require('path');
const { gitOrThrow } = require('../lib/clean-git-env.js');

// con `/` en todos los sistemas: es la ruta del repo que nombran los avisos (path.join(root, LISTA) la lee igual)
const LISTA = 'docs/signature-model/modeled-files.json';
const AVISO = '⚠️ modeled-files: ';

/** La lista de la carpeta de los modelos: `{ archivo → [modelos] }`; tira con el motivo si no se puede leer. */
function leerLista(root) {
  const ruta = path.join(root, LISTA);
  let d;
  try { d = JSON.parse(fs.readFileSync(ruta, 'utf8')); } catch (e) {
    throw new Error(e.code === 'ENOENT' ? `falta ${LISTA}` : `${LISTA} no se deja leer (${e.code || e.message})`);
  }
  const modelos = d && d.models;
  if (!modelos || typeof modelos !== 'object' || Array.isArray(modelos)) throw new Error(`${LISTA} no trae «models»`);
  const porArchivo = new Map();
  for (const [modelo, archivos] of Object.entries(modelos)) {
    if (!Array.isArray(archivos) || archivos.some((a) => typeof a !== 'string' || !a)) throw new Error(`${LISTA}: «${modelo}» no es una lista de archivos`);
    for (const a of archivos) {
      if (!porArchivo.has(a)) porArchivo.set(a, []);
      porArchivo.get(a).push(modelo);
    }
  }
  return porArchivo;
}

/** Los archivos que cambia el rango `<base>...<punta>`; tira con el motivo si git no lo puede listar. */
function archivosDelRango(root, rango) {
  if (!/^[^-\s]\S*\.\.\.\S+$/.test(rango)) throw new Error(`--range pide <base>...<punta> y recibió «${rango}»`);
  try {
    // String(): una carpeta que no es texto llega a git como palabra y falla; sin `-C`, git contestaría por la carpeta del proceso
    return gitOrThrow(String(root), ['diff', '--name-only', rango], { timeout: 'none', maxBuffer: 1024 * 1024 })
      .split('\n').filter(Boolean);
  } catch (e) {
    throw new Error(`git diff no pudo listar el rango ${rango} (${String((e.stderr || e.message || e)).trim().split('\n')[0]})`);
  }
}

/** Los avisos de un cambio: uno por archivo tocado que tiene modelo, y uno por archivo de la lista que no existe. */
function avisos(root, porArchivo, tocados) {
  const out = [];
  for (const a of [...new Set(tocados)].sort()) {
    const modelos = porArchivo.get(a);
    if (modelos) out.push(`${AVISO}${a} tiene modelo (${modelos.join(', ')}): ¿sigue valiendo? Revisá la sección del modelo en docs/signature-model/README.md`);
  }
  for (const a of [...porArchivo.keys()].sort()) {
    if (!fs.existsSync(path.join(root, a))) out.push(`${AVISO}${LISTA} nombra ${a}, que no existe: el modelo (${porArchivo.get(a).join(', ')}) se quedó sin el código que describe`);
  }
  return out;
}

function main(argv) {
  const o = { root: process.cwd(), range: null, files: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root' && argv[i + 1]) o.root = path.resolve(argv[++i]);
    else if (a === '--range' && argv[i + 1]) o.range = argv[++i];
    else if (a === '--files') { o.files = argv.slice(i + 1); break; }
    else { console.log(`modeled-files: no entiendo «${a}»; uso: [--root <repo>] --range <base>...<punta> | --files <archivo>…`); return 2; }
  }
  if (!o.range && !o.files) { console.log('modeled-files: falta --range <base>...<punta> o --files <archivo>…'); return 2; }
  let porArchivo; let tocados;
  try {
    porArchivo = leerLista(o.root);
    tocados = o.files || archivosDelRango(o.root, o.range);
  } catch (e) {
    console.log(`modeled-files: no pude mirar: ${e.message}`);
    return 2;
  }
  const lineas = avisos(o.root, porArchivo, tocados);
  if (lineas.length) console.log(lineas.join('\n'));
  else console.log(`modeled-files: el cambio no toca ningún archivo con modelo (${porArchivo.size} en la lista)`);
  return 0;
}

module.exports = { leerLista, avisos, archivosDelRango, LISTA };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
