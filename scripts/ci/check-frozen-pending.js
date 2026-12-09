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
 * hacerse. En un merge en curso, lo que ya traía el otro padre no lo abre este commit. Sacarle la marca de congelado a
 * uno de los dos tampoco entra. Es el único control de esos dos archivos: el de las aprobaciones de la lista se retiró
 * (T-639).
 *
 * Uso: node scripts/ci/check-frozen-pending.js [--repo <dir>]
 * Salida: 0 no abre nada · 1 abre un pendiente en un archivo congelado o le saca la marca (dice cuál y qué hacer) · 2 uso · 3 no medido
 * (git no contestó): «no medido» no es verde.
 * Casos: scripts/tests/pending-outside-door.test.js
 */
const fs = require('fs');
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

/** Los otros padres de un merge en curso (`MERGE_HEAD`, uno por renglón); fuera de un merge, o sin poder leerlo, ninguno. */
function mergeParents(repo) {
  const r = spawnSync('git', ['-C', repo, 'rev-parse', '--absolute-git-dir'], { encoding: 'utf8', windowsHide: true, env: require(path.join(__dirname, '..', 'lib', 'clean-git-env.js')).idiomaFijo() });
  if (r.error || r.status !== 0) return [];
  let text;
  try { text = fs.readFileSync(path.join(r.stdout.trim(), 'MERGE_HEAD'), 'utf8'); } catch (_) { return []; }
  return text.split('\n').map((l) => l.trim()).filter((l) => /^[0-9a-f]{40,64}$/.test(l));
}

function main(argv = process.argv.slice(2)) {
  const a = args(argv);
  if (a.error) { console.error(`check-frozen-pending.js: ${a.error}`); return 2; }
  const OD = require(path.join(__dirname, '..', 'lib', 'pending', 'outside-door.js'));
  const abiertos = [];
  const sinMarca = [];
  const parents = mergeParents(a.repo);
  for (const f of ARCHIVOS) {
    const antes = mostrar(a.repo, 'HEAD', f);
    const despues = mostrar(a.repo, '', f);
    if (antes === null || despues === null) { console.error(`⛔ no pude leer ${f} del último commit o del índice: no medido.`); return 3; }
    // sólo los archivos congelados por la mudanza (la marca, antes o después): un todo.md sin ella no es de la puerta
    if (!OD.congelado(antes, despues)) continue;
    // la marca no se saca: sin ella el archivo deja de mirarse y el commit siguiente abriría lo que quisiera. Borrar el
    // archivo entero sigue pudiendo hacerse
    if (OD.congelado(antes) && despues !== '' && !OD.congelado(despues)) sinMarca.push(f);
    let opened = OD.abiertos(f, antes, despues);
    // en un merge en curso, lo que ya traía otro padre no es nuevo: queda lo que el commit abre contra todos
    for (const p of parents) {
      if (!opened.length) break;
      const other = mostrar(a.repo, p, f);
      if (other === null) { console.error(`⛔ no pude leer ${f} del otro padre del merge (${p.slice(0, 12)}): no medido.`); return 3; }
      const againstOther = new Set(OD.abiertos(f, other, despues).map((h) => h.key));
      opened = opened.filter((h) => againstOther.has(h.key));
    }
    for (const h of opened) abiertos.push({ f, ...h });
  }
  for (const f of sinMarca) console.error(`⛔ ${f} está congelado (T-596): este commit le saca la marca «${OD.MARCA}». Cómo seguir: dejala donde estaba y volvé a commitear; los pendientes se anotan por la puerta (scripts/tools/pending.js). Borrar o mover el archivo entero sí entra.`);
  if (!abiertos.length) return sinMarca.length ? 1 : 0;
  for (const h of abiertos) console.error(`⛔ ${h.f} está congelado (T-596): este commit abre ${h.kind === 'deuda' ? 'la deuda' : 'la propuesta'} «${h.key.slice(0, 100)}».`);
  console.error(`   Anotala por la puerta y sacala del archivo: node "${path.join(__dirname, '..', 'tools', 'pending.js')}" create --kind ${abiertos[0].kind} --key <clave> --title "…" [--detail …] [--story <id>]`);
  return 1;
}

if (require.main === module) process.exitCode = main();
module.exports = { main, args, mergeParents };
