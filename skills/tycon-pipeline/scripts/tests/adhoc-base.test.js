'use strict';
/**
 * adhoc-base.test.js — la base del camino corto desde la punta con constancia: un arreglo de seguimiento en una rama que
 * ya pasó por el freno (un guardado del carril que dejó pasar) o por una corrida cerrada completa mide sólo lo que cambió
 * desde esa punta. Sin punta, con la constancia ilegible, con la punta fuera de la rama o con `main` traído después, mide
 * como siempre: desde el punto en común con main.
 *
 * Laboratorio por prueba: una HOME vacía, un repo con su `origin` (un repo desnudo local) y la rama del arreglo empujada,
 * y el carril firmado en el estado de esa HOME. El freno se llama como lo llama el gancho (`decidir`), antes del commit.
 *
 * stable-data: las horas de los carriles y de los cierres son las del momento; ninguna se compara con el reloj.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/adhoc-base.test.js < /dev/null
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
// Sin arnés instalado packs.default no se puede leer y el freno de paquetes frenaría: la suite fija el valor del perfil
process.env.TYCON_PACKS_DEFAULT = 'all';
// el escenario tiene el paquete que cubre su código de juguete: sin él, el freno de datos lo da por «no medido»
require('./lib/core-signals-pack.js').instalar();
const SID = 'ses-punta';
const RAMA = 'story/la-punta';

const GIT_ENV = { GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@example.com', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@example.com' };
function sh(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
const tmp = (t, pre) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), pre)));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
function escribir(d, r, c = 'x\n') {
  const f = path.join(d, r);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, c);
  return f;
}

/** Un repo con `origin` (desnudo, local), `main` empujada y la rama del arreglo empujada con seguimiento. */
function repoConOrigin(t) {
  const base = tmp(t, 'punta-repo-');
  const origen = path.join(base, 'origen.git');
  const d = path.join(base, 'repo');
  spawnSync('git', ['init', '-q', '--bare', '-b', 'main', origen]);
  fs.mkdirSync(d);
  sh(d, 'init', '-q', '-b', 'main');
  escribir(d, 'LEEME.md', 'hola\n');
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '-m', 'base');
  sh(d, 'remote', 'add', 'origin', origen);
  sh(d, 'push', '-q', 'origin', 'main');
  sh(d, 'checkout', '-q', '-b', RAMA);
  sh(d, 'push', '-q', '-u', 'origin', RAMA);
  return d;
}
// La HOME de la prueba: el estado del arnés vive ahí, y el módulo lo lee de la HOME del proceso
function home(t) {
  const h = tmp(t, 'punta-home-');
  fs.mkdirSync(path.join(h, '.claude', '.tycon-pipeline', 'active'), { recursive: true });
  const antes = process.env.HOME;
  process.env.HOME = h;
  t.after(() => { process.env.HOME = antes; });
  return h;
}
const estado = (h) => path.join(h, '.claude', '.tycon-pipeline');
const carrilPath = (h) => path.join(estado(h), 'adhoc', `${SID}.json`);
const guardadosPath = (h) => path.join(estado(h), 'carril-guardados.jsonl');

/** El carril firmado, como lo deja `marker.js adhoc set`. */
function carril(h, d, extra = {}) {
  const ahora = new Date().toISOString();
  fs.mkdirSync(path.join(estado(h), 'adhoc'), { recursive: true });
  fs.writeFileSync(carrilPath(h), JSON.stringify({ reason: 'el combo muestra el nombre completo', maxFiles: 8, files: [],
    declaredAt: ahora, lastTouch: ahora, firmadaEn: ahora,
    bases: { [d]: { sha: sh(d, 'rev-parse', 'origin/main'), traida: true, ts: ahora, origen: sh(d, 'remote', 'get-url', 'origin') } }, ...extra }));
  fs.appendFileSync(path.join(estado(h), 'gates.log'), `${JSON.stringify({ name: 'adhoc-lane-signed', status: 'ok', destino: SID, ts: ahora })}\n`);
}
const cerrarCarril = (h) => fs.rmSync(carrilPath(h), { force: true });
const leerCarril = (h) => JSON.parse(fs.readFileSync(carrilPath(h), 'utf8'));

const brake = () => require(path.join(SCRIPTS, 'lib', 'save-brake.js'));
const base = () => require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
const saveOk = () => require(path.join(SCRIPTS, 'lib', 'save-ok.js'));
const decidir = (h, cwd, command = 'git commit -m x') => brake().decidir({ command, cwd, sid: SID, home: h });

/** El commit de un carril: lo que el gancho ve antes (el freno) y el commit de verdad. Devuelve lo que dijo el freno. */
function guardarPorElCarril(h, d, rutas, contenido = 'v1') {
  for (const r of rutas) escribir(d, r, `// ${r} ${contenido}\n`);
  sh(d, 'add', '-A');
  const r = decidir(h, d);
  if (!(r && r.texto)) sh(d, 'commit', '-q', '-m', `carril: ${rutas.length}`);
  return r;
}
/** El cierre archivado de una corrida, como lo deja `marker.js clear`, con la foto de «Preparar el pull request». */
function corridaArchivada(h, d, { estadoDelCierre = 'completa', arbol, sinLaHistoria } = {}) {
  const dir = path.join(estado(h), 'timing-history');
  fs.mkdirSync(dir, { recursive: true });
  const foto = arbol || saveOk().arbolDelCommit(d, 'HEAD').arbol;
  const marker = { storyId: '9.99', cierre: { estado: estadoDelCierre, at: new Date().toISOString() },
    prepareCommitHuellas: [{ repo: d, rama: RAMA, base: sh(d, 'rev-parse', 'origin/main'), arbol: foto, cabeza: sh(d, 'rev-parse', 'HEAD'),
      ...(sinLaHistoria ? { sinLaHistoria } : {}) }] };
  fs.writeFileSync(path.join(dir, `9.99-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`), JSON.stringify({ archivedAt: new Date().toISOString(), marker }));
}
function medida(h, d) {
  const m = base().medirLoPropio(leerCarril(h));
  return { ...m.porRepo[d], avisos: m.avisos, fallas: m.fallas };
}
const rutasDe = (e) => e.cambios.map((c) => c.ruta).sort();
const archivos = (prefijo, n) => Array.from({ length: n }, (_, i) => `src/${prefijo}${i}.js`);

// ── la punta con constancia ───────────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: la base del carril en el punto en común con main aunque la rama ya tenga su punta revisada.
test('T11 AdhocBase_FollowupOnBranchWithConstancy_MeasuresFromThatTip @story-8.276 @ac-13', async (t) => {
  await t.test('desde el guardado de un carril', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    carril(h, d);
    const freno = guardarPorElCarril(h, d, archivos('a', 5));
    assert.ok(!(freno && freno.texto), JSON.stringify(freno));
    const P = sh(d, 'rev-parse', 'HEAD');
    cerrarCarril(h);
    carril(h, d);
    escribir(d, 'src/a0.js', '// el arreglo de seguimiento\n');
    const e = medida(h, d);
    assert.deepStrictEqual(e.base, { sha: P, de: 'constancia' });
    assert.deepStrictEqual(rutasDe(e), ['src/a0.js']);
  });
  await t.test('desde el cierre de una corrida', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    for (const r of archivos('b', 5)) escribir(d, r, `// ${r}\n`);
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'la corrida');
    const P = sh(d, 'rev-parse', 'HEAD');
    corridaArchivada(h, d);
    carril(h, d);
    escribir(d, 'src/b3.js', '// el arreglo de seguimiento\n');
    const e = medida(h, d);
    assert.deepStrictEqual(e.base, { sha: P, de: 'constancia' });
    assert.deepStrictEqual(rutasDe(e), ['src/b3.js']);
  });
  // T-866: la foto del cierre sacó la historia (en una carpeta oculta), y después se commiteó su paso a review. Ese commit
  // sigue siendo lo preparado: se mide con la misma regla que la foto
  await t.test('desde el cierre, con la historia en una carpeta oculta pasada a review después (T-866)', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    const rel = '.specs/x/stories/R-1-algo.md';
    escribir(d, rel, '---\nstory: "R-1"\nstatus: in-progress\n---\n# R-1\n');
    for (const r of archivos('c', 5)) escribir(d, r, `// ${r}\n`);
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'la corrida');
    const sinLaHistoria = saveOk().sinLaHistoriaEn(d, path.join(d, rel));
    assert.deepStrictEqual(sinLaHistoria[0], rel);
    corridaArchivada(h, d, { arbol: saveOk().arbolDelCommit(d, 'HEAD', { sinLaHistoria }).arbol, sinLaHistoria });
    escribir(d, rel, '---\nstory: "R-1"\nstatus: review\n---\n# R-1\n');
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'la historia a review');
    const P = sh(d, 'rev-parse', 'HEAD');
    carril(h, d);
    escribir(d, 'src/c3.js', '// el arreglo de seguimiento\n');
    const e = medida(h, d);
    assert.deepStrictEqual(e.base, { sha: P, de: 'constancia' });
    assert.deepStrictEqual(rutasDe(e), ['src/c3.js']);
  });
});

