#!/usr/bin/env node
/**
 * run-suites-json.test.js — el 5to stack del test-gate: repos cuya suite es `scripts/tests/suites.json`.
 *
 * 🔴 Un repo sin package.json ni .csproj (el del arnés) tiene sus suites como archivos sueltos declarados en
 *    `suites.json`, que el pipeline de Azure ya corre. Sin este stack el gate diría «no se detectó stack» y saldría 3,
 *    así que NUNCA escribiría `tests-result.json`, y sin ese artefacto la matriz de DoD marcaría criterios como
 *    NOT-RUN con la suite realmente verde: «un gate que no puede mirar bloquea igual que uno que mira y ve rojo,
 *    pero por la razón equivocada».
 *
 * 🔴 REGLA DE ADMISIÓN: cada caso trae escrita la mutación que lo pone en rojo.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RUNNER = path.join(__dirname, '..', 'lib', 'run-suites-json.js');
// «Correr todas» heredada de quien lanza esta suite haría correr todo a cada corredor de juguete y rompería los casos
// del recorte; los que la prueban la ponen ellos en su propio entorno.
delete process.env.TYCON_GATE_ALL_SUITES;
// En Windows, quien lanza esta suite carga en cada Node la pieza de la limpieza (scripts/tests/lib/cleanup-retry.js). Los
// corredores de juguete arrancan sin ella, como en la máquina: la cobertura la contaría en una suite que no corre Node.
if (process.env.NODE_OPTIONS) process.env.NODE_OPTIONS = process.env.NODE_OPTIONS.replace(/(?<!\S)--require "[^"]*\/cleanup-retry\.js"(?!\S)/g, '').trim();

// Lo que crea cada caso se borra al terminar la suite: una suite que deja algo en su carpeta temporal sale roja.
const creadas = [];
const mkdtempReal = fs.mkdtempSync;
fs.mkdtempSync = (...a) => { const d = mkdtempReal(...a); creadas.push(d); return d; };
process.on('exit', () => { for (const d of creadas) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 }); } catch (_) { /* lo que no se pudo borrar lo cuenta el corredor */ } } });

function armar(suites, { conSkills = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'suites-json-'));
  const repo = path.join(root, 'repo');
  const skills = path.join(root, 'skills');
  fs.mkdirSync(path.join(repo, 'scripts', 'tests'), { recursive: true });
  if (conSkills) fs.mkdirSync(path.join(skills, 'x', 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'scripts', 'tests', 'suites.json'),
    JSON.stringify({ diarias: suites.diarias || [], semanales: suites.semanales || [] }));
  const escribir = (raiz, ruta, cuerpo) => {
    const base = raiz === 'agent-skills' ? skills : path.join(repo, 'scripts');
    const p = path.join(base, ruta);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, cuerpo);
  };
  return { root, repo, skills, escribir };
}

// Una suite de juguete que, mientras corre, copia a `visto` los portones anotados en `gates` (la coordinadora los lee
// igual, de esa carpeta). Las dos rutas van en un .json al lado de la suite, no pegadas en su código: así el código de la
// suite es fijo, y una ruta con comillas o `${` no lo cambia.
const CUERPO_VIGIA = `const fs = require('fs');
const path = require('path');
const { gates, visto } = JSON.parse(fs.readFileSync(__filename + '.rutas.json', 'utf8'));
let l = []; try { l = fs.readdirSync(gates).map((x) => JSON.parse(fs.readFileSync(path.join(gates, x), 'utf8'))); } catch (_) {}
fs.writeFileSync(visto, JSON.stringify(l));`;
function escribirVigia(f, ruta, gates, visto) {
  f.escribir('arnes', ruta, CUERPO_VIGIA);
  f.escribir('arnes', `${ruta}.rutas.json`, JSON.stringify({ gates, visto }));
}

function correr(repo, skills, out) {
  const r = spawnSync('node', [RUNNER, repo, out, '--skills', skills], { encoding: 'utf8' });
  const resumen = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, resumen };
}

test('todas verdes → exit 0 y el resumen cuenta cada una', () => {
  // 🔴 mutación: no escribir el resumen, o contar «corridas» sin distinguir verdes.
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/a.test.js' },
    { raiz: 'arnes', ruta: 'tests/b.test.sh' },
    { raiz: 'agent-skills', ruta: 'x/tests/c.test.js' },
  ] });
  f.escribir('arnes', 'tests/a.test.js', 'process.exit(0)');
  f.escribir('arnes', 'tests/b.test.sh', 'exit 0');
  f.escribir('agent-skills', 'x/tests/c.test.js', 'process.exit(0)');
  const r = correr(f.repo, f.skills, path.join(f.root, 'out.json'));
  assert.equal(r.status, 0, `esperaba exit 0 y salió ${r.status}: ${r.stderr}`);
  assert.equal(r.resumen.corridas, 3);
  assert.equal(r.resumen.verdes, 3);
  assert.deepEqual(r.resumen.fallas, []);
  assert.equal(r.resumen.ausentes.length, 0);
});

test('UNA roja → exit ≠ 0 y la nombra (el exit code es el real, no el del último)', () => {
  // 🔴 mutación: devolver el exit del ÚLTIMO comando (el clásico `$?` tras un loop) → con la
  //    roja en el medio y una verde al final, el gate daría verde con la suite en rojo.
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/a.test.js' },
    { raiz: 'arnes', ruta: 'tests/rota.test.sh' },
    { raiz: 'arnes', ruta: 'tests/z.test.js' },
  ] });
  f.escribir('arnes', 'tests/a.test.js', 'process.exit(0)');
  f.escribir('arnes', 'tests/rota.test.sh', 'echo "se rompió acá" >&2; exit 7');
  f.escribir('arnes', 'tests/z.test.js', 'process.exit(0)');
  const r = correr(f.repo, f.skills, path.join(f.root, 'out.json'));
  assert.notEqual(r.status, 0, 'con una roja el gate NO puede salir 0');
  assert.equal(r.resumen.verdes, 2);
  assert.equal(r.resumen.fallas.length, 1);
  assert.match(r.resumen.fallas[0].ruta, /rota\.test\.sh$/);
  assert.equal(r.resumen.fallas[0].exit, 7, 'y guarda el exit real de la que falló');
  assert.match(r.resumen.fallas[0].cola || '', /se rompió acá/, 'con la cola de su salida, para no tener que re-correrla');
});

test('una suite AUSENTE es una falla, no un salteo en silencio', () => {
  // 🔴 mutación: `[ -f "$T" ] || continue` → una suite que desapareció del disco (o un
  //    agent-skills sin instalar) deja el gate en verde habiendo medido MENOS de lo declarado.
  //    «No pude mirar» y «miré y está bien» no se escriben igual.
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/a.test.js' },
    { raiz: 'agent-skills', ruta: 'x/tests/no-existe.test.js' },
  ] });
  f.escribir('arnes', 'tests/a.test.js', 'process.exit(0)');
  const r = correr(f.repo, f.skills, path.join(f.root, 'out.json'));
  assert.notEqual(r.status, 0, 'una suite declarada que no está tiene que poner el gate en rojo');
  assert.equal(r.resumen.ausentes.length, 1);
  assert.match(r.resumen.ausentes[0], /no-existe\.test\.js$/);
  assert.equal(r.resumen.verdes, 1, 'la que sí estaba se corrió igual');
});

// Una suite de node:test de juguete: `casos` es una lista de 'pasa' | 'falla' | ['salta', motivo] | ['pendiente', motivo].
const suiteDeNode = (casos) => ["const { test } = require('node:test');",
  ...casos.map((c, i) => (c === 'pasa' ? `test('c${i}', () => {});`
    : c === 'falla' ? `test('c${i}', () => { throw new Error('mal'); });`
      : `test('c${i}', { ${c[0] === 'salta' ? 'skip' : 'todo'}: ${JSON.stringify(c[1])} }, () => {});`))].join('\n');

test('T-1694 RunSuites_AllSkipped_NotMeasuredWithReason — una suite que sale 0 sin ejecutar ninguna prueba sale «no medida» con su motivo, nunca verde', () => {
  // 🔴 mutación: no mirar `nadaEjecutado` al terminar (o contarla verde) → la suite salteada entera da «ok» y exit 0, como
  //    el laboratorio de Windows en una Mac sin pwsh (19/12/2026).
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/lab.test.js' },
    { raiz: 'arnes', ruta: 'tests/pendiente.test.js' },
    { raiz: 'arnes', ruta: 'tests/una-corre.test.js' },
  ] });
  f.escribir('arnes', 'tests/lab.test.js', suiteDeNode([['salta', 'NO MEDIDO — sin pwsh: la página pide PowerShell 7'], ['salta', 'NO MEDIDO — sin pwsh']]));
  f.escribir('arnes', 'tests/pendiente.test.js', suiteDeNode([['pendiente', 'falta escribirla']]));
  f.escribir('arnes', 'tests/una-corre.test.js', suiteDeNode(['pasa', ['salta', 'sólo en Windows']]));
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const out = path.join(f.root, 'out.json');
  const r = spawnSync('node', [RUNNER, f.repo, out, '--skills', f.skills], { encoding: 'utf8', env });
  const resumen = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(r.status, 1, `no medida no es verde: ${r.stdout}${r.stderr}`);
  assert.equal(resumen.corridas, 3);
  assert.equal(resumen.verdes, 1, 'la que ejecutó una prueba sigue verde aunque saltee otra');
  const lab = path.join(f.repo, 'scripts', 'tests', 'lab.test.js');
  const pend = path.join(f.repo, 'scripts', 'tests', 'pendiente.test.js');
  assert.deepEqual(resumen.unmeasured_suites, [
    { suite: lab, reason: 'no ejecutó ninguna prueba: sus 2 pruebas se saltearon (NO MEDIDO — sin pwsh: la página pide PowerShell 7)' },
    { suite: pend, reason: 'no ejecutó ninguna prueba: su única prueba se salteó (falta escribirla)' },
  ]);
  assert.deepEqual(resumen.ausentes, [lab, pend], 'cuentan como ausentes: no medido no es verde');
  assert.deepEqual(resumen.suites.map((s) => [path.basename(s.ruta), s.exit, s.no_medida === true]),
    [['lab.test.js', 0, true], ['pendiente.test.js', 0, true], ['una-corre.test.js', 0, false]]);
  assert.match(r.stdout, /^NO MEDIDA lab\.test\.js — no ejecutó ninguna prueba: sus 2 pruebas se saltearon \(NO MEDIDO — sin pwsh/m, 'lo dice al terminar la suite');
  assert.match(r.stdout, /3 corridas · 1 verdes · 0 rojas · 2 ausentes \(2 no medidas: todas sus pruebas salteadas\)/, 'y en el total, con el motivo');
  assert.doesNotMatch(r.stdout, /^ok\s+lab\.test\.js/m, 'nunca «ok»');
});

test('T-1694 RunSuites_AllSkipped_Declared_NotRunWithoutBlocking — la que declara lo que necesita, o está en la lista de su plataforma, sale «sin ejecutar»: nombrada, no verde, no frena', () => {
  // 🔴 mutación: no mirar `requiere` ni la lista de la plataforma → npm-published (requiere red) deja rojo cada pedido
  //    que sube la versión, y Windows queda rojo fijo en las tres suites que su lista declara. Al revés: contarlas
  //    verdes, o no nombrarlas.
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/con-red.test.js', requiere: ['red'] },
    { raiz: 'arnes', ruta: 'tests/de-otra-plataforma.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/verde.test.js', requiere: [] },
  ] });
  f.escribir('arnes', 'tests/con-red.test.js', suiteDeNode([['salta', 'NO MEDIDO: todavía no está publicada']]));
  f.escribir('arnes', 'tests/de-otra-plataforma.test.js', suiteDeNode([['salta', 'el armado corre en otra plataforma']]));
  f.escribir('arnes', 'tests/verde.test.js', suiteDeNode(['pasa']));
  f.escribir('arnes', 'tests/skips-baseline.json', JSON.stringify({ plataformas: { [process.platform]: { sin_ejecutar: ['tests/de-otra-plataforma.test.js'] } } }));
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const out = path.join(f.root, 'out.json');
  const r = spawnSync('node', [RUNNER, f.repo, out, '--skills', f.skills], { encoding: 'utf8', env });
  const resumen = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(r.status, 0, `lo declarado no frena: ${r.stdout}${r.stderr}`);
  assert.equal(resumen.verdes, 1, 'pero no cuenta verde');
  assert.deepEqual(resumen.unmeasured_suites, []);
  assert.deepEqual(resumen.ausentes, []);
  const t = (n) => path.join(f.repo, 'scripts', 'tests', n);
  assert.deepEqual(resumen.not_run_suites, [
    { suite: t('con-red.test.js'), reason: 'no ejecutó ninguna prueba: su única prueba se salteó (NO MEDIDO: todavía no está publicada) — requiere red',
      entrada: { raiz: 'arnes', ruta: 'tests/con-red.test.js' } },
    { suite: t('de-otra-plataforma.test.js'), reason: `no ejecutó ninguna prueba: su única prueba se salteó (el armado corre en otra plataforma) — declarada sin ejecutar en ${process.platform} (scripts/tests/skips-baseline.json)`,
      entrada: { raiz: 'arnes', ruta: 'tests/de-otra-plataforma.test.js' } },
  ]);
  assert.match(r.stdout, /^SIN EJECUTAR con-red\.test\.js — /m, 'lo dice');
  assert.match(r.stdout, /3 corridas · 1 verdes · 0 rojas · 0 ausentes · 2 sin ejecutar \(declaradas: no cuentan verdes\)/);
  // la misma suite de otra plataforma, sin la línea de base: no la declaró nadie, y es rojo
  fs.rmSync(path.join(f.repo, 'scripts', 'tests', 'skips-baseline.json'));
  const r2 = spawnSync('node', [RUNNER, f.repo, out, '--skills', f.skills], { encoding: 'utf8', env });
  const resumen2 = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(r2.status, 1, `sin declararla, no medida es rojo: ${r2.stdout}`);
  assert.deepEqual(resumen2.ausentes, [t('de-otra-plataforma.test.js')]);
  assert.deepEqual(resumen2.not_run_suites.map((u) => path.basename(u.suite)), ['con-red.test.js']);
});

test('T-1694 RunSuites_SuiteOnly_NotRun_SameRule — sola (`--suite`), la declarada que no ejecutó nada tampoco frena, y queda nombrada', () => {
  // 🔴 mutación: salir distinto de 0 con `--suite` → la repetición de una roja declarada queda trabada (la completa no
  //    arranca con repeticiones pendientes, vuelta 3 de Fable); o no nombrarla en `not_run_suites`.
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/con-red.test.js', requiere: ['red'] }] });
  f.escribir('arnes', 'tests/con-red.test.js', suiteDeNode([['salta', 'NO MEDIDO: sin red']]));
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const out = path.join(f.root, 'out.json');
  const r = spawnSync('node', [RUNNER, f.repo, out, '--skills', f.skills, '--suite', 'tests/con-red.test.js'], { encoding: 'utf8', env });
  const resumen = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.equal(resumen.verdes, 0, 'no cuenta verde');
  assert.deepEqual(resumen.not_run_suites.map((u) => path.basename(u.suite)), ['con-red.test.js']);
  assert.match(r.stdout, /^SIN EJECUTAR con-red\.test\.js — .*requiere red$/m);
});

test('T-1694 FailedFirstMerge_NotRun_LatestWins — al juntar, la que volvió a correr sale de «sin ejecutar» y ninguna va dos veces', () => {
  // 🔴 mutación: juntar las dos listas sin filtrar → la que midió en lo nuevo sigue nombrada «sin ejecutar», o va dos veces.
  const { merge } = require(path.join(__dirname, '..', 'lib', 'failed-first.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-merge-nr-'));
  const ent = (n) => ({ raiz: 'arnes', ruta: `tests/${n}.test.js` });
  const nr = (n, base) => ({ suite: `${base}/scripts/tests/${n}.test.js`, reason: 'no ejecutó ninguna prueba: su única prueba se salteó (x) — requiere red', entrada: ent(n) });
  fs.writeFileSync(path.join(dir, 'resumen.json'), JSON.stringify({ suites: [], fallas: [], ausentes: [], not_run_suites: [nr('a', '/viejo'), nr('b', '/viejo')] }));
  fs.writeFileSync(path.join(dir, 'repetidas.json'), '{}');
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ at: '2026-12-20T00:00:00Z', origen: 'verde' }));
  const nueva = { suites: [{ ruta: '/nuevo/scripts/tests/a.test.js', exit: 0, ms: 1, entrada: ent('a') }, { ruta: '/nuevo/scripts/tests/b.test.js', exit: 0, ms: 1, entrada: ent('b'), no_medida: true }],
    fallas: [], ausentes: [], not_run_suites: [nr('b', '/nuevo')] };
  const out = merge({ dir, newSummary: nueva });
  assert.deepEqual(out.not_run_suites.map((u) => u.suite), ['/nuevo/scripts/tests/b.test.js'], 'a midió en lo nuevo; b va una vez, la nueva');
  assert.equal(out.verdes, 1);
});

test('T-1694 RunSuites_AllSkipped_WithCoverage — con la cobertura pedida, la salteada entera tampoco es verde', () => {
  // 🔴 mutación: leer el resumen sólo sin el envoltorio de cobertura → con --coverage la salteada vuelve a dar verde.
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/lab.test.js' }] });
  f.escribir('arnes', 'tests/lab.test.js', suiteDeNode([['salta', 'NO MEDIDO — sin pwsh']]));
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_V8_COVERAGE;
  const out = path.join(f.root, 'out.json');
  const r = spawnSync('node', [RUNNER, f.repo, out, '--skills', f.skills, '--coverage', path.join(f.root, 'cov')], { encoding: 'utf8', env });
  const resumen = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(r.status, 1, `${r.stdout}${r.stderr}`);
  assert.equal(resumen.verdes, 0);
  assert.match(resumen.unmeasured_suites[0].reason, /^no ejecutó ninguna prueba: su única prueba se salteó \(NO MEDIDO — sin pwsh\)$/);
});

test('T-1694 nadaEjecutado — lee el resumen de node:test en sus dos formas y no adivina', () => {
  // 🔴 mutación: contar `todo` como ejecutada, aceptar un resumen que no cuadra, o leer el primer resumen y no el último.
  const { nadaEjecutado } = require(RUNNER);
  const spec = (t, p, f, s, td = 0) => `ℹ tests ${t}\nℹ suites 0\nℹ pass ${p}\nℹ fail ${f}\nℹ cancelled 0\nℹ skipped ${s}\nℹ todo ${td}\nℹ duration_ms 3\n`;
  assert.deepEqual(nadaEjecutado(`﹣ caso (0.3ms) # NO MEDIDO — sin pwsh\n${spec(1, 0, 0, 1)}`), { tests: 1, salteadas: 1, motivo: 'NO MEDIDO — sin pwsh' });
  assert.deepEqual(nadaEjecutado('TAP version 13\nok 1 - caso # SKIP sin git\n1..1\n# tests 1\n# pass 0\n# fail 0\n# skipped 1\n'),
    { tests: 1, salteadas: 1, motivo: 'sin git' }, 'TAP, el de los Node viejos o con --test-reporter=tap');
  assert.deepEqual(nadaEjecutado(`\x1b[34mℹ tests 2\x1b[39m\n\x1b[34mℹ pass 0\x1b[39m\n\x1b[34mℹ fail 0\x1b[39m\n\x1b[34mℹ skipped 1\x1b[39m\n\x1b[34mℹ todo 1\x1b[39m\n`),
    { tests: 2, salteadas: 2, motivo: null }, 'con color, y sin un renglón de salto que se lea: sin motivo');
  assert.equal(nadaEjecutado(spec(2, 1, 0, 1)), null, 'ejecutó una');
  assert.equal(nadaEjecutado(spec(1, 0, 1, 0)), null, 'una roja la juzga su código de salida');
  assert.equal(nadaEjecutado(spec(3, 0, 0, 1)), null, 'un resumen que no cuadra no se adivina');
  assert.equal(nadaEjecutado(spec(1, 1, 0, 1)), null, 'tampoco uno que suma de más (1 prueba, 1 pasó y 1 salteada)');
  assert.equal(nadaEjecutado(spec(0, 0, 0, 0)), null, 'sin pruebas no es «todas salteadas»');
  assert.equal(nadaEjecutado('todo bien\n'), null, 'sin resumen: no es de node:test');
  assert.equal(nadaEjecutado(`${spec(1, 0, 0, 1)}${spec(5, 5, 0, 0)}`), null, 'vale el último resumen, el de la suite');
  assert.equal(nadaEjecutado(`${spec(5, 5, 0, 0)}${spec(1, 0, 0, 1)}`).tests, 1);
});

test('T-1694 FailedFirstMerge_NotMeasuredSuite_NotCountedGreen — al juntar la completa con sus repeticiones, la no medida no cuenta verde', () => {
  // 🔴 mutación: contar verdes por `exit === 0` sin mirar `no_medida` (lib/failed-first.js `merge`) → la salteada entera
  //    salió 0 y el juntado la sumaba a las verdes.
  const { merge, mergedRed } = require(path.join(__dirname, '..', 'lib', 'failed-first.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-merge-'));
  const lab = { ruta: '/r/scripts/tests/lab.test.js', exit: 0, ms: 5, entrada: { raiz: 'arnes', ruta: 'tests/lab.test.js' }, no_medida: true };
  const ok = { ruta: '/r/scripts/tests/ok.test.js', exit: 0, ms: 5, entrada: { raiz: 'arnes', ruta: 'tests/ok.test.js' } };
  fs.writeFileSync(path.join(dir, 'resumen.json'), JSON.stringify({ suites: [lab, ok], fallas: [], ausentes: [lab.ruta],
    unmeasured_suites: [{ suite: lab.ruta, reason: 'no ejecutó ninguna prueba: su única prueba se salteó (sin pwsh)' }] }));
  fs.writeFileSync(path.join(dir, 'repetidas.json'), '{}');
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ at: '2026-12-20T00:00:00Z', origen: 'roja' }));
  const out = merge({ dir });
  assert.equal(out.corridas, 2);
  assert.equal(out.verdes, 1, 'sólo la que midió');
  assert.equal(mergedRed(out), true, 'y el juntado sigue rojo: no medido no es verde');
});

test('sin suites.json legible → exit 3 y NO escribe un resumen verde', () => {
  // 🔴 mutación: tratar un JSON roto como lista vacía → «0 suites, 0 rojas», verde, sin haber
  //    corrido nada. Es el cero falso que el arnés persigue en todos lados.
  const f = armar({ diarias: [] });
  fs.writeFileSync(path.join(f.repo, 'scripts', 'tests', 'suites.json'), '{ esto no es json');
  const out = path.join(f.root, 'out.json');
  const r = correr(f.repo, f.skills, out);
  assert.equal(r.status, 3, `esperaba 3 (no pude medir) y salió ${r.status}`);
  assert.ok(!r.resumen || r.resumen.verdes === undefined || r.resumen.no_medido,
    'no puede quedar un resumen que se lea como verde');
});

test('las semanales también entran: la lista es TODA la de suites.json', () => {
  // 🔴 mutación: leer sólo `diarias` → la semanal desaparece del gate y nadie lo nota.
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/a.test.js' }],
    semanales: [{ raiz: 'arnes', ruta: 'tests/semanal.test.sh' }] });
  f.escribir('arnes', 'tests/a.test.js', 'process.exit(0)');
  f.escribir('arnes', 'tests/semanal.test.sh', 'exit 1');
  const r = correr(f.repo, f.skills, path.join(f.root, 'out.json'));
  assert.notEqual(r.status, 0);
  assert.equal(r.resumen.corridas, 2, 'la semanal se corrió');
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// En paralelo, con diferidas y exclusivas. En serie el gate del arnés tarda más de 45 minutos. Estas pruebas fijan que
// el paralelo da el MISMO resultado: mismas rojas, mismo orden del resumen, nada huérfano al cortar, «no pude mirar» ≠ verde.
// Las suites de mentira anotan inicio y fin en un archivo compartido: el solapamiento se mide de ahí,
// no de la salida del runner.
// ═══════════════════════════════════════════════════════════════════════════════════════════════
const { spawn } = require('child_process');

const MS = "perl -MTime::HiRes=time -e 'printf \"%d\\n\", time*1000'";

/** Suite .sh que anota `<nombre> start|end <ms>` en LOG y duerme `secs`; sale `exit`. */
function timedSuite(log, name, secs, exit = 0) {
  return `echo "${name} start $(${MS})" >> "${log}"\nsleep ${secs}\necho "${name} end $(${MS})" >> "${log}"\nexit ${exit}\n`;
}

/** Intervalos por suite y concurrencia máxima, leídos del log compartido. */
function intervals(log) {
  const by = {};
  for (const l of fs.readFileSync(log, 'utf8').split('\n').filter(Boolean)) {
    const [name, kind, ms] = l.split(' ');
    (by[name] = by[name] || {})[kind] = Number(ms);
  }
  const ev = [];
  for (const [name, iv] of Object.entries(by)) { ev.push([iv.start, 1, name]); ev.push([iv.end, -1, name]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0; let max = 0;
  for (const [, d] of ev) { cur += d; max = Math.max(max, cur); }
  return { by, max };
}

function runWith(f, { env = {}, touched = null } = {}) {
  const out = path.join(f.root, 'out.json');
  const args = [RUNNER, f.repo, out, '--skills', f.skills];
  if (touched) {
    const tf = path.join(f.root, 'touched.json');
    fs.writeFileSync(tf, JSON.stringify(touched));
    args.push('--touched', tf);
  }
  const r = spawnSync('node', args, { encoding: 'utf8', env: { ...process.env, ...env } });
  const resumen = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, resumen };
}

const PUB = ['scripts/lab-pub/**'];
function deferrableLab() {
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/verde.test.sh' },
    { raiz: 'arnes', ruta: 'tests/diferible.test.sh', gate_only_when_touching: PUB },
  ] });
  f.escribir('arnes', 'tests/verde.test.sh', 'exit 0');
  f.escribir('arnes', 'tests/diferible.test.sh', 'echo "corrió la diferible"; exit 1');
  return f;
}

