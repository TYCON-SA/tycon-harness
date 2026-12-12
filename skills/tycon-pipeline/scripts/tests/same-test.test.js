#!/usr/bin/env node
'use strict';
/**
 * same-test.test.js — la decisión «es la misma prueba» cuando cambia el guion de la evidencia en vivo (T-906).
 *
 *   · la anota la coordinadora viva desde su sesión; sin coordinadora viva, el dev desde su terminal; nadie más
 *   · queda en el repo, una por archivo, con su motivo; vale para ese criterio y ese par de guiones
 *   · el comando, desde una sesión que no es la coordinadora, no anota nada
 *
 * Mutaciones que las ponen en rojo: dejar anotar a una sesión cualquiera (T1, T4); comparar los guiones sin mirar el
 * comienzo mínimo (T2); contar una decisión sin motivo (T3); en Windows, no abrir la ventana para el dev o abrirla
 * para una sesión de agente (T5, T-960).
 *
 * Todo corre con una HOME de laboratorio y carpetas temporales; nada toca la casa real.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/same-test.test.js < /dev/null
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const COMANDO = path.join(SCRIPTS, 'same-test.js');
const same = require(path.join(SCRIPTS, 'lib', 'same-test.js'));

const tmp = (t, p) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test('T1 QuienAnota_LaCoordinadoraVivaOSinEllaElDev @fix-T-906', () => {
  assert.deepStrictEqual(same.quienAnota({ sesion: 'coord', coordinadora: 'coord', terminal: false }), { by: 'coordinadora' });
  assert.ok(same.quienAnota({ sesion: 'otra', coordinadora: 'coord', terminal: false }).error, 'otra sesión, con coordinadora viva: no');
  assert.ok(same.quienAnota({ sesion: null, coordinadora: 'coord', terminal: true }).error, 'con coordinadora viva, la anota ella');
  assert.deepStrictEqual(same.quienAnota({ sesion: null, coordinadora: null, terminal: true }), { by: 'dev' });
  assert.ok(same.quienAnota({ sesion: 'agente', coordinadora: null, terminal: false }).error, 'un agente sin terminal: no');
});

test('T2 Decidida_ElCriterioYElParDeGuiones @fix-T-906', () => {
  const lista = [{ story: '9.9', ac: 1, from: 'aaaaaaa', to: 'bbbbbbbbbbbb', reason: 'x' }, { story: '9.9', ac: 2, from: 'none', to: 'cccccccc', reason: 'x' }];
  assert.ok(same.decidida(lista, 1, 'a'.repeat(64), 'b'.repeat(64)), 'por el comienzo de cada guion');
  assert.ok(!same.decidida(lista, 1, 'b'.repeat(64), 'a'.repeat(64)), 'al revés es otro cambio');
  assert.ok(!same.decidida(lista, 3, 'a'.repeat(64), 'b'.repeat(64)), 'otro criterio');
  assert.ok(same.decidida(lista, 2, null, 'c'.repeat(64)), '«none» es sin guion registrado');
  assert.ok(!same.decidida(lista, 2, 'd'.repeat(64), 'c'.repeat(64)), 'un guion no es «none»');
  assert.ok(!same.esGuion('aaa', 'a'.repeat(64)), 'un comienzo de menos de 7 no alcanza');
});

test('T3 Decisiones_DelRepo_SoloLasDeLaHistoriaYConMotivo @fix-T-906', (t) => {
  const repo = tmp(t, 'same-test-repo-');
  const archivo = same.anotar(repo, { story: '9.9', ac: 1, from: 'a'.repeat(12), to: 'b'.repeat(12), reason: '  sólo cambió un comentario ', by: 'dev', ts: '2026-12-12T10:00:00.000Z' });
  assert.ok(archivo.startsWith(path.join(repo, '.tycon', 'same-test')), archivo);
  same.anotar(repo, { story: '9.8', ac: 1, from: 'a'.repeat(12), to: 'b'.repeat(12), reason: 'otra', by: 'dev' });
  fs.writeFileSync(path.join(repo, '.tycon', 'same-test', 'roto.json'), '{');
  fs.writeFileSync(path.join(repo, '.tycon', 'same-test', 'sin-motivo.json'), JSON.stringify({ story: '9.9', ac: 1, from: 'x'.repeat(12), to: 'y'.repeat(12), reason: '  ' }));
  const d = same.decisiones(repo, '9.9');
  assert.deepStrictEqual(d.map((x) => [x.ac, x.from, x.to, x.reason, x.by]), [[1, 'a'.repeat(12), 'b'.repeat(12), 'sólo cambió un comentario', 'dev']]);
  assert.deepStrictEqual(same.decisiones(path.join(repo, 'no-existe'), '9.9'), []);
});

test('T4 Comando_DesdeUnaSesionSinCoordinadora_NoAnota @fix-T-906', (t) => {
  const home = tmp(t, 'same-test-home-');
  const repo = tmp(t, 'same-test-repo-');
  fs.mkdirSync(path.join(repo, '.git'));
  fs.mkdirSync(path.join(repo, 'specs'));
  const story = path.join(repo, 'specs', 'story-9.9.md');
  fs.writeFileSync(story, '---\nstory: "9.9"\ntitle: "x"\n---\n# 9.9\n');
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: 'agente-1', TYCON_PACKS_DEFAULT: 'none' };
  for (const k of Object.keys(env)) if (/^TYCON_(?!PACKS_DEFAULT)/.test(k)) delete env[k];
  const correr = (args) => spawnSync(process.execPath, [COMANDO, story, ...args], { cwd: repo, encoding: 'utf8', env, input: '', timeout: 60000, windowsHide: true });
  const r = correr(['--ac', '1', '--from', 'a'.repeat(12), '--to', 'b'.repeat(12), '--reason', 'x']);
  assert.strictEqual(r.status, 1, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /No se anotó nada/);
  assert.ok(!fs.existsSync(path.join(repo, '.tycon', 'same-test')), 'no escribió nada');
  // el uso: sin motivo, o con un guion corto, sale 2 y lo dice
  const sinMotivo = correr(['--ac', '1', '--from', 'a'.repeat(12), '--to', 'b'.repeat(12)]);
  assert.strictEqual(sinMotivo.status, 2, sinMotivo.stderr);
  assert.match(sinMotivo.stderr, /--reason/);
  const corto = correr(['--ac', '1', '--from', 'abc', '--to', 'b'.repeat(12), '--reason', 'x']);
  assert.strictEqual(corto.status, 2, corto.stderr);
});

test('T5 Comando_EnWindowsSinCoordinadora_ElDevConfirmaEnUnaVentana @fix-T-960', (t) => {
  if (process.platform === 'win32') return;   // en Windows de verdad se abriría: eso lo mide el ensayo de Windows
  // La rama de Windows se ejercita en cualquier sistema con TYCON_WAIVER_PLATFORM=win32. Acá no hay
  // C:\Windows\System32\cmd.exe: que intentó abrir la ventana se ve en que dice que no pudo, y no escribe nada.
  const home = tmp(t, 'same-test-home-');
  const repo = tmp(t, 'same-test-repo-');
  fs.mkdirSync(path.join(repo, '.git'));
  fs.mkdirSync(path.join(repo, 'specs'));
  const story = path.join(repo, 'specs', 'story-9.9.md');
  fs.writeFileSync(story, '---\nstory: "9.9"\ntitle: "x"\n---\n# 9.9\n');
  const base = { ...process.env, HOME: home, USERPROFILE: home, TYCON_PACKS_DEFAULT: 'none' };
  for (const k of Object.keys(base)) if (/^TYCON_(?!PACKS_DEFAULT)/.test(k) || k === 'CLAUDE_CODE_SESSION_ID' || k === 'CODEX_SESSION_ID' || /^(CI|TF_BUILD|GITHUB_ACTIONS)$/.test(k)) delete base[k];
  const correr = (extra) => spawnSync(process.execPath, [COMANDO, story, '--ac', '1', '--from', 'a'.repeat(12), '--to', 'b'.repeat(12), '--reason', 'x'], { cwd: repo, encoding: 'utf8', env: { ...base, TYCON_WAIVER_PLATFORM: 'win32', ...extra }, input: '', timeout: 60000, windowsHide: true });
  // el dev, sin sesión: el comando abre la ventana (acá no puede) y no anota nada
  const dev = correr({});
  assert.strictEqual(dev.status, 1, `${dev.stdout}\n${dev.stderr}`);
  assert.match(dev.stderr, /Abro una ventana nueva/);
  assert.match(dev.stderr, /no pude abrir la ventana/);
  // una sesión de agente no abre la ventana: el no de siempre
  const agente = correr({ CLAUDE_CODE_SESSION_ID: 'agente-1' });
  assert.strictEqual(agente.status, 1, agente.stderr);
  assert.doesNotMatch(agente.stderr, /ventana/);
  // con la marca de la ventana pero la entrada redirigida no es la ventana: no anota
  const marca = correr({ TYCON_WAIVER_IN_WINDOW: '1' });
  assert.strictEqual(marca.status, 1, marca.stderr);
  assert.doesNotMatch(marca.stderr, /Abro una ventana nueva/);
  assert.ok(!fs.existsSync(path.join(repo, '.tycon', 'same-test')), 'no escribió nada');
});
