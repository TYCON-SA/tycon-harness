'use strict';
// pre-push-signature-notice.test.js — el aviso de la firma y de main antes de empujar, con un `git push` de verdad por la
// cadena del pre-push global. Avisa y nunca frena: el empuje sale igual en todos los casos.
//
// El laboratorio: la carpeta global de ganchos con git-pre-push-global.sh, el arnés «instalado» con sus piezas, un
// remoto desnudo local (no es público) y un repo de juguete que no es del arnés, con un `run-base-controls.sh` falso
// que contesta lo que la prueba le deja escrito y anota con qué argumentos lo llamaron.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
// el guion de los controles recibe la raíz como la da git (`C:/…` en Windows): se compara la ruta, no su forma
const { slashText, slashPath } = require('./lib/path-forms.js');

const RAIZ = path.join(__dirname, '..', '..');
const PIEZAS = ['scripts/hooks/public-push-guard.js', 'scripts/hooks/pre-push-repo-rules.js', 'scripts/hooks/pre-push-signature-notice.js',
  'scripts/lib/command-tokens.js', 'scripts/lib/command-readers.js', 'scripts/lib/shell-parse.js', 'integrations/github/scripts/command-reader.js', 'scripts/lib/harness-repo.js',
  'scripts/lib/legacy-names.js', 'scripts/lib/guard-record.js', 'scripts/publishing/detector.js', 'scripts/setup/harness/tycon-home.js',
  'scripts/lib/clean-git-env.js', 'scripts/publishing/internal-history.js'];
