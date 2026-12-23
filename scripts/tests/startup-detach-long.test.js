'use strict';
require('./lib/real-home-guard.js');
// startup-detach-long.test.js — el arranque no espera los 20 s cuando llega una versión nueva del arnés (T-1004). La
// actualización aparte avisa al empezar lo largo (bajar, aplicar y pasar la salud: casi un minuto) y el hook se va en ese
// momento; un arranque sin versión nueva y un error temprano siguen como antes. Cada caso en su casa de prueba.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const DETACH = path.join(ROOT, 'scripts', 'setup', 'harness', 'detach.js');
const D = require(DETACH);
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const casas = [];
process.on('exit', () => { for (const c of casas) c.limpiar(); });
function nuevaCasa(nombre) { const c = casaDePrueba(nombre); casas.push(c); return c; }

/** Un hijo como la corrida desprendida de harness.js: con `long` marca lo largo y trabaja; si no, sale enseguida. */
function hijo(dir) {
  const script = path.join(dir, 'child.js');
  fs.writeFileSync(script, [
    "'use strict';",
    `const D = require(${JSON.stringify(DETACH)});`,
    'if (!D.adoptDetachedRun()) throw new Error("no llegó como ejecución desprendida");',
    'const [what, out] = process.argv.slice(2);',
    "if (what === 'long') { D.markLong(); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000); require('fs').writeFileSync(out, 'actualicé'); D.writeResult(0, ['arnés 1 → 2']); }",
    'else D.writeResult(Number(what), [`salí con ${what}`]);',
  ].join('\n'));
  return script;
}

test('T1 VersionNueva_ElHookSeVaAlEmpezarLoLargo @t-1004 — no espera el tope: vuelve enseguida y la actualización sigue sola', async () => {
  const C = nuevaCasa('startup-detach-long');
  const script = hijo(C.dir);
  const out = path.join(C.dir, 'done.txt');
  const resultFile = path.join(C.dir, 'startup-result.1.json');
  const t0 = performance.now();
  const r = D.runDetached({ script, args: ['long', out], env: C.env, resultFile, waitMs: 20000 });
  const ms = performance.now() - t0;
  assert.equal(r.detached, true, JSON.stringify(r));
  assert.equal(r.code, 0);
  assert.ok(ms < 2500, `el hook esperó ${Math.round(ms)} ms con lo largo ya empezado (el tope era 20 s)`);
  const hasta = performance.now() + 15000;
  // se espera el contenido, no el archivo: entre que el hijo lo crea y lo escribe, leerlo da vacío
  const leido = () => { try { return fs.readFileSync(out, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };
  while (leido() !== 'actualicé' && performance.now() < hasta) await new Promise((res) => setTimeout(res, 100));
  assert.equal(leido(), 'actualicé', 'la actualización murió con el hook');
  await new Promise((res) => setTimeout(res, 300));
  assert.deepEqual(fs.readdirSync(C.dir).filter((n) => n.startsWith('startup-result')), [], 'quedaron restos del resultado o de la marca');
});

test('T2 SinVersionNueva_EsperaYDevuelveElCodigo @t-1004 — un arranque corto o un error temprano siguen saliendo con su código', () => {
  const C = nuevaCasa('startup-detach-long');
  const script = hijo(C.dir);
  const r0 = D.runDetached({ script, args: ['0'], env: C.env, resultFile: path.join(C.dir, 'startup-result.2.json'), waitMs: 20000 });
  assert.deepEqual([r0.detached, r0.code, r0.lines], [false, 0, ['salí con 0']]);
  const r3 = D.runDetached({ script, args: ['3'], env: C.env, resultFile: path.join(C.dir, 'startup-result.3.json'), waitMs: 20000 });
  assert.deepEqual([r3.detached, r3.code], [false, 3], 'el error temprano tiene que caer al respaldo en shell');
});

test('T3 MarcaFueraDeLaCorridaDesprendida_NoHaceNada @t-1004 — un `update` a mano no deja archivos', () => {
  const C = nuevaCasa('startup-detach-long');
  const r = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(DETACH)}).markLong(); console.log(require('fs').readdirSync(process.cwd()).length)`], { cwd: C.dir, env: C.env, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), String(fs.readdirSync(C.dir).length));
});

test('T4 Barrido_SeLlevaLaMarcaVieja @t-1004 — una marca de lo largo de un hook que se fue hace más de una hora se barre', () => {
  const C = nuevaCasa('startup-detach-long');
  const vieja = path.join(C.dir, 'startup-result.21.json.long');
  const nueva = path.join(C.dir, 'startup-result.22.json.long');
  fs.writeFileSync(vieja, '1'); fs.writeFileSync(nueva, '1');
  const hace2h = new Date(Date.parse('2026-12-12T18:00:00Z') - 2 * 3600 * 1000);
  fs.utimesSync(vieja, hace2h, hace2h);
  fs.utimesSync(nueva, new Date('2026-12-12T18:00:00Z'), new Date('2026-12-12T18:00:00Z'));
  D.sweep(C.dir, Date.parse('2026-12-12T18:00:00Z'));
  assert.equal(fs.existsSync(vieja), false);
  assert.equal(fs.existsSync(nueva), true);
});

test('T5 LosDosCaminosDeActualizar_MarcanLoLargo @t-1004 — la instalación por versiones antes de bajar, y el clon antes de mover las fuentes', () => {
  const release = fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'harness', 'release.js'), 'utf8');
  const enRelease = release.indexOf("require('./detach.js').markLong();");
  assert.ok(enRelease > 0, 'release.js no marca lo largo');
  assert.ok(enRelease < release.indexOf('const d = download(ctx, c, repo(src)'), 'release.js marca lo largo después de bajar');
  assert.ok(enRelease > release.indexOf("if (mode === 'check') return withTeam("), 'release.js marca lo largo también al sólo mirar');
  const harness = fs.readFileSync(path.join(ROOT, 'scripts', 'setup', 'harness.js'), 'utf8');
  const enClon = harness.indexOf("mod('detach').markLong();");
  assert.ok(enClon > 0, 'harness.js no marca lo largo');
  assert.ok(enClon > harness.indexOf("if (mode === 'dry-run') return { status: 'new'"), 'harness.js marca lo largo también en el ensayo');
  assert.ok(enClon < harness.indexOf('const rec = preloadRecovery(log);', enClon - 200), 'harness.js marca lo largo después de empezar a mover');
});

test('T6 NadaEnLaCasaReal @t-1004', () => {
  assert.deepEqual(require('./lib/real-home-guard.js').attempts(), []);
});
