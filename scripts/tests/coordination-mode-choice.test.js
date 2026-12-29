'use strict';
/**
 * `coordination.js open --mode-choice | --proposal`: la elección pendiente que deja la apertura vale sólo para la
 * sesión que se abre. Si el lanzamiento falla, se borra: si no, la tomaría la próxima sesión que entre en esa carpeta.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const C = require(path.join(ROOT, 'scripts', 'tools', 'coordination.js'));
const { stateDir, claudeDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

const NOW = Date.parse('2026-10-25T14:00:00.000Z');
const SID = 'coord-sid';
const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });

function toy() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coord-mc-')));
  temps.push(root);
  const home = path.join(root, 'home');
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(stateDir(home), 'active'), { recursive: true });
  const arnes = path.join(root, 'arnes');
  fs.mkdirSync(arnes);
  fs.writeFileSync(path.join(arnes, 'perfil-equipo.json'), '{}');
  const repos = path.join(root, 'repos');
  fs.mkdirSync(repos);
  // la sesión que llama, en bypass, como la deja Claude Code
  const dir = path.join(claudeDir(home), 'projects', root.replace(/[^A-Za-z0-9-]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${SID}.jsonl`), `${JSON.stringify({ type: 'user', permissionMode: 'bypassPermissions', message: { content: 'hola' } })}\n`);
  return { root, opts: { home, arnes, now: NOW, env: { TYCON_REPOS_ROOT: repos, CLAUDE_CODE_SESSION_ID: SID } } };
}

// un lanzador de juguete que contesta como se le pide
function launcher(t, behavior = 'ok') {
  const script = path.join(t.root, 'launcher.js');
  fs.writeFileSync(script, `
const b = ${JSON.stringify(behavior)};
if (b === 'untrusted') { process.stderr.write('Error: Workspace not trusted. Open it once to trust it.\\n'); process.exit(1); }
if (b === 'error') { process.stderr.write('boom\\n'); process.exit(4); }
`);
  return { bin: process.execPath, prefix: [script] };
}

// el módulo de los modos, de juguete: prendido, y la apertura deja su pendiente en un archivo
function modos(pend) {
  const escribe = () => { fs.writeFileSync(pend, '{}'); return { ok: true, pendiente: pend }; };
  return { LIVE: true, openChoice: escribe, openProposal: escribe };
}

test('Open_ModeStillToChoose_ShowsListOrBox: con la lista pedida o un número escrito, `open` no abre y muestra cómo se sigue', () => {
  const open = (answer) => {
    const t = toy();
    return C.open({ ...t.opts, cwd: t.root, name: 'n1', task: 'algo', launcher: launcher(t), wmc: { LIVE: true, openChoice: () => ({ ok: false, ...answer }) }, modeChoice: 'abc123' });
  };
  // la lista llega con un modo por renglón: en uno solo no se podría leer
  const list = '1. **Uno** — 9 pasos\n2. **Dos** — 4 pasos';
  const asked = open({ motivo: `La persona pidió ver los demás modos:\n\n${list}`, lista: list, cuadro: { sello: 's' } });
  assert.strictEqual(asked.ok, false);
  assert.match(asked.message, /^--mode-choice: falta elegir el modo: no la abrí\./);
  assert.ok(asked.message.includes(`\n${list}`), asked.message);
  // un número escrito en «Other»: el cuadro con el nombre, para mostrarlo tal cual
  const questions = [{ question: '¿Con cuál va?', options: [{ label: 'Dos' }] }];
  assert.ok(open({ motivo: 'Mostrá este cuadro', cuadro: { questions } }).message.endsWith(JSON.stringify({ questions })));
  // lo demás, como siempre: el motivo en un renglón
  assert.strictEqual(open({ motivo: 'esa tarea no tiene modo elegido' }).message, '--mode-choice: esa tarea no tiene modo elegido: no la abrí.');
});

test('T26 Open_LaunchFails_DropsPendingModeChoice @story-9.5 @ac-6 @ac-8: si el lanzamiento falla, la elección pendiente se borra; si abre, queda', () => {
  for (const [flag, behavior] of [[{ proposal: 'small-change', why: 'chico' }, 'error'], [{ modeChoice: 'abc123' }, 'untrusted'], [{ modeChoice: 'abc123' }, 'error']]) {
    const t = toy();
    const pend = path.join(t.root, 'pendiente.json');
    const r = C.open({ ...t.opts, cwd: t.root, name: 'n1', task: 'algo', launcher: launcher(t, behavior), wmc: modos(pend), ...flag });
    assert.strictEqual(r.ok, false, r.message);
    assert.strictEqual(fs.existsSync(pend), false, `la pendiente se borró (${behavior})`);
  }
  const t = toy();
  const pend = path.join(t.root, 'pendiente.json');
  const r = C.open({ ...t.opts, cwd: t.root, name: 'n1', task: 'algo', launcher: launcher(t), wmc: modos(pend), proposal: 'small-change', why: 'chico' });
  assert.strictEqual(r.ok, true, r.message);
  assert.strictEqual(fs.existsSync(pend), true, 'abrió: la pendiente queda para la primera entrada de la sesión nueva');
});