test('T6 RunSuites_DefersWhenNotTouching — la story no toca la carpeta: la suite no corre y queda dicho por qué', () => {
  // 🔴 mutación: ignorar `gate_only_when_touching` → la diferible corre (exit 1) y el gate queda en rojo.
  const f = deferrableLab();
  const r = runWith(f, { touched: { known: true, files: ['scripts/hooks/x.js'] } });
  assert.equal(r.status, 0, `esperaba 0: ${r.stdout}${r.stderr}`);
  assert.equal(r.resumen.corridas, 1);
  assert.equal(r.resumen.deferred_suites.length, 1);
  assert.match(r.resumen.deferred_suites[0].suite, /diferible\.test\.sh$/);
  assert.match(r.resumen.deferred_suites[0].reason, /scripts\/lab-pub\/\*\*/);
  assert.match(r.stdout, /diferible\.test\.sh/, 'el gate lo dice en su salida');
});

test('T7 RunSuites_RunsDeferrableWhenTouching — la story toca la carpeta: corre y su rojo cuenta', () => {
  // 🔴 mutación: diferir siempre → una story de publicación cierra sin exportador-real.
  const f = deferrableLab();
  // un archivo de laboratorio que no existe en el arnés: la copia pública traduce las rutas reales ya mudadas
  const r = runWith(f, { touched: { known: true, files: ['scripts/lab-pub/lab-tool.js'] } });
  assert.equal(r.status, 1);
  assert.equal(r.resumen.deferred_suites.length, 0);
  assert.match(r.resumen.fallas[0].ruta, /diferible\.test\.sh$/);
});

test('T7b RunSuites_RunsDeferrableWhenItsOwnFileIsTouched — editar la propia suite la hace correr aunque no toque su carpeta', () => {
  // Las suites lentas del arnés son diferibles: una tanda que sólo cambia la prueba no puede cerrar sin haberla corrido.
  // 🔴 mutación: decidir sólo por `gate_only_when_touching` → la suite editada se difiere.
  const f = deferrableLab();
  const r = runWith(f, { touched: { known: true, files: ['scripts/tests/diferible.test.sh'] } });
  assert.equal(r.status, 1, `esperaba que corra (y salga roja): ${r.stdout}${r.stderr}`);
  assert.equal(r.resumen.deferred_suites.length, 0);
});

// Una suite PARTIDA (`<suite>.p<k>.test.*`, una línea que carga el archivo entero) se registra por sus partes.
// «Editar la propia suite» es editar el entero, donde viven sus casos.
// 🔴 mutación: tomar «la propia suite» como sólo la parte → tocar el archivo entero difiere todas sus partes.
test('T7c RunSuites_PartitionedSuite_WholeFileTouched_RunsItsParts — editar el archivo entero de una suite partida corre sus partes', () => {
  const lab = () => {
    const f = armar({ diarias: [
      { raiz: 'arnes', ruta: 'tests/verde.test.sh' },
      { raiz: 'arnes', ruta: 'tests/partida.p1.test.sh', gate_only_when_touching: PUB },
      { raiz: 'arnes', ruta: 'tests/partida.p2.test.sh', gate_only_when_touching: PUB },
    ] });
    f.escribir('arnes', 'tests/verde.test.sh', 'exit 0');
    f.escribir('arnes', 'tests/partida.test.sh', 'echo "corrió la partida"; exit 1');
    for (const k of [1, 2]) f.escribir('arnes', `tests/partida.p${k}.test.sh`, 'exec bash "$(dirname "$0")/partida.test.sh"');
    return f;
  };
  // (una de consola: su archivo entero y la biblioteca de consola; el reparto por duración es de las de Node)
  for (const file of ['scripts/tests/partida.test.sh', 'scripts/tests/lib/suite-parts.sh']) {
    const r = runWith(lab(), { touched: { known: true, files: [file] } });
    assert.equal(r.status, 1, `${file}: esperaba que corran las partes (y salgan rojas): ${r.stdout}${r.stderr}`);
    assert.equal(r.resumen.deferred_suites.length, 0, `${file}: ninguna parte diferida`);
  }
  // el espejo: lo que no la toca la sigue difiriendo
  const other = runWith(lab(), { touched: { known: true, files: ['scripts/hooks/x.js'] } });
  assert.equal(other.status, 0, other.stdout + other.stderr);
  assert.equal(other.resumen.deferred_suites.length, 2);
  // el archivo entero BORRADO o movido también es «lo propio»: sus partes corren (y salen rojas) en vez de diferirse
  const gone = lab();
  fs.rmSync(path.join(gone.repo, 'scripts', 'tests', 'partida.test.sh'));
  const r = runWith(gone, { touched: { known: true, files: ['scripts/tests/partida.test.sh'] } });
  assert.notEqual(r.status, 0, `el entero se fue: sus partes corren y fallan\n${r.stdout}${r.stderr}`);
  assert.equal(r.resumen.deferred_suites.length, 0);
});

// Una partida de NODE suma, a lo propio, el reparto por duración (suite-parts.json).
test('T7c — una suite partida de Node: su archivo entero, la biblioteca de Node y el reparto por duración la corren', () => {
  const lab = () => {
    const f = armar({ diarias: [
      { raiz: 'arnes', ruta: 'tests/nodal.p1.test.js', gate_only_when_touching: PUB },
      { raiz: 'arnes', ruta: 'tests/nodal.p2.test.js', gate_only_when_touching: PUB },
    ] });
    f.escribir('arnes', 'tests/nodal.test.js', "console.log('corrió la partida de Node'); process.exit(1);\n");
    for (const k of [1, 2]) f.escribir('arnes', `tests/nodal.p${k}.test.js`, "require('./nodal.test.js');\n");
    return f;
  };
  for (const file of ['scripts/tests/nodal.test.js', 'scripts/tests/lib/suite-parts.js', 'scripts/tests/suite-parts.json']) {
    const r = runWith(lab(), { touched: { known: true, files: [file] } });
    assert.equal(r.status, 1, `${file}: esperaba que corran las partes (y salgan rojas): ${r.stdout}${r.stderr}`);
    assert.equal(r.resumen.deferred_suites.length, 0, `${file}: ninguna parte diferida`);
  }
  // la biblioteca de consola no es de una partida de Node
  const sh = runWith(lab(), { touched: { known: true, files: ['scripts/tests/lib/suite-parts.sh'] } });
  assert.equal(sh.resumen.deferred_suites.length, 2, sh.stdout);
});

test('T8 RunSuites_UnknownTouched_RunsAll — sin datos de lo tocado (o known:false), corre todo', () => {
  // 🔴 mutación: tratar «sin --touched» o `known:false` como «no toca» → se difiere sin haber mirado.
  const f1 = deferrableLab();
  const sin = runWith(f1);
  assert.equal(sin.status, 1, 'sin --touched la diferible corre');
  const f2 = deferrableLab();
  const nose = runWith(f2, { touched: { known: false, files: [], reason: 'git falló' } });
  assert.equal(nose.status, 1, 'con known:false la diferible corre');
  assert.match(nose.stdout + nose.stderr, /git falló/, 'y el motivo se dice');
});

test('T28 RunSuites_BrokenTouchedFile_RunsAll — un --touched ilegible, inexistente o con otra forma también es «no sé»: corre todo y lo dice', () => {
  // 🔴 mutación (TEST-W4): tratar un JSON roto como lista vacía → «no toca» → difiere.
  const casos = [
    ['roto', (tf) => fs.writeFileSync(tf, '{ esto no es json')],
    ['inexistente', (tf) => { try { fs.unlinkSync(tf); } catch { /* no estaba */ } }],
    ['otra forma', (tf) => fs.writeFileSync(tf, JSON.stringify({ files: 'scripts/hooks/x.js' }))],
  ];
  for (const [nombre, preparar] of casos) {
    const f = deferrableLab();
    const tf = path.join(f.root, 'touched.json');
    preparar(tf);
    const out = path.join(f.root, 'out.json');
    const r = spawnSync('node', [RUNNER, f.repo, out, '--skills', f.skills, '--touched', tf], { encoding: 'utf8' });
    assert.equal(r.status, 1, `con un --touched ${nombre} la diferible corre (y sale roja)`);
    assert.match(r.stdout + r.stderr, /no pude saber qué archivos toca la story/, `con un --touched ${nombre} lo dice`);
  }
});

test('T27 RunSuites_CannotWriteSummaryEarly_Exit3 —si no puede escribir el resumen en una salida temprana, sale 3 y lo dice', () => {
  // 🔴 mutación: las salidas tempranas llaman a escribir() de forma
  //    síncrona fuera de la promesa → la excepción se escapa con exit 1 y un stack, no «no pude medir».
  const f = armar({ diarias: [] });
  fs.writeFileSync(path.join(f.repo, 'scripts', 'tests', 'suites.json'), '{ esto no es json');
  const out = path.join(f.root, 'no-es-carpeta');
  fs.writeFileSync(out, 'un archivo, no una carpeta');
  const r = spawnSync('node', [RUNNER, f.repo, path.join(out, 'out.json'), '--skills', f.skills], { encoding: 'utf8' });
  assert.equal(r.status, 3, `esperaba 3 y salió ${r.status}: ${r.stderr}`);
  assert.match(r.stderr, /falló antes de dejar el resumen/);
});

test('T9 RunSuites_AllSuitesOverride_RunsAll — TYCON_GATE_ALL_SUITES=1 corre todo como antes', () => {
  // 🔴 mutación: leer la variable con otro nombre, o no leerla.
  const f = deferrableLab();
  const r = runWith(f, { env: { TYCON_GATE_ALL_SUITES: '1' }, touched: { known: true, files: [] } });
  assert.equal(r.status, 1);
  assert.equal(r.resumen.deferred_suites.length, 0);
});

test('T10 RunSuites_MaxConcurrencyIsW — nunca más de W a la vez, y sí W', () => {
  // 🔴 mutación: seguir en serie (máximo 1) o lanzar todas juntas (máximo 6).
  const names = ['a', 'b', 'c', 'd', 'e', 'f'];
  const f = armar({ diarias: names.map((n) => ({ raiz: 'arnes', ruta: `tests/${n}.test.sh` })) });
  const log = path.join(f.root, 'log.txt');
  for (const n of names) f.escribir('arnes', `tests/${n}.test.sh`, timedSuite(log, n, 0.4));
  const r = runWith(f, { env: { TYCON_SUITES_MAX_WORKERS: '2' } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.resumen.workers, 2);
  assert.equal(intervals(log).max, 2, 'la concurrencia medida es exactamente 2');
  assert.ok(typeof r.resumen.wall_ms === 'number' && r.resumen.wall_ms > 0);
});

test('T11 RunSuites_SummaryInListOrder — el resumen sigue el orden de la lista, no el de llegada', () => {
  // 🔴 mutación: empujar al resumen cuando cada una termina → la lenta del principio queda última.
  const f = armar({ diarias: ['lenta', 'r1', 'r2'].map((n) => ({ raiz: 'arnes', ruta: `tests/${n}.test.sh` })) });
  const log = path.join(f.root, 'log.txt');
  f.escribir('arnes', 'tests/lenta.test.sh', timedSuite(log, 'lenta', 0.8));
  f.escribir('arnes', 'tests/r1.test.sh', timedSuite(log, 'r1', 0.1));
  f.escribir('arnes', 'tests/r2.test.sh', timedSuite(log, 'r2', 0.1));
  const r = runWith(f, { env: { TYCON_SUITES_MAX_WORKERS: '3' } });
  assert.deepEqual(r.resumen.suites.map((s) => path.basename(s.ruta)), ['lenta.test.sh', 'r1.test.sh', 'r2.test.sh']);
  for (const k of ['corridas', 'verdes', 'fallas', 'ausentes', 'suites', 'workers', 'wall_ms', 'deferred_suites']) {
    assert.ok(k in r.resumen, `el resumen trae «${k}»`);
  }
  assert.ok(r.resumen.suites.every((s) => typeof s.exit === 'number' && typeof s.ms === 'number'));
});

test('T12 RunSuites_ExclusiveRunsAlone — la exclusiva corre sola, después del tramo paralelo', () => {
  // 🔴 mutación: ignorar `exclusive` → se solapa con las otras.
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/x.test.sh', exclusive: true },
    { raiz: 'arnes', ruta: 'tests/p1.test.sh' },
    { raiz: 'arnes', ruta: 'tests/p2.test.sh' },
    { raiz: 'arnes', ruta: 'tests/p3.test.sh' },
  ] });
  const log = path.join(f.root, 'log.txt');
  f.escribir('arnes', 'tests/x.test.sh', timedSuite(log, 'x', 0.3));
  for (const n of ['p1', 'p2', 'p3']) f.escribir('arnes', `tests/${n}.test.sh`, timedSuite(log, n, 0.4));
  const r = runWith(f, { env: { TYCON_SUITES_MAX_WORKERS: '3' } });
  assert.equal(r.status, 0, r.stderr);
  const { by } = intervals(log);
  const lastParallelEnd = Math.max(by.p1.end, by.p2.end, by.p3.end);
  assert.ok(by.x.start >= lastParallelEnd, `la exclusiva arrancó (${by.x.start}) antes de que terminara el tramo paralelo (${lastParallelEnd})`);
  assert.equal(path.basename(r.resumen.suites[0].ruta), 'x.test.sh', 'y el resumen conserva el orden de la lista');
});

test('T13 RunSuites_RedDoesNotStopOthers — roja, ausente y matada por señal cuentan; las verdes corren igual', (t) => {
  // 🔴 mutación: cortar al primer rojo (Promise.all que rechaza) → las verdes de atrás no corren.
  // En Windows la matada por señal no se mide (lo dice el diagnóstico); la roja, la ausente y las verdes sí
  const sinSenales = process.platform === 'win32';
  if (sinSenales) t.diagnostic('NO MEDIDO en Windows: la suite matada por señal — Windows no tiene señales POSIX, un kill -9 de bash no llega como señal al corredor');
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/roja.test.sh' },
    { raiz: 'arnes', ruta: 'tests/no-existe.test.sh' },
    ...(sinSenales ? [] : [{ raiz: 'arnes', ruta: 'tests/matada.test.sh' }]),
    { raiz: 'arnes', ruta: 'tests/v1.test.sh' },
    { raiz: 'arnes', ruta: 'tests/v2.test.sh' },
  ] });
  f.escribir('arnes', 'tests/roja.test.sh', 'echo "falló la roja" >&2; exit 5');
  f.escribir('arnes', 'tests/matada.test.sh', 'kill -9 $$');
  f.escribir('arnes', 'tests/v1.test.sh', 'sleep 0.2; exit 0');
  f.escribir('arnes', 'tests/v2.test.sh', 'sleep 0.2; exit 0');
  const r = runWith(f, { env: { TYCON_SUITES_MAX_WORKERS: '2' } });
  assert.equal(r.status, 1);
  assert.equal(r.resumen.verdes, 2);
  assert.equal(r.resumen.ausentes.length, 1);
  const roja = r.resumen.fallas.find((x) => /roja/.test(x.ruta));
  assert.equal(roja.exit, 5);
  assert.match(roja.cola, /falló la roja/);
  if (!sinSenales) assert.equal(r.resumen.fallas.find((x) => /matada/.test(x.ruta)).exit, 124);
});

test('T14 RunSuites_InterruptKillsChildren — cortar el runner no deja suites huérfanas ni un resumen verde', { skip: process.platform === 'win32' && 'Windows no tiene señales POSIX: SIGTERM mata al corredor sin correr su manejador' }, async () => {
  // 🔴 mutación: no manejar SIGTERM → el runner muere y las suites (y sus hijos) siguen corriendo.
  const f = armar({ diarias: ['s1', 's2'].map((n) => ({ raiz: 'arnes', ruta: `tests/${n}.test.sh` })) });
  const pids = path.join(f.root, 'pids.txt');
  for (const n of ['s1', 's2']) {
    f.escribir('arnes', `tests/${n}.test.sh`, `echo $$ >> "${pids}"\nsleep 30 &\necho $! >> "${pids}"\nwait\n`);
  }
  const out = path.join(f.root, 'out.json');
  const child = spawn('node', [RUNNER, f.repo, out, '--skills', f.skills],
    { env: { ...process.env, TYCON_SUITES_MAX_WORKERS: '2' }, stdio: 'ignore' });
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    await new Promise((res) => setTimeout(res, 100));
    if (fs.existsSync(pids) && fs.readFileSync(pids, 'utf8').trim().split('\n').length >= 4) break;
  }
  const code = await new Promise((res) => { child.on('exit', (c, s) => res(c === null ? s : c)); child.kill('SIGTERM'); });
  assert.notEqual(code, 0, 'el runner cortado no sale 0');
  await new Promise((res) => setTimeout(res, 300));
  const vivos = fs.readFileSync(pids, 'utf8').trim().split('\n').map(Number)
    .filter((pid) => { try { process.kill(pid, 0); return true; } catch { return false; } });
  vivos.forEach((pid) => { try { process.kill(pid, 'SIGKILL'); } catch { /* ya murió */ } });
  assert.deepEqual(vivos, [], 'ninguna suite ni hijo de suite sigue vivo');
  const resumen = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.match(resumen.no_medido || '', /interrumpida/);
});

test('T15 RunSuites_MalformedFields_Conservative — un campo mal formado hace lo seguro y avisa con el nombre', () => {
  // 🔴 mutación: `if (s.exclusive === true)` → «si» corre en paralelo; `includes` sobre un string → difiere.
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/rara.test.sh', exclusive: 'si' },
    { raiz: 'arnes', ruta: 'tests/mal-patron.test.sh', gate_only_when_touching: 'scripts/lab-pub' },
    { raiz: 'arnes', ruta: 'tests/p1.test.sh' },
  ] });
  const log = path.join(f.root, 'log.txt');
  f.escribir('arnes', 'tests/rara.test.sh', timedSuite(log, 'rara', 0.3));
  f.escribir('arnes', 'tests/mal-patron.test.sh', timedSuite(log, 'malpatron', 0.3));
  f.escribir('arnes', 'tests/p1.test.sh', timedSuite(log, 'p1', 0.3));
  const r = runWith(f, { env: { TYCON_SUITES_MAX_WORKERS: '3' }, touched: { known: true, files: [] } });
  assert.equal(r.status, 0, r.stderr);
  const { by } = intervals(log);
  assert.ok(by.rara.start >= Math.max(by.p1.end, by.malpatron.end), 'exclusive mal formado → se trata como exclusiva');
  assert.ok(by.malpatron, 'patrón mal formado → no se difiere');
  assert.match(r.stderr + r.stdout, /rara\.test\.sh/);
  assert.match(r.stderr + r.stdout, /mal-patron\.test\.sh/);
});

test('T16 RunSuites_NothingLeftToRun_NotMeasured — si no queda nada para correr, no es un verde', () => {
  // 🔴 mutación: «0 corridas, 0 rojas» → exit 0.
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/diferible.test.sh', gate_only_when_touching: PUB }] });
  f.escribir('arnes', 'tests/diferible.test.sh', 'exit 0');
  const r = runWith(f, { touched: { known: true, files: [] } });
  assert.equal(r.status, 3);
  assert.ok(r.resumen.no_medido, 'el resumen dice que no midió');
});

test('T17 RunSuites_BadWorkersEnv_FallsBack — valor inválido avisa y usa el defecto; 1 es la serie de siempre', () => {
  // 🔴 mutación: `parseInt('mucho')` → NaN → 0 procesos y el runner no corre nada (o cuelga).
  // el defecto es el de la máquina (suite-workers.test.js): con 10 núcleos y carga 1, fuera de la CI, 8
  const def = 8;
  const maquina = { TYCON_FAKE_MACHINE: '10/1', CI: '', TF_BUILD: '', GITHUB_ACTIONS: '' };
  for (const bad of ['0', '-2', 'mucho']) {
    const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/a.test.sh' }] });
    f.escribir('arnes', 'tests/a.test.sh', 'exit 0');
    const r = runWith(f, { env: { TYCON_SUITES_MAX_WORKERS: bad, ...maquina } });
    assert.equal(r.status, 0);
    assert.equal(r.resumen.workers, def, `con «${bad}» usa el defecto`);
    assert.match(r.stderr, /TYCON_SUITES_MAX_WORKERS/, `con «${bad}» avisa`);
  }
  // 🔴 mutación: con W=1 lanzar igual en paralelo, o en otro orden.
  const names = ['a', 'b', 'c'];
  const f = armar({ diarias: names.map((n) => ({ raiz: 'arnes', ruta: `tests/${n}.test.sh` })) });
  const log = path.join(f.root, 'log.txt');
  for (const n of names) f.escribir('arnes', `tests/${n}.test.sh`, timedSuite(log, n, 0.1));
  const r = runWith(f, { env: { TYCON_SUITES_MAX_WORKERS: '1' } });
  const { by, max } = intervals(log);
  assert.equal(max, 1);
  assert.ok(by.a.start < by.b.start && by.b.start < by.c.start, 'arrancan en el orden de la lista');
  assert.equal(r.resumen.workers, 1);
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// En el repo unido las suites con raíz `agent-skills` viven en `<repo>/skills`. Buscarlas sólo en `TYCON_SKILLS_DIR` o en
// `~/.claude/agent-skills/skills` correría, en un clon de trabajo, las suites INSTALADAS en la máquina y el gate daría
// verde sin haber probado el cambio. Por eso la raíz la contesta la función del repo cuyas suites se corren
// (`<repo>/scripts/lib/skills-dir.js`, la misma que usan los demás lectores de suites.json): la variable › el propio
// clon si es unido › lo instalado.
// ═══════════════════════════════════════════════════════════════════════════════════════════════
const HARNESS_LIB_FILES = ['skills-dir.js', 'canonical-path.js'];
/** La biblioteca de un arnés que ya trae la regla: la variable, el clon que contiene esta prueba, o el enlace de la máquina. */
function harnessLib() {
  const cands = [process.env.TYCON_GUIDES_DIR, path.resolve(__dirname, '..', '..', '..', '..'), path.join(os.homedir(), '.claude', 'tycon-harness'), path.join(os.homedir(), '.claude', 'tycon-claude-guides')].filter(Boolean);
  for (const c of cands) {
    const lib = path.join(c, 'scripts', 'lib');
    if (!HARNESS_LIB_FILES.every((f) => fs.existsSync(path.join(lib, f)))) continue;
    if (/own-clone/.test(fs.readFileSync(path.join(lib, 'skills-dir.js'), 'utf8'))) return lib;
  }
  return null;
}
const HARNESS_LIB = harnessLib();
const NO_HARNESS = !HARNESS_LIB && 'NO MEDIDO — no encontré un arnés con «el propio clon primero» en scripts/lib/skills-dir.js (TYCON_GUIDES_DIR, el clon de esta prueba, ~/.claude/tycon-harness o el nombre viejo)';
const CANARY = 'tycon-pipeline/scripts/tests/canary.test.js';
const workClones = [];
test.after(() => { for (const d of workClones) fs.rmSync(d, { recursive: true, force: true }); });

/**
 * Un clon de trabajo de juguete y una HOME de juguete.
 *   unified:   el clon trae skills/ y agents/ (el repo unido), con la canario según `clone` ('red' | 'green')
 *   installed: la HOME trae ~/.claude/agent-skills con la canario según su valor ('red' | 'green'); false = sin instalar
 *   harness:   el clon trae scripts/lib/skills-dir.js (es el arnés); false = un repo cualquiera con suites.json
 */
function workClone({ unified = true, clone = 'red', installed = 'green', harness = true } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'suites-json-clone-')));
  workClones.push(root);
  const repo = path.join(root, 'clone');
  const home = path.join(root, 'home');
  const put = (file, body) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); };
  const canary = (where, color) => `console.error("canario ${where}: ${color === 'red' ? 'rojo a propósito' : 'verde'}"); process.exit(${color === 'red' ? 1 : 0})\n`;
  put(path.join(repo, 'scripts', 'tests', 'suites.json'), JSON.stringify({ diarias: [
    { raiz: 'arnes', ruta: 'tests/a.test.js' },
    { raiz: 'agent-skills', ruta: CANARY },
  ] }));
  put(path.join(repo, 'scripts', 'tests', 'a.test.js'), 'process.exit(0)\n');
  if (harness) for (const f of HARNESS_LIB_FILES) put(path.join(repo, 'scripts', 'lib', f), fs.readFileSync(path.join(HARNESS_LIB, f)));
  if (unified) {
    put(path.join(repo, 'skills', CANARY), canary('del CLON de trabajo', clone));
    fs.mkdirSync(path.join(repo, 'agents'), { recursive: true });
  }
  fs.mkdirSync(home, { recursive: true });
  const inst = path.join(home, '.claude', 'agent-skills', 'skills');
  if (installed) put(path.join(inst, CANARY), canary('INSTALADO', installed));
  return { root, repo, home, inst };
}
function runClone(w, { variable, extra = [] } = {}) {
  const out = path.join(w.root, 'out.json');
  const env = { ...process.env, HOME: w.home, USERPROFILE: w.home };
  delete env.TYCON_SKILLS_DIR;
  if (variable !== undefined) env.TYCON_SKILLS_DIR = variable;
  const r = spawnSync('node', [RUNNER, w.repo, out, ...extra], { encoding: 'utf8', env });
  const resumen = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, resumen };
}