// Defecto 13 (21/11, Producto A 2.10): un arreglo rápido sobre la rama de una historia con su corrida abierta, ya revisada,
// medía contra main: un cambio de un archivo vio como «fuera de la lista» los 11 ya revisados y pidió el sobre-cupo. La punta
// con constancia es también el commit igual (sin papeleo) a lo que vio la última vuelta cerrada de revisores de una corrida
// abierta de ese repo. Lo que cambió después de esa punta cuenta igual: no se cuela nada sin revisar.
const FT = () => require(path.join(SCRIPTS, 'lib', 'frozen-tree.js'));
/** La corrida abierta de la historia, con su vuelta de revisores sellada sobre el árbol de ahora y cerrada `cierre` ms después. */
function corridaRevisada(h, d, { cierre = 1000 } = {}) {
  const sid = 'ses-corrida';
  const v = FT().sealAndFreeze({ stateDir: estado(h), sid, etiqueta: 'vuelta-1', repos: [d], tipo: 'revisores', story: '9.99' });
  assert.ok(!v.error, v.error);
  const ts = Date.parse(FT().ultimaVuelta(estado(h), sid, 'revisores').ts);
  fs.writeFileSync(path.join(estado(h), 'active', `${sid}.json`), JSON.stringify({ sessionId: sid, storyId: '9.99', repoPath: d,
    stepTimings: { reviewers: { completedAt: new Date(ts + cierre).toISOString() } } }));
}

test('T1 AdhocBase_OpenRunReviewedRound_MeasuresFromTheReviewedTip — la vuelta cerrada de la corrida abierta es la punta', async (t) => {
  await t.test('un arreglo de un archivo sobre 11 revisados cuenta uno', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    for (const r of archivos('r', 11)) escribir(d, r, `// ${r}\n`);
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'la historia, revisada');
    const P = sh(d, 'rev-parse', 'HEAD');
    corridaRevisada(h, d);
    carril(h, d);
    escribir(d, 'src/r3.js', '// el arreglo rápido\n');
    const e = medida(h, d);
    assert.deepStrictEqual(e.base, { sha: P, de: 'constancia' });
    assert.deepStrictEqual(rutasDe(e), ['src/r3.js']);
  });
  await t.test('lo commiteado después de la vuelta, sin revisar, cuenta', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    for (const r of archivos('r', 3)) escribir(d, r, `// ${r}\n`);
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'la historia, revisada');
    const P = sh(d, 'rev-parse', 'HEAD');
    corridaRevisada(h, d);
    escribir(d, 'src/sin-revisar.js', '// después de la vuelta\n');
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'sin revisar');
    carril(h, d);
    escribir(d, 'src/r0.js', '// el arreglo rápido\n');
    const e = medida(h, d);
    assert.deepStrictEqual(e.base, { sha: P, de: 'constancia' });
    assert.deepStrictEqual(rutasDe(e), ['src/r0.js', 'src/sin-revisar.js']);
  });
  await t.test('una vuelta sin cerrar no es constancia', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    const M = sh(d, 'rev-parse', 'origin/main');
    for (const r of archivos('r', 3)) escribir(d, r, `// ${r}\n`);
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'la historia');
    corridaRevisada(h, d, { cierre: -60000 });
    carril(h, d);
    escribir(d, 'src/r0.js', '// el arreglo rápido\n');
    const e = medida(h, d);
    assert.strictEqual(e.base.sha, M);
    assert.strictEqual(rutasDe(e).length, 3);
  });
});

// 🔴 Falla con (T-1421): el guardado de un carril de riesgo alto anota el papeleo del pase, que queda en la carpeta sin
// commitear; la punta exigía ese papeleo en el commit, no la encontraba, y el arreglo de otro carril medía la rama entera
test('T11b AdhocBase_HighRiskSaveWithUncommittedPaperwork_NextLaneMeasuresFromTip (T-1421)', async (t) => {
  // el carril de riesgo alto guarda lo suyo con el índice; `suelto` queda en la carpeta, sin commitear
  const guardarConRiesgoAlto = (tt, suelto) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    carril(h, d, { riesgoAlto: { regla: 'produccion', archivo: path.join(d, 'src/a0.js'), motivo: 'de prueba', ts: new Date().toISOString() } });
    for (const r of archivos('a', 3)) escribir(d, r, `// ${r}\n`);
    escribir(d, suelto, '{"hallazgo":1}\n');
    sh(d, 'add', 'src/a0.js', 'src/a1.js', 'src/a2.js');
    const a = leerCarril(h);
    assert.deepStrictEqual(base().anotarGuardadoDelCarril({ adhoc: a, medida: base().medirLoPropio(a), repo: d, dir: estado(h) }), { anotado: true });
    sh(d, 'commit', '-q', '-m', 'el carril de riesgo alto');
    const P = sh(d, 'rev-parse', 'HEAD');
    cerrarCarril(h);
    carril(h, d);
    escribir(d, 'src/a0.js', '// el arreglo de seguimiento\n');
    return { d, h, P };
  };
  await t.test('el papeleo del pase sin commitear no impide la punta', (tt) => {
    const { d, h, P } = guardarConRiesgoAlto(tt, '.advisors/pipeline-runs/adversarial-sin-corrida/adversarial-agentes/hunt_x.json');
    const e = medida(h, d);
    assert.deepStrictEqual(e.base, { sha: P, de: 'constancia' });
    assert.deepStrictEqual(rutasDe(e), ['src/a0.js']);
  });
  await t.test('un archivo de código sin commitear sí la impide', (tt) => {
    const { d, h } = guardarConRiesgoAlto(tt, 'src/suelto.js');
    const e = medida(h, d);
    assert.strictEqual(e.base.de, 'integracion');
  });
});

// 🔴 Falla con: un archivo que la constancia no cubría perdonado por medir desde la punta.
test('T12 AdhocBase_FileOutsideConstancyCounts @story-8.276 @ac-14', (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  carril(h, d);
  guardarPorElCarril(h, d, archivos('a', 3));
  cerrarCarril(h);
  carril(h, d);
  escribir(d, 'src/a1.js', '// cambia\n');
  escribir(d, 'src/nuevo.js', '// no estaba en la constancia\n');
  const e = medida(h, d);
  assert.strictEqual(e.base.de, 'constancia');
  assert.deepStrictEqual([...rutasDe(e), ...e.sinSeguir].sort(), ['src/a1.js', 'src/nuevo.js']);
});

// 🔴 Falla con: sin constancia, una base distinta de la de hoy; ilegible, sin decirlo; la punta fuera de la rama, usada.
test('T13 AdhocBase_NoConstancyOrUnreadable_MainAsToday @story-8.276 @ac-15 @ac-20', async (t) => {
  await t.test('sin constancias: la de hoy, con las mismas rutas', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    const M = sh(d, 'rev-parse', 'origin/main');
    for (const r of archivos('a', 3)) escribir(d, r);
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'sin carril');
    carril(h, d);
    escribir(d, 'src/a0.js', '// cambia\n');
    const e = medida(h, d);
    assert.deepStrictEqual(e.base, { sha: M, de: 'integracion' });
    assert.deepStrictEqual(rutasDe(e), archivos('a', 3));
  });
  await t.test('constancia ilegible: la de hoy y la línea', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    fs.mkdirSync(guardadosPath(h), { recursive: true });
    // con un commit en la rama: sin ninguno no hay punta posible y no hay nada que leer
    escribir(d, 'src/ya.js');
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'algo en la rama');
    carril(h, d);
    escribir(d, 'src/x.js');
    const e = medida(h, d);
    assert.strictEqual(e.base.de, 'integracion');
    assert.ok(e.avisos.some((a) => /no pude leer las constancias/.test(a)), e.avisos.join('\n'));
    assert.deepStrictEqual(e.fallas, []);
  });
  await t.test('la punta ya no es de la rama (un reset)', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    const M = sh(d, 'rev-parse', 'origin/main');
    carril(h, d);
    guardarPorElCarril(h, d, archivos('a', 2));
    cerrarCarril(h);
    sh(d, 'reset', '-q', '--hard', M);
    escribir(d, 'src/otro.js');
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'otra historia');
    carril(h, d);
    const e = medida(h, d);
    assert.deepStrictEqual(e.base, { sha: M, de: 'integracion' });
  });
});

