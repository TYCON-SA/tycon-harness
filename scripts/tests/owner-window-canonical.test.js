'use strict';
/**
 * owner-window-canonical.test.js — el mismo pedido de firma escrito de otra forma no pide otro click (8.296).
 *
 * El caso: el click del dueño aprobó una `runtime-waiver` con un código; la sesión cambió apenas el comando (el orden de
 * las opciones, la historia por ruta relativa) y el freno pidió otro cuadro para lo mismo. La huella del sello salía del
 * texto tal como se escribió. Ahora sale de la forma canónica del pedido (`formaCanonica`), que cambia sólo la escritura:
 * lo que el guion lee distinto (`--x=v`, otro valor, otro criterio) sigue dando otro código.
 *
 * Vive aparte de owner-window.test.js: aquélla pasa el tope del freno de comandos y no se puede correr desde una copia de
 * trabajo. Las herramientas de abajo son las de aquélla (la casa, el árbol, el evento, la aprobación de prueba).
 *
 * Todo en proceso, con una casa temporal. stable-data: la única hora real es la de la corrida de pruebas en verde que la
 * matriz pide reciente; ninguna aserción compara contra una fecha fija.
 *
 * 🔴 Mutaciones que los ponen en rojo: armar la huella con el texto tal como se escribió o con los criterios en el orden de
 * `--acs` (T19, T20), dar por igual algo que cambia lo que se firma, como `--x=v` (T21), aceptar el click de A para un B
 * que cambia un criterio o dejar la fila de A con otra clave en la lista (T22), inventar una forma canónica donde no la
 * hay (T23), migrar el click de antes (T24).
 */
// sin el perfil del equipo: la prueba fija su ambiente (lib/without-team-profile.js)
require('./lib/without-team-profile.js');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ow = require('../lib/owner-window.js');
const oaReal = require('../lib/owner-approvals.js');
const sl = require('../lib/signature-list.js');

const RAIZ = path.join(__dirname, '..', '..');
// los guiones dentro del texto de un comando de consola: en Windows, con `/` (lib/shell-path.js)
const { shellPath } = require('./lib/shell-path.js');
const MARKER = shellPath(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'marker.js'));
const E2E = shellPath(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'e2e-setup.js'));
const AHORA = Date.parse('2026-10-27T13:00:00Z');
const INICIO = 'Tue Oct 27 10:00:00 2026';

