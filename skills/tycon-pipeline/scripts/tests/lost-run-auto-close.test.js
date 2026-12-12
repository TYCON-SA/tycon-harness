#!/usr/bin/env node
'use strict';
// lost-run-auto-close.test.js — una ejecución perdida que nadie tocó en 7 días se cierra sola, con una nota (T-950).
//
// Una ejecución perdida (le falta su marcador, su apertura o la copia de la apertura: lib/open-runs.js `perdida`) no la
// poda la limpieza de 24 h: sale con la firma `lost-run`. Si nadie la mira, queda abierta para siempre. La decisión del
// dueño (11/12): se cierra sola tras días sin actividad, con una nota. Con 7 días, el plazo de la limpieza de las fotos y
// las copias.
//
// Lo que fija:
//   - la de otra sesión, quieta y vista perdida hace 10 días, se cierra como «perdida», con la nota en su carpeta; con su
//     marcador, el marcador queda guardado para restaurarla; con la carpeta borrada, se cierra igual;
//   - los 7 días cuentan también desde que la barrida la vio perdida: la primera vez sólo la anota;
//   - no se cierran: la quieta 3 días, la de la sesión que corre el comando (también la pedida con --for-session), la de
//     una sesión viva, la dejada a propósito, la que espera turno, la que espera guardar, la firmada después del corte;
//   - lo que no se puede leer cuenta como actividad: un marcador sin hora o ilegible, la hora de la apertura ilegible, una
//     carpeta que no se lee, un enlace adentro, el disco del repo que no está;
//   - lo tocado cuenta: un último toque del marcador reciente, o un archivo reciente adentro de la carpeta;
//   - la barrida corre a lo sumo una vez por día, y un sello con hora futura no la apaga.
//
// Corre `marker.js list-all` de verdad, que poda, en una HOME de juguete.
//
// Correr: node --test skills/tycon-pipeline/scripts/tests/lost-run-auto-close.test.js < /dev/null

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const MARKER = path.join(SCRIPTS, 'marker.js');
const DIA = 24 * 3600 * 1000;
const SIN_POSIX = process.platform === 'win32' || (process.getuid && process.getuid() === 0);

// stable-data: las horas son relativas al reloj real, porque el cierre mide contra «ahora»
const haceDias = (d) => new Date(Date.now() - d * DIA);

function laboratorio() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'lost-auto-close-'));
  const home = path.join(base, 'home');
  const repo = path.join(base, 'repo');
  const estado = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'specs', 'story-9.9.md'), '---\nstory: "9.9"\nstatus: in-progress\n---\n# Story 9.9\n');
  return { base, home, repo, estado };
}

/** Deja la carpeta y lo que tiene adentro quietos `dias` días (borrar o crear un archivo toca la fecha de su carpeta). */
function quieta(runDir, dias) {
  const t = haceDias(dias).getTime() / 1000;
  const pend = [runDir];
  while (pend.length) {
    const d = pend.pop();
    for (const n of fs.readdirSync(d)) {
      const h = path.join(d, n);
      if (fs.lstatSync(h).isDirectory()) pend.push(h);
      // el enlace con su propia fecha vieja: lo que lo protege es que no se mira lo de detrás, no su fecha
      if (fs.lstatSync(h).isSymbolicLink()) fs.lutimesSync(h, t, t); else fs.utimesSync(h, t, t);
    }
  }
  fs.utimesSync(runDir, t, t);
}

/**
 * Una ejecución abierta de `sid`, arrancada y tocada por última vez hace `dias` días, sin su marcador. Con `vista`, la
 * barrida ya la vio perdida hace `vista` días.
 */
