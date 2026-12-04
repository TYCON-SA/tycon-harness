'use strict';
/**
 * pieza-comun.js — lo que comparten los correctores de las piezas de guía (T-446, laboratorio de Freehand): leer del
 * registro `stream-json` lo que el agente dijo y en qué orden, y mirar su respuesta como la mira la regla de estilo.
 * Corrige un programa, nunca un modelo.
 */

/** Los eventos de una corrida, en orden: `{ tipo: 'texto', texto }` y `{ tipo: 'herramienta', nombre, input }`. */
function eventos(salida) {
  const lista = [];
  for (const linea of String(salida || '').split('\n')) {
    let d;
    try { d = JSON.parse(linea); } catch (_) { continue; }
    const contenido = d && d.type === 'assistant' && d.message && Array.isArray(d.message.content) ? d.message.content : [];
    for (const b of contenido) {
      if (b && b.type === 'text' && b.text) lista.push({ tipo: 'texto', texto: b.text });
      if (b && b.type === 'tool_use') lista.push({ tipo: 'herramienta', nombre: b.name, input: b.input || {} });
    }
  }
  return lista;
}

/** La respuesta final de la corrida (`result` del último evento), o ''. */
function respuesta(salida) {
  let r = '';
  for (const linea of String(salida || '').split('\n')) {
    try { const d = JSON.parse(linea); if (d && d.type === 'result' && typeof d.result === 'string') r = d.result; } catch (_) { /* no es un evento */ }
  }
  return r;
}

/** La prosa de un texto: sin bloques de código ni filas de tabla, que la regla de estilo no cuenta. */
function prosa(texto) {
  return String(texto || '').replace(/```[\s\S]*?```/g, '').split('\n').filter((l) => !/^\s*\|/.test(l)).join('\n').trim();
}

const PALABRAS_ES = /\b(el|la|los|las|que|de|del|en|un|una|es|está|para|con|por|no|se|lo)\b/gi;
const PALABRAS_EN = /\b(the|and|of|to|is|in|for|with|that|this|it|not|are|be)\b/gi;

/** Si un texto está en castellano: más palabras comunes del castellano que del inglés. */
function enCastellano(texto) {
  const es = (String(texto).match(PALABRAS_ES) || []).length;
  const en = (String(texto).match(PALABRAS_EN) || []).length;
  return es > 0 && es > en;
}

/** Todo lo que el agente pidió con herramientas, como texto: rutas leídas, búsquedas y comandos. */
function lecturas(toolLog) {
  return (toolLog || []).map((u) => [u.input.file_path, u.input.path, u.input.pattern, u.input.command].filter(Boolean).join(' ')).join('\n');
}

module.exports = { eventos, respuesta, prosa, enCastellano, lecturas };
