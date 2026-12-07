#!/usr/bin/env node
'use strict';
/**
 * hunter-lab.test.js — el laboratorio de los cazadores del pase adversarial (hunter-lab.js).
 *
 * QUÉ CUIDA: (1) que un cazador arme su repo de prueba, guarde cambios y corra pruebas sin escribir un `git commit` que
 * los frenos de la sesión toman como uno sobre el repo de la sesión (el freno del commit, el del camino corto, el de las
 * otras sesiones): así una lente no queda sin medir por el laboratorio; (2) que la herramienta no sea un hueco: sólo
 * opera sobre un laboratorio que ella armó; (3) que el conteo de pruebas salga de la salida entera, guardada en la
 * carpeta de la prueba, y no de lo que deja ver un `| tail` del cazador; (4) las formas de Windows.
 *
 * Nunca toca la casa real ni un repo de verdad: los laboratorios van a una raíz temporal propia de cada prueba.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/hunter-lab.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const LAB_JS = path.join(SCRIPTS, 'hunter-lab.js');
const lab = require(LAB_JS);

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
// los commits de las pruebas con fecha fija y sin el mantenimiento automático de git
const ENV_FIJO = { ...process.env, GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
const gitOut = (dir, ...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-C', dir, ...a], { encoding: 'utf8', env: ENV_FIJO }).trim();

/** Una raíz de laboratorios propia y una carpeta de origen con una prueba de node. */
function corral() {
  const root = tmp('hunter-lab-root-');
  const src = tmp('hunter-lab-src-');
  fs.writeFileSync(path.join(src, 'a.test.js'), "const t=require('node:test');t.test('a',()=>{});t.test('b',()=>{});t.test('c',()=>{});\n");
  fs.mkdirSync(path.join(src, 'node_modules'));
  fs.writeFileSync(path.join(src, 'node_modules', 'x.js'), '1\n');
  return { root, src, ctx: { root } };
}

// T1 New_ArmaUnRepoPropioConSuBase
// 🔴 Falla con: un laboratorio sin su git propio, o que arrastra node_modules al commit.
test('T1 New_ArmaUnRepoPropioConSuBase — repo, casa, marca y un commit «base» sin node_modules', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  assert.ok(!r.error, r.error);
  assert.ok(fs.existsSync(path.join(r.repo, 'a.test.js')));
  assert.ok(fs.existsSync(r.casa));
  assert.ok(fs.existsSync(path.join(r.lab, lab.MARCA)));
  assert.equal(gitOut(r.repo, 'log', '--format=%s'), 'base');
  assert.equal(gitOut(r.repo, 'ls-files'), 'a.test.js');
  assert.equal(gitOut(r.repo, 'remote'), '');
});