// 🔴 Falla con: una punta anotada por un guardado que el freno frenó, por un commit con otro contenido o con algo de
// más, o por una corrida que no cerró completa; o un guardado frenado porque no se pudo escribir la constancia.
test('T16 AdhocBase_UnbackedClose_NoTip @story-8.276 @ac-21', async (t) => {
  const sinPunta = (h, d) => {
    cerrarCarril(h);
    carril(h, d);
    escribir(d, 'LEEME.md', 'cambio\n');
    return medida(h, d).base.de;
  };
  await t.test('el freno del tope frena: no anota', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    carril(h, d, { maxFiles: 2 });
    const r = guardarPorElCarril(h, d, archivos('a', 4));
    assert.ok(r && r.texto, JSON.stringify(r));
    sh(d, 'commit', '-q', '-m', 'igual');
    assert.strictEqual(sinPunta(h, d), 'integracion');
  });
  await t.test('riesgo alto sin revisores: no anota', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    carril(h, d);
    const r = guardarPorElCarril(h, d, ['src/auth/session.ts']);
    assert.ok(r && r.texto, JSON.stringify(r));
    sh(d, 'commit', '-q', '-m', 'igual');
    assert.strictEqual(sinPunta(h, d), 'integracion');
  });
  await t.test('sin marca y limpio: anota', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    carril(h, d);
    guardarPorElCarril(h, d, archivos('a', 2));
    assert.strictEqual(sinPunta(h, d), 'constancia');
  });
  await t.test('el contenido sale del índice: lo sin agregar sigue contando', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    carril(h, d);
    escribir(d, 'src/a.js', '// agregado\n');
    escribir(d, 'src/b.js', '// agregado\n');
    sh(d, 'add', '-A');
    escribir(d, 'src/b.js', '// cambio sin agregar\n');
    assert.ok(!(decidir(h, d) || {}).texto);
    sh(d, 'commit', '-q', '-m', 'lo del índice');
    const P = sh(d, 'rev-parse', 'HEAD');
    cerrarCarril(h);
    carril(h, d);
    const e = medida(h, d);
    assert.deepStrictEqual(e.base, { sha: P, de: 'constancia' });
    assert.deepStrictEqual(rutasDe(e), ['src/b.js']);
  });
  await t.test('commiteado con otro contenido: no anota', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    carril(h, d);
    escribir(d, 'src/a.js', '// lo que vio el freno\n');
    sh(d, 'add', '-A');
    assert.ok(!(decidir(h, d) || {}).texto);
    escribir(d, 'src/a.js', '// otro contenido\n');
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'otro');
    assert.strictEqual(sinPunta(h, d), 'integracion');
  });
  await t.test('un archivo fuera de la lista entre la base y la punta: no anota', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    carril(h, d);
    escribir(d, 'src/a.js', '// del carril\n');
    sh(d, 'add', '-A');
    assert.ok(!(decidir(h, d) || {}).texto);
    escribir(d, 'src/de-mas.js', '// colado\n');
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'con algo de más');
    assert.strictEqual(sinPunta(h, d), 'integracion');
  });
  await t.test('corridas abortada, perdida o con otro árbol: no dan punta', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    escribir(d, 'src/c.js');
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'la corrida');
    corridaArchivada(h, d, { estadoDelCierre: 'abortada' });
    corridaArchivada(h, d, { estadoDelCierre: 'perdida' });
    corridaArchivada(h, d, { arbol: sh(d, 'rev-parse', 'HEAD^{tree}').replace(/^./, (c) => (c === 'a' ? 'b' : 'a')) });
    carril(h, d);
    escribir(d, 'src/c.js', 'cambio\n');
    assert.strictEqual(medida(h, d).base.de, 'integracion');
  });
  await t.test('sin poder escribir la constancia: la línea, y el guardado sigue', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    fs.mkdirSync(guardadosPath(h), { recursive: true });
    carril(h, d);
    const r = guardarPorElCarril(h, d, archivos('a', 1));
    assert.ok(!(r && r.texto), JSON.stringify(r));
    // en pantalla, no sólo en el registro: con la carpeta de estado sin escritura, el registro tampoco se escribe
    assert.match((r && r.aviso) || '', /no anoté la constancia del guardado/);
    const log = fs.readFileSync(path.join(estado(h), 'gates.log'), 'utf8');
    assert.match(log, /"name":"carril-guardado","status":"warn"/);
  });
  // 🔴 Falla con: el carril abierto midiéndose desde su propio guardado anterior (partir en commits esquiva el tope)
  await t.test('el mismo carril abierto no se mide desde su propio guardado: el tope cuenta todo', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    carril(h, d, { maxFiles: 3 });
    assert.ok(!(guardarPorElCarril(h, d, archivos('a', 2)) || {}).texto);
    const r = guardarPorElCarril(h, d, archivos('b', 2));
    assert.ok(r && r.texto && /tope/i.test(r.texto), JSON.stringify(r));
  });
  // 🔴 Falla con: el `git add` del mismo comando sin constancia, o con la del índice de antes del add
  await t.test('git add -A && git commit en un solo comando: anota lo que se commitea', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    carril(h, d);
    for (const r of archivos('a', 2)) escribir(d, r, `// ${r}\n`);
    assert.ok(!(decidir(h, d, 'git add -A && git commit -m x') || {}).texto);
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'x');
    const P = sh(d, 'rev-parse', 'HEAD');
    cerrarCarril(h);
    carril(h, d);
    escribir(d, 'src/a0.js', '// el arreglo\n');
    assert.deepStrictEqual(medida(h, d).base, { sha: P, de: 'constancia' });
  });
  // 🔴 Falla con: con marca de riesgo alto, un índice distinto de lo revisado bendecido como punta
  await t.test('con marca: sólo lo revisado (el disco) da punta', async (tt) => {
    const conMarca = (ttt, indiceDistinto) => {
      const d = repoConOrigin(ttt);
      const h = home(ttt);
      carril(h, d);
      escribir(d, 'src/auth/session.ts', '// lo revisado\n');
      sh(d, 'add', '-A');
      assert.ok((decidir(h, d) || {}).texto, 'la marca frena sin revisores');
      const c = leerCarril(h);
      const huella = base().huellaDelCarril(c);
      fs.writeFileSync(carrilPath(h), JSON.stringify({ ...c, revisores: { huella }, pase: { huella } }));
      if (indiceDistinto) {
        escribir(d, 'src/auth/session.ts', '// sin revisar\n');
        sh(d, 'add', '-A');
        escribir(d, 'src/auth/session.ts', '// lo revisado\n');
      }
      assert.ok(!(decidir(h, d) || {}).texto, 'con las constancias vigentes guarda');
      sh(d, 'commit', '-q', '-m', 'x');
      const P = sh(d, 'rev-parse', 'HEAD');
      cerrarCarril(h);
      carril(h, d);
      escribir(d, 'LEEME.md', 'cambio\n');
      return { P, base: medida(h, d).base };
    };
    await tt.test('el índice es lo revisado: punta', (t3) => {
      const { P, base: b } = conMarca(t3, false);
      assert.deepStrictEqual(b, { sha: P, de: 'constancia' });
    });
    await tt.test('el índice no es lo revisado: sin punta', (t3) => {
      assert.strictEqual(conMarca(t3, true).base.de, 'integracion');
    });
  });
  // 🔴 Falla con: la medida con fallas o el HEAD suelto anotando, o diciéndolo como «nada que anotar»
  await t.test('medida con fallas no anota; sin rama, lo dice', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    const dir = estado(h);
    const medidaDe = { porRepo: { [d]: { base: { sha: sh(d, 'rev-parse', 'HEAD') }, cambios: [{ ruta: 'LEEME.md', vieja: null }], anotados: [], sinSeguir: [] } }, fallas: [] };
    assert.deepStrictEqual(base().anotarGuardadoDelCarril({ medida: { ...medidaDe, fallas: ['git no contestó'] }, repo: d, dir }), { anotado: false });
    sh(d, 'checkout', '-q', '--detach');
    const r = base().anotarGuardadoDelCarril({ medida: medidaDe, repo: d, dir });
    assert.strictEqual(r.anotado, false);
    assert.match(r.aviso, /sin rama/);
    assert.ok(!fs.existsSync(guardadosPath(h)));
  });
  // 🔴 Falla con: un renglón roto de las constancias tomado como «no hay», sin decirlo
  await t.test('un renglón que no se lee: la de hoy y la línea', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    escribir(d, 'src/ya.js');
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'algo en la rama');
    fs.writeFileSync(guardadosPath(h), '{"esto no cierra\n');
    carril(h, d);
    const e = medida(h, d);
    assert.strictEqual(e.base.de, 'integracion');
    assert.ok(e.avisos.some((a) => /renglón\(es\) que no se leen/.test(a)), e.avisos.join('\n'));
  });
});

// ── lo ya revisado no se olvida, aunque después hayan guardado muchas otras sesiones ──────────────────────────────────
/** `n` guardados de otras ramas después de los de la prueba, como los dejan las otras sesiones de la máquina. */
function guardanOtras(h, n, { repo = '/otro/repo' } = {}) {
  const uno = (i) => JSON.stringify({ ts: new Date().toISOString(), repo, rama: `wt/otra-${i}`, base: 'a'.repeat(40), carril: 'b'.repeat(16), marca: false, revisado: true, archivos: {} });
  fs.appendFileSync(guardadosPath(h), `${Array.from({ length: n }, (_, i) => uno(i)).join('\n')}\n`);
}

