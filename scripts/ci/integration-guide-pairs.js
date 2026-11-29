#!/usr/bin/env node
'use strict';
/**
 * integration-guide-pairs.js — cada guía de una integración va con su versión en inglés al lado.
 *
 * Las guías de guides/integrations/ las usa gente de afuera: cada una nace con su par `<nombre>.en.md`. Este control mira
 * lo que va al commit (el índice de git) y frena:
 *   · una guía en castellano que se suma o se cambia sin su `.en.md` en el índice;
 *   · una guía en castellano que se cambia sin tocar su par en el mismo commit (el inglés quedaría atrás);
 *   · una que se borra dejando la otra, y un `.en.md` sin su guía en castellano.
 * Corregir sólo el inglés no pide tocar la castellana. Mover las dos (borrar y sumar) pasa.
 *
 * Uso: node scripts/ci/integration-guide-pairs.js --repo <dir>
 *   sale 0 si cada guía tocada tiene su par · 1 si falta o quedó atrás · 2 si no pude mirar (git)
 * Casos: scripts/tests/integration-guide-pairs.test.js
 */

const path = require('path');
const { spawnSync } = require('child_process');

const CARPETA = 'guides/integrations/';
const MAX_BUFFER = 64 * 1024 * 1024;

class NoPudeMirar extends Error {}

function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, '-c', 'core.quotePath=false', ...args], { encoding: 'utf8', maxBuffer: MAX_BUFFER });
  if (r.error || r.status !== 0) throw new NoPudeMirar(`git ${args.join(' ')}: ${(r.error && r.error.message) || (r.stderr || '').trim() || `salió ${r.status}`}`);
  return r.stdout;
}

// la extensión sin distinguir mayúsculas: `acme.MD` también es una guía
const esGuia = (p) => p.startsWith(CARPETA) && /\.md$/i.test(p);
const esIngles = (p) => /\.en\.md$/i.test(p);
const parDe = (p) => (esIngles(p) ? p.replace(/\.en(\.md)$/i, '$1') : p.replace(/(\.md)$/i, '.en$1'));

/** Los problemas de lo que va al commit en `repo`: una lista de textos (vacía si cada guía tocada tiene su par). */
function revisar(repo) {
  // separado por NUL (-z): un nombre con comillas, una barra invertida o un tabulador no sale entre comillas ni se parte
  const cambios = new Map();
  const campos = git(repo, ['diff', '--cached', '--name-status', '--no-renames', '-z']).split('\0');
  for (let i = 0; i + 1 < campos.length; i += 2) {
    const estado = campos[i]; const ruta = campos[i + 1];
    // un cambio de tipo (T: a enlace, por ejemplo) es un cambio
    if (estado && ruta && esGuia(ruta)) cambios.set(ruta, estado[0] === 'T' ? 'M' : estado[0]);
  }
  if (!cambios.size) return [];
  // lo que de verdad va al commit: el árbol que escribe el índice (un par sólo anunciado con `git add -N` no está)
  const arbol = git(repo, ['write-tree']).trim();
  const enIndice = new Set(git(repo, ['ls-tree', '-r', '--name-only', '-z', arbol, '--', CARPETA]).split('\0').filter(Boolean));
  const problemas = [];
  for (const [ruta, estado] of cambios) {
    const par = parDe(ruta);
    if (estado === 'D') {
      if (enIndice.has(par)) problemas.push(`${ruta}: se borra y queda ${par}; borrá las dos o ninguna.`);
      continue;
    }
    if (esIngles(ruta)) {
      if (!enIndice.has(par)) problemas.push(`${ruta}: no tiene su guía en castellano (${par}).`);
      continue;
    }
    if (!enIndice.has(par)) problemas.push(`${ruta}: falta su versión en inglés, ${par}, en el mismo commit.`);
    else if (estado === 'M' && !cambios.has(par)) problemas.push(`${ruta}: cambia sin tocar su par ${par}; llevá el mismo cambio al inglés en este commit.`);
  }
  return problemas;
}

function main(argv) {
  const i = argv.indexOf('--repo');
  const repo = path.resolve(i >= 0 && argv[i + 1] ? argv[i + 1] : '.');
  let problemas;
  try { problemas = revisar(repo); } catch (e) {
    process.stderr.write(`integration-guide-pairs: no pude mirar lo que va al commit (${e.message}); no poder mirar no es verde.\n`);
    return 2;
  }
  if (!problemas.length) return 0;
  process.stderr.write(`integration-guide-pairs: cada guía de ${CARPETA} va con su versión en inglés al lado.\n${problemas.map((p) => `  · ${p}`).join('\n')}\n`);
  return 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { revisar, parDe };