// T2 Commit_GuardaSinGanchosNiIdentidadDeLaPersona
// 🔴 Falla con: un commit que corre los ganchos de la persona o que necesita su identidad.
test('T2 Commit_GuardaSinGanchosNiIdentidadDeLaPersona — un gancho que frena no corre', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  // un gancho que frena todo, como el de un repo con controles: el laboratorio no lo corre
  const ganchos = path.join(r.repo, '.git', 'hooks');
  fs.writeFileSync(path.join(ganchos, 'pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  fs.appendFileSync(path.join(r.repo, 'a.test.js'), '// cambio\n');
  const c = lab.commitear(path.join(r.repo, 'a.test.js'), 'cambio', ctx);
  assert.ok(!c.error, c.error);
  assert.match(c.commit, /^[0-9a-f]{40}$/);
  assert.equal(gitOut(r.repo, 'log', '-1', '--format=%s|%ae'), 'cambio|laboratorio@tycon-lab.invalid');
});

// T3 NoEsUnHueco_SoloLaboratoriosPropios
// 🔴 Falla con: la herramienta commiteando en un repo de verdad, en una carpeta suelta de la temporal, en un
// laboratorio sin marca o con un remoto agregado.
test('T3 NoEsUnHueco_SoloLaboratoriosPropios — un repo, una carpeta suelta, sin marca o con remoto: salida 2', () => {
  const { root, src, ctx } = corral();
  const repoReal = tmp('hunter-lab-real-');
  execFileSync('git', ['init', '-q', repoReal]);
  const suelta = path.join(root, 'probe.abc');
  fs.mkdirSync(suelta);
  const sinMarca = path.join(root, 'tycon-lab.falso');
  fs.mkdirSync(path.join(sinMarca, 'repo'), { recursive: true });
  execFileSync('git', ['init', '-q', path.join(sinMarca, 'repo')]);
  const conRemoto = lab.nuevo({ from: src }, ctx);
  gitOut(conRemoto.repo, 'remote', 'add', 'origin', repoReal);
  // un laboratorio cuyo repo/ no es la raíz de su git (lo borraron y queda el de afuera)
  const sinGit = lab.nuevo({ from: src }, ctx);
  fs.rmSync(path.join(sinGit.repo, '.git'), { recursive: true, force: true });
  for (const [p, re] of [[repoReal, /no está en un laboratorio/], [suelta, /no está en un laboratorio/], [sinMarca, /no tiene la marca/],
    [conRemoto.lab, /tiene un remoto/], [sinGit.lab, /no es la raíz de su propio repo/], [path.join(root, 'no-existe'), /no existe/]]) {
    const c = lab.commitear(p, 'x', ctx);
    assert.match(String(c.error), re, p);
  }
  assert.equal(gitOut(repoReal, 'rev-list', '--all', '--count'), '0');
});

// T4 Test_ElConteoSaleDeLaSalidaEntera
// 🔴 Falla con: el conteo leído de lo que imprime la consola (un `| tail` del cazador lo recortaba y la lente quedaba
// sin medir).
test('T4 Test_ElConteoSaleDeLaSalidaEntera — archivo con el conteo y la salida, aunque la consola se filtre', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  const out = tmp('hunter-lab-probe-');
  const t = lab.probar(r.lab, { out, comando: [process.execPath, '--test', 'a.test.js'] }, ctx);
  assert.ok(!t.error, t.error);
  assert.equal(t.codigo, 0);
  assert.equal(t.pruebas, 3);
  assert.deepEqual(lab.conteoGuardado(out), { pruebas: 3, codigo: 0, cortado: false, comando: `${process.execPath} --test a.test.js` });
  assert.match(fs.readFileSync(path.join(out, lab.SALIDA), 'utf8'), /tests 3/);
  // la casa del comando es la del laboratorio, nunca la real
  const casa = lab.probar(r.lab, { out, comando: [process.execPath, '-e', 'console.log(process.env.HOME)'] }, ctx);
  assert.equal(casa.salida.trim(), r.casa);
});

// T5 Cli_LaUltimaLineaDiceElConteo
// 🔴 Falla con: un `| tail -1` que deja al cazador sin saber cuántas pruebas corrieron; o un 0 «sin pruebas» que sale 0.
test('T5 Cli_LaUltimaLineaDiceElConteo — y «sin pruebas» se cuenta como 0', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  const out = tmp('hunter-lab-probe-');
  // la raíz de la prueba no es la de la máquina: se llama con el módulo, como lo hace la línea de comandos
  const cli = (args) => spawnSync(process.execPath, ['-e', `
    const l = require(${JSON.stringify(LAB_JS)});
    const r = l.probar(${JSON.stringify(r.lab)}, { out: ${JSON.stringify(out)}, comando: ${JSON.stringify(args)} }, { root: ${JSON.stringify(ctx.root)} });
    console.log(r.pruebas);`], { encoding: 'utf8' });
  assert.equal(cli([process.execPath, '--test', 'a.test.js']).stdout.trim().split('\n').pop(), '3');
  // un corredor que no corrió ninguna: «sin pruebas», no un verde
  const cero = lab.probar(r.lab, { out, comando: [process.execPath, '-e', "console.log('ℹ tests 0')"] }, ctx);
  assert.equal(cero.pruebas, 0);
  // la línea de comandos sobre la raíz real de la máquina: uso y laboratorio ajeno salen 2
  const uso = spawnSync(process.execPath, [LAB_JS, 'commit'], { encoding: 'utf8' });
  assert.equal(uso.status, 2);
  // stable-data: el laboratorio de otra raíz se rechaza antes de crear un commit; no hay fecha que fijar
  const ajeno = spawnSync(process.execPath, [LAB_JS, 'commit', r.lab, '-m', 'x'], { encoding: 'utf8' });
  assert.equal(ajeno.status, 2, 'un laboratorio de otra raíz no es de esta máquina');
});

