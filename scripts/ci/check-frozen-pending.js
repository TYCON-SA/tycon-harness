#!/usr/bin/env node
'use strict';
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/*
 * check-frozen-pending.js — para el pre-commit de un repo con los archivos de pendientes de antes (el privado del
 * arnés): `tasks/todo.md` y `guides/guide-update-proposals.md` quedaron congelados con la mudanza de los pendientes
 * (T-596). Un commit que abre una deuda o una propuesta nueva en alguno de los dos no entra: los pendientes se anotan
 * por la puerta (`scripts/tools/pending.js`) y viven en el tablero.
 *
 * Compara lo que va al commit (el índice) con el último commit, por clave, con la misma lectura que el aviso de arranque
 * (scripts/lib/pending/outside-door.js): cerrar, reescribir o mover un pendiente que ya estaba sigue pudiendo
 * hacerse. Reemplaza al control de las aprobaciones de la lista (check-pending-approvals.js), que leía todo.md.
 *
 * Uso: node scripts/ci/check-frozen-pending.js [--repo <dir>]
 * Salida: 0 no abre nada · 1 abre un pendiente en un archivo congelado (dice cuál y qué hacer) · 2 uso · 3 no medido
 * (git no contestó): «no medido» no es verde.
 * Casos: scripts/tests/pending-outside-door.test.js
 */
const path = require('path');
const { spawnSync } = require('child_process');

const ARCHIVOS = ['tasks/todo.md', 'guides/guide-update-proposals.md'];

function args(argv) {
  const o = { repo: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--repo' && argv[i + 1]) o.repo = argv[++i];
    else return { error: `opción desconocida o sin valor: ${argv[i]}` };
  }
  return o;
}

/** `git show <rev>:<archivo>`: el texto, '' si no existe ahí, o null si git falló por otra cosa. */
function mostrar(repo, rev, f) {
  // el error se lee por su texto: git en inglés, en cualquier máquina
  const r = spawnSync('git', ['-C', repo, 'show', `${rev}:${f}`], { encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024, env: require(path.join(__dirname, '..', 'lib', 'clean-git-env.js')).idiomaFijo() });
  if (r.error) return null;
  if (r.status === 0) return r.stdout;
  return /does not exist|exists on disk, but not in|bad revision|invalid object name|unknown revision/i.test(r.stderr || '') ? '' : null;
}

function main(argv = process.argv.slice(2)) {
  const a = args(argv);
  if (a.error) { console.error(`check-frozen-pending.js: ${a.error}`); return 2; }
  const OD = require(path.join(__dirname, '..', 'lib', 'pending', 'outside-door.js'));
  const abiertos = [];
  for (const f of ARCHIVOS) {
    const antes = mostrar(a.repo, 'HEAD', f);
    const despues = mostrar(a.repo, '', f);
    if (antes === null || despues === null) { console.error(`⛔ no pude leer ${f} del último commit o del índice: no medido.`); return 3; }
    // sólo los archivos congelados por la mudanza (la marca, antes o después): un todo.md sin ella no es de la puerta
    if (!OD.congelado(antes, despues)) continue;
    for (const h of OD.abiertos(f, antes, despues)) abiertos.push({ f, ...h });
  }
  if (!abiertos.length) return 0;
  for (const h of abiertos) console.error(`⛔ ${h.f} está congelado (T-596): este commit abre ${h.kind === 'deuda' ? 'la deuda' : 'la propuesta'} «${h.key.slice(0, 100)}».`);
  console.error(`   Anotala por la puerta y sacala del archivo: node "${path.join(__dirname, '..', 'tools', 'pending.js')}" create --kind ${abiertos[0].kind} --key <clave> --title "…" [--detail …] [--story <id>]`);
  return 1;
}

if (require.main === module) process.exitCode = main();
module.exports = { main, args };