function abiertaHace(L, sid, dias, { vista = dias, ts: tsDado } = {}) {
  const runDir = path.join(L.repo, '.advisors', 'pipeline-runs', `9.9-${sid}`);
  fs.mkdirSync(runDir, { recursive: true });
  const ts = tsDado || haceDias(dias).toISOString();
  const apertura = { sesion: sid, story: '9.9', storyPath: path.join(L.repo, 'specs', 'story-9.9.md'), repo: L.repo, runDir, ts };
  fs.writeFileSync(path.join(runDir, 'run-open.json'), JSON.stringify(apertura, null, 2));
  fs.writeFileSync(path.join(runDir, 'step-01-start.md'), '# arranque\n');
  fs.appendFileSync(path.join(L.estado, 'gates.log'), `${JSON.stringify({ ts, sessionId: sid, name: 'run-open', ...apertura })}\n`);
  if (vista !== null) {
    fs.mkdirSync(path.join(L.estado, 'lost-seen'), { recursive: true });
    fs.writeFileSync(path.join(L.estado, 'lost-seen', `${sid}.json`), JSON.stringify({ sesion: sid, apertura: ts, vista: haceDias(vista).toISOString() }));
  }
  quieta(runDir, dias);
  return { runDir, ts };
}

/** Con marcador: la ejecución está perdida porque le falta la copia de la apertura. */
function conMarcador(L, sid, dias, campos, contenido) {
  const a = abiertaHace(L, sid, dias);
  fs.unlinkSync(path.join(a.runDir, 'run-open.json'));
  quieta(a.runDir, dias);
  fs.writeFileSync(path.join(L.estado, 'active', `${sid}.json`), contenido !== undefined ? contenido : JSON.stringify({
    storyId: '9.9', storyPath: path.join(L.repo, 'specs', 'story-9.9.md'), repoPath: L.repo, sessionId: sid, stepsPending: [5],
    startedAt: a.ts, lastTouch: haceDias(dias).toISOString(), ...campos,
  }, null, 2));
  return a;
}

function listar(L, sid, args = []) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^TYCON_|^CODEX_SESSION_ID$|^CLAUDE_CODE_SESSION_ID$/.test(k)) delete env[k];
  Object.assign(env, { HOME: L.home, USERPROFILE: L.home, TMPDIR: L.base, TYCON_GUIDES_DIR: RAIZ, TYCON_TIME_TRACKING: 'none' });
  if (sid) env.CLAUDE_CODE_SESSION_ID = sid;
  return spawnSync(process.execPath, [MARKER, 'list-all', ...args], { cwd: L.repo, encoding: 'utf8', timeout: 60000, env });
}

/** El último evento de la sesión en el registro. */
function ultimo(L, sid) {
  const lineas = fs.readFileSync(path.join(L.estado, 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return lineas.filter((e) => e.sesion === sid).pop();
}

/** Corre la barrida desde otra sesión y dice si la ejecución de `sid` sigue abierta. */
function sigueAbierta(L, sid) {
  const r = listar(L, 'la-que-mira');
  assert.strictEqual(r.status, 0, r.stderr);
  return ultimo(L, sid).name === 'run-open';
}

// ── se cierra ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('T-950: la ejecución perdida de otra sesión, quieta y vista perdida hace 10 días, se cierra sola con una nota', () => {
  const L = laboratorio();
  const { runDir } = abiertaHace(L, 'vieja-10', 10);
  assert.strictEqual(sigueAbierta(L, 'vieja-10'), false, 'la ejecución perdida sigue abierta');
  const e = ultimo(L, 'vieja-10');
  assert.strictEqual(e.estado, 'perdida');
  assert.strictEqual(e.via, 'automatica');
  assert.strictEqual(e.sessionId, 'la-que-mira', 'el cierre no dice qué sesión lo hizo');
  assert.match(String(e.motivo), /se cerró sola: 7 días sin actividad/);
  const nota = path.join(runDir, 'cerrada-sola.md');
  assert.ok(fs.existsSync(nota), 'falta la nota del cierre solo en la carpeta de la ejecución');
  assert.match(fs.readFileSync(nota, 'utf8'), /9\.9/);
  assert.ok(!fs.existsSync(path.join(L.estado, 'lost-seen', 'vieja-10.json')), 'quedó la nota de vista perdida de una ejecución cerrada');
});

test('T-950: con el marcador, se cierra y el marcador queda guardado para restaurarla', () => {
  const L = laboratorio();
  conMarcador(L, 'con-marcador', 10, {});
  assert.strictEqual(sigueAbierta(L, 'con-marcador'), false);
  assert.ok(!fs.existsSync(path.join(L.estado, 'active', 'con-marcador.json')), 'el marcador de la cerrada sigue activo');
  assert.ok(fs.existsSync(path.join(L.estado, 'pruned', 'con-marcador.json')), 'el marcador no quedó guardado para restaurarla');
});

