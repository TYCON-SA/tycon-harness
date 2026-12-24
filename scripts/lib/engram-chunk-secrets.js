#!/usr/bin/env node
'use strict';
// engram-chunk-secrets.js — las claves y las notas personales en la memoria compartida, antes de que viaje con un commit
//
// El pre-commit global exporta la memoria del proyecto a `.engram/` y la prepara para el commit. Una nota que trae una
// clave entera viajaría al pedido y quedaría en la historia del repo. Esto mira lo que el próximo commit puede llevar de
// `.engram/`: lo PREPARADO (leído del índice, que es lo que git guarda, no del disco) y lo PENDIENTE en el disco (sin
// seguir o cambiado, que es lo que el gancho prepara después). Dice qué archivo y qué nota traen qué forma de clave,
// sin mostrarla.
//
// Las formas: las claves enteras de proveedor (`provider-secret-shapes.js`), la contraseña o la llave de una cadena de
// conexión, y un valor con pinta de clave escrito junto a su palabra («clave de licencia … es <valor>»,
// «password: <valor>»). Un valor con pinta de clave mezcla mayúsculas, minúsculas y números, y no es una ruta ni un
// identificador armado con palabras.
//
// Las notas personales: las que engram marca con `"scope": "personal"`. Hablan de la persona (sus preferencias, su
// máquina, sus cuentas), no del proyecto, y van al proyecto engram propio de cada persona, que no se sincroniza. engram
// 3.7 ya no las exporta; una versión vieja sí, y el commit no se crea. Frena desde el primer commit, sin modo sombra:
// el campo es exacto (no hay falsos positivos que medir) y una nota que entra queda en el historial del repo.
// La guía: guides/integrations/engram-workflow.md §«Lo personal no se sube».
//
// A mano:
//   node scripts/lib/engram-chunk-secrets.js --repo <dir>
//   node scripts/lib/engram-chunk-secrets.js --repo <dir> --personal-committed          las personales ya subidas (HEAD)
//   node scripts/lib/engram-chunk-secrets.js --repo <dir> --strip-personal [--committed] [--apply]
//        saca las notas personales de los archivos pendientes (o de los ya subidos, con --committed) y deja las demás;
//        sin --apply sólo dice qué sacaría
// Salida: 0 sin claves ni notas personales · 1 hay claves o notas personales, o un archivo que no se pudo leer (una
// línea por cada uno) · 2 no pude mirar (git) o uso.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawnGit } = require('./clean-git-env.js');
const SHAPES = require('./provider-secret-shapes.js');

// lo más que se descomprime de un archivo: más grande no es una memoria exportada, y no se deja colgar el commit
const MAX_TEXTO = 64 * 1024 * 1024;