function casaNueva(t) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'ow-canon-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const activos = path.join(casa, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activos, { recursive: true });
  fs.writeFileSync(path.join(activos, 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', storyPath: '/r/h/9.99.md' }));
  return casa;
}

const herramienta = () => ({ pid: 100, ppid: 1, inicio: INICIO, comando: '/Applications/x/native-binary/claude --output-format stream-json --verbose' });
const BASE = [{ pid: 1, ppid: 0, inicio: 'Mon Oct 26 08:00:00 2026', comando: '/sbin/launchd' }];
const arbolDelFreno = () => [...BASE, herramienta(),
  { pid: 200, ppid: 100, inicio: INICIO, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
  { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/scripts/lib/owner-window.js gate' }];
const evento = (command, extra = {}) => ({ session_id: 'ses-a', tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, ...extra });
const SIN_DELEGACION = () => ({ ok: false, motivo: 'sin delegación en la prueba' });
const { APPROVERS } = require(path.join(__dirname, '..', 'lib', 'approver.js'));
const DEL_ARNES = () => APPROVERS.maintainers;
// la validación de verdad confirma el click contra la pregunta que se mostró: acá, la misma comparación
const aprobaciones = {
  buscar: (o) => oaReal.buscar({ ...o, validar: (a, ctx) => (a.pregunta === ctx.cuadro.pregunta ? { ok: true } : { ok: false, motivo: 'otra pregunta' }) }),
  consumir: oaReal.consumir,
  devolver: oaReal.devolver,
  coordinadoraConfirmada: () => null,
};
// donde la ventana no llega (una sesión sin permisos): lo que decide es el click. El árbol tiene la forma de Mac: se
// juzga con sus reglas en cualquier máquina
const pedirSinVentana = (casa, cmd) => ow.decidir({ evento: evento(cmd, { permission_mode: 'bypassPermissions' }), escapes: [], arbol: arbolDelFreno(), plataforma: 'darwin', pid: 201, casa,
  ahora: AHORA, delegacion: SIN_DELEGACION, clasificar: () => null, comprobar: () => null, aprobador: DEL_ARNES, aprobaciones });
const anotarClick = (casa, pregunta) => oaReal.anotar(casa, { tipo: 'click', sesion: 'ses-a', ts: new Date(AHORA - 60000).toISOString(), tool_use_id: 'toolu_1',
  pregunta, respuesta: 'Sí, aprobar', herramienta: { pid: 100, inicio: INICIO } });

/**
 * Una historia de ensayo con tres criterios que no se prueban en vivo (1, 3 y 4). Fuera de `specs/` y sin el nombre
 * `story-*.md`: el freno de comandos lee lo que escribe una prueba.
 */
function historiaConTres(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ow-tres-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  fs.mkdirSync(path.join(repo, 'h'), { recursive: true });
  assert.strictEqual(spawnSync('git', ['init', '-q', repo]).status, 0);
  const story = path.join(repo, 'h', 'tres.md');
  const escribir = (texto1 = 'el aviso queda en el servicio externo') => fs.writeFileSync(story, ['---', 'story: "9.94"', 'status: in-progress', 'runtime_not_verifiable:',
    ...[1, 3, 4].flatMap((n) => [`  - ac: ${n}`, '    reason: "el servicio externo no tiene ambiente de prueba"', `    covered_by: T${n}`]), '---', '', '# Story 9.94', '',
    '## Acceptance Criteria', '', `1. **Given** un pedido **Then** ${texto1}.`, '2. **Given** otro **Then** se ve.', '3. **Given** un tercero **Then** queda afuera.',
    '4. **Given** un cuarto **Then** queda afuera también.', '', '### Tests', '', '| # | Test | AC | Nivel | Escenario | Resultado esperado |', '|---|---|---|---|---|---|',
    '| T1 | `Uno` | 1 | unit | x | y |', '| T3 | `Tres` | 3 | unit | x | y |', '| T4 | `Cuatro` | 4 | unit | x | y |', ''].join('\n'));
  escribir();
  fs.mkdirSync(path.join(repo, '.advisors'));
  fs.writeFileSync(path.join(repo, '.advisors', 'tests-result.json'), JSON.stringify({ ts: new Date().toISOString(), story_id: '9.94', suite_green: true }));
  return { repo, story, escribir };
}

const cuadroDe = (casa, firma, cmd, cwd) => ow.cuadroPara({ firma, comando: cmd, palabras: ow.canonica(cmd), destino: 'ses-a', sesion: 'ses-a', casa, cwd });

test('T19 Huella_MismoPedidoEscritoDistinto_MismoCodigo @story-8.296 @ac-17 @ac-22', (t) => {
  const casa = casaNueva(t);
  const { story } = historiaConTres(t);
  const pares = [
    [`node ${MARKER} runtime-waiver ${shellPath(story)} --acs 1 --approved-by "el dev"`, `node ${MARKER} runtime-waiver ${shellPath(story)} --approved-by "el dev" --acs 1`],
    [`node ${MARKER} runtime-waiver ${shellPath(story)} --acs 3,1,3`, `node ${MARKER} runtime-waiver ${shellPath(story)} --acs 1,3`],
  ];
  for (const [a, b] of pares) {
    const ca = cuadroDe(casa, 'runtime-waiver', a);
    const cb = cuadroDe(casa, 'runtime-waiver', b);
    assert.ok(!ca.error && !cb.error, `${ca.error || cb.error}`);
    assert.strictEqual(ca.sello, cb.sello, `${a}\n${b}`);
    assert.strictEqual(ca.pregunta, cb.pregunta, 'la pregunta cambia: el click no se encontraría');
  }
  // una firma sin fuente propia para ese comando (la que ya no se pide quedó retirada): las opciones en otro orden, el
  // mismo cuadro
  const a = cuadroDe(casa, 'extra-round', `node ${E2E} prepare --repo /r --story s.md`);
  const b = cuadroDe(casa, 'extra-round', `node ${E2E} prepare --story s.md --repo /r`);
  assert.ok(!a.error && !b.error, a.error || b.error);
  assert.strictEqual(a.sello, b.sello);
  assert.strictEqual(a.pregunta, b.pregunta);
  // escrito igual que antes: el mismo cuadro (con su código nuevo)
  assert.deepStrictEqual(cuadroDe(casa, 'runtime-waiver', pares[0][0]), cuadroDe(casa, 'runtime-waiver', pares[0][0]));
});

test('T20 Huella_RutaRelativaYAbsoluta_MismoCodigo @story-8.296 @ac-17', (t) => {
  const casa = casaNueva(t);
  const { repo, story } = historiaConTres(t);
  const abs = cuadroDe(casa, 'runtime-waiver', `node ${MARKER} runtime-waiver ${shellPath(story)} --acs 1`, repo);
  const rel = cuadroDe(casa, 'runtime-waiver', `node ${MARKER} runtime-waiver h/tres.md --acs 1`, repo);
  assert.ok(!abs.error && !rel.error, abs.error || rel.error);
  assert.strictEqual(abs.sello, rel.sello);
  // con --for-session, relativa al repo de la sesión destino (su marcador)
  const activos = path.join(casa, '.claude', '.tycon-pipeline', 'active');
  fs.writeFileSync(path.join(activos, 'ses-b.json'), JSON.stringify({ sessionId: 'ses-b', storyId: '9.94', storyPath: story, repoPath: repo }));
  const ajena = (cmd) => ow.cuadroPara({ firma: 'runtime-waiver', comando: cmd, palabras: ow.canonica(cmd), destino: 'ses-b', sesion: 'ses-coord', casa, cwd: repo });
  const fa = ajena(`node ${MARKER} runtime-waiver ${shellPath(story)} --acs 1 --for-session ses-b`);
  const fr = ajena(`node ${MARKER} runtime-waiver h/tres.md --for-session ses-b --acs 1`);
  assert.ok(!fa.error && !fr.error, fa.error || fr.error);
  assert.strictEqual(fa.sello, fr.sello);
  // relativa, pedida desde una carpeta que no es el repo de la ejecución: el guion la leería desde el repo → otro código
  fs.writeFileSync(path.join(activos, 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.94', storyPath: story, repoPath: path.join(repo, 'h') }));
  const lejos = cuadroDe(casa, 'runtime-waiver', `node ${MARKER} runtime-waiver h/tres.md --acs 1`, repo);
  assert.ok(!lejos.error, lejos.error);
  assert.notStrictEqual(lejos.sello, abs.sello, 'dio por igual una ruta que el guion lee desde otra carpeta');
  // `--for-session <id>` sale de la forma canónica, esté donde esté, y nada más sale con él
  const sinDestino = ow.formaCanonica(ow.canonica(`node ${MARKER} runtime-waiver ${shellPath(story)} --acs 1 --approved-by x`));
  assert.deepStrictEqual(ow.formaCanonica(ow.canonica(`node ${MARKER} runtime-waiver ${shellPath(story)} --for-session ses-b --acs 1 --approved-by x`)), sinDestino);
  assert.deepStrictEqual(ow.formaCanonica(ow.canonica(`node ${MARKER} runtime-waiver ${shellPath(story)} --acs 1 --approved-by x --for-session ses-b`)), sinDestino);
  // la historia que se normaliza es sólo la de runtime-waiver; sin casa, la relativa se lee desde la carpeta del pedido
  assert.strictEqual(ow.historiaDelPedido(['marker.js', 'mark-tested', 'h/tres.md'], { cwd: repo, casa, destino: 'ses-a' }), null);
  assert.strictEqual(ow.historiaDelPedido(['marker.js', 'runtime-waiver', '--acs', '1'], { cwd: repo, casa, destino: 'ses-a' }), null);
  assert.strictEqual(ow.historiaDelPedido(['marker.js', 'runtime-waiver', 'h/tres.md'], { cwd: repo, destino: 'ses-a' }), fs.realpathSync(story));
  assert.strictEqual(ow.historiaDelPedido(['marker.js', 'runtime-waiver', 'h/tres.md'], { cwd: repo, casa }), fs.realpathSync(story));
});

test('T21 Huella_CambiaLoQueSeFirma_OtroCodigo @story-8.296 @ac-18', (t) => {
  const casa = casaNueva(t);
  const h = historiaConTres(t);
  const otra = historiaConTres(t);
  const base = `node ${MARKER} runtime-waiver ${shellPath(h.story)} --acs 1,3 --approved-by x`;
  const sello = (cmd) => { const c = cuadroDe(casa, 'runtime-waiver', cmd); assert.ok(!c.error, `${cmd}: ${c.error}`); return c.sello; };
  const s0 = sello(base);
  for (const cmd of [
    `node ${MARKER} runtime-waiver ${shellPath(h.story)} --acs 1,4 --approved-by x`,
    `node ${MARKER} runtime-waiver ${shellPath(otra.story)} --acs 1,3 --approved-by x`,
    `node ${MARKER} runtime-waiver ${shellPath(h.story)} --acs 1,3 --approved-by y`,
    `node ${MARKER} runtime-waiver ${shellPath(h.story)} --acs 1,3 --approved-by x --note something`,
    `node ${MARKER} runtime-waiver ${shellPath(h.story)} --acs 1,3 --approved-by=x`,
  ]) assert.notStrictEqual(sello(cmd), s0, cmd);
  // el texto de un criterio cambiado en la historia
  h.escribir('el aviso queda en otro servicio');
  assert.notStrictEqual(sello(base), s0, 'cambió el criterio y el código es el mismo');
});

test('T22 Click_ComandoEquivalente_FirmaSinOtroCuadro_YCambioReal_Pregunta @story-8.296 @ac-19', (t) => {
  const { story, escribir } = historiaConTres(t);
  const A = `node ${MARKER} runtime-waiver ${shellPath(story)} --acs 1,3 --approved-by "el dev"`;
  const B = `node ${MARKER} runtime-waiver ${shellPath(story)} --approved-by "el dev" --acs 3,1`;
  const casa = casaNueva(t);
  const ca = cuadroDe(casa, 'runtime-waiver', A);
  assert.ok(!ca.error, ca.error);
  anotarClick(casa, ca.pregunta);
  const rb = pedirSinVentana(casa, B);
  assert.deepStrictEqual([rb.decision, rb.via], ['allow', 'click'], rb.texto);
  // B' cambia un criterio: el click de A no sirve
  const casa2 = casaNueva(t);
  anotarClick(casa2, cuadroDe(casa2, 'runtime-waiver', A).pregunta);
  escribir('el aviso queda en otro servicio');
  const rb2 = pedirSinVentana(casa2, B);
  assert.strictEqual(rb2.decision, 'deny', rb2.texto);
  assert.ok(rb2.cuadro, 'trae el cuadro nuevo');
  assert.match(rb2.texto, /lo que se mostró cambió/);
  // la lista de firmas anota A y B con la misma clave: firmar B cierra la fila de A
  escribir();
  assert.strictEqual(sl.claveDe('runtime-waiver', 'ses-a', ow.canonica(A)), sl.claveDe('runtime-waiver', 'ses-a', ow.canonica(B)));
  assert.strictEqual(ow.claveDelPedido({ firma: 'runtime-waiver', destino: 'ses-a', comando: B }), sl.claveDe('runtime-waiver', 'ses-a', ow.canonica(A)));
});

test('T23 Huella_SinFormaCanonica_ComoHoy @story-8.296 @ac-20', (t) => {
  const casa = casaNueva(t);
  const { story } = historiaConTres(t);
  for (const cmd of [`node ${MARKER} runtime-waiver ${shellPath(story)} --acs 1,a`, `node ${MARKER} runtime-waiver ${shellPath(story)} --acs 1 suelta --approved-by x`,
    `node ${MARKER} runtime-waiver ${shellPath(story)} --terminal --acs 1`]) {
    assert.strictEqual(ow.formaCanonica(ow.canonica(cmd), { historia: story }), null, cmd);
  }
  // sin forma canónica, la huella sale del texto: el orden distinto pregunta de nuevo
  const s = (cmd) => cuadroDe(casa, 'runtime-waiver', cmd).sello;
  assert.notStrictEqual(s(`node ${MARKER} runtime-waiver ${shellPath(story)} --acs 1,a --approved-by x`), s(`node ${MARKER} runtime-waiver ${shellPath(story)} --approved-by x --acs 1,a`));
  // la historia que no existe, o un --acs sin un criterio de verdad (0, 1.5): sin cuadro, como hoy
  for (const cmd of [`node ${MARKER} runtime-waiver /no/existe/9.94.md --acs 1`, `node ${MARKER} runtime-waiver ${shellPath(story)} --acs 0`,
    `node ${MARKER} runtime-waiver ${shellPath(story)} --acs 1.5`]) {
    const c = cuadroDe(casa, 'runtime-waiver', cmd);
    assert.ok(c.error, `${cmd}: ${JSON.stringify(c)}`);
  }
});

test('T24 Click_SelloDeAntes_NoSeToma_YLaGuiaLoDice @story-8.296 @ac-21', (t) => {
  // una firma sin fuente propia, con un click anotado a la huella sobre el texto tal cual (sha256(texto + "\0")): no vale
  const casa = casaNueva(t);
  const cmd = `node ${MARKER} compare-waiver --story s.md --command c --reason r`;
  const nuevo = cuadroDe(casa, 'compare-waiver', cmd);
  assert.ok(!nuevo.error, nuevo.error);
  const deAntes = crypto.createHash('sha256').update('marker.js compare-waiver --story s.md --command c --reason r\0').digest('hex').slice(0, 8);
  assert.notStrictEqual(nuevo.sello.slice(-8), deAntes, 'la huella no cambió: el click de antes se tomaría');
  anotarClick(casa, nuevo.pregunta.replace(/código [0-9a-f]{8}/, `código ${deAntes}`));
  const r = pedirSinVentana(casa, cmd);
  assert.strictEqual(r.decision, 'deny', r.texto);
  const guia = fs.readFileSync(path.join(RAIZ, 'guides', 'owner-signatures.md'), 'utf8');
  assert.match(guia, /forma canónica/);
  assert.match(guia, /al actualizar[^.]*(una vez más|otra vez)/);
});

// ── el arreglo rápido de varios repos (8.316) ───────────────────────────────────────────────────────────────────────

/** R, B y F al lado, con remoto local y `origin/HEAD`, declarados entre los tres en la rama principal del remoto. */
function tresRepos(t, nombre) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `${nombre}-`)));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const g = (dir, ...a) => {
    const r = spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@example.com', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@example.com' } });
    if (r.status !== 0) throw new Error(`git ${a.join(' ')}: ${r.stderr}`);
  };
  const grupo = { R: ['B', 'F'], B: ['R', 'F'], F: ['R', 'B'] };
  const repos = {};
  for (const n of ['R', 'B', 'F']) {
    const origen = path.join(raiz, `${n}.git`);
    const dir = path.join(raiz, n);
    spawnSync('git', ['init', '-q', '--bare', '-b', 'main', origen]);
    spawnSync('git', ['init', '-q', '-b', 'main', dir]);
    g(dir, 'remote', 'add', 'origin', origen);
    fs.mkdirSync(path.join(dir, '.tycon'));
    fs.writeFileSync(path.join(dir, '.tycon', 'advisors.yaml'), `repo_group: [${grupo[n].join(', ')}]\n`);
    g(dir, 'add', '.');
    g(dir, 'commit', '-qm', 'grupo');
    g(dir, 'push', '-q', 'origin', 'main');
    g(dir, 'remote', 'set-head', 'origin', 'main');
    repos[n] = dir;
  }
  return { raiz, ...repos };
}
const fuentes = () => require('../lib/signature-sources.js');
const pedidoDe = (allowedFiles, reason = 'el pedido no guarda la sucursal') => JSON.stringify({ reason, datos: 'sin-cambio', allowedFiles });