test('T11 Suites_CanaryInWorkClone_RunsOwnTree_NotInstalled — sin variable ni --skills, corre la canario del CLON (roja) y no la instalada (verde)', { skip: NO_HARNESS }, () => {
  // 🔴 mutación: `env.TYCON_SKILLS_DIR || ~/.claude/agent-skills/skills` → corre la instalada, exit 0: el verde
  //    que no probó nada.
  const w = workClone();
  const r = runClone(w);
  assert.equal(r.status, 1, `con la canario del clon en rojo el gate no puede salir ${r.status}: ${r.stdout}${r.stderr}`);
  assert.equal(r.resumen.fallas.length, 1);
  assert.equal(r.resumen.fallas[0].ruta, path.join(w.repo, 'skills', CANARY), 'la que corrió es la del clon de trabajo');
  assert.match(r.resumen.fallas[0].cola, /canario del CLON de trabajo/);
  // la línea de resultado dice de qué raíz salió, y el resumen también
  assert.ok(r.stdout.includes(`raíz agent-skills: ${path.join(w.repo, 'skills')} (salió de: own-clone)`), r.stdout);
  assert.deepEqual(r.resumen.skills_root, { dir: path.join(w.repo, 'skills'), source: 'own-clone' });
});

test('T11 — el espejo: la canario del clon verde sale verde; y con dos repos físicos corre la instalada, como siempre', { skip: NO_HARNESS }, () => {
  const healthy = runClone(workClone({ clone: 'green', installed: 'red' }));
  assert.equal(healthy.status, 0, `${healthy.stdout}${healthy.stderr}`);
  assert.equal(healthy.resumen.verdes, 2);
  // el clon del arnés SIN skills/ (el layout de dos repos): nada cambia
  const w = workClone({ unified: false });
  const twoRepos = runClone(w);
  assert.equal(twoRepos.status, 0, `${twoRepos.stdout}${twoRepos.stderr}`);
  assert.deepEqual(twoRepos.resumen.skills_root, { dir: w.inst, source: 'installed' });
  assert.ok(twoRepos.stdout.includes(`raíz agent-skills: ${w.inst} (salió de: installed)`), twoRepos.stdout);
  const installedRed = runClone(workClone({ unified: false, installed: 'red' }));
  assert.equal(installedRed.status, 1, 'y si la instalada está roja, rojo');
});

test('T11 — la variable gana al propio clon; --skills gana a las dos; y un repo sin la función sigue como antes', { skip: NO_HARNESS }, () => {
  const w = workClone();
  const v = runClone(w, { variable: path.join(w.home, '.claude', 'agent-skills') });   // la variable como RAÍZ
  assert.equal(v.status, 0, `${v.stdout}${v.stderr}`);
  assert.deepEqual(v.resumen.skills_root, { dir: w.inst, source: 'variable' });
  const o = runClone(w, { variable: path.join(w.repo, 'skills'), extra: ['--skills', w.inst] });
  assert.equal(o.status, 0, `${o.stdout}${o.stderr}`);
  assert.deepEqual(o.resumen.skills_root, { dir: w.inst, source: '--skills' });
  // un repo que no es el arnés (sin scripts/lib/skills-dir.js): la variable como carpeta, o lo instalado
  const plain = workClone({ unified: false, harness: false });
  assert.deepEqual(runClone(plain).resumen.skills_root, { dir: plain.inst, source: 'installed' });
  assert.deepEqual(runClone(plain, { variable: plain.inst }).resumen.skills_root, { dir: plain.inst, source: 'variable' });
});

test('T12 Suites_MissingRoot_NotMeasuredWithReason — la raíz agent-skills no existe: «NO MEDIDA» con su motivo, nunca verde ni salteada', { skip: NO_HARNESS }, () => {
  // 🔴 mutación: `if (!fs.existsSync(ruta)) continue` → 1 corrida, 1 verde, exit 0 con la mitad sin mirar.
  const w = workClone({ unified: false, installed: false });
  const r = runClone(w);
  assert.equal(r.status, 1, 'una suite que no se pudo medir no deja el gate en verde');
  assert.equal(r.resumen.verdes, 1, 'la del arnés corrió igual');
  const reason = `la raíz agent-skills no existe: ${w.inst} (salió de: installed)`;
  assert.deepEqual(r.resumen.unmeasured_suites, [{ suite: path.join(w.inst, CANARY), reason }]);
  assert.ok(r.stdout.includes(`NO MEDIDA canary.test.js — ${reason}`), r.stdout);
  assert.match(r.stdout, /1 no medidas/);
  // quien sólo lee `ausentes` (el gate) la sigue viendo: no desaparece de ninguna cuenta
  assert.deepEqual(r.resumen.ausentes, [path.join(w.inst, CANARY)]);
  // el espejo: con la raíz en su lugar, un archivo que falta sigue siendo AUSENTE (no «no medida»)
  const f = armar({ diarias: [{ raiz: 'agent-skills', ruta: 'x/tests/no-existe.test.js' }, { raiz: 'arnes', ruta: 'tests/a.test.js' }] });
  f.escribir('arnes', 'tests/a.test.js', 'process.exit(0)');
  const a = correr(f.repo, f.skills, path.join(f.root, 'out.json'));
  assert.equal(a.status, 1);
  assert.deepEqual(a.resumen.unmeasured_suites, []);
  assert.match(a.stdout, /AUSENTE/);
});

test('T12 — si la función del repo no se deja usar, no se adivina la raíz: exit 3 y el resumen dice que no midió', { skip: NO_HARNESS }, () => {
  // 🔴 mutación: caer callado a ~/.claude/agent-skills → vuelve el verde que no probó nada.
  const w = workClone();
  fs.writeFileSync(path.join(w.repo, 'scripts', 'lib', 'skills-dir.js'), 'throw new Error("biblioteca rota a propósito")\n');
  const r = runClone(w);
  assert.equal(r.status, 3);
  assert.match(r.resumen.no_medido, /raíz de las skills/);
  assert.match(r.stderr, /biblioteca rota a propósito/);
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════
// Dos bordes del repo unido.
//
// En un clon unido, un `require` a un archivo que no existe en canonical-path.js
// no puede leerse como «el clon no es unido»: el runner diría «salió de: installed», correría la canario
// INSTALADA (verde) y saldría 0 con la del clon en rojo.
//
// «Editar la propia suite la hace correr» compara la ruta de la suite con el repo TAL COMO LLEGÓ. La raíz de las
// skills sale ya resuelta a su ruta real (el `__dirname` de skills-dir.js); si el repo llega por un enlace (el lugar
// `~/.claude/tycon-harness`, o `/tmp` en Mac, que test-gate.sh conserva con su `pwd`), la ruta propia daría
// `../../…`, no coincidiría con lo tocado y la suite editada se DIFERIRÍA con el gate en verde. Lo mismo al revés: el repo
// por su ruta real y la raíz de las skills por el enlace instalado (`--skills` o la variable).
// ═══════════════════════════════════════════════════════════════════════════════════════════════

test('5b-19 Suites_NeighborPresentButBroken_NotMeasured — un require roto en la biblioteca del clon: exit 3 «no la adivino», nunca la canario instalada en verde', { skip: NO_HARNESS }, () => {
  // 🔴 mutación: `if (e.code === 'MODULE_NOT_FOUND') return false` en skills-dir.js → exit 0, 2 verdes, «installed».
  const w = workClone();   // la canario del clon, roja; la instalada, verde
  assert.equal(runClone(w).status, 1, 'control: el clon sano corre SU canario (roja)');
  const f = path.join(w.repo, 'scripts', 'lib', 'canonical-path.js');
  const anchor = "const path = require('path');";
  const body = fs.readFileSync(f, 'utf8');
  assert.ok(body.includes(anchor), 'no encontré dónde insertar el require roto');
  fs.writeFileSync(f, body.replace(anchor, `${anchor}\nconst moved = require('./renamed-helper-that-moved.js');`));
  fs.rmSync(path.join(w.root, 'out.json'), { force: true });
  const r = runClone(w);
  assert.equal(r.status, 3, `tenía que salir «no pude medir» y salió ${r.status}: ${r.stdout}${r.stderr}`);
  assert.match(r.resumen.no_medido, /raíz de las skills/);
  assert.equal(r.resumen.corridas, 0);
  assert.match(r.stderr, /renamed-helper-that-moved\.js/, 'nombra el archivo que falta');
  assert.ok(!/canario INSTALADO/.test(r.stdout + r.stderr) && !/salió de: installed/.test(r.stdout), 'no corrió lo instalado');
});

const OWN_GATE = ['scripts/zzz/**'];
const OWN_FILE = `skills/${CANARY}`;   // la propia suite, como la nombra git: relativa a la raíz del repo
/** Un clon unido cuya canario (roja: si corre, se ve) es diferible, y un enlace a ese clon. */
function gatedClone() {
  const w = workClone({ clone: 'red', installed: false });
  fs.writeFileSync(path.join(w.repo, 'scripts', 'tests', 'suites.json'), JSON.stringify({ diarias: [
    { raiz: 'arnes', ruta: 'tests/a.test.js' },
    { raiz: 'agent-skills', ruta: CANARY, gate_only_when_touching: OWN_GATE },
  ] }));
  const link = path.join(w.root, 'link');
  fs.symlinkSync(w.repo, link, 'junction');
  return { ...w, link };
}
function runGated(w, { repo = w.repo, files, variable, extra = [] }) {
  const out = path.join(w.root, 'out.json');
  fs.rmSync(out, { force: true });
  const tf = path.join(w.root, 'touched.json');
  fs.writeFileSync(tf, JSON.stringify({ known: true, files }));
  const env = { ...process.env, HOME: w.home, USERPROFILE: w.home };
  delete env.TYCON_SKILLS_DIR;
  delete env.TYCON_GATE_ALL_SUITES;
  if (variable !== undefined) env.TYCON_SKILLS_DIR = variable;
  const r = spawnSync('node', [RUNNER, repo, out, '--touched', tf, ...extra], { encoding: 'utf8', env });
  const resumen = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, resumen };
}
/** La canario corrió (es roja: exit 1) y no quedó diferida. */
function assertRan(r, how) {
  assert.ok(r.resumen, `${how}: sin resumen — ${r.stdout}${r.stderr}`);
  assert.deepEqual(r.resumen.deferred_suites, [], `${how}: la suite editada quedó DIFERIDA — ${r.stdout}`);
  assert.equal(r.status, 1, `${how}: la canario (roja) tenía que correr — ${r.stdout}${r.stderr}`);
  assert.match(r.resumen.fallas[0].ruta, /canary\.test\.js$/);
}

test('5b-4 Suites_OwnSuiteTouched_RepoThroughLink_Runs — el repo llega por un enlace y la suite agent-skills editada corre igual', { skip: NO_HARNESS }, () => {
  // 🔴 mutación: `path.relative(repo, p.ruta)` con el repo como llegó → `../clone/skills/…`, que no está en lo
  //    tocado: «DIFERIDA canary.test.js», exit 0.
  const w = gatedClone();
  assertRan(runGated(w, { files: [OWN_FILE] }), 'control, el repo por su ruta real');
  assertRan(runGated(w, { repo: w.link, files: [OWN_FILE] }), 'el repo por un enlace');
});

test('5b-6 — al revés: el repo por su ruta real y la raíz de las skills por un enlace (--skills, la variable, o enlaces por entrada)', { skip: NO_HARNESS }, () => {
  // 🔴 mutación: el mismo `path.relative`, con la punta sin resolver del otro lado.
  const w = gatedClone();
  assertRan(runGated(w, { files: [OWN_FILE], extra: ['--skills', path.join(w.link, 'skills')] }), '--skills por el enlace');
  assertRan(runGated(w, { files: [OWN_FILE], variable: w.link }), 'la variable (como raíz) por el enlace');
  // la carpeta `~/.claude/skills` de la máquina de un solo árbol: real, con un enlace por cada skill
  const entries = path.join(w.root, 'entries');
  fs.mkdirSync(entries);
  fs.symlinkSync(path.join(w.repo, 'skills', 'tycon-pipeline'), path.join(entries, 'tycon-pipeline'), 'junction');
  assertRan(runGated(w, { files: [OWN_FILE], extra: ['--skills', entries] }), '--skills con un enlace por entrada');
});

test('5b-4 — los espejos sanos: por el enlace, lo que NO se tocó se sigue difiriendo; y una suite de OTRO repo no se confunde con una ruta de éste', { skip: NO_HARNESS }, () => {
  const w = gatedClone();
  for (const repo of [w.repo, w.link]) {
    const r = runGated(w, { repo, files: ['scripts/hooks/x.js'] });
    assert.equal(r.status, 0, `${repo}: ${r.stdout}${r.stderr}`);
    assert.equal(r.resumen.deferred_suites.length, 1, `${repo}: sin tocar la suite ni su carpeta, se difiere`);
    const touching = runGated(w, { repo, files: ['scripts/zzz/tool.js'] });
    assert.equal(touching.status, 1, `${repo}: tocar su carpeta la hace correr, como siempre`);
  }
  // dos repos físicos: la suite de agent-skills vive FUERA del repo que se mide; una ruta `skills/…` tocada en éste
  // no es su archivo, y no la hace correr
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/a.test.js' },
    { raiz: 'agent-skills', ruta: 'x/tests/g.test.js', gate_only_when_touching: OWN_GATE },
  ] });
  f.escribir('arnes', 'tests/a.test.js', 'process.exit(0)');
  f.escribir('agent-skills', 'x/tests/g.test.js', 'process.exit(1)');
  const two = runWith(f, { touched: { known: true, files: ['skills/x/tests/g.test.js'] }, env: { TYCON_GATE_ALL_SUITES: '' } });
  assert.equal(two.status, 0, `${two.stdout}${two.stderr}`);
  assert.equal(two.resumen.deferred_suites.length, 1);
});

// ── La cobertura pedida ──────────────────────────────────────────────────────────────────────────────────────────────
// Con `--coverage <carpeta>`, cada suite corre bajo el envoltorio de Node (lib/coverage-wrapper.js) con el medidor de
// cobertura: la suite es su hijo, con su misma salida y su mismo código; deja su lcov en la carpeta y al final quedan
// juntos en `lcov.info`. Sin pedirla, nada cambia: ni envoltorio ni carpeta.
test('T5 7.31-ConCobertura_CadaSuiteConSuCarpeta_SinPedirlaIgualQueHoy @story-7.31 @ac-4 @ac-5 — con cobertura, un lcov por suite; sin pedirla, como hoy', (t) => {
  // 🔴 mutación: el medidor (o la carpeta) también sin pedirla; o el código de la roja cambiado por el envoltorio.
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/de-node.test.js' },
    { raiz: 'arnes', ruta: 'tests/sin-node.test.sh' },
    { raiz: 'arnes', ruta: 'tests/roja.test.sh' },
  ] });
  const modos = path.join(f.root, 'modos.txt');
  f.escribir('arnes', 'lib/acme.js', 'module.exports = (n) => {\n  if (n > 0) return "sí";\n  return "no";\n};\n');
  // la suite de Node lanza el código como hijo, como las del arnés, y anota si corrió con el medidor prendido
  f.escribir('arnes', 'tests/de-node.test.js', [
    "const fs = require('fs'); const path = require('path'); const { spawnSync } = require('child_process');",
    `fs.appendFileSync(${JSON.stringify(modos)}, 'node:' + (process.env.NODE_V8_COVERAGE ? 'medida' : 'sin medir') + '\\n');`,
    "const r = spawnSync(process.execPath, ['-e', 'require(process.argv[1])(1)', path.join(__dirname, '..', 'lib', 'acme.js')]);",
    'process.exit(r.status);',
  ].join('\n'));
  f.escribir('arnes', 'tests/sin-node.test.sh', `echo "bash:\${NODE_V8_COVERAGE:+medida}" >> ${JSON.stringify(modos)}\nexit 0\n`);
  f.escribir('arnes', 'tests/roja.test.sh', 'echo "se rompió" >&2\nexit 7\n');
  const env = { ...process.env };
  delete env.NODE_V8_COVERAGE;
  delete env.NODE_TEST_CONTEXT;
  const cov = path.join(f.root, 'cov');
  const out = path.join(f.root, 'out.json');

  const r = spawnSync(process.execPath, [RUNNER, f.repo, out, '--skills', f.skills, '--coverage', cov], { encoding: 'utf8', env });
  const resumen = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(r.status, 1, `una roja: ${r.stdout}${r.stderr}`);
  assert.equal(resumen.corridas, 3);
  assert.equal(resumen.verdes, 2);
  assert.equal(resumen.fallas.length, 1);
  assert.equal(resumen.fallas[0].exit, 7, 'la roja sale con SU código, no con el del envoltorio');
  assert.match(resumen.fallas[0].cola, /se rompió/, 'la salida de la suite llega igual');
  assert.doesNotMatch(resumen.fallas[0].cola, /SF:|coverage report|all files/, 'el reporte del medidor no tapa la cola');
  assert.deepEqual(fs.readFileSync(modos, 'utf8').trim().split('\n').sort(), ['bash:medida', 'node:medida'], 'las dos, con el medidor heredado');
  const lcov = fs.readFileSync(path.join(cov, 'lcov.info'), 'utf8');
  assert.match(lcov, /^SF:.*lib[\\/]acme\.js$/m, 'trae el código que la suite de Node corrió como hijo');
  assert.doesNotMatch(lcov, /coverage-wrapper/, 'el envoltorio no se mide a sí mismo');
  assert.doesNotMatch(lcov, /de-node\.test\.js/, 'la suite misma no cuenta como código');
  const sinDatos = [path.join(f.repo, 'scripts', 'tests', 'roja.test.sh'), path.join(f.repo, 'scripts', 'tests', 'sin-node.test.sh')];
  assert.deepEqual([...resumen.coverage.without_data].sort(), sinDatos.sort(), 'las de bash que no lanzan node quedan «sin datos», con su ruta');
  assert.equal(resumen.coverage.with_data, 1);
  assert.equal(resumen.coverage.lcov, path.join(cov, 'lcov.info'));

  // sin pedirla: sin cambios
  fs.writeFileSync(modos, '');
  const out2 = path.join(f.root, 'out2.json');
  const r2 = spawnSync(process.execPath, [RUNNER, f.repo, out2, '--skills', f.skills], { encoding: 'utf8', env });
  const resumen2 = JSON.parse(fs.readFileSync(out2, 'utf8'));
  assert.equal(r2.status, 1);
  assert.equal(resumen2.fallas[0].exit, 7);
  assert.equal(resumen2.coverage, undefined, 'sin pedirla, el resumen no trae cobertura');
  const modosSin = fs.readFileSync(modos, 'utf8').trim().split('\n').sort();
  // Si esta prueba corre medida, Node le vuelve a poner su carpeta de V8 a cada hijo aunque se la borre del entorno:
  // ahí «sin medidor» no se puede comprobar y se dice, en vez de dar rojo.
  if (process.env.NODE_V8_COVERAGE) t.diagnostic('NO MEDIDO «ni medidor ni variable»: esta prueba corre medida y Node le pasa NODE_V8_COVERAGE a los hijos');
  else assert.deepEqual(modosSin, ['bash:', 'node:sin medir'], `ni medidor ni variable: ${JSON.stringify(modosSin)}`);
  assert.deepEqual(fs.readdirSync(f.root).filter((n) => n.startsWith('cov')), ['cov'], 'ni otra carpeta');
});

// En Windows cada Node de una suite carga la pieza que hace que USERPROFILE siga a HOME (scripts/lib/suite-home-follow.js), y
// lo pide `entornoDeSuite` por NODE_OPTIONS. Acá se pide igual en cualquier sistema.
test('T-2054 RunSuites_CoverageWithHomeFollow_NotCounted_SuiteStillGetsIt — la pieza no suma cobertura a una suite que no corre Node, y la suite la recibe', () => {
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/de-node.test.js' },
    { raiz: 'arnes', ruta: 'tests/sin-node.test.sh' },
  ] });
  const visto = path.join(f.root, 'visto.txt');
  f.escribir('arnes', 'tests/de-node.test.js', `const carga = Object.keys(require.cache).some((k) => k.endsWith('suite-home-follow.js'));
require('fs').appendFileSync(${JSON.stringify(visto)}, 'node:' + (carga ? 'con la pieza' : 'SIN la pieza') + '\\n');`);
  f.escribir('arnes', 'tests/sin-node.test.sh', `printf 'bash:%s\\n' "$NODE_OPTIONS" >> ${JSON.stringify(visto.split(path.sep).join('/'))}\n`);
  // otra opción de quien corre: un programa que se carga antes, para ver en la cobertura que el envoltorio la recibió
  const otra = path.join(f.root, 'otra.js');
  fs.writeFileSync(otra, 'globalThis.otra = 1;\n');
  const { entornoDeSuite } = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'lab-home.js'));
  const pieza = entornoDeSuite({}, f.root, { plataforma: 'win32' }).NODE_OPTIONS;
  assert.match(pieza, /suite-home-follow\.js/, 'el pedido de la pieza sale de lab-home.js');
  const corrida = (nombre, opciones, extra) => {
    const env = { ...process.env, NODE_OPTIONS: opciones };
    delete env.NODE_V8_COVERAGE;
    delete env.NODE_TEST_CONTEXT;
    fs.writeFileSync(visto, '');
    const out = path.join(f.root, `${nombre}.json`);
    const r = spawnSync(process.execPath, [RUNNER, f.repo, out, '--skills', f.skills, ...extra], { encoding: 'utf8', env });
    assert.equal(r.status, 0, `${nombre}: ${r.stdout}${r.stderr}`);
    const [bash, node] = fs.readFileSync(visto, 'utf8').trim().split('\n').sort();
    return { bash, node, coverage: JSON.parse(fs.readFileSync(out, 'utf8')).coverage };
  };

  const cov = path.join(f.root, 'cov');
  const medida = corrida('medida', pieza, ['--coverage', cov]);
  // 🔴 mutación: no devolvérsela a la suite → en Windows la suite medida lee la carpeta personal de quien corre.
  assert.equal(medida.node, 'node:con la pieza', 'la suite medida la carga');
  assert.equal(medida.bash, `bash:${pieza}`, 'y le llega a lo que la suite lance');
  // 🔴 mutación: lanzar el envoltorio con la pieza → la de bash sale «con datos» y ninguna queda en la lista.
  assert.deepEqual(medida.coverage.without_data, [path.join(f.repo, 'scripts', 'tests', 'sin-node.test.sh')], 'la que no corre Node queda «sin datos»');

  // 🔴 mutación: vaciar NODE_OPTIONS en vez de sacar sólo la pieza → el envoltorio no carga la otra opción.
  // 🔴 mutación: sacar sólo el primer pedido, o ninguno si la carpeta lleva un espacio → queda uno y se mide.
  const conEspacio = path.join(f.root, 'con espacio', 'suite-home-follow.js');
  fs.mkdirSync(path.dirname(conEspacio));
  fs.writeFileSync(conEspacio, 'globalThis.casa = 1;\n');
  const pide = (archivo) => `--require "${archivo.split(path.sep).join('/')}"`;
  const opciones = `${pide(otra)} ${pieza} --no-deprecation ${pide(conEspacio)}`;
  const cov2 = path.join(f.root, 'cov2');
  const conOtra = corrida('con-otra', opciones, ['--coverage', cov2]);
  assert.deepEqual(conOtra.coverage.without_data, [], 'el envoltorio cargó la otra opción, y se mide');
  assert.match(fs.readFileSync(path.join(cov2, '0001.lcov'), 'utf8'), /^SF:.*otra\.js$/m);
  assert.doesNotMatch(fs.readFileSync(path.join(cov2, '0001.lcov'), 'utf8'), /suite-home-follow|path-resolver|path-shape/);
  assert.equal(conOtra.bash, `bash:${opciones}`, 'la suite recibe las opciones enteras, en su orden');

  // sin pedir la cobertura no cambia nada: la suite se lanza directo, con las mismas opciones
  const directa = corrida('directa', opciones, []);
  assert.equal(directa.coverage, undefined);
  assert.equal(directa.node, 'node:con la pieza');
  assert.equal(directa.bash, `bash:${opciones}`);
});

// chmod 000 no quita la lectura en Windows ni a root: ahí este caso no prueba nada (joinLcov lo prueba con una carpeta)
const SIN_CHMOD = (process.platform === 'win32' || (process.getuid && process.getuid() === 0))
  && 'NO MEDIDO — chmod 000 no quita la lectura en Windows ni a root; el ilegible lo prueba node-coverage.test.js';
test('T5 …--coverage sin carpeta es un error de uso, y un lcov ilegible se nombra con su motivo @story-7.31 @ac-5', { skip: SIN_CHMOD }, () => {
  // 🔴 mutación: `--coverage` sin valor corre sin cobertura en silencio; un lcov ilegible queda como «sin datos».
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/a.test.sh' }] });
  // La suite le deja a su lcov sólo el permiso de escribir y el juntado no lo puede leer. Node lo abre en paralelo, y
  // puede ser antes o después de que ella arranque: si falta, lo crea ella, y Node lo abre igual para escribir
  const lcov = path.join(f.root, 'cov', '0000.lcov');
  f.escribir('arnes', 'tests/a.test.sh', `: >> "${lcov}" && chmod 200 "${lcov}" || exit 9\nexit 0\n`);
  const out = path.join(f.root, 'out.json');
  const uso = spawnSync(process.execPath, [RUNNER, f.repo, out, '--skills', f.skills, '--coverage'], { encoding: 'utf8' });
  assert.equal(uso.status, 2, `${uso.stdout}${uso.stderr}`);
  assert.match(uso.stderr, /--coverage <dir>/);
  const env = { ...process.env };
  delete env.NODE_V8_COVERAGE;
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, [RUNNER, f.repo, out, '--skills', f.skills, '--coverage', path.join(f.root, 'cov')], { encoding: 'utf8', env });
  const resumen = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(resumen.fallas, [], 'la suite le pudo sacar el permiso de lectura');
  assert.equal(resumen.coverage.unreadable.length, 1, JSON.stringify(resumen.coverage));
  assert.equal(resumen.coverage.unreadable[0].ruta, path.join(f.repo, 'scripts', 'tests', 'a.test.sh'));
  assert.match(resumen.coverage.unreadable[0].motivo, /no se pudo leer/);
  assert.deepEqual(resumen.coverage.without_data, [], 'ilegible no es «sin datos»');
  assert.match(r.stdout, /1 ilegible/);
});

// ── la corrida cruzada (la del repo hermano, o con la story en otro repo), acotada a lo tocado ────────

