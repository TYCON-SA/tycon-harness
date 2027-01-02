'use strict';
/**
 * signature-sources-card.test.js — lo que muestra el cuadro de una firma sale de lo que se firma (historia 10.35).
 *
 * Tres fallas del mismo cuadro (scripts/lib/signature-sources.js), con su causa común en cómo se buscaba lo que se muestra:
 *
 * - T-1769: el cuadro de aprobar un plan salió con «no encuentro el plan escrito» aunque el plan estaba, y el click del
 *   dueño no sirvió. La carpeta de la ejecución se buscaba calculando primero la clave de la historia, que recorre todas
 *   las historias del repo; con la máquina cargada ese recorrido no terminó a tiempo, la clave salió vacía y la carpeta
 *   también, sin decir por qué. Ahora la carpeta que dice el marcador se usa sin la clave
 *   (skills/tycon-pipeline/scripts/lib/run-dir.js), lo que no se pudo calcular trae su motivo y se reintenta una vez, y
 *   un cuadro de plan sin el plan no se arma: aprobar sin ver qué hace el plan no sirve.
 * - T-1771: armar un cuadro recorría todas las historias dos veces (una para buscar el plan, otra para la línea de la
 *   revisión). Ahora, dentro de un mismo cuadro, el recorrido se hace una sola vez
 *   (skills/tycon-pipeline/scripts/lib/evidence-key.js `conUnRecorrido`); fuera de un cuadro, cada pregunta recorre de
 *   nuevo, para que una historia recién creada cuente. Se cuentan los recorridos, no el tiempo.
 * - T-1880: el cuadro de la constancia de un cambio de control, armada después de que el pedido entró a main, mostró la
 *   explicación de otro pedido: se tomaba el commit más nuevo con «Cambia-control:» entre la base y la punta, aunque
 *   viniera de un merge que no toca lo que se firma. Ahora los commits que trajo un merge que no cambia ninguno de los
 *   archivos firmados no explican nada.
 *
 * Repos de juguete con git de verdad. Sin red.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const discovery = require(path.join(LIB, 'story-discovery.js'));
const evidenceKey = require(path.join(LIB, 'evidence-key.js'));
const runDir = require(path.join(LIB, 'run-dir.js'));
const fuentes = require(path.join(ROOT, 'scripts', 'lib', 'signature-sources.js'));

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'firma-cuadro-'))); dirs.push(d); return d; };

const ENV = (() => {
  const e = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(GIT_|TYCON_)/.test(k)) e[k] = v;
  return { ...e, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Persona B', GIT_AUTHOR_EMAIL: 'b@example.com',
    GIT_COMMITTER_NAME: 'Persona B', GIT_COMMITTER_EMAIL: 'b@example.com' };
})();
let reloj = Date.parse('2026-10-01T10:00:00Z');
function git(dir, args) {
  // cada commit un minuto después del anterior: «el más nuevo» es el último que se escribió
  reloj += 60000;
  const fecha = new Date(reloj).toISOString();
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', dir, ...args], { encoding: 'utf8', env: { ...ENV, GIT_AUTHOR_DATE: fecha, GIT_COMMITTER_DATE: fecha } });
  assert.strictEqual(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/** Cuenta los recorridos de historias que hace `fn` (las llamadas al descubridor). */
function contarRecorridos(fn, { parcial = false } = {}) {
  const original = discovery.discoverStories;
  let n = 0;
  discovery.discoverStories = (...a) => {
    n++;
    const r = original(...a);
    return parcial ? { ...r, partial: true } : r;
  };
  try { return { valor: fn(), recorridos: n }; } finally { discovery.discoverStories = original; }
}