test('T14 Cuadro_NombraLosReposYEntraEnElTelefono @story-8.316 @ac-9', (t) => {
  const c = tresRepos(t, 't14-316');
  const casa = casaNueva(t);
  const lista = [...Array.from({ length: 5 }, (_, i) => `B/src/A${i}.cs`), ...Array.from({ length: 3 }, (_, i) => `F/src/x${i}.tsx`)];
  const palabras = [MARKER, 'adhoc', 'set', pedidoDe(lista, 'x'.repeat(200))];
  const p = fuentes().partesDe({ firma: 'adhoc-lane', palabras, cwd: c.R, topes: { delegado: 5, maximo: 8 }, casa });
  assert.match(p.queHace[0], /^Abre un arreglo rápido en 2 repos, B \(5\) y F \(3\),/);
  assert.strictEqual(p.archivos.length, 8);
  // el cuadro entero: «Qué hace» empieza por los repos, trae las zonas y la pregunta con su sello entra en el teléfono
  const q = ow.cuadroPara({ firma: 'adhoc-lane', palabras, destino: 'ses-a', casa, sesion: 'ses-a', cwd: c.R });
  assert.match(q.pregunta, /Qué hace: Abre un arreglo rápido en 2 repos, B \(5\) y F \(3\)/);
  assert.match(q.pregunta, /8 archivos/);
  assert.ok(q.pregunta.length <= oaReal.LARGO_EN_TELEFONO, `${q.pregunta.length}: ${q.pregunta}`);
  // un solo repo: el cuadro de siempre, sin los repos
  const uno = fuentes().partesDe({ firma: 'adhoc-lane', palabras: [MARKER, 'adhoc', 'set', pedidoDe(['src/a.js'])], cwd: c.R, topes: { delegado: 5, maximo: 8 }, casa });
  assert.match(uno.queHace[0], /^Abre un arreglo rápido sin historia/);
  assert.strictEqual(uno.archivos, undefined);
});

