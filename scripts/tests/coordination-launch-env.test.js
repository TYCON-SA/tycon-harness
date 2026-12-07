'use strict';
/*
 * coordination-launch-env.test.js — la sesión que abre o relanza la coordinadora no hereda lo de la sesión madre.
 *
 * Con CLAUDE_CODE_CHILD_SESSION heredada, Claude Code deja de guardar la conversación de la sesión nueva («Transcript
 * saving is off — inherited CLAUDE_CODE_CHILD_SESSION marker», visto en Windows), y se rompen /wip, la oficina y la
 * designación. Con el id, el socket y el token de mensajes de la madre, la nueva podría hablar en su nombre. El caso de
 * punta a punta (open y relaunch con un lanzador de juguete) está en coordination.test.js, T24e.
 *
 * L1 LaunchEnv_SacaLasMarcasYLaIdentidad_DejaLoDemas   L2 Lanzador_TodasLasLlamadasVanSinLaMadre
 *
 * stable-data: sólo objetos armados y el texto del guion; no lanza nada.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const COORD = path.join(__dirname, '..', 'tools', 'coordination.js');

// 🔴 Falla con: lanzar con el ambiente entero de la sesión madre, o sacar sólo los nombres en mayúsculas (en Windows no
// se distinguen).
test('L1 LaunchEnv_SacaLasMarcasYLaIdentidad_DejaLoDemas', () => {
  const { launchEnv } = require(COORD);
  const madre = {
    CLAUDECODE: '1', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_SESSION_ID: 'sid-madre',
    CLAUDE_CODE_BRIDGE_SESSION_ID: 'puente', CLAUDE_CODE_MESSAGING_SOCKET: '/tmp/madre.sock', CLAUDE_CODE_MESSAGING_TOKEN: 'token',
    CLAUDE_CODE_CHILD_NOTES_DIR: '/tmp/notas', CLAUDE_CODE_SESSION_ATTENDED: '1', CLAUDE_JOB_DIR: '/tmp/trabajo', CLAUDE_PID: '4242',
    AI_AGENT: 'claude-code_2-1-337_agent', Claude_Code_Messaging_Token: 'otro', claudecode: '1',
    CLAUDE_AGENT_SDK_VERSION: '0.9', CLAUDE_EFFORT: 'high', TYCON_SESSION_ID: 'sid-madre', CODEX_SESSION_ID: 'codex', CODEX_THREAD_ID: 'hilo',
  };
  const resto = { PATH: '/usr/bin', HOME: '/casa', CLAUDE_CONFIG_DIR: '/casa/.claude', TYCON_REPOS_ROOT: '/r', MI_VARIABLE: 'queda' };
  assert.deepStrictEqual(launchEnv({ ...madre, ...resto }), resto);
  // sin argumento, el ambiente de este proceso, sin tocarlo
  const antes = { ...process.env };
  assert.ok(!Object.keys(launchEnv()).some((k) => k.toUpperCase() === 'CLAUDE_CODE_SESSION_ID'));
  assert.deepStrictEqual({ ...process.env }, antes);
});

// 🔴 Falla con: una llamada al lanzador (open, relaunch, close, stop) que no pasa el ambiente limpio y hereda el entero.
test('L2 Lanzador_TodasLasLlamadasVanSinLaMadre', () => {
  const src = fs.readFileSync(COORD, 'utf8');
  // cada llamada, desde «spawnSync(launcher.bin» hasta el cierre de sus opciones («})»): ni más ni menos
  const llamadas = [...src.matchAll(/spawnSync\(launcher\.bin,/g)].map((m) => src.slice(m.index, src.indexOf('})', m.index) + 2));
  assert.ok(llamadas.length >= 2, `encontré ${llamadas.length} llamadas al lanzador`);
  for (const l of llamadas) assert.match(l, /env: launchEnv\(\)/, l.split('\n')[0]);
  assert.doesNotMatch(src, /spawn\(launcher\.bin/, 'un lanzamiento sin esperar también tendría que ir sin la madre');
});
