'use strict';
/**
 * signed-record-folder.js — un archivo por firma en las constancias del repo que tienen además un `.jsonl` viejo.
 *
 * Las exenciones de una historia (`.tycon/exemptions.jsonl`) y las exenciones en vivo de un criterio
 * (`.tycon/runtime-waivers.jsonl`) son archivos protegidos: si cada firma les sumara un renglón al final, dos ramas que
 * firman a la vez chocarían ahí al traer main, y el choque no se podría resolver a mano. Por eso cada firma nueva va a
 * una carpeta al lado, un archivo por firma, con el nombre sacado de su contenido: dos firmas distintas nunca caen en el
 * mismo nombre y dos ramas que firman a la vez agregan dos archivos distintos, como en la carpeta de los cambios de
 * controles. El portón de CI corre sin el skill y lleva su propio lector de la carpeta (scripts/ci/tycon-ci-gate.js).
 *
 * El archivo viejo no se migra: se sigue leyendo junto con la carpeta. Cada lector recibe el texto de los dos, un
 * renglón por firma, como si fuera el `.jsonl` de antes.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { slashPath } = require('./path-resolver.js');

// el archivo viejo → la carpeta de las firmas nuevas
const CARPETAS = Object.freeze({
  '.tycon/exemptions.jsonl': '.tycon/exemptions',
  '.tycon/runtime-waivers.jsonl': '.tycon/runtime-waivers',
});

const sinBarras = (r) => slashPath(r).replace(/^\.\//, '');

/** La carpeta (relativa a la raíz del repo) de las firmas nuevas de `rutaVieja`, o null si no tiene. */
function carpetaDe(rutaVieja) {
  return CARPETAS[sinBarras(rutaVieja)] || null;
}

/** El nombre del archivo de una firma: la huella de su renglón. */
const nombreDe = (renglon) => `${crypto.createHash('sha256').update(renglon).digest('hex')}.json`;

// un `.json` hijo directo de la carpeta: lo demás que haya ahí no es una firma
const esFirma = (nombre) => /^[^/\\]+\.json$/i.test(nombre);

/**
 * Escribe la firma `objeto` en su archivo de la carpeta de `rutaVieja`, en el repo `repoRoot`. `reemplaza(o)`: las
 * firmas de la carpeta que ésta reemplaza (la misma, firmada de nuevo con el cuadro) se borran. Devuelve la ruta escrita.
 */
function escribir(repoRoot, rutaVieja, objeto, { reemplaza = null } = {}) {
  const carpeta = path.join(repoRoot, carpetaDe(rutaVieja));
  const renglon = JSON.stringify(objeto);
  const destino = path.join(carpeta, nombreDe(renglon));
  fs.mkdirSync(carpeta, { recursive: true });
  if (reemplaza) {
    for (const f of archivosDe(carpeta)) {
      if (f === destino) continue;
      let o = null;
      try { o = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { o = null; }
      if (o && reemplaza(o)) fs.rmSync(f, { force: true });
    }
  }
  fs.writeFileSync(destino, `${renglon}\n`);
  return destino;
}

/** Los archivos de firma de una carpeta en el disco, ordenados; [] si no existe. */
function archivosDe(carpeta) {
  try { return fs.readdirSync(carpeta).filter(esFirma).sort().map((n) => path.join(carpeta, n)); } catch (_) { return []; }
}

/** Los archivos que forman el registro en el disco: el viejo (exista o no) y cada firma de la carpeta. */
function archivos(repoRoot, rutaVieja) {
  return [path.join(repoRoot, sinBarras(rutaVieja)), ...archivosDe(path.join(repoRoot, carpetaDe(rutaVieja)))];
}

// los textos, uno por archivo, unidos de a renglones: cada uno termina en salto
const unir = (textos) => textos.filter((t) => typeof t === 'string' && t.length)
  .map((t) => (t.endsWith('\n') ? t : `${t}\n`)).join('');

/** El texto del registro en el disco: el archivo viejo y cada firma de la carpeta, un renglón por firma. */
function leer(repoRoot, rutaVieja) {
  return unir(archivos(repoRoot, rutaVieja).map((f) => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return null; } }));
}

/**
 * El texto del registro como lo ve git: en el commit `ref`, o en el índice con `ref` = '' (lo que se commitea). Las rutas
 * van desde la raíz del repo, se llame desde la carpeta que se llame.
 * `git(args)` devuelve la salida o lanza. null si no hay ni archivo viejo ni firmas.
 */
function leerEnGit(git, ref, rutaVieja) {
  const vieja = sinBarras(rutaVieja);
  const carpeta = carpetaDe(vieja);
  const mostrar = (rel) => { try { return git(['show', `${ref || ''}:${rel}`]); } catch (_) { return null; } };
  let nombres = [];
  try {
    const salida = ref
      ? git(['ls-tree', '-z', '--full-tree', '--name-only', ref, '--', `${carpeta}/`])
      : git(['ls-files', '-z', '--cached', '--full-name', '--', `:(top)${carpeta}/`]);
    nombres = String(salida).split('\0').filter(Boolean).filter((r) => path.posix.dirname(r) === carpeta && esFirma(path.posix.basename(r))).sort();
  } catch (_) { nombres = []; }
  const textos = [mostrar(vieja), ...nombres.map(mostrar)];
  return textos.some((t) => t !== null) ? unir(textos) : null;
}

module.exports = { CARPETAS, carpetaDe, nombreDe, escribir, archivos, leer, leerEnGit };
