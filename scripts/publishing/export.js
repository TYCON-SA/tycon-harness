#!/usr/bin/env node
'use strict';
// export.js — los lectores de git y del nombre público que comparte la verificación diaria de lo publicado
//
// POR QUÉ EXISTE: el repo público es la fuente del arnés y nadie arma una copia ni la clasifica. Quedan acá los lectores
// que usan la verificación diaria (mirror.js), el pedido de su token (github-app-token.js) y los frenos de nombres:
//   · el git aislado de la máquina (`git`, `salidaGit`): sin las variables GIT_* heredadas, sin la configuración global
//     ni la del sistema, sin atributos, autocrlf ni hooks;
//   · el árbol de un commit (`listarArbol`) y el contenido de muchos objetos de una vez (`leerObjetos`);
//   · el nombre del repo público (`readPublicRepo`), en un solo lugar, y los archivos que pueden escribirlo
//     (`readPublicNameExceptions`).
// La verificación diaria busca este archivo por su nombre: tiene que seguir en esta ruta.
//
// CÓMO FALLA: cada lector tira `NoPudo` con el motivo; quien lo usa decide su salida. Corrido a mano sale 2: ya no
// clasifica ni arma copias.
// Guía: guides/maintaining/mirror-publishing.md

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ_PROPIA = path.resolve(__dirname, '..', '..');
// la identidad fija de los commits de la copia: la verificación la acepta como autora
const AUTOR = Object.freeze({ nombre: 'TYCON', email: 'arnes@tycon.com.ar' });
// El nombre del repo público, en UN solo lugar (Casos: scripts/tests/export.test.js). Sólo lo lee `readPublicRepo`.
const PUBLIC_REPOS = 'scripts/publishing/public-repos.json';
const PUBLIC_NAME_OK = /^[A-Za-z0-9._-]+$/;
// Los archivos que pueden escribir la dirección del repo público, cada uno con su motivo: la prueba del nombre y quien
// la necesite leen lo mismo, con readPublicNameExceptions.
const PUBLIC_NAME_EXCEPTIONS = 'scripts/publishing/public-name-exceptions.json';

class NoPudo extends Error {
  constructor(motivo, extra = {}) {
    super(motivo);
    this.extra = extra;
  }
}

function leerJson(ruta, que) {
  let crudo;
  try {
    crudo = fs.readFileSync(ruta, 'utf8');
  } catch (e) {
    throw new NoPudo(`no pude leer ${que} ${ruta} (${e.code || e.message})`);
  }
  try {
    return JSON.parse(crudo);
  } catch (e) {
    throw new NoPudo(`${que} ${ruta} no es JSON válido (${e.message})`);
  }
}

// ── git, aislado de la máquina ─────────────────────────────────────────────────────────────────────────────
// Sin las variables GIT_* heredadas (un hook de git deja GIT_DIR/GIT_INDEX_FILE puestas y redirigirían todo), sin
// la configuración global ni la de sistema, y sin atributos, autocrlf ni hooks. El ambiente se arma al cargar el módulo:
// la verificación diaria lo carga DESPUÉS de sacar su token del ambiente.
const AMBIENTE_GIT = (() => {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('GIT_')) env[k] = v;
  return Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' });
})();
const GIT_AISLADO = ['-c', 'core.autocrlf=false', '-c', 'core.attributesFile=/dev/null', '-c', 'core.hooksPath=/dev/null'];

function git(dir, args, { input, env, binario } = {}) {
  const opciones = { env: env ? { ...AMBIENTE_GIT, ...env } : AMBIENTE_GIT, maxBuffer: 1024 * 1024 * 1024 };
  // Con salida binaria la entrada va como Buffer: spawnSync codifica una entrada de texto con `encoding`.
  if (binario) opciones.input = input === undefined ? undefined : Buffer.from(input, 'utf8');
  else Object.assign(opciones, { input, encoding: 'utf8' });
  const r = spawnSync('git', ['-C', dir, ...GIT_AISLADO, ...args], { windowsHide: true, ...opciones });
  if (r.error) throw new NoPudo(`no pude correr git ${args[0]} (${r.error.code || r.error.message})`);
  return r;
}

