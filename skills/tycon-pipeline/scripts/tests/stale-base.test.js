#!/usr/bin/env node
'use strict';
// stale-base.test.js — T-545: la base de una ejecución no puede quedar en un main viejo.
//
// El caso del 5/12: una ejecución arrancó en un puesto que estaba sobre un main viejo. La base quedó 5041 commits
// atrás, `marker.js set` no la cambia, y cuando la rama trajo main el portón contó 2577 archivos tocados y corrió 1064
// suites en 103 minutos. Ahora:
//   · `pipeline.js start` mide cuánto está la rama atrás de la principal antes de fijar la base: sin trabajo propio, la
//     trae sola (avance rápido); con trabajo propio, frena y da el comando;
//   · `marker.js reanchor-base` mueve la base de una ejecución ya empezada a la bifurcación real con la principal, sólo
//     hacia adelante, y lo deja anotado en el marcador.
//
// Corre los comandos reales con un HOME temporal, un repo de juguete con su remoto y el id de sesión fijado.
// Correr: node --test skills/tycon-pipeline/scripts/tests/stale-base.test.js < /dev/null

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const SB = require(path.join(SCRIPTS, 'lib', 'stale-base.js'));
const FECHA = '2026-01-01T10:00:00';

/**
 * Un remoto con `main` y un clon en la rama `feat/x` que sale del primer commit. `atras`: cuántos pedidos entran a main
 * después (cada uno es un merge, como en el repo de verdad, con un commit propio adentro).
 */