function hermanoLab() {
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/lee.test.js' },
    { raiz: 'arnes', ruta: 'tests/otra.test.js' },
  ] }, { conSkills: false });
  // la primera nombra el archivo tocado; la otra no
  f.escribir('arnes', 'tests/lee.test.js', "// lee scripts/lib/acme.js\nprocess.exit(0)\n");
  f.escribir('arnes', 'tests/otra.test.js', 'process.exit(0)\n');
  return f;
}
function runOnlyTouched(f, { env = {}, touched } = {}) {
  const out = path.join(f.root, 'out.json');
  const args = [RUNNER, f.repo, out, '--skills', f.skills, '--only-touched'];
  if (touched !== undefined) {
    const tf = path.join(f.root, 'touched.json');
    fs.writeFileSync(tf, JSON.stringify(touched));
    args.push('--touched', tf);
  }
  const e = { ...process.env, ...env };
  if (!('TYCON_GATE_ALL_SUITES' in env)) delete e.TYCON_GATE_ALL_SUITES;
  const r = spawnSync('node', args, { encoding: 'utf8', env: e });
  const resumen = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, resumen };
}

test('T4 8.55-SoloLoTocado_CorreAunqueToqueCodigo @story-8.55 @ac-4 — --only-touched corre sólo lo que lee lo tocado, aunque sea código', () => {
  // 🔴 mutación: sin --only-touched el corredor corre las dos (o, con --light, se apaga porque lo tocado es código).
  const f = hermanoLab();
  const r = runOnlyTouched(f, { touched: { known: true, files: ['scripts/lib/acme.js'] } });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.equal(r.resumen.corridas, 1, JSON.stringify(r.resumen));
  assert.equal(r.resumen.deferred_suites.length, 1);
  assert.match(r.resumen.deferred_suites[0].suite, /otra\.test\.js$/);
  assert.match(r.resumen.deferred_suites[0].reason, /corre sólo las suites que leen lo tocado; la completa la corre la CI del pedido/);
  // tocar una suite corre esa suite, no todas las de su carpeta (la regla de la corrida liviana arrastraría a las ~400)
  const suiteTocada = runOnlyTouched(f, { touched: { known: true, files: ['scripts/tests/lee.test.js'] } });
  assert.equal(suiteTocada.status, 0, suiteTocada.stderr);
  assert.equal(suiteTocada.resumen.corridas, 1, `sólo la suite tocada: ${JSON.stringify(suiteTocada.resumen.deferred_suites)}`);
  const todas = runOnlyTouched(f, { touched: { known: true, files: ['scripts/lib/acme.js'] }, env: { TYCON_GATE_ALL_SUITES: '1' } });
  assert.equal(todas.status, 0, todas.stderr);
  assert.equal(todas.resumen.corridas, 2, 'TYCON_GATE_ALL_SUITES=1 corre todo');
});

test('T5 8.55-SoloLoTocado_SinSaber_O_SinSuites_Sale7 @story-8.55 @ac-5 — sin saber qué se tocó, o sin suite que lo lea, no corre nada y sale 7', () => {
  // 🔴 mutación: «no sé qué se tocó» no debe correr las ~400 suites; «ninguna lo lee» no debe salir 3 («0 corridas»), que no dice por qué.
  const f = hermanoLab();
  const sinSaber = runOnlyTouched(f, { touched: { known: false, files: [], reason: 'la base cayó a HEAD' } });
  assert.equal(sinSaber.status, 7, `${sinSaber.stdout}\n${sinSaber.stderr}`);
  assert.equal(sinSaber.resumen.corridas, 0);
  assert.match(sinSaber.resumen.unscoped.reason, /no sé qué archivos tocó la story en este repo.*la base cayó a HEAD/);
  const sinArchivo = runOnlyTouched(f, {});
  assert.equal(sinArchivo.status, 7, 'sin --touched tampoco se sabe');
  const nadieLee = runOnlyTouched(f, { touched: { known: true, files: ['docs/nada.md'] } });
  assert.equal(nadieLee.status, 7, nadieLee.stdout);
  assert.equal(nadieLee.resumen.corridas, 0);
  assert.match(nadieLee.resumen.unscoped.reason, /ninguna suite lee lo que la story tocó en este repo/);
});

function runScopedByRepo(f, { touched, ci = 'la CI de GitHub del pedido' } = {}) {
  const out = path.join(f.root, 'out.json');
  const args = [RUNNER, f.repo, out, '--skills', f.skills, '--scoped-by-repo', ci];
  if (touched !== undefined) {
    const tf = path.join(f.root, 'touched.json');
    fs.writeFileSync(tf, JSON.stringify(touched));
    args.push('--touched', tf);
  }
  const e = { ...process.env };
  delete e.TYCON_GATE_ALL_SUITES;
  const r = spawnSync('node', args, { encoding: 'utf8', env: e });
  const resumen = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, resumen };
}

test('T29 PortonAcotadoPorElRepo_CorreSoloLoTocado — con --scoped-by-repo corre sólo lo que lee lo tocado y el resumen dice qué CI corre la completa', () => {
  // 🔴 mutación: sin el modo, el corredor corre las dos; sin `scoped`, el informe no puede decir quién corre la completa.
  const f = hermanoLab();
  const r = runScopedByRepo(f, { touched: { known: true, files: ['scripts/lib/acme.js'] } });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.equal(r.resumen.corridas, 1, JSON.stringify(r.resumen));
  assert.match(r.resumen.deferred_suites[0].suite, /otra\.test\.js$/);
  assert.match(r.resumen.deferred_suites[0].reason, /; la suite completa la corre la CI de GitHub del pedido$/);
  assert.deepEqual(r.resumen.scoped, { by: 'repo', full_suite_by: 'la CI de GitHub del pedido', none_touched: false });
  assert.equal(r.resumen.unscoped, undefined);
});

test('T19 RunSuites_MustMeasure_NoGreenWithoutRunning @story-8.279 @ac-31 — lo tocado que hay que medir y ninguna suite lo lee: sale 7, sin decir que acotó', () => {
  // 🔴 rojo si: la marca no frena el cierre «ninguna suite lee lo tocado» → verde sin correr nada; o si la salida 7 conserva
  //    `scoped` → el portón dice que corrieron las suites que leen lo tocado.
  const f = hermanoLab();
  const conMarca = runScopedByRepo(f, { touched: { known: true, files: ['docs/nada.md'], must_measure: true } });
  assert.equal(conMarca.status, 7, `${conMarca.stdout}\n${conMarca.stderr}`);
  assert.equal(conMarca.resumen.corridas, 0, JSON.stringify(conMarca.resumen));
  assert.match(conMarca.resumen.unscoped.reason, /ninguna suite lee lo que la story tocó/);
  assert.equal(conMarca.resumen.scoped, undefined, JSON.stringify(conMarca.resumen));
  const sinMarca = runScopedByRepo(f, { touched: { known: true, files: ['docs/nada.md'] } });
  assert.equal(sinMarca.status, 0, `${sinMarca.stdout}\n${sinMarca.stderr}`);
  assert.equal(sinMarca.resumen.scoped.none_touched, true);
});

test('T30 PortonAcotadoPorElRepo_NadieLee_Verde_SinSaber_NoCorreNada — si ninguna suite lee lo tocado sale verde y lo dice; sin saber qué se tocó, sale 7 sin correr', () => {
  // 🔴 mutación: «ninguna lo lee» no debe salir 3 (rojo) ni 7 (el repo declaró que lo respalda la CI); «no sé» no debe
  //    correr todas las suites en la máquina (la completa la corre la CI del pedido) ni salir verde.
  const f = hermanoLab();
  const nadieLee = runScopedByRepo(f, { touched: { known: true, files: ['docs/nada.md'] } });
  assert.equal(nadieLee.status, 0, `${nadieLee.stdout}\n${nadieLee.stderr}`);
  assert.equal(nadieLee.resumen.corridas, 0);
  assert.equal(nadieLee.resumen.scoped.none_touched, true);
  assert.match(nadieLee.stdout, /ninguna suite lee lo tocado; la suite completa la corre la CI de GitHub del pedido/);
  const sinSaber = runScopedByRepo(f, { touched: { known: false, files: [], reason: 'la base cayó a HEAD' } });
  assert.equal(sinSaber.status, 7, sinSaber.stdout);
  assert.equal(sinSaber.resumen.corridas, 0, JSON.stringify(sinSaber.resumen));
  assert.match(sinSaber.resumen.unscoped.reason, /la base cayó a HEAD.*la cubre la CI del pedido.*TYCON_COVERAGE_BASE/);
  assert.equal(sinSaber.resumen.scoped, undefined);
  // una suite roja entre las elegidas sigue siendo rojo
  f.escribir('arnes', 'tests/lee.test.js', "// lee scripts/lib/acme.js\nprocess.exit(1)\n");
  const roja = runScopedByRepo(f, { touched: { known: true, files: ['scripts/lib/acme.js'] } });
  assert.equal(roja.status, 1, roja.stdout);
  // sin texto de la CI, el modo no se prende: «no sé quién corre la completa» no acota
  const sinCi = spawnSync('node', [RUNNER, f.repo, path.join(f.root, 'o2.json'), '--skills', f.skills, '--scoped-by-repo'], { encoding: 'utf8' });
  assert.equal(sinCi.status, 2, sinCi.stderr);
});

test('T15 8.55-Suites_NoHeredanLasVariablesDelPorton @story-8.55 @ac-10 — las suites no ven las variables internas del portón', () => {
  // 🔴 mutación: cada suite hereda la clave de la evidencia y las marcas del hermano; una suite que corre su propio portón de
  //    juguete las toma como suyas (la clave renombra su copia sellada; la marca del hermano la acota).
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/eco.test.js' }] }, { conSkills: false });
  const VARS = ['TYCON_EVIDENCE_KEY', 'TYCON_EVIDENCE_KEY_FAILED', 'TYCON_TEST_GATE_COMPANION', 'TYCON_TEST_GATE_STORY_REPO', 'TYCON_TEST_GATE_CROSS_REPO'];
  f.escribir('arnes', 'tests/eco.test.js', `const v = ${JSON.stringify(VARS)}.filter((k) => k in process.env); if (v.length) { console.error('heredó ' + v.join(',')); process.exit(1); }\n`);
  const env = Object.fromEntries(VARS.map((k) => [k, '1']));
  for (const extra of [[], ['--coverage', path.join(f.root, 'cov')]]) {
    const out = path.join(f.root, 'out.json');
    const r = spawnSync('node', [RUNNER, f.repo, out, '--skills', f.skills, ...extra], { encoding: 'utf8', env: { ...process.env, ...env } });
    assert.equal(r.status, 0, `${extra.length ? 'con' : 'sin'} cobertura la suite heredó variables del portón:\n${r.stdout}\n${r.stderr}\n${fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : ''}`);
  }
});

test('T15b 7.36-Suites_NoHeredanLaMarcaDelPorton @story-7.36 @ac-15 — una suite no ve TYCON_TEST_GATE', () => {
  // 🔴 mutación: test-gate.sh exporta TYCON_TEST_GATE=1 para que `marker.js run-check` anote la
  //    procedencia; cada suite la hereda, y la del freno de cierre (test-stop-dod-gate.sh) cambia de conducta: roja
  //    dentro del portón, verde sola. Se pone en rojo sacando TYCON_TEST_GATE de DEL_PORTON en run-suites-json.js.
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/eco.test.js' }] }, { conSkills: false });
  //    Lo mismo con TYCON_TEST_GATE_TREE_TOUCHED (las bases del árbol armado para el informe): heredada, el portón de
  //    juguete de test-gate-report / test-gate-runners / test-coverage-parser cuenta las líneas de otro árbol.
  const VARS = ['TYCON_TEST_GATE', 'TYCON_TEST_GATE_TREE_TOUCHED'];
  f.escribir('arnes', 'tests/eco.test.js', `const v = ${JSON.stringify(VARS)}.filter((k) => k in process.env); if (v.length) { console.error('heredó ' + v.join(',')); process.exit(1); }\n`);
  for (const extra of [[], ['--coverage', path.join(f.root, 'cov')]]) {
    const out = path.join(f.root, 'out.json');
    const r = spawnSync('node', [RUNNER, f.repo, out, '--skills', f.skills, ...extra], { encoding: 'utf8', env: { ...process.env, TYCON_TEST_GATE: '1', TYCON_TEST_GATE_TREE_TOUCHED: '/tmp/x.json' } });
    assert.equal(r.status, 0, `${extra.length ? 'con' : 'sin'} cobertura la suite heredó la marca del portón:\n${r.stdout}\n${r.stderr}`);
  }
});

test('T-2764 RunSuites_InsideAnotherSuite_OwnAccount — cada suite con su cuenta de prueba, y una rota sigue roja', () => {
  // 🔴 mutación: dejarle a la suite la cuenta de prueba que ya venía → lanzado adentro de otra suite, esa cuenta queda afuera de
  //    la carpeta temporal nueva y el cambio de casa no la toma: la suite no tiene cuenta de prueba.
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/cuenta.test.js' }] }, { conSkills: false });
  const inherited = path.join(f.root, 'cuenta-de-afuera');
  fs.mkdirSync(inherited);
  const body = `const a = process.env.TYCON_TEST_ACCOUNT_HOME || ''; const t = require('os').tmpdir();
if (!a.startsWith(t + require('path').sep) || !/account-home-stub/.test(process.env.NODE_OPTIONS || '')) { console.error('sin su cuenta: ' + a); process.exit(1); }\n`;
  const correrCon = (texto, extra) => {
    f.escribir('arnes', 'tests/cuenta.test.js', texto);
    return spawnSync('node', [RUNNER, f.repo, path.join(f.root, 'out.json'), '--skills', f.skills, ...extra], { encoding: 'utf8', env: { ...process.env, TYCON_TEST_ACCOUNT_HOME: inherited } });
  };
  for (const extra of [[], ['--coverage', path.join(f.root, 'cov')]]) {
    const r = correrCon(body, extra);
    assert.equal(r.status, 0, `${extra.length ? 'con' : 'sin'} cobertura:\n${r.stdout}\n${r.stderr}`);
    assert.equal(correrCon(`${body}process.exit(1);\n`, extra).status, 1, 'una suite rota sigue roja');
  }
});

test('T20 8.55-SoloLoTocado_RequireSinExtension_CodigoQueEmpiezaConTest @story-8.55 @ac-4 — la corrida cruzada no difiere una suite que prueba lo tocado', () => {
  // 🔴 mutación: una suite que carga el archivo tocado
  //    sin extensión o por su carpeta queda diferida, y un archivo de código que empieza con «test-» (test-gate.sh) se
  //    toma por otra suite: ninguna de las suites que lo nombran corre.
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/sinext.test.js' },
    { raiz: 'arnes', ruta: 'tests/carpeta.test.js' },
    { raiz: 'arnes', ruta: 'tests/porton.test.sh' },
    { raiz: 'arnes', ruta: 'tests/otra.test.js' },
  ] }, { conSkills: false });
  f.escribir('arnes', 'tests/sinext.test.js', "require('../lib/acme');\nprocess.exit(0)\n");
  f.escribir('arnes', 'tests/carpeta.test.js', "require('../lib/gen');\nprocess.exit(0)\n");
  f.escribir('arnes', 'tests/porton.test.sh', 'bash "$(dirname "$0")/../test-gate.sh" --help >/dev/null 2>&1; exit 0\n');
  f.escribir('arnes', 'tests/otra.test.js', 'process.exit(0)\n');
  f.escribir('arnes', 'lib/acme.js', 'module.exports = 1;\n');
  f.escribir('arnes', 'lib/gen/index.js', 'module.exports = 2;\n');
  f.escribir('arnes', 'test-gate.sh', 'exit 0\n');
  const r = runOnlyTouched(f, { touched: { known: true, files: ['scripts/lib/acme.js', 'scripts/lib/gen/index.js', 'scripts/test-gate.sh'] } });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.deepEqual(r.resumen.deferred_suites.map((d) => path.basename(d.suite)), ['otra.test.js'], JSON.stringify(r.resumen.deferred_suites));
  assert.equal(r.resumen.corridas, 3);
});

test('T21 8.55-AusenteYDiferidas_ElMotivoDiceLaVerdad @story-8.55 @ac-5 — con una ausente y el resto diferidas, el rojo no dice «todas ausentes»', () => {
  // 🔴 mutación: el motivo dice «todas las suites declaradas están ausentes» con una suite
  //    existente diferida en el mismo resumen. La ausente sigue siendo rojo.
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/a.test.js' }, { raiz: 'arnes', ruta: 'tests/fantasma.test.js' }] }, { conSkills: false });
  f.escribir('arnes', 'tests/a.test.js', 'process.exit(0)\n');
  const r = runOnlyTouched(f, { touched: { known: true, files: ['scripts/lib/nada.js'] } });
  assert.equal(r.status, 1, r.stdout);
  assert.doesNotMatch(r.resumen.no_medido || '', /todas las suites declaradas están ausentes/);
  assert.match(r.resumen.no_medido || '', /1 ausente.*1 diferida/);
});

test('T22 7.51-Coverage_DeclaresExclude_SoTestNamedFilesAreMeasured @story-7.51 @ac-16 — un archivo llamado test-*.js se mide', (t) => {
  // 🔴 mutación: lanzar la suite sin `--test-coverage-exclude`; Node aplica su exclusión de fábrica y `test-acme.js` no
  //    aparece en el lcov (la receta y el informe de la puerta salían «sin datos de cobertura»).
  if (!process.allowedNodeEnvironmentFlags.has('--test-coverage-exclude')) { t.skip('NO MEDIDO: este Node no tiene --test-coverage-exclude'); return; }
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/usa-test-acme.test.js' }] });
  f.escribir('arnes', 'lib/test-acme.js', 'module.exports = (n) => (n > 0 ? "sí" : "no");\n');
  f.escribir('arnes', 'tests/usa-test-acme.test.js', "require('../lib/test-acme.js')(1);\nprocess.exit(0)\n");
  const env = { ...process.env };
  delete env.NODE_V8_COVERAGE;
  delete env.NODE_TEST_CONTEXT;
  const cov = path.join(f.root, 'cov');
  const out = path.join(f.root, 'out.json');
  const r = spawnSync(process.execPath, [RUNNER, f.repo, out, '--skills', f.skills, '--coverage', cov], { encoding: 'utf8', env });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  const lcov = fs.readFileSync(path.join(cov, 'lcov.info'), 'utf8');
  assert.match(lcov, /^SF:.*lib[\\/]test-acme\.js$/m, 'el código llamado test-*.js está en el lcov');
  assert.doesNotMatch(lcov, /coverage-wrapper/, 'el envoltorio sigue afuera');
  assert.doesNotMatch(lcov, /usa-test-acme\.test\.js/, 'la suite sigue afuera');
});

// Las suites del grupo `installer` de scripts/ci/heavy-suites.json corren en el portón sólo si la story toca el
// instalador o la suite misma: el criterio de la validación de Azure, leído con el selector del repo que se mide
// (scripts/ci/suites-for-change.js). Sin poder leerlo, o sin saber qué se tocó, corren.
const SELECTOR = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'ci', 'suites-for-change.js');
const NO_SELECTOR = !fs.existsSync(SELECTOR) && 'NO MEDIDO — sin scripts/ci/suites-for-change.js (dos repos físicos)';
function installerLab({ selector = true, heavy = null } = {}) {
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/verde.test.sh' },
    { raiz: 'arnes', ruta: 'tests/inst.test.sh' },
  ] });
  f.escribir('arnes', 'tests/verde.test.sh', 'exit 0');
  f.escribir('arnes', 'tests/inst.test.sh', 'echo "corrió la del instalador"; exit 1');
  if (selector) f.escribir('arnes', 'ci/suites-for-change.js', fs.readFileSync(SELECTOR, 'utf8'));
  f.escribir('arnes', 'ci/heavy-suites.json', heavy !== null ? heavy : JSON.stringify({
    groups: { installer: { patterns: ['scripts/setup/**'] } },
    suites: { 'inst.test.sh': { group: 'installer', patterns: ['scripts/tests/inst.test.sh'] } },
  }));
  return f;
}

test('RunSuites_InstallerGroup_DeferredWhenTheStoryDoesNotTouchIt — la del instalador queda diferida y se dice por qué', { skip: NO_SELECTOR }, () => {
  // 🔴 mutación: no mirar heavy-suites.json → la del instalador corre (exit 1).
  const r = runWith(installerLab(), { touched: { known: true, files: ['guides/x.md', 'scripts/lib/a.js'] } });
  assert.equal(r.status, 0, `esperaba 0: ${r.stdout}${r.stderr}`);
  assert.equal(r.resumen.corridas, 1);
  assert.equal(r.resumen.deferred_suites.length, 1);
  assert.match(r.resumen.deferred_suites[0].suite, /inst\.test\.sh$/);
  assert.match(r.resumen.deferred_suites[0].reason, /no toca el instalador/);
  assert.match(r.stdout, /DIFERIDA inst\.test\.sh/);
});

test('RunSuites_InstallerGroup_RunsWhenInDoubt — tocar el instalador, la suite, el criterio; sin lista, sin selector o con todo pedido: corre', { skip: NO_SELECTOR }, () => {
  // 🔴 mutación: diferir siempre → una story del instalador cierra sin sus suites.
  const touching = ['scripts/setup/harness/a.js', 'scripts/tests/inst.test.sh', 'scripts/ci/heavy-suites.json', 'scripts/ci/suites-for-change.js'];
  for (const file of touching) {
    const r = runWith(installerLab(), { touched: { known: true, files: [file] } });
    assert.equal(r.status, 1, `${file}: la del instalador corre\n${r.stdout}`);
  }
  const cases = [
    [installerLab(), { touched: { known: false, reason: 'x' } }, 'sin saber qué se tocó'],
    [installerLab({ selector: false }), { touched: { known: true, files: ['guides/x.md'] } }, 'sin el selector'],
    [installerLab({ heavy: '{ roto' }), { touched: { known: true, files: ['guides/x.md'] } }, 'con el criterio roto'],
    [installerLab(), { touched: { known: true, files: ['guides/x.md'] }, env: { TYCON_GATE_ALL_SUITES: '1' } }, 'con TYCON_GATE_ALL_SUITES=1'],
  ];
  for (const [f, opts, why] of cases) {
    const r = runWith(f, opts);
    assert.equal(r.status, 1, `${why}: la del instalador corre\n${r.stdout}${r.stderr}`);
  }
  const broken = runWith(installerLab({ selector: false }), { touched: { known: true, files: ['guides/x.md'] } });
  assert.match(broken.stdout + broken.stderr, /no pude leer el criterio del instalador/, 'y lo dice');
});

// Una suite de juguete con el caso roto en el medio de una salida larga: queda fuera de las últimas 25 líneas.
const SUITE_LARGA = [
  'for (let i = 0; i < 400; i++) console.log(`ruido ${i}`);',
  "console.log('✖ el candado choca con otra sesión (12ms)');",
  "console.log('  otra sesión está actualizando (candado de prueba)');",
  "console.log('not ok 3 - el segundo caso roto');",
  'for (let i = 400; i < 800; i++) console.log(`ruido ${i}`);',
  // sin process.exit: cortaría lo que todavía no se escribió a la tubería, y la salida llegaría sin su cola
  'process.exitCode = 1;',
].join('\n');

test('RunSuites_RedSuite_KeepsFailedCasesAndFullOutput — el caso roto fuera de la cola queda en el resumen, con la ruta de la salida entera', () => {
  // 🔴 mutación: guardar sólo la cola (las últimas 25 líneas) → el caso del medio se pierde y el rojo no se puede leer.
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/larga.test.js' }] }, { conSkills: false });
  f.escribir('arnes', 'tests/larga.test.js', SUITE_LARGA);
  const out = path.join(f.root, 'out.json');
  const r = spawnSync('node', [RUNNER, f.repo, out, '--skills', f.skills], { encoding: 'utf8' });
  assert.equal(r.status, 1, r.stderr);
  const resumen = JSON.parse(fs.readFileSync(out, 'utf8'));
  const falla = resumen.fallas[0];
  assert.doesNotMatch(falla.cola, /el candado choca/, 'el juguete pone el caso fuera de la cola');
  const casos = (falla.casos || []).join('\n');
  assert.match(casos, /✖ el candado choca con otra sesión/, 'el caso con «✖» llega al resumen');
  assert.match(casos, /otra sesión está actualizando/, 'con el texto que lo explica');
  assert.match(casos, /not ok 3 - el segundo caso roto/, 'y el de TAP también');
  assert.doesNotMatch(casos, /ruido/, 'sin el ruido de alrededor');
  assert.ok(falla.salida_completa && fs.existsSync(falla.salida_completa), `la salida entera queda en un archivo: ${falla.salida_completa}`);
  const entera = fs.readFileSync(falla.salida_completa, 'utf8');
  assert.match(entera, /ruido 0\n/);
  assert.match(entera, /ruido 799\n/);
  assert.equal(typeof falla.ms, 'number', 'con el tiempo de la suite');
  assert.match(r.stdout, /✖ el candado choca con otra sesión/, 'el resumen de la consola nombra el caso');
  assert.ok(r.stdout.includes(falla.salida_completa), 'y la ruta del archivo entero');
});