// 🔴 Falla con: los últimos 200 guardados de toda la máquina elegidos antes que la rama: un trabajo revisado hace dos días
// pide revisar todo otra vez, porque las otras sesiones guardaron más que eso en el medio.
test('T19 AdhocBase_OtherSessionsSavedALot_TheReviewedTipIsNotForgotten', async (t) => {
  const conLaPunta = (tt, n) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    carril(h, d);
    guardarPorElCarril(h, d, archivos('a', 3));
    const P = sh(d, 'rev-parse', 'HEAD');
    cerrarCarril(h);
    guardanOtras(h, n);
    return { d, h, P };
  };
  await t.test('con 2.500 guardados de otras ramas después, mide desde lo revisado', (tt) => {
    const { d, h, P } = conLaPunta(tt, 2500);
    carril(h, d);
    escribir(d, 'src/a0.js', '// el arreglo\n');
    const e = medida(h, d);
    assert.deepStrictEqual(e.base, { sha: P, de: 'constancia' });
    assert.deepStrictEqual(rutasDe(e), ['src/a0.js']);
  });
  // lo que NO puede pasar: que recordar más dé por revisado código que cambió
  await t.test('lo cambiado después de lo revisado cuenta, guardado o sin guardar', (tt) => {
    const { d, h, P } = conLaPunta(tt, 2500);
    escribir(d, 'src/a1.js', '// cambiado sin pasar por el freno\n');
    escribir(d, 'src/sin-revisar.js', '// nuevo, sin pasar por el freno\n');
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'sin revisar');
    carril(h, d);
    escribir(d, 'src/a2.js', '// el arreglo\n');
    const e = medida(h, d);
    assert.deepStrictEqual(e.base, { sha: P, de: 'constancia' });
    assert.deepStrictEqual(rutasDe(e), ['src/a1.js', 'src/a2.js', 'src/sin-revisar.js']);
  });
  await t.test('la rama rehecha con otro contenido, el mismo nombre y la misma base: no vale', (tt) => {
    const { d, h } = conLaPunta(tt, 2500);
    const M = sh(d, 'rev-parse', 'origin/main');
    sh(d, 'reset', '-q', '--hard', M);
    for (const r of archivos('a', 3)) escribir(d, r, `// ${r} con otro contenido\n`);
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'rehecha');
    carril(h, d);
    const e = medida(h, d);
    assert.deepStrictEqual(e.base, { sha: M, de: 'integracion' });
    assert.deepStrictEqual(rutasDe(e), archivos('a', 3));
  });
  await t.test('el mismo nombre de rama en otro repo: no vale', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    for (const r of archivos('a', 2)) escribir(d, r, `// ${r} v1\n`);
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'sin revisar');
    const blob = (r) => sh(d, 'rev-parse', `HEAD:${r}`);
    fs.writeFileSync(guardadosPath(h), `${JSON.stringify({ ts: new Date().toISOString(), repo: '/otro/repo', rama: RAMA, base: sh(d, 'rev-parse', 'origin/main'), carril: 'b'.repeat(16), marca: false, revisado: true,
      archivos: Object.fromEntries(archivos('a', 2).map((r) => [r, { indice: blob(r), disco: blob(r) }])) })}\n`);
    guardanOtras(h, 300);
    carril(h, d);
    assert.strictEqual(medida(h, d).base.de, 'integracion');
  });
  // un renglón cortado a la mitad se dice mientras es de los últimos; uno viejo no avisa para siempre ni tapa lo revisado
  await t.test('un renglón viejo que no se lee no tapa lo revisado ni avisa', (tt) => {
    for (const renglon of ['{"esto no cierra', `{"ts":"x","repo":"/otro","rama":${JSON.stringify(RAMA)},"ba`, JSON.stringify({ repo: '/otro', rama: RAMA, base: 'x' })]) {
      const d = repoConOrigin(tt);
      const h = home(tt);
      fs.writeFileSync(guardadosPath(h), `${renglon}\n`);
      guardanOtras(h, 300);
      carril(h, d);
      guardarPorElCarril(h, d, archivos('a', 2));
      const P = sh(d, 'rev-parse', 'HEAD');
      cerrarCarril(h);
      carril(h, d);
      const e = medida(h, d);
      assert.deepStrictEqual(e.base, { sha: P, de: 'constancia' }, renglon);
      assert.ok(!e.avisos.some((a) => /que no se leen/.test(a)), `${renglon}: ${e.avisos.join(' · ')}`);
    }
  });
});

// 🔴 Falla con: los últimos 50 cierres de la máquina elegidos antes que la rama: lo que cerró una historia se olvida cuando
// las otras sesiones cierran 50 más.
test('T19b AdhocBase_OtherRunsClosedALot_TheClosedRunIsNotForgotten', (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  for (const r of archivos('b', 3)) escribir(d, r, `// ${r}\n`);
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '-m', 'la corrida');
  const P = sh(d, 'rev-parse', 'HEAD');
  corridaArchivada(h, d);
  const dir = path.join(estado(h), 'timing-history');
  // una hora fija, muy posterior a la del cierre de la prueba
  const despues = Date.UTC(2100, 0, 1) / 1000;
  for (let i = 0; i < 60; i += 1) {
    const f = path.join(dir, `otra-${i}.json`);
    fs.writeFileSync(f, JSON.stringify({ marker: { storyId: '1.1', cierre: { estado: 'completa' }, prepareCommitHuellas: [{ repo: '/otro/repo', rama: 'wt/otra', arbol: 'a'.repeat(40), cabeza: 'b'.repeat(40) }] } }));
    fs.utimesSync(f, despues + i, despues + i);
  }
  carril(h, d);
  escribir(d, 'src/b1.js', '// el arreglo\n');
  const e = medida(h, d);
  assert.deepStrictEqual(e.base, { sha: P, de: 'constancia' });
  assert.deepStrictEqual(rutasDe(e), ['src/b1.js']);
});

// 🔴 Falla con: las ramas de un carril viejo buscadas en los últimos 2.000 guardados de la máquina.
test('T19c RamasDelCarril_CarrilViejo_NoSePierden', (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  carril(h, d);
  const a = leerCarril(h);
  guardarPorElCarril(h, d, archivos('a', 1));
  guardanOtras(h, 2500);
  assert.deepStrictEqual([...base().ramasDelCarril({ adhoc: a, repo: d, dir: estado(h) }).ramas], [RAMA]);
});

// 🔴 Falla con: lo que trajo un merge de `main` commiteado después de la punta contado como del carril, o el pedido entero
// contado de nuevo. Con main traído después de la punta, se mide contra la punta juntada con main (fila 262, decisión del
// dueño del 25/11 23:10, cambia el AC 15 de la 8.276): cuenta sólo el arreglo.
test('T17 AdhocBase_MainMergedAfterTip_MeasuresFromTipJoinedWithMain @story-8.276 @ac-15 @fila-262', (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  carril(h, d);
  guardarPorElCarril(h, d, archivos('a', 2));
  cerrarCarril(h);
  sh(d, 'checkout', '-q', 'main');
  for (const r of archivos('de-main', 3)) escribir(d, r);
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '-m', 'de otro pedido');
  sh(d, 'push', '-q', 'origin', 'main');
  sh(d, 'checkout', '-q', RAMA);
  sh(d, 'merge', '-q', '--no-edit', 'main');
  sh(d, 'fetch', '-q', 'origin');
  carril(h, d);
  escribir(d, 'src/a1.js', '// el arreglo\n');
  const e = medida(h, d);
  assert.strictEqual(e.base.de, 'constancia-con-main', JSON.stringify(e.base));
  // la base es la punta juntada con main: tiene lo de los dos, y nada más
  assert.strictEqual(sh(d, 'rev-parse', `${e.base.sha}^{tree}`), sh(d, 'rev-parse', 'HEAD^{tree}'));
  assert.deepStrictEqual(rutasDe(e), ['src/a1.js']);
});

// 🔴 Falla con: una punta que no junta limpio con main que manda a medir la rama entera, o tomada como base con lo que
// resolvió el choque afuera de la cuenta.
test('T17b AdhocBase_TipConflictsWithMain_CountsTheConflictAndTheFix @story-8.276 @ac-15 @fila-262', (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  carril(h, d);
  guardarPorElCarril(h, d, archivos('a', 2));
  cerrarCarril(h);
  sh(d, 'checkout', '-q', 'main');
  escribir(d, 'src/a0.js', '// main lo cambió distinto\n');
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '-m', 'de otro pedido, choca');
  sh(d, 'push', '-q', 'origin', 'main');
  sh(d, 'checkout', '-q', RAMA);
  spawnSync('git', ['-C', d, 'merge', '-q', '--no-edit', 'main'], { env: { ...process.env, ...GIT_ENV } });
  escribir(d, 'src/a0.js', '// el choque resuelto\n');
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '--no-edit');
  sh(d, 'fetch', '-q', 'origin');
  carril(h, d);
  escribir(d, 'src/a1.js', '// el arreglo\n');
  const e = medida(h, d);
  assert.strictEqual(e.base.de, 'constancia-con-main', JSON.stringify(e.base));
  assert.deepStrictEqual(rutasDe(e), ['src/a0.js', 'src/a1.js']);
});

/**
 * Una rama ya guardada por un carril y `main` con otro pedido encima: chocan en `src/choca.js`, los dos cambiaron
 * `src/los-dos.js` en renglones que git junta solo, y main borró `src/borrado.js`, que la rama cambió. Los tres
 * `src/a<n>.js` son sólo de la rama, y `src/de-main.js`, sólo de main.
 */
