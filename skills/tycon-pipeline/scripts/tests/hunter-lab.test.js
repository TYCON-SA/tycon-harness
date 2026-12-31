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
// tmp-de-la-maquina: las rutas con /tmp son textos que la prueba le pasa a la herramienta (comandos de un cazador y las
// formas de Git Bash en Windows); ninguna se abre ni se escribe.
// reloj: el barrido de los laboratorios viejos recibe su «ahora» como dato; la prueba lo corre al futuro desde el reloj
// porque el ctime de un archivo no se puede atrasar. No mide ninguna duración.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const LAB_JS = path.join(SCRIPTS, 'hunter-lab.js');
const lab = require(LAB_JS);
// el reloj corrido con el que la noche corre las pruebas
const { relojAdelantado } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tools', 'grace-deadlines.js'));
const { horaDelDisco } = require(path.join(SCRIPTS, 'lib', 'isolated-run.js'));
const { casaDePrueba } = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)));
// la carpeta de la prueba de una lente, como la arma el pase: <carpeta de la ejecución>/step-05b-probes/caza-<lente>
const cazaDir = (nombre = 'caza-x') => path.join(tmp('hunter-lab-repo-'), '.advisors', 'pipeline-runs', 'r', 'step-05b-probes', nombre);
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
    [conRemoto.lab, /tiene un remoto/], [sinGit.lab, /no tiene repo\/\.git/], [path.join(root, 'no-existe'), /no existe/]]) {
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
  const out = cazaDir();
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
  const out = cazaDir();
  // la raíz de la prueba no es la de la máquina: se llama con el módulo, como lo hace la línea de comandos
  const cli = (args) => spawnSync(process.execPath, ['-e', `
    const l = require(${JSON.stringify(LAB_JS)});
    const r = l.probar(${JSON.stringify(r.lab)}, { out: ${JSON.stringify(out)}, comando: ${JSON.stringify(args)} }, { root: ${JSON.stringify(ctx.root)} });
    console.log(r.pruebas);`], { encoding: 'utf8' });
  assert.equal(cli([process.execPath, '--test', 'a.test.js']).stdout.trim().split('\n').pop(), '3');
  // un corredor que no corrió ninguna: «sin pruebas», no un verde
  const cero = lab.probar(r.lab, { out, comando: [process.execPath, '-e', "console.log('ℹ tests 0')"] }, ctx);
  assert.equal(cero.pruebas, 0);
  // …aunque escriba mucho: la salida es entera, no un recorte en el que no se puede decidir
  const largo = lab.probar(r.lab, { out, comando: [process.execPath, '-e', "console.log('x'.repeat(5000)); console.log('ℹ tests 0')"] }, ctx);
  assert.equal(largo.pruebas, 0);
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
  const out = cazaDir();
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
  const t = lab.probar(r.lab, { out: cazaDir(), cwd: '../../..', comando: ['true'] }, ctx);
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

// T-1952 New_DesdeUnCommit_ConservaSusBytes
// 🔴 Falla con: un volcado que obedece la configuración de git de la máquina (`core.autocrlf=true`, la de Git for Windows):
// el laboratorio mediría archivos con otros saltos de línea que los del commit.
test('T-1952 New_DesdeUnCommit_ConservaSusBytes — con autocrlf o eol=crlf en la máquina, los saltos de línea son los del commit', () => {
  const { ctx } = corral();
  const origen = tmp('hunter-lab-origen-');
  gitOut(origen, 'init', '-q');
  fs.writeFileSync(path.join(origen, 'v.txt'), 'uno\ndos\n');
  fs.writeFileSync(path.join(origen, 'auto.md'), 'uno\ndos\n');
  fs.writeFileSync(path.join(origen, '.gitattributes'), '*.md text=auto\n');
  gitOut(origen, '-c', 'core.autocrlf=false', 'add', '-A');
  gitOut(origen, '-c', 'user.name=x', '-c', 'user.email=x@x', '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'uno');
  const rev = gitOut(origen, 'rev-parse', 'HEAD');
  for (const [clave, valor] of [['core.autocrlf', 'true'], ['core.eol', 'crlf']]) {
    gitOut(origen, 'config', 'core.autocrlf', 'false');
    gitOut(origen, 'config', clave, valor);
    const r = lab.nuevo({ repo: origen, rev }, ctx);
    assert.ok(!r.error, r.error);
    for (const f of ['v.txt', 'auto.md']) assert.equal(fs.readFileSync(path.join(r.repo, f), 'utf8'), 'uno\ndos\n', `${f} con ${clave}=${valor}`);
  }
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
  fs.writeFileSync(path.join(caza, lab.CONTEO), JSON.stringify({ comando: 'node --test a.test.js', codigo: 0, pruebas: 3, cortado: false, at: new Date().toISOString() }));
  const obj = { lentes: [{ lens: 'determinism-ordering', estado: 'medida', count: 0, probe_dir: caza }, { lens: 'false-positive-edge', estado: 'sin-medir', count: 0, motivo: 'no vio el conteo' }], detalle: [] };
  const { obj: out } = comprobarLentes(obj, { resultado, repo: run, desde: 0 });
  const medida = out.lentes.find((l) => l.lens === 'determinism-ordering');
  assert.equal(medida.estado, 'medida');
  assert.deepEqual(medida.pruebas, { n: 3, codigo: 0, cortado: false, comando: 'node --test a.test.js' });
  assert.equal(out.lentes.find((l) => l.lens === 'false-positive-edge').pruebas, undefined);
});

// T13 Test_LaSuiteEnteraSeRechaza
// 🔴 Falla con: `npm test` o `npx vitest run` corridos por la herramienta, que el freno de pruebas de la consola no ve
// (seis cazadores con la suite entera congelan la máquina). Una prueba acotada sigue pasando.
test('T13 Test_LaSuiteEnteraSeRechaza — npm test, npx vitest run y dotnet test sin filtro: error; con filtro, no', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  for (const c of [['npm', 'test'], ['npx', 'vitest', 'run'], ['dotnet', 'test']]) {
    const t = lab.probar(r.lab, { out: cazaDir(), comando: c }, ctx);
    assert.match(String(t.error), /suite entera sin filtro/, c.join(' '));
  }
  const acotada = lab.probar(r.lab, { out: cazaDir(), comando: [process.execPath, '--test', 'a.test.js'] }, ctx);
  assert.ok(!acotada.error, acotada.error);
});

/**
 * ¿El proceso sigue vivo? Espera hasta 20 s a que el sistema recoja al que se mató: con la máquina cargada, el que se
 * mató tarda en desaparecer. Vuelve apenas desaparece, así que el tope largo sólo se paga cuando la prueba falla.
 */
/** El número que anotó el comando, o null si el archivo todavía no está o está vacío (bash lo crea antes de escribirlo). */
function pidAnotado(archivo) {
  try { const n = Number(fs.readFileSync(archivo, 'utf8').trim()); return n > 0 ? n : null; } catch (_) { return null; }
}

/** Mata lo que la prueba lanzó, haya fallado o no: un hijo vivo no puede quedar consumiendo la máquina. */
function matarSiVive(pid, grupo = false) {
  if (!pid) return;
  try { process.kill(grupo ? -pid : pid, 'SIGKILL'); } catch (_) { /* ya no está */ }
}

function vivo(pid) {
  for (let i = 0; i < 200; i++) {
    try { process.kill(pid, 0); } catch (_) { return false; }
    // sin lanzar `sleep`, que en Windows puede no estar en el PATH: la espera sería ninguna
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
  return true;
}

// T14 Test_AlCortarMataElGrupoEntero
// 🔴 Falla con: el tope que mata sólo al proceso lanzado y deja vivas a las pruebas que lanzó (huérfanas consumiendo la
// máquina mientras el cazador relanza encima); o un proceso de fondo que queda vivo después de un comando que terminó.
test('T14 Test_AlCortarMataElGrupoEntero — el hijo de fondo muere al vencer el tope y al terminar el comando', { skip: process.platform === 'win32' }, () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  const archivoPid = path.join(r.casa, 'pid');
  // El hijo duerme mucho más que el tope más largo y que la espera de `vivo`: si muere, es porque lo mataron, no porque
  // terminó solo. Al final se lo mata igual, haya pasado o no la prueba.
  let hijo = null;
  try {
    // Con la máquina cargada, el tope puede vencer antes de que bash llegue a lanzar el hijo y anotar su número: entonces
    // no hay hijo que mirar. Ese intento no prueba nada, así que se repite con el tope al doble. Lo que se afirma es lo
    // mismo en cada intento; sólo cambia cuánto tarda la prueba con la máquina cargada.
    let tope = 1;
    for (;;) {
      try { fs.unlinkSync(archivoPid); } catch (_) { /* no había */ }
      const t = lab.probar(r.lab, { out: cazaDir(), timeoutS: tope, comando: ['bash', '-c', 'sleep 470 & echo $! > "$HOME/pid"; wait'] }, ctx);
      assert.equal(t.codigo, 124);
      assert.equal(t.cortado, true);
      hijo = pidAnotado(archivoPid);
      if (hijo) break;
      assert.ok(tope < 16, 'el comando no llegó a lanzar su hijo ni con un tope de 16 s');
      tope *= 2;
    }
    assert.equal(vivo(hijo), false, 'el hijo de las pruebas quedó vivo después del tope');
    fs.unlinkSync(archivoPid);
    const fondo = lab.probar(r.lab, { out: cazaDir(), comando: ['bash', '-c', 'sleep 470 > /dev/null 2>&1 & echo $! > "$HOME/pid"; exit 0'] }, ctx);
    hijo = pidAnotado(archivoPid);
    assert.equal(fondo.codigo, 0);
    assert.equal(fondo.cortado, false);
    assert.ok(hijo, 'el comando de fondo no anotó su hijo');
    assert.equal(vivo(hijo), false, 'lo lanzado de fondo quedó vivo después del comando');
  } finally {
    matarSiVive(hijo);
  }
});

/**
 * Un programa como los instala npm, en `dir`: un guion de sh sin extensión y, para Windows, su `.cmd` al lado. Los dos
 * corren `cuerpo` con node.
 */
function programaDeNpm(dir, cuerpo) {
  fs.writeFileSync(path.join(dir, 'cuerpo.js'), cuerpo);
  fs.writeFileSync(path.join(dir, 'juguete-npm'), '#!/bin/sh\nexec node "$(dirname "$0")/cuerpo.js" "$@"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'juguete-npm.cmd'), '@echo off\r\nnode "%~dp0cuerpo.js" %*\r\n');
}

/** El mismo programa, primero en el PATH mientras corre `fn`. */
function conProgramaDeNpm(cuerpo, fn) {
  const dir = tmp('hunter-lab-npm-');
  programaDeNpm(dir, cuerpo);
  const clave = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') || 'PATH';
  const previo = process.env[clave];
  process.env[clave] = `${dir}${path.delimiter}${previo || ''}`;
  try { return fn(); } finally {
    if (previo === undefined) delete process.env[clave]; else process.env[clave] = previo;
  }
}

// lo que una consola leería como otra cosa: espacios, `&`, `|`, una variable, comillas, una ruta que empieza con `/`, nada
const ARGUMENTOS = ['con espacio', 'a & echo INYECTADO', 'x|y', '%PATH%', '$HOME', 'di "hola"', '/una/ruta', ''];

// T-1952 Probar_ArgumentosEnterosYSalidaLimpia
// 🔴 Falla con: el comando lanzado por la consola de Windows, que lee los argumentos otra vez, y con el aviso DEP0190 de
// Node mezclado en la salida que el laboratorio mide.
test('T-1952 Probar_ArgumentosEnterosYSalidaLimpia — un ejecutable y un programa de npm reciben cada argumento tal cual, y la salida es sólo la suya', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  const guion = (desde) => `console.log(JSON.stringify(process.argv.slice(${desde})))`;
  const directo = lab.probar(r.lab, { out: cazaDir(), sonda: true, comando: [process.execPath, '-e', guion(1), '--', ...ARGUMENTOS] }, ctx);
  assert.equal(directo.codigo, 0, directo.salida);
  assert.equal(directo.salida.trim(), JSON.stringify(ARGUMENTOS));
  const npm = conProgramaDeNpm(guion(2), () => lab.probar(r.lab, { out: cazaDir(), sonda: true, comando: ['juguete-npm', ...ARGUMENTOS] }, ctx));
  assert.equal(npm.codigo, 0, npm.salida);
  assert.equal(npm.salida.trim(), JSON.stringify(ARGUMENTOS));
  // y uno del propio repo, nombrado por su ruta relativa (`./gradlew`)
  programaDeNpm(r.repo, guion(2));
  const relativo = lab.probar(r.lab, { out: cazaDir(), sonda: true, comando: ['./juguete-npm', ...ARGUMENTOS] }, ctx);
  assert.equal(relativo.codigo, 0, relativo.salida);
  assert.equal(relativo.salida.trim(), JSON.stringify(ARGUMENTOS));
});

// T-1952 Lanzar_EnWindowsSinConsola
// 🔴 Falla con: `shell: true` en Windows. Se mira en cualquier sistema, con un Windows de mentira.
test('T-1952 Lanzar_EnWindowsSinConsola — el .exe directo, el .cmd por el bash de Git, y sin bash no se lanza', () => {
  const lanzados = [];
  const spawn = (file, args, opts) => { lanzados.push({ file, args, opts }); return { pid: 1 }; };
  const hay = new Set(['C:\\n\\npx.cmd', 'C:\\n\\npx', 'C:\\d\\dotnet.exe']);
  const win = { platform: 'win32', spawn, env: { PATH: 'C:\\n;C:\\d' }, exists: (p) => hay.has(p), findGitBash: () => ({ path: 'C:\\Git\\bin\\bash.exe' }) };
  const opts = { stdio: 'inherit', env: { A: '1' } };
  lab.lanzar(['dotnet', ...ARGUMENTOS], opts, win);
  lab.lanzar(['npx', ...ARGUMENTOS], opts, win);
  assert.equal(lanzados.length, 2);
  assert.equal(lanzados[0].file, 'dotnet');
  assert.deepEqual(lanzados[0].args, ARGUMENTOS);
  assert.equal(lanzados[1].file, 'C:\\Git\\bin\\bash.exe');
  assert.deepEqual(lanzados[1].args, ['-c', 'exec "$0" "$@"', 'C:/n/npx', ...ARGUMENTOS]);
  for (const l of lanzados) { assert.ok(!l.opts.shell, 'sin consola'); assert.equal(l.opts.windowsHide, true); assert.equal(l.opts.env.A, '1'); }
  const sinBash = lab.lanzar(['npx', 'jest'], opts, { ...win, findGitBash: () => ({ path: null, reason: 'falta Git for Windows' }) });
  assert.match(sinBash.error.message, /falta Git for Windows/);
  assert.equal(lanzados.length, 2, 'sin bash no lanza otra cosa');
  // fuera de Windows, el comando va tal cual; la ventana oculta se pide en todos los sistemas
  lab.lanzar(['npx', ...ARGUMENTOS], opts, { ...win, platform: 'linux' });
  assert.deepEqual(lanzados[2], { file: 'npx', args: ARGUMENTOS, opts: { ...opts, windowsHide: true } });
});

// T-1952 Probar_ElTopeMataAlProgramaDeNpm
// 🔴 Falla con: un tope que mata al bash que lanzó el programa y deja vivo al programa.
test('T-1952 Probar_ElTopeMataAlProgramaDeNpm — al vencer el tope no queda corriendo', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  const archivoPid = path.join(r.casa, 'pid');
  const cuerpo = `require('fs').writeFileSync(${JSON.stringify(archivoPid)}, String(process.pid)); setTimeout(() => {}, 470000);`;
  let hijo = null;
  try {
    // con la máquina cargada el tope puede vencer antes de que el programa anote su número: se repite con el doble
    for (let tope = 2; ; tope *= 2) {
      const t = conProgramaDeNpm(cuerpo, () => lab.probar(r.lab, { out: cazaDir(), sonda: true, timeoutS: tope, comando: ['juguete-npm'] }, ctx));
      assert.equal(t.codigo, 124, t.salida);
      hijo = pidAnotado(archivoPid);
      if (hijo) break;
      assert.ok(tope < 32, 'el programa no llegó a arrancar ni con un tope de 32 s');
    }
    assert.equal(vivo(hijo), false, 'el programa quedó vivo después del tope');
  } finally {
    matarSiVive(hijo);
  }
});