test('T-950: con la carpeta de la ejecución borrada y el repo en su lugar, se cierra igual', () => {
  const L = laboratorio();
  const { runDir } = abiertaHace(L, 'sin-carpeta', 10);
  fs.rmSync(runDir, { recursive: true, force: true });
  assert.strictEqual(sigueAbierta(L, 'sin-carpeta'), false);
});

// ── los días cuentan desde que se la vio perdida ──────────────────────────────────────────────────────────────────────

test('T-950: la primera vez que la barrida la ve perdida, sólo lo anota: no la cierra aunque esté quieta 10 días', () => {
  const L = laboratorio();
  abiertaHace(L, 'recien-vista', 10, { vista: null });
  assert.strictEqual(sigueAbierta(L, 'recien-vista'), true, 'se cerró una ejecución que nadie había visto perdida');
  const n = JSON.parse(fs.readFileSync(path.join(L.estado, 'lost-seen', 'recien-vista.json'), 'utf8'));
  assert.ok(Date.now() - Date.parse(n.vista) < DIA, 'no anotó desde cuándo la ve perdida');
});

test('T-950: vista perdida hace 3 días, aunque quieta 10, no se cierra', () => {
  const L = laboratorio();
  abiertaHace(L, 'vista-3', 10, { vista: 3 });
  assert.strictEqual(sigueAbierta(L, 'vista-3'), true);
});

// ── no se cierra ──────────────────────────────────────────────────────────────────────────────────────────────────────

test('T-950: la quieta 3 días no se cierra', () => {
  const L = laboratorio();
  abiertaHace(L, 'vieja-3', 3, { vista: 10 });
  assert.strictEqual(sigueAbierta(L, 'vieja-3'), true);
});

test('T-950: la ejecución de la sesión que corre el comando nunca se toca, aunque esté perdida y quieta 10 días', () => {
  const L = laboratorio();
  const { runDir } = abiertaHace(L, 'la-propia', 10);
  const r = listar(L, 'la-propia');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(ultimo(L, 'la-propia').name, 'run-open', 'se cerró la ejecución de la sesión que corría el comando');
  assert.ok(!fs.existsSync(path.join(runDir, 'cerrada-sola.md')));
});

test('T-950: la de la sesión pedida con --for-session desde la terminal tampoco se toca', () => {
  const L = laboratorio();
  abiertaHace(L, 'la-pedida', 10);
  const r = listar(L, null, ['--terminal', '--for-session', 'la-pedida']);
  assert.strictEqual(ultimo(L, 'la-pedida').name, 'run-open', `se cerró la ejecución de la sesión pedida: ${r.stderr}`);
});

