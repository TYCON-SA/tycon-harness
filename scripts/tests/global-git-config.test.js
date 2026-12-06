'use strict';
/**
 * global-git-config.test.js — cambiar la configuración global de git (`git config --global …`) lo aprueba la persona en
 * la ventana de permiso (regla GIT-C9, firma `escape:global-git-config`, nunca por delegación). Protege el correo, el
 * nombre y las llaves de la persona: un commit con otro correo que llega a un repo público no se borra. Decisión del
 * dueño del 6/12, recomendación 5 de docs/censo-reglas-sin-control.md.
 *
 * Mira dos capas: el lector (skills/tycon-pipeline/scripts/lib/bash-gate-origin.js `configGlobal`), que dice si un
 * comando escribe la configuración global y si está escrito solo y a la vista; y el freno de la sesión de verdad
 * (scripts/hooks/safety-guard-pre.sh) con una casa de juguete. Leer la configuración, y escribir la del repo, pasan.
 *
 * Correr: node --test scripts/tests/global-git-config.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.join(__dirname, '..', '..');
const LECTOR = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'bash-gate-origin.js');
const SID = 's-global-config';
const GLOBAL = ['--', 'global'].join('');

function casa(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'global-config-casa-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
/** Corre el freno de la sesión con ese comando. `codex`: sin ventana de permiso, la ventana niega siempre. */
function freno(home, comando, { codex = false } = {}) {
  const e = { ...process.env, HOME: home, USERPROFILE: home };
  for (const k of Object.keys(e)) if (/^TYCON_/.test(k)) delete e[k];
  const r = spawnSync('bash', [path.join(RAIZ, 'scripts', 'hooks', 'safety-guard-pre.sh')], {
    input: JSON.stringify({ session_id: SID, tool_use_id: 'toolu_x', tool_name: 'Bash', tool_input: { command: comando }, cwd: home, ...(codex ? { turn_id: 'turn-1' } : {}) }),
    env: e, encoding: 'utf8',
  });
  return { status: r.status, stderr: r.stderr || '', stdout: r.stdout || '' };
}
const pideVentana = (r) => /"permissionDecision"\s*:\s*"ask"/.test(r.stdout);

// T1 ConfigGlobal_ElLector @censo-rec-5
// 🔴 Falla con: un lector que no distingue escribir de leer, o la forma a la vista de la escondida.
test('T1 ConfigGlobal_ElLector @censo-rec-5', () => {
  // stable-data: los comandos son texto que lee el lector; no se corre ningún git
  const { configGlobal } = require(LECTOR);
  for (const c of [`git config ${GLOBAL} user.email a@example.invalid`, `git config ${GLOBAL} user.name "Alguien de Prueba"`,
    `git config ${GLOBAL} --unset user.signingkey`, `git config ${GLOBAL} alias.st status`, `git config --gl core.editor vim`,
    `git config set ${GLOBAL} user.email a@example.invalid`]) {
    const r = configGlobal(c);
    assert.ok(r && r.firma, `${c}: a la vista, va a la firma (${JSON.stringify(r)})`);
  }
  for (const c of [`V=a@example.invalid; git config ${GLOBAL} user.email "$V"`, `git config ${GLOBAL} user.email a@example.invalid && git commit -m x`,
    `cd /tmp && git config ${GLOBAL} user.name x`, `git config ${GLOBAL} user.email $(cat correo.txt)`]) {
    const r = configGlobal(c);
    assert.ok(r && r.escondido, `${c}: escondido (${JSON.stringify(r)})`);
  }
  for (const c of [`git config ${GLOBAL} --get user.email`, `git config ${GLOBAL} user.email`, `git config ${GLOBAL} -l`, `git config ${GLOBAL} --list --show-origin`,
    `git config get ${GLOBAL} user.email`, 'git config user.email a@example.invalid', `grep -- ${GLOBAL} notas.txt`, `echo git config ${GLOBAL} user.name x`]) {
    assert.strictEqual(configGlobal(c), null, `${c}: no escribe la configuración global`);
  }
});

// T2 Freno_ConfigGlobal_PideLaFirma @censo-rec-5
// 🔴 Falla con: el freno de mano sin la regla: `git config --global user.email …` corre sin que la persona lo apruebe.
test('T2 Freno_ConfigGlobal_PideLaFirma @censo-rec-5', (t) => {
  const home = casa(t);
  const cmd = `git config ${GLOBAL} user.email a@example.invalid`;
  // con la herramienta, nunca pasa solo: pide la ventana o, sin ella (esta casa de juguete), frena con GIT-C9
  const r = freno(home, cmd);
  assert.ok(r.status === 2 || pideVentana(r), `dejó pasar: ${r.stderr}`);
  if (r.status === 2) assert.match(r.stderr, /GIT-C9/);
  // Codex no tiene ventana de permiso: frena con la regla
  const c = freno(home, cmd, { codex: true });
  assert.strictEqual(c.status, 2, c.stderr);
  assert.match(c.stderr, /GIT-C9/);
  // escondido: frena sin ventana y dice cómo escribirlo
  const e = freno(home, `git config ${GLOBAL} user.email a@example.invalid && git status`);
  assert.strictEqual(e.status, 2, e.stderr);
  assert.match(e.stderr, /GIT-C9/);
  assert.match(e.stderr, /solo y a la vista/);
  assert.ok(!pideVentana(e), 'lo escondido no pide la ventana');
});

// T3 Freno_LeerYLaDelRepo_Pasan @censo-rec-5
// 🔴 Falla con: un freno que pregunta por leer la configuración o por escribir la del repo.
test('T3 Freno_LeerYLaDelRepo_Pasan @censo-rec-5', (t) => {
  const home = casa(t);
  for (const cmd of [`git config ${GLOBAL} --get user.email`, `git config ${GLOBAL} -l`, 'git config user.email a@example.invalid', 'git config --get user.name']) {
    const r = freno(home, cmd);
    assert.strictEqual(r.status, 0, `${cmd}: ${r.stderr}`);
    assert.doesNotMatch(r.stderr, /GIT-C9/, cmd);
    assert.ok(!pideVentana(r), `${cmd}: no pide la ventana`);
  }
});