test('RunSuites_RedSuite_RecordsTheGateEnvironment — el resumen dice con qué marcas corrió, si fue con run-check y qué variables se quitaron', () => {
  // 🔴 mutación: no anotar el ambiente → un rojo que sólo pasa dentro de la puerta no deja rastro de qué cambia.
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/larga.test.js' }] }, { conSkills: false });
  f.escribir('arnes', 'tests/larga.test.js', SUITE_LARGA);
  const out = path.join(f.root, 'out.json');
  const env = { ...process.env, TYCON_TEST_GATE: '1', TYCON_SUITE_RUNNER: 'test-gate', TYCON_MAILBOX: '0', TYCON_TEST_SECRET: 'no-se-imprime' };
  const r = spawnSync('node', [RUNNER, f.repo, out, '--skills', f.skills, '--run-check', 'tests-suite'], { encoding: 'utf8', env });
  assert.equal(r.status, 1, r.stderr);
  const amb = JSON.parse(fs.readFileSync(out, 'utf8')).ambiente || {};
  assert.equal(amb.run_check, 'tests-suite');
  assert.equal(amb.marks.TYCON_SUITE_RUNNER, 'test-gate');
  assert.equal(amb.marks.TYCON_MAILBOX, '0');
  assert.ok(amb.removed.includes('TYCON_TEST_GATE'), 'la marca que la suite no ve también se anota');
  assert.ok(amb.other_names.includes('TYCON_TEST_SECRET'), 'de las demás variables del arnés va el nombre');
  assert.doesNotMatch(JSON.stringify(amb) + r.stdout, /no-se-imprime/, 'pero nunca su valor');
  assert.equal(typeof amb.workers, 'number');
  assert.match(r.stdout, /run-check tests-suite/, 'la consola lo dice');
  const sin = spawnSync('node', [RUNNER, f.repo, out, '--skills', f.skills], { encoding: 'utf8' });
  assert.equal(sin.status, 1);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).ambiente.run_check, null, 'sin la marca, sin run-check');
  const sinValor = spawnSync('node', [RUNNER, f.repo, out, '--skills', f.skills, '--run-check'], { encoding: 'utf8' });
  assert.equal(sinValor.status, 2, '--run-check sin nombre es un error de uso');
});

test('RunSuites_FullOutput_CappedKeepsHeadAndTail — la salida entera tiene un tope en bytes por suite y guarda el principio y el final', () => {
  // 🔴 mutación: escribir la salida sin tope en saveFullOutput (una suite que escupe megas llena el disco), recortar sólo
  //    por la cola, o contar caracteres en vez de bytes.
  const { capOutput, saveFullOutput, failedCases } = require(RUNNER);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'suites-cap-'));
  const out = path.join(root, 'suites.json');
  const amb = { run_check: null, workers: 1, marks: {}, removed: [], other_names: [] };
  const r = { idx: 3, ruta: '/x/tests/larga.test.js', exit: 1, ms: 5, salida: `${'a'.repeat(5000)}MEDIO${'z'.repeat(5000)}` };
  const g = saveFullOutput(out, r, amb, { left: 1e9 }, 1000);
  assert.equal(g.truncated, true);
  const texto = fs.readFileSync(g.file, 'utf8');
  assert.ok(fs.statSync(g.file).size < 1500, `el archivo quedó de ${fs.statSync(g.file).size} bytes con tope de 1000`);
  assert.match(texto, /a{400}/);
  assert.match(texto, /z{400}$/);
  assert.doesNotMatch(texto, /MEDIO/);
  assert.match(texto, /recortad/);
  // en bytes: 1000 «ñ» son 2000 bytes; con tope de 1000 no entran enteras
  const multi = capOutput('ñ'.repeat(1000), 1000);
  assert.equal(multi.truncated, true, 'el tope cuenta bytes, no caracteres');
  assert.ok(Buffer.byteLength(multi.text) < 1200);
  assert.deepEqual(capOutput('corto', 200), { text: 'corto', truncated: false });
  // los formatos de falla de las suites del arnés, con colores y sin la línea de título del reportero de Node
  const casos = failedCases(['\u001b[31m✖ uno\u001b[39m', 'ok 1 - bien', 'MAL dos', '❌ tres', 'FAIL cuatro', '✖ failing tests:', '  ✖ uno', 'bien'].join('\n'));
  assert.deepEqual(casos, ['✖ uno', 'MAL dos', '❌ tres', 'FAIL cuatro']);
});

test('RunSuites_FullOutput_RunBudget — pasado el tope de la corrida, de las suites que siguen queda sólo el resumen de sus casos, y se dice', () => {
  // 🔴 mutación: no descontar lo escrito del tope de la corrida → muchas suites rojas escriben cada una sus 8 MB.
  const { saveFullOutput } = require(RUNNER);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'suites-budget-'));
  const out = path.join(root, 'suites.json');
  const amb = { run_check: null, workers: 1, marks: {}, removed: [], other_names: [] };
  const budget = { left: 3000 };
  const una = (idx) => ({ idx, ruta: `/x/tests/s${idx}.test.js`, exit: 1, ms: 1, salida: 'x'.repeat(2500) });
  const a = saveFullOutput(out, una(1), amb, budget, 1e6);
  const b = saveFullOutput(out, una(2), amb, budget, 1e6);
  const c = saveFullOutput(out, una(3), amb, budget, 1e6);
  assert.ok(a.file && fs.existsSync(a.file), 'la primera entra entera');
  assert.ok(b.file && b.truncated, 'la segunda entra recortada a lo que le queda a la corrida');
  assert.equal(c.file, null, 'la tercera ya no se escribe');
  assert.match(c.skipped, /tope .*corrida.*casos/);
  const total = [a.file, b.file].reduce((n, f) => n + fs.statSync(f).size, 0);
  assert.ok(total < 3000 + 600, `entre todas escribieron ${total} bytes con tope de 3000`);
});

test('TestGate_OldResultFolders_Pruned — al arrancar, la puerta borra sus carpetas de más de 7 días, sólo las suyas y sólo en el temporal', () => {
  // 🔴 mutación: borrar por prefijo sin mirar el nombre exacto, la edad o si es un enlace; o no llamarlo desde la puerta.
  const { pruneOldResults } = require(path.join(__dirname, '..', 'lib', 'old-gate-results.js'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-prune-'));
  const afuera = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-prune-afuera-'));
  const viejo = (Date.now() - 8 * 86400000) / 1000;
  const mk = (name, old) => { const d = path.join(root, name); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'f'), 'x'); if (old) fs.utimesSync(d, viejo, viejo); return d; };
  const vieja = mk('test-gate-Ab12Cd', true);
  const nueva = mk('test-gate-Zz99Yy', false);
  const otroNombre = mk('test-gate-mia-de-otro', true);
  const ajena = mk('otra-cosa-Ab12Cd', true);
  fs.writeFileSync(path.join(afuera, 'f'), 'x');
  fs.symlinkSync(afuera, path.join(root, 'test-gate-Enlace'));
  fs.lutimesSync(path.join(root, 'test-gate-Enlace'), viejo, viejo);
  const deOtro = mk('test-gate-Otro01', true);
  // sólo donde hay número de usuario: Windows no lo tiene, y ahí el programa no mira de quién es la carpeta
  if (process.getuid) {
    pruneOldResults(root, { uid: process.getuid() + 1, now: Date.now() });
    assert.ok(fs.existsSync(deOtro), 'la de otro usuario no se toca');
  }
  const borradas = pruneOldResults(root);
  assert.deepEqual(borradas.sort(), [deOtro, vieja].sort());
  for (const d of [nueva, otroNombre, ajena]) assert.ok(fs.existsSync(d), `${path.basename(d)} queda`);
  assert.ok(fs.existsSync(path.join(afuera, 'f')), 'un enlace no se sigue');
  const gate = fs.readFileSync(path.join(__dirname, '..', 'test-gate.sh'), 'utf8');
  const llamada = gate.indexOf('lib/old-gate-results.js" "$TG_TMP"');
  assert.ok(llamada >= 0 && llamada < gate.indexOf('mktemp -d "$TG_TMP/test-gate-XXXXXX"'), 'la puerta limpia el mismo temporal donde crea su carpeta, antes de crearla');
});

// Una suite portable (`requiere: []`) corre en la CI con una HOME vacía, suya, con sólo los dos enlaces de instalación.
// En la máquina corría con la HOME real: pasaba acá y fallaba allá (o al revés) por lo que hay en la carpeta personal.
// Las que piden herramientas siguen con la real: la sesión de `az` y compañía vive ahí.
// 🔴 mutación: lanzar todas con el ambiente de quien llama → la portable ve la HOME real.
test('T18 RunSuites_PortableSuite_EmptyHome — la portable corre con su HOME vacía, como en la CI; la que pide herramientas, con la real', () => {
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/portable-a.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/portable-b.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/con-az.test.js', requiere: ['az'] },
  ] });
  const casaReal = fs.mkdtempSync(path.join(os.tmpdir(), 'casa-real-'));
  fs.writeFileSync(path.join(casaReal, 'de-la-maquina.txt'), 'x');
  const informe = (nombre) => `const fs=require('fs'),path=require('path');fs.writeFileSync(${JSON.stringify(path.join(f.root, nombre))},JSON.stringify({home:process.env.HOME,up:process.env.USERPROFILE,ve:fs.existsSync(path.join(process.env.HOME,'de-la-maquina.txt')),skills:fs.existsSync(path.join(process.env.HOME,'.claude','agent-skills'))?fs.realpathSync(path.join(process.env.HOME,'.claude','agent-skills')):null}));`;
  f.escribir('arnes', 'tests/portable-a.test.js', informe('a.json'));
  f.escribir('arnes', 'tests/portable-b.test.js', informe('b.json'));
  f.escribir('arnes', 'tests/con-az.test.js', informe('az.json'));
  const r = runWith(f, { env: { HOME: casaReal, USERPROFILE: casaReal } });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const leer = (n) => JSON.parse(fs.readFileSync(path.join(f.root, n), 'utf8'));
  const a = leer('a.json'), b = leer('b.json'), az = leer('az.json');
  assert.notStrictEqual(a.home, casaReal);
  assert.strictEqual(a.ve, false, 'la portable no ve la carpeta personal real');
  assert.strictEqual(a.up, a.home, 'USERPROFILE también');
  assert.notStrictEqual(a.home, b.home, 'cada portable con la suya');
  assert.strictEqual(a.skills, fs.realpathSync(path.dirname(f.skills)), 'con el enlace a las skills que se miden');
  assert.strictEqual(az.home, casaReal, 'la que pide herramientas, con la real');
  assert.ok(!fs.existsSync(a.home), 'la HOME vacía se borra al terminar');
  assert.match(r.stdout, /2 portables con su HOME vacía/, 'la corrida lo dice');
  assert.strictEqual(r.resumen.ambiente.empty_home, 2, 'y el resumen lo anota');
});

// Un gancho de git global de la máquina (core.hooksPath en su configuración global) que rechaza los merges sin mensaje
// propio frena a una suite que hace `git merge --no-edit` en sus repos de juguete, y en la CI esa suite pasa.
// La portable no ve la configuración global de git de quien corre: ni la de la HOME, ni GIT_CONFIG_GLOBAL, ni la de
// XDG_CONFIG_HOME, ni la que viaja en variables.
// 🔴 mutación: dejarle a la suite cualquiera de esas cuatro → el gancho rechaza el merge y la suite sale roja.
test('T19 RunSuites_PortableSuite_NoGlobalGitConfig — un gancho global de la máquina no frena el merge de una portable', () => {
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/merge.test.js', requiere: [] }] });
  const casaReal = fs.mkdtempSync(path.join(os.tmpdir(), 'casa-real-'));
  const ganchos = path.join(casaReal, 'ganchos');
  fs.mkdirSync(ganchos);
  const rechazo = path.join(ganchos, 'commit-msg');
  fs.writeFileSync(rechazo, '#!/bin/sh\ngrep -q "^Merge branch" "$1" && { echo "Merge commit requires a descriptive message" >&2; exit 1; }\nexit 0\n');
  fs.chmodSync(rechazo, 0o755);
  const conf = `[core]\n\thooksPath = ${ganchos}\n`;
  fs.writeFileSync(path.join(casaReal, '.gitconfig'), conf);
  const xdg = path.join(casaReal, 'xdg');
  fs.mkdirSync(path.join(xdg, 'git'), { recursive: true });
  fs.writeFileSync(path.join(xdg, 'git', 'config'), conf);
  const global = path.join(casaReal, 'global.gitconfig');
  fs.writeFileSync(global, conf);
  f.escribir('arnes', 'tests/merge.test.js', [
    "const { execFileSync } = require('child_process'); const fs = require('fs'), os = require('os'), path = require('path');",
    "const d = fs.mkdtempSync(path.join(os.tmpdir(), 'juguete-'));",
    "const fecha = { ...process.env, GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };",
    "const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=p', '-c', 'user.email=p@ejemplo.invalid', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { stdio: 'pipe', env: fecha });",
    "g('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(d, 'a'), '1'); g('add', '-A'); g('commit', '-q', '-m', 'a');",
    "g('checkout', '-q', '-b', 'otra'); fs.writeFileSync(path.join(d, 'b'), '1'); g('add', '-A'); g('commit', '-q', '-m', 'b');",
    "g('checkout', '-q', 'main'); fs.writeFileSync(path.join(d, 'c'), '1'); g('add', '-A'); g('commit', '-q', '-m', 'c');",
    // borra su repo de juguete: lo que deja en su carpeta temporal la pondría roja
    "g('merge', '--no-edit', 'otra'); fs.rmSync(d, { recursive: true, force: true }); console.log('merge ok');",
  ].join('\n'));
  for (const env of [
    { HOME: casaReal },
    { GIT_CONFIG_GLOBAL: global },
    { XDG_CONFIG_HOME: xdg },
    { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: ganchos },
    { GIT_CONFIG_PARAMETERS: `'core.hooksPath'='${ganchos}'` },
  ]) {
    const r = runWith(f, { env: { HOME: casaReal, USERPROFILE: casaReal, ...env } });
    assert.strictEqual(r.status, 0, `${JSON.stringify(Object.keys(env))}\n${r.stdout}${r.stderr}${JSON.stringify(r.resumen && r.resumen.fallas)}`);
  }
});

// T-964: ninguna suite ve la configuración de git ni la carpeta de repos de quien corre, tampoco las que corren con la
// HOME real porque piden herramientas. La portable no recibe configuración global (su HOME vacía no tiene, como en la
// CI): la que se arma su propio ~/.gitconfig lo sigue viendo. Un clon «harness» en la carpeta de repos de la máquina daba 7 rojas en
// stuck-pr-notice; los ganchos globales de la máquina frenaban los commits de las que corren con la HOME real. Las que
// declaran `red`, `ado` o `repos-del-equipo` conservan las de la máquina: miden esos repos o usan sus credenciales.
// 🔴 mutación: aislar sólo a las portables → la que pide herramientas ve la carpeta de repos y el gancho la frena;
//    aislar también a la de `red`, `ado` o `repos-del-equipo` → pierde la configuración de la máquina; darle la
//    configuración propia a la portable → tapa la que se arma en su casa; dejar pasar la de las variables → el gancho llega.
test('T19b RunSuites_AnySuite_WithoutTheMachinesGitAndRepos (T-964) — sin los ganchos ni la carpeta de repos de quien corre, salvo las que los piden', () => {
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/portable.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/con-az.test.js', requiere: ['az'] },
    { raiz: 'arnes', ruta: 'tests/con-red.test.js', requiere: ['red'] },
    { raiz: 'arnes', ruta: 'tests/con-ado.test.js', requiere: ['ado'] },
    { raiz: 'arnes', ruta: 'tests/con-repos.test.js', requiere: ['repos-del-equipo'] },
  ] });
  const casaReal = fs.mkdtempSync(path.join(os.tmpdir(), 'casa-real-'));
  const ganchos = path.join(casaReal, 'ganchos');
  fs.mkdirSync(ganchos);
  fs.writeFileSync(path.join(ganchos, 'pre-commit'), '#!/bin/sh\necho "gancho de la máquina" >&2\nexit 1\n');
  fs.chmodSync(path.join(ganchos, 'pre-commit'), 0o755);
  const global = path.join(casaReal, 'global.gitconfig');
  fs.writeFileSync(global, `[core]\n\thooksPath = ${ganchos}\n`);
  const raizReal = path.join(casaReal, 'repos');
  fs.mkdirSync(path.join(raizReal, 'harness', '.git'), { recursive: true });
  const informe = (nombre) => [
    "const { spawnSync } = require('child_process'); const fs = require('fs'), os = require('os'), path = require('path');",
    "const d = fs.mkdtempSync(path.join(os.tmpdir(), 'juguete-'));",
    "const g = (...a) => spawnSync('git', ['-C', d, '-c', 'maintenance.auto=false', '-c', 'user.name=p', '-c', 'user.email=p@ejemplo.invalid', ...a], { encoding: 'utf8' });",
    "g('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(d, 'a'), '1'); g('add', '-A');",
    "const c = g('commit', '-q', '-m', 'a');",
    `fs.writeFileSync(${JSON.stringify(path.join(f.root, nombre))}, JSON.stringify({ commit: c.status, raiz: process.env.TYCON_REPOS_ROOT || null, global: process.env.GIT_CONFIG_GLOBAL || null }));`,
  ].join('\n');
  for (const n of ['portable', 'con-az', 'con-red', 'con-ado', 'con-repos']) f.escribir('arnes', `tests/${n}.test.js`, informe(`${n}.json`));
  const r = runWith(f, { env: { HOME: casaReal, USERPROFILE: casaReal, GIT_CONFIG_GLOBAL: global, TYCON_REPOS_ROOT: raizReal } });
  const leer = (n) => JSON.parse(fs.readFileSync(path.join(f.root, `${n}.json`), 'utf8'));
  const p = leer('portable'), az = leer('con-az');
  for (const [n, x] of [['portable', p], ['con-az', az]]) {
    assert.strictEqual(x.commit, 0, `${n}: el gancho de la máquina no frena su commit\n${r.stdout}${r.stderr}`);
    assert.ok(x.raiz && x.raiz !== raizReal && !fs.existsSync(path.join(x.raiz, 'harness')), `${n}: una carpeta de repos propia, vacía: ${x.raiz}`);
  }
  assert.strictEqual(p.global, null, 'la portable no recibe configuración global: su HOME vacía, como en la CI');
  assert.ok(az.global && az.global !== global, `la que corre con la HOME real recibe una propia: ${az.global}`);
  for (const n of ['con-red', 'con-ado', 'con-repos']) {
    const x = leer(n);
    assert.strictEqual(x.raiz, raizReal, `${n} conserva la carpeta de repos de la máquina`);
    assert.strictEqual(x.global, global, `${n} conserva su configuración de git (credenciales, repos que mide)`);
    assert.notStrictEqual(x.commit, 0, `${n}: por eso el gancho de la máquina sí la alcanza`);
  }
  // la configuración también viaja en variables: la que corre con la HOME real tampoco la recibe
  const r2 = runWith(f, { env: { HOME: casaReal, USERPROFILE: casaReal, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: ganchos } });
  assert.strictEqual(leer('con-az').commit, 0, `con-az: el gancho que viaja en variables no la alcanza\n${r2.stdout}${r2.stderr}`);
});

// La portable recibe además lo que la CI le pone a cada una: sin navegador (Chrome sin perfil se cuelga), sin el perfil
// del equipo, su propia carpeta temporal y las guías del árbol que se mide. Y si su HOME vacía no se puede armar, corre
// con la real y lo dice: la corrida no se cae. Las carpetas que dejó una corrida muerta se borran al arrancar.
// 🔴 mutación: no ponerle esas variables → TYCON_CHROME llega vacío; dejar que la falla al armar la HOME tumbe la corrida → exit 3.
test('T20 RunSuites_PortableSuite_CiEnvironment — el resto del ambiente de la CI, y una HOME que no se arma no tumba la corrida', () => {
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/ambiente.test.js', requiere: [] }] });
  f.escribir('arnes', 'tests/ambiente.test.js', `const fs=require('fs'),os=require('os'),path=require('path');fs.writeFileSync(${JSON.stringify(path.join(f.root, 'amb.json'))},JSON.stringify({home:process.env.HOME,chrome:process.env.TYCON_CHROME,profile:process.env.TYCON_PROFILE,guides:process.env.TYCON_GUIDES_DIR,tmp:os.tmpdir()}));`);
  const muerta = path.join(f.repo, '.advisors', 'suite-homes-999999');
  fs.mkdirSync(muerta, { recursive: true });
  const r = runWith(f);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const a = JSON.parse(fs.readFileSync(path.join(f.root, 'amb.json'), 'utf8'));
  assert.strictEqual(a.chrome, '0', 'sin navegador');
  assert.strictEqual(a.profile, '0', 'sin el perfil del equipo');
  assert.strictEqual(a.guides, path.resolve(f.repo), 'las guías del árbol que se mide');
  assert.ok(!a.tmp.startsWith(path.resolve(f.repo)), `la carpeta temporal queda fuera del repo, como en la CI: ${a.tmp}`);
  assert.ok(!fs.existsSync(muerta), 'la carpeta de una corrida muerta se borra');
  // Un archivo donde tiene que ir la carpeta de las HOME: no se puede armar ninguna.
  fs.rmSync(path.join(f.root, 'amb.json'));
  fs.rmSync(path.join(f.repo, '.advisors'), { recursive: true, force: true });
  fs.writeFileSync(path.join(f.repo, '.advisors'), 'x');
  const r2 = runWith(f);
  assert.strictEqual(r2.status, 0, r2.stdout + r2.stderr);
  assert.match(r2.stdout, /no pude armarle la HOME vacía/, 'lo dice');
  assert.ok(fs.existsSync(path.join(f.root, 'amb.json')), 'y la suite corrió igual');
});

// 🔴 Falla con: la portable hereda las variables que mudan las casas de quien corre el portón (`TYCON_HOME`,
//    `CODEX_HOME`, `CLAUDE_CONFIG_DIR`). La CI arma el ambiente de cero y no las tiene. Con `TYCON_HOME` puesto, el
//    lector de la carpeta del estado salía de la HOME vacía mientras la puerta de producción se quedaba en ella, y
//    prod-firewall T21 dejaba el estado en dos lugares sólo dentro del portón (issue #1855).
test('T20f RunSuites_PortableSuite_NoHomeOverrides — la portable no hereda TYCON_HOME, CODEX_HOME ni CLAUDE_CONFIG_DIR de quien corre (issue #1855)', () => {
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/casas.test.js', requiere: [] }] });
  f.escribir('arnes', 'tests/casas.test.js', `require('fs').writeFileSync(${JSON.stringify(path.join(f.root, 'casas.json'))},JSON.stringify({home:process.env.HOME,tycon:process.env.TYCON_HOME??null,codex:process.env.CODEX_HOME??null,claude:process.env.CLAUDE_CONFIG_DIR??null}));`);
  const ajena = path.join(f.root, 'casa-de-quien-corre');
  const r = runWith(f, { env: { TYCON_HOME: path.join(ajena, '.tycon'), CODEX_HOME: path.join(ajena, '.codex'), CLAUDE_CONFIG_DIR: path.join(ajena, '.claude') } });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const a = JSON.parse(fs.readFileSync(path.join(f.root, 'casas.json'), 'utf8'));
  assert.notStrictEqual(a.home, process.env.HOME, 'corrió con su HOME vacía');
  assert.deepStrictEqual({ tycon: a.tycon, codex: a.codex, claude: a.claude }, { tycon: null, codex: null, claude: null }, 'ninguna casa de quien corre llega a la HOME vacía');
});

// El árbol armado del privado vive en la carpeta temporal: las HOME bajo su `.advisors/` quedarían en ella, y hay suites
// que tratan esa carpeta como «de prueba» (un destino «fuera de lo temporal» bajo la HOME dejaría de serlo). El portón
// declara otra raíz para las HOME, fuera de la carpeta temporal; sin declararla, van bajo el repo como siempre.
// La variable es del portón: la suite no la hereda, o un corredor que ella misma lance pondría sus HOME en la raíz ajena.
// 🔴 mutación: ignorar TYCON_SUITE_HOMES_ROOT → la HOME de la suite queda bajo `.advisors/` del árbol.
// 🔴 mutación: sacarla de DEL_PORTON → la suite la ve.
test('T20e RunSuites_PortableSuite_HomesRootDeclared — la HOME vacía va bajo la raíz que declara el portón, y se borra', () => {
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/casa.test.js', requiere: [] }] });
  f.escribir('arnes', 'tests/casa.test.js', `const fs=require('fs');fs.writeFileSync(${JSON.stringify(path.join(f.root, 'casa.txt'))},process.env.HOME);fs.writeFileSync(${JSON.stringify(path.join(f.root, 'heredada.txt'))},String('TYCON_SUITE_HOMES_ROOT' in process.env));`);
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'raiz-casas-'));
  const r = runWith(f, { env: { TYCON_SUITE_HOMES_ROOT: raiz } });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.strictEqual(fs.readFileSync(path.join(f.root, 'heredada.txt'), 'utf8'), 'false', 'la suite no hereda la raíz del portón');
  const casa = fs.readFileSync(path.join(f.root, 'casa.txt'), 'utf8');
  assert.ok(casa.startsWith(path.join(raiz, 'suite-homes-')), `la HOME bajo la raíz declarada: ${casa}`);
  assert.ok(!casa.startsWith(path.resolve(f.repo)), 'y no bajo el árbol');
  assert.deepStrictEqual(fs.readdirSync(raiz), [], 'la carpeta de la corrida se borra al terminar');
  // sin declararla, bajo el repo
  const r2 = runWith(f);
  assert.strictEqual(r2.status, 0, r2.stdout + r2.stderr);
  assert.ok(fs.readFileSync(path.join(f.root, 'casa.txt'), 'utf8').startsWith(path.join(path.resolve(f.repo), '.advisors', 'suite-homes-')), 'sin raíz declarada, bajo .advisors del repo');
});

// «Correr todas» es una orden al corredor, no a cada suite: una suite que corre su propio portón de juguete la tomaría
// como suya y dejaría de acotar (las rojas falsas de las completas pedidas con la variable).
// 🔴 mutación: sacarla de DEL_PORTON → la suite la ve y el ambiente no la nombra entre las quitadas.
test('Corredor_QuitaTodasLasSuitesALasHijas @story-8.230 @ac-17 — con TYCON_GATE_ALL_SUITES=1 el corredor corre todo, pero la suite no la recibe', () => {
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/hija.test.js', requiere: [] }] });
  const marca = path.join(f.root, 'hija.txt');
  f.escribir('arnes', 'tests/hija.test.js', `require('fs').writeFileSync(${JSON.stringify(marca)}, String(process.env.TYCON_GATE_ALL_SUITES));`);
  const out = path.join(f.root, 'out.json');
  const r = spawnSync('node', [RUNNER, f.repo, out, '--skills', f.skills], { encoding: 'utf8', env: { ...process.env, TYCON_GATE_ALL_SUITES: '1' } });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.strictEqual(fs.readFileSync(marca, 'utf8'), 'undefined', 'la suite no la hereda');
  const amb = JSON.parse(fs.readFileSync(out, 'utf8')).ambiente || {};
  assert.ok((amb.removed || []).includes('TYCON_GATE_ALL_SUITES'), `el ambiente la nombra entre las quitadas: ${JSON.stringify(amb)}`);
});

