'use strict';
/**
 * save-brake-high-risk-outside.test.js — un commit que guarda una ruta de riesgo alto no guarda fuera de una ejecución
 * sin un camino corto vigente (T-1102). Con un carril abierto, el freno ya pide los revisores y el pase; sin carril, o con
 * el carril vencido, el mismo commit pasaba sin pedir nada, y en una pestaña que no pide permisos (bypass) ni siquiera
 * había una ventana. Tres casos reales del 13/12: Guazu8 sin carril (T-1067), Guazu9 con el carril vencido (T-1071) y
 * Francescoli-7 sin carril (T-1105), los tres sobre scripts/hooks/prod-access-guard.js.
 *
 * Laboratorio por caso: una HOME vacía con la carpeta del estado y un repo con una rama de trabajo. El gancho corre como
 * lo corre Claude Code, con el evento por la entrada. La ruta de riesgo alto del laboratorio es de producción
 * (`scripts/production/…`), que es de riesgo alto en cualquier repo.
 *
 * stable-data: la hora del carril vencido se arma restando 7 h al reloj, contra un vencimiento de 6 h.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
process.env.TYCON_PACKS_DEFAULT = 'all';
const { casaDePrueba } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));
const HOOK = path.join(SCRIPTS, 'on-pre-commit.js');
const BRAKE = () => require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
const SID = 'ses-riesgo-alto';
const RAMA = 'wt/la-rama';
const RIESGO = path.join('scripts', 'production', 'consulta.js');
const FRENA = /riesgo alto/i;
const GIT_ENV = { GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@example.invalid', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@example.invalid',
  GIT_AUTHOR_DATE: '2026-12-13T10:00:00Z', GIT_COMMITTER_DATE: '2026-12-13T10:00:00Z' };
const sinSesion = (env) => Object.fromEntries(Object.keys(env)
  .filter((k) => !/^(CLAUDE_CODE_SESSION_ID|TYCON_SESSION_ID|CODEX_SESSION_ID|NODE_TEST_CONTEXT)$/.test(k))
  .map((k) => [k, env[k]]));

function git(dir, ...args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV, GIT_CONFIG_NOSYSTEM: '1' } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
function escribir(repo, rel, texto) {
  fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
  fs.writeFileSync(path.join(repo, rel), texto);
}
function lab(t) {
  const casa = casaDePrueba('riesgo-alto');
  t.after(casa.limpiar);
  const home = fs.realpathSync(casa.home);
  fs.mkdirSync(path.join(home, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  const repo = path.join(fs.realpathSync(casa.repos), 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  escribir(repo, 'app.js', 'module.exports = 1;\n');
  escribir(repo, RIESGO, 'module.exports = "consulta";\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'el primer commit del laboratorio');
  git(repo, 'switch', '-q', '-c', RAMA);
  return { home, repo, env: casa.env };
}
const estado = (h) => path.join(h, '.claude', '.tycon-pipeline');
const decide = (L, command) => BRAKE().decidir({ command, cwd: L.repo, sid: SID, home: L.home });
/** El carril firmado como lo deja `marker.js adhoc set`, tocado por última vez en `lastTouch`. */
function carril(L, lastTouch) {
  fs.mkdirSync(path.join(estado(L.home), 'adhoc'), { recursive: true });
  fs.writeFileSync(path.join(estado(L.home), 'adhoc', `${SID}.json`), JSON.stringify({
    reason: 'el arreglo de la consulta', maxFiles: 5, files: [], declaredAt: lastTouch, lastTouch, firmadaEn: lastTouch,
  }));
  fs.appendFileSync(path.join(estado(L.home), 'gates.log'), `${JSON.stringify({ name: 'adhoc-lane-signed', status: 'ok', destino: SID, ts: lastTouch })}\n`);
}
function gancho(L, command, modo) {
  const ev = { session_id: SID, tool_name: 'Bash', tool_input: { command }, cwd: L.repo, ...(modo ? { permission_mode: modo } : {}) };
  const r = spawnSync(process.execPath, [HOOK], {
    cwd: L.repo, input: JSON.stringify(ev), encoding: 'utf8', timeout: 60000,
    env: { ...sinSesion(L.env), ...GIT_ENV, TYCON_CLOSURE_RECORD: 'off', TYCON_ADVISORS_GATE: 'off' },
  });
  return { status: r.status, stdout: String(r.stdout || ''), stderr: String(r.stderr || '') };
}
const frena = (d, que) => {
  assert.ok(d && d.texto, `${que}: no guarda (${JSON.stringify(d)})`);
  assert.match(d.texto, FRENA, que);
  assert.ok(d.texto.includes('consulta.js'), `${que}: nombra la ruta`);
};

