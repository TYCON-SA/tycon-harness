'use strict';
// release-cleanup-tasks.test.js — la limpieza diferida de Windows le pregunta a las tareas programadas UNA vez, con tope corto.
//
// Lo que no se puede perder:
//   · en Windows la limpieza de `trash/` e `incoming/` mira si alguna tarea programada nombra la carpeta antes de
//     borrarla: con varias carpetas, `schtasks` se consulta UNA sola vez por limpieza, no una por carpeta;
//   · si `schtasks` no contesta, la espera es una sola (menos de 15 s en total, no 20 s por carpeta) y lo que no se pudo
//     saber no se borra: la carpeta queda para el próximo arranque, como antes;
//   · si contesta y no nombra la carpeta, se borra; si la nombra, queda.
// Un `schtasks` de juguete en el PATH (cuenta sus llamadas en un archivo); la casa es temporal, nunca la del usuario.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const RL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'release.js'));
const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));

/** Una casa temporal con tres carpetas para limpiar y un `schtasks` de juguete que hace lo que diga `body`. */
function lab(body) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'release-cleanup-tasks-'));
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  const calls = path.join(home, 'schtasks-calls.log');
  fs.writeFileSync(path.join(bin, 'schtasks'), `#!/bin/sh\necho "$@" >> "${calls}"\n${body}\n`, { mode: 0o755 });
  // la consulta hereda el PATH del proceso: el de juguete va adelante mientras dura la prueba
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${oldPath}`;
  const env = { PATH: process.env.PATH, TYCON_HOME: path.join(home, TH.OWN_DIR_NAME) };
  const ctx = { home, env, platform: 'win32', opts: {} };
  const own = TH.ownPathsOf(ctx);
  const dirs = [path.join(own.trash, 'a'), path.join(own.trash, 'b'), path.join(own.incoming, 'c')];
  for (const d of dirs) fs.mkdirSync(d, { recursive: true });
  const count = () => { try { return fs.readFileSync(calls, 'utf8').split('\n').filter(Boolean).length; } catch (_) { return 0; } };
  return { home, ctx, dirs, count, done: () => { process.env.PATH = oldPath; fs.rmSync(home, { recursive: true, force: true }); } };
}

// 🔴 Falla con: una consulta a schtasks por cada carpeta (tres), cada una con su espera de 20 s.
test('T1 SchtasksMudo_UnaConsultaYTopeCorto — tres carpetas, una sola consulta, menos de 15 s, nada se borra', { skip: process.platform === 'win32' && 'el schtasks de juguete es un guion de sh' }, () => {
  const L = lab('exec sleep 60');
  try {
    // stable-data: el reloj sólo mide cuánto tarda la limpieza; no compara fechas
    const t0 = Date.now();
    const out = RL.cleanupDeferred(L.ctx, { last_health: new Date().toISOString() });
    const took = Date.now() - t0;
    assert.strictEqual(L.count(), 1, `schtasks se consultó ${L.count()} veces`);
    assert.ok(took < 15000, `la limpieza tardó ${took} ms`);
    assert.deepStrictEqual(out.removed, [], 'sin saber qué nombra la tarea, nada se borra');
    for (const d of L.dirs) assert.ok(fs.existsSync(d), `${d} se borró sin saber`);
    assert.ok(out.lines.every((l) => /schtasks no contestó/.test(l)), out.lines.join(' | '));
  } finally { L.done(); }
});

test('T2 SchtasksContesta_UnaConsultaYBorraLoQueNoNombra — se borra lo no nombrado; lo nombrado queda', { skip: process.platform === 'win32' && 'el schtasks de juguete es un guion de sh' }, () => {
  const L0 = lab('true');
  const named = L0.dirs[1];
  fs.writeFileSync(path.join(L0.home, 'bin', 'schtasks'), `#!/bin/sh\necho "$@" >> "${path.join(L0.home, 'schtasks-calls.log')}"\necho "Tarea a ejecutar: node ${named}/x.js"\n`, { mode: 0o755 });
  try {
    const out = RL.cleanupDeferred(L0.ctx, { last_health: new Date().toISOString() });
    assert.strictEqual(L0.count(), 1, `schtasks se consultó ${L0.count()} veces`);
    assert.ok(!fs.existsSync(L0.dirs[0]) && !fs.existsSync(L0.dirs[2]), 'lo que ninguna tarea nombra se borra');
    assert.ok(fs.existsSync(named), 'lo que una tarea nombra queda');
    assert.deepStrictEqual(out.kept, [named]);
  } finally { L0.done(); }
});