// La carpeta temporal de una portable queda fuera de todo repo, como en la CI: hay suites que arman ahí un repo de
// juguete o suponen estar «fuera de un repo git». Dentro del árbol que se mide, git contesta la raíz de ese árbol.
// 🔴 mutación: la carpeta temporal dentro de la HOME vacía (bajo `.advisors/` del repo) → git la encuentra dentro del repo.
test('T20b RunSuites_PortableSuite_TmpOutsideRepo — la carpeta temporal de cada portable no está dentro del repo, es suya y se borra', () => {
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/tmp-a.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/tmp-b.test.js', requiere: [] },
  ] });
  spawnSync('git', ['init', '-q', f.repo]);
  const informe = (nombre) => `const os=require('os'),fs=require('fs'),{spawnSync}=require('child_process');const r=spawnSync('git',['-C',os.tmpdir(),'rev-parse','--show-toplevel'],{encoding:'utf8'});fs.writeFileSync(${JSON.stringify(path.join(f.root, nombre))},JSON.stringify({tmp:os.tmpdir(),status:r.status,top:r.stdout.trim()}));`;
  f.escribir('arnes', 'tests/tmp-a.test.js', informe('a.json'));
  f.escribir('arnes', 'tests/tmp-b.test.js', informe('b.json'));
  const r = runWith(f);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const a = JSON.parse(fs.readFileSync(path.join(f.root, 'a.json'), 'utf8'));
  const b = JSON.parse(fs.readFileSync(path.join(f.root, 'b.json'), 'utf8'));
  assert.notStrictEqual(a.status, 0, `git no encuentra un repo desde la carpeta temporal (contestó ${a.top})`);
  assert.ok(![os.tmpdir(), fs.realpathSync(os.tmpdir())].includes(path.resolve(a.tmp)), 'no es la carpeta temporal de la máquina entera');
  assert.notStrictEqual(a.tmp, b.tmp, 'cada portable con la suya');
  assert.ok(!fs.existsSync(a.tmp) && !fs.existsSync(b.tmp), 'se borran al terminar');
});

// La carpeta temporal de una corrida que murió sin limpiar (un kill -9) la barre la corrida siguiente, como las HOME.
// 🔴 mutación: sin el barrido de `suite-tmps-<pid>-` → la carpeta del proceso muerto queda para siempre.
test('T20c RunSuites_PortableSuite_OrphanTmpSwept — la carpeta temporal de un proceso que ya no vive se borra; la de uno vivo, no', () => {
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/nada.test.js', requiere: [] }] });
  f.escribir('arnes', 'tests/nada.test.js', '');
  const muerta = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-tmps-999999-'));
  const viva = fs.mkdtempSync(path.join(os.tmpdir(), `suite-tmps-${process.pid}-`));
  try {
    const r = runWith(f);
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.ok(!fs.existsSync(muerta), 'la del proceso muerto se barre');
    assert.ok(fs.existsSync(viva), 'la de un proceso vivo queda');
  } finally {
    fs.rmSync(muerta, { recursive: true, force: true });
    fs.rmSync(viva, { recursive: true, force: true });
  }
});

// Una suite que deja, dentro de su carpeta temporal, una carpeta sin permisos (el banco de controles prueba así un
// ~/.claude/skills al que no se puede entrar) no tumba la corrida: el borrado le devuelve los permisos y el resumen se
// escribe igual.
// 🔴 mutación: borrar sin devolver los permisos → ENOTEMPTY, el corredor se cae y no hay resumen.
test('T20d RunSuites_PortableSuite_LockedTmpRemoved — una carpeta sin permisos en la temporal no tumba la corrida', () => {
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/cerrada.test.js', requiere: [] }] });
  f.escribir('arnes', 'tests/cerrada.test.js', `const os=require('os'),fs=require('fs'),path=require('path');const d=path.join(os.tmpdir(),'sandbox','home','.claude','skills');fs.mkdirSync(d,{recursive:true});fs.chmodSync(d,0);fs.writeFileSync(${JSON.stringify(path.join(f.root, 'tmp.json'))},JSON.stringify({tmp:os.tmpdir()}));`);
  // lo que deja (una carpeta, con otras adentro) está en la línea de base: sale verde y su carpeta se borra igual
  f.escribir('arnes', 'tests/fixtures/leftover-tmp-baseline.json', JSON.stringify({ suites: { 'tests/cerrada.test.js': 1 } }));
  const r = runWith(f);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.resumen, `el resumen se escribe: ${r.stderr}`);
  assert.strictEqual(r.resumen.verdes, 1);
  const { tmp } = JSON.parse(fs.readFileSync(path.join(f.root, 'tmp.json'), 'utf8'));
  assert.ok(!fs.existsSync(tmp), 'la carpeta temporal se borra');
});

// El portón que acota, sin saber qué se tocó, corre todo: quien lo lanzó tiene que poder cortarlo antes de la primera suite.
function repoQueAcota() {
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/a.test.js' }, { raiz: 'arnes', ruta: 'tests/b.test.js' }] });
  f.escribir('arnes', 'tests/a.test.js', '// lib/x.js\nprocess.exit(0)');
  f.escribir('arnes', 'tests/b.test.js', 'process.exit(0)');
  return f;
}

test('SinBase_RepoQueAcota_NoCorreNada_YDiceComoSeguir — la completa no corre en la máquina', () => {
  // 🔴 mutación: sin base, correr todas las suites deja la máquina una hora ocupada con lo que corre la CI del pedido.
  const f = repoQueAcota();
  const r = spawnSync('node', [RUNNER, f.repo, path.join(f.root, 'o.json'), '--skills', f.skills, '--scoped-by-repo', 'la CI'], { encoding: 'utf8' });
  assert.equal(r.status, 7, `${r.stdout}\n${r.stderr}`);
  assert.doesNotMatch(r.stdout, /^ok {7}/m, 'no corre ninguna suite');
  assert.match(r.stderr, /sin acotar — .*la cubre la CI del pedido/);
  assert.match(r.stderr, /TYCON_COVERAGE_BASE="\$\(git merge-base origin\/main HEAD\)"/);
});

test('TopeDeLaMaquina_MasSuitesQueElTope_CorrenLasMasCercanas — las demás quedan para la CI del pedido', () => {
  // 🔴 mutación: sin tope, tocar una pieza que nombran cientos de suites las corre todas en la máquina del dev.
  const f = repoQueAcota();
  const escribir = (rel, texto) => { const p = path.join(f.repo, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, texto); };
  const lista = JSON.parse(fs.readFileSync(path.join(f.repo, 'scripts', 'tests', 'suites.json'), 'utf8'));
  // seis suites que leen lo tocado: una se llama como el archivo, otra lo nombra por su ruta, las demás por su nombre
  const nuevas = { 'pieza-propia.test.sh': 'pieza.js', 'por-ruta.test.sh': 'lib/pieza.js', 'n1.test.sh': 'pieza.js', 'n2.test.sh': 'pieza.js', 'n3.test.sh': 'pieza.js', 'tocada.test.sh': 'nada' };
  for (const [nombre, lee] of Object.entries(nuevas)) {
    escribir(`scripts/tests/${nombre}`, `#!/usr/bin/env bash\n# lee ${lee}\nexit 0\n`);
    lista.diarias.push({ raiz: 'arnes', ruta: `tests/${nombre}` });
  }
  fs.writeFileSync(path.join(f.repo, 'scripts', 'tests', 'suites.json'), JSON.stringify(lista));
  const touched = path.join(f.root, 't.json');
  fs.writeFileSync(touched, JSON.stringify({ known: true, files: ['lib/pieza.js', 'scripts/tests/tocada.test.sh'], sources: {} }));
  const out = path.join(f.root, 'o.json');
  const correr3 = (extra) => spawnSync('node', [RUNNER, f.repo, out, '--skills', f.skills, '--touched', touched, '--scoped-by-repo', 'la CI', ...extra], { encoding: 'utf8' });
  const r = correr3(['--max-suites', '3']);
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const resumen = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(resumen.scoped.capped, { max: 3, chosen: 6, deferred: 3 });
  const diferidas = resumen.deferred_suites.filter((d) => /pasa el tope de 3 suites de la máquina/.test(d.reason)).map((d) => path.basename(d.suite)).sort();
  assert.deepEqual(diferidas, ['n1.test.sh', 'n2.test.sh', 'n3.test.sh'], 'quedan afuera las menos cercanas');
  assert.match(r.stdout, /tope de la máquina: 6 suites leen lo tocado; corren las 3 más cercanas y 3 quedan fuera \(la suite completa la corre la CI\)/);
  assert.equal(resumen.corridas, 3);
  // la suite tocada corre siempre, aunque el tope sea menor
  const uno = correr3(['--max-suites', '1']);
  assert.equal(uno.status, 0, `${uno.stdout}\n${uno.stderr}`);
  assert.doesNotMatch(JSON.stringify(JSON.parse(fs.readFileSync(out, 'utf8')).deferred_suites), /tocada\.test\.sh/);
  // dentro del tope no se difiere nada por él
  const todas = correr3([]);
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).scoped.capped, undefined, todas.stdout);
});

test('TopeDeLaMaquina_CorridaCruzada_TambienTopa @T-556 — con la historia en otro repo (--only-touched), pasado el tope corren las más cercanas', () => {
  // 🔴 rojo si: el tope vive sólo en la corrida acotada por el repo → en la cruzada (la 8.343) tocar una pieza que
  //    nombran cientos de suites las corre todas en la máquina del dev, aunque la completa la corra la CI del pedido.
  const f = repoQueAcota();
  const escribir = (rel, texto) => { const p = path.join(f.repo, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, texto); };
  const lista = JSON.parse(fs.readFileSync(path.join(f.repo, 'scripts', 'tests', 'suites.json'), 'utf8'));
  const nuevas = { 'pieza-propia.test.sh': 'pieza.js', 'por-ruta.test.sh': 'lib/pieza.js', 'n1.test.sh': 'pieza.js', 'n2.test.sh': 'pieza.js', 'n3.test.sh': 'pieza.js', 'tocada.test.sh': 'nada' };
  for (const [nombre, lee] of Object.entries(nuevas)) {
    escribir(`scripts/tests/${nombre}`, `#!/usr/bin/env bash\n# lee ${lee}\nexit 0\n`);
    lista.diarias.push({ raiz: 'arnes', ruta: `tests/${nombre}` });
  }
  fs.writeFileSync(path.join(f.repo, 'scripts', 'tests', 'suites.json'), JSON.stringify(lista));
  const touched = path.join(f.root, 't.json');
  fs.writeFileSync(touched, JSON.stringify({ known: true, files: ['lib/pieza.js', 'scripts/tests/tocada.test.sh'], sources: {} }));
  const out = path.join(f.root, 'o.json');
  const r = spawnSync('node', [RUNNER, f.repo, out, '--skills', f.skills, '--touched', touched, '--only-touched', '--max-suites', '3'], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const resumen = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(resumen.capped, { max: 3, chosen: 6, deferred: 3 });
  const diferidas = resumen.deferred_suites.filter((d) => /pasa el tope de 3 suites de la máquina/.test(d.reason)).map((d) => path.basename(d.suite)).sort();
  assert.deepEqual(diferidas, ['n1.test.sh', 'n2.test.sh', 'n3.test.sh'], 'quedan afuera las menos cercanas');
  assert.match(r.stdout, /tope de la máquina: 6 suites leen lo tocado; corren las 3 más cercanas y 3 quedan fuera \(la suite completa la corre la CI del pedido\)/);
  assert.equal(resumen.corridas, 3);
});

test('ConBase_NoAvisa — sabiendo qué se tocó, y en un repo que no acota, no hay aviso', () => {
  // 🔴 mutación: avisar siempre gasta el aviso: se deja de leer.
  const f = repoQueAcota();
  const touched = path.join(f.root, 't.json');
  fs.writeFileSync(touched, JSON.stringify({ known: true, files: ['lib/x.js'], sources: {} }));
  const conBase = spawnSync('node', [RUNNER, f.repo, path.join(f.root, 'o.json'), '--skills', f.skills, '--touched', touched, '--scoped-by-repo', 'la CI'], { encoding: 'utf8' });
  assert.equal(conBase.status, 0, conBase.stderr);
  assert.doesNotMatch(conBase.stdout, /sin base:/);
  const sinClave = correr(f.repo, f.skills, path.join(f.root, 'o2.json'));
  assert.equal(sinClave.status, 0, sinClave.stderr);
  assert.doesNotMatch(sinClave.stdout, /sin base:/);
  // quien pidió todas, o una sola, ya sabe lo que corre
  const args = [RUNNER, f.repo, path.join(f.root, 'o3.json'), '--skills', f.skills, '--scoped-by-repo', 'la CI'];
  const todas = spawnSync('node', args, { encoding: 'utf8', env: { ...process.env, TYCON_GATE_ALL_SUITES: '1' } });
  assert.equal(todas.status, 0, todas.stderr);
  assert.doesNotMatch(todas.stdout, /sin base:/);
  const una = spawnSync('node', [...args, '--suite', 'tests/a.test.js'], { encoding: 'utf8' });
  assert.equal(una.status, 0, una.stderr);
  assert.doesNotMatch(una.stdout, /sin base:/);
});


test('A335 SuiteLiviana_SeAnotaMientrasCorre: una corrida de menos de 100 suites sin portón se anota como suite liviana mientras corre y se borra al terminar', () => {
  // 🔴 mutación: no anotar la suite liviana deja a su sesión «esperando turno» en la fila de la coordinadora mientras
  // corre; no borrarla al salir la deja «corriendo» hasta que el proceso muera
  const { stateDir } = require('../lib/state-dir.js');
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/a.test.js' }] });
  const home = path.join(f.root, 'home');
  const light = path.join(stateDir(home), 'coordination', 'light');
  const visto = path.join(f.root, 'visto.json');
  escribirVigia(f, 'tests/a.test.js', light, visto);
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: 's-liviana', TYCON_SUITE_TURN: '1' };
  delete env.TYCON_HOME;
  delete env.CODEX_SESSION_ID;
  delete env.TYCON_GATE_PROCESS;
  const r = spawnSync('node', [RUNNER, f.repo, path.join(f.root, 'out.json'), '--skills', f.skills], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  const anotados = JSON.parse(fs.readFileSync(visto, 'utf8'));
  assert.equal(anotados.length, 1, JSON.stringify(anotados));
  assert.equal(anotados[0].sid, 's-liviana');
  assert.deepEqual(fs.existsSync(light) ? fs.readdirSync(light) : [], [], 'al terminar, el registro se va');
});

test('T4 Porton_AcotadoArranca_BorraLaEspera @story-8.274 @ac-5: un portón sin turno borra la espera anotada al arrancar y se anota mientras corre', () => {
  // 🔴 mutación: no llamar a gateStarted cuando no se toma el turno (la nota de espera sigue, y la fila no ve el portón),
  // o no llamar a gateEnded al salir (el registro queda y la fila lo ve corriendo hasta que el proceso muera)
  const { stateDir } = require('../lib/state-dir.js');
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/a.test.js' }] });
  const home = path.join(f.root, 'home');
  const doing = path.join(stateDir(home), 'doing');
  fs.mkdirSync(doing, { recursive: true });
  const nota = path.join(doing, 's-espera.json');
  fs.writeFileSync(nota, JSON.stringify({ at: new Date().toISOString(), waitingFor: 'turno de la suite completa', waitingSince: new Date().toISOString() }));
  const gates = path.join(stateDir(home), 'coordination', 'gates');
  const visto = path.join(f.root, 'visto.json');
  // la suite mira, mientras corre, qué portones hay anotados (la coordinadora los lee igual, de esa carpeta)
  escribirVigia(f, 'tests/a.test.js', gates, visto);
  assert.ok(fs.existsSync(nota), 'la nota está antes del arranque');
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: 's-espera', TYCON_SUITE_TURN: '1', TYCON_GATE_PROCESS: String(process.pid) };
  delete env.TYCON_HOME;
  delete env.CODEX_SESSION_ID;
  const r = spawnSync('node', [RUNNER, f.repo, path.join(f.root, 'out.json'), '--skills', f.skills], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(nota), 'el portón arrancó y la espera sigue anotada');
  const anotados = JSON.parse(fs.readFileSync(visto, 'utf8'));
  assert.equal(anotados.length, 1, JSON.stringify(anotados));
  assert.equal(anotados[0].sid, 's-espera');
  assert.match(anotados[0].what, /1 suites? de /);
  assert.deepEqual(fs.existsSync(gates) ? fs.readdirSync(gates) : [], [], 'al terminar, el registro del portón se va');
  // una corrida que no es un portón (sin la marca de test-gate.sh) no toca la espera de nadie
  fs.writeFileSync(nota, JSON.stringify({ at: new Date().toISOString(), waitingFor: 'turno de la suite completa', waitingSince: new Date().toISOString() }));
  const sinMarca = { ...env };
  delete sinMarca.TYCON_GATE_PROCESS;
  assert.equal(spawnSync('node', [RUNNER, f.repo, path.join(f.root, 'out2.json'), '--skills', f.skills], { encoding: 'utf8', env: sinMarca }).status, 0);
  assert.ok(fs.existsSync(nota), 'una corrida de juguete de otra suite borró la espera de la sesión');

  // no poder anotarse se dice: si no, la fila pediría el «arrancá» encima de este portón sin que nadie se entere
  // 🔴 mutación: callar el error de gateStarted (devolver null igual que sin coordinadora)
  fs.rmSync(gates, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(gates), { recursive: true });
  fs.writeFileSync(gates, 'no es una carpeta');
  const roto = spawnSync('node', [RUNNER, f.repo, path.join(f.root, 'out3.json'), '--skills', f.skills], { encoding: 'utf8', env });
  assert.equal(roto.status, 0, `no poder anotarse no frena el portón: ${roto.stderr}`);
  assert.match(roto.stderr, /no pude anotar el portón: la fila de la coordinadora no lo va a ver \(/, roto.stderr);
  assert.ok(!fs.existsSync(nota), 'la espera se borra igual');
});

test('T-vigia SuiteDeJuguete_RutaConComillas_ElCodigoNoCambia: la suite que mira los portones lee sus rutas de su .json, no de su código', () => {
  // 🔴 mutación: volver a pegar las rutas en el código de la suite (una ruta con comillas o `${` lo rompe o lo cambia)
  const f = armar({ diarias: [] });
  // Windows no admite la comilla doble en un nombre: ahí van todas simples, y sigue siendo un nombre difícil
  const comillas = process.platform === 'win32' ? "'comillas'" : '"comillas"';
  const raro = path.join(f.root, `dir 'con' ${comillas} y \${x} \`fin\``);
  const gates = path.join(raro, 'gates');
  const visto = path.join(raro, 'visto.json');
  fs.mkdirSync(gates, { recursive: true });
  fs.writeFileSync(path.join(gates, 'g.json'), JSON.stringify({ sid: 's-uno' }));
  escribirVigia(f, 'tests/v.test.js', gates, visto);
  const suite = path.join(f.repo, 'scripts', 'tests', 'v.test.js');
  assert.equal(fs.readFileSync(suite, 'utf8'), CUERPO_VIGIA, 'el código de la suite no depende de las rutas');
  const r = spawnSync('node', [suite], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(visto, 'utf8')), [{ sid: 's-uno' }]);
});

// ── El portón acotado al lado del pase (8.286) ────────────────────────────────────────────────────────────────────

test('T-8.286a RunSuites_Threshold_SingleSource @story-8.286 @ac-8: el corte y el piso viven en heavy-turn.js y nadie los repite', () => {
  // 🔴 mutación: copiar el 40 en el corredor o en la coordinación deja dos cortes que se separan con el tiempo
  const tools = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'tools');
  const HT = require(path.join(tools, 'heavy-turn.js'));
  assert.equal(HT.BESIDE_PASS_MAX_SUITES, 40);
  assert.equal(HT.BESIDE_PASS_MIN_FREE_PCT, 40);
  const define = /\bBESIDE_PASS_(MAX_SUITES|MIN_FREE_PCT)\s*=/;
  assert.match(fs.readFileSync(path.join(tools, 'heavy-turn.js'), 'utf8'), define);
  for (const f of [RUNNER, path.join(tools, 'coordination.js')]) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), define, f);
});

test('T-8.286b RunSuites_GateBesidePass_Exit77NoResult @story-8.286 @ac-1 @ac-2: con un pase en vuelo, 41 suites no corren; sin pase, 20 corren y se anotan con cuántas', () => {
  // 🔴 mutación: no consultar el pase antes de anotarse, o no pasarle la cantidad a gateStarted
  const { stateDir } = require('../lib/state-dir.js');
  const rutas = (n) => Array.from({ length: n }, (_, i) => ({ raiz: 'arnes', ruta: `tests/s${i}.test.js` }));
  const preparar = (n) => {
    const f = armar({ diarias: rutas(n) });
    const home = path.join(f.root, 'home');
    const gates = path.join(stateDir(home), 'coordination', 'gates');
    const visto = path.join(f.root, 'visto.json');
    for (let i = 0; i < n; i += 1) {
      if (i) f.escribir('arnes', `tests/s${i}.test.js`, 'process.exit(0)');
      else escribirVigia(f, `tests/s${i}.test.js`, gates, visto);
    }
    fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
    const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: 's-uma', TYCON_SUITE_TURN: '1', TYCON_GATE_PROCESS: String(process.pid) };
    delete env.TYCON_HOME;
    delete env.CODEX_SESSION_ID;
    return { f, home, visto, env };
  };
  // un pase de otra sesión viva, lanzado hace un minuto
  const pase = (home) => {
    fs.writeFileSync(path.join(home, '.claude', 'sessions', 's-ana.json'), JSON.stringify({ pid: process.pid, sessionId: 's-ana', name: 'Ana', nameSource: 'user', status: 'busy', statusUpdatedAt: Date.now() }));
    const active = path.join(stateDir(home), 'active');
    fs.mkdirSync(active, { recursive: true });
    fs.writeFileSync(path.join(active, 's-ana.json'), JSON.stringify({ sessionId: 's-ana', storyId: '7.7', adversarial: { launchedAt: new Date(Date.now() - 60000).toISOString(), runId: 'wf_x' } }));
  };
  const grande = preparar(41);
  pase(grande.home);
  const out = path.join(grande.f.root, 'out.json');
  const r = spawnSync('node', [RUNNER, grande.f.repo, out, '--skills', grande.f.skills], { encoding: 'utf8', env: grande.env });
  assert.equal(r.status, 77, r.stderr);
  assert.match(r.stderr, /41 suites/);
  assert.match(JSON.parse(fs.readFileSync(out, 'utf8')).no_medido, /pase adversarial de la 7\.7/);
  assert.ok(!fs.existsSync(grande.visto), 'no corrió ninguna suite');

  const chico = preparar(20);
  const r2 = spawnSync('node', [RUNNER, chico.f.repo, path.join(chico.f.root, 'out.json'), '--skills', chico.f.skills], { encoding: 'utf8', env: chico.env });
  assert.equal(r2.status, 0, r2.stderr);
  const anotados = JSON.parse(fs.readFileSync(chico.visto, 'utf8'));
  assert.equal(anotados.length, 1, JSON.stringify(anotados));
  assert.equal(anotados[0].suites, 20);
});

test('T-853 RunSuites_GateBesideReserve_Exit77 (T-853): con el turno reservado para otra sesión, 41 suites no corren y dicen de quién es la reserva', () => {
  // 🔴 mutación: que el corredor mire sólo el pase y deje correr un portón grande al lado de lo reservado
  const { stateDir } = require('../lib/state-dir.js');
  const preparar = (n) => {
    const f = armar({ diarias: Array.from({ length: n }, (_, i) => ({ raiz: 'arnes', ruta: `tests/s${i}.test.js` })) });
    const home = path.join(f.root, 'home');
    for (let i = 0; i < n; i += 1) f.escribir('arnes', `tests/s${i}.test.js`, 'process.exit(0)');
    fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
    // la reserva para el pase de Moreno, viva, que puso otra sesión
    fs.writeFileSync(path.join(home, '.claude', 'sessions', 's-mor.json'), JSON.stringify({ pid: process.pid, sessionId: 's-mor', name: 'Moreno', nameSource: 'user', status: 'busy', statusUpdatedAt: Date.now() }));
    const coord = path.join(stateDir(home), 'coordination');
    fs.mkdirSync(coord, { recursive: true });
    fs.writeFileSync(path.join(coord, 'suite-reserve.json'), JSON.stringify({ sid: 's-coord', session: 'Coordinadora', what: 'pase T-845', at: Date.now(), to: 's-mor', toSession: 'Moreno' }));
    const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: 's-uma', TYCON_SUITE_TURN: '1', TYCON_GATE_PROCESS: String(process.pid) };
    delete env.TYCON_HOME;
    delete env.CODEX_SESSION_ID;
    return { f, env };
  };
  const grande = preparar(41);
  const out = path.join(grande.f.root, 'out.json');
  const r = spawnSync('node', [RUNNER, grande.f.repo, out, '--skills', grande.f.skills], { encoding: 'utf8', env: grande.env });
  assert.equal(r.status, 77, r.stderr);
  assert.match(JSON.parse(fs.readFileSync(out, 'utf8')).no_medido, /reservado para «pase T-845» de Moreno/);
  // el portón chico al lado de lo reservado depende de la memoria libre de la máquina: lo prueba heavy-turn.test.js
  // (HT-T853), con la memoria medida a mano
});

