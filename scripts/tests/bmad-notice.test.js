'use strict';

/**
 * bmad-notice.test.js — el arranque avisa lo que deja una máquina o un repo fuera de la BMAD que reparte el arnés
 * (scripts/hooks/bmad-notice.js):
 *   · el respaldo de la limpieza de BMAD 6 (`.v6-v7-migration-backup-*`) en la raíz del repo de la sesión;
 *   · una carpeta REAL `bmad*` donde el arnés pone enlaces (`~/.claude/skills`): el instalador de skills pisó el enlace;
 *   · una entrada de BMAD en el registro del instalador de skills (`~/.agents/.skill-lock.json`).
 *   · un repo que planifica con BMAD (`_bmad/`) sin la puesta a punto de la 7, con la 7 puesta en esta máquina.
 * Calla si no hay nada, y con TYCON_BMAD_NOTICE=0. Nunca frena ni borra.
 *
 * Dos capas: la función `revisar` con casas y repos de juguete, y el gancho como proceso con una casa de prueba.
 *
 * Correr: node --test scripts/tests/bmad-notice.test.js
 */
// stable-data: no lee la fecha.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..');
const HOOK = path.join(REPO, 'scripts', 'hooks', 'bmad-notice.js');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bmad-notice-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let serial = 0;
function lugar() {
  const base = path.join(tmp, `l${++serial}`);
  const home = path.join(base, 'home');
  const repo = path.join(base, 'repo');
  fs.mkdirSync(path.join(home, '.claude', 'skills'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'src'));
  return { base, home, repo };
}
const ENTRADA_BMAD = { source: 'bmad-code-org/BMAD-METHOD', sourceType: 'github', ref: 'v7.1.0' };

test('T1 NadaRaro_Calla', () => {
  // 🔴 rojo si: el gancho no existe
  const { revisar } = require(HOOK);
  const l = lugar();
  fs.mkdirSync(path.join(l.base, 'arnes-bmad-help'));
  fs.symlinkSync(path.join(l.base, 'arnes-bmad-help'), path.join(l.home, '.claude', 'skills', 'bmad-help'));
  assert.deepStrictEqual(revisar({ home: l.home, cwd: l.repo }), [], 'un enlace es lo normal');
});

test('T2 RespaldoDeLaLimpieza_EnLaRaizDelRepo_Avisa', () => {
  const { revisar } = require(HOOK);
  const l = lugar();
  fs.mkdirSync(path.join(l.repo, '.v6-v7-migration-backup-20261130-1015'));
  const r = revisar({ home: l.home, cwd: path.join(l.repo, 'src') });
  assert.strictEqual(r.length, 1, JSON.stringify(r));
  assert.match(r[0], /\.v6-v7-migration-backup-20261130-1015/);
  assert.match(r[0], /limpieza de BMAD 6/);
});

test('T3 CarpetaRealBmad_DondeVanLosEnlaces_Avisa', () => {
  const { revisar } = require(HOOK);
  const l = lugar();
  fs.mkdirSync(path.join(l.home, '.claude', 'skills', 'bmad'));
  fs.mkdirSync(path.join(l.home, '.claude', 'skills', 'bmad-help'));
  fs.mkdirSync(path.join(l.home, '.claude', 'skills', 'otra-cosa'));
  const r = revisar({ home: l.home, cwd: l.repo });
  assert.strictEqual(r.length, 1, JSON.stringify(r));
  assert.match(r[0], /bmad, bmad-help/);
  assert.doesNotMatch(r[0], /otra-cosa/);
});

test('T4 RegistroDelInstaladorConBmad_Avisa_SinBmadCalla', () => {
  const { revisar } = require(HOOK);
  const l = lugar();
  const lock = path.join(l.home, '.agents', '.skill-lock.json');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, JSON.stringify({ version: 3, skills: { 'web-design-guidelines': { source: 'vercel-labs/agent-skills' } } }));
  assert.deepStrictEqual(revisar({ home: l.home, cwd: l.repo }), []);
  fs.writeFileSync(lock, JSON.stringify({ version: 3, skills: { bmad: ENTRADA_BMAD, 'bmad-help': ENTRADA_BMAD } }));
  const r = revisar({ home: l.home, cwd: l.repo });
  assert.strictEqual(r.length, 1, JSON.stringify(r));
  assert.match(r[0], /skill-lock\.json/);
  assert.match(r[0], /2 entradas/);
});

test('T5 RegistroIlegible_LoDice', () => {
  const { revisar } = require(HOOK);
  const l = lugar();
  const lock = path.join(l.home, '.agents', '.skill-lock.json');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, '{ roto');
  const r = revisar({ home: l.home, cwd: l.repo });
  assert.strictEqual(r.length, 1, JSON.stringify(r));
  assert.match(r[0], /no pude leer/);
});