// T1 SinCarril_RiesgoAltoNoGuarda @T-1102
// 🔴 Falla con: el freno de guardar que fuera de una ejecución y sin carril deja pasar todo commit: una ruta de riesgo
// alto se guarda sin revisores, sin pase y sin el click de una persona (T-1067, T-1105).
test('T1 SinCarril_RiesgoAltoNoGuarda @T-1102', (t) => {
  const L = lab(t);
  escribir(L.repo, RIESGO, 'module.exports = "consulta cambiada";\n');
  git(L.repo, 'add', RIESGO);
  frena(decide(L, 'git commit -m "cambiar la consulta"'), 'el cambio preparado');
  // lo que `-a` suma al commit también cuenta, aunque no esté preparado
  git(L.repo, 'reset', '-q');
  frena(decide(L, 'git commit -am "cambiar la consulta"'), 'git commit -am');
});

// T2 CarrilVencido_RiesgoAltoNoGuarda @T-1102
// 🔴 Falla con: un carril vencido que se lee como «no hay carril» y deja pasar el commit: la firma de hace horas no
// cubre lo que se guarda ahora (T-1071).
test('T2 CarrilVencido_RiesgoAltoNoGuarda @T-1102', (t) => {
  const L = lab(t);
  carril(L, new Date(Date.now() - 7 * 3600 * 1000).toISOString());
  escribir(L.repo, RIESGO, 'module.exports = "consulta cambiada";\n');
  git(L.repo, 'add', RIESGO);
  frena(decide(L, 'git commit -m "cambiar la consulta"'), 'con el carril vencido');
});

// T3 Bypass_RiesgoAltoNoGuarda @T-1102
// 🔴 Falla con: un freno que, sin carril, sólo abre la ventana de permiso: en una pestaña que no pide permisos la
// ventana se aprueba sola, y la pestaña cuenta como el sí de una persona.
test('T3 Bypass_RiesgoAltoNoGuarda @T-1102', (t) => {
  const L = lab(t);
  escribir(L.repo, RIESGO, 'module.exports = "consulta cambiada";\n');
  git(L.repo, 'add', RIESGO);
  const antes = git(L.repo, 'rev-parse', 'HEAD');
  const r = gancho(L, 'git commit -m "cambiar la consulta"', 'bypassPermissions');
  assert.strictEqual(r.status, 2, `frena en bypass: ${r.stdout} ${r.stderr}`);
  assert.match(r.stderr, FRENA);
  assert.strictEqual(git(L.repo, 'rev-parse', 'HEAD'), antes, 'el gancho no commitea');
});

// T4 SinCarril_LoDemasGuardaComoSiempre @T-1102
// 🔴 Falla con: un freno que frena todo commit fuera de una ejecución, o uno que cuenta una ruta de riesgo alto cambiada
// pero no preparada en un commit que no la lleva.
test('T4 SinCarril_LoDemasGuardaComoSiempre @T-1102', (t) => {
  const L = lab(t);
  escribir(L.repo, 'app.js', 'module.exports = 2;\n');
  git(L.repo, 'add', 'app.js');
  const d = decide(L, 'git commit -m "cambiar la app"');
  assert.ok(!d || !d.texto, JSON.stringify(d));
  // la ruta de riesgo alto cambiada sin preparar no va en `git commit -m`
  escribir(L.repo, RIESGO, 'module.exports = "consulta cambiada";\n');
  const d2 = decide(L, 'git commit -m "cambiar la app"');
  assert.ok(!d2 || !d2.texto, JSON.stringify(d2));
});