// ── 8.302: la pieza central ─────────────────────────────────────────────────────────────────────────────────────────
// Repo git de juguete: `scripts/lib/pieza.js` en la base, `n` suites de una línea que la nombran (s1 y s2 nombran además
// `cambiada`; la primera se llama `pieza-x`) y un cambio sin commitear: dentro de `cambiada`, o en un renglón que no
// encierra ninguna función (`arriba`).
const PIEZA = ['const ARRIBA = 1;', 'function cambiada(x) {', '  return x;', '}', 'function otra(y) {', '  return y;', '}', ''].join('\n');
function gitLab(dir, ...args) {
  const env = { ...process.env, GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
  return spawnSync('git', ['-C', dir, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'core.hooksPath=/dev/null',
    '-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { encoding: 'utf8', env }).stdout.trim();
}
function piezaLab(n, { cambio = 'cambiada' } = {}) {
  const rutas = Array.from({ length: n }, (_, i) => (i === 0 ? 'tests/pieza-x.test.sh' : `tests/s${i}.test.sh`));
  const f = armar({ diarias: rutas.map((ruta) => ({ raiz: 'arnes', ruta })) });
  rutas.forEach((ruta, i) => f.escribir('arnes', ruta, `# lee scripts/lib/pieza.js${i === 1 || i === 2 ? ' y prueba cambiada' : ''}\nexit 0\n`));
  f.escribir('arnes', 'lib/pieza.js', PIEZA);
  gitLab(f.repo, 'init', '-q');
  gitLab(f.repo, 'add', '-A');
  gitLab(f.repo, 'commit', '-qm', 'base');
  const base = gitLab(f.repo, 'rev-parse', 'HEAD');
  f.escribir('arnes', 'lib/pieza.js', cambio === 'arriba' ? PIEZA.replace('ARRIBA = 1', 'ARRIBA = 2') : PIEZA.replace('return x;', 'return x + 1;'));
  return { ...f, base };
}
const tocada = (l, extra = {}) => ({ known: true, files: ['scripts/lib/pieza.js'], base: { ref: l.base, source: 'la prueba' }, ...extra });
const diferidas = (r) => r.resumen.deferred_suites.map((d) => path.basename(d.suite));

test('T1 ScopedByRepo_CentralPiece_RunsOnlyNear @story-8.302 @ac-1 @ac-3 @ac-4 @ac-11 — una pieza que nombran 40 suites: corren sólo las que nombran lo que cambió o llevan su nombre', () => {
  // 🔴 mutación: sin la regla de cercanía corren las 40; sin el nombre del archivo (`pieza-x`) corren 2; sin el renglón
  //    por pieza, quien ve el portón no sabe cuántas quedaron afuera ni cómo correrlas.
  const l = piezaLab(40);
  const r = runScopedByRepo(l, { touched: tocada(l) });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.equal(r.resumen.corridas, 3, JSON.stringify(r.resumen.suites));
  assert.equal(r.resumen.deferred_suites.length, 37);
  for (const n of ['pieza-x.test.sh', 's1.test.sh', 's2.test.sh']) assert.ok(!diferidas(r).includes(n), `${n} corre`);
  for (const d of r.resumen.deferred_suites) {
    assert.match(d.reason, /^lee scripts\/lib\/pieza\.js, que nombran 40 suites, pero no nombra lo que cambió \(cambiada\); la suite completa la corre la CI de GitHub del pedido$/);
  }
  assert.match(r.stdout, /DIFERIDA s3\.test\.sh — lee scripts\/lib\/pieza\.js, que nombran 40 suites/);
  assert.match(r.stdout, /scripts\/lib\/pieza\.js: corrieron 3 de las 40 suites que la nombran \(para correrlas todas: TYCON_GATE_ALL_SUITES=1\)/);
  assert.deepEqual(r.resumen.scoped, { by: 'repo', full_suite_by: 'la CI de GitHub del pedido', none_touched: false });
});

test('T2 ScopedByRepo_BelowThreshold_AsToday @story-8.302 @ac-1 @ac-9 — con 39 suites no es pieza central: corren todas las que la nombran', () => {
  // 🔴 mutación: tope en 39 (o `>` en vez de `>=` corrido hacia abajo) → difiere 36 de un archivo que no es central.
  const l = piezaLab(39);
  const r = runScopedByRepo(l, { touched: tocada(l) });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.equal(r.resumen.corridas, 39);
  assert.equal(r.resumen.deferred_suites.length, 0);
  assert.doesNotMatch(r.stdout, /suites que la nombran/);
});

test('T3 ScopedByRepo_NamesUnknown_RunsAll @story-8.302 @ac-6 — sin saber qué cambió adentro corren las 40, con el motivo', () => {
  // 🔴 mutación: tratar «no sé» como «no nombra nada» → difiere 37 (o 39) sin saber qué cambió.
  const arriba = piezaLab(40, { cambio: 'arriba' });
  const r = runScopedByRepo(arriba, { touched: tocada(arriba) });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.equal(r.resumen.corridas, 40);
  assert.match(r.stdout, /scripts\/lib\/pieza\.js: no sé qué cambió adentro \(el renglón 1 cambió y no lo encierra ninguna función ni subcomando\): corren las 40 suites que la nombran/);
  const sinBase = piezaLab(40);
  const r2 = runScopedByRepo(sinBase, { touched: { known: true, files: ['scripts/lib/pieza.js'] } });
  assert.equal(r2.status, 0, `${r2.stdout}\n${r2.stderr}`);
  assert.equal(r2.resumen.corridas, 40);
  assert.match(r2.stdout, /scripts\/lib\/pieza\.js: no sé qué cambió adentro \(touched\.json no trae la base\): corren las 40 suites que la nombran/);
});

test('T3b ScopedByRepo_MergedTree_ReadsTheBaseOfTheRepoThatHasTheFile — en el árbol armado (`bases`, una por repo) lee el cambio contra la base del repo que tiene el archivo', () => {
  // 🔴 mutación: leer sólo `touched.base` (lo que hacía antes) → sin base, corren las 40; tomar la primera base sin mirar
  //    en qué repo está el archivo → «no sé» contra el repo que no lo tiene, corren las 40; aceptar el archivo en los dos
  //    repos → se compara contra una base adivinada.
  const l = piezaLab(40);
  const otro = fs.mkdtempSync(path.join(os.tmpdir(), 'suites-json-privado-'));
  gitLab(otro, 'init', '-q');
  fs.writeFileSync(path.join(otro, 'LEEME'), 'x\n');
  gitLab(otro, 'add', '-A');
  gitLab(otro, 'commit', '-qm', 'base');
  const basePriv = { repo: otro, ref: gitLab(otro, 'rev-parse', 'HEAD'), source: 'la prueba' };
  const basePub = { repo: l.repo, ref: l.base, source: 'la prueba' };
  const arbol = (bases) => ({ known: true, files: ['scripts/lib/pieza.js'], bases });
  const r = runScopedByRepo(l, { touched: arbol([basePriv, basePub]) });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.equal(r.resumen.corridas, 3, JSON.stringify(r.resumen.suites));
  assert.match(r.stdout, /scripts\/lib\/pieza\.js: corrieron 3 de las 40 suites que la nombran/);
  assert.equal(r.resumen.seleccion.bases.length, 2);
  // el archivo en los dos repos: no se adivina, corren las 40 con el motivo
  fs.mkdirSync(path.join(otro, 'scripts', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(otro, 'scripts', 'lib', 'pieza.js'), PIEZA);
  const dos = runScopedByRepo(l, { touched: arbol([basePriv, basePub]) });
  assert.equal(dos.resumen.corridas, 40);
  assert.match(dos.stdout, /pieza\.js está en 2 de los repos del árbol: no sé contra qué base comparar/);
  // en ninguno: tampoco
  fs.rmSync(path.join(otro, 'scripts'), { recursive: true, force: true });
  const sinArchivo = runScopedByRepo(l, { touched: arbol([basePriv]) });
  assert.equal(sinArchivo.resumen.corridas, 40);
  assert.match(sinArchivo.stdout, /no está en ningún repo de las bases de touched\.json/);
});

test('T4 ScopedByRepo_OtherTouchedOrStorySuite_StillRuns @story-8.302 @ac-5 @ac-10 — la que nombra otro archivo tocado, la tocada y la repetida corren aunque nombren la pieza', () => {
  // 🔴 mutación: aplicar la cercanía a toda suite que nombra la pieza → s5 (nombra otro.js), s6 (tocada) o s7 (repetida)
  //    quedan diferidas.
  const l = piezaLab(40);
  l.escribir('arnes', 'tests/s5.test.sh', '# lee scripts/lib/pieza.js y scripts/lib/otro.js\nexit 0\n');
  l.escribir('arnes', 'lib/otro.js', 'module.exports = 1;\n');
  const r = runScopedByRepo(l, { touched: tocada(l, {
    files: ['scripts/lib/pieza.js', 'scripts/lib/otro.js', 'scripts/tests/s6.test.sh'],
    rerun_suites: ['tests/s7.test.sh'],
  }) });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  for (const n of ['s5.test.sh', 's6.test.sh', 's7.test.sh']) assert.ok(!diferidas(r).includes(n), `${n} corre: ${diferidas(r)}`);
  assert.equal(r.resumen.corridas, 6, JSON.stringify(r.resumen.suites));
  assert.match(r.stdout, /scripts\/lib\/pieza\.js: corrieron 6 de las 40 suites que la nombran/);
});

test('T8 NotScopedByRepo_NoCentralRule @story-8.302 @ac-9 — sin el portón acotado por el repo, con TYCON_GATE_ALL_SUITES=1 o con --suite, lo de hoy', () => {
  // 🔴 mutación: aplicar la regla fuera de `byRepo` → la corrida sin acotar, la de todas o la pedida difieren suites.
  const l = piezaLab(40);
  const sinAcotar = runWith(l, { touched: tocada(l) });
  assert.equal(sinAcotar.status, 0, `${sinAcotar.stdout}\n${sinAcotar.stderr}`);
  assert.equal(sinAcotar.resumen.corridas, 40);
  const tf = path.join(l.root, 'touched.json');
  const args = [RUNNER, l.repo, path.join(l.root, 'o.json'), '--skills', l.skills, '--touched', tf, '--scoped-by-repo', 'la CI'];
  const todas = spawnSync('node', args, { encoding: 'utf8', env: { ...process.env, TYCON_GATE_ALL_SUITES: '1' } });
  assert.equal(todas.status, 0, todas.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(l.root, 'o.json'), 'utf8')).corridas, 40);
  const una = spawnSync('node', [...args, '--suite', 'tests/s9.test.sh'], { encoding: 'utf8' });
  assert.equal(una.status, 0, una.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(l.root, 'o.json'), 'utf8')).corridas, 1);
  for (const out of [sinAcotar.stdout, todas.stdout, una.stdout]) assert.doesNotMatch(out, /suites que la nombran|no nombra lo que cambió/);
});

test('T4b RunSuites_CentralPiece_ReactivatedRunsAndDeferredHasEntry @story-8.299 @ac-3 @ac-4 @story-8.309 — la cercanía no difiere una suite que vuelve, y lo que difiere trae su entrada', () => {
  // 🔴 mutación: la regla de la pieza central antes que la de las que vuelven difiere s3; sin `entrada` en su rama, lo
  //    guardado no puede sacar de las diferidas una suite que después corrió.
  const l = piezaLab(40);
  const r = runScopedByRepo(l, { touched: tocada(l, { reactivated_suites: ['arnes:tests/s3.test.sh'] }) });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.ok(!diferidas(r).includes('s3.test.sh'), 's3 vuelve por sus carpetas: corre');
  assert.match(r.stdout, /VUELVE   s3\.test\.sh/);
  assert.equal(r.resumen.deferred_suites.length, 36);
  for (const d of r.resumen.deferred_suites) assert.deepEqual(Object.keys(d.entrada || {}).sort(), ['raiz', 'ruta'], JSON.stringify(d));
});

test('RunSuites_RerunAndReactivated_RunsOnceNotAbsent @story-8.309 @ac-6 @ac-7 — una suite repetida que además vuelve por sus carpetas corre una vez y no sale ausente', () => {
  // 🔴 mutación: la rama de las repetidas no la anota como hallada entre las que vuelven, y la corrida sale roja por una
  //    «ausente» que corrió en verde (también una suite en espera a main cuya carpeta se tocó).
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/g.test.js', gate_only_when_touching: ['G/**'] }] });
  f.escribir('arnes', 'tests/g.test.js', 'process.exit(0)');
  const tf = path.join(f.root, 'touched.json');
  fs.writeFileSync(tf, JSON.stringify({ known: true, files: ['G/a.js'], sources: {}, rerun_suites: ['tests/g.test.js'], reactivated_suites: ['arnes:tests/g.test.js'] }));
  const out = path.join(f.root, 'o.json');
  const r = spawnSync('node', [RUNNER, f.repo, out, '--skills', f.skills, '--touched', tf, '--scoped-by-repo', 'la CI'], { encoding: 'utf8' });
  const res = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.deepEqual(res.ausentes, []);
  assert.deepEqual(res.suites.map((s) => s.entrada.ruta), ['tests/g.test.js'], 'corrió una sola vez');
  assert.doesNotMatch(r.stdout, /AUSENTE/);
});

test('T4 RunSuites_Reactivated_PastFiltersOrAbsent @story-8.299 @ac-3 @ac-4 @ac-9 — una reactivada corre sin filtros, una que no está en la lista es ausente, con --suite no se miran, y cada diferida trae su entrada', () => {
  // 🔴 mutación: pasar la reactivada por los filtros la vuelve a diferir (no nombra lo tocado) y lo guardado queda sin
  // medirla; una reactivada que no está en la lista, salteada callada, dejaría verde lo que nadie corrió.
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/a.test.js' },
    { raiz: 'arnes', ruta: 'tests/g.test.js', gate_only_when_touching: ['G/**'] },
    { raiz: 'arnes', ruta: 'tests/h.test.js', gate_only_when_touching: ['H/**'] },
  ] });
  f.escribir('arnes', 'tests/a.test.js', '// lib/x.js\nprocess.exit(0)');
  f.escribir('arnes', 'tests/g.test.js', 'process.exit(0)');
  f.escribir('arnes', 'tests/h.test.js', 'process.exit(0)');
  const tf = path.join(f.root, 'touched.json');
  fs.writeFileSync(tf, JSON.stringify({ known: true, files: ['lib/x.js'], sources: {}, reactivated_suites: ['arnes:tests/g.test.js', 'arnes:tests/zz.test.js'],
    reactivated_reasons: { 'arnes:tests/g.test.js': 'la completa la difirió y lo cambiado toca G/**' } }));
  const base = (out) => [RUNNER, f.repo, path.join(f.root, out), '--skills', f.skills, '--touched', tf, '--scoped-by-repo', 'la CI'];
  const leer = (out) => JSON.parse(fs.readFileSync(path.join(f.root, out), 'utf8'));
  let r = spawnSync('node', base('o1.json'), { encoding: 'utf8' });
  let res = leer('o1.json');
  assert.notEqual(r.status, 0, `la ausente es rojo\n${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /^VUELVE\s+g\.test\.js — la completa la difirió y lo cambiado toca G\/\*\*$/m, r.stdout);
  assert.ok(res.suites.some((s) => s.entrada.ruta === 'tests/g.test.js' && s.exit === 0), `g corrió aunque no nombra lo tocado\n${r.stdout}`);
  assert.deepEqual(res.ausentes, ['arnes:tests/zz.test.js']);
  assert.match(r.stdout, /^AUSENTE\s+arnes:tests\/zz\.test\.js — lo cambiado la vuelve a hacer correr, pero ya no está en la lista de suites$/m, r.stdout);
  const h = res.deferred_suites.find((d) => d.suite.split(path.sep).join('/').endsWith('/tests/h.test.js'));
  assert.deepEqual(h && h.entrada, { raiz: 'arnes', ruta: 'tests/h.test.js' }, JSON.stringify(res.deferred_suites));
  // con --suite de otra: sólo esa, y ninguna ausente por las reactivadas
  r = spawnSync('node', [...base('o2.json'), '--suite', 'tests/a.test.js'], { encoding: 'utf8' });
  res = leer('o2.json');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(res.suites.map((s) => s.entrada.ruta), ['tests/a.test.js']);
  assert.deepEqual(res.ausentes, []);
  assert.doesNotMatch(r.stdout, /VUELVE|zz\.test\.js/);
});

// 🔴 mutación: el tope sin piso (guard-record, de 27 s, se cortaría a los 2 min con la máquina cargada), sin techo, con
// los tiempos de otra suite, o tomando un valor que no es un número entero de segundos.
test('TopeDeSuite_CincoVecesLoMasLento_EntrePisoYTecho (fila 126 c)', () => {
  const { topeDeSuite, TOPE_PISO_MS, TOPE_TECHO_MS } = require(RUNNER);
  assert.deepStrictEqual([TOPE_PISO_MS, TOPE_TECHO_MS], [10 * 60000, 60 * 60000]);
  const runs = [
    { suites: [{ s: 'tests/guard-record.test.sh', ms: 11000 }, { s: 'tests/lenta.test.sh', ms: 6 * 60000 }] },
    { suites: [{ s: 'tests/guard-record.test.sh', ms: 27000 }, { s: 'tests/eterna.test.sh', ms: 20 * 60000 }] },
  ];
  assert.deepStrictEqual(topeDeSuite('tests/nueva.test.sh', runs, {}), { ms: TOPE_TECHO_MS, por: 'sin medición en esta máquina: el techo (entre 10 y 60 min)' });
  assert.strictEqual(topeDeSuite('tests/guard-record.test.sh', runs, {}).ms, TOPE_PISO_MS, '5 × 27 s queda en el piso');
  assert.match(topeDeSuite('tests/guard-record.test.sh', runs, {}).por, /^5 veces lo más que tardó en esta máquina \(27 s\), entre 10 y 60 min$/);
  assert.strictEqual(topeDeSuite('tests/lenta.test.sh', runs, {}).ms, 30 * 60000, '5 × 6 min');
  assert.strictEqual(topeDeSuite('tests/eterna.test.sh', runs, {}).ms, TOPE_TECHO_MS, '5 × 20 min queda en el techo');
  assert.strictEqual(topeDeSuite('tests/x.test.sh', [null, { suites: [null, { s: 'tests/x.test.sh', ms: 'roto' }] }], {}).ms, TOPE_TECHO_MS, 'lo ilegible no cuenta');
  // la variable lo fija para todas; 0 lo saca; lo que no es un entero de segundos no cuenta
  assert.deepStrictEqual(topeDeSuite('tests/eterna.test.sh', runs, { TYCON_SUITE_MAX_SECONDS: ' 90 ' }), { ms: 90000, por: 'fijado con TYCON_SUITE_MAX_SECONDS' });
  assert.strictEqual(topeDeSuite('tests/eterna.test.sh', runs, { TYCON_SUITE_MAX_SECONDS: '0' }).ms, null);
  for (const v of ['', 'abc', '1.5', '-3']) assert.strictEqual(topeDeSuite('tests/lenta.test.sh', runs, { TYCON_SUITE_MAX_SECONDS: v }).ms, 30 * 60000, `«${v}» no cuenta`);
  // más de lo que acepta un reloj de Node lo dispararía al instante: queda en ese máximo
  assert.strictEqual(topeDeSuite('tests/lenta.test.sh', runs, { TYCON_SUITE_MAX_SECONDS: '3000000' }).ms, 2 ** 31 - 1);
});

// 🔴 mutación: leer el historial de otro archivo que el que anota el portón (TYCON_SUITE_TIMES), o tirar sin registro.
test('TopeDeSuite_ElHistorialEsElQueAnotaElPorton (fila 126 c)', () => {
  const { historialDeTiempos } = require(RUNNER);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'suites-json-tiempos-'));
  const file = path.join(dir, 'tiempos.jsonl');
  fs.writeFileSync(file, `${JSON.stringify({ ts: '2026-11-23T10:00:00.000Z', suites: [{ s: 'tests/guard-record.test.sh', ms: 27000, exit: 0 }] })}\n`);
  const runs = historialDeTiempos({ TYCON_SUITE_TIMES: file });
  assert.deepStrictEqual(runs.flatMap((r) => r.suites.map((s) => [s.s, s.ms])), [['tests/guard-record.test.sh', 27000]]);
  assert.deepStrictEqual(historialDeTiempos({ TYCON_SUITE_TIMES: path.join(dir, 'no-esta.jsonl') }), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

// 🔴 mutación: no cortar la suite que pasa su tope, cortar sólo su proceso y no su grupo (el nieto queda vivo), no
// rematar con SIGKILL a la que ignora el SIGTERM, contar verde a la que lo atiende y sale 0, esperar para siempre a la
// que dejó un nieto fuera de su grupo con la salida abierta, callar el motivo, o anotar su tiempo en el registro.
test('TopeDeSuite_LaQuePasaSuTopeSeCortaConSuGrupoYCuentaRoja (fila 126 c)', () => {
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/colgada.test.sh' },
    { raiz: 'arnes', ruta: 'tests/sorda.test.js' },
    { raiz: 'arnes', ruta: 'tests/educada.test.js' },
    { raiz: 'arnes', ruta: 'tests/fugada.test.js' },
    { raiz: 'arnes', ruta: 'tests/rapida.test.js' },
  ] });
  const nieto = path.join(f.root, 'nieto.pid');
  const fugado = path.join(f.root, 'fugado.pid');
  // la colgada deja un nieto que duerme; la sorda ignora el SIGTERM; la educada lo atiende y sale 0; la fugada deja un
  // nieto en otro grupo con su salida abierta (el cierre de la suite no llega nunca)
  f.escribir('arnes', 'tests/colgada.test.sh', `sleep 300 &\necho $! > ${JSON.stringify(nieto)}\nwait\n`);
  f.escribir('arnes', 'tests/sorda.test.js', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);");
  f.escribir('arnes', 'tests/educada.test.js', "process.on('SIGTERM', () => process.exit(0)); setInterval(() => {}, 1000);");
  f.escribir('arnes', 'tests/fugada.test.js', [
    "const n = require('child_process').spawn('sleep', ['300'], { detached: true, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] });",
    `require('fs').writeFileSync(${JSON.stringify(fugado)}, String(n.pid));`,
    'setInterval(() => {}, 1000);',
  ].join('\n'));
  f.escribir('arnes', 'tests/rapida.test.js', 'process.exit(0)');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'suites-json-casa-'));
  // el registro de tiempos, en un archivo propio: el de la carpeta de estado depende del entorno de quien corre la prueba
  const tiempos = path.join(home, 'tiempos.jsonl');
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_HOME: path.join(home, '.tycon'), TYCON_SUITE_MAX_SECONDS: '2', TYCON_SUITE_TIMES: tiempos };
  delete env.NODE_TEST_CONTEXT;
  const out = path.join(f.root, 'out.json');
  // stable-data: el reloj mide cuánto tarda la corrida, que es lo que se prueba; ninguna fecha entra en el resultado
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [RUNNER, f.repo, out, '--skills', f.skills], { encoding: 'utf8', env, timeout: 60000 });
  const ms = Date.now() - t0;
  assert.equal(r.status, 1, r.stdout + r.stderr);
  // tope de 2 s, y la gracia con un tope tan corto es de 1 s: la fugada se suelta a los ~4 s
  assert.ok(ms < 20000, `no espera a las colgadas (${ms} ms)`);
  const res = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(res.verdes, 1, 'la rápida sigue verde');
  const fallas = new Map(res.fallas.map((x) => [path.basename(x.ruta), x]));
  // el fugado no es de la suite: lo mata la prueba, pase lo que pase
  try { process.kill(Number(fs.readFileSync(fugado, 'utf8').trim()), 'SIGKILL'); } catch { /* ya no estaba */ }
  for (const n of ['colgada.test.sh', 'sorda.test.js', 'educada.test.js', 'fugada.test.js']) {
    const x = fallas.get(n);
    assert.ok(x, `${n} cuenta roja`);
    assert.equal(x.exit, 124, n);
    assert.deepStrictEqual(x.casos, ['❌ cortada por tiempo: pasó su tope de 2 s (fijado con TYCON_SUITE_MAX_SECONDS)'], n);
  }
  assert.match(r.stdout, /ROJO\(124\) .*colgada\.test\.sh — cortada por tiempo \(tope 2 s\)/);
  // el nieto murió con su grupo
  const pid = Number(fs.readFileSync(nieto, 'utf8').trim());
  let vivo = true;
  for (let i = 0; i < 20 && vivo; i++) {
    try { process.kill(pid, 0); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); } catch (e) { vivo = e.code !== 'ESRCH'; }
  }
  assert.ok(!vivo, `el nieto ${pid} sigue vivo`);
  // el registro de tiempos anota la rápida y no las cortadas
  assert.ok(fs.existsSync(tiempos), 'el corredor anota sus tiempos');
  const anotadas = fs.readFileSync(tiempos, 'utf8').trim().split('\n').flatMap((l) => JSON.parse(l).suites.map((s) => s.s));
  assert.deepStrictEqual(anotadas, ['tests/rapida.test.js']);
  fs.rmSync(home, { recursive: true, force: true });
});

test('Launch_SinElGitDelPadre (A378): GIT_DIR y compañía no llegan a la suite', () => {
  // 🔴 rojo: el portón corre dentro de un gancho de git; heredadas, esas variables hacían que los git de una suite sobre su
  // repo de juguete cayeran sobre el repo de verdad (un commit «base» y un empuje a main, en una revisión del 1/12)
  const { launch } = require(RUNNER);
  const padre = { PATH: process.env.PATH, GIT_DIR: '/otro/.git', GIT_WORK_TREE: '/otro', GIT_INDEX_FILE: '/otro/.git/index', GIT_COMMON_DIR: '/otro/.git', OTRA: 'queda' };
  for (const ruta of ['tests/x.test.js', 'tests/x.test.sh']) {
    const env = launch({ ruta }, null, padre)[2];
    for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) assert.ok(!(k in env), `${ruta}: ${k} llega a la suite`);
    assert.strictEqual(env.OTRA, 'queda', 'el resto del ambiente pasa');
  }
});