test('T-950: la de una sesión viva no se cierra', () => {
  const L = laboratorio();
  abiertaHace(L, 'viva', 10);
  // la sesión viva: su registro de sesión nombra un proceso que existe (el de esta prueba)
  fs.mkdirSync(path.join(L.home, '.claude', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(L.home, '.claude', 'sessions', `${process.pid}.json`), JSON.stringify({ sessionId: 'viva', pid: process.pid }));
  assert.strictEqual(sigueAbierta(L, 'viva'), true);
});

test('T-950: la dejada a propósito no se cierra', () => {
  const L = laboratorio();
  abiertaHace(L, 'dejada', 10);
  fs.mkdirSync(path.join(L.estado, 'parked'), { recursive: true });
  fs.writeFileSync(path.join(L.estado, 'parked', 'dejada.json'), JSON.stringify({ story: '9.9', kind: 'pausa', until: haceDias(-5).toISOString(), at: new Date().toISOString(), by: 'persona' }));
  assert.strictEqual(sigueAbierta(L, 'dejada'), true);
});

test('T-950: la que espera su turno no se cierra', () => {
  const L = laboratorio();
  abiertaHace(L, 'en-espera', 10);
  fs.mkdirSync(path.join(L.estado, 'doing'), { recursive: true });
  fs.writeFileSync(path.join(L.estado, 'doing', 'en-espera.json'), JSON.stringify({ waitingFor: 'turno de CI', waitingSince: new Date().toISOString(), at: new Date().toISOString() }));
  assert.strictEqual(sigueAbierta(L, 'en-espera'), true);
});

test('T-950: la terminada que espera guardar no se cierra', () => {
  const L = laboratorio();
  // sin pasos pendientes y con un repo que no se puede leer como git: espera guardar (lo que no se sabe, protege)
  conMarcador(L, 'por-guardar', 10, { stepsPending: [] });
  assert.strictEqual(sigueAbierta(L, 'por-guardar'), true);
});

test('T-950: la que el dueño firmó después del corte no se cierra', () => {
  const L = laboratorio();
  abiertaHace(L, 'firmada', 10);
  fs.writeFileSync(path.join(L.estado, 'signatures.jsonl'), `${JSON.stringify({ ts: haceDias(2).toISOString(), target: 'firmada', signature: 'lost-run' })}\n`);
  assert.strictEqual(sigueAbierta(L, 'firmada'), true);
});

// ── lo que no se puede leer cuenta como actividad ─────────────────────────────────────────────────────────────────────

test('T-950: un marcador sin la hora de su último toque cuenta como activo', () => {
  const L = laboratorio();
  conMarcador(L, 'sin-hora', 10, { lastTouch: undefined });
  assert.strictEqual(sigueAbierta(L, 'sin-hora'), true);
});

test('T-950: un marcador ilegible cuenta como activo', () => {
  const L = laboratorio();
  conMarcador(L, 'ilegible', 10, {}, '{ no es json');
  assert.strictEqual(sigueAbierta(L, 'ilegible'), true);
});

test('T-950: la hora de la apertura ilegible cuenta como activa', () => {
  const L = laboratorio();
  abiertaHace(L, 'hora-rara', 10, { ts: 'ayer a la tarde' });
  assert.strictEqual(sigueAbierta(L, 'hora-rara'), true);
});

test('T-950: una carpeta de la ejecución que no se puede leer cuenta como activa', { skip: SIN_POSIX }, () => {
  const L = laboratorio();
  const { runDir } = abiertaHace(L, 'carpeta-cerrada', 10);
  const sub = path.join(runDir, 'evidencia');
  fs.mkdirSync(sub);
  quieta(runDir, 10);
  fs.chmodSync(sub, 0o000);
  try {
    assert.strictEqual(sigueAbierta(L, 'carpeta-cerrada'), true);
  } finally { fs.chmodSync(sub, 0o700); }
});

test('T-950: un enlace adentro de la carpeta cuenta como activo: lo de detrás no se mira', { skip: process.platform === 'win32' }, () => {
  const L = laboratorio();
  const { runDir } = abiertaHace(L, 'con-enlace', 10);
  const afuera = path.join(L.base, 'afuera');
  fs.mkdirSync(afuera);
  fs.writeFileSync(path.join(afuera, 'hoy.md'), 'de hoy\n');
  fs.symlinkSync(afuera, path.join(runDir, 'enlace'));
  quieta(runDir, 10);
  assert.strictEqual(sigueAbierta(L, 'con-enlace'), true);
});

test('T-950: con la carpeta y el disco del repo ausentes, no se sabe: no se cierra', () => {
  const L = laboratorio();
  const sid = 'disco-ausente';
  const repo = path.join(L.base, 'disco-que-no-esta', 'repo');
  const runDir = path.join(repo, '.advisors', 'pipeline-runs', `9.9-${sid}`);
  const ts = haceDias(10).toISOString();
  fs.appendFileSync(path.join(L.estado, 'gates.log'), `${JSON.stringify({ ts, sessionId: sid, name: 'run-open', sesion: sid, story: '9.9', repo, runDir })}\n`);
  fs.mkdirSync(path.join(L.estado, 'lost-seen'), { recursive: true });
  fs.writeFileSync(path.join(L.estado, 'lost-seen', `${sid}.json`), JSON.stringify({ sesion: sid, apertura: ts, vista: haceDias(10).toISOString() }));
  assert.strictEqual(sigueAbierta(L, sid), true);
});

// ── lo tocado cuenta ──────────────────────────────────────────────────────────────────────────────────────────────────

test('T-950: un último toque reciente del marcador la mantiene abierta', () => {
  const L = laboratorio();
  conMarcador(L, 'tocada-ayer', 10, { lastTouch: haceDias(1).toISOString() });
  assert.strictEqual(sigueAbierta(L, 'tocada-ayer'), true);
});

test('T-950: un archivo reciente adentro de la carpeta la mantiene abierta', () => {
  const L = laboratorio();
  const { runDir } = abiertaHace(L, 'archivo-nuevo', 10);
  fs.mkdirSync(path.join(runDir, 'evidencia'));
  quieta(runDir, 10);
  fs.writeFileSync(path.join(runDir, 'evidencia', 'hoy.md'), 'de hoy\n');
  const t = haceDias(10).getTime() / 1000;
  fs.utimesSync(path.join(runDir, 'evidencia'), t, t);
  assert.strictEqual(sigueAbierta(L, 'archivo-nuevo'), true);
});

// ── el sello ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('T-950: la barrida corre a lo sumo una vez por día', () => {
  const L = laboratorio();
  abiertaHace(L, 'primera', 10);
  assert.strictEqual(sigueAbierta(L, 'primera'), false);
  abiertaHace(L, 'segunda', 10);
  assert.strictEqual(sigueAbierta(L, 'segunda'), true, 'la segunda barrida del mismo día cerró otra');
});