function salidaGit(dir, args, opts = {}) {
  const r = git(dir, args, opts);
  if (r.status !== 0) throw new NoPudo(`git ${args.join(' ')} falló en ${dir}: ${String(r.stderr).trim()}`);
  return r.stdout;
}

/** Las entradas de `git ls-tree -r` de un commit: `{ modo, tipo, obj, ruta }`. */
function listarArbol(repo, sha) {
  const out = salidaGit(repo.dir, ['ls-tree', '-r', '-z', '--full-tree', sha]);
  const entradas = [];
  for (const reg of out.split('\0')) {
    if (!reg) continue;
    const tab = reg.indexOf('\t');
    const [modo, tipo, obj] = reg.slice(0, tab).split(' ');
    entradas.push({ modo, tipo, obj, ruta: reg.slice(tab + 1) });
  }
  return entradas;
}

/** El contenido de muchos objetos con `git cat-file --batch`, sin pasar por el árbol de trabajo. Un objeto de
 *  git no cambia nunca (su nombre ES su contenido): lo ya leído se recuerda. El freno de nombres nuevos lee
 *  los mismos archivos en la foto de antes y en la de después; sin esto serían varios procesos por commit.
 *  Se lee por tandas de hasta `tope` bytes: la salida de un proceso no puede pasar el búfer de `git()`, y la historia
 *  entera de un repo lo pasa (la verificación del espejo lee cada archivo de cada ref). El tamaño de cada objeto sale
 *  antes de `--batch-check`, que contesta sólo la cabecera de cada objeto. Una cabecera sin tamaño o una salida que no
 *  cierra justo donde termina el último objeto no se dan por leídas: un objeto a medias se revisaría como si fuera entero. */
const OBJETOS_LEIDOS = new Map();
const TOPE_DE_TANDA = 256 * 1024 * 1024;
const tamanoDe = (cab, esperado) => {
  if (cab[1] === 'missing' || cab[0] !== esperado) throw new NoPudo(`git cat-file no devolvió el objeto ${esperado} (${cab.join(' ')})`);
  const n = Number(cab[2]);
  if (!Number.isSafeInteger(n) || n < 0) throw new NoPudo(`git cat-file no dio el tamaño del objeto ${esperado} (${cab.join(' ')})`);
  return n;
};
/** Los pedidos en tandas de hasta `tope` bytes, en su orden. Un objeto que solo ya pasa el tope va solo en la suya. */
function partirEnTandas(pedidos, tamanos, tope) {
  const tandas = [];
  let tanda = [];
  let bytes = 0;
  pedidos.forEach((pedido, k) => {
    if (tanda.length && bytes + tamanos[k] > tope) { tandas.push(tanda); tanda = []; bytes = 0; }
    tanda.push(pedido);
    bytes += tamanos[k];
  });
  if (tanda.length) tandas.push(tanda);
  return tandas;
}
function leerObjetos(repo, shas, { tope = TOPE_DE_TANDA } = {}) {
  const unicos = [...new Set(shas)];
  const mapa = new Map();
  if (!unicos.length) return mapa;
  const clave = (sha) => `${repo.dir}\0${sha}`;
  const faltan = unicos.filter((sha) => !OBJETOS_LEIDOS.has(clave(sha)));
  if (faltan.length) {
    const cabeceras = String(salidaGit(repo.dir, ['cat-file', '--batch-check'], { input: `${faltan.join('\n')}\n` })).split('\n');
    const tamanos = faltan.map((esperado, k) => tamanoDe((cabeceras[k] || '').split(' '), esperado));
    for (const pedidos of partirEnTandas(faltan, tamanos, tope)) {
      const out = salidaGit(repo.dir, ['cat-file', '--batch'], { input: `${pedidos.join('\n')}\n`, binario: true });
      let i = 0;
      for (const esperado of pedidos) {
        const fin = out.indexOf(0x0a, i);
        const cab = (fin < 0 ? out.slice(i) : out.slice(i, fin)).toString('utf8').split(' ');
        const n = tamanoDe(cab, esperado);
        if (fin < 0 || fin + 1 + n >= out.length || out[fin + 1 + n] !== 0x0a) throw new NoPudo(`git cat-file cortó el objeto ${esperado}`);
        OBJETOS_LEIDOS.set(clave(esperado), out.slice(fin + 1, fin + 1 + n));
        i = fin + 1 + n + 1;
      }
      if (i !== out.length) throw new NoPudo(`git cat-file devolvió ${out.length - i} bytes de más`);
    }
  }
  for (const sha of unicos) mapa.set(sha, OBJETOS_LEIDOS.get(clave(sha)));
  return mapa;
}