// T15 NoEsUnHueco_RepoEnlazado
// 🔴 Falla con: un laboratorio cuyo `repo/` (o su `.git`) es un enlace a otro repo sin remotos: la herramienta hacía
// `add -A` y commit sin ganchos en ese otro repo.
test('T15 NoEsUnHueco_RepoEnlazado — repo/ o repo/.git enlazados a otro repo: salida 2 y el otro repo sin commits', { skip: process.platform === 'win32' }, () => {
  const { src, ctx } = corral();
  const otro = tmp('hunter-lab-otro-');
  execFileSync('git', ['init', '-q', otro]);
  fs.writeFileSync(path.join(otro, 'pendiente.txt'), 'sin guardar\n');
  const a = lab.nuevo({ from: src }, ctx);
  fs.rmSync(a.repo, { recursive: true, force: true });
  fs.symlinkSync(otro, a.repo);
  assert.match(String(lab.commitear(a.lab, 'x', ctx).error), /no es una carpeta propia/);
  const b = lab.nuevo({ from: src }, ctx);
  fs.rmSync(path.join(b.repo, '.git'), { recursive: true, force: true });
  fs.symlinkSync(path.join(otro, '.git'), path.join(b.repo, '.git'));
  assert.match(String(lab.commitear(b.lab, 'x', ctx).error), /no es una carpeta propia/);
  assert.match(String(lab.probar(a.lab, { out: cazaDir(), comando: ['true'] }, ctx).error), /no es una carpeta propia/);
  assert.equal(gitOut(otro, 'rev-list', '--all', '--count'), '0');
});