test('T15 Huella_CambiaSiCambianLosRepos @story-8.316 @ac-10', (t) => {
  const casa = casaNueva(t);
  const palabras = [MARKER, 'adhoc', 'set', pedidoDe(['B/src/A.cs', 'F/src/x.tsx'])];
  const c1 = tresRepos(t, 't15a-316');
  const c2 = tresRepos(t, 't15b-316');
  const q1 = ow.cuadroPara({ firma: 'adhoc-lane', palabras, destino: 'ses-a', casa, sesion: 'ses-a', cwd: c1.R });
  const q1b = ow.cuadroPara({ firma: 'adhoc-lane', palabras, destino: 'ses-a', casa, sesion: 'ses-a', cwd: c1.R });
  assert.strictEqual(q1.sello, q1b.sello, 'el mismo pedido da el mismo cuadro');
  // el mismo comando con otra raíz real de B (otro producto): otra huella, y el click dado antes no vale
  const q2 = ow.cuadroPara({ firma: 'adhoc-lane', palabras, destino: 'ses-a', casa, sesion: 'ses-a', cwd: c2.R });
  assert.notStrictEqual(q2.sello, q1.sello);
});

test('T21 NoRegresion_FormaExactaYUnRepo @story-8.316 @ac-16', (t) => {
  const c = tresRepos(t, 't21-316');
  const casa = casaNueva(t);
  const donde = { cwd: c.R, casa, sesion: 'ses-a' };
  const L = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'adhoc-list.js'));
  // la lista de un repo se acepta; la ruta absoluta y el «..» se siguen negando
  assert.deepStrictEqual(L.normalizar(['src/a.js'], { cwd: c.R }).lista, [path.join(c.R, 'src/a.js')]);
  assert.match(L.normalizar([path.join(c.B, 'src/A.cs')], { cwd: c.R }).problema, /absoluta/);
  assert.match(L.normalizar(['../B/src/A.cs'], { cwd: c.R }).problema, /«\.\.»/);
  // la firma en su forma exacta: una sola, la del arreglo
  const comando = `node ${MARKER} adhoc set '${pedidoDe(['B/src/A.cs', 'F/src/x.tsx'])}'`;
  assert.deepStrictEqual(ow.firmasDelComando(comando, { delegado: 5, maximo: 8 }, donde), ['adhoc-lane']);
  // con `cd … &&` adelante se sigue negando
  const d = ow.decidir({ evento: evento(`cd ${c.B} && ${comando}`, { cwd: c.R }), casa, arbol: arbolDelFreno(), plataforma: 'darwin', pid: 201, ahora: AHORA, delegacion: SIN_DELEGACION, aprobaciones, topes: { delegado: 5, maximo: 8 } });
  assert.strictEqual(d.decision, 'deny', JSON.stringify(d));
  assert.match(d.texto, /forma exacta/);
});