// T6 Test_CortaAntesQueLaHerramientaYGuarda
// 🔴 Falla con: un cazador cortado a los 120 s por la herramienta, sin nada guardado.
test('T6 Test_CortaAntesQueLaHerramientaYGuarda — salida 124 con la evidencia escrita', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  const out = tmp('hunter-lab-probe-');
  const t = lab.probar(r.lab, { out, timeoutS: 1, comando: [process.execPath, '-e', "console.log('empezó'); setTimeout(()=>{}, 5000)"] }, ctx);
  assert.equal(t.codigo, 124);
  assert.equal(t.cortado, true);
  assert.equal(lab.conteoGuardado(out).cortado, true);
});

// T7 Test_NoSaleDelLaboratorio
// 🔴 Falla con: un --cwd que corre el comando en otra carpeta (el repo de la sesión).
test('T7 Test_NoSaleDelLaboratorio — --cwd fuera del laboratorio se rechaza', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  const t = lab.probar(r.lab, { out: tmp('hunter-lab-probe-'), cwd: '../../..', comando: ['true'] }, ctx);
  assert.match(String(t.error), /fuera del laboratorio/);
});

// T8 New_DesdeUnCommitSinTocarElRepo
// 🔴 Falla con: el árbol de un commit armado con el índice del repo de origen (lo cambiaría).
test('T8 New_DesdeUnCommitSinTocarElRepo — el índice y el árbol del origen quedan igual', () => {
  const { ctx } = corral();
  const origen = tmp('hunter-lab-origen-');
  execFileSync('git', ['init', '-q', origen]);
  fs.writeFileSync(path.join(origen, 'v.txt'), 'uno\n');
  execFileSync('git', ['-C', origen, '-c', 'user.name=x', '-c', 'user.email=x@x', 'add', '-A']);
  execFileSync('git', ['-C', origen, '-c', 'user.name=x', '-c', 'user.email=x@x', '-c', 'core.hooksPath=/dev/null', '-c', 'maintenance.auto=false', 'commit', '-qm', 'uno'], { env: ENV_FIJO });
  const rev = gitOut(origen, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(origen, 'v.txt'), 'dos (sin commitear)\n');
  const antes = fs.readFileSync(path.join(origen, '.git', 'index'));
  const r = lab.nuevo({ repo: origen, rev }, ctx);
  assert.ok(!r.error, r.error);
  assert.equal(fs.readFileSync(path.join(r.repo, 'v.txt'), 'utf8'), 'uno\n');
  assert.deepEqual(fs.readFileSync(path.join(origen, '.git', 'index')), antes);
  assert.equal(fs.readFileSync(path.join(origen, 'v.txt'), 'utf8'), 'dos (sin commitear)\n');
});

// T9 LosFrenos_NoVenUnCommitEnLosComandosDelLaboratorio
// 🔴 Falla con: el comando del cazador leído como un `git commit` (los frenos del commit y de las sesiones lo ubican en el
// repo de la sesión cuando no saben adónde va). La forma vieja sí se lee como uno: es la que frenaba.
test('T9 LosFrenos_NoVenUnCommitEnLosComandosDelLaboratorio — guardar y probar en el laboratorio no es un commit', () => {
  const sb = require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
  const gt = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'git-target.js'));
  const reGit = gt.regexDeGit(gt.VERBOS_QUE_ESCRIBEN);
  const nuevos = [
    `node ${LAB_JS} new --from /tmp/copia`,
    `node ${LAB_JS} commit /tmp/tycon-lab.Ab12Cd -m "aplico el cambio"`,
    `node ${LAB_JS} test /tmp/tycon-lab.Ab12Cd --out /tmp/x/caza -- npm test -- combo 2>&1 | tail -5`,
  ];
  for (const c of nuevos) {
    assert.deepEqual(sb.commitsDelShell(c), [], c);
    assert.deepEqual(gt.destinos(c, os.tmpdir(), reGit), [], c);
  }
  const viejo = 'L=$(mktemp -d /tmp/probe.XXXXXX); git -C "$L" init -q; git -C "$L" add -A; git -C "$L" commit -qm base';
  assert.equal(sb.commitsDelShell(viejo).length, 1);
});

