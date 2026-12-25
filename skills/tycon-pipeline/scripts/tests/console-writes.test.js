#!/usr/bin/env node
'use strict';
/**
 * console-writes.test.js — la anotación de las escrituras por consola.
 *
 * QUÉ CUIDA: que la puerta de la consola (`on-bash-write-gate.js`) ANOTE dónde escribe cada comando, en
 * `<estado>/console-writes/<sesión>.jsonl`, para que el archivador sepa en qué repos buscar el cambio
 * de la corrida. Sin esta anotación, un repo que la corrida tocó sólo por consola no se mira nunca: de 297
 * corridas medidas, 123 escribieron en más de un repo.
 *
 * Tres cosas que no pueden pasar, y por eso cada una tiene su caso:
 *  - que anotar cambie la decisión del freno (la anotación es un registro, no un control);
 *  - que la anotación vaya a `file-events/` o al marcador: esos los leen los frenos de ATDD, y una
 *    escritura por consola ahí cambiaría sus veredictos;
 *  - que un estado no escribible rompa el comando.
 *
 * Correr: node --test ~/.claude/agent-skills/skills/tycon-pipeline/scripts/tests/console-writes.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPTS = path.join(__dirname, '..');
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));

function corral() {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'consola-'));
  const estado = path.join(raiz, 'estado');
  const trabajo = path.join(raiz, 'trabajo');
  fs.mkdirSync(estado, { recursive: true });
  fs.mkdirSync(trabajo, { recursive: true });
  return { raiz, estado, trabajo };
}

function anotadas(estado, sid) {
  const f = path.join(estado, 'console-writes', `${sid}.jsonl`);
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

// Mutación: la puerta no anota nada → la lista queda vacía.
test('T10a · un sed -i y un heredoc a archivo quedan anotados con ruta absoluta y hora', () => {
  const { raiz, estado, trabajo } = corral();
  const ev = (command) => ({ tool_name: 'Bash', session_id: 'sesion-consola', cwd: trabajo, tool_input: { command } });
  conEnv({ TYCON_NO_RUN_CHANGE: undefined }, () => {
    bash.handle(ev(`sed -i '' 's/a/b/' src/uno.cs`), { stateDir: estado });
    bash.handle(ev(`cd sub && cat > dos.md <<'EOF'\nhola\nEOF`), { stateDir: estado });
  });
  const a = anotadas(estado, 'sesion-consola');
  const rutas = a.map((x) => x.path).sort();
  assert.deepStrictEqual(rutas, [path.join(trabajo, 'src', 'uno.cs'), path.join(trabajo, 'sub', 'dos.md')].sort());
  assert.ok(a.every((x) => Number.isFinite(Date.parse(x.ts))), 'cada anotación trae su hora');
  assert.ok(!fs.existsSync(path.join(estado, 'file-events')), 'NO escribe en file-events/ (lo leen los frenos de ATDD)');
  fs.rmSync(raiz, { recursive: true, force: true });
});

// Mutación: la puerta hace `return null` antes de extraer cuando los dos frenos están apagados.
test('T10b · con los dos frenos apagados también anota', () => {
  const { raiz, estado, trabajo } = corral();
  conEnv({ TYCON_STORY_GATE: 'off', TYCON_STORY_SKILL_GATE: 'off', TYCON_NO_RUN_CHANGE: undefined }, () => {
    const r = bash.handle({ tool_name: 'Bash', session_id: 's-off', cwd: trabajo, tool_input: { command: 'echo x > salida.ts' } }, { stateDir: estado });
    assert.strictEqual(r, null, 'con los frenos apagados la decisión sigue siendo dejar pasar');
  });
  assert.deepStrictEqual(anotadas(estado, 's-off').map((x) => x.path), [path.join(trabajo, 'salida.ts')]);
  fs.rmSync(raiz, { recursive: true, force: true });
});

// Mutación que lo pone rojo: ignorar la variable de apagado.
test('T10c · TYCON_NO_RUN_CHANGE=1 no anota', () => {
  const { raiz, estado, trabajo } = corral();
  conEnv({ TYCON_NO_RUN_CHANGE: '1' }, () => {
    bash.handle({ tool_name: 'Bash', session_id: 's-apagado', cwd: trabajo, tool_input: { command: 'echo x > a.ts' } }, { stateDir: estado });
  });
  assert.deepStrictEqual(anotadas(estado, 's-apagado'), []);
  fs.rmSync(raiz, { recursive: true, force: true });
});

// La decisión no cambia: mismo comando, con y sin anotar. Y un estado que es un ARCHIVO (no se puede
// crear la carpeta) no rompe nada. Mutación: dejar que el error de escritura se propague → rojo.
test('T10d · anotar no cambia la decisión y un estado no escribible no rompe', () => {
  const { raiz, estado, trabajo } = corral();
  const ev = { tool_name: 'Bash', session_id: 's-decision', cwd: trabajo, tool_input: { command: 'echo x > a.ts' } };
  const con = conEnv({ TYCON_NO_RUN_CHANGE: undefined }, () => bash.handle(ev, { stateDir: estado }));
  const sin = conEnv({ TYCON_NO_RUN_CHANGE: '1' }, () => bash.handle(ev, { stateDir: estado }));
  assert.deepStrictEqual(con, sin, 'anotar no puede cambiar lo que decide el freno');
  const archivo = path.join(raiz, 'estado-es-archivo');
  fs.writeFileSync(archivo, 'no soy una carpeta');
  let r;
  // la falla queda en hook-errors.log de la HOME: una HOME de juguete, nunca la real
  assert.doesNotThrow(() => { r = conEnv({ TYCON_NO_RUN_CHANGE: undefined, HOME: raiz, USERPROFILE: raiz }, () => bash.handle(ev, { stateDir: archivo })); });
  assert.deepStrictEqual(r, sin, 'con el estado roto la decisión es la misma');
  assert.ok(fs.existsSync(path.join(raiz, '.claude', '.tycon-pipeline', 'hook-errors.log')), 'y la falla al anotar queda dicha');
  fs.rmSync(raiz, { recursive: true, force: true });
});
