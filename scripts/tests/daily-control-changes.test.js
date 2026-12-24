'use strict';
/**
 * daily-control-changes.test.js — el parte del día: los controles que entraron a main (scripts/metrics/daily-control-changes.js).
 *
 * Cada prueba arma su propia carpeta de estado y su propio repo con merges de pedidos, y se los pasa al guion con `home`.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const GUION = path.join(__dirname, '..', 'metrics', 'daily-control-changes.js');
const dc = require(GUION);
const { emptyGitConfig } = require('./lib/empty-git-config.js');
const { stateDir } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

const SES_A = 'aaaaaaaa-1111-4111-8111-111111111111';

const jsonl = (filas) => filas.map((f) => (typeof f === 'string' ? f : JSON.stringify(f))).join('\n') + '\n';

function casaNueva(t) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-control-changes-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const estado = stateDir(casa);
  fs.mkdirSync(estado, { recursive: true });
  return { casa, estado };
}

function escribir(dir, nombre, texto) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, nombre), texto);
}

/** Un repo con main y los pedidos que se le pidan, mergeados con el mensaje dado y a la hora dada. */
function repoNuevo(t, casa, nombre = 'acme-app') {
  const repo = path.join(casa, 'repos', nombre);
  fs.mkdirSync(repo, { recursive: true });
  const env = { ...process.env, GIT_AUTHOR_NAME: 'Dev A', GIT_AUTHOR_EMAIL: 'dev-a@example.com', GIT_COMMITTER_NAME: 'Dev A', GIT_COMMITTER_EMAIL: 'dev-a@example.com', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: emptyGitConfig() };
  const git = (args, cuando) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', `core.excludesFile=${emptyGitConfig()}`, '-c', 'gc.auto=0', '-C', repo, ...args], { encoding: 'utf8', env: cuando ? { ...env, GIT_AUTHOR_DATE: cuando, GIT_COMMITTER_DATE: cuando } : env }).trim();
  git(['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(repo, 'leeme.txt'), 'hola\n');
  git(['add', '.']);
  git(['commit', '-q', '-m', 'inicio'], '2026-11-01T09:00:00Z');
  return {
    repo,
    git,
    /** Una rama con un commit (y los archivos dados) mergeada a main con `mensaje`. Devuelve el sha del merge. */
    pedido({ rama, mensaje, inicio, entra, archivos = {} }) {
      git(['checkout', '-q', '-b', rama, 'main']);
      const cuerpo = Object.keys(archivos).length ? archivos : { [`${rama.replace(/\W/g, '-')}.txt`]: rama };
      for (const [ruta, texto] of Object.entries(cuerpo)) escribir(path.dirname(path.join(repo, ruta)), path.basename(ruta), texto);
      git(['add', '.']);
      git(['commit', '-q', '-m', `trabajo de ${rama}`], inicio);
      git(['checkout', '-q', 'main']);
      git(['merge', '-q', '--no-ff', rama, '-m', mensaje], entra);
      return git(['rev-parse', 'HEAD']);
    },
  };
}

const INVENTARIO = 'scripts/ci/controls-from-base.json';
const inventario = (...guiones) => JSON.stringify({ controls: guiones.map((script) => ({ id: script, script, rules: [] })) });

/** Un repo con dos controles en su inventario, ya en main antes del período. */
function repoConControles(t, casa) {
  const r = repoNuevo(t, casa);
  r.pedido({ rama: 'wt/base', mensaje: 'Merge pull request #1 from acme-org/wt/base', inicio: '2026-11-02T08:00:00Z', entra: '2026-11-02T09:00:00Z',
    archivos: { [INVENTARIO]: inventario('scripts/freno-a.js', 'scripts/freno-b.js'), 'scripts/freno-a.js': "require('./pieza.js');\n", 'scripts/pieza.js': '// uno\n', 'scripts/freno-b.js': '// uno\n' } });
  return r;
}
const constancia = (reglas) => JSON.stringify({ hash: 'x', by: 'dueño', rules: reglas });
const blobDe = (r, sha, ruta) => r.git(['rev-parse', `${sha}:${ruta}`]);

// 🔴 Falla con: un control cambiado sin constancia que sale firmado o no sale; una pieza que el control carga y no se cuenta;
//    o un archivo cualquiera contado como control.
test('ControlesDelDia_ElParteSeparaLosControlesConYSinConstancia', (t) => {
  const { casa } = casaNueva(t);
  const r = repoConControles(t, casa);
  const firmado = r.pedido({ rama: 'wt/firmado', mensaje: 'Merge pull request #2 from acme-org/wt/firmado', inicio: '2026-11-09T08:00:00Z', entra: '2026-11-09T09:00:00Z', archivos: { 'scripts/freno-b.js': '// dos\n' } });
  r.pedido({ rama: 'wt/constancia', mensaje: 'Merge pull request #3 from acme-org/wt/constancia', inicio: '2026-11-09T10:00:00Z', entra: '2026-11-09T11:00:00Z',
    archivos: { '.github/control-changes/x.json': constancia([{ path: 'scripts/freno-b.js', blob: blobDe(r, firmado, 'scripts/freno-b.js') }]) } });
  r.pedido({ rama: 'wt/pieza', mensaje: 'Merge pull request #4 from acme-org/wt/pieza', inicio: '2026-11-09T12:00:00Z', entra: '2026-11-09T13:00:00Z', archivos: { 'scripts/pieza.js': '// dos\n' } });
  r.pedido({ rama: 'wt/nota', mensaje: 'Merge pull request #5 from acme-org/wt/nota', inicio: '2026-11-09T14:00:00Z', entra: '2026-11-09T15:00:00Z', archivos: { 'notas.md': 'hola\n' } });
  const m = dc.parte({ repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09' });
  assert.deepStrictEqual(m.entradas.map((e) => [e.numero, e.con_constancia, e.sin_constancia, e.solo_constancia]), [
    [2, ['scripts/freno-b.js'], [], false],
    [3, [], [], true],
    [4, [], ['scripts/pieza.js'], false],
    [5, [], [], false],
  ]);
  const texto = dc.textoDelParte(m);
  assert.match(texto, /Entradas a main: 4\. Traen sólo constancias: 1\./);
  assert.match(texto, /Cambian un control: 2\. Con algo sin constancia: 1\./);
  assert.ok(texto.indexOf('| #4 |') < texto.indexOf('| #2 |'), 'lo que no tiene constancia va primero');
  assert.ok(!texto.includes('| #5 |'));
});

// 🔴 Falla con: un renglón sumado a una lista que no se nombra, uno que ya estaba o un valor que cambió dichos como sumados,
//    o una lista que no se lee dicha como «0 suma(s)».
test('ControlesDelDia_ElParteDiceQueRenglonSeSumoAQueLista', (t) => {
  const { casa } = casaNueva(t);
  const r = repoConControles(t, casa);
  const lista = 'scripts/excepciones.json';
  const inv = JSON.stringify({ controls: [{ id: 'a', script: 'scripts/freno-a.js', rules: [lista] }] });
  r.pedido({ rama: 'wt/lista', mensaje: 'Merge pull request #2 from acme-org/wt/lista', inicio: '2026-11-08T08:00:00Z', entra: '2026-11-08T09:00:00Z',
    archivos: { [INVENTARIO]: inv, [lista]: JSON.stringify({ tope: 3, libres: { rutas: ['a.js', { b: 1, a: 2 }] } }) } });
  r.pedido({ rama: 'wt/suma', mensaje: 'Merge pull request #3 from acme-org/wt/suma', inicio: '2026-11-09T08:00:00Z', entra: '2026-11-09T09:00:00Z',
    archivos: { [lista]: JSON.stringify({ tope: 4, libres: { rutas: [{ a: 2, b: 1 }, 'a.js', 'nuevo.js'] }, extra: true }) } });
  r.pedido({ rama: 'wt/rota', mensaje: 'Merge pull request #4 from acme-org/wt/rota', inicio: '2026-11-09T10:00:00Z', entra: '2026-11-09T11:00:00Z', archivos: { [lista]: '{ rota' } });
  const p = { repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09' };
  const m = dc.parte(p);
  assert.deepStrictEqual(m.entradas.map((e) => e.sumas), [
    [{ ruta: lista, renglones: ['libres.rutas: "nuevo.js"', 'extra: true'] }],
    [{ ruta: lista, renglones: null }],
  ]);
  const texto = dc.textoDelParte(m);
  assert.match(texto, /#3 · acme-app · scripts\/excepciones\.json \(sin constancia\): 2 suma\(s\)\n\n {4}\+ libres\.rutas: "nuevo\.js"/);
  assert.match(texto, /#4 · acme-app · scripts\/excepciones\.json \(sin constancia\): no medido/);
  assert.strictEqual(dc.parte({ ...p, renglones: false }).entradas[0].sumas, undefined);
});

/** Un caso del banco y un conector, para que las formas se puedan medir. */
const CASO = 'scripts/controls-bench/cases/a.json';
const CONECTOR = { 'integrations/lab/integration.json': JSON.stringify({ kind: 'platform', ciFiles: { workflows: ['ci/**'], publish: ['ci/publicar.yml'] } }) };

// 🔴 Falla con: una forma calculada sin el detector de la lista, o con los casos del banco de otra punta; una entrada que toca
//    una forma sin cambiar un control y no aparece; o un «ninguna» donde faltan los casos o los conectores.
test('ControlesDelDia_ElParteDiceQueFormaTocaCadaEntrada', (t) => {
  const { casa } = casaNueva(t);
  const r = repoConControles(t, casa);
  const p = { repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09' };
  r.pedido({ rama: 'wt/antes', mensaje: 'Merge pull request #2 from acme-org/wt/antes', inicio: '2026-11-09T07:00:00Z', entra: '2026-11-09T07:30:00Z', archivos: { 'scripts/freno-a.js': '// dos\n' } });
  // todavía sin conectores ni casos: no medido, con su motivo, nunca «ninguna»
  const sinNada = dc.parte(p);
  assert.deepStrictEqual([sinNada.entradas[0].formas, /conectores/.test(sinNada.entradas[0].motivo)], [null, true]);
  assert.match(dc.textoDelParte(sinNada), /Tocan una forma que firma el dueño: no medido\./);
  assert.match(dc.textoDelParte(sinNada), /\| #2 \| acme-app \| [^|]+ \| no medido \|[\s\S]*- no medido en acme-app: .*conectores/);

  r.pedido({ rama: 'wt/caso', mensaje: 'Merge pull request #3 from acme-org/wt/caso', inicio: '2026-11-09T08:00:00Z', entra: '2026-11-09T08:30:00Z', archivos: { ...CONECTOR, [CASO]: '{"usa":"freno-a.js"}' } });
  r.pedido({ rama: 'wt/con-caso', mensaje: 'Merge pull request #4 from acme-org/wt/con-caso', inicio: '2026-11-09T09:00:00Z', entra: '2026-11-09T09:30:00Z', archivos: { 'scripts/freno-a.js': '// tres\n' } });
  r.pedido({ rama: 'wt/sin-caso', mensaje: 'Merge pull request #5 from acme-org/wt/sin-caso', inicio: '2026-11-09T10:00:00Z', entra: '2026-11-09T10:30:00Z', archivos: { 'scripts/freno-b.js': '// dos\n' } });
  // el caso llega después: la entrada #5 se mide con los casos que había en ella
  r.pedido({ rama: 'wt/banco', mensaje: 'Merge pull request #6 from acme-org/wt/banco', inicio: '2026-11-09T11:00:00Z', entra: '2026-11-09T11:30:00Z', archivos: { [CASO]: '{"usa":["freno-a.js","freno-b.js"]}' } });
  r.pedido({ rama: 'wt/publicar', mensaje: 'Merge pull request #7 from acme-org/wt/publicar', inicio: '2026-11-09T12:00:00Z', entra: '2026-11-09T12:30:00Z', archivos: { 'ci/publicar.yml': 'permissions:\n' } });
  const m = dc.parte(p);
  assert.deepStrictEqual(m.entradas.map((e) => [e.numero, e.formas]), [[2, null], [3, []], [4, []], [5, [8]], [6, [4]], [7, [6, 'publish']]]);
  assert.match(m.entradas[0].motivo, /casos del banco/);
  const texto = dc.textoDelParte(m);
  assert.match(texto, /Tocan una forma que firma el dueño: 3\. Sin medir: 1\./);
  assert.match(texto, /\| #4 \| acme-app \| [^|]+ \| — \|/);
  assert.match(texto, /\| #6 \| acme-app \| [^|]+ \| 4 \| — \| — \| — \|/, 'toca una forma sin cambiar un control: sale igual');
  assert.match(texto, /\| #7 \| acme-app \| [^|]+ \| 6, publicar \|/);
  assert.ok(!texto.includes('| #3 |'), 'un caso nuevo no toca ninguna forma');
  // el texto de cada forma sale de la lista
  const { leerLista } = require(path.join(__dirname, '..', 'lib', 'signature-forms.js'));
  for (const f of leerLista().forms) assert.strictEqual(texto.includes(`- ${f.id}: ${f.text}.`), [4, 6, 8].includes(f.id), `forma ${f.id}`);
  assert.strictEqual(dc.parte({ ...p, renglones: false }).entradas[1].formas, undefined, 'la línea de la noche no las mide');
});

// 🔴 Falla con: un control nuevo dicho «ninguna forma» porque el disco es de antes de la entrada; una clase de archivos de la CI
//    que ningún conector declara y no se avisa; o una entrada sin medir, sin controles, que no dice su motivo.
test('ControlesDelDia_ElParteNoDiceNingunaFormaSinPoderMedirla', (t) => {
  const { casa } = casaNueva(t);
  const r = repoConControles(t, casa);
  const p = { repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09' };
  const una = () => dc.parte(p).entradas.at(-1);
  r.pedido({ rama: 'wt/caso', mensaje: 'Merge pull request #2 from acme-org/wt/caso', inicio: '2026-11-08T08:00:00Z', entra: '2026-11-08T08:30:00Z', archivos: { ...CONECTOR, [CASO]: '{}' } });
  const viejo = r.git(['rev-parse', 'HEAD']);
  r.pedido({ rama: 'wt/nuevo', mensaje: 'Merge pull request #3 from acme-org/wt/nuevo', inicio: '2026-11-09T08:00:00Z', entra: '2026-11-09T08:30:00Z',
    archivos: { 'scripts/freno-c.js': '// uno\n', [INVENTARIO]: inventario('scripts/freno-a.js', 'scripts/freno-b.js', 'scripts/freno-c.js') } });
  assert.ok(una().formas.includes(8), 'un control nuevo sin caso toca la forma 8');
  r.git(['checkout', '-q', '--detach', viejo]);
  assert.strictEqual(una().formas, null);
  assert.match(una().motivo, /de antes de la entrada/);
  r.git(['checkout', '-q', 'main']);
  // un conector que no declara una clase que la lista usa
  r.pedido({ rama: 'wt/medio', mensaje: 'Merge pull request #4 from acme-org/wt/medio', inicio: '2026-11-09T09:00:00Z', entra: '2026-11-09T09:30:00Z',
    archivos: { 'integrations/lab/integration.json': JSON.stringify({ kind: 'platform', ciFiles: { workflows: [], publish: ['ci/publicar.yml'] } }) } });
  assert.deepStrictEqual([una().formas, una().motivo], [null, 'los conectores del repo no dicen cuáles son los archivos de la CI (workflows)']);
  // la #4 no cambia un control, y el motivo sale igual
  const sola = dc.parte(p);
  sola.entradas = sola.entradas.filter((e) => e.numero === 4);
  assert.match(dc.textoDelParte(sola), /- no medido en acme-app: los conectores/);
});

// 🔴 Falla con: un control borrado junto con su renglón del inventario que no aparece en el parte, porque la lista de hoy ya
//    no lo nombra; o un commit directo a main callado.
test('ControlesDelDia_ElParteMuestraElControlBorradoYElCommitDirecto', (t) => {
  const { casa } = casaNueva(t);
  const r = repoConControles(t, casa);
  r.git(['checkout', '-q', 'main']);
  fs.rmSync(path.join(r.repo, 'scripts', 'freno-b.js'));
  escribir(path.join(r.repo, 'scripts', 'ci'), 'controls-from-base.json', inventario('scripts/freno-a.js'));
  r.git(['add', '-A']);
  r.git(['commit', '-q', '-m', 'saca el freno b'], '2026-11-09T09:00:00Z');
  const m = dc.parte({ repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09' });
  assert.strictEqual(m.entradas.length, 1);
  assert.strictEqual(m.entradas[0].numero, null);
  assert.deepStrictEqual(m.entradas[0].borrados, ['scripts/freno-b.js']);
  assert.ok(m.entradas[0].sin_constancia.includes('scripts/freno-b.js'), 'un borrado sin firma cuenta como sin constancia');
  // con la constancia de un borrado (que lo nombra «borrado»), deja de contar como sin firma y se sigue viendo
  r.pedido({ rama: 'wt/firma', mensaje: 'Merge pull request #7 from acme-org/wt/firma', inicio: '2026-11-10T08:00:00Z', entra: '2026-11-10T09:00:00Z',
    archivos: { '.github/control-changes/b.json': constancia([{ path: 'scripts/freno-b.js', blob: 'borrado' }]) } });
  const [e] = dc.parte({ repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09' }).entradas;
  assert.deepStrictEqual([e.con_constancia, e.borrados], [['scripts/freno-b.js'], ['scripts/freno-b.js']]);
  assert.match(dc.textoDelParte(m), /\(sin pedido\) \| acme-app \| saca el freno b \|/);
});

// 🔴 Falla con: un pedido firmado que sale «sin constancia» porque su archivo se juntó con otro cambio de main al entrar.
test('ControlesDelDia_LoFirmadoEsLaPuntaDelPedido', (t) => {
  const { casa } = casaNueva(t);
  const r = repoConControles(t, casa);
  const cuerpo = (a, z) => `// ${a}\n${'// x\n'.repeat(12)}// ${z}\n`;
  r.pedido({ rama: 'wt/largo', mensaje: 'Merge pull request #2 from acme-org/wt/largo', inicio: '2026-11-03T08:00:00Z', entra: '2026-11-03T09:00:00Z', archivos: { 'scripts/freno-b.js': cuerpo('uno', 'uno') } });
  r.git(['checkout', '-q', '-b', 'wt/firmado', 'main']);
  fs.writeFileSync(path.join(r.repo, 'scripts', 'freno-b.js'), cuerpo('dos', 'uno'));
  const blob = r.git(['hash-object', 'scripts/freno-b.js']);
  escribir(path.join(r.repo, '.github', 'control-changes'), 'x.json', constancia([{ path: 'scripts/freno-b.js', blob }]));
  r.git(['add', '.']);
  r.git(['commit', '-q', '-m', 'cambio firmado'], '2026-11-04T08:00:00Z');
  r.pedido({ rama: 'wt/otro', mensaje: 'Merge pull request #3 from acme-org/wt/otro', inicio: '2026-11-04T09:00:00Z', entra: '2026-11-04T10:00:00Z', archivos: { 'scripts/freno-b.js': cuerpo('uno', 'dos') } });
  r.git(['merge', '-q', '--no-ff', 'wt/firmado', '-m', 'Merge pull request #4 from acme-org/wt/firmado'], '2026-11-09T09:00:00Z');
  const [e] = dc.parte({ repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09' }).entradas;
  assert.notStrictEqual(blobDe(r, 'main', 'scripts/freno-b.js'), blob);
  assert.deepStrictEqual([e.con_constancia, e.sin_constancia], [['scripts/freno-b.js'], []]);
});

// 🔴 Falla con: los clicks mal contados por tipo, un «aprobado» escrito contado como click, o la semana del lunes que no
//    termina el domingo.
test('ControlesDelDia_ElParteDelLunesSumaLosClicksDeLaSemana', (t) => {
  const { casa, estado } = casaNueva(t);
  const r = repoConControles(t, casa);
  r.pedido({ rama: 'wt/a', mensaje: 'Merge pull request #2 from acme-org/wt/a', inicio: '2026-11-10T08:00:00Z', entra: '2026-11-10T09:00:00Z' });
  r.pedido({ rama: 'wt/b', mensaje: 'Merge pull request #3 from acme-org/wt/b', inicio: '2026-11-15T08:00:00Z', entra: '2026-11-15T09:00:00Z' });
  const click = (ts, firma, tipo = 'click') => ({ ts, tipo, sesion: SES_A, pregunta: `¿Firmo?${firma ? ` (firma ${firma} · código abc123)` : ''}`, respuesta: 'Sí' });
  escribir(path.join(estado, 'owner-approvals'), `${SES_A}.jsonl`, jsonl([
    click('2026-11-08T10:00:00Z', 'plan-approval'), click('2026-11-09T10:00:00Z', 'control-change'), click('2026-11-15T10:00:00Z', 'control-change'),
    click('2026-11-15T11:00:00Z', null), click('2026-11-15T12:00:00Z', 'plan-approval', 'mensaje'), click('2026-11-16T10:00:00Z', 'control-change')]));
  const lunes = dc.parseArgs(['--repo', r.repo], '2026-11-16');
  assert.deepStrictEqual([lunes.desde, lunes.hasta, lunes.semana], ['2026-11-15', '2026-11-15', { desde: '2026-11-09', hasta: '2026-11-15' }]);
  assert.strictEqual(dc.parseArgs(['--repo', r.repo], '2026-11-17').semana, undefined);
  const m = dc.parte({ repos: [r.repo], ...lunes, home: casa });
  assert.deepStrictEqual(m.clicks, { total: 2, por_tipo: { 'control-change': 1, 'sin tipo': 1 } });
  assert.deepStrictEqual([m.semana.clicks.total, m.semana.entradas, m.semana.clicks_por_entrada], [3, 2, 1.5]);
});

// 🔴 Falla con: un repo sin inventario, o una máquina sin registro de clicks, publicados como 0.
test('ControlesDelDia_ElParteNoDiceCeroDeLoQueNoMidio', (t) => {
  const { casa } = casaNueva(t);
  const r = repoNuevo(t, casa);
  const m = dc.parte({ repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09', semana: { desde: '2026-11-03', hasta: '2026-11-09' } });
  assert.strictEqual(m.clicks, null);
  assert.strictEqual(m.semana.clicks_por_entrada, null);
  const texto = dc.textoDelParte(m);
  assert.match(texto, /Entradas a main: no medido\./);
  assert.match(texto, /Clicks del dueño en esta máquina: no medido\./);
  assert.match(texto, /Repo sin medir: acme-app \(no tiene scripts\/ci\/controls-from-base\.json\)/);
  const cli = spawnSync(process.execPath, [GUION, '--repo', r.repo, '--home', casa, '--since', '2026-11-09', '--until', '2026-11-09', '--json'], { encoding: 'utf8' });
  assert.strictEqual(cli.status, 0, cli.stderr);
  assert.strictEqual(JSON.parse(cli.stdout).repos_sin_medir.length, 1);
});

// 🔴 Falla con: la línea del resumen que el resumen no reconoce, o la noche que le pide la historia al repo de operaciones
//    (saldría «?» cada mañana); el commit local de la noche contado como un cambio de main; un clon recortado que dice 0; o
//    un nombre de repo o de archivo en un mensaje que sale a un servicio de afuera.
test('ControlesDelDia_LaLineaDelParteEntraEnElResumenDeLaManana', (t) => {
  const { seccionExtra } = require(path.join(__dirname, '..', 'nightly', 'dependencies', 'daily-summary.js'));
  const { casa } = casaNueva(t);
  const r = repoConControles(t, casa);
  r.pedido({ rama: 'wt/a', mensaje: 'Merge pull request #2 from acme-org/wt/a', inicio: '2026-11-09T08:00:00Z', entra: '2026-11-09T09:00:00Z', archivos: { 'scripts/freno-b.js': '// dos\n' } });
  const linea = (repo, ...mas) => {
    const out = path.join(casa, 'linea.txt');
    const cli = spawnSync(process.execPath, [GUION, '--line', '--repo', repo, ...mas, '--home', casa, '--since', '2026-11-09', '--until', '2026-11-09', '--out', out], { encoding: 'utf8' });
    assert.strictEqual(cli.status, 0, cli.stderr);
    const texto = fs.readFileSync(out, 'utf8').trim();
    assert.strictEqual(seccionExtra(out, 1), texto, 'el resumen la toma tal cual');
    return texto;
  };
  assert.strictEqual(linea(r.repo), 'Controles que cambiaron en main (2026-11-09): 1 entrada(s) · con algo sin firmar 1 · con borrados 0');
  const corto = path.join(casa, 'repos', 'corto');
  execFileSync('git', ['clone', '-q', '--depth', '1', require('url').pathToFileURL(r.repo).href, corto]);
  assert.strictEqual(linea(corto), 'Controles que cambiaron en main: ?');
  // la noche (pipelines/operations/): origin pasa a ser otro repo, el del arnés queda como «harness» y HEAD es un commit local
  // con los datos. Trae la historia de «harness» sin los contenidos y mide el commit del arnés
  const deLaNoche = r.git(['rev-parse', 'main']);
  const enCorto = (...args) => execFileSync('git', ['-C', corto, '-c', 'user.name=Dev A', '-c', 'user.email=dev-a@example.com', ...args], { env: { ...process.env, GIT_COMMITTER_DATE: '2026-11-09T23:00:00Z' } });
  enCorto('remote', 'rename', 'origin', 'harness');
  enCorto('remote', 'add', 'origin', path.join(casa, 'operaciones'));
  fs.writeFileSync(path.join(corto, 'scripts', 'freno-a.js'), '// datos locales\n');
  enCorto('commit', '-q', '-am', 'datos de operaciones [local]');
  r.git(['config', 'uploadpack.allowFilter', 'true']);
  r.git(['config', 'uploadpack.allowAnySHA1InWant', 'true']);
  const paso = fs.readFileSync(path.join(__dirname, '..', '..', 'pipelines', 'operations', 'dependency-audit.yml'), 'utf8');
  const traer = /git (fetch .+? main)\b/.exec(paso);
  assert.ok(traer && /daily-control-changes\.js --line --repo \. --ref "\$\{HARNESS_COMMIT:-HEAD\}"/.test(paso), 'el paso trae la historia y mide el commit del arnés');
  enCorto(...traer[1].split(' '));
  assert.strictEqual(linea(corto, '--ref', deLaNoche), linea(r.repo));
  const mala = path.join(casa, 'mala.txt');
  fs.writeFileSync(mala, 'Controles que cambiaron en main: acme-secreto 3\n');
  assert.strictEqual(seccionExtra(mala, 1), 'Controles que cambiaron en main: ?');
  for (const malos of [['--line', '--json'], ['--since', '2026-11-09'], ['--controls']]) assert.throws(() => dc.parseArgs([...malos, '--repo', r.repo]));
});

// 🔴 Falla con: un camino corto del arnés abierto o ampliado sin aviso al dueño que no sale en el parte, uno de otro día que
//    sale, otro renglón de adhoc.log contado, o un registro que no se leyó publicado como 0 (T-2200).
test('ControlesDelDia_ElParteCuentaLosCaminosCortosSinAviso — T-2200', (t) => {
  const { casa, estado } = casaNueva(t);
  const r = repoNuevo(t, casa);
  const p = { repos: [r.repo], home: casa, desde: '2026-11-09', hasta: '2026-11-09' };
  assert.strictEqual(dc.parte(p).caminos_sin_aviso, null, 'sin el registro: no medido');
  assert.match(dc.textoDelParte(dc.parte(p)), /sin aviso al dueño, en esta máquina: no medido\./);
  const motivo = 'T-1: arreglo del aviso';
  escribir(estado, 'adhoc.log', jsonl([
    { ts: '2026-11-09T10:00:00Z', kind: 'ADHOC_NOTICE_LOGGED', que: 'abrio', destino: 'ses-a', reason: motivo, texto: 'Arreglo rápido: la coordinadora abrió…' },
    { ts: '2026-11-09T11:00:00Z', kind: 'ADHOC_NOTICE_LOGGED', que: 'sumo', destino: 'ses-a', reason: motivo },
    { ts: '2026-11-08T11:00:00Z', kind: 'ADHOC_NOTICE_LOGGED', que: 'abrio', destino: 'ses-b', reason: 'el de ayer' },
    { ts: '2026-11-09T12:00:00Z', kind: 'ADHOC_SET', reason: 'otro renglón' },
    'un renglón roto',
  ]));
  const m = dc.parte(p);
  assert.deepStrictEqual(m.caminos_sin_aviso, { total: 2, cuales: [{ destino: 'ses-a', que: 'abrio', reason: motivo }, { destino: 'ses-a', que: 'sumo', reason: motivo }] });
  assert.match(dc.textoDelParte(m), /^- Caminos cortos del arnés abiertos o ampliados sin aviso al dueño, en esta máquina: 2 \(sesión ses-a \(abierto\): «T-1: arreglo del aviso»; sesión ses-a \(ampliado\): «T-1: arreglo del aviso»\)\.$/m);
  assert.match(dc.textoDelParte(dc.parte({ ...p, desde: '2026-11-10', hasta: '2026-11-10' })), /sin aviso al dueño, en esta máquina: 0\./, 'con el registro y nada ese día: 0');
});
