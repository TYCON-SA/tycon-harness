'use strict';
/**
 * pre-commit-approval-companions.test.js — una aprobación del dueño y su registro viajan en el mismo commit (T-1933).
 *
 * La firma de una excepción de prueba en vivo deja el mismo id de aprobación (su `cuadro.aprobacion`) en dos lugares: la
 * excepción en `.tycon/runtime-waivers/` y las líneas manuales del registro de la corrida
 * (`.advisors/pipeline-runs/<corrida>/approvals.jsonl`). El portón de la CI acepta un id una sola vez en la historia de
 * main (scripts/lib/signed-record-approval.js): el que llega segundo frena para siempre con «esa aprobación ya se usó en
 * el historial de la base». Le pasó a un producto: la corrida se pausó en el pase adversarial, las excepciones entraron
 * con el pedido de la historia y el registro de la corrida quedó sin commitear; al pasar a done no se pudo subir.
 *
 * El gancho del commit (on-pre-commit.js) no los deja separar: si el commit trae un id nuevo y otra constancia del disco
 * con ese mismo id queda afuera, la suma al commit (`git add -f`, porque un .gitignore viejo traga la carpeta de la
 * corrida), junto con el registro de revisores de esa corrida, y dice qué sumó. No frena. No necesita una ejecución
 * abierta: con la corrida pausada no hay marcador, y es justo el caso que falló. Un commit con rutas (`git commit --
 * <ruta>`) deja afuera lo stageado: ahí no suma nada y avisa qué rutas agregar.
 *
 * Corre el gancho DE VERDAD sobre un repo y una casa temporales, y después el comando mismo.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync, execFileSync, execSync } = require('child_process');

const SCRIPTS = path.resolve(__dirname, '..');
const HOOK = path.join(SCRIPTS, 'on-pre-commit.js');
const SRA = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'signed-record-approval.js'));
const { casaDePrueba } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));
const FECHA = '2026-12-18T12:00:00Z';

const CORRIDA = '.advisors/pipeline-runs/9.9-20261221120000';
const REGISTRO = `${CORRIDA}/approvals.jsonl`;
const ROSTER = `${CORRIDA}/review-roster.json`;
const EXCEPCION = '.tycon/runtime-waivers/9.9-ac1.json';

const APROBACION = 'a'.repeat(64);
const OTRA = 'b'.repeat(64);
const cuadro = (aprobacion, firma) => ({ aprobacion, firma, via: 'click', aprobada_en: '2026-12-18T12:00:00Z' });
const excepcion = (aprobacion) => SRA.conCuadro({ ts: '2026-12-18T12:00:00Z', story: '9.9', acs: [1], approvedBy: 'dev', tty: false }, cuadro(aprobacion, 'runtime-waiver'));
const lineaManual = (aprobacion) => SRA.conCuadro({ que: 'AC 1 imposible de verificar en vivo', cuando: '2026-12-18T12:00:00Z', commit: null, tipo: 'manual', quien: 'dev', via: 'click' }, cuadro(aprobacion, 'runtime-waiver'));
const lineaAuto = { que: 'plan', cuando: '2026-12-18T11:00:00Z', commit: null, tipo: 'automatica', quien: 'sin nombrar', via: null };

/** Un repo con la firma ya escrita en el disco (la excepción y el registro de la corrida), nada commiteado de ella. */
function armar(t, { gitignore = false, sub = '' } = {}) {
  // la casa de prueba: HOME, git y repos sin la máquina; su git trae autor y el mantenimiento automático apagado
  const casa = casaDePrueba('approval-companions');
  t.after(() => casa.limpiar());
  const env = { ...casa.env, GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA, TYCON_CLOSURE_RECORD: 'off', TYCON_ADVISORS_GATE: 'off' };
  const repo = path.join(casa.repos, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', ...a], { cwd: repo, env, stdio: 'ignore', windowsHide: true });
  git('init', '-q', '-b', 'main', '.');
  fs.writeFileSync(path.join(repo, 'codigo.txt'), 'uno\n');
  // el .gitignore viejo de un producto: traga la carpeta de la corrida entera
  if (gitignore) fs.writeFileSync(path.join(repo, '.gitignore'), '**/.advisors/pipeline-runs/*\n**/.advisors/pipeline-runs/*/*\n');
  git('add', '.'); git('commit', '-q', '-m', 'base');
  const escribir = (rel, texto) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), texto); };
  escribir(EXCEPCION, `${JSON.stringify(excepcion(APROBACION))}\n`);
  escribir(`${sub}${REGISTRO}`, `${JSON.stringify(lineaAuto)}\n${JSON.stringify(lineaManual(APROBACION))}\n`);
  escribir(`${sub}${ROSTER}`, `${JSON.stringify({ story: '9.9', revisores: ['tycon-plugin-security-basics'] })}\n`);
  fs.writeFileSync(path.join(repo, 'codigo.txt'), 'dos\n');
  return { repo, env, git, escribir };
}

const stageados = (repo) => execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: repo, encoding: 'utf8', windowsHide: true }).split('\n').filter(Boolean).sort();