// ── el nombre público ──────────────────────────────────────────────────────────────────────────────────────────
/**
 * El nombre público del repo: `{ org, repo }` de `public-repos.json` (o del archivo dado). Es el único
 * lector de esas claves. Tira NoPudo si el archivo falta o no se lee, si le falta una de las dos claves o si una trae
 * caracteres fuera de [A-Za-z0-9._-].
 */
function readPublicRepo(file = path.join(RAIZ_PROPIA, PUBLIC_REPOS)) {
  const datos = leerJson(file, 'el nombre público');
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) throw new NoPudo(`el nombre público ${file} no es un objeto con "org" y "repo"`);
  const out = {};
  for (const k of ['org', 'repo']) {
    const v = datos[k];
    if (typeof v !== 'string' || !v) throw new NoPudo(`el nombre público ${file}: falta "${k}"`);
    if (!PUBLIC_NAME_OK.test(v)) throw new NoPudo(`el nombre público ${file}: "${k}" = «${v}» tiene caracteres fuera de [A-Za-z0-9._-]`);
    out[k] = v;
  }
  return out;
}

/**
 * Los archivos que pueden escribir la dirección del repo público: `[{ path, why }]` de `public-name-exceptions.json` (o del
 * archivo dado). Una ruta que termina en «/» vale para toda la carpeta. Tira (NoPudo) si el archivo falta o no se lee, si
 * una entrada no trae ruta o motivo, o si una ruta se repite: exceptuar sin motivo es esconder.
 */
function readPublicNameExceptions(file = path.join(RAIZ_PROPIA, PUBLIC_NAME_EXCEPTIONS)) {
  const datos = leerJson(file, 'las excepciones del nombre público');
  const lista = datos && Array.isArray(datos.files) ? datos.files : null;
  if (!lista) throw new NoPudo(`las excepciones del nombre público ${file} no traen "files" (una lista de { path, why })`);
  const vistas = new Set();
  return lista.map((e, i) => {
    const p = e && typeof e.path === 'string' ? e.path.trim() : '';
    const why = e && typeof e.why === 'string' ? e.why.trim() : '';
    if (!p) throw new NoPudo(`las excepciones del nombre público ${file}: la entrada ${i} no trae "path"`);
    if (!why) throw new NoPudo(`las excepciones del nombre público ${file}: ${p} no trae "why" (exceptuar sin motivo es esconder)`);
    if (vistas.has(p)) throw new NoPudo(`las excepciones del nombre público ${file}: ${p} está dos veces`);
    vistas.add(p);
    return { path: p, why };
  });
}

module.exports = {
  NoPudo, git, salidaGit, listarArbol, leerObjetos, partirEnTandas, readPublicRepo, readPublicNameExceptions,
  // la identidad fija del commit de la copia (la prueba de la verificación la acepta como autora)
  COMMIT_IDENTITY: AUTOR,
};

if (require.main === module) {
  process.stderr.write('⛔ exportador: ya no clasifica ni arma copias: el repo público es la fuente. Quedan sus lectores, que usa la verificación diaria (scripts/publishing/mirror.js).\n');
  process.exitCode = 2;
}
