#!/usr/bin/env node
'use strict';
// on-work.js — escucha el evento de trabajo del núcleo (scripts/lib/work-signal.js) para Clockify.
//
// Clockify se maneja con su MCP, que es del agente: este guion no llama a ninguna API. Le devuelve al agente la acción
// que tiene que hacer, en `{"action": "…"}`, y lo que sabe del estado de siempre (el de lib.js, una entrada por sesión):
//   · start: abrir la entrada con el MCP, o avisar que ya hay una abierta en esa carpeta;
//   · stop (el cierre de la historia, paso 9 del pipeline): cerrar la entrada abierta de la sesión (con su id) con el MCP,
//     si hay una, y sumar las entradas de la historia para CompletedWork: los segundos los informa el MCP, no este guion;
//   · entry: el id de la entrada abierta de la sesión en esa carpeta, si hay una (el núcleo lo cruza con la conversación);
//   · activity y sweep: nada (los hacen los hooks de la integración: touch-activity.js y sweep.js).
// Sale 0 siempre: la historia sigue aunque el estado no se pueda leer.
// Casos: scripts/tests/time-tracking-config.test.js.

try { require('../../../scripts/lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const lib = require('./lib.js');
const path = require('path');
// el estado lo escribe el comando de la integración: a mano, el freno de la carpeta del estado lo para
const STATE_JS = path.join(__dirname, 'state.js');

function handle(ev) {
  if (!ev || typeof ev !== 'object' || lib.stateMissing()) return {};
  const tool = (name) => lib.mcpTool(name, ev.mcpServer);
  const description = `Story ${ev.storyId || '?'}${ev.title ? ` — ${ev.title}` : ''}`.slice(0, 100);
  let found = null;
  try { found = ev.repo && ev.sessionId ? lib.findActiveEntryForCwd(lib.readActive(), lib.normalizeCwd(ev.repo), ev.sessionId) : null; } catch (_) { found = null; }
  // `tracked`: esta integración anota sus entradas, así que sin una es «no hay ninguna anotada»
  if (ev.event === 'entry') return found ? { entryId: found.entry.entryId, tracked: true } : { tracked: true };
  if (ev.event === 'start') {
    if (found) return { action: `ya hay una entrada abierta de esta sesión en Clockify (${found.entry.entryId}, «${found.entry.description || ''}»): si es de otra historia, cerrala con ${tool('update-clockify-time-entry')} antes de abrir la de «${description}»` };
    return { action: `abrí la entrada de Clockify con ${tool('create-clockify-time-entry')}, descripción «${description}», el proyecto que se llama como la carpeta del repo y la hora local; y anotala con node "${STATE_JS}" open --entry <id que devolvió> --workspace <su workspaceId> --project <su projectId> --story '${String(ev.storyId || '').replace(/[^A-Za-z0-9._-]/g, '')}' --cwd "${ev.repo || '<repo>'}" (el estado no se escribe a mano: el freno de la carpeta del estado lo para; la skill clocki, «Flujo de start»)` };
  }
  if (ev.event === 'stop') {
    const sum = `sumá las entradas de Clockify de la historia ${ev.storyId || '?'} con ${tool('list-clockify-time-entries')} (la skill clocki, «Cierre desde el pipeline»): ése es el tiempo para CompletedWork`;
    if (!found) return { action: `${sum}; no hay entrada abierta de esta sesión que cerrar` };
    return { action: `cerrá la entrada de Clockify ${found.entry.entryId} con ${tool('update-clockify-time-entry')} con el fin ahora (hora local), sacala con node "${STATE_JS}" close --cwd "${found.matchedKey}", y ${sum}`, entryId: found.entry.entryId };
  }
  return {};
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', () => {
  let ev = null;
  try { ev = JSON.parse(raw); } catch (_) { ev = null; }
  let out = {};
  try { out = handle(ev); } catch (e) { process.stderr.write(`clockify: no pude leer el estado del reloj (${(e && e.code) || 'error'}); sigo sin registrar\n`); }
  process.stdout.write(`${JSON.stringify(out)}\n`);
  process.exit(0);
});