test('T-950: un sello con hora futura no apaga la barrida', () => {
  const L = laboratorio();
  abiertaHace(L, 'tras-sello-futuro', 10);
  fs.writeFileSync(path.join(L.estado, 'lost-run-auto-close.stamp'), String(Date.now() + 30 * DIA));
  assert.strictEqual(sigueAbierta(L, 'tras-sello-futuro'), false);
});

// ── la nota de «vista perdida» ────────────────────────────────────────────────────────────────────────────────────────

const notaDe = (L, sid) => path.join(L.estado, 'lost-seen', `${sid}.json`);
const leerNota = (L, sid) => JSON.parse(fs.readFileSync(notaDe(L, sid), 'utf8'));

test('T-950: una nota de otra apertura no vale: se vuelve a anotar y no se cierra', () => {
  const L = laboratorio();
  abiertaHace(L, 'otra-apertura', 10);
  fs.writeFileSync(notaDe(L, 'otra-apertura'), JSON.stringify({ sesion: 'otra-apertura', apertura: haceDias(30).toISOString(), vista: haceDias(30).toISOString() }));
  assert.strictEqual(sigueAbierta(L, 'otra-apertura'), true);
  assert.ok(Date.now() - Date.parse(leerNota(L, 'otra-apertura').vista) < DIA, 'la nota de otra apertura no se volvió a anotar');
});

test('T-950: una nota con hora futura no vale: no se cierra', () => {
  const L = laboratorio();
  const { ts } = abiertaHace(L, 'nota-futura', 10);
  fs.writeFileSync(notaDe(L, 'nota-futura'), JSON.stringify({ sesion: 'nota-futura', apertura: ts, vista: haceDias(-5).toISOString() }));
  assert.strictEqual(sigueAbierta(L, 'nota-futura'), true);
});

test('T-950: sin poder anotar desde cuándo está perdida, no se cierra y lo dice', () => {
  const L = laboratorio();
  abiertaHace(L, 'sin-nota', 10, { vista: null });
  fs.writeFileSync(path.join(L.estado, 'lost-seen'), 'un archivo donde va la carpeta de las notas\n');
  const r = listar(L, 'la-que-mira');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(ultimo(L, 'sin-nota').name, 'run-open');
  assert.match(r.stderr, /no pude anotar desde cuándo está perdida/);
});

test('T-950: la nota se va cuando la ejecución deja de estar perdida, y la de una cerrada o ilegible también', () => {
  const L = laboratorio();
  const { ts } = abiertaHace(L, 'repuesta', 10);
  // repuesta: su marcador volvió (con su copia en su lugar, ya no está perdida)
  fs.writeFileSync(path.join(L.estado, 'active', 'repuesta.json'), JSON.stringify({
    storyId: '9.9', storyPath: path.join(L.repo, 'specs', 'story-9.9.md'), repoPath: L.repo, sessionId: 'repuesta', stepsPending: [5],
    startedAt: ts, lastTouch: new Date().toISOString() }));
  fs.writeFileSync(notaDe(L, 'ya-cerrada'), JSON.stringify({ sesion: 'ya-cerrada', apertura: ts, vista: ts }));
  fs.writeFileSync(notaDe(L, 'basura'), '{ no es json');
  const r = listar(L, 'la-que-mira');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(ultimo(L, 'repuesta').name, 'run-open');
  assert.ok(!fs.existsSync(notaDe(L, 'repuesta')), 'quedó la nota de una ejecución que ya no está perdida');
  assert.ok(!fs.existsSync(notaDe(L, 'ya-cerrada')), 'quedó la nota de una sesión sin ejecución abierta');
  assert.ok(!fs.existsSync(notaDe(L, 'basura')), 'quedó una nota ilegible');
});