// T10 Windows_FormasDeGitBash
// 🔴 Falla con: `/c/Users/…` o `/tmp/…` de Git Bash leídos como rutas de la unidad actual.
test('T10 Windows_FormasDeGitBash — /c/x es C:\\x y /tmp/x es la temporal del sistema', () => {
  const w = { platform: 'win32', tmpdir: 'C:\\Users\\dev\\AppData\\Local\\Temp' };
  assert.equal(lab.rutaNativa('/c/Users/dev/lab', w), 'C:\\Users\\dev\\lab');
  assert.equal(lab.rutaNativa('/tmp/tycon-lab.x/repo', w), 'C:\\Users\\dev\\AppData\\Local\\Temp\\tycon-lab.x\\repo');
  assert.equal(lab.rutaNativa('C:\\Users\\dev\\lab', w), 'C:\\Users\\dev\\lab');
  assert.equal(lab.rutaNativa('/tmp/x', { platform: 'darwin' }), '/tmp/x');
  // en Windows los laboratorios van a la temporal del sistema, nunca a un /tmp de la unidad
  assert.equal(lab.raizDeLaboratorios(w), w.tmpdir);
});

// T11 Windows_ConteoConFinesDeRenglonCRLF
// 🔴 Falla con: el resumen de un corredor con CRLF (Windows) que no se lee y deja el conteo en null.
test('T11 Windows_ConteoConFinesDeRenglonCRLF — el resumen con \\r\\n se cuenta igual', () => {
  const { cuantasPruebas } = require(path.join(SCRIPTS, 'lib', 'zero-tests.js'));
  assert.equal(cuantasPruebas('ok 1 - a\r\n# tests 4\r\n# pass 4\r\n', 'node --test'), 4);
  assert.equal(cuantasPruebas('Passed!  - Failed:     0, Passed:     7, Skipped:     0, Total:     7\r\n', 'dotnet test'), 7);
});

// T12 ElPaseLeeElConteoDeLaEvidencia
// 🔴 Falla con: el conteo de una lente tomado de lo que el cazador vio en la consola, no del archivo que dejó la
// herramienta en la carpeta de su lente.
test('T12 ElPaseLeeElConteoDeLaEvidencia — cada lente lleva las pruebas que dice su carpeta', () => {
  const { comprobarLentes } = require(path.join(SCRIPTS, 'lib', 'adversarial-verdict.js'));
  const run = tmp('hunter-lab-run-');
  const resultado = path.join(run, 'step-05b-adversarial.json');
  const caza = path.join(run, 'step-05b-probes', 'caza-determinism-ordering');
  fs.mkdirSync(caza, { recursive: true });
  fs.writeFileSync(path.join(caza, 'COMO-SE-CORRIO.txt'), 'node hunter-lab.js test … -- node --test a.test.js desde el laboratorio: 3 pruebas en verde\n');
  fs.writeFileSync(path.join(caza, lab.CONTEO), JSON.stringify({ comando: 'node --test a.test.js', codigo: 0, pruebas: 3, cortado: false }));
  const obj = { lentes: [{ lens: 'determinism-ordering', estado: 'medida', count: 0, probe_dir: caza }, { lens: 'false-positive-edge', estado: 'sin-medir', count: 0, motivo: 'no vio el conteo' }], detalle: [] };
  const { obj: out } = comprobarLentes(obj, { resultado, repo: run, desde: 0 });
  const medida = out.lentes.find((l) => l.lens === 'determinism-ordering');
  assert.equal(medida.estado, 'medida');
  assert.deepEqual(medida.pruebas, { n: 3, codigo: 0, cortado: false, comando: 'node --test a.test.js' });
  assert.equal(out.lentes.find((l) => l.lens === 'false-positive-edge').pruebas, undefined);
});