// la contraseña o la llave de una cadena de conexión (SQL Server, Azure Storage, Service Bus)
const CONEXION = /(?:^|[;\s"'])(?:password|pwd|accountkey|sharedaccesskey)\s*=\s*([^;\s"']{6,})/gi;
// la palabra de una clave y, a pocos caracteres, «es», «is», «:» o «=» y el valor
const PALABRA = /(?:licen[cs]ia|license|clave|contrase[ñn]a|password|passwd|secret[oa]?|token|api[ _-]?key|llave)[^\n]{0,40}?(?:\bes\b|\bis\b|:|=)\s*["'`]?([A-Za-z0-9+/_\-.=]{16,})/gi;
// un identificador armado con palabras («SEC-12.6-alguna-regla-mas») no es una clave aunque mezcle mayúsculas y números
const deCorrido = (v) => v.split(/[-_.]/).filter((x) => /^[a-z]{3,}$/.test(x)).length >= 2;
const conPintaDeClave = (v) => /[0-9]/.test(v) && /[a-z]/.test(v) && /[A-Z]/.test(v) && !/^https?:|\/\w+\//.test(v) && !deCorrido(v);
// la de una cadena de conexión lleva un número y no es una variable ni una expresión de reemplazo (la clave seguida de `=/…/`)
const contrasenaDeVerdad = (v) => /[0-9]/.test(v) && !/^[$<{%/]/.test(v);

/** Las formas de clave de un texto: `['clave de AWS', …]`, sin el valor. */
function formasDe(texto) {
  const t = String(texto || '');
  const out = SHAPES.find(t).map((h) => `clave de ${h.proveedor}`);
  for (const m of t.matchAll(CONEXION)) if (contrasenaDeVerdad(m[1])) { out.push('contraseña o llave de una cadena de conexión'); break; }
  for (const m of t.matchAll(PALABRA)) if (conPintaDeClave(m[1])) { out.push('valor con pinta de clave junto a su palabra'); break; }
  return [...new Set(out)];
}

/** Un texto para la terminal: sin ninguna clave, sin caracteres de control y recortado. */
function paraMostrar(texto, max = 80) {
  let t = SHAPES.redactShapes(String(texto))
    .replace(CONEXION, (m, v) => (contrasenaDeVerdad(v) ? m.replace(v, '***') : m))
    .replace(PALABRA, (m, v) => (conPintaDeClave(v) ? m.replace(v, '***') : m));
  t = t.replace(/[\u0000-\u001f\u007f-\u009f]/g, '?').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Todos los textos de un valor, recursivo. */
function textos(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => textos(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => textos(x, out));
  return out;
}

/**
 * El texto de un archivo de `.engram/`: descomprimido mientras sea gzip (un gzip dentro de otro también, con tope), y
 * leído como UTF-16 si trae su marca. Lanza si no se puede.
 */
function textoDe(buf) {
  let b = buf;
  for (let vueltas = 0; b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b; vueltas += 1) {
    if (vueltas >= 4) throw Object.assign(new Error('demasiados gzip uno dentro de otro'), { code: 'ANIDADO' });
    b = zlib.gunzipSync(b, { maxOutputLength: MAX_TEXTO });
  }
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return b.slice(2).toString('utf16le');
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return Buffer.from(b.slice(2)).swap16().toString('utf16le');
  return b.toString('utf8');
}

// la marca de una nota personal, para un texto que no se pudo leer como memoria exportada
const MARCA_PERSONAL = /"scope"\s*:\s*"personal"/i;
const esPersonal = (item) => Boolean(item && typeof item === 'object' && String(item.scope || '').trim().toLowerCase() === 'personal');

/**
 * Las notas personales de una memoria exportada ya leída: `[{ id, nota }]`, sin el contenido. Se busca a cualquier
 * profundidad, también en la raíz: una forma distinta de la de engram no deja pasar una nota.
 */
function personalesDe(datos, out = [], prof = 0) {
  if (!datos || typeof datos !== 'object' || prof > 32) return out;
  if (esPersonal(datos)) {
    out.push({ id: Number.isInteger(datos.id) ? datos.id : null, nota: paraMostrar(datos.title || datos.type || 'sin título') });
    return out;
  }
  for (const v of Array.isArray(datos) ? datos : Object.values(datos)) personalesDe(v, out, prof + 1);
  return out;
}

/** El valor sin sus notas personales, a cualquier profundidad (la raíz se mira aparte). */
function quitarPersonales(v, prof = 0) {
  if (!v || typeof v !== 'object' || prof > 32) return v;
  if (Array.isArray(v)) return v.filter((x) => !esPersonal(x)).map((x) => quitarPersonales(x, prof + 1));
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, esPersonal(x) ? null : quitarPersonales(x, prof + 1)]));
}

/**
 * Los hallazgos de un archivo: `[{ nota, formas }]` por cada clave y `[{ nota, personal: true, id }]` por cada nota
 * personal. Una memoria exportada se mira nota por nota; otro texto, entero.
 */
function revisarContenido(buf, nombre) {
  const texto = textoDe(buf);
  let datos = null;
  try { datos = JSON.parse(texto); } catch { datos = null; }
  const out = [];
  if (datos && typeof datos === 'object' && !Array.isArray(datos)) {
    const personales = personalesDe(datos);
    for (const p of personales) out.push({ nota: p.nota, personal: true, id: p.id });
    // la marca escrita en un campo de texto llega escapada (\"scope\") y no se confunde con ésta
    if (!personales.length && MARCA_PERSONAL.test(texto)) out.push({ nota: paraMostrar(path.basename(nombre)), personal: true, id: null });
    for (const [lista, items] of Object.entries(datos)) {
      for (const item of Array.isArray(items) ? items : [items]) {
        const formas = formasDe(textos(item).join('\n'));
        if (formas.length) out.push({ nota: paraMostrar(item && typeof item === 'object' ? (item.title || item.type || lista) : lista), formas });
      }
    }
    return out;
  }
  // un .jsonl, o lo que no sea una memoria exportada: renglón por renglón, nombrado por el archivo
  const formas = formasDe(texto);
  if (formas.length) out.push({ nota: paraMostrar(path.basename(nombre)), formas });
  if (MARCA_PERSONAL.test(texto)) out.push({ nota: paraMostrar(path.basename(nombre)), personal: true, id: null });
  return out;
}

/**
 * Una memoria exportada sin sus notas personales: `{ buf, sacadas: [{ id, nota }] }`, o `null` si no es una memoria
 * exportada que se pueda reescribir (otro texto, o gzip dentro de gzip). Lo demás queda igual.
 */
function sinPersonales(buf) {
  if (!(buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b)) return null;
  let datos;
  try { datos = JSON.parse(zlib.gunzipSync(buf, { maxOutputLength: MAX_TEXTO }).toString('utf8')); } catch { return null; }
  // un archivo que entero es una nota personal no se reescribe: se borra
  if (!datos || typeof datos !== 'object' || Array.isArray(datos) || esPersonal(datos)) return null;
  const sacadas = personalesDe(datos);
  if (!sacadas.length) return { buf, sacadas };
  return { buf: zlib.gzipSync(JSON.stringify(quitarPersonales(datos))), sacadas };
}

/** Compatibilidad: los hallazgos de un archivo del disco. */
function revisarArchivo(ruta) { return revisarContenido(fs.readFileSync(ruta), ruta); }

const lista = (repo, args) => {
  // String(): una carpeta que no es texto llega a git como palabra y falla; sin `-C`, git contestaría por la carpeta del proceso
  const r = spawnGit(String(repo), args, { timeout: 'none', binary: true, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args[0]} falló: ${(r.stderr || '').toString().trim() || r.status}`);
  return r.stdout.toString('utf8').split('\0').filter(Boolean);
};

/**
 * Lo que el próximo commit puede llevar de `.engram/`: `[{ ruta, de: 'preparado' | 'disco' }]`. Lo preparado se lee del
 * índice (un archivo preparado y cambiado después en el disco viaja como está en el índice); lo del disco es lo que el
 * gancho prepara después: sin seguir, o cambiado respecto del índice. Un borrado no trae nada que mirar.
 */
function pendientes(repo) {
  const out = [];
  for (const ruta of lista(repo, ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMRT', '--', '.engram'])) out.push({ ruta, de: 'preparado' });
  for (const ruta of lista(repo, ['diff', '--name-only', '-z', '--diff-filter=ACMRT', '--', '.engram'])) out.push({ ruta, de: 'disco' });
  for (const ruta of lista(repo, ['ls-files', '-z', '--others', '--exclude-standard', '--', '.engram'])) out.push({ ruta, de: 'disco' });
  return out;
}

/**
 * El contenido que viajaría. Un enlace simbólico viaja como el texto de su destino: se lee ése, nunca se sigue (un
 * enlace a /dev/zero colgaría el commit). Lo que no es un archivo común ni un enlace (un dispositivo, una tubería) no
 * se lee y frena.
 */
function leer(repo, p) {
  if (p.de === 'disco') {
    const abs = path.join(repo, p.ruta);
    const st = fs.lstatSync(abs);
    if (st.isSymbolicLink()) return Buffer.from(fs.readlinkSync(abs), 'utf8');
    if (!st.isFile()) throw Object.assign(new Error('no es un archivo común'), { code: 'NO_ARCHIVO' });
    if (st.size > MAX_TEXTO) throw Object.assign(new Error('pasa el tope'), { code: 'TOPE' });
    return fs.readFileSync(abs);
  }
  const r = spawnGit(String(repo), ['cat-file', 'blob', `:${p.ruta}`], { timeout: 'none', binary: true, maxBuffer: MAX_TEXTO });
  if (r.status !== 0) throw Object.assign(new Error('no está en el índice'), { code: 'INDICE' });
  return r.stdout;
}

/** Los archivos de memoria ya subidos: los que sigue git en HEAD bajo `.engram/chunks/`. */
function subidos(repo) {
  return lista(repo, ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', '.engram/chunks']).map((ruta) => ({ ruta, de: 'subido' }));
}

const idDe = (ruta) => path.basename(ruta).replace(/\.jsonl(\.gz)?$/, '');

/** Las notas personales ya subidas, una por renglón en la salida. */
function listarSubidas(repo) {
  let archivos;
  try { archivos = subidos(repo); } catch (e) {
    process.stderr.write(`engram: no pude ver la memoria subida (${paraMostrar(e.message, 200)})\n`);
    return 2;
  }
  let total = 0;
  for (const p of archivos) {
    let buf;
    try { buf = fs.readFileSync(path.join(repo, p.ruta)); } catch { continue; } // borrado en el disco: lo dice --strip-personal
    let hallazgos;
    try { hallazgos = revisarContenido(buf, p.ruta).filter((h) => h.personal); } catch { continue; }
    for (const h of hallazgos) { total += 1; process.stdout.write(`${paraMostrar(p.ruta, 120)}\t#${h.id === null ? '?' : h.id}\t${h.nota}\n`); }
  }
  process.stdout.write(`${total} nota(s) personal(es) en la memoria subida de ${paraMostrar(repo, 200)}\n`);
  return total ? 1 : 0;
}

/** Baja la cuenta de notas de cada archivo reescrito en el índice, si el índice está y la lleva. Nunca tira. */
function corregirIndice(repo, cuentas) {
  const f = path.join(repo, '.engram', 'manifest.json');
  try {
    const m = JSON.parse(fs.readFileSync(f, 'utf8'));
    let cambio = false;
    for (const c of Array.isArray(m.chunks) ? m.chunks : []) {
      if (c && cuentas.has(c.id) && Number.isInteger(c.memories)) { c.memories = Math.max(0, c.memories - cuentas.get(c.id)); cambio = true; }
    }
    if (cambio) fs.writeFileSync(f, `${JSON.stringify(m, null, 2)}\n`);
  } catch { /* sin índice, o índice local: se rehace solo desde los archivos */ }
}

/** Saca las notas personales de los archivos pendientes, o de los subidos con `committed`. Con `apply` reescribe. */
function sacarPersonales(repo, { committed, apply }) {
  let archivos;
  try { archivos = committed ? subidos(repo) : pendientes(repo); } catch (e) {
    process.stderr.write(`engram: no pude ver la memoria (${paraMostrar(e.message, 200)})\n`);
    return 2;
  }
  const vistos = new Set();
  const cuentas = new Map();
  let total = 0;
  let trabados = 0;
  for (const p of archivos) {
    // lo que no es un archivo de memoria reescribible (otro lugar de .engram/, otro formato) se mira igual: con la
    // marca, se dice que hay que borrarlo
    if (vistos.has(p.ruta)) continue;
    vistos.add(p.ruta);
    const abs = path.join(repo, p.ruta);
    let r;
    try {
      const st = fs.lstatSync(abs);
      r = st.isFile() && st.size <= MAX_TEXTO ? sinPersonales(fs.readFileSync(abs)) : null;
    } catch { r = null; }
    if (r === null) {
      let marca = false;
      try { marca = MARCA_PERSONAL.test(textoDe(fs.readFileSync(abs))); } catch { marca = false; }
      if (marca) { trabados += 1; process.stderr.write(`⛔ engram: ${paraMostrar(p.ruta, 120)} trae una nota personal y no lo puedo reescribir: borralo de .engram/chunks/ y volvé el índice a como estaba.\n`); }
      continue;
    }
    if (!r.sacadas.length) continue;
    total += r.sacadas.length;
    cuentas.set(idDe(p.ruta), r.sacadas.length);
    for (const s of r.sacadas) process.stdout.write(`${apply ? 'saqué' : 'sacaría'} de ${paraMostrar(p.ruta, 120)} la nota #${s.id === null ? '?' : s.id} «${s.nota}»\n`);
    if (apply) fs.writeFileSync(abs, r.buf);
  }
  if (apply && cuentas.size) corregirIndice(repo, cuentas);
  if (!total && !trabados) { process.stdout.write('ninguna nota personal que sacar\n'); return 0; }
  if (total && apply) process.stdout.write(`listo: ${total} nota(s) fuera. Prepará .engram/ (git add .engram/) y commiteá.\n`);
  if (total && !apply) process.stdout.write(`${total} nota(s). Para sacarlas, lo mismo con --apply.\n`);
  return trabados ? 1 : 0;
}

function main(argv) {
  const i = argv.indexOf('--repo');
  const repo = path.resolve(i >= 0 && argv[i + 1] ? argv[i + 1] : process.cwd());
  if (argv.includes('--personal-committed')) return listarSubidas(repo);
  if (argv.includes('--strip-personal')) return sacarPersonales(repo, { committed: argv.includes('--committed'), apply: argv.includes('--apply') });
  let archivos;
  try { archivos = pendientes(repo); } catch (e) {
    process.stderr.write(`engram: no pude ver qué memoria está pendiente (${paraMostrar(e.message, 200)})\n`);
    return 2;
  }
  let malos = 0;
  let personales = 0;
  for (const p of archivos) {
    const nombre = paraMostrar(p.ruta, 120);
    // el nombre del archivo también viaja
    const enElNombre = formasDe(p.ruta);
    if (enElNombre.length) { malos += 1; process.stderr.write(`⛔ engram: el nombre de ${nombre} trae ${enElNombre.join(', ')}.\n`); }
    let hallazgos;
    try { hallazgos = revisarContenido(leer(repo, p), p.ruta); } catch (e) {
      malos += 1;
      process.stderr.write(`⛔ engram: ${nombre} (${p.de}) no se pudo leer (${/^[A-Z_]{2,30}$/.test(String(e.code)) ? e.code : 'no es texto ni gzip legible, o pasa el tope'}): no se puede saber si trae una clave. Borralo o volvé a exportarlo.\n`);
      continue;
    }
    for (const h of hallazgos) {
      malos += 1;
      if (h.personal) {
        personales += 1;
        process.stderr.write(`⛔ engram: ${nombre} (${p.de}), nota ${h.id === null ? '' : `#${h.id} `}«${h.nota}»: es personal (habla de la persona, no del proyecto).\n`);
      } else {
        process.stderr.write(`⛔ engram: ${nombre} (${p.de}), nota «${h.nota}»: ${h.formas.join(', ')}.\n`);
      }
    }
  }
  if (personales) {
    process.stderr.write(`⛔ engram: el commit no se crea — una nota personal no viaja en la memoria compartida. Sacala de lo que sube y dejá las demás:\n`
      + `    node "${__filename}" --repo "${repo}" --strip-personal --apply\n`
      + '    y después: git add .engram/ y volvé a commitear. Para no perderla, guardala en tu proyecto personal, que no se sincroniza:\n'
      + '    engram save "<título>" "<texto>" --project personal-<tu usuario> --scope personal. Más en guides/integrations/engram-workflow.md §«Lo personal no se sube».\n');
  }
  if (malos > personales) {
    process.stderr.write('⛔ engram: el commit no se crea — esa memoria iría con la clave al repo y a su historia. Sacá la clave de la nota en engram y borrá de .engram/ el archivo que la trae; el commit pasa cuando ningún archivo pendiente la tiene.\n');
  }
  return malos ? 1 : 0;
}

module.exports = { formasDe, paraMostrar, revisarContenido, revisarArchivo, pendientes, personalesDe, sinPersonales };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