/** Corre el gancho con el comando y, si `hacer`, después el comando mismo (lo que haría la herramienta si el gancho pasa). */
function correr({ repo, env }, command, { hacer = true, sub = '' } = {}) {
  const dir = path.join(repo, sub);
  const r = spawnSync(process.execPath, [HOOK], {
    cwd: dir, env, encoding: 'utf8', windowsHide: true,
    input: JSON.stringify({ session_id: 'approval-companions-test', cwd: dir, tool_name: 'Bash', tool_input: { command } }),
  });
  let commit = null;
  if (hacer && r.status === 0) {
    // por el shell del sistema: `&&` y las comillas dobles valen igual en sh y en cmd
    execSync(command, { cwd: dir, env, stdio: 'ignore', windowsHide: true });
    commit = execFileSync('git', ['show', '--name-only', '--format=', 'HEAD'], { cwd: repo, encoding: 'utf8', windowsHide: true }).split('\n').filter(Boolean).sort();
  }
  return { code: r.status, err: r.stderr || '', commit };
}

test('@ficha-T-1933 T1 la corrida pausada: las excepciones se commitean sin el registro → el commit suma el registro y los revisores', (t) => {
  const c = armar(t);
  c.git('add', EXCEPCION, 'codigo.txt');
  const r = correr(c, 'git commit -m "feat(9.9): la historia con sus excepciones"');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.commit, [EXCEPCION, REGISTRO, ROSTER, 'codigo.txt'].sort());
  assert.match(r.err, /aaaaaaaa/, 'dice de qué aprobación');
  assert.match(r.err, /approvals\.jsonl/);
});

test('@ficha-T-1933 T2 todo junto ya stageado → no suma nada ni dice nada', (t) => {
  const c = armar(t);
  c.git('add', EXCEPCION, REGISTRO, ROSTER, 'codigo.txt');
  const r = correr(c, 'git commit -m "feat(9.9): la historia con su registro"');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.commit, [EXCEPCION, REGISTRO, ROSTER, 'codigo.txt'].sort());
  assert.doesNotMatch(r.err, /T-1933/);
});

test('@ficha-T-1933 T3 al revés: el registro de la corrida sin su excepción → suma la excepción', (t) => {
  const c = armar(t);
  c.git('add', REGISTRO, ROSTER);
  const r = correr(c, 'git commit -m "chore(9.9): el registro de la corrida"');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.commit, [EXCEPCION, REGISTRO, ROSTER].sort());
});

test('@ficha-T-1933 T4 el registro stageado antes de la firma (sin la línea manual) se suma de nuevo, al día', (t) => {
  const c = armar(t);
  c.escribir(REGISTRO, `${JSON.stringify(lineaAuto)}\n`);
  c.git('add', REGISTRO, ROSTER);
  c.escribir(REGISTRO, `${JSON.stringify(lineaAuto)}\n${JSON.stringify(lineaManual(APROBACION))}\n`);
  c.git('add', EXCEPCION);
  const r = correr(c, 'git commit -m "feat(9.9): la historia"');
  assert.equal(r.code, 0, r.err);
  const enElCommit = execFileSync('git', ['show', `HEAD:${REGISTRO}`], { cwd: c.repo, encoding: 'utf8', windowsHide: true });
  assert.match(enElCommit, /"tipo":"manual"/);
});

test('@ficha-T-1933 T5 el .gitignore viejo traga la corrida: la suma igual', (t) => {
  const c = armar(t, { gitignore: true });
  c.git('add', EXCEPCION);
  const r = correr(c, 'git commit -m "feat(9.9): la historia"');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.commit, [EXCEPCION, REGISTRO, ROSTER].sort());
});

test('@ficha-T-1933 T6 la corrida en una subcarpeta del repo también se suma', (t) => {
  const c = armar(t, { sub: 'backend/' });
  c.git('add', EXCEPCION);
  const r = correr(c, 'git commit -m "feat(9.9): la historia"');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.commit, [EXCEPCION, `backend/${REGISTRO}`, `backend/${ROSTER}`].sort());
});

test('@ficha-T-1933 T7 `git add <excepción> && git commit` en un solo comando: suma igual', (t) => {
  const c = armar(t);
  const r = correr(c, `git add ${EXCEPCION} && git commit -m "feat(9.9): la historia"`);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.commit, [EXCEPCION, REGISTRO, ROSTER].sort());
});

test('@ficha-T-1933 T8 una aprobación que ya estaba en HEAD no es nueva: commitear otra cosa no suma nada', (t) => {
  const c = armar(t);
  c.git('add', EXCEPCION, REGISTRO, ROSTER);
  c.git('commit', '-q', '-m', 'la firma, todo junto');
  // otra firma en el disco, sin commitear: no es de este commit
  c.escribir('.tycon/runtime-waivers/9.9-ac2.json', `${JSON.stringify(excepcion(OTRA))}\n`);
  c.git('add', 'codigo.txt');
  const r = correr(c, 'git commit -m "fix(9.9): otra cosa"');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.commit, ['codigo.txt']);
});