// ── La carpeta temporal y el entorno de cada suite ──
// Una suite de juguete que anota, al lado de su archivo, su carpeta temporal, sus tres variables, su grupo de procesos y
// su ambiente entero.
const CUERPO_INFORME = `const fs=require('fs'),os=require('os'),{spawnSync}=require('child_process');
const pg=process.platform==='win32'?null:spawnSync('ps',['-o','pgid=','-p',String(process.pid)],{encoding:'utf8'}).stdout.trim();
fs.writeFileSync(__filename+'.informe.json',JSON.stringify({tmp:os.tmpdir(),TMPDIR:process.env.TMPDIR,TEMP:process.env.TEMP,TMP:process.env.TMP,pgid:pg,env:process.env}));`;
const informe = (f, ruta) => JSON.parse(fs.readFileSync(path.join(f.repo, 'scripts', ruta + '.informe.json'), 'utf8'));
// la carpeta temporal «de la máquina» del corredor: una propia de la prueba, para ver qué queda en ella
function maquinaDe(f) {
  const m = path.join(f.root, 'maquina');
  fs.mkdirSync(m, { recursive: true });
  return { m, env: { TMPDIR: m, TEMP: m, TMP: m, TYCON_SUITE_TIMES: 'off' } };
}
const SIN_GRUPOS = process.platform === 'win32' && 'Windows no tiene grupos de procesos: la suite corre dentro del árbol de quien la lanza';

// 🔴 mutación: dar carpeta propia sólo a las portables (como antes), compartirla entre suites, o no poner TEMP/TMP →
//    la no portable escribe en la carpeta temporal de la máquina.
test('T1 Corredor_CadaSuiteSuCarpetaTemporal @story-10.33 @ac-1 — portable y no portable, cada una con la suya, bajo la del corredor', () => {
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/p.test.js', requiere: [] }, { raiz: 'arnes', ruta: 'tests/n.test.js', requiere: ['red'] }] });
  f.escribir('arnes', 'tests/p.test.js', CUERPO_INFORME);
  f.escribir('arnes', 'tests/n.test.js', CUERPO_INFORME);
  const { m, env } = maquinaDe(f);
  const r = runWith(f, { env });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const vistos = ['tests/p.test.js', 'tests/n.test.js'].map((ruta) => informe(f, ruta));
  for (const v of vistos) {
    assert.strictEqual(v.tmp, v.TMPDIR, 'os.tmpdir() de la suite es su TMPDIR');
    assert.strictEqual(v.TEMP, v.TMPDIR);
    assert.strictEqual(v.TMP, v.TMPDIR);
    const rel = path.relative(m, v.tmp).split(path.sep);
    assert.strictEqual(rel.length, 2, `la de la suite va adentro de la del corredor: ${v.tmp}`);
    assert.match(rel[0], /^suite-tmps-/);
    assert.ok(!fs.existsSync(v.tmp), 'se borra al terminar');
  }
  assert.notStrictEqual(vistos[0].tmp, vistos[1].tmp, 'cada suite con la suya');
  assert.deepStrictEqual(fs.readdirSync(m), [], 'el corredor no deja nada en la carpeta temporal de la máquina');
});

// 🔴 mutación: no contar lo que queda, perdonar sin mirar la base, juzgar a la cortada, o no borrar la carpeta.
test('T4 Corredor_SuiteQueDejaAlgo_Roja @story-10.33 @ac-2 @ac-5 — deja algo, en la base, sale de la base, cortada', () => {
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/deja.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/base.test.js', requiere: ['red'] },
    { raiz: 'arnes', ruta: 'tests/limpia.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/cortada.test.js', requiere: ['red'] },
  ] });
  const pgid = path.join(f.root, 'cortada.pgid');
  f.escribir('arnes', 'tests/deja.test.js', "require('fs').writeFileSync(require('path').join(require('os').tmpdir(), 'x.txt'), 'x');");
  f.escribir('arnes', 'tests/base.test.js', "require('fs').writeFileSync(require('path').join(require('os').tmpdir(), 'y.txt'), 'y');");
  f.escribir('arnes', 'tests/limpia.test.js', '');
  f.escribir('arnes', 'tests/cortada.test.js', [
    "const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');",
    "fs.writeFileSync(path.join(os.tmpdir(), 'z.txt'), 'z');",
    "spawn('sleep', ['300'], { stdio: 'ignore' });",
    `if (process.platform !== 'win32') fs.writeFileSync(${JSON.stringify(pgid)}, require('child_process').spawnSync('ps', ['-o', 'pgid=', '-p', String(process.pid)], { encoding: 'utf8' }).stdout.trim());`,
    'setInterval(() => {}, 1000);',
  ].join('\n'));
  f.escribir('arnes', 'tests/fixtures/leftover-tmp-baseline.json', JSON.stringify({ suites: { 'tests/base.test.js': 1, 'tests/limpia.test.js': 2 } }));
  const { m, env } = maquinaDe(f);
  const r = runWith(f, { env: { ...env, TYCON_SUITE_MAX_SECONDS: '2' } });
  assert.strictEqual(r.status, 1, r.stdout + r.stderr);
  const fallas = new Map(r.resumen.fallas.map((x) => [x.entrada.ruta, x]));
  const deja = fallas.get('tests/deja.test.js');
  assert.ok(deja, 'la que deja algo sale roja');
  assert.ok(deja.casos.some((c) => /dejó 1 entradas en su carpeta temporal/.test(c) && /x\.txt/.test(c)), JSON.stringify(deja.casos));
  assert.ok(!fallas.has('tests/base.test.js'), 'la de la base con el mismo número queda verde');
  assert.ok(!fallas.has('tests/limpia.test.js'));
  assert.deepStrictEqual(r.resumen.leftover.leave_baseline, ['tests/limpia.test.js'], 'la de la base que ya no deja nada pide salir');
  assert.match(r.stdout, /tests\/limpia\.test\.js.*sacala de .*leftover-tmp-baseline\.json/);
  const cortada = fallas.get('tests/cortada.test.js');
  assert.strictEqual(cortada && cortada.exit, 124, 'la cortada sale con el veredicto del tope');
  assert.ok(!cortada.casos.some((c) => /dejó \d+ entradas/.test(c)), 'lo que dejó la cortada no se juzga');
  assert.deepStrictEqual(r.resumen.leftover.cut, [{ suite: 'tests/cortada.test.js', entries: 1 }]);
  assert.match(r.stdout, /cortada por el tope: dejó 1 entradas, no se juzgan/);
  assert.deepStrictEqual(fs.readdirSync(m), [], 'ninguna carpeta queda, tampoco la de la cortada');
  if (!SIN_GRUPOS) {
    const g = Number(fs.readFileSync(pgid, 'utf8'));
    let vivo = true;
    for (let i = 0; i < 30 && vivo; i++) {
      try { process.kill(-g, 0); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); } catch (e) { vivo = e.code !== 'ESRCH'; }
    }
    assert.ok(!vivo, `queda un proceso del grupo ${g} de la cortada`);
  }
});

// 🔴 mutación: medir apenas cierra la suite, sin esperar a sus procesos de fondo → la copia que el de fondo borra más
//    tarde cuenta como resto: verde con la máquina libre, rojo con la máquina cargada (T-1700, el caso de T-1879).
test('T-1700 Corredor_EsperaAlDeFondoDeLaSuite_AntesDeMedir @story-10.33 @ac-2', { skip: process.platform === 'win32' && 'en Windows no se ve el ambiente de los procesos: el corredor no espera' }, () => {
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/fondo.test.js', requiere: [] }] });
  // el de fondo tarda más que cualquier medida inmediata: es la máquina cargada, siempre
  const deFondo = "setTimeout(() => { require('fs').rmSync(require('path').join(require('os').tmpdir(), 'copia.json'), { force: true }); }, 1500);";
  f.escribir('arnes', 'tests/fondo.test.js', [
    "const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');",
    "fs.writeFileSync(path.join(os.tmpdir(), 'copia.json'), '{}');",
    `spawn(process.execPath, ['-e', ${JSON.stringify(deFondo)}], { detached: true, stdio: 'ignore' }).unref();`,
  ].join('\n'));
  const { m, env } = maquinaDe(f);
  const r = runWith(f, { env });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.deepStrictEqual(r.resumen.leftover.red, [], 'lo que el de fondo borra al terminar no es un resto');
  assert.match(r.stdout, /tests\/fondo\.test\.js: esperé 1 proceso\(s\) de fondo de la suite/);
  assert.deepStrictEqual(fs.readdirSync(m), [], 'ninguna carpeta queda');
});

// 🔴 mutación: cortar a los procesos de fondo pasado el tope sin decirlo → una suite que deja un servidor vivo pasa
//    callada (el corte tiene que quedar en el reporte de la suite y en el resumen).
test('T-1700 Corredor_CorteDeLosDeFondo_QuedaEnElReporte @story-10.33 @ac-2', { skip: process.platform === 'win32' && 'en Windows no se ve el ambiente de los procesos: el corredor no espera' }, () => {
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/servidor.test.js', requiere: [] }] });
  f.escribir('arnes', 'tests/servidor.test.js', [
    "const { spawn } = require('child_process');",
    "spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { detached: true, stdio: 'ignore' }).unref();",
  ].join('\n'));
  const { env } = maquinaDe(f);
  const r = runWith(f, { env: { ...env, TYCON_WAIT_TIMES: 'suites.background_wait_ms=500' } });
  assert.deepStrictEqual(r.resumen.leftover.background_cut.map((x) => [x.suite, x.processes]), [['tests/servidor.test.js', 1]], JSON.stringify(r.resumen.leftover));
  const s = r.resumen.suites.find((x) => x.entrada.ruta === 'tests/servidor.test.js');
  assert.strictEqual(s.background_cut, 1, 'en el renglón de la suite');
  assert.match(r.stdout, /servidor\.test\.js: 1 proceso\(s\) de fondo de la suite seguían vivos/);
});

// 🔴 mutación: anotar «sacala» antes de saber si la suite midió → una suite de la línea de base que no corrió nada pide
//    salir de la lista, y la lista de las que dejan restos deja de ser honesta (T-1885).
test('T-1885 Corredor_NoMedida_NoPideSalirDeLaBase @story-10.33 @ac-2', () => {
  const f = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/salteada.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/limpia.test.js', requiere: [] },
  ] });
  f.escribir('arnes', 'tests/salteada.test.js', suiteDeNode([['salta', 'falta una herramienta']]));
  f.escribir('arnes', 'tests/limpia.test.js', suiteDeNode(['pasa']));
  f.escribir('arnes', 'tests/fixtures/leftover-tmp-baseline.json', JSON.stringify({ suites: { 'tests/salteada.test.js': 1, 'tests/limpia.test.js': 1 } }));
  const { env } = maquinaDe(f);
  env.NODE_TEST_CONTEXT = ''; // con la marca de quien corre esta prueba, node:test no escribe su resumen
  const r = runWith(f, { env });
  assert.match(r.stdout, /NO MEDIDA salteada\.test\.js/, r.stdout);
  assert.deepStrictEqual(r.resumen.leftover.leave_baseline, ['tests/limpia.test.js'], 'sólo la que midió pide salir');
  assert.doesNotMatch(r.stdout, /salteada\.test\.js ya no deja nada/);
});

// 🔴 mutación: poner las rutas adentro del nombre del caso → una suite que deja una carpeta de nombre al azar parece traer
//    un caso nuevo en cada corrida, y un rojo que ya estaba en la base frena a quien no lo tocó.
test('T4b Corredor_LoQueDejo_ConNombreFijo @story-10.33 @ac-2 @ac-8 — el nombre del caso no cambia entre corridas', () => {
  const { nombreDeCaso } = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'ci', 'pr-verdict.js'));
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/azar.test.js', requiere: [] }] });
  f.escribir('arnes', 'tests/azar.test.js', "require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'azar-'));");
  const { env } = maquinaDe(f);
  const casos = [1, 2].map(() => {
    const r = runWith(f, { env });
    assert.strictEqual(r.status, 1, r.stdout + r.stderr);
    const c = r.resumen.fallas[0].casos;
    assert.strictEqual(c.length, 1, JSON.stringify(c));
    assert.match(c[0], /dejó 1 entradas en su carpeta temporal: azar-/);
    return c[0];
  });
  assert.notStrictEqual(casos[0], casos[1], 'las rutas, en el detalle');
  assert.strictEqual(nombreDeCaso(casos[0]), nombreDeCaso(casos[1]));
});

// 🔴 mutación: anotar en el orden en que terminan → el resumen de la misma corrida cambia de una vez a la otra.
test('T4c Corredor_LoQueDejan_EnElOrdenDeLaLista @story-10.33 @ac-2', () => {
  const f = armar({ diarias: ['lenta', 'rapida'].map((n) => ({ raiz: 'arnes', ruta: `tests/${n}.test.js`, requiere: [] })) });
  const deja = "require('fs').writeFileSync(require('path').join(require('os').tmpdir(), 'x'), 'x');";
  f.escribir('arnes', 'tests/lenta.test.js', `${deja} setTimeout(() => {}, 1500);`);
  f.escribir('arnes', 'tests/rapida.test.js', deja);
  const r = runWith(f, { env: { ...maquinaDe(f).env, TYCON_SUITES_MAX_WORKERS: '2' } });
  assert.deepStrictEqual(r.resumen.leftover.red.map((x) => x.suite), ['tests/lenta.test.js', 'tests/rapida.test.js'], r.stdout);
});

// 🔴 mutación: callar la carpeta que no se pudo borrar, o cambiar el veredicto de la suite por eso.
test('T5 Corredor_CarpetaQueNoSeBorra_SeDice @story-10.33 @ac-3 — la nombra con la suite y el motivo; la suite sigue verde', { skip: SIN_CHMOD }, () => {
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/ocupada.test.js', requiere: [] }] });
  // la suite deja un archivo (en la base) y le saca el permiso de escritura a la carpeta del corredor: la suya no se
  // puede borrar al terminar; al final de la corrida, el corredor le devuelve el permiso a la suya y la borra
  f.escribir('arnes', 'tests/ocupada.test.js', "const fs=require('fs'),os=require('os'),path=require('path');fs.writeFileSync(path.join(os.tmpdir(),'a'),'a');fs.chmodSync(path.dirname(os.tmpdir()),0o500);");
  f.escribir('arnes', 'tests/fixtures/leftover-tmp-baseline.json', JSON.stringify({ suites: { 'tests/ocupada.test.js': 1 } }));
  const { m, env } = maquinaDe(f);
  try {
    const r = runWith(f, { env });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.strictEqual(r.resumen.verdes, 1, 'el veredicto de la suite no cambia');
    const nb = r.resumen.leftover.not_removed;
    assert.strictEqual(nb.length, 1, JSON.stringify(r.resumen.leftover));
    assert.strictEqual(nb[0].suite, 'tests/ocupada.test.js');
    assert.match(nb[0].reason, /EACCES|EPERM/);
    assert.ok(nb[0].dir.startsWith(m), nb[0].dir);
    assert.match(r.stdout, /no pude borrar la carpeta temporal de tests\/ocupada\.test\.js/);
  } finally {
    for (const d of fs.readdirSync(m)) { try { fs.chmodSync(path.join(m, d), 0o700); } catch { /* ya no está */ } }
  }
});

// 🔴 mutación: no sacar las marcas, sacarlas por prefijo (se llevaría la credencial), o sólo a las portables.
test('T6 Corredor_SinMarcasDeLaSesion @story-10.33 @ac-4 — ninguna marca llega a la suite; las credenciales sí', () => {
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/p.test.js', requiere: [] }, { raiz: 'arnes', ruta: 'tests/n.test.js', requiere: ['red'] }] });
  f.escribir('arnes', 'tests/p.test.js', CUERPO_INFORME);
  f.escribir('arnes', 'tests/n.test.js', CUERPO_INFORME);
  const marcas = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'sesion', CLAUDE_CODE_ENABLE_TASKS: '1', CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '1', TYCON_SESSION_ID: 's', TYCON_TEST_GATE_RUN: 'corrida', CODEX_THREAD_ID: 'hilo' };
  const r = runWith(f, { env: { ...maquinaDe(f).env, ...marcas, ANTHROPIC_API_KEY: 'llave-de-prueba' } });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  for (const ruta of ['tests/p.test.js', 'tests/n.test.js']) {
    const v = informe(f, ruta);
    for (const k of Object.keys(marcas)) assert.ok(!(k in v.env), `${ruta}: ${k} llega a la suite`);
    assert.strictEqual(v.env.ANTHROPIC_API_KEY, 'llave-de-prueba', `${ruta}: la credencial no es una marca`);
  }
});

// 🔴 mutación: lanzar sin `detached` → la suite queda en el grupo de quien corre el corredor.
test('T7 Corredor_FueraDelArbolDeQuienLanza @story-10.33 @ac-5 — cada suite en su propio grupo de procesos', { skip: SIN_GRUPOS }, () => {
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/p.test.js', requiere: [] }, { raiz: 'arnes', ruta: 'tests/n.test.js', requiere: ['red'] }] });
  f.escribir('arnes', 'tests/p.test.js', CUERPO_INFORME);
  f.escribir('arnes', 'tests/n.test.js', CUERPO_INFORME);
  const r = runWith(f, { env: maquinaDe(f).env });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const mio = spawnSync('ps', ['-o', 'pgid=', '-p', String(process.pid)], { encoding: 'utf8' }).stdout.trim();
  const grupos = ['tests/p.test.js', 'tests/n.test.js'].map((ruta) => informe(f, ruta).pgid);
  for (const g of grupos) assert.ok(g && g !== mio, `la suite corre en el grupo de quien la lanza (${g})`);
  assert.notStrictEqual(grupos[0], grupos[1], 'cada suite en el suyo');
});

// Lo que el resumen nombra contra la foto del «antes»: las diferencias, cada una con su nombre.
function contraLaFoto(resumen, foto) {
  const dif = [];
  const comparar = (que, hoy, antes) => {
    for (const n of hoy) if (!antes.includes(n)) dif.push(`${que}: de más ${n}`);
    for (const n of antes) if (!hoy.includes(n)) dif.push(`${que}: falta ${n}`);
  };
  comparar('suites', resumen.suites.map((s) => s.entrada.ruta), foto.suites);
  comparar('diferidas', resumen.deferred_suites.map((s) => (s && s.suite) || s), foto.deferred_suites);
  comparar('no medidas', resumen.unmeasured_suites.map((s) => s.suite), foto.unmeasured_suites);
  return dif;
}

// 🔴 mutación: correr la suite con la carpeta de la máquina cuando no se pudo crear la suya, o cambiar qué suites corren.
test('T12 Corredor_SinCarpetaTemporal_NoMedido @story-10.33 @ac-10 @ac-11 — sin carpeta no corre; y corren las mismas suites que antes', () => {
  // sin carpeta: la carpeta temporal del corredor es un archivo
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/p.test.js', requiere: [] }, { raiz: 'arnes', ruta: 'tests/n.test.js', requiere: ['red'] }] });
  const corrio = path.join(f.root, 'corrio');
  for (const n of ['p', 'n']) f.escribir('arnes', `tests/${n}.test.js`, `require('fs').writeFileSync(${JSON.stringify(corrio)}, 'x')`);
  const archivo = path.join(f.root, 'no-es-carpeta');
  fs.writeFileSync(archivo, 'x');
  const r = runWith(f, { env: { TMPDIR: archivo, TEMP: archivo, TMP: archivo, TYCON_SUITE_TIMES: 'off' } });
  assert.notStrictEqual(r.status, 0, 'no medido no es verde');
  assert.ok(!fs.existsSync(corrio), 'una suite corrió sin su carpeta');
  assert.deepStrictEqual(r.resumen.unmeasured_suites.map((u) => path.basename(u.suite)).sort(), ['n.test.js', 'p.test.js']);
  for (const u of r.resumen.unmeasured_suites) assert.match(u.reason, /no pude crear su carpeta temporal/);
  assert.match(r.stdout, /NO MEDIDA/);

  // la foto del «antes»: la suites.json de juguete con una portable, una no portable, una exclusiva y una diferible
  const g = armar({ diarias: [
    { raiz: 'arnes', ruta: 'tests/portable.test.js', requiere: [] },
    { raiz: 'arnes', ruta: 'tests/no-portable.test.js', requiere: ['red'] },
    { raiz: 'arnes', ruta: 'tests/exclusiva.test.sh', requiere: [], exclusive: true },
    { raiz: 'arnes', ruta: 'tests/diferible.test.sh', requiere: [], gate_only_when_touching: ['scripts/nightly/**'] },
  ] });
  spawnSync('git', ['init', '-q'], { cwd: g.repo });
  for (const n of ['portable.test.js', 'no-portable.test.js']) g.escribir('arnes', `tests/${n}`, 'process.exit(0)');
  for (const n of ['exclusiva.test.sh', 'diferible.test.sh']) g.escribir('arnes', `tests/${n}`, 'exit 0');
  const r2 = runWith(g, { env: maquinaDe(g).env });
  assert.strictEqual(r2.status, 0, r2.stdout + r2.stderr);
  const foto = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'tests', 'fixtures', 'run-suites-json-list-before.json'), 'utf8'));
  assert.deepStrictEqual(contraLaFoto(r2.resumen, foto), []);
  // una suite de más o de menos se nombra
  assert.deepStrictEqual(contraLaFoto(r2.resumen, { ...foto, suites: [...foto.suites.slice(1), 'tests/otra.test.js'] }),
    ['suites: de más tests/portable.test.js', 'suites: falta tests/otra.test.js']);
});

// 🔴 mutación: caer al cargar, o correr las suites con la carpeta de la máquina, cuando lab-home.js no está al lado.
test('Corredor_SinLabHome_NoMedido @story-10.33 @ac-10 — una copia suelta del corredor no corre las suites y dice por qué', () => {
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/p.test.js', requiere: [] }] });
  const corrio = path.join(f.root, 'corrio');
  f.escribir('arnes', 'tests/p.test.js', `require('fs').writeFileSync(${JSON.stringify(corrio)}, 'x')`);
  const copia = path.join(f.root, 'copia', 'skills', 'tycon-pipeline', 'scripts', 'lib');
  fs.cpSync(path.dirname(RUNNER), copia, { recursive: true });
  const out = path.join(f.root, 'out.json');
  const r = spawnSync(process.execPath, [path.join(copia, 'run-suites-json.js'), f.repo, out, '--skills', f.skills],
    { encoding: 'utf8', env: { ...process.env, ...maquinaDe(f).env } });
  assert.notStrictEqual(r.status, 0, r.stdout + r.stderr);
  assert.ok(!fs.existsSync(corrio), 'la suite corrió sin la pieza que le da su carpeta');
  const res = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.strictEqual(res.unmeasured_suites.length, 1);
  assert.match(res.unmeasured_suites[0].reason, /no encontré scripts\/lib\/lab-home\.js/);
});

// 🔴 mutación: dejar el reporte de paridad adentro de la carpeta de la suite → un proceso de fondo que escribe después de
//    que la suite salió la deja roja por algo que no dejó ella.
test('Corredor_ReporteDeParidad_FueraDeLaCarpetaDeLaSuite @story-10.33 @ac-2 — lo que escribe el proceso de fondo no se cuenta', () => {
  const f = armar({ diarias: [{ raiz: 'arnes', ruta: 'tests/p.test.js', requiere: [] }] });
  const vio = path.join(f.root, 'paridad.txt');
  // la suite lanza de fondo un proceso que, medio segundo después de que ella sale, escribe en el reporte de paridad
  f.escribir('arnes', 'tests/p.test.js', [
    "const { spawn } = require('child_process'), os = require('os'), path = require('path');",
    `require('fs').writeFileSync(${JSON.stringify(vio)}, process.env.TYCON_PARITY_BENCH_DIR + '\\n' + os.tmpdir());`,
    "const c = spawn(process.execPath, ['-e', \"setTimeout(() => { const fs = require('fs'); fs.mkdirSync(process.argv[1], { recursive: true }); fs.writeFileSync(require('path').join(process.argv[1], 'r.json'), '{}'); }, 500)\", process.env.TYCON_PARITY_BENCH_DIR], { detached: true, stdio: 'ignore' });",
    'c.unref();',
  ].join('\n'));
  const r = runWith(f, { env: maquinaDe(f).env });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const [paridad, tmp] = fs.readFileSync(vio, 'utf8').split('\n');
  assert.ok(!LAB_ADENTRO(paridad, tmp), `el reporte de paridad (${paridad}) cae adentro de la carpeta de la suite (${tmp})`);
  assert.deepStrictEqual(r.resumen.leftover.red, [], 'lo que escribe el proceso de fondo no se cuenta');
  if (process.platform !== 'win32') {
    // el corredor espera a que el proceso de fondo escriba su reporte (T-1700) y después borra su carpeta con el reporte
    // adentro: cuando la corrida vuelve, no queda un proceso suelto que la haga nacer de nuevo
    assert.match(r.stdout, /tests\/p\.test\.js: esperé 1 proceso\(s\) de fondo de la suite/);
    assert.ok(!fs.existsSync(paridad), `la carpeta del reporte (${paridad}) se borró con la del corredor`);
    return;
  }
  // en Windows el corredor no ve los procesos y no espera: el de fondo termina de escribir antes de que la prueba borre lo
  // suyo; si escribe después, la carpeta vuelve a nacer
  const reporte = path.join(paridad, 'r.json');
  for (let i = 0; i < 100 && !fs.existsSync(reporte); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  assert.ok(fs.existsSync(reporte), 'el proceso de fondo no llegó a escribir su reporte en 10 s');
});
const LAB_ADENTRO = (p, base) => path.resolve(p) === path.resolve(base) || path.resolve(p).startsWith(path.resolve(base) + path.sep);
