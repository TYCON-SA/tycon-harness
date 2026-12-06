'use strict';
/*
 * risk-score.test.js — el puntaje de riesgo del cambio (T-566): un número de 0 a 1 con reglas fijas que se ven, en la
 * ventana del pedido y en Ejecuciones.
 *
 * Lo que no se puede perder:
 *   - vale la regla más alta que se cumple y se listan todas, ordenadas;
 *   - nunca un número inventado: sin poder leer los archivos, o sin cambios propios, «no medido» con su motivo;
 *   - un crítico corregido, refutado o eximido no cuenta; sin findings.json se dice;
 *   - la ventana del pedido lo muestra, y «no medido» cuando la ejecución no lo anotó;
 *   - la vista lo publica por lista blanca, sin rutas en los motivos.
 *
 * Repos de juguete en carpetas temporales y HOME temporal: nada de la máquina.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SCRIPTS = path.resolve(__dirname, '..');
const RAIZ = path.resolve(SCRIPTS, '..', '..', '..');
const RS = require(path.join(SCRIPTS, 'lib', 'risk-score.js'));
const SO = require(path.join(SCRIPTS, 'lib', 'save-ok.js'));
const RUNS = require(path.join(RAIZ, 'scripts', 'nightly', 'dashboard', 'runs.js'));
const TEXTOS = require(path.join(RAIZ, 'scripts', 'nightly', 'dashboard', 'runs-texts.js')).TEXTOS;

const tmp = (p) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `risk-score-${p}-`)));
// una ruta de máquina de mentira, armada acá: escrita literal, el freno de publicación la frena
const RUTA_ACME = ['', 'Users', 'acme', 'secreto'].join('/');
const con = (archivos) => () => ({ archivos });
const ids = (p) => p.reglas.map((r) => r.id);

// T1 GanaLaMasAltaYSeListanTodas @T-566
// 🔴 Falla con: tomar la primera regla en vez de la más alta, perder alguna, o no ordenarlas.
test('T1 GanaLaMasAltaYSeListanTodas: cada regla con su valor y el máximo como puntaje', () => {
  const repo = tmp('repo');
  let p = RS.puntaje({ repos: [repo], archivosDe: con(['src/a.js']), findings: [] });
  assert.strictEqual(p.valor, 0.45);
  assert.deepStrictEqual(ids(p), ['codigo-sin-pruebas']);
  p = RS.puntaje({ repos: [repo], archivosDe: con(['src/a.js', 'tests/a.test.js']), findings: [] });
  assert.deepStrictEqual([p.valor, ids(p)], [0.1, ['chico']], 'código con su prueba: chico');
  p = RS.puntaje({ repos: [repo], archivosDe: con(['a.md', 'b.md', 'c.md', 'd.md', 'e.md', 'f.md', 'g.md']), findings: [] });
  assert.deepStrictEqual([p.valor, ids(p)], [0.3, ['superficie']]);
  p = RS.puntaje({ repos: [repo], archivosDe: con(['package.json', 'src/a.js']), findings: [] });
  assert.deepStrictEqual([p.valor, ids(p)], [0.6, ['dependencias', 'codigo-sin-pruebas']]);
  p = RS.puntaje({ repos: [repo], archivosDe: con(['src/auth/login.js', 'package.json']), findings: [] });
  assert.deepStrictEqual([p.valor, ids(p)], [0.9, ['riesgo-alto:rutas-sensibles', 'dependencias', 'codigo-sin-pruebas']]);
  assert.match(p.linea, /^0,9 — toca riesgo alto \(rutas-sensibles: src\/auth\/login\.js\); cambia dependencias/);
  p = RS.puntaje({ repos: [repo], archivosDe: con(['src/a.js', 'tests/a.test.js']), findings: [{ severity: 'CRITICAL', disposition: 'open' }] });
  assert.deepStrictEqual([p.valor, ids(p)], [1, ['critico-abierto']]);
  assert.match(p.linea, /^1 — 1 hallazgo crítico sin cerrar$/);
});

// T2 NuncaUnNumeroInventado @T-566
// 🔴 Falla con: dar un número sin poder leer los archivos, o con sólo lo de .advisors/.
test('T2 NuncaUnNumeroInventado: sin archivos legibles o sin cambios propios, no medido con su motivo', () => {
  const repo = tmp('repo');
  let p = RS.puntaje({ repos: [repo], archivosDe: () => ({ error: 'git no contestó' }) });
  assert.strictEqual(p.estado, 'no_medido');
  assert.match(p.motivo, /git no contestó/);
  p = RS.puntaje({ repos: [repo], archivosDe: () => { throw new Error('explotó'); } });
  assert.strictEqual(p.estado, 'no_medido');
  p = RS.puntaje({ repos: [repo], archivosDe: con(['.advisors/findings.json']) });
  assert.strictEqual(p.estado, 'no_medido');
  assert.strictEqual(RS.linea(p).startsWith('no medido ('), true);
  assert.strictEqual(RS.puntaje({ repos: [] }).estado, 'no_medido', 'sin repos no hay cambio que medir');
});

// T3 CriticosCerradosNoCuentan @T-566
// 🔴 Falla con: contar un crítico corregido, refutado o eximido, o callar que no hubo hallazgos que mirar.
test('T3 CriticosCerradosNoCuentan: fixed, refuted, waived y resolved no suben el puntaje; sin hallazgos se dice', () => {
  const repo = tmp('repo');
  const cerrados = ['fixed', 'refuted', 'waived'].map((d) => ({ severity: 'CRITICAL', disposition: d })).concat([{ severity: 'critical', resolved: true }, { severity: 'WARNING', disposition: 'open' }]);
  let p = RS.puntaje({ repos: [repo], archivosDe: con(['README.md']), findings: { findings: cerrados } });
  assert.deepStrictEqual([p.valor, p.sin_hallazgos], [0.1, false]);
  p = RS.puntaje({ repos: [repo], archivosDe: con(['README.md']), findings: null });
  assert.strictEqual(p.sin_hallazgos, true);
  assert.match(p.linea, /sin hallazgos que mirar/);
});

// T4 ArchivosDeGitContraMain @T-566
// 🔴 Falla con: no ver lo commiteado en la rama, o no ver lo nuevo sin seguimiento.
test('T4 ArchivosDeGitContraMain: lo commiteado desde main y lo sin seguimiento', () => {
  const repo = tmp('git');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'acme', GIT_AUTHOR_EMAIL: 'a@example.invalid', GIT_COMMITTER_NAME: 'acme', GIT_COMMITTER_EMAIL: 'a@example.invalid',
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
  const g = (...a) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', repo, ...a], { env, stdio: 'ignore', windowsHide: true });
  g('init', '-q'); fs.writeFileSync(path.join(repo, 'base.md'), 'x'); g('add', '.'); g('commit', '-q', '-m', 'base');
  g('update-ref', 'refs/remotes/origin/main', 'HEAD');
  fs.mkdirSync(path.join(repo, 'src')); fs.writeFileSync(path.join(repo, 'src', 'a.js'), '1'); g('add', '.'); g('commit', '-q', '-m', 'a');
  fs.writeFileSync(path.join(repo, 'nuevo.js'), '2');
  assert.deepStrictEqual(RS.archivosDeGit(repo).archivos.sort(), ['nuevo.js', 'src/a.js']);
  assert.ok(RS.archivosDeGit(tmp('sin-git')).error, 'sin git: error, nunca una lista vacía');
});

// T5 LaVentanaLoMuestra @T-566
// 🔴 Falla con: no sumar el riesgo a la evidencia, o callar cuando la ejecución no lo anotó.
test('T5 LaVentanaLoMuestra: el renglón de la evidencia del pedido termina con el riesgo', () => {
  const p = RS.puntaje({ repos: [tmp('repo')], archivosDe: con(['src/a.js']), findings: [] });
  assert.match(SO.evidenciaDelPedido({ marker: { riskScore: p } }), / · Riesgo: 0,45 — cambia código sin tocar pruebas \(1 archivo\)$/);
  assert.match(SO.evidenciaDelPedido({ marker: {} }), / · Riesgo: no medido$/);
  assert.match(SO.evidenciaDelPedido({ marker: { riskScore: { estado: 'no_medido', motivo: 'git no contestó' } } }), / · Riesgo: no medido \(git no contestó\)$/);
});

// T6 VistaListaBlanca @T-566
// 🔴 Falla con: publicar un campo fuera de la lista blanca, una ruta en un motivo, o inventar un puntaje para una vieja.
test('T6 VistaListaBlanca: medido, no medido y no anotado; sin rutas ni campos de más; textos en dos idiomas', () => {
  const dir = tmp('registro');
  const volcado = (sid, inicio, riskScore) => {
    const marker = { storyId: '1.1', sessionId: sid, startedAt: inicio, lastTouch: inicio, stepsCompleted: [0], stepsPending: [1] };
    if (riskScore !== undefined) marker.riskScore = riskScore;
    fs.writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify({ archivedAt: inicio, marker, gates: [] }));
  };
  volcado('s1', '2026-12-01T10:00:00.000Z');
  volcado('s2', '2026-12-02T10:00:00.000Z', { estado: 'medido', valor: 0.9, linea: 'x', secreto: 'NO-DEBE-VIAJAR', reglas: [{ id: 'riesgo-alto:controles', valor: 0.9, detalle: `toca ${RUTA_ACME}/x.js`, extra: 'NO-DEBE-VIAJAR' }] });
  volcado('s3', '2026-12-03T10:00:00.000Z', { estado: 'no_medido', motivo: `falló en ${RUTA_ACME}/y` });
  const reg = RUNS.leerRegistro(dir, RUNS.nombresDePasos().nombres);
  const de = (sid) => reg.corridas.find((x) => x.id === RUNS.idEstable(null, sid)).riesgo_del_pedido;
  assert.deepStrictEqual(de('s1'), { estado: 'no_anotado' });
  assert.strictEqual(de('s2').valor, 0.9);
  assert.deepStrictEqual(Object.keys(de('s2').reglas[0]).sort(), ['detalle', 'id', 'valor']);
  assert.strictEqual(de('s3').estado, 'no_medido');
  const todo = JSON.stringify(reg.corridas);
  assert.ok(!todo.includes(RUTA_ACME), 'sin rutas de la máquina');
  assert.ok(!todo.includes('NO-DEBE-VIAJAR'), 'lista blanca');
  const usadas = [...new Set((RUNS.CLIENTE.match(/T\('rg[A-Za-z]+'/g) || []).map((x) => x.slice(3, -1)))];
  assert.ok(usadas.length >= 5, usadas.join(','));
  for (const k of usadas) assert.ok(TEXTOS[`corridas.c.${k}`] && TEXTOS[`corridas.c.${k}`].es && TEXTOS[`corridas.c.${k}`].en, `falta corridas.c.${k}`);
});

// T7 SoloCodigoDePruebaCuentaComoPrueba @T-566 (pase adversarial: false-positive-edge-1, algorithmic-correctness-1 y -2)
// 🔴 Falla con: contar como prueba una historia en specs/, una nota en docs/tests/ o un nombre como Latest.cs.
test('T7 SoloCodigoDePruebaCuentaComoPrueba: specs/, notas y nombres parecidos no apagan «código sin pruebas»', () => {
  const repo = tmp('repo');
  for (const [archivos, valor] of [
    [['src/app.js', 'specs/story-1.md'], 0.45],
    [['lib/a.js', 'docs/tests/notes.md'], 0.45],
    [['Latest.cs', 'Contest.cs'], 0.45],
    [['src/app.js', 'tests/app.test.js'], 0.1],
    [['User.cs', 'UserTests.cs'], 0.1],
    [['pkg/a.go', 'pkg/a_test.go'], 0.1],
  ]) assert.strictEqual(RS.puntaje({ repos: [repo], archivosDe: con(archivos), findings: [] }).valor, valor, archivos.join(', '));
  for (const p of ['specs/story-1.md', 'docs/tests/notes.md', 'Latest.cs', 'Contest.cs', 'attest.cs']) assert.strictEqual(RS.esPrueba(p), false, p);
  for (const p of ['tests/a.test.js', 'src/a.spec.ts', 'spec/user_spec.rb', 'e2e/flow.ts', 'UserTests.cs', 'test_x.py']) assert.strictEqual(RS.esPrueba(p), true, p);
});

// T8 RutasConEspaciosSeTapanEnteras @T-566 (pase adversarial: traversal-completeness-1, integration-contracts-1)
// 🔴 Falla con: dejar en la página el pedazo de una ruta de la máquina después de un espacio, o mutilar una ruta del repo
// o una fecha.
test('T8 RutasConEspaciosSeTapanEnteras: lo absoluto se tapa entero; lo del repo y las fechas quedan', () => {
  const dir = tmp('registro');
  const conEspacio = ['', 'Users', 'Fulano Ejemplo', 'repo', '.tycon', 'advisors.yaml'].join('/');
  const windows = ['C:', 'Users', 'Mengano Ejemplo', 'x.js'].join('\\');
  const marker = { storyId: '1.1', sessionId: 's9', startedAt: '2026-12-04T10:00:00.000Z', lastTouch: '2026-12-04T10:00:00.000Z', stepsCompleted: [0], stepsPending: [1],
    riskScore: { estado: 'medido', valor: 0.9, reglas: [
      { id: 'riesgo-alto:no-pude-saber', valor: 0.9, detalle: `riesgo alto en duda (no pude leer ${conEspacio} (EACCES))` },
      { id: 'riesgo-alto:controles', valor: 0.9, detalle: 'toca riesgo alto (controles: scripts/x.js)' },
      { id: 'superficie', valor: 0.3, detalle: `falló ${windows}; el 12/3/2026 src/auth/login.ts` },
    ] } };
  fs.writeFileSync(path.join(dir, 's9.json'), JSON.stringify({ archivedAt: marker.startedAt, marker, gates: [] }));
  const reg = RUNS.leerRegistro(dir, RUNS.nombresDePasos().nombres);
  const r = reg.corridas.find((x) => x.id === RUNS.idEstable(null, 's9')).riesgo_del_pedido;
  const todo = JSON.stringify(r);
  assert.ok(!/Ejemplo/.test(todo), todo);
  assert.strictEqual(r.reglas[1].detalle, 'toca riesgo alto (controles: scripts/x.js)');
  assert.match(r.reglas[2].detalle, /el 12\/3\/2026 src\/auth\/login\.ts$/);
});

// T9 WindowsBarraInvertidaYCRLF @T-566 (pedido del dueño antes de firmar)
// 🔴 Falla con: no reconocer una ruta de Windows (barra invertida) o una que trae el `\r` de un renglón CRLF, o no leer
// un findings.json escrito con CRLF.
test('T9 WindowsBarraInvertidaYCRLF: rutas con barra invertida y renglones CRLF se miden igual', () => {
  const repo = tmp('repo');
  let p = RS.puntaje({ repos: [repo], archivosDe: con(['src\\auth\\login.js\r', 'package.json\r']), findings: [] });
  assert.deepStrictEqual([p.valor, ids(p)], [0.9, ['riesgo-alto:rutas-sensibles', 'dependencias', 'codigo-sin-pruebas']]);
  assert.match(p.linea, /rutas-sensibles: src\/auth\/login\.js\)/);
  p = RS.puntaje({ repos: [repo], archivosDe: con(['Proj\\User.cs\r', 'Proj.Tests\\UserTests.cs\r']), findings: [] });
  assert.deepStrictEqual([p.valor, ids(p)], [0.1, ['chico']], 'la prueba de C# con barra invertida cuenta como prueba');
  p = RS.puntaje({ repos: [repo], archivosDe: con(['\r', 'README.md\r']), findings: [] });
  assert.strictEqual(p.archivos, 1, 'un renglón vacío no es un archivo');
  const crlf = '{\r\n  "findings": [\r\n    { "severity": "CRITICAL", "disposition": "open" }\r\n  ]\r\n}\r\n';
  p = RS.puntaje({ repos: [repo], archivosDe: con(['README.md']), findings: JSON.parse(crlf) });
  assert.strictEqual(p.valor, 1);
});

// T10 NuncaFrenaNiRompe @T-566 (pedido del dueño antes de firmar)
// 🔴 Falla con: que un puntaje raro o ausente rompa la ventana del pedido, o que un dato raro haga tirar al puntaje.
test('T10 NuncaFrenaNiRompe: la ventana sigue con un puntaje raro; el puntaje no tira con datos raros', () => {
  for (const riskScore of [undefined, null, 'x', 7, [], { estado: 'medido' }, { estado: 'medido', linea: 9 }, { estado: 'no_medido', motivo: { a: 1 } }]) {
    let e;
    assert.doesNotThrow(() => { e = SO.evidenciaDelPedido({ marker: { riskScore } }); }, JSON.stringify(riskScore));
    assert.match(e, / · Riesgo: no medido/, JSON.stringify(riskScore));
  }
  const repo = tmp('repo');
  for (const findings of ['x', { findings: 'y' }, [null, 7, 'z'], { findings: [{ severity: 3 }] }]) {
    assert.doesNotThrow(() => RS.puntaje({ repos: [repo], archivosDe: con(['src/a.js']), findings }), JSON.stringify(findings));
  }
  assert.doesNotThrow(() => RS.puntaje({ repos: [repo], archivosDe: () => null }));
  assert.strictEqual(RS.puntaje({ repos: [repo], archivosDe: () => null }).estado, 'no_medido');
  assert.doesNotThrow(() => RS.puntaje({ repos: [repo], archivosDe: con([null, 5, 'src/a.js']) }));
});
