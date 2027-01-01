#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../../../scripts/lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/*
 * publish-private-pr.js — publica un pedido de un repo que entra sólo con el sí del dueño y, si su rama pide un voto, lo
 * vota a favor: las dos cosas con una sola firma del dueño.
 *
 * POR QUÉ EXISTE. Publicar y votar eran dos comandos, y cada uno pedía su click. Éste es uno solo: el freno de la sesión
 * (regla ESC-C1) pide la firma una vez, y el cuadro dice el repo, el número, el título y el riesgo del pedido. Lo que se
 * firma lo lee `pedidoPrivado` (scripts/lib/signature-sources.js), el mismo que arma el cuadro.
 *
 * QUÉ HACE. Saca el pedido de borrador con el auto-completar prendido y sin aplastar, y lo vota a favor si la regla de su
 * rama pide un voto. No borra una rama compartida (main, master, dev, develop, release/…) ni una que no sepa cuál es. Son
 * llamadas a la consola de Azure DevOps, por la organización del repo: el `update` del pedido, su `set-vote` y un `show`
 * al final, que dice cómo quedó: si ya entró a main, sale 0 y lo dice; si no entró y sigue en borrador, sin el
 * auto-completar o sin el voto, sale 1 y dice qué falta.
 *
 * USO
 *   (con el prefijo de la firma) node publish-private-pr.js --repo <clave de team-repos.json> --id <n>
 * Sin el prefijo no hace nada. Sale 0 hecho · 1 Azure DevOps no lo hizo o no se pudo leer el pedido · 2 sin el prefijo o
 * mal usado.
 *
 * Casos: scripts/tests/private-pr-publish.test.js.
 */
const path = require('path');
const { correrAz, orgDe } = require('./change-requests.js');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const PREFIJO = 'TYCON_PRIVATE_PR_PUBLISH';
const USO = `uso: ${PREFIJO}=1 node publish-private-pr.js --repo <clave de team-repos.json> --id <n>\n`;
const COMPARTIDAS = new Set(['main', 'master', 'dev', 'develop']);
// borra la rama de origen sólo si se sabe cuál es y no es compartida: sin nombre, o una release, no se toca
const seBorra = (rama) => Boolean(rama) && !COMPARTIDAS.has(rama.toLowerCase()) && !/^release\//i.test(rama);

function main(argv, { env = process.env, out = (t) => process.stdout.write(t), err = (t) => process.stderr.write(t) } = {}) {
  const [o1, clave, o2, numero, ...resto] = argv;
  if (o1 !== '--repo' || o2 !== '--id' || resto.length || !/^\w+$/.test(clave || '') || !/^[1-9]\d*$/.test(numero || '')) { err(USO); return 2; }
  if (env[PREFIJO] !== '1') { err('sin la firma del dueño no publico nada: el comando va con el prefijo, y el freno le pide su click\n'); return 2; }
  const p = require(path.join(ROOT, 'scripts', 'lib', 'signature-sources.js')).pedidoPrivado(clave, numero, env);
  if (p.error) { err(`${p.error}\n`); return 1; }
  const o = orgDe(p.repo);
  if (o.problem) { err(`${o.problem.detail}\n`); return 1; }
  const az = (args) => correrAz({ env }, ['repos', 'pr', ...args, '--id', numero, '--org', o.value, '-o', 'json']);
  const pub = az(['update', '--draft', 'false', '--auto-complete', 'true', '--squash', 'false', '--delete-source-branch', String(seBorra(p.origen))]);
  if (pub.problem) { err(`no pude publicar el pedido ${numero}: ${pub.problem.detail}\n`); return 1; }
  const v = p.vota ? az(['set-vote', '--vote', 'approve']) : {};
  // lo que dice Azure después, no lo que se le pidió: puede contestar bien y dejarlo en borrador
  const ahora = az(['show']);
  // con todo aprobado de antes, Azure lo completa al publicarlo: ya no tiene el auto-completar ni necesita el voto
  if (!ahora.problem && (ahora.value || {}).status === 'completed') { out(`pedido ${numero} de ${p.repo.repo}: publicado; ya entró a main\n`); return 0; }
  if (v.problem) { err(`publiqué el pedido ${numero} y no lo pude votar: ${v.problem.detail}\n`); return 1; }
  if (ahora.problem) { err(`publiqué el pedido ${numero} y no pude leerlo para ver cómo quedó: ${ahora.problem.detail}\n`); return 1; }
  const q = ahora.value || {};
  const falta = [q.isDraft !== false && 'sigue en borrador', !q.autoCompleteSetBy && 'no tiene el auto-completar',
    p.vota && !(q.reviewers || []).some((r) => r && r.vote === 10) && 'no tiene el voto a favor'].filter(Boolean);
  if (falta.length) { err(`el pedido ${numero} de ${p.repo.repo} ${falta.join(', ')}: Azure DevOps no lo dejó como se pidió\n`); return 1; }
  out(`pedido ${numero} de ${p.repo.repo}: ${p.vota ? 'publicado y votado' : 'publicado'}; entra a main cuando pasen sus controles\n`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { main };