test('T6 LasTresJuntas_UnaLineaCadaUna', () => {
  const { revisar } = require(HOOK);
  const l = lugar();
  fs.mkdirSync(path.join(l.repo, '.v6-v7-migration-backup-20261130-1015'));
  fs.mkdirSync(path.join(l.home, '.claude', 'skills', 'bmad'));
  fs.mkdirSync(path.join(l.home, '.agents'), { recursive: true });
  fs.writeFileSync(path.join(l.home, '.agents', '.skill-lock.json'), JSON.stringify({ skills: { bmad: ENTRADA_BMAD } }));
  assert.strictEqual(revisar({ home: l.home, cwd: l.repo }).length, 3);
});

function gancho({ home, cwd, env = {} }) {
  return spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ hook_event_name: 'SessionStart', cwd, session_id: 's' }), encoding: 'utf8', timeout: 30000,
    env: { ...process.env, HOME: home, USERPROFILE: home, TYCON_EVAL_SANDBOX: '', ...env },
  });
}

test('T7 Gancho_ImprimeLosAvisos_YSale0', () => {
  const l = lugar();
  fs.mkdirSync(path.join(l.home, '.claude', 'skills', 'bmad'));
  const r = gancho({ home: l.home, cwd: l.repo });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /BMAD/);
  assert.match(r.stdout, /TYCON_BMAD_NOTICE=0/);
});

test('T8 Gancho_Apagado_Calla', () => {
  const l = lugar();
  fs.mkdirSync(path.join(l.home, '.claude', 'skills', 'bmad'));
  const r = gancho({ home: l.home, cwd: l.repo, env: { TYCON_BMAD_NOTICE: '0' } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
});

test('T9 Gancho_EntradaRota_NoFrena', () => {
  const l = lugar();
  const r = spawnSync(process.execPath, [HOOK], { input: 'no es json', encoding: 'utf8', env: { ...process.env, HOME: l.home, USERPROFILE: l.home } });
  assert.strictEqual(r.status, 0, r.stderr);
});

test('T10 CarpetaRealBmad_EnLasDeCodexYDelInstalador_Avisa', () => {
  // 🔴 rojo si: sólo se mira ~/.claude/skills (vuelta 1 de la revisión doble del #2047)
  const { revisar } = require(HOOK);
  const l = lugar();
  fs.mkdirSync(path.join(l.home, '.codex', 'skills', 'bmad'), { recursive: true });
  fs.mkdirSync(path.join(l.home, '.agents', 'skills', 'bmad-help'), { recursive: true });
  const r = revisar({ home: l.home, cwd: l.repo });
  assert.strictEqual(r.length, 2, JSON.stringify(r));
  assert.ok(r.some((x) => x.includes(path.join('.codex', 'skills')) && x.includes('bmad')), JSON.stringify(r));
  assert.ok(r.some((x) => x.includes(path.join('.agents', 'skills')) && x.includes('bmad-help')), JSON.stringify(r));
});

/** Un arnés de juguete: con la 7 puesta trae skills/bmad/scripts/setup.py, como lo pide bmad-repo-setup.js. */
function arnes(base, { siete }) {
  const h = path.join(base, 'arnes');
  fs.mkdirSync(path.join(h, 'skills', 'bmad', 'scripts'), { recursive: true });
  if (siete) fs.writeFileSync(path.join(h, 'skills', 'bmad', 'scripts', 'setup.py'), '# la 7\n');
  return h;
}

test('T11 RepoConBmadSinPuestaAPunto_ConLaSiete_Avisa', () => {
  // 🔴 rojo si: el arranque no dice que el repo pide su puesta a punto de la 7 (T-498)
  const { revisar } = require(HOOK);
  const l = lugar();
  fs.mkdirSync(path.join(l.repo, '_bmad', 'bmm'), { recursive: true });
  const harness = arnes(l.base, { siete: true });
  const r = revisar({ home: l.home, cwd: path.join(l.repo, 'src'), harness });
  assert.strictEqual(r.length, 1, JSON.stringify(r));
  assert.match(r[0], /puesta a punto de la 7/);
  assert.ok(r[0].includes(`bmad-repo-setup.js" --repo "${l.repo}"`), r[0]);
  assert.match(r[0], /una vez por repo/);
});

test('T12 PuestaAPuntoHecha_OSinLaSiete_OSinBmad_Calla', () => {
  const { revisar } = require(HOOK);
  // la puesta a punto ya está: deja el tema del arnés en _bmad/custom/knowledge
  const hecha = lugar();
  fs.mkdirSync(path.join(hecha.repo, '_bmad', 'custom', 'knowledge'), { recursive: true });
  fs.writeFileSync(path.join(hecha.repo, '_bmad', 'custom', 'knowledge', 'tycon-next-steps.md'), 'tema\n');
  assert.deepStrictEqual(revisar({ home: hecha.home, cwd: hecha.repo, harness: arnes(hecha.base, { siete: true }) }), []);
  // la máquina sigue con la 6
  const seis = lugar();
  fs.mkdirSync(path.join(seis.repo, '_bmad'), { recursive: true });
  assert.deepStrictEqual(revisar({ home: seis.home, cwd: seis.repo, harness: arnes(seis.base, { siete: false }) }), []);
  // un repo que no planifica con BMAD
  const sin = lugar();
  assert.deepStrictEqual(revisar({ home: sin.home, cwd: sin.repo, harness: arnes(sin.base, { siete: true }) }), []);
});