const QUIEN = ['-c', 'user.name=Prueba', '-c', 'user.email=4242+prueba@users.noreply.github.com', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0'];
// fechas fijas: el mismo commit en cada corrida
const FECHAS = { GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
const FIRMA = "bash '/x/scripts/ci/run-base-controls.sh' approve --root '/x' --base 'b' --range 'b...HEAD' --expect 1234abcd";

function g(cwd, args) {
  const r = spawnSync('git', [...QUIEN, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...FECHAS, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/** El laboratorio, con una rama `trabajo` que sale de main y un commit propio. */
function lab(t) {
  const T = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aviso-firma-')));
  t.after(() => fs.rmSync(T, { recursive: true, force: true }));
  fs.mkdirSync(path.join(T, 'hooks')); fs.mkdirSync(path.join(T, 'casa'));
  fs.copyFileSync(path.join(RAIZ, 'scripts/hooks/git-pre-push-global.sh'), path.join(T, 'hooks', 'pre-push'));
  fs.chmodSync(path.join(T, 'hooks', 'pre-push'), 0o755);
  for (const p of PIEZAS) {
    if (!fs.existsSync(path.join(RAIZ, p))) continue;
    fs.mkdirSync(path.dirname(path.join(T, 'arnes', p)), { recursive: true });
    fs.copyFileSync(path.join(RAIZ, p), path.join(T, 'arnes', p));
  }
  fs.writeFileSync(path.join(T, 'arnes', 'perfil-equipo.json'), '{}\n');
  fs.writeFileSync(path.join(T, 'lista.json'), '{ "terminos": [], "permitidos": [] }\n');
  g(T, ['init', '-q', '--bare', '-b', 'main', 'remoto.git']);
  const repo = path.join(T, 'repo');
  g(T, ['init', '-q', '-b', 'main', 'repo']);
  fs.mkdirSync(path.join(repo, 'scripts', 'ci'), { recursive: true });
  // el guion falso: anota sus argumentos y contesta lo que la prueba dejó en .pending-out, con la salida de .pending-rc
  fs.writeFileSync(path.join(repo, 'scripts', 'ci', 'run-base-controls.sh'),
    '#!/usr/bin/env bash\nd="$(cd "$(dirname "$0")/../.." && pwd)"\nprintf "%s\\n" "$*" > "$d/.pending-args"\n'
    + 'cat "$d/.pending-out" 2>/dev/null\nexit "$(cat "$d/.pending-rc" 2>/dev/null || echo 0)"\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.pending-*\n');
  fs.writeFileSync(path.join(repo, 'README.md'), 'juguete\n');
  g(repo, ['add', '-A']); g(repo, ['commit', '-q', '-m', 'base']);
  g(repo, ['remote', 'add', 'origin', path.join(T, 'remoto.git')]);
  g(repo, ['-c', 'core.hooksPath=/dev/null', 'push', '-q', 'origin', 'main']);
  g(repo, ['checkout', '-q', '-b', 'trabajo']);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'cambio\n');
  g(repo, ['add', '-A']); g(repo, ['commit', '-q', '-m', 'un cambio']);
  const pending = (salida, rc = 0) => { fs.writeFileSync(path.join(repo, '.pending-out'), salida); fs.writeFileSync(path.join(repo, '.pending-rc'), String(rc)); };
  return { T, repo, pending };
}

/** Un empuje de verdad por la cadena del pre-push global. */
function empujar({ T, repo }, ...args) {
  const r = spawnSync('git', ['-c', `core.hooksPath=${path.join(T, 'hooks')}`, 'push', ...args], {
    cwd: repo, encoding: 'utf8',
    env: { ...process.env, HOME: path.join(T, 'casa'), USERPROFILE: path.join(T, 'casa'), TYCON_GUIDES_DIR: path.join(T, 'arnes'),
      TYCON_PUBLISH_DENYLIST: path.join(T, 'lista.json'), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  });
  return { code: r.status, err: String(r.stderr) };
}
const enRemoto = ({ T }, rama) => spawnSync('git', ['rev-parse', '-q', '--verify', `refs/heads/${rama}`], { cwd: path.join(T, 'remoto.git') }).status === 0;

// 🔴 Falla con: el pre-push sin el aviso — el comando de la firma se ve recién cuando la CI sale roja, y hay otro empuje.
test('T1 PrePushNotice_ControlChangeWithoutSignature_PrintsSignCommandAndPushes @art-verif-06 — un cambio de control sin firma: imprime el comando y el empuje sale', (t) => {
  const L = lab(t);
  L.pending(`hash: 1234abcd\nbase-controls: la revisión va a exigir la constancia: cambia scripts/x.js, que firma siempre\nla firma, desde la sesión: ${FIRMA}\n`);
  const r = empujar(L, 'origin', 'trabajo');
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(enRemoto(L, 'trabajo'), 'avisa, no frena: la rama llegó');
  assert.match(r.err, /no trae su firma: la revisión la va a exigir/);
  assert.ok(r.err.includes(FIRMA), 'imprime el comando de la firma');
  // contra la main del remoto, el rango hasta el HEAD
  const main = g(L.repo, ['rev-parse', 'main']);
  assert.strictEqual(slashText(fs.readFileSync(path.join(L.repo, '.pending-args'), 'utf8').trim()), `pending --root ${slashPath(L.repo)} --base ${main} --range ${main}...HEAD`);
});

test('T2 PrePushNotice_NothingToSignAndMainUpToDate_SaysNothing @art-verif-06 — sin nada que firmar y con main al día, no dice nada', (t) => {
  const L = lab(t);
  L.pending('base-controls: no hay nada que firmar\n');
  const r = empujar(L, 'origin', 'trabajo');
  assert.strictEqual(r.code, 0, r.err);
  assert.doesNotMatch(r.err, /\[firma y main\]/);
});

// 🔴 Falla con: la rama atrasada que sale callada — la CI la mezcla con main y lo que main cambió se ve en otra vuelta.
test('T3 PrePushNotice_BranchBehindRemoteMain_WarnsAndPushes @art-verif-06 — la rama que no trae la main del remoto: avisa y sale', (t) => {
  const L = lab(t);
  L.pending('base-controls: no hay nada que firmar\n');
  // main avanza en el remoto, desde otra copia: el repo no la tiene
  const otra = path.join(L.T, 'otra');
  g(L.T, ['clone', '-q', path.join(L.T, 'remoto.git'), 'otra']);
  fs.writeFileSync(path.join(otra, 'b.txt'), 'de main\n');
  g(otra, ['add', '-A']); g(otra, ['commit', '-q', '-m', 'main avanza']);
  g(otra, ['-c', 'core.hooksPath=/dev/null', 'push', '-q', 'origin', 'main']);
  const r = empujar(L, 'origin', 'trabajo');
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(enRemoto(L, 'trabajo'));
  assert.match(r.err, /la rama no trae main al día/);
  assert.match(r.err, /git fetch origin main && git merge FETCH_HEAD/);
});

test('T4 PrePushNotice_AlreadySignedOrPendingFails_NeverBlocks @art-verif-06 — ya firmado lo dice; si pending falla, lo dice y sale', (t) => {
  const L = lab(t);
  L.pending('hash: 1234abcd\nbase-controls: no hace falta firmar: el dueño ya firmó este mismo cambio\n');
  let r = empujar(L, 'origin', 'trabajo');
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.err, /ya trae la firma del dueño/);
  L.pending('se rompió\n', 3);
  fs.writeFileSync(path.join(L.repo, 'a.txt'), 'otro cambio\n');
  g(L.repo, ['add', '-A']); g(L.repo, ['commit', '-q', '-m', 'otro']);
  r = empujar(L, 'origin', 'trabajo');
  assert.strictEqual(r.code, 0, r.err);
  assert.match(r.err, /no pude ver si el pedido pide la firma.*pending salió 3/);
});

test('T5 PrePushNotice_TagsOrOtherTip_Skips @art-verif-06 — una marca, o una rama que no es el HEAD, no se mira', (t) => {
  const L = lab(t);
  L.pending(`hash: 1234abcd\nbase-controls: la revisión va a exigir la constancia: cambia x\nla firma: ${FIRMA}\n`);
  g(L.repo, ['tag', 'v1']);
  let r = empujar(L, 'origin', 'v1');
  assert.strictEqual(r.code, 0, r.err);
  assert.doesNotMatch(r.err, /\[firma y main\]/, 'una marca no se mira');
  g(L.repo, ['checkout', '-q', 'main']);
  r = empujar(L, 'origin', 'trabajo');
  assert.strictEqual(r.code, 0, r.err);
  assert.doesNotMatch(r.err, /\[firma y main\]/, 'la rama que viaja no es el HEAD: el rango no sería el suyo');
});

// 🔴 Falla con (lo encontró la revisión): el aviso atado a las reglas del repo. Sin esa pieza el gancho cae a la reserva y
//    el aviso no corre aunque el empuje salga: avisar no puede depender de cómo se decidió que sale.
test('T6 PrePushNotice_WithoutRepoRules_StillWarnsWhenThePushPasses @art-verif-06 — sin las reglas del repo, el empuje que sale igual avisa', (t) => {
  const L = lab(t);
  fs.rmSync(path.join(L.T, 'arnes', 'scripts', 'hooks', 'pre-push-repo-rules.js'));
  L.pending(`hash: 1234abcd\nbase-controls: la revisión va a exigir la constancia: cambia x\nla firma: ${FIRMA}\n`);
  const r = empujar(L, 'origin', 'trabajo');
  assert.strictEqual(r.code, 0, r.err);
  assert.ok(enRemoto(L, 'trabajo'), 'el repo no es del arnés: sale');
  assert.ok(r.err.includes(FIRMA), 'y avisa la firma');
});

// 🔴 Falla con (lo encontró la revisión): el aviso que imprime la dirección del remoto con su usuario y clave.
test('T7 PrePushNotice_RemoteUrlWithCredentials_NeverPrintsThem @art-verif-06 — una dirección con usuario y clave no se imprime con ellos', (t) => {
  const L = lab(t);
  L.pending('base-controls: no hay nada que firmar\n');
  const head = g(L.repo, ['rev-parse', 'HEAD']);
  const url = 'http://usuario-x:clave-secreta@127.0.0.1:9/repo.git';
  const r = spawnSync(process.execPath, [path.join(RAIZ, 'scripts', 'hooks', 'pre-push-signature-notice.js'), url, url], {
    cwd: L.repo, encoding: 'utf8', input: `refs/heads/trabajo ${head} refs/heads/trabajo ${'0'.repeat(40)}\n`,
    env: { ...process.env, HOME: path.join(L.T, 'casa'), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0' },
  });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stderr, /no pude preguntarle/);
  assert.doesNotMatch(r.stderr, /clave-secreta|usuario-x/);
});

// ── la CI de la rama, ya corriendo ───────────────────────────────────────────────────────────────────────────────
// Un empuje a una rama con la CI en marcha arranca otra entera, y la de ahora puede cancelarse: una noche con la cola
// llena eso tiró 334 minutos de máquina, el 21 % de la CI pública. El aviso lo dice antes de empujar; no frena. La CI se
// lee por la capa de plataforma (`ci.read`); acá, con un lector falso que contesta como ella.
const { avisoCi, remotoLocal } = require(path.join(RAIZ, 'scripts', 'hooks', 'pre-push-signature-notice.js'));
const lector = (r) => async () => r;

// 🔴 Falla con: el empuje a una rama con la CI corriendo sale callado, y la ejecución de 40 minutos se cancela.
test('T8 PrePushNotice_CiAlreadyRunningOnTheBranch_Warns @art-verif-06 — la CI de la rama todavía corre: lo dice, con cuántos controles faltan', async () => {
  const l = await avisoCi({ rama: 'trabajo', leer: lector({ ok: true, value: { state: 'running', stages: [
    { pipeline: null, name: 'checks', result: null }, { pipeline: null, name: 'suites', result: null }, { pipeline: null, name: 'lint', result: 'success' }] } }) });
  const texto = l.join('\n');
  assert.match(texto, /\[ci en curso\] ⚠️ la CI de la rama trabajo todavía está corriendo \(2 de 3 controles sin terminar\)/);
  assert.match(texto, /puede cancelarse/);
  assert.match(texto, /No frena/);
});

test('T9 PrePushNotice_CiDoneUnknownOrLocal_NeverBlocks @art-verif-06 — terminada o sin CI calla; sin leer lo dice; un remoto local no se pregunta', async (t) => {
  assert.deepStrictEqual(await avisoCi({ rama: 'trabajo', leer: lector({ ok: true, value: { state: 'succeeded', stages: [{ name: 'a', result: 'success' }] } }) }), []);
  assert.deepStrictEqual(await avisoCi({ rama: 'trabajo', leer: lector({ ok: true, value: { state: 'none', stages: [] } }) }), []);
  assert.deepStrictEqual(await avisoCi({ rama: 'trabajo', leer: lector({ ok: false, reason: 'sin_plataforma', detail: 'x' }) }), []);
  const sinLeer = await avisoCi({ rama: 'trabajo', leer: lector({ ok: false, reason: 'no_medido', detail: 'sin sesión' }) });
  assert.match(sinLeer.join('\n'), /\[ci en curso\] no pude ver si la CI de la rama trabajo ya corre \(sin sesión\)/);
  const tira = await avisoCi({ rama: 'trabajo', leer: async () => { throw new Error('se cortó'); } });
  assert.match(tira.join('\n'), /no pude ver .*\(se cortó\)/);
  // con un empuje de verdad a un remoto local: no se pregunta, y no dice nada
  const L = lab(t);
  L.pending('base-controls: no hay nada que firmar\n');
  assert.strictEqual(remotoLocal(L.repo, 'origin'), true);
  assert.strictEqual(remotoLocal(L.repo, 'https://servidor.invalid/acme/repo.git'), false);
  const r = empujar(L, 'origin', 'trabajo');
  assert.strictEqual(r.code, 0, r.err);
  assert.doesNotMatch(r.err, /\[ci en curso\]/);
});