/** El primer prefijo de dos letras (00…ff) que no está en `objects/`; si están los 256, lo dice y falla. */
function prefijoLibre(objects) {
  const usados = new Set(fs.readdirSync(objects));
  for (let i = 0; i < 256; i++) {
    const p = i.toString(16).padStart(2, '0');
    if (!usados.has(p)) return p;
  }
  throw new Error(`no queda ningún prefijo libre en ${objects}: los 256 están usados, el caso no puede enlazar sin pisar uno`);
}

// T21 HunterLab_ObjectsAb_PrefijoLibre — @story-10.33 @ac-18
// 🔴 Falla con: que el caso de `objects/` vuelva a un prefijo fijo (choca con EEXIST si el repo ya tiene ese prefijo).
test('T21 HunterLab_ObjectsAb_PrefijoLibre @story-10.33 @ac-18 — con el prefijo de antes ocupado no choca, y sin ninguno libre lo dice', { skip: process.platform === 'win32' }, () => {
  const objects = path.join(tmp('hunter-lab-objects-'), 'objects');
  fs.mkdirSync(objects);
  for (const p of ['00', '01', 'ab', 'info', 'pack']) fs.mkdirSync(path.join(objects, p));
  assert.equal(prefijoLibre(objects), '02', 'el primero que no está');
  for (let i = 0; i < 256; i++) fs.mkdirSync(path.join(objects, i.toString(16).padStart(2, '0')), { recursive: true });
  assert.throws(() => prefijoLibre(objects), /no queda ningún prefijo libre/);
  // el caso de verdad, con el prefijo de antes (ab) ya usado por el repo del laboratorio: no tira EEXIST y frena igual
  const { src, ctx } = corral();
  const otro = tmp('hunter-lab-otro-');
  gitOut(otro, 'init', '-q', '-b', 'main');
  const r = lab.nuevo({ from: src }, ctx);
  const g = path.join(r.repo, '.git');
  fs.mkdirSync(path.join(g, 'objects', 'ab'), { recursive: true });
  const libre = prefijoLibre(path.join(g, 'objects'));
  assert.notEqual(libre, 'ab');
  fs.symlinkSync(path.join(otro, '.git', 'objects'), path.join(g, 'objects', libre));
  fs.appendFileSync(path.join(r.repo, 'a.test.js'), '// cambio\n');
  assert.match(String(lab.commitear(r.lab, 'injerto', ctx).error), new RegExp(`enlace hacia afuera de su \\.git \\(objects/${libre}\\)`));
});

// T-1100 NoEsUnHueco_GitInjertado
// 🔴 Falla con: un laboratorio cuyo `repo/.git` es una carpeta propia pero tiene un `commondir` (o un `gitdir`, o un
// enlace en `refs`, `logs` u `objects` fuera de su `.git`, aunque caiga en el laboratorio) hacia otro repo: `commit`
// movía la rama de ése, sin el carril de un camino corto.
test('T-1100 NoEsUnHueco_GitInjertado — commondir, gitdir o un enlace hacia afuera en .git: salida 2 y la rama del otro quieta', { skip: process.platform === 'win32' }, () => {
  const { src, ctx } = corral();
  const otro = tmp('hunter-lab-otro-');
  gitOut(otro, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(otro, 'x.txt'), 'x\n');
  gitOut(otro, 'add', '-A');
  gitOut(otro, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'del otro');
  const antes = gitOut(otro, 'rev-parse', 'main');
  const otroGit = path.join(otro, '.git');
  let libre = null;
  const casos = [
    ['commondir', (g) => { fs.writeFileSync(path.join(g, 'commondir'), otroGit + '\n'); fs.writeFileSync(path.join(g, 'HEAD'), 'ref: refs/heads/main\n'); }, /tiene un commondir/],
    ['gitdir', (g) => fs.writeFileSync(path.join(g, 'gitdir'), path.join(otro, '.git') + '\n'), /tiene un gitdir/],
    ['commondir enlazado', (g) => fs.symlinkSync(path.join(otroGit, 'nada'), path.join(g, 'commondir')), /tiene un commondir/],
    ['refs', (g) => { fs.rmSync(path.join(g, 'refs'), { recursive: true, force: true }); fs.symlinkSync(path.join(otroGit, 'refs'), path.join(g, 'refs')); }, /enlace hacia afuera de su \.git \(refs\)/],
    ['logs/HEAD', (g) => { fs.mkdirSync(path.join(g, 'logs'), { recursive: true }); fs.rmSync(path.join(g, 'logs', 'HEAD'), { force: true }); fs.symlinkSync(path.join(otro, 'x.txt'), path.join(g, 'logs', 'HEAD')); }, /enlace hacia afuera de su \.git \(logs\/HEAD\)/],
    // un prefijo de `objects/` que el repo del laboratorio no usa: uno fijo choca (EEXIST) cuando un objeto del repo
    // cae justo en él, y eso depende de los hashes de cada corrida
    ['objects/<prefijo libre>', (g) => { libre = prefijoLibre(path.join(g, 'objects')); fs.symlinkSync(path.join(otroGit, 'objects'), path.join(g, 'objects', libre)); },
      () => new RegExp(`enlace hacia afuera de su \\.git \\(objects/${libre}\\)`)],
    ['enlace roto', (g) => fs.symlinkSync(path.join(otro, 'no-existe'), path.join(g, 'refs', 'heads', 'main2')), /enlace hacia afuera/],
    // un puente: el enlace cae en otra carpeta del laboratorio, y desde ahí otro enlace lleva al repo ajeno
    ['puente', (g) => {
      const puente = path.join(path.dirname(path.dirname(g)), 'puente');
      fs.mkdirSync(puente);
      fs.symlinkSync(path.join(otroGit, 'refs', 'heads'), path.join(puente, 'heads'));
      fs.rmSync(path.join(g, 'refs'), { recursive: true, force: true });
      fs.symlinkSync(puente, path.join(g, 'refs'));
      fs.writeFileSync(path.join(g, 'objects', 'info', 'alternates'), path.join(otroGit, 'objects') + '\n');
      fs.writeFileSync(path.join(g, 'HEAD'), 'ref: refs/heads/main\n');
    }, /enlace hacia afuera de su \.git \(refs\)/],
  ];
  for (const [caso, injertar, patron] of casos) {
    const r = lab.nuevo({ from: src }, ctx);
    libre = null;
    injertar(path.join(r.repo, '.git'));
    const nombre = libre ? caso.replace('<prefijo libre>', libre) : caso;
    const re = typeof patron === 'function' ? patron() : patron;
    fs.appendFileSync(path.join(r.repo, 'a.test.js'), '// cambio\n');
    assert.match(String(lab.commitear(r.lab, 'injerto', ctx).error), re, nombre);
    assert.match(String(lab.probar(r.lab, { out: cazaDir(), comando: ['true'] }, ctx).error), re, `${nombre}: probe`);
    assert.equal(gitOut(otro, 'rev-parse', 'main'), antes, `${nombre}: la rama del otro no se movió`);
  }
  // por la consola, con un laboratorio en la raíz de verdad: salida 2
  const nuevo = spawnSync(process.execPath, [LAB_JS, 'new', '--from', src], { encoding: 'utf8', windowsHide: true });
  assert.equal(nuevo.status, 0, nuevo.stderr);
  const dirLab = JSON.parse(nuevo.stdout).lab;
  try {
    fs.writeFileSync(path.join(dirLab, 'repo', '.git', 'commondir'), otroGit + '\n');
    const cli = spawnSync(process.execPath, [LAB_JS, 'commit', dirLab, '-m', 'injerto'], { encoding: 'utf8', windowsHide: true });
    assert.equal(cli.status, 2, cli.stderr);
    assert.match(cli.stderr, /tiene un commondir/);
    assert.equal(gitOut(otro, 'rev-parse', 'main'), antes);
  } finally {
    fs.rmSync(dirLab, { recursive: true, force: true });
  }
});