function ramaYMainQueChocan(t) {
  const d = repoConOrigin(t);
  const h = home(t);
  const renglones = (cabeza, pie) => `${[cabeza, ...Array.from({ length: 8 }, (_, i) => `// ${i}`), pie].join('\n')}\n`;
  const guardarEnMain = (cambios) => {
    sh(d, 'checkout', '-q', 'main');
    for (const [r, c] of Object.entries(cambios)) { if (c === null) sh(d, 'rm', '-q', r); else escribir(d, r, c); }
    sh(d, 'add', '-A');
    sh(d, 'commit', '-q', '-m', 'de otro pedido');
    sh(d, 'push', '-q', 'origin', 'main');
    sh(d, 'checkout', '-q', RAMA);
  };
  guardarEnMain({ 'src/los-dos.js': renglones('// cabeza', '// pie'), 'src/choca.js': '// base\n', 'src/borrado.js': '// base\n' });
  sh(d, 'merge', '-q', '--ff-only', 'main');
  carril(h, d);
  escribir(d, 'src/los-dos.js', renglones('// cabeza de la rama', '// pie'));
  escribir(d, 'src/choca.js', '// la rama\n');
  escribir(d, 'src/borrado.js', '// la rama\n');
  const freno = guardarPorElCarril(h, d, archivos('a', 3));
  assert.ok(!(freno && freno.texto), JSON.stringify(freno));
  cerrarCarril(h);
  guardarEnMain({ 'src/los-dos.js': renglones('// cabeza', '// pie de main'), 'src/choca.js': '// main\n', 'src/borrado.js': null, 'src/de-main.js': '// main\n' });
  return { d, h };
}
/** La unión con main, con cada choque resuelto (`{ ruta: contenido }`, null la borra), y lo que mide un carril nuevo. */
function medirLaUnion({ d, h }, resuelto, { base = 'constancia-con-main' } = {}) {
  const r = spawnSync('git', ['-C', d, 'merge', '-q', '--no-edit', 'main'], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  assert.strictEqual(r.status, 1, `la unión tiene que chocar: ${r.stdout}${r.stderr}`);
  for (const [ruta, c] of Object.entries(resuelto)) { if (c === null) fs.rmSync(path.join(d, ruta), { force: true }); else escribir(d, ruta, c); }
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '--no-edit');
  sh(d, 'fetch', '-q', 'origin');
  carril(h, d);
  const e = medida(h, d);
  assert.strictEqual(e.base.de, base, JSON.stringify([e.base, e.avisos, e.fallas]));
  if (base === 'integracion') assert.ok(e.avisos.some((a) => /merge-tree/.test(a)), JSON.stringify(e.avisos));
  return rutasDe(e);
}

// 🔴 Falla con: una salida de git que no es ni «juntan limpio» ni «chocan» usada como base; o la rama entera medida sin
// decir por qué.
test('T17d AdhocBase_MergeTreeFails_WholeBranchWithNotice @T-1877', async (t) => {
  const R = require(path.join(SCRIPTS, 'lib', 'path-resolver.js'));
  const real = R.runGit;
  for (const [name, answer] of [['git no pudo', { ok: false, status: 128, raw: `${'a'.repeat(40)}\0src/choca.js\0`, err: 'fatal: de prueba' }],
    ['choque sin el árbol', { ok: false, status: 1, raw: '', err: '' }], ['limpio sin el árbol', { ok: true, status: 0, raw: '', err: '' }]]) {
    await t.test(name, (tt) => {
      const { d, h } = ramaYMainQueChocan(tt);
      tt.mock.method(R, 'runGit', (repo, args, ...rest) => (args.includes('merge-tree') ? answer : real(repo, args, ...rest)));
      const e = medirLaUnion({ d, h }, { 'src/choca.js': '// las dos\n', 'src/borrado.js': '// la rama\n' }, { base: 'integracion' });
      assert.deepStrictEqual(e, ['src/a0.js', 'src/a1.js', 'src/a2.js', 'src/borrado.js', 'src/choca.js', 'src/los-dos.js']);
    });
  }
});

// 🔴 Falla con: lo de la rama dado por revisado, o lo de main contado como de la rama, cuando una carpeta de un lado tiene
// el nombre de un archivo del otro: git nombra ese choque con una ruta que no está en ninguno de los dos.
test('T17e AdhocBase_FolderAgainstFile_WholeBranchWithNotice @T-1877', async (t) => {
  for (const [name, inBranch, inMain] of [['carpeta en la rama, archivo en main', 'src/d/adentro.js', 'src/d'], ['archivo en la rama, carpeta en main', 'src/d', 'src/d/adentro.js']]) {
    await t.test(name, (tt) => {
      const d = repoConOrigin(tt);
      const h = home(tt);
      carril(h, d);
      guardarPorElCarril(h, d, ['src/a0.js', inBranch]);
      cerrarCarril(h);
      sh(d, 'checkout', '-q', 'main');
      escribir(d, inMain, '// main\n');
      sh(d, 'add', '-A');
      sh(d, 'commit', '-q', '-m', 'de otro pedido');
      sh(d, 'push', '-q', 'origin', 'main');
      sh(d, 'checkout', '-q', RAMA);
      const joined = spawnSync('git', ['-C', d, 'merge', '-q', '--no-edit', 'main'], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
      assert.strictEqual(joined.status, 1, `la unión tiene que chocar: ${joined.stdout}${joined.stderr}`);
      // resuelta dejando los dos: lo de main como está, y lo de la rama con otro nombre
      fs.rmSync(path.join(d, 'src', 'd'), { recursive: true, force: true });
      for (const f of fs.readdirSync(path.join(d, 'src'))) if (f.startsWith('d~')) fs.rmSync(path.join(d, 'src', f), { recursive: true });
      escribir(d, inMain, '// main\n');
      escribir(d, 'src/e.js', '// la rama\n');
      sh(d, 'add', '-A');
      sh(d, 'commit', '-q', '--no-edit');
      sh(d, 'fetch', '-q', 'origin');
      carril(h, d);
      const e = medida(h, d);
      assert.strictEqual(e.base.de, 'integracion', JSON.stringify([e.base, rutasDe(e)]));
      assert.ok(e.avisos.some((a) => /choca una carpeta contra un archivo/.test(a)), JSON.stringify(e.avisos));
      assert.deepStrictEqual(rutasDe(e), ['src/a0.js', 'src/e.js']);
    });
  }
});

// 🔴 Falla con: la rama entera pedida de nuevo por un choque; un choque resuelto que no se cuenta; o lo que git juntó solo
// adentro de un archivo que cambiaron los dos lados dado por revisado.
test('T17c AdhocBase_ConflictWithMain_CountsConflictsAndFilesChangedOnBothSides @T-1877', async (t) => {
  const resuelto = { 'src/choca.js': '// las dos\n', 'src/borrado.js': '// la rama\n' };
  await t.test('lo que chocó y lo que cambiaron los dos; ni lo de la rama ya revisado ni lo de main', (tt) => {
    assert.deepStrictEqual(medirLaUnion(ramaYMainQueChocan(tt), resuelto), ['src/borrado.js', 'src/choca.js', 'src/los-dos.js']);
  });
  await t.test('un choque resuelto dejando lo de la rama cuenta igual', (tt) => {
    assert.deepStrictEqual(medirLaUnion(ramaYMainQueChocan(tt), { ...resuelto, 'src/choca.js': '// la rama\n' }), ['src/borrado.js', 'src/choca.js', 'src/los-dos.js']);
  });
  await t.test('resuelto dejando lo de main no queda nada de la rama en ese archivo, como al medir contra main', (tt) => {
    assert.deepStrictEqual(medirLaUnion(ramaYMainQueChocan(tt), { 'src/choca.js': '// main\n', 'src/borrado.js': null }), ['src/los-dos.js']);
  });
  await t.test('lo que la sesión toca de paso en un archivo ya revisado cuenta', (tt) => {
    assert.deepStrictEqual(medirLaUnion(ramaYMainQueChocan(tt), { ...resuelto, 'src/a1.js': '// de paso\n' }), ['src/a1.js', 'src/borrado.js', 'src/choca.js', 'src/los-dos.js']);
  });
  await t.test('un commit de la rama sin constancia, anterior a la unión, cuenta', (tt) => {
    const lab = ramaYMainQueChocan(tt);
    escribir(lab.d, 'src/sin-revisar.js', '// nadie lo miró\n');
    sh(lab.d, 'add', '-A');
    sh(lab.d, 'commit', '-q', '-m', 'sin pasar por el freno');
    assert.deepStrictEqual(medirLaUnion(lab, resuelto), ['src/borrado.js', 'src/choca.js', 'src/los-dos.js', 'src/sin-revisar.js']);
  });
});

// ── ampliar la lista del mismo trabajo ─────────────────────────────────────────────────────────────────────────────

const MARKER = path.join(SCRIPTS, 'marker.js');
const PIPELINE = path.join(SCRIPTS, 'pipeline.js');
const RAIZ_DEL_ARNES = path.resolve(SCRIPTS, '..', '..', '..');
const { conVentana } = require(path.join(RAIZ_DEL_ARNES, 'scripts', 'tests', 'lib', 'window-passed.js'));
const { sinLaMaquina } = require(path.join(RAIZ_DEL_ARNES, 'scripts', 'lib', 'lab-home.js'));
// los guiones con la casa de prueba: la raíz de los repos vacía (la lista no busca repos de la máquina) y los paquetes de
// revisores del arnés de esta copia
function entornoDe(h) {
  const repos = path.join(h, 'raiz-de-repos');
  fs.mkdirSync(repos, { recursive: true });
  const env = { ...sinLaMaquina(process.env, h), CLAUDE_CODE_SESSION_ID: SID, TYCON_REPOS_ROOT: repos, TYCON_GUIDES_DIR: RAIZ_DEL_ARNES };
  delete env.NODE_OPTIONS;
  return env;
}
const porElGuion = (h, d, script, args, env = entornoDe(h)) => spawnSync(process.execPath, [script, ...args], { cwd: d, encoding: 'utf8', env, windowsHide: true });
/** `marker.js adhoc set` con la firma de una persona en la ventana: abre el carril o lo amplía. */
function pedirCarril(h, d, allowedFiles, reason = 'el combo muestra el nombre completo') {
  const r = porElGuion(h, d, MARKER, ['adhoc', 'set', JSON.stringify({ reason, datos: 'sin-cambio', allowedFiles })], conVentana(entornoDe(h)));
  assert.strictEqual(r.status, 0, r.stderr);
}
/** Lo que miran los revisores del carril (`advisors --adhoc`): las rutas relativas al repo. */
function loQueSeRevisa(h, d) {
  const r = porElGuion(h, d, PIPELINE, ['advisors', '--adhoc', '--repo', d]);
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout).files.map((f) => path.relative(d, f).split(path.sep).join('/')).sort();
}