// 🔴 Falla con: `--repo` relativo y absoluto daban dos formas canónicas distintas del mismo pedido: dos filas en la lista
// de la persona y dos cuadros, y el click de uno no servía para el otro (T-933)
test('T40 RepoRelativoYAbsoluto_MismaFormaCanonica (T-933) — la carpeta va por su ruta real', (t) => {
  const casa = casaNueva(t);
  const padre = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ow-canon-repo-')));
  t.after(() => fs.rmSync(padre, { recursive: true, force: true }));
  fs.mkdirSync(path.join(padre, 'repo-x'));
  const abs = cuadroDe(casa, 'extra-round', `node ${E2E} prepare --repo ${shellPath(path.join(padre, 'repo-x'))} --story s.md`, padre);
  const rel = cuadroDe(casa, 'extra-round', `node ${E2E} prepare --repo repo-x --story s.md`, padre);
  assert.ok(!abs.error && !rel.error, abs.error || rel.error);
  assert.strictEqual(rel.sello, abs.sello);
  assert.strictEqual(rel.pregunta, abs.pregunta);
  // con una ejecución abierta en la sesión destino, la carpeta se resuelve igual: contra la del pedido, no la del repo
  // de la ejecución (como la lee el guion)
  const activo = path.join(casa, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activo, { recursive: true });
  fs.writeFileSync(path.join(activo, 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '1.1', repoPath: path.join(padre, 'repo-x') }));
  const conEjecucion = cuadroDe(casa, 'extra-round', `node ${E2E} prepare --repo repo-x --story s.md`, padre);
  assert.ok(!conEjecucion.error, conEjecucion.error);
  assert.strictEqual(conEjecucion.sello, abs.sello, 'con la ejecución abierta, el mismo cuadro que la absoluta');
  // sin con qué resolverla, una carpeta relativa no tiene forma canónica; la absoluta sí, por su ruta real
  assert.strictEqual(ow.formaCanonica(ow.canonica(`node ${E2E} prepare --repo repo-x --story s.md`)), null);
  assert.ok(ow.formaCanonica(ow.canonica(`node ${E2E} prepare --repo ${shellPath(path.join(padre, 'repo-x'))} --story s.md`)).includes(path.join(padre, 'repo-x')));
});

test('T41 TerminalEnLaPestana_SeNiegaAntesDelCuadro (T-1269) — el click no se pierde', (t) => {
  // el pedido con --terminal corrido desde una pestaña: el guion firma por la terminal, que la pestaña no tiene, y negaba
  // después del click. El freno lo niega antes del cuadro, sin cuadro, con la forma sin --terminal
  const casa = casaNueva(t);
  const cmd = `node ${MARKER} compare-waiver --story s.md --command c --reason r --terminal`;
  const r = ow.decidir({ evento: evento(cmd, { permission_mode: 'bypassPermissions' }), escapes: [], arbol: arbolDelFreno(), pid: 201, casa,
    ahora: AHORA, delegacion: SIN_DELEGACION, clasificar: () => null, comprobar: () => null, aprobador: DEL_ARNES, aprobaciones, plataforma: 'darwin' });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.ok(!r.cuadro, 'sin cuadro: no hay click que gastar');
  assert.match(r.texto, /--terminal es para la terminal de la persona/);
  assert.match(r.texto, /compare-waiver --story s\.md --command c --reason r(?!.*--terminal)/);
  // sin --terminal, el mismo pedido arma su cuadro como siempre
  const sin = pedirSinVentana(casa, cmd.replace(' --terminal', ''));
  assert.doesNotMatch(String(sin.texto || ''), /--terminal es para la terminal/);
  // en Windows, --terminal abre su ventana nueva: esta negativa no aplica
  const win = ow.decidir({ evento: evento(cmd, { permission_mode: 'bypassPermissions' }), escapes: [], arbol: arbolDelFreno(), pid: 201, casa,
    ahora: AHORA, delegacion: SIN_DELEGACION, clasificar: () => null, comprobar: () => null, aprobador: DEL_ARNES, aprobaciones, plataforma: 'win32' });
  assert.doesNotMatch(String(win.texto || ''), /--terminal es para la terminal/);
});

test('T42 ConstanciaRecortada_SeNiegaAntesDelCuadro (T-1267) — sin --range y --expect no hay click que gastar', (t) => {
  const casa = casaNueva(t);
  const guion = path.join(RAIZ, 'scripts', 'ci', 'run-base-controls.sh');
  const pedir = (resto) => pedirSinVentana(casa, `bash ${shellPath(guion)} approve --root /r/pedido --base abc123 ${resto}`);
  const sinNada = pedir('--out .github/control-changes/');
  assert.strictEqual(sinNada.decision, 'deny', sinNada.texto);
  assert.ok(!sinNada.cuadro, 'sin cuadro');
  assert.match(sinNada.texto, /no dice qué firma/);
  const sinHuella = pedir('--range abc123...HEAD --out .github/control-changes/');
  assert.strictEqual(sinHuella.decision, 'deny', sinHuella.texto);
  assert.ok(!sinHuella.cuadro, 'sin cuadro');
  assert.match(sinHuella.texto, /va con --expect/);
  // la forma entera no cae en esta negativa
  const entera = pedir(`--range abc123...HEAD --out .github/control-changes/ --expect ${'a'.repeat(64)}`);
  assert.doesNotMatch(String(entera.texto || ''), /no dice qué firma|va con --expect/);
  assert.strictEqual(ow.constanciaRecortada(['g', 'approve', '--entries', '[]']), null);
  assert.strictEqual(ow.constanciaRecortada(['g', 'pending', '--root', 'x']), null);
  // una opción sin su valor no cuenta: la siguiente no es el archivo ni el rango
  assert.match(ow.constanciaRecortada(['g', 'approve', '--file', '--rev', 'abc']), /no dice qué firma/);
  assert.match(ow.constanciaRecortada(['g', 'approve', '--range', '--expect', 'a'.repeat(64)]), /no dice qué firma/);
  assert.strictEqual(ow.constanciaRecortada(['g', 'approve', '--file', 'a.yml', '--rev', 'abc']), null);
});