test('T-950: la nota de la sesión que corre el comando se va: su reloj vuelve a empezar', () => {
  const L = laboratorio();
  abiertaHace(L, 'propia-con-nota', 10);
  const r = listar(L, 'propia-con-nota');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(notaDe(L, 'propia-con-nota')), 'la sesión viva conserva su nota vieja de perdida');
});

// ── más casos que no se cierran ───────────────────────────────────────────────────────────────────────────────────────

test('T-950: si no se sabe si la sesión vive (un registro de sesión ilegible), no se cierra y lo dice', () => {
  const L = laboratorio();
  abiertaHace(L, 'quien-sabe', 10);
  fs.mkdirSync(path.join(L.home, '.claude', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(L.home, '.claude', 'sessions', '99999.json'), '{ a medio escribir');
  const r = listar(L, 'la-que-mira');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(ultimo(L, 'quien-sabe').name, 'run-open');
  assert.match(r.stderr, /no sé si la sesión quien-sabe vive/);
});

test('T-950: perdida por una copia suelta de otra carpeta, con su ejecución vigente entera, no se cierra', () => {
  const L = laboratorio();
  const { ts } = abiertaHace(L, 'copia-suelta', 10);
  fs.writeFileSync(path.join(L.estado, 'active', 'copia-suelta.json'), JSON.stringify({
    storyId: '9.9', storyPath: path.join(L.repo, 'specs', 'story-9.9.md'), repoPath: L.repo, sessionId: 'copia-suelta', stepsPending: [5],
    startedAt: ts, lastTouch: haceDias(10).toISOString() }));
  const suelta = path.join(L.repo, '.advisors', 'pipeline-runs', '9.9-suelta');
  fs.mkdirSync(suelta);
  fs.writeFileSync(path.join(suelta, 'run-open.json'), JSON.stringify({ sesion: 'copia-suelta', story: '9.9', repo: L.repo, runDir: suelta, ts: haceDias(20).toISOString() }));
  quieta(suelta, 10);
  quieta(path.join(L.repo, '.advisors', 'pipeline-runs', '9.9-copia-suelta'), 10);
  assert.strictEqual(sigueAbierta(L, 'copia-suelta'), true);
});

test('T-950: sin la carpeta de los marcadores, la lista igual barre', () => {
  const L = laboratorio();
  abiertaHace(L, 'sin-active', 10);
  fs.rmSync(path.join(L.estado, 'active'), { recursive: true, force: true });
  assert.strictEqual(sigueAbierta(L, 'sin-active'), false);
});

test('T-950: los comandos que cierran o rearman una perdida no barren', () => {
  for (const [comando, barre] of [['restore', false], ['clear-session', false], ['adopt-session', false], ['list-all', true]]) {
    const L = laboratorio();
    abiertaHace(L, 'vieja', 10);
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (/^TYCON_|^CODEX_SESSION_ID$|^CLAUDE_CODE_SESSION_ID$/.test(k)) delete env[k];
    Object.assign(env, { HOME: L.home, USERPROFILE: L.home, TMPDIR: L.base, TYCON_GUIDES_DIR: RAIZ, CLAUDE_CODE_SESSION_ID: 'la-que-mira' });
    // la poda como la corre ese comando: el subcomando en el lugar del argumento, como lo ve marker.js
    const r = spawnSync(process.execPath, ['-e', `process.argv[2] = ${JSON.stringify(comando)}; require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'marker-shared.js'))}).pruneStale();`],
      { cwd: L.repo, encoding: 'utf8', timeout: 60000, env });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(ultimo(L, 'vieja').name === 'run-close', barre, `${comando}: ${barre ? 'no barrió' : 'barrió'}`);
  }
});