/** El guardado de un carril con lista: las pruebas en verde por el arnés (`adhoc test`), el freno y el commit. */
function guardarConPruebas(h, d, rutas) {
  for (const r of rutas) escribir(d, r, `// ${r}\n`);
  sh(d, 'add', '-A');
  const p = porElGuion(h, d, MARKER, ['adhoc', 'test', '--', process.execPath, '-e', '0']);
  assert.strictEqual(p.status, 0, p.stderr);
  const r = decidir(h, d);
  assert.ok(!(r && r.texto), JSON.stringify(r));
  sh(d, 'commit', '-q', '-m', `carril: ${rutas.length}`);
}

// 🔴 Falla con: un carril que cambia de identidad al firmar otra lista. Lo que miden los revisores, el portón del pase y
// el cupo tiene que incluir todo lo que el trabajo guardó desde que se abrió
test('T18 AdhocBase_ListWidenedAfterSave_SameWorkStillMeasured', async (t) => {
  await t.test('ampliada con firma, y otra vez con otro motivo: lo guardado antes sigue en lo que se revisa', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    pedirCarril(h, d, ['src/a.js']);
    guardarConPruebas(h, d, ['src/a.js']);
    pedirCarril(h, d, ['src/a.js', 'src/b.js', 'docs/n.md']);
    escribir(d, 'docs/n.md', 'la nota\n');
    sh(d, 'add', '-A');
    assert.ok(!(decidir(h, d) || {}).texto);
    sh(d, 'commit', '-q', '-m', 'la nota');
    assert.strictEqual(medida(h, d).base.de, 'integracion');
    assert.deepStrictEqual(loQueSeRevisa(h, d), ['docs/n.md', 'src/a.js']);
    pedirCarril(h, d, ['src/a.js', 'src/b.js', 'docs/n.md', 'docs/m.md'], 'el combo muestra el nombre completo, con su nota');
    escribir(d, 'docs/m.md', 'otra nota\n');
    sh(d, 'add', '-A');
    assert.ok(!(decidir(h, d) || {}).texto);
    sh(d, 'commit', '-q', '-m', 'otra nota');
    assert.deepStrictEqual(rutasDe(medida(h, d)), ['docs/m.md', 'docs/n.md', 'src/a.js']);
    // el portón del pase mide lo mismo: el código guardado antes de ampliar cuenta
    const gate = porElGuion(h, d, PIPELINE, ['deep-review-gate', '--adhoc', '--repo', d]);
    assert.strictEqual(gate.status, 0, gate.stderr);
    assert.ok(JSON.parse(gate.stdout).files.includes(path.join(d, 'src', 'a.js')), gate.stdout);
  });
  await t.test('achicada: lo guardado antes sigue contando', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    pedirCarril(h, d, ['src/a.js', 'src/b.js']);
    guardarConPruebas(h, d, ['src/a.js']);
    pedirCarril(h, d, ['src/a.js'], 'el combo muestra el nombre, sin el segundo archivo');
    escribir(d, 'src/a.js', '// el arreglo, segunda vuelta\n');
    assert.deepStrictEqual(medida(h, d).base.de, 'integracion');
    assert.deepStrictEqual(rutasDe(medida(h, d)), ['src/a.js']);
  });
  await t.test('un carril de antes, sin identidad anotada: ampliarlo conserva la que tenía', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    carril(h, d);
    guardarPorElCarril(h, d, ['src/a.js']);
    pedirCarril(h, d, ['src/a.js', 'docs/n.md'], 'el combo muestra el nombre completo, con su nota');
    assert.strictEqual(medida(h, d).base.de, 'integracion');
    assert.deepStrictEqual(rutasDe(medida(h, d)), ['src/a.js']);
  });
  await t.test('una identidad que no tiene la forma de una: vale la de siempre', () => {
    const c = { declaredAt: '2026-12-24T10:00:00.000Z', firmadaEn: '2026-12-24T10:00:00.000Z', reason: 'el combo' };
    const deSiempre = base().idDelCarril(c);
    assert.match(deSiempre, /^[0-9a-f]{16}$/);
    for (const otra of ['ABCDEF0123456789', 'abc', 'abcdef01234567890', 7, null]) assert.strictEqual(base().idDelCarril({ ...c, identidad: otra }), deSiempre, String(otra));
    assert.strictEqual(base().idDelCarril({ ...c, identidad: '0123456789abcdef' }), '0123456789abcdef');
  });
  await t.test('cerrado y abierto otra vez: es otro trabajo y mide desde lo que guardó el anterior', (tt) => {
    const d = repoConOrigin(tt);
    const h = home(tt);
    pedirCarril(h, d, ['src/a.js']);
    guardarConPruebas(h, d, ['src/a.js']);
    const P = sh(d, 'rev-parse', 'HEAD');
    pedirCarril(h, d, ['src/a.js', 'docs/n.md']);
    const cerrado = porElGuion(h, d, MARKER, ['adhoc', 'clear']);
    assert.strictEqual(cerrado.status, 0, cerrado.stderr);
    pedirCarril(h, d, ['src/a.js'], 'el combo ordena los nombres');
    escribir(d, 'src/a.js', '// el trabajo nuevo\n');
    const e = medida(h, d);
    assert.deepStrictEqual(e.base, { sha: P, de: 'constancia' });
    assert.deepStrictEqual(rutasDe(e), ['src/a.js']);
  });
});

// ── La memoria de qué repo es cada carpeta (T-838) ──────────────────────────────────────────────────────────────────
//
// El freno del commit pregunta por las mismas carpetas cientos de veces, desde llamadas que no comparten `ubicados`.

const ADHOC_BASE = path.join(SCRIPTS, 'lib', 'adhoc-base.js');