// T-1100 GitInjertado_LoPropioSigueAndando
// 🔴 Falla con: el chequeo del `.git` rechazando un laboratorio sano: sus objetos sueltos, un enlace que queda adentro
// del `.git` o los enlaces de `--deps` en `repo/node_modules`.
test('T-1100 GitInjertado_LoPropioSigueAndando — objetos, enlace de adentro y --deps: commit y prueba andan', { skip: process.platform === 'win32' }, () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src, deps: src }, ctx);
  assert.ok(!r.error, r.error);
  // un enlace de adentro del .git que queda en él: a un archivo y a una carpeta
  fs.symlinkSync(path.join(r.repo, '.git', 'description'), path.join(r.repo, '.git', 'descripcion-enlazada'));
  fs.symlinkSync(path.join(r.repo, '.git', 'info'), path.join(r.repo, '.git', 'info-enlazada'));
  for (let i = 0; i < 3; i++) {
    fs.appendFileSync(path.join(r.repo, 'a.test.js'), `// cambio ${i}\n`);
    const c = lab.commitear(r.lab, `cambio ${i}`, ctx);
    assert.ok(!c.error, c.error);
  }
  assert.equal(lab.gitInjertado(path.join(r.repo, '.git')), null);
  const t = lab.probar(r.lab, { out: cazaDir(), comando: [process.execPath, '--test', 'a.test.js'] }, ctx);
  assert.ok(!t.error, t.error);
  assert.equal(gitOut(r.repo, 'rev-list', '--count', 'HEAD'), '4');
});

// T16 NoEscribeFueraDelLaboratorio
// 🔴 Falla con: `--out` en cualquier carpeta (escribe donde la consola no lo ve), o `--deps` que enlaza la carpeta
// entera de dependencias y deja la caché de las pruebas en el repo de verdad.
test('T16 NoEscribeFueraDelLaboratorio — --out ajeno se rechaza; con --deps la caché queda en el laboratorio', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src, deps: src }, ctx);
  assert.ok(!r.error, r.error);
  const ajena = tmp('hunter-lab-ajena-');
  assert.match(String(lab.probar(r.lab, { out: ajena, comando: ['true'] }, ctx).error), /no es una carpeta de prueba/);
  for (const o of [path.join(ajena, 'caza-x'), path.join(ajena, 'step-05b-probes', 'caza-x'), path.join(ajena, 'pipeline-runs', 'r', 'step-05b-probes', 'caza-x')]) {
    assert.match(String(lab.probar(r.lab, { out: o, comando: ['true'] }, ctx).error), /no es una carpeta de prueba/, o);
  }
  assert.deepEqual(fs.readdirSync(ajena), []);
  const dentro = lab.probar(r.lab, { out: path.join(r.lab, 'prueba'), comando: [process.execPath, '-e', '1'] }, ctx);
  assert.ok(!dentro.error, dentro.error);
  const nm = path.join(r.repo, 'node_modules');
  assert.ok(fs.lstatSync(nm).isDirectory(), 'node_modules es una carpeta propia del laboratorio');
  assert.equal(fs.readFileSync(path.join(nm, 'x.js'), 'utf8'), '1\n');
  fs.mkdirSync(path.join(nm, '.vite'));
  fs.writeFileSync(path.join(nm, '.vite', 'cache.json'), '{}');
  assert.equal(fs.existsSync(path.join(src, 'node_modules', '.vite')), false, 'la caché cayó en el repo de verdad');
  assert.equal(gitOut(r.repo, 'ls-files'), 'a.test.js');
});

// T17 Out_RutasRealesYCarpetasDelPase
// 🔴 Falla con: en macOS (`/tmp` es un enlace a `/private/tmp`) un `--out` adentro del laboratorio rechazado; la carpeta
// de un verificador (`<lente>-<n>`) rechazada; o un enlace adentro del laboratorio que lleva la escritura afuera.
test('T17 Out_RutasRealesYCarpetasDelPase — por un enlace al laboratorio sí; verificador sí; enlace hacia afuera no', { skip: process.platform === 'win32' }, () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  const alias = path.join(tmp('hunter-lab-alias-'), 'lab');
  fs.symlinkSync(r.lab, alias);
  const porAlias = lab.probar(r.lab, { out: path.join(alias, 'prueba'), comando: [process.execPath, '-e', '1'] }, ctx);
  assert.ok(!porAlias.error, porAlias.error);
  const verif = lab.probar(r.lab, { out: cazaDir('false-positive-edge-2'), comando: [process.execPath, '-e', '1'] }, ctx);
  assert.ok(!verif.error, verif.error);
  const afuera = tmp('hunter-lab-afuera-');
  fs.symlinkSync(afuera, path.join(r.lab, 'salida'));
  assert.match(String(lab.probar(r.lab, { out: path.join(r.lab, 'salida', 'x'), comando: ['true'] }, ctx).error), /no es una carpeta de prueba/);
  assert.deepEqual(fs.readdirSync(afuera), []);
});

// T18 Vigilante_SoloLoLanzaProbar_YNoDejaHuerfanos
// 🔴 Falla con: `__vigilar` llamado a mano que corre cualquier comando o pisa un archivo; o el vigilante muerto (Ctrl-C,
// un corredor que mata su grupo) que deja vivas las pruebas, ahora en otro grupo y sin tope.
test('T18 Vigilante_SoloLoLanzaProbar_YNoDejaHuerfanos — a mano sale 2; matado, se lleva las pruebas', { skip: process.platform === 'win32' }, () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  const victima = path.join(tmp('hunter-lab-victima-'), 'v.txt');
  fs.writeFileSync(victima, 'intacto\n');
  const env = { ...process.env };
  delete env.TYCON_HUNTER_LAB_VIGILANTE;
  const aMano = spawnSync(process.execPath, [LAB_JS, '__vigilar', '1000', victima, '--', 'bash', '-c', 'echo corrió'], { encoding: 'utf8', env });
  assert.equal(aMano.status, 2);
  assert.doesNotMatch(aMano.stdout, /corrió/);
  assert.equal(fs.readFileSync(victima, 'utf8'), 'intacto\n');
  // `probar` en un proceso aparte, al que se mata con SIGTERM mientras sus pruebas corren
  const pid = path.join(r.casa, 'pid');
  const guion = `require(${JSON.stringify(LAB_JS)}).probar(${JSON.stringify(r.lab)}, { out: ${JSON.stringify(path.join(r.lab, 'p'))}, timeoutS: 60, comando: ['bash', '-c', 'sleep 47 & echo $! > "$HOME/pid"; wait'] }, { root: ${JSON.stringify(ctx.root)} });`;
  const { spawn } = require('child_process');
  const corredor = spawn(process.execPath, ['-e', guion], { stdio: 'ignore', detached: true });
  let hijo = null;
  try {
    // hasta 30 s: con la máquina cargada, arrancar el corredor, el vigilante y bash tarda más que en una máquina libre.
    // Se espera el número escrito, no el archivo: bash lo crea vacío antes de escribirlo
    for (let i = 0; i < 300 && !(hijo = pidAnotado(pid)); i++) spawnSync('sleep', ['0.1']);
    assert.ok(hijo, 'las pruebas no arrancaron en 30 s');
    // el corredor y el vigilante comparten grupo: matar el grupo es lo que hace un Ctrl-C
    process.kill(-corredor.pid, 'SIGTERM');
    assert.equal(vivo(hijo), false, 'las pruebas quedaron vivas después de matar al vigilante');
  } finally {
    // si la prueba falló antes de matarlo, el corredor (y lo que lanzó) no queda vivo hasta el tope de 60 s
    matarSiVive(corredor.pid, true);
    matarSiVive(hijo);
  }
});

