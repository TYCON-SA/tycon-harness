#!/usr/bin/env node
'use strict';
/**
 * pass-open-tests.js — la regla «pase-abierto» del freno de pruebas (test-scope-guard): la sesión no corre pruebas
 * mientras su pase adversarial está corriendo.
 *
 * POR QUÉ EXISTE. El pase lanza seis cazadores a la vez, y cada uno corre sus pruebas en su laboratorio. Una sesión que
 * en ese rato corre las suyas le quita la máquina a los cazadores: la herramienta los corta a los 120 s, sus lentes
 * quedan sin medir y el pase se repite entero (una historia lo pagó varias veces). Esperar al pase es más barato.
 *
 * QUÉ DECIDE, con el evento del gancho (PreToolUse de la consola):
 *   · el comando corre pruebas: lo que el lector del freno (test-scope.js) reconoce, más `node --test`, `go test`,
 *     `cargo test`, el portón de pruebas (`test-gate.sh`) y un guion `*.test.sh`; un texto que sólo los nombra (un
 *     `grep`, el cuerpo de un heredoc) no;
 *   · lo pide la sesión, no un subagente (el evento de un subagente trae `agent_id`: los cazadores corren sus pruebas);
 *   · la ejecución de esa sesión tiene el pase lanzado y sin su resultado anotado, desde hace menos de `TOPE_MIN`
 *     (un pase que murió no traba las pruebas para siempre; su relanzamiento vuelve a abrirlo).
 * Con todo eso, frena. Nueva desde el 6/12/2026, pregunta antes al modo sombra (lib/shadow-mode.js): si el perfil del
 * equipo la pone en sombra, la anota sin frenar. Medida contra el último mes de conversaciones de una máquina: 1551
 * corridas de pruebas de la sesión con un pase abierto, en 69 sesiones; en una muestra al azar todas eran corridas de
 * verdad, y los textos que sólo nombran una prueba (un `grep`, un heredoc, un mensaje) no cuentan.
 *
 * Salida (CLI, evento por stdin): 0 deja pasar · 2 frena (el motivo por stderr). Un error propio deja pasar y lo dice:
 * este freno cuida la máquina, no la seguridad. Apagado: TYCON_PASS_OPEN_TESTS=0.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const TOPE_MIN = 120;
const GUARD = 'test-scope-guard';
const RULE = 'pase-abierto';

// un programa de pruebas al empezar un tramo del comando (después de asignaciones de variables), nunca en el medio de
// otro (`grep "node --test" x` no corre nada)
const INICIO = String.raw`(?:^|[;&|({\n]|&&|\|\|)\s*(?:(?:[A-Za-z_][A-Za-z0-9_]*=\S*|do|then|else|time|nice|exec|!)\s+)*`;
const DE_PRUEBAS = new RegExp(`${INICIO}(?:node(?:\\.exe)?\\s+(?:\\S+\\s+)*?--test\\b|go\\s+test\\b|cargo\\s+test\\b|(?:bash|sh)\\s+\\S*(?:test-gate\\.sh|\\.test\\.sh)\\b)`);

/** ¿El comando corre pruebas? Lo que reconoce el lector del freno, o las formas de arriba, fuera de un heredoc. */
function correPruebas(cmd, { cwd = process.cwd(), tool = 'Bash' } = {}) {
  let texto = String(cmd || '');
  try { texto = require('./shell-parse.js').sinHeredocs(texto, { salvoShell: true }); } catch (_) { /* sin el partidor, el texto entero */ }
  if (DE_PRUEBAS.test(texto)) return true;
  try {
    const v = require('./test-scope.js').analizar(String(cmd || ''), { cwd, powershell: tool === 'PowerShell' });
    return !!v && v.veredicto !== 'nada' && v.veredicto !== 'sobra-nada';
  } catch (_) { return false; }
}

/** El pase de la ejecución, si está corriendo: `{ desde, runId }` o null. */
function paseAbierto(marker, ahora = Date.now()) {
  const a = marker && typeof marker === 'object' ? marker.adversarial : null;
  if (!a || typeof a !== 'object') return null;
  const desde = Date.parse(a.launchedAt);
  if (!Number.isFinite(desde) || ahora - desde > TOPE_MIN * 60000 || ahora < desde) return null;
  const anotado = (marker.adversarialPasses || []).some((p) => p && p.tipo === '5b' && !(Date.parse(p.ts) < desde));
  return anotado ? null : { desde, runId: a.runId || null };
}

function leerMarcador(sid, home) {
  try {
    const f = require('../../skills/tycon-pipeline/scripts/lib/open-runs.js').markerPath(sid, home);
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (_) { return null; }
}

/**
 * `{ frena, motivo?, sombra? }`. `marker` y `blocks` se inyectan en las pruebas; si no, el marcador de la sesión y el
 * modo sombra del perfil.
 */
function decidir(evento, { home = os.homedir(), ahora = Date.now(), marker, blocks, env = process.env } = {}) {
  if (String(env.TYCON_PASS_OPEN_TESTS || '') === '0') return { frena: false, apagado: true };
  const e = evento && typeof evento === 'object' ? evento : {};
  if (e.agent_id) return { frena: false };
  const cmd = e.tool_input && e.tool_input.command;
  if (typeof cmd !== 'string' || !cmd) return { frena: false };
  const sid = e.session_id;
  if (!sid) return { frena: false };
  if (!correPruebas(cmd, { cwd: e.cwd || process.cwd(), tool: e.tool_name || 'Bash' })) return { frena: false };
  const pase = paseAbierto(marker === undefined ? leerMarcador(sid, home) : marker, ahora);
  if (!pase) return { frena: false };
  const preguntar = blocks || ((o) => require('./shadow-mode.js').blocks(o));
  if (!preguntar({ guard: GUARD, rule: RULE, cmd, session: sid, home })) return { frena: false, sombra: true };
  const min = Math.max(0, Math.round((ahora - pase.desde) / 60000));
  return {
    frena: true,
    motivo: `🛑 TYCON test-scope-guard [pase-abierto]: el pase adversarial de esta ejecución está corriendo (lanzado hace ${min} min${pase.runId ? `, ${pase.runId}` : ''}). `
      + 'Sus cazadores corren sus pruebas ahora; las tuyas les quitan la máquina, la herramienta los corta y sus lentes quedan sin medir. '
      + 'Cómo seguir: esperá la notificación del pase (o anotá su resultado) y corré tus pruebas después.',
  };
}

module.exports = { decidir, correPruebas, paseAbierto, TOPE_MIN, GUARD, RULE };

if (require.main === module) {
  let entrada = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => { entrada += c; });
  process.stdin.on('end', () => {
    try {
      const evento = JSON.parse(entrada.replace(new RegExp(`^${String.fromCharCode(0xfeff)}`), ''));
      const r = decidir(evento);
      if (r.frena) {
        try { require('./guard-record.js').anotar({ freno: GUARD, regla: RULE, veredicto: 'bloqueo', cmd: evento.tool_input.command, sesion: evento.session_id }); } catch (_) { /* anotar nunca cambia el veredicto */ }
        process.stderr.write(`${r.motivo}\n`);
        process.exit(2);
      }
      process.exit(0);
    } catch (e) {
      process.stderr.write(`⚠️ TYCON test-scope-guard [pase-abierto] no pudo mirar y dejó pasar: ${String((e && e.message) || e).split('\n')[0]}\n`);
      process.exit(0);
    }
  });
}