test('T43 ExencionConCriteriosSinCorrer_SinCuadroNiRenglon (T-1256) — el guion la niega antes del click', (t) => {
  const casa = casaNueva(t);
  const { story } = historiaConTres(t);
  let visto = null;
  const r = ow.decidir({ evento: evento(`node ${MARKER} runtime-waiver ${story} --acs 1`, { permission_mode: 'bypassPermissions' }), escapes: [], arbol: arbolDelFreno(), plataforma: 'darwin', pid: 201, casa,
    ahora: AHORA, delegacion: SIN_DELEGACION, clasificar: () => null, aprobador: DEL_ARNES, aprobaciones,
    comprobar: (o) => { visto = o; return { niega: 'marker.js runtime-waiver RECHAZADO — hay criterios SIN CORRER que no se pueden eximir: AC #8' }; } });
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.ok(!r.cuadro, 'sin cuadro: no hay click que gastar');
  assert.match(r.texto, /ni te doy el cuadro.*SIN CORRER/);
  assert.strictEqual(visto && visto.firma, 'runtime-waiver', 'el chequeo corre antes del cuadro');
  const lista = sl.leer(casa);
  assert.strictEqual((Array.isArray(lista) ? lista : (lista.filas || [])).filter((f) => f && f.firma === 'runtime-waiver').length, 0, 'sin renglón en la lista del dueño');
});

test('T44 ForSessionConElNombre_SeNiegaConElId (T-1258) — el carril no queda a nombre de nadie', (t) => {
  const casa = casaNueva(t);
  const ID = '00000000-0000-4000-8000-000000000042';
  const sesiones = path.join(casa, '.claude', 'sessions');
  fs.mkdirSync(sesiones, { recursive: true });
  fs.writeFileSync(path.join(sesiones, '4242.json'), JSON.stringify({ sessionId: ID, pid: process.pid, name: 'Mascherano-8', cwd: casa }));
  const r = pedirSinVentana(casa, `node ${MARKER} compare-waiver --story s.md --command c --reason r --for-session Mascherano-8`);
  assert.strictEqual(r.decision, 'deny', r.texto);
  assert.ok(!r.cuadro, 'sin cuadro: no hay click que gastar');
  assert.match(r.texto, new RegExp(`es el nombre de una sesión.*${ID}`));
  // con el id, esta negativa no aplica
  const conId = pedirSinVentana(casa, `node ${MARKER} compare-waiver --story s.md --command c --reason r --for-session ${ID}`);
  assert.doesNotMatch(String(conId.texto || ''), /es el nombre de una sesión/);
  // dos con el mismo nombre: las nombra; un nombre que no es de nadie: nada
  const dos = new Map([['b', { name: 'X-1' }], ['a', { name: 'x-1' }], ['c', { name: 'X-1', alive: false }]]);
  assert.deepStrictEqual(ow.idsDelNombre('X-1', { sesiones: dos }), ['a', 'b'], 'las vivas, sin la cerrada');
  assert.deepStrictEqual(ow.idsDelNombre('Nadie', { sesiones: dos }), []);
  // el texto que ya es el id de una sesión va a ésa, aunque otra se llame igual
  assert.deepStrictEqual(ow.idsDelNombre('a', { sesiones: new Map([['a', { name: 'z' }], ['b', { name: 'a' }]]) }), []);
  assert.deepStrictEqual(ow.idsDelNombre(ID, { sesiones: new Map([['b', { name: ID }]]) }), [], 'con forma de id no se buscan nombres');
});

// ── la lista del camino corto, resuelta donde la resuelve el guion (T-1426) ─────────────────────────────────────────
// El guion (marker-adhoc.js) resuelve la lista contra `--repo` si lo trae, contra la carpeta de la sesión destino si el
// pedido es para otra, y si no contra la del proceso, también con `--for-session` de la propia sesión. El cuadro tiene que
// resolverla igual: si no, el sello lleva otros archivos que los que abre el guion.
// 🔴 Falla con: `--for-session` de la propia sesión resuelto contra la carpeta de su transcripción.
test('T-1426 Cuadro_ResuelveLaListaComoElGuion @T-1426', (t) => {
  const c = tresRepos(t, 't1426');
  const casa = casaNueva(t);
  const lista = ['B/src/A.cs', 'F/src/x.tsx'];
  const conPropia = [MARKER, 'adhoc', 'set', pedidoDe(lista), '--for-session', 'ses-a'];
  const topes = { delegado: 5, maximo: 8 };
  const partes = (palabras, cwd, sesion) => fuentes().partesDe({ firma: 'adhoc-lane', palabras, cwd, topes, casa, destino: 'ses-a', sesion });
  // sin su carpeta ubicada: la propia sesión resuelve en la del pedido; pedida por otra, no hay cuadro, porque el guion
  // tampoco abre nada sin la carpeta de la sesión destino (@story-10.34 @ac-3)
  assert.match(partes(conPropia, c.R, 'ses-a').queHace[0], /^Abre un arreglo rápido en 2 repos, B \(1\) y F \(1\),/);
  assert.match(String(partes(conPropia, c.R, 'ses-coord').error), /no sé la carpeta de la sesión ses-a/);
  // la transcripción de ses-a la ubica en una carpeta vacía, que no es la del proceso
  const vacia = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't1426-vacia-')));
  t.after(() => fs.rmSync(vacia, { recursive: true, force: true }));
  fs.mkdirSync(path.join(casa, '.claude', 'projects', 'x'), { recursive: true });
  fs.writeFileSync(path.join(casa, '.claude', 'projects', 'x', 'ses-a.jsonl'), `${JSON.stringify({ type: 'user', cwd: vacia })}\n`);
  // --for-session de la propia sesión: la carpeta del pedido, como el guion, aunque la transcripción diga otra
  assert.match(partes(conPropia, c.R, 'ses-a').queHace[0], /^Abre un arreglo rápido en 2 repos, B \(1\) y F \(1\),/);
  // pedida por otra sesión: la carpeta de la destino, donde la lista no nombra ningún repo
  assert.match(partes(conPropia, c.R, 'ses-coord').queHace[0], /^Abre un arreglo rápido sin historia/);
  // --repo manda, como en el guion: la lista va relativa a esa carpeta aunque el pedido corra en otra
  const conRepo = [MARKER, 'adhoc', 'set', pedidoDe(lista), '--repo', c.R];
  assert.match(partes(conRepo, c.raiz, 'ses-a').queHace[0], /^Abre un arreglo rápido en 2 repos, B \(1\) y F \(1\),/);
  // y el cuadro entero, armado por la ventana con la sesión que corre
  const q = ow.cuadroPara({ firma: 'adhoc-lane', palabras: conPropia, destino: 'ses-a', casa, sesion: 'ses-a', cwd: c.R });
  assert.match(q.pregunta, /Qué hace: Abre un arreglo rápido en 2 repos, B \(1\) y F \(1\)/);
});