function mundo(t, { atras = 60, rapido = true } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'stale-base-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.symlinkSync(RAIZ, path.join(home, '.claude', 'agent-skills'));
  fs.symlinkSync(RAIZ, path.join(home, '.claude', 'tycon-harness'));
  const origen = path.join(base, 'origen');
  const repo = path.join(base, 'repo');
  const env = { ...process.env, GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (dir, ...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', dir, ...a], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  fs.mkdirSync(path.join(origen, 'specs'), { recursive: true });
  git(origen, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(origen, 'specs', 'story-9.9-base.md'), [
    '---', 'story: "9.9"', 'title: "base"', 'status: ready-for-dev', 'files_to_modify:', '  - src/propio.js', '---', '# Story 9.9', '',
    '### Tests', '', '| # | Test |', '|---|---|', '| T1 | a |', '',
  ].join('\n'));
  git(origen, 'add', '.');
  git(origen, 'commit', '-qm', 'inicio');
  git(base, 'clone', '-q', origen, repo);
  git(repo, 'switch', '-q', '-c', 'feat/x');
  // `rapido`: pedidos sin archivos, armados directo con commit-tree (lo que importa es cuántos entraron a main)
  const avanzarMain = (n, desde = 0, { rapido = false } = {}) => {
    if (rapido) {
      const arbol = git(origen, 'rev-parse', 'main^{tree}');
      let punta = git(origen, 'rev-parse', 'main');
      for (let i = desde; i < desde + n; i++) {
        const adentro = git(origen, 'commit-tree', arbol, '-p', punta, '-m', `pedido ${i}`);
        punta = git(origen, 'commit-tree', arbol, '-p', punta, '-p', adentro, '-m', `merge pedido ${i}`);
      }
      git(origen, 'update-ref', 'refs/heads/main', punta);
      git(repo, 'fetch', '-q', 'origin');
      return;
    }
    for (let i = desde; i < desde + n; i++) {
      git(origen, 'switch', '-q', '-c', `pedido-${i}`);
      fs.writeFileSync(path.join(origen, `otro-${i}.txt`), `${i}\n`);
      git(origen, 'add', '.');
      git(origen, 'commit', '-qm', `pedido ${i}`);
      git(origen, 'switch', '-q', 'main');
      git(origen, 'merge', '-q', '--no-ff', '-m', `merge pedido ${i}`, `pedido-${i}`);
    }
    git(repo, 'fetch', '-q', 'origin');
  };
  avanzarMain(atras, 0, { rapido });
  const story = path.join(repo, 'specs', 'story-9.9-base.md');
  const sid = 'sesion-base-vieja';
  const correr = (script, args) => spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], {
    encoding: 'utf8', input: '', cwd: repo,
    env: { ...env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_LANE_LLM: '0', TYCON_HOME: '', TYCON_TIME_TRACKING: 'none', TYCON_MUTATION_CHECK: 'off', TYCON_WAIT_NOTICE: '', TYCON_STATUS_COMMENT: '0' },
  });
  const arrancar = () => {
    const r = correr('pipeline.js', ['start', '--story', story, '--repo', repo, '--brief']);
    let j = null;
    try { j = JSON.parse(r.stdout); } catch (_) { j = null; }
    return { r, j };
  };
  const dirEstado = () => [path.join(home, '.tycon', 'state'), path.join(home, '.claude', '.tycon-pipeline')].find((d) => fs.existsSync(path.join(d, 'active')));
  const marcador = () => { const d = dirEstado(); const f = d && path.join(d, 'active', `${sid}.json`); return f && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
  const propio = (nombre) => {
    fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src', nombre), 'module.exports = 1;\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-qm', `propio ${nombre}`);
    return git(repo, 'rev-parse', 'HEAD');
  };
  return { repo, git, avanzarMain, arrancar, correr, marcador, propio, main: () => git(repo, 'rev-parse', 'origin/main') };
}

test('T1 Start_PuestoMuyAtras_SinTrabajoPropio_TraeMainAntesDeFijarLaBase', (t) => {
  const m = mundo(t, { atras: SB.MAX_ATRAS + 10 });
  const { r, j } = m.arrancar();
  assert.ok(j && j.ready !== false, `arranca: ${r.stdout}${r.stderr}`);
  const mk = m.marcador();
  assert.ok(mk, 'escribió el marcador');
  assert.strictEqual(mk.baseSha, m.main(), 'la base es la punta de main, no el main viejo del puesto');
  assert.strictEqual(m.git(m.repo, 'rev-parse', 'HEAD'), m.main(), 'la rama avanzó a main');
  assert.match(JSON.stringify(j), /BASE: la rama estaba \d+ pedidos atrás/, 'lo dice');
});

test('T2 Start_PuestoMuyAtras_ConTrabajoPropio_FrenaSinEscribirElMarcador', (t) => {
  const m = mundo(t, { atras: SB.MAX_ATRAS + 10 });
  const antes = m.propio('propio.js');
  const { r, j } = m.arrancar();
  assert.ok(j && j.ready === false, `frena: ${r.stdout}${r.stderr}`);
  const p = (j.pauses || []).find((x) => x.id === 'PIPE-C1-base-vieja');
  assert.ok(p, JSON.stringify(j.pauses));
  assert.match(p.detail, /pedidos atrás de origin\/HEAD|pedidos atrás de origin\/main/);
  assert.match(p.detail, /git -C ".*" merge origin\//, 'da el comando para traer la principal');
  assert.strictEqual(m.marcador(), null, 'sin marcador: no arrancó con la base vieja');
  assert.strictEqual(m.git(m.repo, 'rev-parse', 'HEAD'), antes, 'no mezcló nada solo');
});

test('T3 Start_PocoAtras_NoTocaLaRama', (t) => {
  const m = mundo(t, { atras: 3 });
  const antes = m.git(m.repo, 'rev-parse', 'HEAD');
  const { r, j } = m.arrancar();
  assert.ok(j && j.ready !== false, `arranca: ${r.stdout}${r.stderr}`);
  assert.strictEqual(m.marcador().baseSha, antes, 'la base es donde está la rama');
  assert.strictEqual(m.git(m.repo, 'rev-parse', 'HEAD'), antes, 'no la movió');
});

test('T4 Reanchor_EjecucionEmpezada_PasaALaBifurcacionConMain', (t) => {
  const m = mundo(t, { atras: 2 });
  const { j } = m.arrancar();
  assert.ok(j && j.ready !== false);
  const vieja = m.marcador().baseSha;
  m.propio('propio.js');
  // main avanza mucho y la rama lo trae: con la base vieja, todo eso contaría como tocado
  m.avanzarMain(30, 100);
  m.git(m.repo, 'merge', '-q', '--no-ff', '-m', 'trae main', 'origin/main');
  assert.ok(m.git(m.repo, 'diff', '--name-only', vieja).split('\n').length > 30, 'con la base vieja, lo de main cuenta');
  const r = m.correr('marker.js', ['reanchor-base']);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  const mk = m.marcador();
  assert.strictEqual(mk.baseSha, m.git(m.repo, 'merge-base', 'HEAD', 'origin/main'));
  // lo tocado: lo propio (y lo que start dejó sin commitear, como el estado de la historia); nada de lo que trajo main
  const tocado = m.git(m.repo, 'diff', '--name-only', mk.baseSha).split('\n');
  assert.ok(tocado.includes('src/propio.js'), tocado.join(', '));
  assert.deepStrictEqual(tocado.filter((f) => /^otro-/.test(f)), [], 'lo de main ya no cuenta como tocado');
  assert.strictEqual(mk.baseReanchored.from, vieja, 'queda anotado de dónde venía');
  assert.strictEqual(mk.baseReanchored.to, mk.baseSha);
  assert.match(r.stdout, /base/i);
  // otra vez: ya está anclada, no cambia nada
  const r2 = m.correr('marker.js', ['reanchor-base']);
  assert.strictEqual(r2.status, 0, r2.stderr);
  assert.strictEqual(m.marcador().baseSha, mk.baseSha);
});

test('T5 Reanchor_NoRetrocede_YSinEjecucionNoHaceNada', (t) => {
  const m = mundo(t, { atras: 2 });
  // sin ejecución: no hay base que mover
  const sin = m.correr('marker.js', ['reanchor-base']);
  assert.strictEqual(sin.status, 1, sin.stderr + sin.stdout);
  m.arrancar();
  // la base de la ejecución está DESPUÉS de la bifurcación (un commit propio): moverla haría contar de más
  const propio = m.propio('propio.js');
  const mk = m.marcador();
  const d = [path.join(path.dirname(m.repo), 'home', '.tycon', 'state'), path.join(path.dirname(m.repo), 'home', '.claude', '.tycon-pipeline')].find((x) => fs.existsSync(path.join(x, 'active')));
  fs.writeFileSync(path.join(d, 'active', 'sesion-base-vieja.json'), JSON.stringify({ ...mk, baseSha: propio }));
  const r = m.correr('marker.js', ['reanchor-base']);
  assert.strictEqual(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /no la dejo/);
  assert.strictEqual(m.marcador().baseSha, propio, 'la base no cambió');
});

test('T6 AlArrancar_SinRamaPrincipal_NoMedido', (t) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'stale-base-sola-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  execFileSync('git', ['-C', d, 'init', '-q', '-b', 'feat/y'], { stdio: 'ignore' });
  execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x'], { stdio: 'ignore' });
  const r = SB.alArrancar(d);
  assert.strictEqual(r.accion, 'unmeasured');
  assert.match(r.texto, /no medí/);
});