// T29 Vigilante_LaSenalAlLanzar_SeLlevaLasPruebas
// 🔴 Falla con: el vigilante que lanza el comando antes de poner los manejadores de señal: una señal que llega en el medio
// lo mata sólo a él. La señal se manda desde adentro, apenas las pruebas anotan su número, sin depender de la máquina.
test('T29 Vigilante_LaSenalAlLanzar_SeLlevaLasPruebas — con SIGTERM apenas lanza el comando, las pruebas mueren', { skip: process.platform === 'win32' }, () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  const pid = path.join(r.casa, 'pid');
  const precarga = path.join(tmp('hunter-lab-precarga-'), 'senal.js');
  fs.writeFileSync(precarga, `const cp = require('child_process');
const { spawn } = cp;
const escrito = () => { try { return Number(require('fs').readFileSync(${JSON.stringify(pid)}, 'utf8')) > 0; } catch (_) { return false; } };
cp.spawn = (...a) => {
  const hijo = spawn(...a);
  for (let i = 0; i < 1500 && !escrito(); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  process.kill(process.pid, 'SIGTERM');
  return hijo;
};
`);
  const antes = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = `--require ${JSON.stringify(precarga)}`;
  let hijo = null;
  try {
    // sin la salida heredada: unas pruebas huérfanas la tendrían abierta y `probar` esperaría hasta su tope
    const t = lab.probar(r.lab, { out: cazaDir(), timeoutS: 60, comando: ['bash', '-c', 'exec >/dev/null 2>&1; echo $$ > "$HOME/pid"; exec sleep 47'] }, ctx);
    hijo = pidAnotado(pid);
    assert.ok(hijo, 'las pruebas no arrancaron');
    assert.equal(t.codigo, 143, 'el vigilante murió sin atender la señal');
    assert.equal(vivo(hijo), false, 'las pruebas quedaron vivas después de matar al vigilante');
  } finally {
    if (antes === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = antes;
    matarSiVive(hijo);
  }
});

// T19 Git_NoHeredaElRepoDeAfuera
// 🔴 Falla con: un GIT_DIR heredado (lo pone un gancho de git) que hace que el laboratorio guarde en otro repo.
test('T19 Git_NoHeredaElRepoDeAfuera — con GIT_DIR de otro repo, el commit queda en el laboratorio', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  const otro = tmp('hunter-lab-otro-');
  execFileSync('git', ['init', '-q', otro]);
  const antes = process.env.GIT_DIR;
  process.env.GIT_DIR = path.join(otro, '.git');
  try {
    const c = lab.commitear(r.lab, 'en el laboratorio', ctx);
    assert.ok(!c.error, c.error);
  } finally { if (antes === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = antes; }
  assert.equal(gitOut(otro, 'rev-list', '--all', '--count'), '0');
  assert.equal(gitOut(r.repo, 'log', '-1', '--format=%s'), 'en el laboratorio');
});

// T20 NodeTestSinArchivos_EsLaSuiteEntera
// 🔴 Falla con: `node --test` sin archivos, que corre todas las pruebas de la carpeta, aceptado como acotado; también con
// sólo un filtro de nombres, que no acota (node arranca cada archivo igual).
test('T20 NodeTestSinArchivos_EsLaSuiteEntera — sin archivo se rechaza, aunque lleve un filtro de nombres', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  assert.match(String(lab.probar(r.lab, { out: cazaDir(), comando: [process.execPath, '--test'] }, ctx).error), /suite entera/);
  assert.match(String(lab.probar(r.lab, { out: cazaDir(), comando: [process.execPath, '--test', '--test-name-pattern=a'] }, ctx).error), /suite entera/);
  assert.ok(!lab.probar(r.lab, { out: cazaDir(), comando: [process.execPath, '--test', '--test-name-pattern=a', 'a.test.js'] }, ctx).error, 'con su archivo, acota');
});

// T21 Cwd_EnlaceHaciaAfuera
// 🔴 Falla con: un `--cwd` que es un enlace adentro de `repo/` hacia otra carpeta, aceptado como adentro del laboratorio.
test('T21 Cwd_EnlaceHaciaAfuera — un --cwd enlazado afuera se rechaza', { skip: process.platform === 'win32' }, () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  fs.symlinkSync(tmp('hunter-lab-afuera-'), path.join(r.repo, 'afuera'));
  assert.match(String(lab.probar(r.lab, { out: cazaDir(), cwd: 'afuera', comando: ['true'] }, ctx).error), /fuera del laboratorio/);
});

// T22 NodeTest_ElValorDeUnaOpcionNoAcota
// 🔴 Falla con: `node --test --test-reporter spec` (o `--test-concurrency 1`) aceptado como acotado: el valor suelto de
// la opción se tomaba por un archivo.
test('T22 NodeTest_ElValorDeUnaOpcionNoAcota — el valor de --test-reporter o --test-concurrency no es un archivo', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  for (const extra of [['--test-reporter', 'spec'], ['--test-concurrency', '1'], ['--test-timeout', '5000']]) {
    assert.match(String(lab.probar(r.lab, { out: cazaDir(), comando: [process.execPath, '--test', ...extra] }, ctx).error), /suite entera/, extra.join(' '));
  }
  assert.ok(!lab.probar(r.lab, { out: cazaDir(), comando: [process.execPath, '--test', '--test-reporter', 'spec', 'a.test.js'] }, ctx).error);
});

// T23 Rutas_UnNombreQueEmpiezaConPuntos
// 🔴 Falla con: una carpeta del laboratorio llamada `..x` tomada como de afuera (se miraba el prefijo, no el tramo `..`).
test('T23 Rutas_UnNombreQueEmpiezaConPuntos — --out y --cwd llamados ..x quedan adentro', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  fs.mkdirSync(path.join(r.repo, '..x'));
  const t = lab.probar(r.lab, { out: path.join(r.lab, '..x'), cwd: '..x', comando: [process.execPath, '-e', '1'] }, ctx);
  assert.ok(!t.error, t.error);
  assert.match(String(lab.probar(r.lab, { out: cazaDir(), cwd: '../..', comando: ['true'] }, ctx).error), /fuera del laboratorio/);
});

// T24 NodeTest_LaRutaDeUnaOpcionNoAcota
// 🔴 Falla con: `node --test --import ./setup.mjs` (o `--require ./x`, `--test-reporter-destination /ruta`) aceptado como
// acotado: la ruta que es el valor de la opción se tomaba por un archivo de prueba.
test('T24 NodeTest_LaRutaDeUnaOpcionNoAcota — --import, --require y el destino del reporte no acotan', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  for (const extra of [['--import', './setup.mjs'], ['--require', './setup.js'], ['--test-reporter', 'spec', '--test-reporter-destination', '/tmp/out.txt']]) {
    assert.match(String(lab.probar(r.lab, { out: cazaDir(), comando: [process.execPath, '--test', ...extra] }, ctx).error), /suite entera/, extra.join(' '));
  }
});

// T25 Tope_UnTopeEnormeNoCortaAlInstante
// 🔴 Falla con: un --timeout-s de millones de segundos que desborda el `setTimeout` del vigilante y corta el comando al
// instante con 124.
test('T25 Tope_UnTopeEnormeNoCortaAlInstante — --timeout-s 3000000 deja correr el comando', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  const t = lab.probar(r.lab, { out: cazaDir(), timeoutS: 3000000, comando: [process.execPath, '-e', 'setTimeout(()=>console.log("listo"),300)'] }, ctx);
  assert.equal(t.codigo, 0);
  assert.equal(t.cortado, false);
  assert.match(t.salida, /listo/);
});

// T-819 Test_CortadoDiceComoSeguir
// 🔴 Falla con: un cazador cortado a los 100 s que no sabe que puede filtrar por nombre de prueba ni pedir más tiempo, y
// relanza el mismo archivo entero (la T-794, con save-ok.test.js).
test('T-819 Test_CortadoDiceComoSeguir — la última línea de un corte trae la pista; sin corte, no', () => {
  const { src } = corral();
  const nuevo = spawnSync(process.execPath, [LAB_JS, 'new', '--from', src], { encoding: 'utf8' });
  assert.equal(nuevo.status, 0, nuevo.stderr);
  const dirLab = JSON.parse(nuevo.stdout).lab;
  try {
    const cortado = spawnSync(process.execPath, [LAB_JS, 'test', dirLab, '--out', cazaDir(), '--timeout-s', '1', '--',
      process.execPath, '-e', 'setTimeout(()=>{}, 5000)'], { encoding: 'utf8' });
    assert.equal(cortado.status, 124, cortado.stderr);
    const ultima = cortado.stdout.trim().split('\n').pop();
    assert.match(ultima, /cortado por el tope/);
    assert.match(ultima, /filtrá por nombre de prueba \(en node, `--test-name-pattern`\)/);
    assert.match(ultima, /`--timeout-s N` con el comando en segundo plano/);
    const entero = spawnSync(process.execPath, [LAB_JS, 'test', dirLab, '--out', cazaDir(), '--', process.execPath, '--test', 'a.test.js'], { encoding: 'utf8' });
    assert.equal(entero.status, 0, entero.stderr + entero.stdout);
    assert.doesNotMatch(entero.stdout, /filtrá por nombre/);
  } finally {
    fs.rmSync(dirLab, { recursive: true, force: true });
  }
});