// La fila de la lista de firmas rearma el cuadro como el freno (T-1426): el click que la persona da en la fila es el que
// el freno busca al repetir el comando. La fila guarda la sesión que corrió el pedido (`sesion`) y su destino; con
// `--for-session` de otra sesión, las dos resuelven la lista en la carpeta de la destino.
// 🔴 Falla con: la fila que pasa la destino como la sesión que corre (con la coordinadora, el sello sale distinto).
test('T-1426 Fila_MismoSelloQueElFreno_ConForSessionDeOtra @T-1426', (t) => {
  const c = tresRepos(t, 't1426f');
  const casa = casaNueva(t);
  const lista = ['B/src/A.cs', 'F/src/x.tsx'];
  const comando = `node "${MARKER}" adhoc set '${pedidoDe(lista)}' --for-session ses-a`;
  const sl = require('../lib/signature-list.js');
  // la transcripción de ses-a la ubica en una carpeta vacía, que no es la del pedido: así la carpeta depende de quién
  // corrió el pedido, y una fila que la rearma con otra sesión arma otro cuadro
  const vacia = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't1426f-vacia-')));
  t.after(() => fs.rmSync(vacia, { recursive: true, force: true }));
  fs.mkdirSync(path.join(casa, '.claude', 'projects', 'x'), { recursive: true });
  fs.writeFileSync(path.join(casa, '.claude', 'projects', 'x', 'ses-a.jsonl'), `${JSON.stringify({ type: 'user', cwd: vacia })}\n`);
  const preguntas = {};
  for (const corre of ['ses-coord', 'ses-a']) {
    const freno = ow.cuadroPara({ firma: 'adhoc-lane', comando, palabras: ow.canonica(comando), destino: 'ses-a', sesion: corre, casa, cwd: c.R });
    const fila = sl.cuadroDeLaFila({ firma: 'adhoc-lane', comando, destino: 'ses-a', sesion: corre, cwd: c.R }, casa);
    assert.strictEqual(fila.pregunta, freno.pregunta, `pedido por ${corre}: la fila y el freno, el mismo cuadro`);
    preguntas[corre] = freno.pregunta;
  }
  // el caso distingue: pedido por la coordinadora, la carpeta de ses-a; por ses-a, la del pedido
  assert.notStrictEqual(preguntas['ses-coord'], preguntas['ses-a'], 'el caso tiene que distinguir quién corrió el pedido');
  // una fila vieja, sin la sesión que corrió: la de la destino, como antes
  const vieja = sl.cuadroDeLaFila({ firma: 'adhoc-lane', comando, destino: 'ses-a', cwd: c.R }, casa);
  assert.strictEqual(vieja.pregunta, ow.cuadroPara({ firma: 'adhoc-lane', comando, palabras: ow.canonica(comando), destino: 'ses-a', sesion: 'ses-a', casa, cwd: c.R }).pregunta);
});

// Un escape no trae las palabras de un guion de firma: el cuadro salía del texto tal como se escribió, y la sesión que
// repetía el comando con otras comillas (owner-next se lo da con comillas en cada palabra) recibía otro cuadro y el click
// del dueño no valía (T-1851). Ahora sale de las palabras que lee el lector común, si el comando se puede leer entero.
// 🔴 Falla con: la huella o la pregunta armadas con el texto crudo (T-1851 a), dar por igual otra sesión, otra ruta o una
// bandera de más (T-1851 b), inventar las palabras de un comando que no se puede leer entero (T-1851 c), o el click de A
// que no vale para el mismo pedido con comillas (T-1851 d).
const CERRAR = 'escape:cerrar-la-ejecucion';
const cuadroDeEscape = (casa, cmd) => ow.cuadroPara({ firma: CERRAR, comando: cmd, palabras: null, destino: 'ses-a', sesion: 'ses-a', casa, cwd: '/' });

test('T-1851 a Escape_OtrasComillasYEspacios_MismoCuadro @T-1851', (t) => {
  const casa = casaNueva(t);
  const formas = [
    `node ${MARKER} clear --for-session ses-a`,
    `node '${MARKER}' 'clear' '--for-session' 'ses-a'`,
    `node "${MARKER}" "clear" --for-session "ses-a"`,
    `  node   ${MARKER}   clear --for-session\tses-a  `,
    `node ${MARKER} cle'ar' --for-session s"es-a"`,
  ];
  const a = cuadroDeEscape(casa, formas[0]);
  assert.ok(!a.error, a.error);
  for (const f of formas.slice(1)) {
    const b = cuadroDeEscape(casa, f);
    assert.strictEqual(b.sello, a.sello, f);
    assert.strictEqual(b.pregunta, a.pregunta, `${f}: la pregunta cambia y el click no se encontraría`);
  }
  // el cuadro muestra el comando como lo lee la consola, con comillas sólo donde hacen falta
  assert.match(a.pregunta, new RegExp(`node ${MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} clear --for-session ses-a`));
  // una asignación de adelante también se lee: con o sin comillas, la misma
  assert.strictEqual(cuadroDeEscape(casa, `DOD_BYPASS=1 git commit -m "un cambio"`).sello, cuadroDeEscape(casa, `DOD_BYPASS='1' git commit -m 'un cambio'`).sello);
  // lo citado se muestra como texto, no como patrón, y una asignación con espacios se muestra como corre
  const citado = cuadroDeEscape(casa, `git commit -m '¿sirve? [wip] a*b'`).pregunta;
  assert.ok(citado.includes(`'¿sirve? [wip] a*b'`), citado);
  const asig = cuadroDeEscape(casa, `X="a b" git status`).pregunta;
  assert.ok(asig.includes(`X='a b' git status`), asig);
});