// 🔴 Falla con: un `ubicar` sin memoria del proceso (`raizDe` no le pasa `ubicados`): cada llamada vuelve a lanzar git.
test('Ubicar_MismaCarpetaMuchasVeces_GitUnaSolaVez @fix-T-838', (t) => {
  const repo = tmp(t, 'memo-repo-');
  sh(repo, 'init', '-q');
  const inside = escribir(repo, 'src/a.js');
  const outside = tmp(t, 'memo-fuera-');
  // en un proceso aparte: la memoria arranca vacía y el contador ve cada git que lanza adhoc-base
  const probe = [
    "const cp = require('child_process');",
    'const original = cp.execFileSync;',
    'let calls = 0;',
    "cp.execFileSync = function (file, args, ...rest) { if (file === 'git' && args.includes('--show-toplevel')) calls += 1; return original.call(this, file, args, ...rest); };",
    'const [lib, inside, outside] = process.argv.slice(1);',
    'const AB = require(lib);',
    'const answers = [];',
    'for (let i = 0; i < 25; i += 1) answers.push([AB.raizDe(inside), AB.ubicar(outside).fuera === true]);',
    'console.log(JSON.stringify({ calls, answers: [...new Set(answers.map((a) => JSON.stringify(a)))] }));',
  ].join('\n');
  const r = spawnSync(process.execPath, ['-e', probe, ADHOC_BASE, inside, outside], { encoding: 'utf8', windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.strictEqual(out.calls, 2, `una llamada a git por carpeta, no por pregunta: ${r.stdout}`);
  assert.deepStrictEqual(out.answers, [JSON.stringify([repo, true])], 'las 25 respuestas son las mismas y correctas');
});

// 🔴 Falla con: una memoria que no mira si cambió el repo de la carpeta: la carpeta que pasó a ser repo, el repo anidado
// nuevo o el repo borrado en el mismo proceso siguen con la respuesta vieja.
test('Ubicar_RepoNuevoAnidadoOBorrado_NoQuedaLaRespuestaVieja @fix-T-838', (t) => {
  const AB = require(ADHOC_BASE);
  const folder = tmp(t, 'memo-cambia-');
  assert.strictEqual(AB.ubicar(folder).fuera, true, 'antes del git init, fuera de un repo');
  sh(folder, 'init', '-q');
  assert.strictEqual(AB.raizDe(folder), folder, 'después del git init, su propio repo');
  const sub = path.join(folder, 'sub');
  fs.mkdirSync(sub);
  assert.strictEqual(AB.raizDe(sub), folder, 'una subcarpeta, del repo de arriba');
  sh(sub, 'init', '-q');
  assert.strictEqual(AB.raizDe(sub), sub, 'un repo anidado nuevo es el suyo');
  fs.rmSync(path.join(sub, '.git'), { recursive: true, force: true });
  assert.strictEqual(AB.raizDe(sub), folder, 'borrado el anidado, vuelve al de arriba');
});

// 🔴 Falla con: una memoria que busca el `.git` por la ruta escrita: una carpeta que es un enlace y pasa a apuntar a otro
// repo sigue con el repo viejo, aunque git ya contesta el nuevo.
test('Ubicar_EnlaceQueCambiaDeRepo_NoQuedaLaRespuestaVieja @fix-T-838', (t) => {
  const AB = require(ADHOC_BASE);
  const first = tmp(t, 'memo-enlace-a-');
  const second = tmp(t, 'memo-enlace-b-');
  sh(first, 'init', '-q');
  sh(second, 'init', '-q');
  const holder = tmp(t, 'memo-enlace-');
  const link = path.join(holder, 'enlace');
  fs.symlinkSync(first, link, 'junction');
  assert.strictEqual(AB.raizDe(link), first, 'el enlace apunta al primer repo');
  fs.unlinkSync(link);
  fs.symlinkSync(second, link, 'junction');
  assert.strictEqual(AB.raizDe(link), second, 'apuntado al segundo, el segundo');
});

// 🔴 Falla con: lo recordado de una decisión que sale de ella, que se mezcla entre medidas, o un error recordado (T-1212).
test('DeLaDecision_RecuerdaSoloAdentro_YPorMedida (T-1212)', () => {
  const b = base();
  let llamadas = 0;
  const contar = (v) => () => { llamadas += 1; return v; };
  const cuantas = (fn) => { const antes = llamadas; fn(); return llamadas - antes; };
  assert.strictEqual(cuantas(() => { b.deLaDecision(null, 'k', contar(1)); b.deLaDecision(null, 'k', contar(1)); }), 2, 'fuera de una decisión no se recuerda nada');
  const m1 = {};
  const m2 = {};
  b.conMemoria(() => {
    assert.strictEqual(cuantas(() => { assert.strictEqual(b.deLaDecision(null, 'k', contar(1)), 1); assert.strictEqual(b.deLaDecision(null, 'k', contar(2)), 1); }), 1, 'la misma clave se contesta una vez');
    assert.strictEqual(cuantas(() => b.deLaDecision(m1, 'k', contar(3))), 1, 'con una medida, aparte de lo suelto');
    assert.strictEqual(cuantas(() => assert.strictEqual(b.deLaDecision(m1, 'k', contar(4)), 3)), 0, 'la misma medida, recordada');
    assert.strictEqual(cuantas(() => assert.strictEqual(b.deLaDecision(m2, 'k', contar(5)), 5)), 1, 'otra medida pregunta de nuevo');
    assert.throws(() => b.deLaDecision(null, 'e', () => { llamadas += 1; throw new Error('git no contestó'); }), /no contestó/);
    assert.strictEqual(cuantas(() => assert.strictEqual(b.deLaDecision(null, 'e', contar(6)), 6)), 1, 'un error no se recuerda');
  });
  assert.strictEqual(cuantas(() => b.deLaDecision(null, 'k', contar(7))), 1, 'la memoria no sale de su decisión');
});

// 🔴 Falla con: un repo copiado en la raíz de la carpeta temporal (un cazador del pase copió ahí una copia de trabajo
// entera, con su `.git`): git ubicaba ahí cada laboratorio, o contestaba «dubious ownership», y el carril de toda sesión
// con una ruta temporal anotada quedaba sin medir (T-1600).
test('Ubicar_RepoEnLaRaizDeLaTemporal_NoEsElRepoDeLoDeAdentro (T-1600)', (t) => {
  const raiz = tmp(t, 'temporal-con-git-');
  sh(raiz, 'init', '-q');
  const casa = escribir(raiz, 'tycon-lab.abc123/casa/nota.txt');
  const real = path.join(raiz, 'un-repo');
  fs.mkdirSync(real);
  sh(real, 'init', '-q');
  const deUnRepo = escribir(real, 'src/a.js');
  // la trampa: sin techo, git toma la raíz de la temporal por el repo del laboratorio
  assert.strictEqual(fs.realpathSync(sh(path.dirname(casa), 'rev-parse', '--show-toplevel')), raiz);
  // en un proceso aparte con esa raíz como temporal del sistema (la de los laboratorios en Windows)
  const probe = [
    'const [lib, casa, deUnRepo, suelto, borrado] = process.argv.slice(1);',
    'const AB = require(lib);',
    'console.log(JSON.stringify({ casa: AB.ubicar(casa), deUnRepo: AB.raizDe(deUnRepo), suelto: AB.ubicar(suelto), borrado: AB.ubicar(borrado) }));',
  ].join('\n');
  // un archivo suelto en la raíz, y uno de un laboratorio ya borrado (su carpeta no existe: se sube hasta la raíz)
  const suelto = escribir(raiz, 'suelto.txt');
  const borrado = path.join(raiz, 'tycon-lab.borrado', 'casa', 'x.txt');
  const env = { ...process.env, TMPDIR: raiz, TEMP: raiz, TMP: raiz };
  const r = spawnSync(process.execPath, ['-e', probe, ADHOC_BASE, casa, deUnRepo, suelto, borrado], { encoding: 'utf8', env, windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepStrictEqual(out.casa, { fuera: true }, `lo de adentro del laboratorio no es de ningún repo: ${r.stdout}`);
  assert.deepStrictEqual(out.suelto, { fuera: true }, 'la raíz misma tampoco');
  assert.deepStrictEqual(out.borrado, { fuera: true }, 'ni lo que sube hasta ella');
  assert.strictEqual(out.deUnRepo, real, 'un repo de verdad en una subcarpeta de la temporal se ubica igual');
});

// 🔴 Falla con: la huella del carril calculada sobre las rutas tal como están escritas. En Windows el carril guardado por
// una consola de Git Bash (`/c/a`) y el mismo leído por el freno (`C:\a`) daban dos huellas, y la constancia de las
// pruebas o de los revisores no valía al guardar (#3139, cinco rojos del banco de Windows). Sólo en Windows: fuera de
// él la forma de Git Bash no existe y la ruta es una sola.
test('HuellaDelCarril_RutaEscritaComoGitBash_MismaHuellaQueLaNativa (10.25 D3)', { skip: process.platform !== 'win32' && 'la forma /c/a es sólo de Windows' }, (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  escribir(d, 'src/a.js', '// el arreglo\n');
  sh(d, 'add', '-A');
  carril(h, d, { allowedFiles: [path.join(d, 'src', 'a.js')] });
  const nativo = leerCarril(h);
  const gitBash = (p) => p.replace(/^([A-Za-z]):[\\/]/, (_, u) => `/${u.toLowerCase()}/`).split('\\').join('/');
  const barras = (p) => p.split('\\').join('/');
  // la misma ruta, escrita por una consola de Git Bash (`/c/a`) o con barras comunes (`C:/a`): la raíz en `bases` y la lista
  const enForma = (f) => ({ ...nativo, allowedFiles: nativo.allowedFiles.map(f),
    bases: Object.fromEntries(Object.entries(nativo.bases).map(([k, v]) => [f(k), v])) });
  const a = base().huellaDelCarril(nativo);
  assert.ok(!a.startsWith('incompleta:'), a);
  for (const [nombre, f] of Object.entries({ 'Git Bash': gitBash, barras })) {
    const escrito = enForma(f);
    assert.notDeepStrictEqual(Object.keys(escrito.bases), Object.keys(nativo.bases), `el laboratorio escribe la forma ${nombre}`);
    assert.strictEqual(base().huellaDelCarril(escrito), a, `forma ${nombre}`);
    // la medida que trae quien llama, hecha sobre el carril tal como está escrito: mide los mismos archivos
    assert.strictEqual(base().huellaDelCarril(escrito, base().medirLoPropio(escrito)), a, `forma ${nombre}, con la medida de afuera`);
  }
});

// ── Una carpeta sin seguimiento con miles de archivos (T-2368) ──────────────────────────────────────────────────────────
//
// Una carpeta de datos o de salida sin ignorar: el chequeo previo de `adhoc set` preguntaba a git por cada carpeta, y le
// pasaba todas las rutas juntas. 49 mil archivos dejaban el pedido sin anotar: el freno cortaba a los 50 s.

// Un proceso aparte con la memoria de `ubicar` vacía: cuenta los git que buscan la raíz y devuelve lo que contestó para
// cada ruta, en el orden dado
function ubicarEnUnProceso(rutas, env = process.env) {
  const probe = [
    "const cp = require('child_process');",
    'const original = cp.execFileSync;',
    'let calls = 0;',
    "cp.execFileSync = function (file, args, ...rest) { if (file === 'git' && args.includes('--show-toplevel')) calls += 1; return original.call(this, file, args, ...rest); };",
    'const [lib, lista] = process.argv.slice(1);',
    'const AB = require(lib);',
    'const answers = JSON.parse(lista).map((p) => AB.ubicar(p));',
    'console.log(JSON.stringify({ calls, answers }));',
  ].join('\n');
  const r = spawnSync(process.execPath, ['-e', probe, ADHOC_BASE, JSON.stringify(rutas)], { encoding: 'utf8', windowsHide: true, env });
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

// 🔴 Falla con: `ubicar` que lanza un git por cada carpeta, aunque ninguna tenga nada de un repo: 40 carpetas, 40 git.
test('Ubicar_MuchasCarpetasSinSeguir_UnGitPorRepo (T-2368)', (t) => {
  const repo = tmp(t, 'muchas-carpetas-');
  sh(repo, 'init', '-q');
  const rutas = Array.from({ length: 40 }, (_, i) => escribir(repo, `datos/d${i}/sub/f${i}.json`));
  const out = ubicarEnUnProceso(rutas);
  assert.strictEqual(out.calls, 1, `un git para el repo, no uno por carpeta: ${out.calls}`);
  assert.deepStrictEqual([...new Set(out.answers.map((a) => a.raiz))], [repo], 'todas del mismo repo');
});

// La respuesta heredada de la carpeta de arriba es la de git, en todo lo que cambia la búsqueda: un repo anidado con y sin
// commits, una copia de trabajo aparte adentro, un repo pelado sin seguimiento, la carpeta `.git` misma, un enlace a una
// carpeta de otro repo y una carpeta fuera de todo repo. Se pregunta en los dos órdenes: de arriba abajo y al revés.
test('Ubicar_HeredaDeLaCarpetaDeArriba_MismaRespuestaQueGit (T-2368)', (t) => {
  const lab = tmp(t, 'hereda-');
  const repo = path.join(lab, 'repo');
  fs.mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  escribir(repo, 'LEEME.md');
  sh(repo, 'add', '-A');
  sh(repo, 'commit', '-q', '-m', 'base');
  const otro = path.join(lab, 'otro');
  fs.mkdirSync(path.join(otro, 'sub'), { recursive: true });
  sh(otro, 'init', '-q');
  escribir(otro, 'sub/w.js');
  // (no `con`: en Windows es un nombre reservado y la carpeta no se crea)
  const con = path.join(repo, 'con-commits');
  fs.mkdirSync(con);
  sh(con, 'init', '-q', '-b', 'main');
  escribir(con, 'x/y.js');
  sh(con, 'add', '-A');
  sh(con, 'commit', '-q', '-m', 'c');
  const sin = path.join(repo, 'sin');
  fs.mkdirSync(sin);
  sh(sin, 'init', '-q');
  escribir(sin, 'x/y.js');
  sh(repo, 'worktree', 'add', '-q', '-b', 'otra', path.join(repo, 'copia'));
  escribir(repo, 'copia/z/q.js');
  spawnSync('git', ['init', '-q', '--bare', path.join(repo, 'datos', 'pelado.git')], { encoding: 'utf8', windowsHide: true });
  fs.symlinkSync(path.join(otro, 'sub'), path.join(repo, 'datos', 'enlace'), 'junction');
  const rutas = [
    escribir(repo, 'datos/a/b/c/f.js'), path.join(repo, 'datos', 'a', 'b'), path.join(con, 'x', 'y.js'), path.join(con, 'x'), path.join(sin, 'x', 'y.js'),
    path.join(repo, 'copia', 'z', 'q.js'), path.join(repo, 'datos', 'pelado.git', 'description'), path.join(repo, 'datos', 'pelado.git', 'objects', 'info'),
    path.join(repo, 'datos', 'pelado.git', 'hooks'), path.join(repo, '.git', 'info', 'exclude'), path.join(repo, '.git', 'objects', 'info'),
    path.join(repo, 'datos', 'enlace', 'w.js'), path.join(repo, 'datos', 'enlace'), escribir(lab, 'suelto/a/b.txt'), path.join(lab, 'suelto', 'a'),
  ];
  // lo que contesta git desde la carpeta de cada ruta, con la temporal del sistema como techo, como `ubicar`
  const techo = [os.tmpdir(), fs.realpathSync(os.tmpdir())].join(path.delimiter);
  const deGit = (p) => {
    const d = fs.statSync(p).isDirectory() ? p : path.dirname(p);
    const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: d, encoding: 'utf8', windowsHide: true, env: { ...process.env, GIT_CEILING_DIRECTORIES: techo, LC_ALL: 'C' } });
    if (r.status === 0) return { raiz: fs.realpathSync(r.stdout.trim()) };
    assert.match(r.stderr, /not a git repository|must be run in a work tree/, `${p}: ${r.stderr}`);
    return { fuera: true };
  };
  const esperado = rutas.map(deGit);
  // el laboratorio tiene cada caso: tres repos distintos y rutas fuera de todo repo
  assert.ok(esperado.some((e) => e.raiz === fs.realpathSync(sin)) && esperado.some((e) => e.raiz === fs.realpathSync(otro)) && esperado.some((e) => e.fuera), JSON.stringify(esperado));
  assert.deepStrictEqual(ubicarEnUnProceso(rutas).answers, esperado, 'de arriba abajo');
  assert.deepStrictEqual(ubicarEnUnProceso([...rutas].reverse()).answers, [...esperado].reverse(), 'de abajo arriba');
});

// 🔴 Falla con: la herencia con GIT_DIR y GIT_WORK_TREE en el entorno. Ahí la respuesta de git no sigue las carpetas: la
// copia de trabajo es la que dice la variable, no la del `.git` de arriba. Cada carpeta le pregunta a git.
test('Ubicar_ConVariablesDeGit_NoHereda_PreguntaPorCarpeta (T-2368)', (t) => {
  const repo = tmp(t, 'variables-');
  sh(repo, 'init', '-q');
  const otro = tmp(t, 'variables-otro-');
  sh(otro, 'init', '-q');
  const rutas = [escribir(repo, 'sub/a/b/f.js'), escribir(repo, 'sub/a/g.js'), escribir(repo, 'sub/h.js')];
  const env = { ...process.env, GIT_DIR: path.join(otro, '.git'), GIT_WORK_TREE: path.join(repo, 'sub') };
  const out = ubicarEnUnProceso(rutas, env);
  assert.strictEqual(out.calls, 3, `un git por carpeta con las variables puestas: ${out.calls}`);
  assert.deepStrictEqual(out.answers.map((a) => a.raiz), rutas.map(() => fs.realpathSync(path.join(repo, 'sub'))), 'lo que dice git con esas variables');
  // GIT_COMMON_DIR, igual
  const comun = ubicarEnUnProceso(rutas, { ...process.env, GIT_COMMON_DIR: path.join(otro, '.git') });
  assert.strictEqual(comun.calls, 3, `con GIT_COMMON_DIR, también: ${comun.calls}`);
});

// Las tandas: sin rutas, ninguna (no se llama a git, que sin rutas listaría todo); con rutas, las mismas y en el mismo
// orden, cada tanda debajo del tope
test('PorTandas_SinRutasNinguna_ConRutasLasMismasEnOrden (T-2368)', () => {
  const { porTandas } = base();
  assert.deepStrictEqual(porTandas([]), []);
  const rutas = Array.from({ length: 700 }, (_, i) => `carpeta/${'y'.repeat(80)}${i}.js`);
  const tandas = porTandas(rutas);
  assert.ok(tandas.length > 1, `más de una tanda: ${tandas.length}`);
  assert.deepStrictEqual(tandas.flat(), rutas, 'las mismas, en el mismo orden');
  for (const tanda of tandas) assert.ok(tanda.length && tanda.reduce((n, r) => n + r.length + 1, 0) <= 24000, 'cada tanda, debajo del tope y no vacía');
});

// Lo que se le pasa a git en una llamada, en letras de rutas (lo que va después de `--`): el mayor de este proceso
function letrasPorLlamada(t) {
  const cp = require('child_process');
  const originales = { execFileSync: cp.execFileSync, spawnSync: cp.spawnSync };
  const visto = { mayor: 0 };
  for (const k of Object.keys(originales)) {
    cp[k] = function (file, args, ...rest) {
      if (file === 'git' && Array.isArray(args) && args.includes('--')) {
        const letras = args.slice(args.indexOf('--') + 1).reduce((n, a) => n + String(a).length + 1, 0);
        visto.mayor = Math.max(visto.mayor, letras);
      }
      return originales[k].call(this, file, args, ...rest);
    };
  }
  t.after(() => Object.assign(cp, originales));
  return visto;
}

// 🔴 Falla con: la constancia del guardado y la comparación con el sello que le pasan a git todas las rutas sin seguimiento
// en una llamada: 300 rutas largas pasan las 24 mil letras (en Windows, con más, git ni arranca).
test('ConstanciasDelCarril_MuchosSinSeguir_RutasPorTandas_MismoContenido (T-2368)', (t) => {
  const d = repoConOrigin(t);
  const h = home(t);
  escribir(d, 'src/a.js', '// el arreglo\n');
  const largo = 'x'.repeat(90);
  const generados = Array.from({ length: 300 }, (_, i) => `generado/${largo}${i}.json`);
  for (const g of generados) escribir(d, g, `{"n":"${g}"}\n`);
  carril(h, d, { allowedFiles: [path.join(d, 'src', 'a.js')] });
  const adhoc = leerCarril(h);
  const m = base().medirLoPropio(adhoc);
  assert.strictEqual(m.fallas.length, 0, JSON.stringify(m.fallas));
  const visto = letrasPorLlamada(t);
  const dir = tmp(t, 'guardados-');
  assert.deepStrictEqual(base().anotarGuardadoDelCarril({ adhoc, medida: m, repo: d, dir }), { anotado: true });
  const { sello } = base().constanciaDelCarril(adhoc, m);
  assert.deepStrictEqual(base().loQueVenceDesdeElSello(sello, adhoc, m), { distintos: [], choques: [] });
  assert.ok(visto.mayor <= 24000, `ninguna llamada pasa las 24 mil letras de rutas: ${visto.mayor}`);
  // y lo anotado es lo de siempre: cada generado, fuera del índice, con el contenido que tiene en el disco
  const archivos = JSON.parse(fs.readFileSync(path.join(dir, 'carril-guardados.jsonl'), 'utf8').trim()).archivos;
  for (const g of [generados[0], generados[299]]) {
    assert.deepStrictEqual(archivos[g], { indice: null, disco: sh(d, 'hash-object', '--', g) }, g);
  }
  assert.strictEqual(generados.filter((g) => archivos[g]).length, 300, 'los 300');
});