test('@ficha-T-1933 T9 control: un commit sin constancias no suma nada', (t) => {
  const c = armar(t);
  c.git('add', 'codigo.txt');
  const r = correr(c, 'git commit -m "fix(9.9): sólo código"');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.commit, ['codigo.txt']);
});

test('@ficha-T-1933 T11 la sesión en una subcarpeta del repo: las rutas son de la raíz y suma igual', (t) => {
  const c = armar(t);
  c.escribir('backend/algo.txt', 'x\n');
  c.git('add', EXCEPCION);
  const r = correr(c, 'git commit -m "feat(9.9): la historia"', { sub: 'backend' });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.commit, [EXCEPCION, REGISTRO, ROSTER].sort());
});

test('@ficha-T-1933 T12 el registro con un choque sin resolver no se suma (quedaría resuelto con los marcadores): avisa', (t) => {
  const c = armar(t);
  const otraAuto = { ...lineaAuto, que: 'maqueta' };
  c.escribir(REGISTRO, `${JSON.stringify(lineaAuto)}\n`);
  c.git('add', REGISTRO, ROSTER); c.git('commit', '-q', '-m', 'el registro');
  c.git('checkout', '-q', '-b', 'otra');
  c.escribir(REGISTRO, `${JSON.stringify(lineaAuto)}\n${JSON.stringify(lineaManual(APROBACION))}\n`);
  c.git('add', REGISTRO); c.git('commit', '-q', '-m', 'la firma');
  c.git('checkout', '-q', 'main');
  c.escribir(REGISTRO, `${JSON.stringify(lineaAuto)}\n${JSON.stringify(otraAuto)}\n`);
  c.git('add', REGISTRO); c.git('commit', '-q', '-m', 'la maqueta');
  assert.throws(() => c.git('merge', '-q', '--no-edit', 'otra'), 'el merge choca');
  c.git('add', EXCEPCION);
  const r = correr(c, 'git commit -m "merge de otra"', { hacer: false });
  assert.equal(r.code, 0, r.err);
  assert.match(r.err, /choque sin resolver/);
  const enChoque = execFileSync('git', ['diff', '--name-only', '--diff-filter=U'], { cwd: c.repo, encoding: 'utf8', windowsHide: true });
  assert.match(enChoque, /approvals\.jsonl/, 'sigue sin resolver');
});

test('@ficha-T-1933 T13 `git commit -am` con el registro ya seguido: lleva su firma nueva y suma la excepción', (t) => {
  const c = armar(t);
  c.escribir(REGISTRO, `${JSON.stringify(lineaAuto)}\n`);
  c.git('add', REGISTRO, ROSTER); c.git('commit', '-q', '-m', 'el registro');
  c.escribir(REGISTRO, `${JSON.stringify(lineaAuto)}\n${JSON.stringify(lineaManual(APROBACION))}\n`);
  c.escribir('codigo.txt', 'tres\n');
  const r = correr(c, 'git commit -am "feat(9.9): la firma"');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.commit, [EXCEPCION, REGISTRO, 'codigo.txt'].sort());
});

test('@ficha-T-1933 T14 es transitivo: el registro sumado trae otra aprobación y su excepción también viaja', (t) => {
  const c = armar(t);
  const OTRA_EXCEPCION = '.tycon/runtime-waivers/9.9-ac2.json';
  c.escribir(REGISTRO, `${JSON.stringify(lineaAuto)}\n${JSON.stringify(lineaManual(APROBACION))}\n${JSON.stringify(lineaManual(OTRA))}\n`);
  c.escribir(OTRA_EXCEPCION, `${JSON.stringify(excepcion(OTRA))}\n`);
  c.git('add', EXCEPCION);
  const r = correr(c, 'git commit -m "feat(9.9): la historia"');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.commit, [EXCEPCION, OTRA_EXCEPCION, REGISTRO, ROSTER].sort());
});

test('@ficha-T-1933 T15 `-uall` no es `-a`: el registro seguido sin stagear no viaja, y la excepción tampoco se suma', (t) => {
  const c = armar(t);
  c.escribir(REGISTRO, `${JSON.stringify(lineaAuto)}\n`);
  c.git('add', REGISTRO, ROSTER); c.git('commit', '-q', '-m', 'el registro');
  c.escribir(REGISTRO, `${JSON.stringify(lineaAuto)}\n${JSON.stringify(lineaManual(APROBACION))}\n`);
  c.git('add', 'codigo.txt');
  const r = correr(c, 'git commit -uall -m "fix(9.9): sólo código"');
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.commit, ['codigo.txt']);
});

test('@ficha-T-1933 T10 un commit con rutas deja afuera lo stageado: no suma y avisa qué rutas agregar', (t) => {
  const c = armar(t);
  c.git('add', EXCEPCION);
  const antes = stageados(c.repo);
  const r = correr(c, `git commit -m "feat(9.9): la historia" -- ${EXCEPCION}`, { hacer: false });
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(stageados(c.repo), antes, 'no tocó el índice');
  assert.match(r.err, /approvals\.jsonl/);
  assert.match(r.err, /review-roster\.json/);
});