/** Un repo de historias con la historia 3.1, su carpeta de ejecución y (si `conPlan`) su plan escrito. */
function repoConCorrida({ conPlan = true } = {}) {
  const repo = tmp();
  git(repo, ['init', '--quiet', '-b', 'main']);
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  const story = path.join(repo, 'specs', 'story-3.1-algo.md');
  fs.writeFileSync(story, '---\nstory: 3.1\ntitle: Algo\nstatus: in-progress\n---\n# Story 3.1\n');
  fs.writeFileSync(path.join(repo, 'specs', 'story-3.2-otra.md'), '---\nstory: 3.2\ntitle: Otra\nstatus: backlog\n---\n# Story 3.2\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '--quiet', '-m', 'historias']);
  const run = path.join(repo, '.advisors', 'pipeline-runs', '3.1-20261221100000');
  fs.mkdirSync(run, { recursive: true });
  if (conPlan) fs.writeFileSync(path.join(run, 'step-02-bmad-plan.md'), '## Qué hace\n- arregla algo\n\n## Archivos\n- src/a.js\n');
  return { repo, story, run };
}
const marcador = ({ repo, story, run }, conCarpeta = true) => ({ storyId: '3.1', repoPath: repo, storyPath: story, ...(conCarpeta ? { runDir: run } : {}) });
const PALABRAS_DEL_PLAN = ['marker.js', 'complete-step', 'approve-plan', '--approved', 'sí'];

test('T-1771 CarpetaDelMarcador_SinRecorrerLasHistorias: con la carpeta en el marcador no se calcula la clave', () => {
  const c = repoConCorrida();
  const { valor, recorridos } = contarRecorridos(() => runDir.resolveRunDir(c.repo, '3.1', false, c.story, { marker: marcador(c) }));
  assert.strictEqual(valor, c.run);
  assert.strictEqual(recorridos, 0, 'la carpeta del marcador no necesita saber si el número se repite');
});

test('T-1769 CarpetaSinClave_DiceElMotivoYQueEsUnError: el recorrido que no termina no se confunde con «no hay carpeta»', () => {
  const c = repoConCorrida();
  const { valor } = contarRecorridos(() => runDir.resolveRunDirInfo(c.repo, '3.1', false, c.story, { marker: marcador(c, false) }), { parcial: true });
  assert.strictEqual(valor.dir, null);
  assert.strictEqual(valor.error, true);
  assert.match(valor.motivo, /no pude calcular la clave/);
  // sin ninguna carpeta, en cambio, no es un error: falta
  const vacio = tmp();
  git(vacio, ['init', '--quiet', '-b', 'main']);
  const falta = runDir.resolveRunDirInfo(vacio, '9.9', false, undefined, { marker: null });
  assert.deepStrictEqual([falta.dir, falta.error], [null, false]);
});

// 🔴 Falla con: armar el cuadro de un plan que no está escrito, y que el click se pierda (T-2851).
test('T-1769 CuadroDelPlan_ConElPlan_LoMuestraEntero; sin plan escrito no se arma; sin repo en el marcador lo dice', () => {
  const c = repoConCorrida();
  const con = fuentes.partesDe({ firma: 'plan-approval', palabras: PALABRAS_DEL_PLAN, marcador: marcador(c) });
  assert.ok(!con.error, con.error);
  assert.deepStrictEqual(con.queHace, ['arregla algo']);
  const sin = fuentes.partesDe({ firma: 'plan-approval', palabras: PALABRAS_DEL_PLAN, marcador: marcador(repoConCorrida({ conPlan: false })) });
  assert.match(sin.error || '', /el plan no está escrito, así que no armo el cuadro.*step-02-bmad-plan\.md/);
  // la historia sin ninguna carpeta de ejecución: dice cómo crearla
  const vacio = repoConCorrida({ conPlan: false });
  fs.rmSync(vacio.run, { recursive: true });
  const sinCarpeta = fuentes.partesDe({ firma: 'plan-approval', palabras: PALABRAS_DEL_PLAN, marcador: marcador(vacio, false) });
  assert.match(sinCarpeta.error || '', /el plan no está escrito.*pipeline\.js run-dir --create/);
  // un marcador que no dice su repo no dice dónde iba el plan: no se sabe si falta, y el cuadro lo dice, como siempre
  const sinRepo = fuentes.partesDe({ firma: 'plan-approval', palabras: PALABRAS_DEL_PLAN, marcador: { storyId: '3.1' } });
  assert.ok(!sinRepo.error, sinRepo.error);
  assert.match(sinRepo.queHace[0], /no encuentro el plan escrito \(la sesión no tiene una ejecución con carpeta\)/);
});

test('T-1769 CuadroDelPlan_CarpetaQueNoSeCalcula_NoSeArmaYReintentaUnaVez', () => {
  const c = repoConCorrida();
  const { valor, recorridos } = contarRecorridos(() => fuentes.partesDe({ firma: 'plan-approval', palabras: PALABRAS_DEL_PLAN, marcador: marcador(c, false) }), { parcial: true });
  assert.match(valor.error || '', /no pude ubicar la carpeta de la ejecución/);
  assert.match(valor.error, /no pude calcular la clave/);
  assert.strictEqual(recorridos, 2, 'un error al calcular la carpeta se reintenta una vez, y sólo una');
});

test('T-1771 UnCuadro_UnRecorrido: dentro de un cuadro las historias se recorren una vez; fuera, cada vez', () => {
  const c = repoConCorrida();
  const dentro = contarRecorridos(() => evidenceKey.conUnRecorrido(() => [evidenceKey.evidenceKey(c.story).key, evidenceKey.evidenceKey(c.story).key]));
  assert.deepStrictEqual(dentro.valor, ['3.1', '3.1']);
  assert.strictEqual(dentro.recorridos, 1);
  const fuera = contarRecorridos(() => [evidenceKey.evidenceKey(c.story).key, evidenceKey.evidenceKey(c.story).key]);
  assert.strictEqual(fuera.recorridos, 2, 'fuera de un cuadro una historia recién creada tiene que contar');
  // un recorrido que no terminó no se recuerda: el siguiente lo intenta de nuevo
  const parcial = contarRecorridos(() => evidenceKey.conUnRecorrido(() => [evidenceKey.keyInfoOr(c.story, '3.1'), evidenceKey.keyInfoOr(c.story, '3.1')]), { parcial: true });
  assert.strictEqual(parcial.recorridos, 2);
});

test('T-1771 CuadroDelPlanSinCarpetaEnElMarcador_UnSoloRecorrido: buscar el plan y la línea de la revisión comparten el recorrido', () => {
  const c = repoConCorrida();
  const estado = tmp();
  const { valor, recorridos } = contarRecorridos(() => fuentes.partesDe({ firma: 'plan-approval', palabras: PALABRAS_DEL_PLAN, marcador: marcador(c, false), estado, destino: 'sesion-a' }));
  assert.ok(!valor.error, valor.error);
  assert.deepStrictEqual(valor.queHace, ['arregla algo']);
  assert.strictEqual(recorridos, 1);
});

/**
 * main con dos pedidos mezclados: `ajeno` (cambia otro.txt, explica «lo ajeno») y `propio` (cambia control.txt, explica
 * «lo propio»). `ajenoDespues`: el ajeno se escribe después del propio, así su commit es el más nuevo.
 */
function mainConDosPedidos() {
  const dir = tmp();
  git(dir, ['init', '--quiet', '-b', 'main']);
  fs.writeFileSync(path.join(dir, 'control.txt'), 'uno\n');
  fs.writeFileSync(path.join(dir, 'otro.txt'), 'uno\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'base']);
  const base = git(dir, ['rev-parse', 'HEAD']);
  git(dir, ['checkout', '--quiet', '-b', 'propio']);
  fs.writeFileSync(path.join(dir, 'control.txt'), 'dos\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'cambia el control']);
  git(dir, ['commit', '--quiet', '--allow-empty', '-m', 'explica\n\nCambia-control: lo propio\nPor-que: porque sí\nRiesgo: bajo']);
  git(dir, ['checkout', '--quiet', 'main']);
  git(dir, ['checkout', '--quiet', '-b', 'ajeno']);
  fs.writeFileSync(path.join(dir, 'otro.txt'), 'dos\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'otro arreglo\n\nCambia-control: lo ajeno\nPor-que: otro motivo\nRiesgo: bajo']);
  git(dir, ['checkout', '--quiet', 'main']);
  // el ajeno entra primero y el propio después, como el #3105 y el #3104
  git(dir, ['merge', '--quiet', '--no-ff', '-m', 'Merge pull request #2 ajeno', 'ajeno']);
  git(dir, ['merge', '--quiet', '--no-ff', '-m', 'Merge pull request #1 propio', 'propio']);
  return { dir, base, punta: git(dir, ['rev-parse', 'HEAD']) };
}

test('T-1880 ConstanciaDespuesDelMerge_ExplicaSuPedido: los commits de un merge que no toca lo firmado no explican', () => {
  const { dir, base, punta } = mainConDosPedidos();
  const e = fuentes.explicacionDe(dir, { rango: [base, punta], rutas: ['control.txt'] });
  assert.strictEqual(e.cambia, 'lo propio');
  assert.ok(!e.vueltas.some((v) => v.cambia.includes('lo ajeno')), 'la explicación del otro pedido no es una vuelta de éste');
});

test('T-1880 CuadroDeLaConstancia_ConBaseVieja_MuestraLaExplicacionDelCambioFirmado', () => {
  const { dir, base } = mainConDosPedidos();
  const blob = git(dir, ['rev-parse', 'HEAD:control.txt']);
  const palabras = ['run-base-controls.sh', 'approve', '--root', dir, '--base', base, '--entries', JSON.stringify([{ path: 'control.txt', blob }])];
  const p = fuentes.partesDe({ firma: 'control-change', palabras, cwd: dir });
  assert.ok(p && !p.error, p && p.error);
  assert.strictEqual(p.explica.cambia, 'lo propio');
});

test('T-1880 RamaQueTrajoMain_ExplicaSoloLoSuyo: lo que trajo main al mezclarlo no es parte del pedido', () => {
  const dir = tmp();
  git(dir, ['init', '--quiet', '-b', 'main']);
  fs.writeFileSync(path.join(dir, 'control.txt'), 'uno\n');
  fs.writeFileSync(path.join(dir, 'otro.txt'), 'uno\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'base']);
  const base = git(dir, ['rev-parse', 'HEAD']);
  git(dir, ['checkout', '--quiet', '-b', 'propio']);
  fs.writeFileSync(path.join(dir, 'control.txt'), 'dos\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'cambia el control\n\nCambia-control: lo propio\nPor-que: porque sí\nRiesgo: bajo']);
  git(dir, ['checkout', '--quiet', 'main']);
  fs.writeFileSync(path.join(dir, 'otro.txt'), 'dos\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'otro pedido\n\nCambia-control: lo ajeno\nPor-que: otro\nRiesgo: bajo']);
  git(dir, ['checkout', '--quiet', 'propio']);
  git(dir, ['merge', '--quiet', '--no-ff', '-m', 'trae main', 'main']);
  const e = fuentes.explicacionDe(dir, { rango: [base, git(dir, ['rev-parse', 'HEAD'])], rutas: ['control.txt'] });
  assert.strictEqual(e.cambia, 'lo propio');
  // sin las rutas, la lectura de siempre (la usa la revisión, que no firma): cuenta todo
  const todo = fuentes.explicacionDe(dir, { rango: [base, git(dir, ['rev-parse', 'HEAD'])] });
  assert.strictEqual(todo.cambia, 'lo ajeno');
});

test('T-1880 OtraRamaQueTrajoMain_NoRescataLoAjeno: un merge que trae main a otra rama no vuelve propio al pedido ajeno', () => {
  const { dir, base } = mainConDosPedidos();
  // una rama Z, salida antes de los dos, mezcla main (que ya trae el ajeno y el propio) y después entra a main
  git(dir, ['checkout', '--quiet', '-b', 'z', base]);
  fs.writeFileSync(path.join(dir, 'z.txt'), 'z\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'algo de z']);
  git(dir, ['merge', '--quiet', '--no-ff', '-m', 'trae main', 'main']);
  git(dir, ['checkout', '--quiet', 'main']);
  git(dir, ['merge', '--quiet', '--no-ff', '-m', 'Merge pull request #3 z', 'z']);
  const e = fuentes.explicacionDe(dir, { rango: [base, git(dir, ['rev-parse', 'HEAD'])], rutas: ['control.txt'] });
  assert.strictEqual(e.cambia, 'lo propio');
  assert.ok(!e.vueltas.some((v) => v.cambia.includes('lo ajeno')));
});

test('T-1880 RamaPropiaMezclada_SuExplicacionQueda: una rama del pedido sin compartir no es otro pedido, antes y después de main', () => {
  const dir = tmp();
  git(dir, ['init', '--quiet', '-b', 'main']);
  fs.writeFileSync(path.join(dir, 'control.txt'), 'uno\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'base']);
  const base = git(dir, ['rev-parse', 'HEAD']);
  git(dir, ['checkout', '--quiet', '-b', 'propio']);
  fs.writeFileSync(path.join(dir, 'control.txt'), 'dos\n');
  git(dir, ['add', '-A']);
  git(dir, ['commit', '--quiet', '-m', 'cambia el control']);
  // la explicación vive en otra rama del mismo pedido, que no toca el control, y se mezcla en la del pedido
  git(dir, ['checkout', '--quiet', '-b', 'propio-b', base]);
  git(dir, ['commit', '--quiet', '--allow-empty', '-m', 'explica\n\nCambia-control: lo propio\nPor-que: porque sí\nRiesgo: bajo']);
  git(dir, ['checkout', '--quiet', 'propio']);
  git(dir, ['merge', '--quiet', '--no-ff', '-m', 'junta propio-b', 'propio-b']);
  git(dir, ['branch', '--quiet', '-D', 'propio-b']);
  const antes = fuentes.explicacionDe(dir, { rango: [base, git(dir, ['rev-parse', 'HEAD'])], rutas: ['control.txt'] });
  assert.strictEqual(antes.cambia, 'lo propio');
  // ya en main: lo que trajo el merge que cambia el control es del pedido, aunque ahora esté en una rama compartida
  git(dir, ['checkout', '--quiet', 'main']);
  git(dir, ['merge', '--quiet', '--no-ff', '-m', 'Merge pull request #1 propio', 'propio']);
  const despues = fuentes.explicacionDe(dir, { rango: [base, git(dir, ['rev-parse', 'HEAD'])], rutas: ['control.txt'] });
  assert.strictEqual(despues.cambia, 'lo propio');
});
