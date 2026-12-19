#!/usr/bin/env node
/**
 * story-move-manifest.js — arma el manifiesto de una mudanza de historias de un repo a otro.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * Cuando un producto pasa historias ya cerradas de un repo a otro, en el destino aparecen nuevas en `done` y el portón
 * de CI les pide firmas y registros que ya tuvieron en el origen. El portón las acepta como «ya estaban» si el pedido
 * trae un manifiesto (`.tycon/story-moves/<nombre>.json`) con el repo y el commit de origen y la huella de cada
 * archivo, y el dueño del código aprueba ese pedido en la plataforma (guides/ci-gate.md §«La mudanza de historias»).
 * El servidor de destino no ve el origen: la comparación con el origen se hace acá, en la máquina que tiene los dos.
 *
 * ── QUÉ HACE ─────────────────────────────────────────────────────────────────────────────────────────────────────
 * Mira lo que el repo destino agrega contra `--base` (lo commiteado y lo que está en el índice) y busca cada archivo
 * agregado en el árbol del commit de origen, por su contenido exacto. Los que están idénticos van al manifiesto con su
 * ruta en el origen y su huella; los que no, se listan aparte (`missing`) y no van: el portón los revisa con las
 * reglas de siempre. Escribe el manifiesto en el destino y no hace commit. No cambia nada en el repo de origen.
 *
 * Uso:  node story-move-manifest.js --from <repo origen> --commit <ref> --to <repo destino> --name <nombre>
 *                                   [--base <ref>] [--source-name <texto>] [--json]
 *       `--base` lo de antes en el destino (por defecto HEAD); `--source-name` cómo se nombra el origen en el manifiesto
 *       (por defecto, el nombre de su carpeta).
 * Exit: 0 escribió el manifiesto · 1 nada que mudar, o no pudo · 2 uso
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// la carpeta de los manifiestos es la que lee la regla de la mudanza (el portón y el lint del commit)
const { CARPETA } = require(path.join(__dirname, '..', 'lib', 'story-move.js'));

function git(repo, args, opts) {
  return execFileSync('git', ['-C', repo, ...args], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024, ...(opts || {}), windowsHide: true });
}

/** Los blobs de un árbol: `Map<id del blob, [rutas]>`. */
function blobsDe(repo, ref) {
  const out = new Map();
  for (const e of git(repo, ['ls-tree', '-r', '-z', ref]).toString('utf8').split('\0')) {
    const m = /^\d+ blob ([0-9a-f]+)\t(.+)$/s.exec(e);
    if (m) out.set(m[1], [...(out.get(m[1]) || []), m[2]]);
  }
  return out;
}

/** Lo que el índice del destino agrega contra `base`: `[{ ruta, blob }]`. */
function agregados(repo, base) {
  // con renombres, como los lee el portón: un archivo que se renombra dentro del destino no es de la mudanza
  const partes = git(repo, ['diff', '--cached', '--name-status', '-M', '-z', base]).toString('utf8').split('\0');
  const nuevas = [];
  for (let i = 0; i < partes.length;) {
    const letra = (partes[i] || '').charAt(0);
    if (!letra) { i += 1; continue; }
    if (letra === 'R' || letra === 'C') { i += 3; continue; }
    if (letra === 'A') nuevas.push(partes[i + 1]);
    i += 2;
  }
  const indice = new Map();
  for (const e of git(repo, ['ls-files', '-s', '-z']).toString('utf8').split('\0')) {
    const m = /^\d+ ([0-9a-f]+) 0\t(.+)$/s.exec(e);
    if (m) indice.set(m[2], m[1]);
  }
  return nuevas.filter((r) => !r.startsWith(`${CARPETA}/`) && indice.has(r)).map((r) => ({ ruta: r, blob: indice.get(r) }));
}

function armar({ from, commit, to, name, base = 'HEAD', sourceName }) {
  if (!/^[A-Za-z0-9._-]+$/.test(name || '')) throw new Error('--name: letras, números, punto, guion y guion bajo');
  const destino = path.join(to, CARPETA, `${name}.json`);
  if (fs.existsSync(destino)) throw new Error(`ya existe ${path.join(CARPETA, `${name}.json`)}: elegí otro --name`);
  const sha = git(from, ['rev-parse', '--verify', `${commit}^{commit}`]).toString('utf8').trim();
  const origen = blobsDe(from, sha);
  const files = [];
  const missing = [];
  for (const a of agregados(to, base)) {
    const rutas = origen.get(a.blob);
    if (!rutas) { missing.push(a.ruta); continue; }
    // con el mismo contenido en varias rutas del origen, la del mismo nombre de archivo
    const de = rutas.find((r) => path.posix.basename(r) === path.posix.basename(a.ruta)) || rutas[0];
    const bytes = git(to, ['show', `:${a.ruta}`]);
    files.push({ path: a.ruta, from: de, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
  }
  if (!files.length) {
    throw new Error(!missing.length && base === 'HEAD'
      ? 'el destino no agrega nada contra HEAD: si la mudanza ya está commiteada en la rama, pasá --base con la rama de la que salió (por ejemplo --base origin/main)'
      : 'ningún archivo agregado en el destino está idéntico en el commit de origen');
  }
  const manifiesto = { v: 1, source: { repo: sourceName || path.basename(path.resolve(from)), commit: sha }, files };
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, `${JSON.stringify(manifiesto, null, 2)}\n`);
  return { manifest: path.join(CARPETA, `${name}.json`), files: files.length, missing };
}

function main(argv) {
  const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const o = { from: arg('--from'), commit: arg('--commit'), to: arg('--to'), name: arg('--name'), base: arg('--base') || 'HEAD', sourceName: arg('--source-name') };
  if (!o.from || !o.commit || !o.to || !o.name) {
    console.error('uso: story-move-manifest.js --from <repo origen> --commit <ref> --to <repo destino> --name <nombre> [--base <ref>] [--source-name <texto>] [--json]');
    return 2;
  }
  let r;
  try { r = armar(o); } catch (e) {
    console.error(`⛔ mudanza: ${(e.stderr && String(e.stderr).trim()) || e.message}`);
    return 1;
  }
  if (argv.includes('--json')) { console.log(JSON.stringify(r)); return 0; }
  console.log(`mudanza: ${r.files} archivo(s) idénticos al origen en ${r.manifest}. Commitealo con la mudanza; el dueño del código aprueba ese pedido.`);
  if (r.missing.length) {
    console.log(`  ${r.missing.length} agregado(s) que no están idénticos en el origen y no van al manifiesto (el portón los revisa como siempre):`);
    for (const m of r.missing) console.log(`   · ${m}`);
  }
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { armar, CARPETA };