test('T-1851 b Escape_OtroArgumento_OtroCuadro @T-1851', (t) => {
  const casa = casaNueva(t);
  const s = (cmd) => cuadroDeEscape(casa, cmd).sello;
  const base = s(`node ${MARKER} clear --for-session ses-a`);
  for (const otro of [
    `node ${MARKER} clear --for-session ses-b`,
    `node /otra/copia/marker.js clear --for-session ses-a`,
    `node ${MARKER} clear --for-session ses-a --force`,
    `node ${MARKER} clear`,
    // una palabra con un espacio no son dos palabras
    `node ${MARKER} 'clear --for-session' ses-a`,
    `DOD_BYPASS=1 node ${MARKER} clear --for-session ses-a`,
  ]) assert.notStrictEqual(s(otro), base, otro);
  assert.notStrictEqual(s(`DOD_BYPASS=1 git commit -m x`), s(`DOD_BYPASS=0 git commit -m x`));
  // una asignación no es una palabra: `'X=1' cmd` corre un programa llamado `X=1`
  assert.notStrictEqual(s(`'X=1' git status`), s(`X=1 git status`));
  // y se muestra como corre: el programa con `=` va citado
  assert.ok(cuadroDeEscape(casa, `X=1 'Y=2' git status`).pregunta.includes(`X=1 'Y=2' git status`));
  // un `=` que zsh expandiría, citado en la vista
  assert.ok(cuadroDeEscape(casa, `X='a:=ls' git status`).pregunta.includes(`X='a:=ls' git status`));
});

test('T-1851 c Escape_QueNoSeLeeEntero_ComoHoy @T-1851', (t) => {
  const casa = casaNueva(t);
  const s = (cmd) => cuadroDeEscape(casa, cmd).sello;
  // una variable, una sustitución, un comodín, llaves, dos comandos, una redirección: el texto tal como se escribió,
  // y otras comillas siguen preguntando de nuevo
  for (const [a, b] of [
    [`node ${MARKER} clear --for-session $SES`, `node ${MARKER} clear --for-session "$SES"`],
    [`node ${MARKER} clear --for-session $(cat s)`, `node ${MARKER} clear --for-session "$(cat s)"`],
    [`node ${MARKER} clear *.md`, `node ${MARKER} clear '*.md'`],
    [`node ${MARKER} clear a{b,c}`, `node ${MARKER} clear 'a{b,c}'`],
    [`node ${MARKER} clear && echo ok`, `node '${MARKER}' clear && echo ok`],
    [`node ${MARKER} clear > /dev/null`, `node '${MARKER}' clear > /dev/null`],
    // lo que zsh corre distinto que la palabra citada (revisión de Fable): un calificador, `=programa`, una tilde
    [`node ${MARKER}(e:'true':) clear --for-session ses-a`, `node '${MARKER}(e:'true':)' clear --for-session ses-a`],
    [`node ${MARKER} clear =ls`, `node ${MARKER} clear '=ls'`],
    [`node ${MARKER} clear ''=ls`, `node ${MARKER} clear '=ls'`],
    [`X=a:=ls node ${MARKER} clear`, `X='a:=ls' node ${MARKER} clear`],
    [`X=''=ls node ${MARKER} clear`, `X='=ls' node ${MARKER} clear`],
    [`builtin export X==ls`, `builtin export 'X==ls'`],
    [`node ${MARKER} clear ~/x`, `node ${MARKER} clear '~/x'`],
  ]) {
    assert.notStrictEqual(s(a), s(b), `${a}\n${b}`);
    assert.match(cuadroDeEscape(casa, a).pregunta, new RegExp(a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'muestra el texto tal cual');
  }
  // un separador que no es un espacio, o algo que no se ve: la consola puede leer otras palabras. Y un heredoc: su cuerpo
  // es parte de lo que corre, y el lector lo saca
  const comun = s(`node ${MARKER} clear --for-session ses-a`);
  for (const raro of [`node ${MARKER} clear\u00a0--for-session ses-a`, `node ${MARKER} clear --for-session\rses-a`, `node ${MARKER} clear\u2028--for-session ses-a`,
    `node ${MARKER} clear --for-session ses-a\ufeff`]) assert.notStrictEqual(s(raro), comun, JSON.stringify(raro));
  assert.notStrictEqual(s(`node ${MARKER} clear <<EOF\nuno\nEOF`), s(`node ${MARKER} clear <<EOF\ndos\nEOF`));
});

test('T-1851 d Click_EscapeConOtrasComillas_FirmaSinOtroCuadro @T-1851', (t) => {
  const casa = casaNueva(t);
  const A = `node ${MARKER} clear --for-session ses-a`;
  const B = `node '${MARKER}' 'clear' '--for-session' 'ses-a'`;
  anotarClick(casa, cuadroDeEscape(casa, A).pregunta);
  const { buscar } = aprobaciones;
  const encontrada = buscar({ casa, sesion: 'ses-a', destino: 'ses-a', cuadro: cuadroDeEscape(casa, B), ahora: AHORA, arbol: arbolDelFreno() });
  assert.ok(encontrada && encontrada.ok, JSON.stringify(encontrada));
  // con otra sesión en el pedido, el click de A no se encuentra
  const otra = buscar({ casa, sesion: 'ses-a', destino: 'ses-a', cuadro: cuadroDeEscape(casa, `node '${MARKER}' clear --for-session ses-b`), ahora: AHORA, arbol: arbolDelFreno() });
  assert.ok(!(otra && otra.ok), JSON.stringify(otra));
});
