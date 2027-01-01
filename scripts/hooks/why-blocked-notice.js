#!/usr/bin/env node
/**
 * why-blocked-notice.js — cuando la persona pregunta por qué la frenó el arnés, el asistente recibe el último freno.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────────────────────
 * Un freno para el comando con un mensaje pensado para el asistente: el código de la regla, la ruta del gancho, la
 * forma de la firma. La persona pregunta «¿por qué me frenaste?» y, sin el mensaje a mano (otro turno, el hilo
 * resumido), la respuesta sale de memoria o en la jerga del freno.
 *
 * ── QUÉ HACE ─────────────────────────────────────────────────────────────────────────────────────────────────────
 * En cada prompt, si la persona pregunta por qué la frenó (en castellano o en inglés; no un mensaje de otra sesión ni
 * lo que cita entre comillas), busca en el hilo de la sesión el
 * ÚLTIMO freno previo a una herramienta y se lo pasa al asistente con el comando que paró, pidiéndole que lo explique
 * en llano: qué hacía el comando, por qué lo paró y cómo se sigue. Sin ningún freno en el hilo, le dice que no hubo y
 * que no lo invente.
 *
 *   Claude Code: el resultado con error que empieza «PreToolUse:<herramienta> hook error: [<gancho>]: <mensaje>», solo o
 *   envuelto en `<tool_use_error>…</tool_use_error>`, como lo escriben las versiones nuevas (la etiqueta se saca).
 *   Codex: la salida de la herramienta con «Command blocked by PreToolUse hook: <mensaje>».
 *
 * Sólo cuenta esa forma, en ese lugar: un texto que la cita (una búsqueda, un mensaje del asistente) no es un freno.
 * Lo que se pasa sale tapado (credenciales y rutas, con los mismos tapadores que el resumen de consumo) y cortado.
 *
 * Lo que NO hace, a propósito: no escribe nada (ni archivos ni registro), no frena nada (todo error sale 0 sin
 * salida), no lee otro hilo que el de la sesión. Off: TYCON_WHY_BLOCKED_NOTICE=0.
 * Red: scripts/tests/why-blocked-notice.test.js y controls-bench/cases/hooks/73-why-blocked-notice.json.
 */
'use strict';

if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const COMMAND_MAX = 300;
const MESSAGE_MAX = 1500;

const { brakesOf, readRecords } = require('../lib/session-transcript.js');
// lo que llega como prompt sin que lo escriba la persona: el mismo criterio que las firmas y la presencia
// (owner-approvals.js `ENVUELTO`: otra sesión, un ayudante, el aviso de una tarea, un compañero de equipo), en cualquier
// lugar del texto (T-535)
const OA = require('../lib/owner-approvals.js');
const NOT_THE_PERSON = OA.ENVUELTO;
// lo citado entre comillas es de otro: un encargo que nombra el aviso «por qué me frenó» no pregunta nada
const QUOTED = /«[^»]*»|“[^”]*”|"[^"\n]*"/g;

/** ¿La persona pregunta por qué la frenó? Sin tildes ni mayúsculas, en castellano o en inglés. Sólo ella, no lo que cita. */
function asksWhy(entrada) {
  // en la app de escritorio, el aviso que la app pone adelante no es del texto: se mira lo que escribió la persona
  const tras = OA.textoTrasElAvisoDeLaApp(entrada);
  const prompt = tras === null ? entrada : tras;
  if (NOT_THE_PERSON.test(String(prompt || ''))) return false;
  const t = String(prompt || '').replace(QUOTED, ' ').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (/\bpor ?que\b.{0,60}?(fren|bloque|\bparaste\b|\bparo\b|\bpararon\b|\bcortaste\b)/.test(t)) return true;
  return /\bwhy\b.{0,60}?\b(block|stopp?ed|stop me|halt)/.test(t);
}

/** `{ message, command, at }` del último freno del hilo, o null. */
function lastBrake(records) {
  const all = brakesOf(records);
  return all.length ? all[all.length - 1] : null;
}

function clean(s, max) {
  const { sanear } = require(path.join(ROOT, 'scripts', 'metrics', 'tokens-digest.js'));
  const { redactShapes } = require(path.join(ROOT, 'scripts', 'lib', 'provider-secret-shapes.js'));
  const t = redactShapes(sanear(String(s || ''))).trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
// sin hora no se inventa una: `new Date(null)` es el 1/1/1970
const clock = (iso) => { const d = iso ? new Date(iso) : null; return !d || Number.isNaN(d.getTime()) ? '' : ` (${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')})`; };

/** El texto para el asistente, o '' si el prompt no pregunta por un freno. */
function notice(d) {
  if (!asksWhy(d.prompt)) return '';
  const head = 'La persona pregunta por qué la frenó el arnés.';
  let records;
  try { records = readRecords(d.transcript_path); } catch {
    return `${head} No pude leer el hilo de esta sesión para buscar el freno: contestá con lo que tengas a la vista y no lo inventes.`;
  }
  const b = lastBrake(records);
  if (!b) {
    return `${head} En el hilo de esta sesión no hay ningún freno previo a una herramienta. Decíselo así y no lo inventes; si se refiere a otra cosa (un control al commitear, el cierre del turno), preguntale cuál.`;
  }
  return [
    `${head} El último freno de esta sesión${clock(b.at)}:`,
    ...(b.command ? [`  Comando: ${clean(b.command, COMMAND_MAX)}`] : []),
    `  Mensaje del freno: ${clean(b.message, MESSAGE_MAX)}`,
    'Contestale en llano, sin jerga ni códigos de regla: qué iba a hacer ese comando, por qué el freno lo paró y cómo se sigue (el camino que nombra el mensaje, si nombra uno; si hace falta una firma, quién la da).',
  ].join('\n');
}

module.exports = { asksWhy, brakesOf, lastBrake, readRecords, clean, notice };

if (require.main === module) {
  try {
    if (process.env.TYCON_WHY_BLOCKED_NOTICE !== '0') {
      const d = JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
      const out = notice(d);
      if (out) process.stdout.write(out + '\n');
    }
  } catch { /* fail-open: nunca rompe un prompt */ }
  process.exit(0);
}