// T-820 Registro_CadaCorridaSuma
// 🔴 Falla con: la segunda corrida que borra el registro de la primera, y una lente que corrió cuatro archivos con el
// conteo de uno.
test('T-820 Registro_CadaCorridaSuma — dos corridas, dos renglones, y la salida de las dos', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  const out = cazaDir();
  fs.writeFileSync(path.join(r.repo, 'b.test.js'), "require('node:test').test('solo-b',()=>{});\n");
  for (const f of ['a.test.js', 'b.test.js']) assert.ok(!lab.probar(r.lab, { out, comando: [process.execPath, '--test', '--test-reporter=tap', f] }, ctx).error);
  const corridas = lab.corridasGuardadas(out);
  assert.deepEqual(corridas.map((c) => [c.kind, c.pruebas, c.codigo, c.cortado]), [['test', 3, 0, false], ['test', 1, 0, false]]);
  assert.ok(corridas.every((c) => Number.isFinite(Date.parse(c.at))));
  // un renglón a medio escribir no tapa a los demás
  fs.appendFileSync(path.join(out, lab.RUNS), '{"kind":"te');
  assert.equal(lab.corridasGuardadas(out).length, 2);
  const salida = fs.readFileSync(path.join(out, lab.SALIDA), 'utf8');
  assert.match(salida, /tests 3/);
  assert.match(salida, /solo-b/);
});

// T-820 Probe_UnaSondaTieneSuComando
// 🔴 Falla con: un guion suelto corrido con `test`, que sale 1 por «ninguna prueba» y no deja registro de que corrió.
test('T-820 Probe_UnaSondaTieneSuComando — sale con el código del guion y queda registrada; muda, lo dice', () => {
  const { src } = corral();
  const dirLab = JSON.parse(spawnSync(process.execPath, [LAB_JS, 'new', '--from', src], { encoding: 'utf8' }).stdout).lab;
  try {
    const out = cazaDir();
    const correr = (...c) => spawnSync(process.execPath, [LAB_JS, 'probe', dirLab, '--out', out, '--', process.execPath, ...c], { encoding: 'utf8' });
    const bien = correr('-e', 'console.log("entrada vacía → []")');
    assert.equal(bien.status, 0, bien.stderr + bien.stdout);
    assert.match(bien.stdout.trim().split('\n').pop(), /sonda registrada/);
    // una sonda que encontró algo sale distinto de 0: corrió igual
    assert.equal(correr('-e', 'console.log("falla"); process.exit(3)').status, 3);
    const muda = correr('-e', '1');
    assert.match(muda.stdout, /no mostró nada/);
    assert.deepEqual(lab.corridasGuardadas(out).map((c) => [c.kind, c.codigo, c.mostro]), [['probe', 0, true], ['probe', 3, true], ['probe', 0, false]]);
    // la suite entera tampoco entra por acá
    const entera = correr('--test');
    assert.equal(entera.status, 2);
    assert.match(entera.stderr, /suite entera/);
  } finally {
    fs.rmSync(dirLab, { recursive: true, force: true });
  }
});

// T-819 ElLaboratorioVeElArnes
// 🔴 Falla con: una prueba que lee los paquetes de revisores y en el laboratorio corta con «no lo encuentro», porque la
// casa está vacía; o que mide los paquetes de la sesión por la variable heredada; o una casa con un enlace al arnés de la
// máquina, que el arreglo automático del arnés seguiría.
test('T-819 ElLaboratorioVeElArnes — los paquetes se leen sin error, y la carpeta de paquetes no se hereda', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src }, ctx);
  // el lector de los paquetes: con la casa vacía y sin arnés, corta con «no encuentro el arnés» (PackError)
  const guion = `const P = require(${JSON.stringify(path.join(SCRIPTS, 'lib', 'packs.js'))});
    const d = P.packsDefault();
    console.log('default ' + (d && d.value ? 'leido' : 'vacio') + ' paquetes ' + (process.env.TYCON_PACKS_DIR || 'sin definir'));`;
  const previas = {};
  const ajenas = { TYCON_PACKS_DIR: path.join(src, 'no-existe'), TYCON_GUIDES_DIR: undefined, TCG: undefined, TYCON_PACKS_DEFAULT: undefined };
  for (const [k, v] of Object.entries(ajenas)) { previas[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  let t;
  try { t = lab.probar(r.lab, { out: cazaDir(), sonda: true, comando: [process.execPath, '-e', guion] }, ctx); } finally {
    for (const [k, v] of Object.entries(previas)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  assert.ok(!t.error, t.error);
  assert.equal(t.codigo, 0, t.salida);
  assert.match(t.salida, /default leido paquetes sin definir/);
  const HP = require(path.join(SCRIPTS, 'lib', 'harness-path.js'));
  assert.ok(!fs.existsSync(HP.enlace(r.casa)), 'la casa no enlaza al arnés de la máquina');
});

// 🔴 Falla con: un laboratorio del propio arnés cuya casa apunta al arnés instalado: la prueba mide el código de la
// máquina y no el que se revisa.
test('T-819 Casa_DelArnesApuntaASuPropioRepo — si el laboratorio es una copia del arnés, el enlace va a ella', () => {
  const { src, ctx } = corral();
  fs.mkdirSync(path.join(src, 'scripts'));
  fs.writeFileSync(path.join(src, 'scripts', 'install-tycon-hooks.sh'), '#!/bin/sh\n');
  const r = lab.nuevo({ from: src }, ctx);
  const HP = require(path.join(SCRIPTS, 'lib', 'harness-path.js'));
  assert.equal(fs.realpathSync(HP.enlace(r.casa)), fs.realpathSync(r.repo));
  // y la variable de la sesión no le gana al enlace
  const previa = process.env.TYCON_GUIDES_DIR;
  process.env.TYCON_GUIDES_DIR = path.join(SCRIPTS, '..', '..', '..');
  let t;
  try { t = lab.probar(r.lab, { out: cazaDir(), sonda: true, comando: [process.execPath, '-e', 'console.log("variable", process.env.TYCON_GUIDES_DIR || "sin definir")'] }, ctx); } finally {
    if (previa === undefined) delete process.env.TYCON_GUIDES_DIR; else process.env.TYCON_GUIDES_DIR = previa;
  }
  assert.match(t.salida, /variable sin definir/);
});

// T26 Clear_BorraElLaboratorioYNadaMas
// 🔴 Falla con: un laboratorio que nadie borra (T-930: los del pase llenaron el disco), o un `clear` que sigue los
// enlaces de `--deps` y se lleva los paquetes del repo de origen.
test('T26 Clear_BorraElLaboratorioYNadaMas — por su carpeta, no por una de adentro; los paquetes de --deps quedan', () => {
  const { src, ctx } = corral();
  const r = lab.nuevo({ from: src, deps: src }, ctx);
  assert.ok(!r.error, r.error);
  assert.ok(fs.lstatSync(path.join(r.repo, 'node_modules', 'x.js')).isFile());
  fs.mkdirSync(path.join(src, 'node_modules', 'paquete'));
  fs.writeFileSync(path.join(src, 'node_modules', 'paquete', 'index.js'), '1\n');
  const r2 = lab.nuevo({ from: src, deps: src }, ctx);
  assert.ok(fs.lstatSync(path.join(r2.repo, 'node_modules', 'paquete')).isSymbolicLink());
  // un archivo de sólo lectura en una carpeta de sólo lectura tampoco lo frena
  fs.mkdirSync(path.join(r2.repo, 'congelada'));
  fs.writeFileSync(path.join(r2.repo, 'congelada', 'f.txt'), 'x');
  fs.chmodSync(path.join(r2.repo, 'congelada', 'f.txt'), 0o444);
  fs.chmodSync(path.join(r2.repo, 'congelada'), 0o555);
  // una ruta de adentro no: el cazador que quiere vaciar una subcarpeta perdería el laboratorio entero
  assert.match(String(lab.borrar(path.join(r2.repo, 'congelada'), ctx).error), /no con una de adentro/);
  assert.ok(fs.existsSync(path.join(r2.repo, 'congelada', 'f.txt')));
  assert.deepEqual(lab.borrar(r.lab, ctx), { borrado: r.lab });
  assert.deepEqual(lab.borrar(r2.lab, ctx), { borrado: r2.lab });
  for (const d of [r.lab, r2.lab]) assert.equal(fs.existsSync(d), false, d);
  assert.equal(fs.readFileSync(path.join(src, 'node_modules', 'paquete', 'index.js'), 'utf8'), '1\n', 'se llevó un paquete del origen');
  assert.equal(fs.readFileSync(path.join(src, 'node_modules', 'x.js'), 'utf8'), '1\n');
});

// T27 Clear_NoEsUnHueco
// 🔴 Falla con: `clear` sobre un repo de verdad, una carpeta suelta de la temporal, una sin marca o la raíz misma.
test('T27 Clear_NoEsUnHueco — fuera de un laboratorio, sin marca o la raíz: error y nada borrado; la CLI sale 2', () => {
  const { root, src, ctx } = corral();
  const suelta = path.join(root, 'probe.aB3dEf');
  fs.mkdirSync(suelta);
  const sinMarca = path.join(root, 'tycon-lab.Ab3dEf');
  fs.mkdirSync(sinMarca);
  const otraMarca = lab.nuevo({ from: src }, ctx);
  fs.writeFileSync(path.join(otraMarca.lab, lab.MARCA), JSON.stringify({ lab: 'tycon-lab.otro' }));
  for (const [p, re] of [[src, /no está en un laboratorio/], [suelta, /no está en un laboratorio/], [root, /no está en un laboratorio/],
    [sinMarca, /no tiene la marca/], [otraMarca.lab, /no es la suya/], [undefined, /falta el laboratorio/]]) {
    assert.match(String(lab.borrar(p, ctx).error), re, String(p));
  }
  for (const d of [src, suelta, sinMarca, otraMarca.lab]) assert.ok(fs.existsSync(d), d);
  const cli = spawnSync(process.execPath, [LAB_JS, 'clear', src], { encoding: 'utf8' });
  assert.equal(cli.status, 2);
  assert.ok(fs.existsSync(path.join(src, 'a.test.js')));
});

// T28 New_BarreLosViejos
// 🔴 Falla con: laboratorios de cazadores que no corrieron `clear` acumulándose para siempre, o un barrido que se lleva
// el laboratorio de un cazador que está trabajando, una carpeta sin la marca, o una con otro nombre.
test('T28 New_BarreLosViejos — más de 2 h sin cambios se borra; el que trabaja adentro, el sin marca y el de otro nombre quedan', () => {
  const { root, src, ctx } = corral();
  fs.mkdirSync(path.join(src, 'src'));
  fs.writeFileSync(path.join(src, 'src', 'x.js'), '1\n');
  const viejo = lab.nuevo({ from: src }, ctx);
  const reciente = lab.nuevo({ from: src }, ctx);
  const sinMarca = path.join(root, 'tycon-lab.sinMarca');
  fs.mkdirSync(sinMarca);
  const otroNombre = path.join(root, 'probe.aB3dEf');
  fs.mkdirSync(otroNombre);
  const hace = (ms) => new Date(Date.now() - ms);
  const dias = 3 * 24 * 3600 * 1000;
  for (const p of [path.join(viejo.lab, lab.MARCA), viejo.repo, viejo.casa, viejo.lab, sinMarca, otroNombre]) fs.utimesSync(p, hace(dias), hace(dias));
  fs.writeFileSync(path.join(viejo.lab, lab.MARCA), JSON.stringify({ lab: path.basename(viejo.lab), at: hace(dias).toISOString() }));
  fs.utimesSync(path.join(viejo.lab, lab.MARCA), hace(dias), hace(dias));
  fs.writeFileSync(path.join(reciente.lab, lab.MARCA), JSON.stringify({ lab: path.basename(reciente.lab), at: hace(dias).toISOString() }));
  // ctime no se puede atrasar: el reloj de la prueba se corre al futuro, y el reciente se toca justo antes, en una
  // subcarpeta de `repo/`: la fecha de su carpeta no cambia, como con un cazador que edita y prueba
  const ahora = Date.now() + 3 * 3600 * 1000;
  const editado = path.join(reciente.repo, 'src', 'x.js');
  fs.writeFileSync(editado, '2\n');
  fs.utimesSync(editado, new Date(ahora), new Date(ahora));
  const esperado = fs.realpathSync(viejo.lab);
  const r = lab.barrerViejos({ ...ctx, ahora });
  assert.deepEqual(r.fallas, []);
  assert.deepEqual(r.borrados, [esperado]);
  assert.equal(fs.existsSync(viejo.lab), false);
  for (const d of [reciente.lab, sinMarca, otroNombre]) assert.ok(fs.existsSync(d), d);
  // la carpeta del reciente no se movió: lo que lo salvó es el archivo de adentro
  assert.ok(fs.statSync(reciente.lab).mtimeMs < ahora - 2 * 3600 * 1000);
  // con el reloj de verdad, nada de lo recién armado es viejo
  assert.deepEqual(lab.barrerViejos(ctx).borrados, []);
});

// Lo que no se deja mirar no se borra
// 🔴 Falla con: un laboratorio borrado porque una carpeta de adentro no deja ver la fecha de lo suyo (se leía como «sin
// cambios»): ahí puede estar escribiendo un cazador.
test('T33 BarrerViejos_SinPoderMedirNoBorra — una carpeta de adentro que no deja mirar lo suyo lo deja quedar', { skip: process.platform === 'win32' || (typeof process.getuid === 'function' && process.getuid() === 0) }, () => {
  const { src, ctx } = corral();
  const tapado = lab.nuevo({ from: src }, ctx);
  const cerrada = path.join(tapado.repo, 'cerrada');
  fs.mkdirSync(cerrada);
  fs.writeFileSync(path.join(cerrada, 'x.txt'), '1\n');
  const marca = path.join(tapado.lab, lab.MARCA);
  fs.writeFileSync(marca, JSON.stringify({ ...JSON.parse(fs.readFileSync(marca, 'utf8')), at: new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString() }));
  // se puede leer la lista, pero no la fecha de lo que tiene adentro
  fs.chmodSync(cerrada, 0o600);
  try {
    const r = lab.barrerViejos({ ...ctx, ahora: Date.now() + 3 * 3600 * 1000 });
    assert.deepEqual(r.borrados, []);
    assert.ok(fs.existsSync(tapado.lab));
  } finally { if (fs.existsSync(cerrada)) fs.chmodSync(cerrada, 0o700); }
});

/**
 * `barrerViejos` en otro proceso, con el reloj corrido `dias` como lo corre la noche (grace-deadlines.js). `viejo` es un
 * laboratorio que el disco da por quieto hace tres días: su marca se reescribe y sus fechas se leen corridas, porque el
 * ctime no se puede atrasar. La marca se fecha con la hora del disco, para que la prueba dé lo mismo si la noche la corre a
 * ella con el reloj adelantado. El otro proceso va con una casa propia. Con `sinHora`, no se puede crear nada en la raíz.
 */
function barrerConReloj({ root, viejo, dias, sinHora = false }) {
  const tres = 3 * 24 * 3600 * 1000;
  const marca = path.join(viejo, lab.MARCA);
  fs.writeFileSync(marca, JSON.stringify({ ...JSON.parse(fs.readFileSync(marca, 'utf8')), at: new Date(horaDelDisco(root) - tres).toISOString() }));
  const reloj = relojAdelantado(Date.now() + dias * 24 * 3600 * 1000);
  const casa = casaDePrueba('hunter-lab-reloj');
  const codigo = `
    const fs = require('fs');
    const { root, viejo, sinHora } = ${JSON.stringify({ root, viejo: fs.realpathSync(viejo), sinHora })};
    const leer = fs.lstatSync;
    fs.lstatSync = (p, ...r) => { const st = leer(p, ...r); if (String(p).startsWith(viejo)) { st.mtimeMs -= ${tres}; st.ctimeMs -= ${tres}; } return st; };
    if (sinHora) fs.mkdtempSync = () => { throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }); };
    console.log(JSON.stringify(require(${JSON.stringify(LAB_JS)}).barrerViejos({ root })));`;
  try {
    const r = spawnSync(process.execPath, ['--require', reloj.require, '-e', codigo], { encoding: 'utf8', env: casa.env });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  } finally { casa.limpiar(); fs.rmSync(reloj.dir, { recursive: true, force: true }); }
}

// La noche corre pruebas con el reloj adelantado, y el cierre de una corrida barre la temporal de la máquina
// 🔴 Falla con: el barrido comparando las fechas del disco con el reloj del proceso. Adelantado, se lleva los
// laboratorios recién armados de las otras sesiones; atrasado, no se lleva ninguno.
test('T34 BarrerViejos_ElRelojDelProcesoNoCuenta — adelantado, en hora o atrasado: se va el viejo y queda el recién armado', () => {
  for (const dias of [3, 0, -3]) {
    const { root, src, ctx } = corral();
    const nuevo = lab.nuevo({ from: src }, ctx);
    const viejo = lab.nuevo({ from: src }, ctx);
    const esperado = fs.realpathSync(viejo.lab);
    const r = barrerConReloj({ root, viejo: viejo.lab, dias });
    assert.deepEqual(r, { borrados: [esperado], fallas: [] }, `reloj corrido ${dias} días`);
    assert.ok(fs.existsSync(nuevo.lab), `reloj corrido ${dias} días: el recién armado queda`);
    assert.deepEqual(fs.readdirSync(root), [path.basename(nuevo.lab)], 'lo que crea para saber la hora no queda');
  }
});

// Sin la hora del disco no se sabe qué es viejo
// 🔴 Falla con: un barrido que, sin poder crear nada en la raíz, vuelve al reloj del proceso y borra, o se calla.
test('T35 BarrerViejos_SinLaHoraDelDiscoNoBorraYLoDice — ni el viejo se va, y la falla dice por qué', () => {
  const { root, src, ctx } = corral();
  const viejo = lab.nuevo({ from: src }, ctx);
  const r = barrerConReloj({ root, viejo: viejo.lab, dias: 0, sinHora: true });
  assert.deepEqual(r.borrados, []);
  assert.equal(r.fallas.length, 1);
  assert.match(r.fallas[0], /hora del disco.*EACCES/);
  assert.ok(fs.existsSync(viejo.lab));
});

// Lo que pesa un laboratorio: el índice de código era 491 de sus 603 MB
// 🔴 Falla con: `--from` copiando el índice de código o un `node_modules` de una subcarpeta (31 laboratorios llenaron
// el disco de una máquina), o dejando afuera algo que git ignora y las pruebas de un producto pueden necesitar.
test('T30 New_NoCopiaElIndiceDeCodigo — sin .codegraph ni node_modules de adentro; lo demás ignorado sí, por las dos copias', () => {
  // en macOS: por `cp -c` (que se tiene que haber usado), por el respaldo cuando `cp` falla, y por la copia de Node
  // (la de Linux y Windows)
  const llamadas = [];
  const espia = (falla) => (prog, args, o) => { llamadas.push([prog, args[0]]); return falla ? { status: 1 } : spawnSync(prog, args, o); };
  const formas = process.platform === 'darwin'
    ? [{ platform: 'darwin', spawnSync: espia(false) }, { platform: 'darwin', spawnSync: espia(true) }, { platform: 'linux' }]
    : [{ platform: process.platform }];
  for (const forma of formas) {
    const { platform } = forma;
    const { src, ctx } = corral();
    fs.writeFileSync(path.join(src, '.gitignore'), '.codegraph/\ndist/\n');
    for (const [rel, texto] of [['.codegraph/codegraph.db', 'indice\n'], ['sub/node_modules/y.js', '1\n'], ['sub/b.js', '2\n'], ['dist/salida.txt', 'hecho\n']]) {
      fs.mkdirSync(path.dirname(path.join(src, rel)), { recursive: true });
      fs.writeFileSync(path.join(src, rel), texto);
    }
    const r = lab.nuevo({ from: src }, { ...ctx, ...forma });
    assert.ok(!r.error, r.error);
    for (const rel of ['.codegraph', 'node_modules', path.join('sub', 'node_modules')]) assert.ok(!fs.existsSync(path.join(r.repo, rel)), `${platform}: ${rel} no va`);
    for (const rel of ['a.test.js', path.join('sub', 'b.js'), path.join('dist', 'salida.txt')]) assert.ok(fs.existsSync(path.join(r.repo, rel)), `${platform}: ${rel} va`);
    assert.strictEqual(fs.readFileSync(path.join(r.repo, 'dist', 'salida.txt'), 'utf8'), 'hecho\n');
  }
  if (process.platform === 'darwin') assert.deepEqual(llamadas, [['cp', '-cR'], ['cp', '-cR']]);
});

// El borrado que no depende de un cazador: los de una sesión que ya no vive
// 🔴 Falla con: laboratorios de una sesión terminada esperando 2 horas, o el barrido llevándose el de la sesión que
// llama (otro cazador del mismo pase), el de una sesión viva, uno que todavía cambia, uno sin sesión anotada, o
// cualquiera cuando no se pueden leer las sesiones vivas.
test('T31 New_BarreLosDeSesionesTerminadas — quietos y sin su sesión viva se borran; el resto queda', () => {
  const { src, ctx } = corral();
  const armar = (sesion, deClaude = true) => lab.nuevo({ from: src }, { ...ctx, sesion, deClaude });
  const muerta = armar('s-muerta');
  const trabajando = armar('s-muerta');
  const viva = armar('s-viva');
  const propia = armar('s-propia');
  const sinSesion = armar(null);
  // una sesión de Codex nunca figura entre las de Claude Code: no se puede dar por terminada
  const deCodex = armar('s-codex', false);
  // armado desde otra casa (una prueba con su casa propia): desde acá no se ven sus sesiones
  const deOtraCasa = lab.nuevo({ from: src }, { ...ctx, sesion: 's-muerta', deClaude: true, casa: path.join(src, 'otra-casa') });
  // ctime no se puede atrasar: el reloj de la prueba se corre 11 minutos, y el que trabaja se toca a esa hora
  const ahora = Date.now() + 11 * 60 * 1000;
  const editado = path.join(trabajando.repo, 'a.test.js');
  fs.utimesSync(editado, new Date(ahora), new Date(ahora));
  const todos = [muerta, trabajando, viva, propia, sinSesion, deCodex, deOtraCasa].map((x) => x.lab);
  assert.deepEqual(lab.barrerViejos({ ...ctx, ahora, sesion: 's-propia', vivas: null }).borrados, [], 'sin saber quién vive, no borra');
  const r = lab.barrerViejos({ ...ctx, ahora, sesion: 's-propia', vivas: new Set(['s-viva']) });
  assert.deepEqual(r.fallas, []);
  assert.deepEqual(r.borrados, [path.join(fs.realpathSync(ctx.root), path.basename(muerta.lab))]);
  for (const d of todos.slice(1)) assert.ok(fs.existsSync(d), d);
});

// U4 de la revisión de Fable
// 🔴 Falla con: un registro adentro del laboratorio, que `clear` borra y que el pase no lee, aceptado sin avisar; y el
// error de `--out` que ofrece justamente esa carpeta al cazador.
test('T-820 OutAdentroDelLaboratorio_LoAvisa — la última línea dice que no cuenta; la carpeta del pase, no', () => {
  const { src } = corral();
  const dirLab = JSON.parse(spawnSync(process.execPath, [LAB_JS, 'new', '--from', src], { encoding: 'utf8' }).stdout).lab;
  try {
    const correr = (out) => spawnSync(process.execPath, [LAB_JS, 'probe', dirLab, '--out', out, '--', process.execPath, '-e', 'console.log("vi algo")'], { encoding: 'utf8' });
    const adentro = correr(path.join(dirLab, 'mi-prueba'));
    assert.equal(adentro.status, 0, adentro.stderr);
    assert.match(adentro.stdout.trim().split('\n').pop(), /adentro del laboratorio: `clear` lo borra y no cuenta para tu lente/);
    const delPase = correr(cazaDir());
    assert.doesNotMatch(delPase.stdout, /adentro del laboratorio/);
    const mal = correr(tmp('hunter-lab-suelta-'));
    assert.equal(mal.status, 2);
    assert.match(mal.stderr, /va a tu carpeta de prueba del pase/);
    assert.doesNotMatch(mal.stderr, /va adentro del laboratorio/);
  } finally {
    fs.rmSync(dirLab, { recursive: true, force: true });
  }
});

// T-1600 New_RepoEnLaRaiz_LoAvisa
// 🔴 Falla con: un repo copiado en la raíz de los laboratorios (con su `.git`) que nadie ve: git toma por repo cualquier
// carpeta temporal sin el suyo, y el carril de las sesiones queda sin medir.
test('T-1600 New_RepoEnLaRaiz_LoAvisa — con un .git en la raíz, el laboratorio sale y trae el aviso; sin él, no', () => {
  const { root, src, ctx } = corral();
  const limpio = lab.nuevo({ from: src }, ctx);
  assert.ok(!limpio.error, limpio.error);
  assert.equal(limpio.aviso, undefined);
  gitOut(root, 'init', '-q');
  const sucio = lab.nuevo({ from: src }, ctx);
  assert.ok(!sucio.error, sucio.error);
  assert.match(sucio.aviso, /tiene un \.git: alguien copió un repo en su raíz/);
  // el laboratorio sigue siendo su propio repo, no el de la raíz
  assert.equal(fs.realpathSync(gitOut(sucio.repo, 'rev-parse', '--show-toplevel')), fs.realpathSync(sucio.repo));
});
