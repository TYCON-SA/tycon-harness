'use strict';
/**
 * save-ok.test.js — el ok de guardar una story (la firma `save`) es una firma con constancia.
 *
 * La biblioteca (`lib/save-ok.js`) en proceso, sobre repos de git descartables con su `origin/main`: la huella de cada
 * repo, si el ok sigue valiendo, si la corrida terminó limpia, lo sensible y el aviso al dueño con un canal de mentira.
 * El guion (`marker.js approve-save`) sólo en lo que sale antes de la firma: ninguna prueba abre la ventana ni escribe
 * en el estado de la cuenta.
 *
 * stable-data: las horas de la corrida son fijas; ninguna se compara con el reloj.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..', '..', '..');
const SO = require('../lib/save-ok.js');
const R = require('../lib/path-resolver.js');
const { esperarHasta } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'time-budget.js'));
const MARKER = path.join(__dirname, '..', 'marker.js');
const { SIGNATURES, GROUPS, expand, SENSITIVE } = require(path.join(RAIZ, 'scripts', 'lib', 'signatures.js'));
const DS = require(path.join(RAIZ, 'scripts', 'lib', 'delegated-signing.js'));
const ow = require(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'));

const ANTES = '2026-10-29T10:00:00.000Z';
const DESPUES = '2026-10-29T11:00:00.000Z';

function sh(dir, ...args) {
  const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'p', GIT_AUTHOR_EMAIL: 'p@p', GIT_COMMITTER_NAME: 'p', GIT_COMMITTER_EMAIL: 'p@p' } });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

/** Un repo con `origin/main` en el primer commit y la rama de la story sacada. `archivos`: { ruta: contenido }. */
function repo(t, archivos = { 'LEEME.md': 'hola\n' }) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'save-ok-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  sh(d, 'init', '-q', '-b', 'main');
  for (const [r, c] of Object.entries(archivos)) escribir(d, r, c);
  sh(d, 'add', '-A');
  sh(d, 'commit', '-q', '-m', 'base');
  sh(d, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  sh(d, 'checkout', '-q', '-b', 'story/la-prueba');
  return d;
}
// cada archivo con la hora fija de antes de la corrida: «el último cambio» no depende del reloj de la máquina
function escribir(d, r, c) {
  const f = path.join(d, r);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, c);
  fs.utimesSync(f, new Date(ANTES), new Date(ANTES));
}
// un cambio del mismo tamaño que el archivo de antes, con la hora fija `n` segundos después: la huella sigue la regla de
// git (la de `git status`), que no vuelve a leer un archivo con el mismo tamaño y la misma fecha si además se cambió en
// el mismo segundo en que se preparó. Un archivo ya movido un segundo se mueve otro más (n = 2)
function otroSegundo(d, r, n = 1) {
  const despues = new Date(new Date(ANTES).getTime() + n * 1000);
  fs.utimesSync(path.join(d, r), despues, despues);
}

/** La corrida limpia sobre `repos`: preparación cerrada con estas huellas, pruebas y pase después del último cambio. */
function corridaLimpia(repos, extra = {}) {
  return {
    storyId: '9.99', startedAt: ANTES, repoPath: repos[0], storyPath: path.join(repos[0], 'specs', 'story-9.99.md'),
    stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'findings', 'prepare-commit'],
    prepareCommitHuellas: SO.huellas(repos),
    checks: { tests: 'green' }, checksProvenance: { tests: 'test-gate' }, checksAt: { tests: DESPUES },
    adversarial: { runId: 'r1', launchedAt: DESPUES, sessionId: 'ses-a' },
    adversarialPasses: [{ ts: DESPUES, tipo: '5b', confirmados: 2, veredicto: 'no-listo' }],
    fileEvents: [{ path: path.join(repos[0], 'LEEME.md'), ts: ANTES, code: true }],
    ...extra,
  };
}
const canalQueEntrega = () => ({ canales: ['telegram'], mail: null, chat: null, origen: 'perfil', problema: null });
const entrega = (orden) => (o) => { orden.push(['aviso', o.texto]); return { resultados: [{ canal: 'telegram', entregado: true }], entregado: true }; };
/** La firma por delegación con todo lo de afuera inyectado: el orden de lo que pasó queda en `orden`. */
function porDelegacion(marker, { repos, findings = [], firmas = [], canales = canalQueEntrega, mandar, orden = [] } = {}) {
  return SO.antesDeFirmar({
    via: 'delegacion', marker, repos, findings, firmasDeLaCorrida: firmas, canales, mandar: mandar || entrega(orden),
  });
}

test('Catalogo_Save_GuionOtraSesion_FueraDeGrupos (T1) @story-8.143 @ac-1', () => {
  const s = SIGNATURES.find((x) => x.id === 'save');
  assert.ok(s, '«save» en el catálogo');
  assert.strictEqual(s.kind, 'guion');
  assert.strictEqual(s.otherSession, 'yes');
  assert.match(s.command, /^marker\.js approve-save/);
  for (const g of Object.keys(GROUPS)) {
    assert.ok(!expand(g).includes('save'), `el grupo ${g} no la trae`);
    assert.ok(!expand(g, { restringe: true }).includes('save'), `el grupo ${g} restringido no la trae`);
  }
  assert.ok(Array.isArray(SENSITIVE) && SENSITIVE.length, 'la lista de lo sensible vive en el catálogo');
});

test('ApproveSave_SinFirma_NoEscribe (T2) @story-8.143 @ac-1 @ac-2', (t) => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'save-ok-casa-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const activos = path.join(casa, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activos, { recursive: true });
  const archivo = path.join(activos, 'ses-a.json');
  const texto = JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', startedAt: ANTES, lastTouch: new Date().toISOString() });
  fs.writeFileSync(archivo, texto);
  const env = { ...process.env, HOME: casa, CLAUDE_CODE_SESSION_ID: 'ses-a' };
  for (const k of ['TYCON_HOME', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'NODE_TEST_CONTEXT']) delete env[k];
  const r = spawnSync(process.execPath, [MARKER, 'approve-save'], { encoding: 'utf8', env });
  assert.strictEqual(r.status, 1, r.stderr);
  assert.strictEqual(fs.readFileSync(archivo, 'utf8'), texto, 'el marcador quedó igual byte a byte');
  // para otra sesión sin ejecución abierta: sale 2 antes de pedir nada
  const otra = spawnSync(process.execPath, [MARKER, 'approve-save', '--for-session', 'ses-z'], { encoding: 'utf8', env });
  assert.strictEqual(otra.status, 2, otra.stderr);
  assert.match(otra.stderr, /no tiene una ejecución abierta/);
});

test('ApproveSave_Ventana_EscribeHuellas (T3) @story-8.143 @ac-2', (t) => {
  const a = repo(t);
  const b = repo(t);
  escribir(a, 'LEEME.md', 'cambiado\n');
  escribir(a, 'nuevo.js', 'module.exports = 1;\n');      // sin seguimiento
  escribir(b, 'LEEME.md', 'por consola\n');              // ningún fileEvent lo nombra
  escribir(a, 'specs/story-9.99.md', '---\nstory_id: "9.99"\n---\n');
  const sinCambios = repo(t);
  const indiceA = fs.readFileSync(path.join(a, '.git', 'index'));
  const marker = corridaLimpia([a]);
  const repos = SO.reposDeLaCorrida({ marker, hermanos: [b, sinCambios] });
  assert.deepStrictEqual(repos.sort(), [a, b].sort(), 'el de la story y el hermano con cambios; el hermano sin cambios no');
  const r = SO.antesDeFirmar({ via: 'ventana', marker, repos });
  assert.strictEqual(r.codigo, 0, r.motivo);
  assert.deepStrictEqual(fs.readFileSync(path.join(a, '.git', 'index')), indiceA, 'el índice de la persona no se tocó');
  const ok = SO.constancia({ marker, via: 'ventana', por: 'ses-a', previo: r, ahora: DESPUES });
  assert.strictEqual(ok.via, 'ventana');
  assert.strictEqual(ok.por, 'ses-a');
  assert.strictEqual(ok.storyId, '9.99');
  assert.strictEqual(ok.startedAt, ANTES);
  assert.strictEqual(ok.huellas.length, 2, 'una huella por repo');
  const ha = ok.huellas.find((h) => h.repo === a);
  assert.strictEqual(ha.rama, 'story/la-prueba');
  assert.strictEqual(ha.base, sh(a, 'rev-parse', 'origin/main'));
  // el árbol trae el archivo nuevo: es el árbol del commit que guardaría todo, sin el papeleo (la story)
  sh(a, 'add', '-A');
  sh(a, 'rm', '-q', '--cached', 'specs/story-9.99.md');
  assert.strictEqual(ha.arbol, sh(a, 'write-tree'));
  // la story o el código fuera de todo repo: no se sabe qué guardar, y no se firma a medias
  const fuera = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'save-ok-fuera-')));
  t.after(() => fs.rmSync(fuera, { recursive: true, force: true }));
  assert.throws(() => SO.reposDeLaCorrida({ marker: { ...marker, repoPath: fuera } }), /no está en un repo/);
});

// Una corrida trae cientos de archivos en pocas carpetas: la raíz se le pregunta a git una vez por carpeta (medido: 402
// eventos en 28 carpetas, 10 s en el freno del commit). Mutación: no mirar `recordadas` antes de preguntar → la segunda
// llamada devuelve la raíz real y no la recordada.
test('raizDe recuerda la raíz por carpeta sólo con un Map, y .map(raizDe) sigue andando', (t) => {
  const a = repo(t);
  escribir(a, 'src/uno.js', '1\n');
  const recordadas = new Map();
  assert.strictEqual(SO.raizDe(path.join(a, 'src', 'uno.js'), recordadas), a);
  assert.deepStrictEqual([...recordadas], [[path.join(a, 'src'), a]], 'la clave es la carpeta, no el archivo');
  recordadas.set(path.join(a, 'src'), '/recordada');
  assert.strictEqual(SO.raizDe(path.join(a, 'src', 'otro-que-no-existe.js'), recordadas), '/recordada', 'la segunda vez no pregunta');
  assert.deepStrictEqual([path.join(a, 'src', 'uno.js'), a].map(SO.raizDe), [a, a], 'el índice de map no se toma por recordadas');
  escribir(a, 'specs/story-9.99.md', '---\nstory_id: "9.99"\n---\n');
  const marker = corridaLimpia([a]);
  const eventos = Array.from({ length: 50 }, (_, i) => ({ path: path.join(a, 'src', `f${i}.js`) }));
  assert.deepStrictEqual(SO.reposDeLaCorrida({ marker: { ...marker, fileEvents: eventos }, hermanos: [] }), [a]);
});

test('SaveCheck_Vigente_Commiteado_Cambiado (T4) @story-8.143 @ac-3', (t) => {
  const a = repo(t);
  escribir(a, 'LEEME.md', 'cambiado\n');
  const saveOk = { storyId: '9.99', startedAt: ANTES, huellas: SO.huellas([a]) };
  assert.strictEqual(SO.vigente({ saveOk }).ok, true, 'sin cambios');
  sh(a, 'add', '-A');
  sh(a, 'commit', '-q', '-m', 'lo mismo');
  assert.strictEqual(SO.vigente({ saveOk }).ok, true, 'commiteado igual');
  const conPush = SO.vigente({ saveOk, push: { remoto: 'origin', rama: 'story/la-prueba' }, repoActual: a });
  assert.strictEqual(conPush.ok, true, conPush.motivo);
  assert.strictEqual(SO.vigente({ saveOk, push: { remoto: 'origin', rama: 'main' }, repoActual: a }).ok, false, 'a main no');
  assert.strictEqual(SO.vigente({ saveOk, push: { remoto: 'origin', rama: 'otra' }, repoActual: a }).ok, false, 'a otra rama no');
  const ajeno = repo(t);
  assert.strictEqual(SO.vigente({ saveOk, repoActual: ajeno }).ok, false, 'desde un repo que el ok no mide, tampoco sin push');
  const sinRepo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'save-ok-sin-repo-')));
  t.after(() => fs.rmSync(sinRepo, { recursive: true, force: true }));
  assert.strictEqual(SO.vigente({ saveOk, repoActual: sinRepo }).ok, false, 'desde fuera de todo repo, tampoco');
  escribir(a, 'LEEME.md', 'después del ok\n');
  const cambiado = SO.vigente({ saveOk });
  assert.strictEqual(cambiado.ok, false);
  assert.ok(cambiado.motivo.includes(a), 'nombra el repo');
  sh(a, 'checkout', '-q', '--', 'LEEME.md');
  sh(a, 'checkout', '-q', '-b', 'otra');
  assert.strictEqual(SO.vigente({ saveOk }).ok, false, 'otra rama');
  assert.strictEqual(SO.vigente({ saveOk: null }).ok, false, 'sin saveOk');
});

test('Delegada_StoryLimpia_Firma (T5) @story-8.143 @ac-4 @ac-6', (t) => {
  const a = repo(t);
  escribir(a, 'LEEME.md', 'cambiado\n');
  const orden = [];
  const marker = corridaLimpia([a]);
  const r = porDelegacion(marker, { repos: [a], orden });
  assert.strictEqual(r.codigo, 0, r.motivo);
  orden.push(['constancia']);
  const ok = SO.constancia({ marker, via: 'delegacion', por: 'ses-coord', previo: r, ahora: DESPUES });
  assert.strictEqual(ok.via, 'delegacion');
  assert.deepStrictEqual(ok.canales, ['telegram'], 'la constancia nombra el canal que entregó');
  assert.deepStrictEqual(orden.map((x) => x[0]), ['aviso', 'constancia'], 'el aviso sale antes que la constancia');
  const linea = orden[0][1];
  assert.ok(!linea.includes('\n'), 'una línea');
  assert.match(linea, /9\.99/);
  assert.match(linea, /coordinadora/);
  assert.match(linea, /0 críticos/);
  assert.match(linea, /2 confirmados/);
  assert.ok(linea.includes(path.basename(a)), 'nombra el repo');
  // un fetch movió la base después de prepare-commit: el código que se guarda es el mismo
  sh(a, 'stash', '-q');
  sh(a, 'commit', '-q', '--allow-empty', '-m', 'main avanzó');
  sh(a, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  sh(a, 'reset', '-q', '--hard', 'HEAD~1');
  sh(a, 'stash', 'pop', '-q');
  escribir(a, 'LEEME.md', 'cambiado\n');
  assert.strictEqual(porDelegacion(marker, { repos: [a] }).codigo, 0, 'con la base movida firma igual');
  // el pase salteado por la regla del portón (sin firma)
  const salteo = corridaLimpia([a], { adversarial: undefined, adversarialPasses: [], adversarialSkip: { motivo: 'riesgo bajo', at: DESPUES } });
  const o2 = [];
  assert.strictEqual(porDelegacion(salteo, { repos: [a], orden: o2 }).codigo, 0);
  assert.match(o2[0][1], /salteado por la regla/);
});

// 🔴 Falla con: el ok de cada commit que pide el perfil (`approvals.local_commit: coordinator`) firmado por la
// coordinadora con un crítico abierto o con un cambio sensible: tiene los mismos controles que el ok de guardar de hoy.
test('8.242-Perfil_Coordinadora_DelegacionConSusControles (T25) @story-8.242 @ac-15', (t) => {
  const a = repo(t);
  escribir(a, 'LEEME.md', 'cambiado\n');
  const m = corridaLimpia([a]);
  assert.strictEqual(porDelegacion(m, { repos: [a] }).codigo, 0, 'la corrida limpia: la coordinadora firma');
  const orden = [];
  const critico = porDelegacion(m, { repos: [a], orden, findings: [{ rule_id: 'X-C1', severity: 'CRITICAL', disposition: 'open' }] });
  assert.strictEqual(critico.codigo, 2);
  assert.match(critico.motivo, /CRITICAL[\s\S]*Lo firma una persona/);
  assert.strictEqual(orden.length, 0, 'sin firma no hay aviso');
  const s = repo(t, { 'scripts/lib/otro.js': 'y\n' });
  escribir(s, 'scripts/lib/notify.js', 'a\n');
  const sensible = porDelegacion(corridaLimpia([s]), { repos: [s] });
  assert.strictEqual(sensible.codigo, 2);
  assert.match(sensible.motivo, /scripts\/lib\/notify\.js[\s\S]*Lo firma una persona/);
});

test('Delegada_NoLimpia_Sale2 (T6) @story-8.143 @ac-4', (t) => {
  const a = repo(t);
  escribir(a, 'LEEME.md', 'cambiado\n');
  const casos = [
    ['sin prepare-commit', corridaLimpia([a], { stepsCompleted: ['start'] }), /prepar/i],
    ['tests anteriores al último cambio', corridaLimpia([a], { checksAt: { tests: ANTES }, fileEvents: [{ path: path.join(a, 'LEEME.md'), ts: DESPUES, code: true }] }), /pruebas/],
    ['el pase lanzado sin resultado', corridaLimpia([a], { adversarialPasses: [] }), /pase/],
    ['el pase salteado con firma', corridaLimpia([a], { adversarial: undefined, adversarialPasses: [], adversarialSkip: { motivo: 'x', at: DESPUES, firmado: { via: 'ventana' } } }), /firma/],
    ['el pase abandonado', corridaLimpia([a], { adversarialSkip: { abandonado: true, runId: 'r1', at: DESPUES } }), /pase/],
    ['tests manual-forced', corridaLimpia([a], { checksProvenance: { tests: 'manual-forced' } }), /test-gate/],
  ];
  // un cambio que ningún fileEvent nombra, hecho después de las pruebas: lo fecha el disco
  const porConsola = repo(t);
  fs.writeFileSync(path.join(porConsola, 'LEEME.md'), 'por consola, después\n');
  casos.push(['un cambio por consola después de las pruebas', corridaLimpia([porConsola], { checksAt: { tests: ANTES } }), /pruebas/]);
  // y uno ya commiteado, que no deja archivo cambiado: lo fecha su commit (la hora de ahora, después de las pruebas)
  const commiteado = repo(t);
  escribir(commiteado, 'LEEME.md', 'commiteado por consola\n');
  sh(commiteado, 'commit', '-qam', 'por consola');
  casos.push(['un commit por consola después de las pruebas', corridaLimpia([commiteado]), /pruebas/]);
  for (const [nombre, m, re] of casos) {
    const orden = [];
    const r = porDelegacion(m, { repos: [m.repoPath], orden });
    assert.strictEqual(r.codigo, 2, nombre);
    assert.match(r.motivo, re, `${nombre}: ${r.motivo}`);
    assert.strictEqual(orden.length, 0, `${nombre}: no avisa`);
  }
  const m = corridaLimpia([a]);
  escribir(a, 'LEEME.md', 'después de prepare-commit\n');
  assert.match(porDelegacion(m, { repos: [a] }).motivo, /cambió/, 'un cambio después de prepare-commit');
  escribir(a, 'LEEME.md', 'cambiado\n');
  const critico = porDelegacion(m, { repos: [a], findings: [{ rule_id: 'X-C1', severity: 'CRITICAL', disposition: 'waived' }] });
  assert.strictEqual(critico.codigo, 2);
  assert.match(critico.motivo, /CRITICAL/);
  const exencion = porDelegacion(m, { repos: [a], firmas: [{ name: 'runtime-waiver-signed', destino: 'ses-a', ts: DESPUES }] });
  assert.strictEqual(exencion.codigo, 2);
  assert.match(exencion.motivo, /runtime-waiver/);
  sh(a, 'update-ref', '-d', 'refs/remotes/origin/main');
  const sinBase = porDelegacion(m, { repos: [a] });
  assert.strictEqual(sinBase.codigo, 2);
  assert.ok(sinBase.motivo.includes(a), 'nombra el repo sin base');
});

test('Delegada_Sensible_Sale2 (T7) @story-8.143 @ac-5', (t) => {
  const base = { 'scripts/lib/signatures.js': 'x\n', 'scripts/lib/otro.js': 'y\n', 'LEEME.md': 'z\n' };
  const casos = [
    ['scripts/lib/owner-window.js', (d) => escribir(d, 'scripts/lib/owner-window.js', 'a\n')],
    ['scripts/lib/notify.js', (d) => escribir(d, 'scripts/lib/notify.js', 'a\n')],
    ['scripts/lib/OWNER-WINDOW.js', (d) => escribir(d, 'scripts/lib/OWNER-WINDOW.js', 'a\n')],
    ['scripts/lib/signatures.js', (d) => sh(d, 'mv', 'scripts/lib/signatures.js', 'scripts/lib/firmas.js')],
    ['scripts/lib/usa.js', (d) => escribir(d, 'scripts/lib/usa.js', "const s = require('./signatures.js');\n")],
    ['scripts/lib/usa-sin-ext.js', (d) => escribir(d, 'scripts/lib/usa-sin-ext.js', "const s = require('../lib/notify');\n")],
    ['scripts/lib/atajo.js', (d) => fs.symlinkSync('signatures.js', path.join(d, 'scripts/lib/atajo.js'))],
    ['team-profile.json', (d) => escribir(d, 'team-profile.json', '{}\n')],
    ['.claude/settings.managed.json', (d) => escribir(d, '.claude/settings.managed.json', '{}\n')],
  ];
  for (const [archivo, cambiar] of casos) {
    const d = repo(t, base);
    cambiar(d);
    const s = SO.sensibles({ repos: [d] });
    assert.ok(s.some((x) => x.archivo.toLowerCase() === archivo.toLowerCase()), `${archivo}: ${JSON.stringify(s)}`);
    const r = porDelegacion(corridaLimpia([d]), { repos: [d] });
    assert.strictEqual(r.codigo, 2, archivo);
    assert.ok(r.motivo.includes(archivo), `${archivo}: ${r.motivo}`);
  }
  const limpio = repo(t, base);
  escribir(limpio, 'LEEME.md', 'nada sensible\n');
  assert.deepStrictEqual(SO.sensibles({ repos: [limpio] }), []);
});

// 🔴 Falla con: `save:sensible` delegada en el perfil y la coordinadora igual frenada por lo sensible; o lo sensible
// firmado sin que el perfil nombre la forma.
test('Delegada_Sensible_ConLaFormaDelegada_Firma', (t) => {
  const d = repo(t, { 'scripts/lib/signatures.js': 'x\n', 'LEEME.md': 'z\n' });
  escribir(d, 'scripts/lib/owner-window.js', 'a\n');
  const m = corridaLimpia([d]);
  const orden = [];
  const r = SO.antesDeFirmar({ via: 'delegacion', marker: m, repos: [d], findings: [], firmasDeLaCorrida: [], canales: canalQueEntrega, mandar: entrega(orden), sensibleDelegado: true });
  assert.strictEqual(r.codigo, 0, JSON.stringify(r));
  assert.strictEqual(orden.length, 1, 'el dueño se entera igual');
  assert.strictEqual(porDelegacion(m, { repos: [d] }).codigo, 2, 'sin la forma delegada, lo firma una persona');
  // la forma se delega con su nombre, con las llaves de siempre, y no la trae `save`
  const DS = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'delegated-signing.js'));
  const delega = (delegated_signing) => DS.delegaSinVentana({ firma: 'save:sensible', sesion: 'coord', destino: 'ses-a', estado: fs.mkdtempSync(path.join(os.tmpdir(), 'so-ds-')),
    perfil: () => ({ delegated_signing, owner_only: [], delegated_machines: [] }), huella: () => ({ huella: 'h' }) });
  assert.match(delega(['save']).motivo, /no delega «save:sensible»/);
  assert.match(delega(['save', 'save:sensible']).motivo, /delegated_machines/);
});

test('Ventana_NoLimpiaNiSensible_Firma (T8) @story-8.143 @ac-4 @ac-5', (t) => {
  const a = repo(t);
  escribir(a, 'scripts/lib/owner-window.js', 'a\n');
  const m = corridaLimpia([a], { stepsCompleted: ['start'] });
  const r = SO.antesDeFirmar({ via: 'ventana', marker: m, repos: [a], findings: [{ rule_id: 'X-C1', severity: 'CRITICAL', disposition: 'waived' }] });
  assert.strictEqual(r.codigo, 0, 'el dueño decide');
});

test('Delegada_SinCanal_Sale1 (T9) @story-8.143 @ac-6', (t) => {
  const a = repo(t);
  escribir(a, 'LEEME.md', 'cambiado\n');
  const m = corridaLimpia([a]);
  // la lista vacía (el perfil eligió «ninguno»): no hay por dónde avisar, y no se manda nada
  let llamado = false;
  const vacia = porDelegacion(m, { repos: [a], canales: () => ({ canales: [], origen: 'perfil', problema: null }), mandar: () => { llamado = true; return { resultados: [], entregado: true }; } });
  assert.strictEqual(vacia.codigo, 1, 'la lista vacía');
  assert.strictEqual(llamado, false, 'la lista vacía: no manda nada');
  // sin lista en el perfil: el canal de siempre del arnés (Telegram), como el resto de los avisos; vale sólo si entrega
  const porDefecto = () => ({ canales: ['telegram'], origen: 'antes', problema: null });
  const orden = [];
  const entregado = porDelegacion(m, { repos: [a], canales: porDefecto, orden });
  assert.strictEqual(entregado.codigo, 0, `sin lista en el perfil, entregado: ${entregado.motivo}`);
  assert.deepStrictEqual(entregado.canales, ['telegram']);
  assert.deepStrictEqual(orden.map((x) => x[0]), ['aviso'], 'avisó por el canal de siempre');
  const sinEntrega = porDelegacion(m, { repos: [a], canales: porDefecto, mandar: () => ({ resultados: [{ canal: 'telegram', entregado: false, motivo: 'sin bot' }], entregado: false }) });
  assert.strictEqual(sinEntrega.codigo, 1, 'sin lista en el perfil y sin entrega: no hay ok');
  const falla = porDelegacion(m, { repos: [a], mandar: () => ({ resultados: [{ canal: 'telegram', entregado: false, motivo: 'sin red' }], entregado: false }) });
  assert.strictEqual(falla.codigo, 1, 'el canal que falla');
  const ninguno = porDelegacion(m, { repos: [a], mandar: () => ({ resultados: [], entregado: true }) });
  assert.strictEqual(ninguno.codigo, 1, '«ningún canal» no es una entrega');
});

const HUELLA = 'a1b2c3d4e5f60718';
function casaConDesignada(t, { confirmada = true } = {}) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'save-ok-firmas-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const estado = path.join(casa, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.writeFileSync(path.join(estado, 'active', 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', startedAt: ANTES }));
  const d = { name: 'relay-designation', status: 'ok', ts: '2026-10-29T08:00:00.000Z', sesion: 'ses-coord', rol: 'coordinadora', quien: 'dueño', cita: 'Esta sesión es la coordinadora' };
  const lineas = [d];
  if (confirmada) lineas.push(DS.confirmationRecord(d, '2026-10-29T08:01:00.000Z'));
  fs.writeFileSync(path.join(estado, 'gates.log'), `${lineas.map((l) => JSON.stringify(l)).join('\n')}\n`);
  return { casa, estado };
}
// la coordinadora firma por el dueño sólo con approvals.relay_session en el perfil
const PERFIL = { relay_session: 'coordinadora', delegated_signing: ['save'], owner_only: [], delegated_machines: [{ id: HUELLA, label: 'Mac de prueba' }] };
const delega = (casa, estado, o = {}) => DS.delegaSinVentana({
  firma: 'save', sesion: o.sesion || 'ses-coord', destino: o.destino || 'ses-a', home: casa, estado,
  perfil: o.perfil || (() => PERFIL), huella: o.huella || (() => ({ huella: HUELLA })),
});

test('Save_OwnerOnly_O_SinDelegar_PideVentana (T10) @story-8.143 @ac-7', (t) => {
  const { casa, estado } = casaConDesignada(t);
  assert.strictEqual(delega(casa, estado).ok, true, 'con todo, se delega');
  const casos = [
    ['save en owner_only', () => ({ ...PERFIL, owner_only: ['save'] })],
    ['save fuera de delegated_signing', () => ({ ...PERFIL, delegated_signing: ['plan-approval'] })],
    ['un perfil que delega escape-phrases', () => ({ ...PERFIL, delegated_signing: ['escape-phrases'] })],
    ['un perfil ilegible', () => { throw new Error('roto'); }],
    ['delegated_signing que no es una lista', () => ({ ...PERFIL, delegated_signing: { save: true } })],
  ];
  for (const [nombre, perfil] of casos) assert.strictEqual(delega(casa, estado, { perfil }).ok, false, nombre);
});

test('ApproveSave_ForSession_OtraCorrida_Sale2 (T11) @story-8.143 @ac-8', () => {
  const vio = { storyId: '9.99', startedAt: ANTES };
  const r = (corrida) => ow.fijarDestino({ r: { destino: 'ses-a', via: 'delegacion', sesion: 'ses-coord', registro: { corrida: vio } }, propia: 'ses-coord', necesitaMarcador: true, leerMarcador: () => corrida, env: {} });
  assert.strictEqual(r({ storyId: '9.99', startedAt: ANTES }).codigo, 0, 'la misma corrida');
  assert.strictEqual(r({ storyId: '9.100', startedAt: ANTES }).codigo, 2, 'otra story');
  assert.strictEqual(r({ storyId: '9.99', startedAt: DESPUES }).codigo, 2, 'la misma story, cerrada y vuelta a abrir');
  assert.strictEqual(r(null).codigo, 2, 'sin corrida');
});

// 🔴 Falla con: el paso de preparar el pull request que vuelve a pedir la constancia del ok, o que deja que un mensaje de otra
// sesión saltee la ventana de permiso.
test('PrepareCommit_GuardarEnLaVentana (T15) @story-8.143 @ac-9', () => {
  const texto = fs.readFileSync(path.join(__dirname, '..', '..', 'steps', 'step-11-prepare-commit.md'), 'utf8');
  assert.doesNotMatch(texto, /save-check|approve-save/, 'sin la constancia del ok');
  assert.match(texto, /ventana de permiso/i);
  assert.match(texto, /cada pull request/i);
  assert.match(texto, /otra sesión no saltean la ventana/i);
  assert.match(texto, /marker\.js clear[^\n]*después del último push/i);
});

test('Sensible_NombreConCaracteresEspeciales_SeEscapa (T25) @story-8.143 @ac-5', () => {
  // cada nombre entra a la expresión escapado entero: la barra invertida, el punto y los demás valen por sí mismos
  assert.strictEqual(SO.requiereSensible("require('./a\\b.js')", ['a\\b.js']), true, 'con barra invertida');
  assert.strictEqual(SO.requiereSensible("require('./ab.js')", ['a\\b.js']), false, 'la barra no se come la letra');
  assert.strictEqual(SO.requiereSensible("require('./notifyxjs')", ['notify.x.js']), false, 'el punto no es cualquier carácter');
  assert.strictEqual(SO.requiereSensible("require('./a+b')", ['a+b.js']), true, 'el más, literal');
  assert.strictEqual(SO.requiereSensible("require('./aab')", ['a+b.js']), false, 'el más no repite');
  assert.strictEqual(SO.requiereSensible("require('../lib/notify')"), true, 'con la lista del catálogo, sin .js');
});

test('Guiones_SaveCheckYApproveSave_SusSalidas (T24) @story-8.143 @ac-1 @ac-3', (t) => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'save-ok-guion-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const activos = path.join(casa, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activos, { recursive: true });
  const env = { ...process.env, HOME: casa, CLAUDE_CODE_SESSION_ID: 'ses-a' };
  for (const k of ['TYCON_HOME', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'NODE_TEST_CONTEXT']) delete env[k];
  const correr = (...args) => spawnSync(process.execPath, [MARKER, ...args], { encoding: 'utf8', env });
  assert.strictEqual(correr('save-check').status, 1, 'sin ejecución abierta');
  assert.strictEqual(correr('save-check', '--push', 'origin').status, 2, '--push sin rama');
  const corrida = { sessionId: 'ses-a', storyId: '9.99', startedAt: ANTES, lastTouch: new Date().toISOString() };
  fs.writeFileSync(path.join(activos, 'ses-a.json'), JSON.stringify({ ...corrida, saveOk: { storyId: '9.98', startedAt: ANTES, huellas: [] } }));
  const otra = correr('save-check');
  assert.strictEqual(otra.status, 1);
  assert.match(otra.stderr, /otra corrida/);
  for (const op of ['--quote', '--relayed-by', '--ok']) {
    const r = correr('approve-save', op, 'ok de guardar');
    assert.strictEqual(r.status, 1, op);
    assert.match(r.stderr, /no dan el ok de guardar/, op);
  }
});

// ── lo que confirmó el pase adversarial (una prueba por clase; las de dejar pasar algo sensible, primero) ──────────

test('Sensible_RutaConAcentos_SeVe (T16) @story-8.143 @ac-5', (t) => {
  const a = repo(t, { 'LEEME.md': 'z\n', 'scripts/production/config.json': '{}\n' });
  escribir(a, 'señales.js', "const s = require('./scripts/lib/signatures.js');\n");
  escribir(a, 'scripts/production/configuración.json', '{}\n');
  const ver = () => SO.sensibles({ repos: [a] }).map((x) => x.archivo).sort();
  assert.deepStrictEqual(ver(), ['scripts/production/configuración.json', 'señales.js'], 'sin seguimiento');
  sh(a, 'add', '-A');
  sh(a, 'commit', '-qm', 'con acentos');
  assert.deepStrictEqual(ver(), ['scripts/production/configuración.json', 'señales.js'], 'commiteados');
});

test('Repos_LosDeFilesToModify_Entran (T17) @story-8.143 @ac-2', (t) => {
  const a = repo(t);
  const b = repo(t, { 'skills/tycon-pipeline/scripts/marker.js': 'x\n' });
  escribir(b, 'skills/tycon-pipeline/scripts/marker.js', 'cambiado por consola\n');
  escribir(a, 'specs/story-9.99.md', `---\nstory_id: "9.99"\nfiles_to_modify:\n  - ${b}/skills/tycon-pipeline/scripts/marker.js   # el guion\n  - specs/story-9.99.md\n---\n\n# 9.99\n`);
  const marker = corridaLimpia([a], { fileEvents: [] });
  const repos = SO.reposDeLaCorrida({ marker, hermanos: [] });
  assert.ok(repos.includes(b), `el repo que nombra files_to_modify entra: ${JSON.stringify(repos)}`);
  assert.ok(SO.sensibles({ repos }).some((x) => x.repo === b), 'y su cambio sensible se ve');
  // las otras formas de la lista: sin sangría, en línea, entre comillas con espacios; y la story que no está, tira
  const st = path.join(a, 'specs', 'story-9.99.md');
  fs.writeFileSync(st, `---\nfiles_to_modify:\n- ${b}/uno.js\nfiles_to_create: [${b}/dos.js, "${b}/con espacio/tres.js"]\n---\n`);
  assert.deepStrictEqual(SO.rutasDeclaradas(st), [`${b}/uno.js`, `${b}/dos.js`, `${b}/con espacio/tres.js`]);
  assert.throws(() => SO.rutasDeclaradas(path.join(a, 'specs', 'no-esta.md')), /ENOENT/);
});

test('Exenciones_SesionAdoptada_SeVen (T18) @story-8.143 @ac-4', () => {
  const story = '/repos/hm/specs/story-9.99.md';
  const marker = { sessionId: 'NUEVA', adoptedFrom: 'VIEJA', storyId: '9.99', startedAt: ANTES, storyPath: story };
  const lineas = [
    { name: 'runtime-waiver-signed', destino: 'VIEJA', ts: DESPUES },
    { name: 'escape:force-manual-signed', destino: 'OTRA', storyPath: story, ts: DESPUES },
    { name: 'critical-waiver-signed', destino: 'OTRA', storyPath: '/repos/hm/specs/story-1.1.md', ts: DESPUES },
    { name: 'critical-waiver-signed', ts: DESPUES, resumen: 'sin destino' },
  ];
  const vistas = SO.exencionesDeLaCorrida(lineas, marker).map((g) => g.resumen || g.name).sort();
  assert.deepStrictEqual(vistas, ['escape:force-manual-signed', 'runtime-waiver-signed', 'sin destino'], 'la de la sesión vieja, la de la story y la sin destino; la de otra story, no');
});

// 🔴 Falla con: un registro desmedido que se da por leído; una exención de más atrás dejaría dar el ok por delegación.
test('Exenciones_RegistroDeMasDe128MB_NoSeDaPorLeido', (t) => {
  for (const enorme of ['gates.log', 'signatures.jsonl']) {
    const { casa, estado } = casaConDesignada(t);
    // un archivo disperso: pesa 129 MB y no ocupa disco
    fs.closeSync(fs.openSync(path.join(estado, enorme), 'a'));
    fs.truncateSync(path.join(estado, enorme), 129 * 1024 * 1024);
    const r = spawnSync(process.execPath, ['-e', `require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'marker-signatures.js'))}).firmasDeLaCorrida({ sessionId: 'ses-a' })`],
      { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: casa, USERPROFILE: casa } });
    assert.match(r.stderr, new RegExp(`${enorme.replace('.', '\\.')} pasa de 128 MB`), enorme);
  }
});

test('UltimoCambio_RenombreYSacarDelIndice_NoSeFechanPorElDisco (T19) @story-8.143 @ac-4', (t) => {
  for (const [nombre, mover] of [
    ['git mv', (d) => sh(d, 'mv', 'a.js', 'c.js')],
    ['git rm --cached', (d) => sh(d, 'rm', '-q', '--cached', 'a.js')],
  ]) {
    const a = repo(t, { 'a.js': 'module.exports = 1;\n', 'b.js': "require('./a.js');\n" });
    mover(a);
    const r = porDelegacion(corridaLimpia([a]), { repos: [a] });
    assert.strictEqual(r.codigo, 2, nombre);
    assert.match(r.motivo, /pruebas/, `${nombre}: ${r.motivo}`);
  }
});

test('Sensible_LosQueVerificanFirmas_EnLaLista (T20) @story-8.143 @ac-5', (t) => {
  const archivos = ['skills/tycon-pipeline/scripts/dispatch.js', 'skills/tycon-pipeline/scripts/on-frontmatter-write.js',
    'skills/tycon-pipeline/scripts/on-dod-evidence-guard.js', 'skills/tycon-pipeline/scripts/lib/story-skill-gate-io.js',
    'skills/tycon-pipeline/scripts/e2e-setup.js'];
  for (const f of archivos) {
    const a = repo(t, { [f]: 'x\n' });
    escribir(a, f, 'sin el control de la firma\n');
    assert.ok(SO.sensibles({ repos: [a] }).some((x) => x.archivo === f), f);
  }
});

test('Sensible_MainAdelantado_NoCuentaLoDeMain (T21) @story-8.143 @ac-5', (t) => {
  const a = repo(t, { 'scripts/lib/signatures.js': 'x\n', 'app.js': '1\n' });
  sh(a, 'checkout', '-q', 'main');
  escribir(a, 'scripts/lib/signatures.js', 'cambio de main\n');
  sh(a, 'commit', '-qam', 'main avanza');
  sh(a, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  sh(a, 'checkout', '-q', 'story/la-prueba');
  escribir(a, 'app.js', '2\n');
  assert.deepStrictEqual(SO.sensibles({ repos: [a] }), [], 'la story sólo toca app.js');
});

test('ApproveSave_SuConstancia_NoInvalidaElOk (T22) @story-8.143 @ac-2 @ac-3', (t) => {
  const a = repo(t);
  escribir(a, 'LEEME.md', 'cambiado\n');
  const saveOk = { storyId: '9.99', startedAt: ANTES, huellas: SO.huellas([a]) };
  // lo que approve-save escribe después de la firma: la aprobación y los hallazgos de la corrida en el repo de la story
  escribir(a, '.advisors/pipeline-runs/9.99-x/approvals.jsonl', '{"que":"el ok de guardar"}\n');
  escribir(a, '.advisors/pipeline-runs/9.99-x/findings.json', '[]\n');
  const r = SO.vigente({ saveOk, repoActual: a });
  assert.strictEqual(r.ok, true, r.motivo);
  // pero un guion puesto en la carpeta de la evidencia sí cambia la huella, y es sensible
  escribir(a, '.advisors/pipeline-runs/9.99-x/atajo.js', 'module.exports = 1;\n');
  assert.strictEqual(SO.vigente({ saveOk, repoActual: a }).ok, false, 'un .js en .advisors no es evidencia');
  assert.ok(SO.sensibles({ repos: [a] }).some((x) => x.archivo === '.advisors/pipeline-runs/9.99-x/atajo.js'));
});

test('Delegada_LoQueEscribeElPipeline_NoEsCambioDeCodigo (T23) @story-8.143 @ac-4', (t) => {
  const a = repo(t);
  escribir(a, 'LEEME.md', 'cambiado\n');
  // después de las pruebas y del pase: los hallazgos, la story en review (y commiteada), y la evidencia proyectada
  fs.mkdirSync(path.join(a, '.advisors', 'pipeline-runs', '9.99-x'), { recursive: true });
  fs.writeFileSync(path.join(a, '.advisors', 'pipeline-runs', '9.99-x', 'findings.json'), '[]\n');
  fs.mkdirSync(path.join(a, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(a, 'specs', 'story-9.99.md'), '---\nstatus: review\n---\n');
  sh(a, 'add', 'specs/story-9.99.md');
  sh(a, 'commit', '-qm', 'la story en review');
  const r = porDelegacion(corridaLimpia([a]), { repos: [a] });
  assert.strictEqual(r.codigo, 0, r.motivo);
  // un yaml de CI cambiado después de las pruebas sí es cambio de código, también sin repoPath en el marcador
  const ci = repo(t);
  fs.mkdirSync(path.join(ci, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(ci, '.github', 'workflows', 'ci.yml'), 'on: push\n');
  for (const m of [corridaLimpia([ci]), corridaLimpia([ci], { repoPath: undefined })]) {
    const r2 = porDelegacion(m, { repos: [ci] });
    assert.strictEqual(r2.codigo, 2, r2.motivo);
    assert.match(r2.motivo, /pruebas/);
  }
});

test('ApproveSave_SpecsYTasks_NoVencenElOk (T26)', (t) => {
  const a = repo(t, { 'LEEME.md': 'hola\n', 'specs/story-9.99.md': '---\nstatus: in-progress\n---\n', 'app.js': '1\n' });
  escribir(a, 'app.js', '2\n');
  otroSegundo(a, 'app.js');
  const saveOk = { storyId: '9.99', startedAt: ANTES, huellas: SO.huellas([a]) };
  // el papeleo de la story después del ok: su estado, una tabla de tareas, un dato
  escribir(a, 'specs/story-9.99.md', '---\nstatus: review\n---\n');
  escribir(a, 'tasks/todo.md', '- [x] hecho\n');
  escribir(a, 'specs/qa/9.99-pasos.json', '{}\n');
  escribir(a, 'tasks/medicion.jsonl', '{}\n');
  sh(a, 'add', '-A');
  sh(a, 'commit', '-qm', 'la story y el papeleo');
  let r = SO.vigente({ saveOk, repoActual: a });
  assert.strictEqual(r.ok, true, r.motivo);
  // un guion en specs/ o en tasks/ es código: vence el ok
  escribir(a, 'specs/atajo.js', 'module.exports = 1;\n');
  r = SO.vigente({ saveOk, repoActual: a });
  assert.strictEqual(r.ok, false, 'un .js en specs/ es código');
  fs.rmSync(path.join(a, 'specs', 'atajo.js'));
  escribir(a, 'tasks/x.sh', 'echo\n');
  assert.strictEqual(SO.vigente({ saveOk, repoActual: a }).ok, false, 'un .sh en tasks/ es código');
  fs.rmSync(path.join(a, 'tasks', 'x.sh'));
  // y el código, como siempre
  escribir(a, 'app.js', '3\n');
  otroSegundo(a, 'app.js', 2);
  assert.strictEqual(SO.vigente({ saveOk, repoActual: a }).ok, false, 'cambiar el código vence el ok');
});

test('Papeleo_SpecsYTasks_NoEsCambioDeCodigo_NiSensible (T27)', (t) => {
  const a = repo(t);
  escribir(a, 'specs/story-9.99.md', 'x\n');
  escribir(a, 'tasks/todo.md', 'x\n');
  assert.deepStrictEqual(SO.sensibles({ repos: [a] }), []);
  // un archivo de la lista sensible sigue pidiendo su propio ok aunque esté al lado del papeleo
  escribir(a, 'scripts/lib/signatures.js', 'x\n');
  assert.ok(SO.sensibles({ repos: [a] }).some((x) => x.archivo === 'scripts/lib/signatures.js'));
});

test('ApproveSave_PapeleoQueCargaAlgo_VenceElOk (T28)', (t) => {
  // lo que una herramienta carga o lo que está en la lista sensible, aunque viva en specs/ o tasks/ y sea .json o .md
  const casos = ['specs/.claude/settings.json', 'tasks/hooks.json', 'specs/team-profile.json', 'specs/package.json',
    'tasks/tsconfig.build.json', 'specs/.claude/commands/atajo.md', 'specs/X.MD'];
  for (const f of casos) {
    const a = repo(t);
    const saveOk = { storyId: '9.99', startedAt: ANTES, huellas: SO.huellas([a]) };
    escribir(a, f, '{"x":1}\n');
    assert.strictEqual(SO.vigente({ saveOk, repoActual: a }).ok, false, `${f} vence el ok`);
  }
  // un enlace en specs/ que se reapunta después del ok
  const a = repo(t);
  escribir(a, 'specs/dato.md', 'a\n');
  escribir(a, 'specs/otro.md', 'b\n');
  fs.symlinkSync('dato.md', path.join(a, 'specs', 'enlace.md'));
  const saveOk = { storyId: '9.99', startedAt: ANTES, huellas: SO.huellas([a]) };
  fs.unlinkSync(path.join(a, 'specs', 'enlace.md'));
  fs.symlinkSync('otro.md', path.join(a, 'specs', 'enlace.md'));
  assert.strictEqual(SO.vigente({ saveOk, repoActual: a }).ok, false, 'reapuntar un enlace vence el ok');
});

test('ApproveSave_PapeleoAnidado_NoEsPapeleo (T29)', (t) => {
  // sólo specs/ y tasks/ de la raíz del repo: una carpeta specs/ de otro lado es código
  const a = repo(t);
  const saveOk = { storyId: '9.99', startedAt: ANTES, huellas: SO.huellas([a]) };
  escribir(a, 'app/specs/datos.json', '{}\n');
  assert.strictEqual(SO.vigente({ saveOk, repoActual: a }).ok, false);
});

/** Un `git init` sin ningún commit en una carpeta temporal: el repo de juguete que una corrida usa para medir algo. */
function juguete(t) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'save-ok-juguete-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  sh(d, 'init', '-q', '-b', 'main');
  escribir(d, 'medir.js', 'module.exports = 1;\n');
  return d;
}

// T30 Firma_RepoSinMedir_FrenaEnTodaVia
// 🔴 Falla con: un ok firmado en la ventana o en la terminal con un repo que no se pudo medir, que después no valida
// nunca, o un motivo que no nombra el repo.
test('ApproveSave_RepoSinMedir_FrenaEnTodaVia (T30)', (t) => {
  const a = repo(t);
  const roto = juguete(t);
  for (const via of ['ventana', 'terminal', 'delegacion']) {
    const r = SO.antesDeFirmar({ via, marker: corridaLimpia([a]), repos: [a, roto], canales: canalQueEntrega, mandar: entrega([]) });
    assert.strictEqual(r.codigo, 2, `${via}: no firma`);
    assert.match(r.motivo, new RegExp(`${roto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: no pude medirlo`), `${via}: nombra el repo`);
  }
});

// T31 Repos_GitInitEnCarpetaTemporal_NoEntra
// 🔴 Falla con: el repo de juguete de una carpeta temporal en el ok, sólo porque una edición de la corrida lo tocó; o un
// hermano declarado que queda afuera por vivir en una carpeta temporal.
test('Repos_GitInitEnCarpetaTemporal_NoEntra (T31)', (t) => {
  const a = repo(t, { 'LEEME.md': 'hola\n', 'specs/story-9.99.md': '---\nstory_id: "9.99"\n---\n' });
  const toy = juguete(t);
  const marker = corridaLimpia([a], { fileEvents: [{ path: path.join(a, 'LEEME.md'), ts: ANTES, code: true }, { path: path.join(toy, 'medir.js'), ts: ANTES, code: true }] });
  assert.deepStrictEqual(SO.reposDeLaCorrida({ marker, hermanos: [] }), [a], 'el de la story sí; el de juguete no');
  // un clon o un worktree de un repo real (con `origin`) en una carpeta temporal sí entra: si no, trabajar ahí lo
  // sacaría del control de lo sensible
  const clon = repo(t);
  sh(clon, 'remote', 'add', 'origin', 'https://example.com/acme/harness.git');
  escribir(clon, 'trabajo.js', 'module.exports = 3;\n');
  const conClon = corridaLimpia([a], { fileEvents: [...marker.fileEvents, { path: path.join(clon, 'trabajo.js'), ts: ANTES, code: true }] });
  assert.deepStrictEqual(SO.reposDeLaCorrida({ marker: conClon, hermanos: [] }).sort(), [a, clon].sort(), 'el clon con origin entra');
  // declarado como hermano, entra aunque viva en una carpeta temporal
  const hermano = repo(t);
  escribir(hermano, 'LEEME.md', 'cambiado\n');
  assert.deepStrictEqual(SO.reposDeLaCorrida({ marker, hermanos: [hermano] }).sort(), [a, hermano].sort());
});

// Repos_FallaDeGitEnCarpetaTemporal_Entra
// 🔴 Falla con: un repo de una carpeta temporal que queda fuera del ok porque git no pudo contestar si tiene `origin`
// (salida 128), leído igual que «no tiene origin» (salida 2): ante la duda, el repo entra.
test('Repos_FallaDeGitEnCarpetaTemporal_Entra', { skip: process.platform === 'win32' }, (t) => {
  const a = repo(t, { 'LEEME.md': 'hola\n', 'specs/story-9.99.md': '---\nstory_id: "9.99"\n---\n' });
  const toy = juguete(t);
  const marker = corridaLimpia([a], { fileEvents: [{ path: path.join(a, 'LEEME.md'), ts: ANTES, code: true }, { path: path.join(toy, 'medir.js'), ts: ANTES, code: true }] });
  gitQueFalla(t, 'remote get-url origin ');
  assert.deepStrictEqual(SO.reposDeLaCorrida({ marker, hermanos: [] }).sort(), [a, toy].sort(), 'sin saber si tiene origin, entra');
});

// Las copias donde la carpeta de git vive en otro lado: el clon (adentro), su worktree (en el clon) y el de un clon pelado
function copiesOf(t) {
  const clone = repo(t, { 'LEEME.md': 'hola\n', 'specs/story-9.99.md': '---\nstory_id: "9.99"\n---\n' });
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'save-ok-copias-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [worktree, bare, ofBare] = ['worktree', 'bare.git', 'of-bare'].map((n) => path.join(dir, n));
  sh(clone, 'worktree', 'add', '-q', '-b', 'story/copia', worktree);
  sh(clone, 'clone', '-q', '--bare', clone, bare);
  sh(bare, 'worktree', 'add', '-q', '-b', 'story/pelado', ofBare);
  return { clone, worktree, ofBare };
}
/** El exclude de una copia, donde git dice que está, con un renglón nuevo. */
function editedExclude(copy) {
  const f = path.normalize(sh(copy, 'rev-parse', '--path-format=absolute', '--git-path', 'info/exclude'));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, 'suelto.txt\n');
  return f;
}

// Repos_ArchivoDeAdentroDeGitAnotado_NoTraba
// 🔴 Falla con: una ejecución que tiene anotado el exclude de su copia y no puede ubicar sus repos («must be run in a work
// tree»): «Preparar el pull request» no cierra nunca, y ningún comando saca esa anotación.
test('Repos_ArchivoDeAdentroDeGitAnotado_NoTraba', (t) => {
  for (const [name, copy] of Object.entries(copiesOf(t))) {
    const marker = corridaLimpia([copy]);
    const exclude = editedExclude(copy);
    // en Windows, la herramienta anota la ruta con `\` o con `/`
    for (const p of [exclude, exclude.split(path.sep).join('/')]) marker.fileEvents.push({ path: p, ts: ANTES, code: false });
    assert.deepStrictEqual(SO.reposDeLaCorrida({ marker, hermanos: [] }), [copy], name);
    escribir(copy, 'specs/story-9.99.md', `---\nstory_id: "9.99"\nfiles_to_modify:\n  - "${exclude}"\n---\n`);
    assert.deepStrictEqual(SO.reposDeLaCorrida({ marker, hermanos: [] }), [copy], `${name}, declarado en la historia`);
  }
});

// Repos_ClonMarcadoComoPelado_SigueFrenando
// 🔴 Falla con: el trabajo de un repo hermano que queda fuera de la foto sin decirlo. Con `core.bare` puesto en un clon
// común, git contesta por cada archivo de trabajo lo mismo que adentro de `.git`: ahí no poder ubicarlo sigue frenando.
test('Repos_ClonMarcadoComoPelado_SigueFrenando', (t) => {
  const { clone } = copiesOf(t);
  const sibling = repo(t);
  escribir(sibling, 'trabajo.js', 'module.exports = 4;\n');
  sh(sibling, 'config', 'core.bare', 'true');
  const marker = corridaLimpia([clone], { fileEvents: [{ path: path.join(sibling, 'trabajo.js'), ts: ANTES, code: true }] });
  assert.throws(() => SO.reposDeLaCorrida({ marker, hermanos: [] }), /no pude preguntarle a git/);
});

// OtraSesion_ArchivoDeAdentroDeGit_SigueAvisando
// 🔴 Falla con: dejar de anotar lo de adentro de `.git`. Es la carpeta que comparten todas las copias del repo, y el aviso
// de que otra sesión ya tocó ese archivo (un gancho, el exclude) sale de esa anotación.
test('OtraSesion_ArchivoDeAdentroDeGit_SigueAvisando', (t) => {
  const { clone } = copiesOf(t);
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'save-ok-casa-')));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const active = path.join(home, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(active, { recursive: true });
  fs.writeFileSync(path.join(active, 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', repoPath: clone, filesTouched: [], fileEvents: [] }));
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  delete env.TYCON_HOME;
  const gitHook = path.join(clone, '.git', 'hooks', 'pre-commit');
  escribir(clone, '.git/hooks/pre-commit', '#!/bin/sh\n');
  const run = (script, sessionId) => spawnSync(process.execPath, [path.join(__dirname, '..', script)], {
    input: JSON.stringify({ tool_name: 'Edit', session_id: sessionId, tool_input: { file_path: gitHook } }), encoding: 'utf8', env, windowsHide: true,
  });
  assert.strictEqual(run('on-edit.js', 'ses-a').status, 0);
  assert.match(run('on-write-collision.js', 'ses-b').stdout, /ya fue tocado por otra sesión/);
});

// T32 Ok_NoCubreElRepoTemporal
// 🔴 Falla con: el repo que quedó afuera de la corrida cubierto por su ok: mover el trabajo a una carpeta temporal
// saltearía el ok de guardar. Un commit o un push ahí pide su propio ok.
test('ApproveSave_ElRepoTemporal_PideSuPropioOk (T32)', (t) => {
  const a = repo(t, { 'LEEME.md': 'hola\n', 'specs/story-9.99.md': '---\nstory_id: "9.99"\n---\n' });
  const toy = repo(t);
  escribir(toy, 'trabajo.js', 'module.exports = 2;\n');
  const marker = corridaLimpia([a], { fileEvents: [{ path: path.join(a, 'LEEME.md'), ts: ANTES, code: true }, { path: path.join(toy, 'trabajo.js'), ts: ANTES, code: true }] });
  const repos = SO.reposDeLaCorrida({ marker, hermanos: [] });
  assert.ok(!repos.includes(toy), 'el repo temporal no entra en la corrida');
  const r = SO.antesDeFirmar({ via: 'ventana', marker, repos });
  assert.strictEqual(r.codigo, 0, r.motivo);
  const saveOk = SO.constancia({ marker, via: 'ventana', previo: r, ahora: DESPUES });
  assert.strictEqual(SO.vigente({ saveOk, repoActual: a }).ok, true, 'el ok vale para el repo de la story');
  const commit = SO.vigente({ saveOk, repoActual: toy });
  assert.strictEqual(commit.ok, false, 'un commit en el repo temporal no lo cubre el ok');
  assert.match(commit.motivo, /no está en el ok de guardar/);
  const push = SO.vigente({ saveOk, repoActual: toy, push: { remoto: 'origin', rama: 'story/la-prueba' } });
  assert.strictEqual(push.ok, false, 'un push desde el repo temporal tampoco');
});

// T11 Huella_TrozosDeMemoria_SonPapeleo
// 🔴 Falla con: el ok vencido por la memoria que el gancho exporta después del ok (cada commit pediría otro ok), o la
// configuración de la memoria tratada como papeleo (un cambio que carga algo pasaría sin ok).
test('Huella_TrozosDeMemoria_SonPapeleo (T11) @story-8.151 @ac-11', (t) => {
  const a = repo(t, { 'LEEME.md': 'hola\n', '.engram/config.json': '{"project":"acme"}\n', '.engram/chunks/a.jsonl.gz': 'uno' });
  const saveOk = { storyId: '9.99', startedAt: ANTES, huellas: SO.huellas([a]) };
  escribir(a, '.engram/chunks/a.jsonl.gz', 'dos');
  escribir(a, '.engram/chunks/b.jsonl.gz', 'nuevo');
  let r = SO.vigente({ saveOk, repoActual: a });
  assert.strictEqual(r.ok, true, `un trozo de memoria no vence el ok: ${r.motivo}`);
  // sólo los trozos: otro archivo en la carpeta de los trozos es otra cosa
  escribir(a, '.engram/chunks/c.js', 'module.exports = 1;\n');
  assert.strictEqual(SO.vigente({ saveOk, repoActual: a }).ok, false, 'un .js entre los trozos vence el ok');
  fs.rmSync(path.join(a, '.engram', 'chunks', 'c.js'));
  escribir(a, '.engram/config.json', '{"project":"otro"}\n');
  otroSegundo(a, '.engram/config.json');
  r = SO.vigente({ saveOk, repoActual: a });
  assert.strictEqual(r.ok, false, 'la configuración de la memoria vence el ok');
  assert.ok(SO.esPapeleoDeLaHuella('.engram/chunks/x.jsonl.gz', '100644'));
  assert.ok(!SO.esPapeleoDeLaHuella('.engram/chunks/x.jsonl.gz', '120000'), 'un enlace no es papeleo');
  assert.ok(!SO.esPapeleoDeLaHuella('.engram/config.json', '100644'));
  assert.strictEqual(typeof SO.tieneCambios, 'function', 'tieneCambios se exporta');
});

// Huella_ExencionDeRuntime_EsPapeleo
// 🔴 Falla con: una exención de runtime anotada después de la última vuelta (`.tycon/runtime-waivers.jsonl`) vence el ok
// y pide otra vuelta; o la excepción abre otras carpetas ocultas, otro archivo de `.tycon/` o un enlace.
test('Huella_ExencionDeRuntime_EsPapeleo — la exención anotada tras la última vuelta no pide otra', (t) => {
  const a = repo(t, { 'LEEME.md': 'hola\n', '.tycon/runtime-waivers.jsonl': '' });
  const saveOk = { storyId: '9.99', startedAt: ANTES, huellas: SO.huellas([a]) };
  escribir(a, '.tycon/runtime-waivers.jsonl', '{"story":"9.99","ac":"AC-3"}\n');
  let r = SO.vigente({ saveOk, repoActual: a });
  assert.strictEqual(r.ok, true, `la exención no vence el ok: ${r.motivo}`);
  escribir(a, '.tycon/production.json', '{}\n');
  r = SO.vigente({ saveOk, repoActual: a });
  assert.strictEqual(r.ok, false, 'otro archivo de .tycon/ sí vence el ok');
  assert.ok(SO.esPapeleoDeLaHuella('.tycon/runtime-waivers.jsonl', '100644'));
  assert.ok(!SO.esPapeleoDeLaHuella('.tycon/runtime-waivers.jsonl', '120000'), 'un enlace no es papeleo');
  for (const rel of ['.tycon/runtime-waivers.json', '.tycon/otras.jsonl', 'sub/.tycon/runtime-waivers.jsonl', '.github/runtime-waivers.jsonl', '.tycon/x/runtime-waivers.jsonl']) {
    assert.ok(!SO.esPapeleoDeLaHuella(rel, '100644'), rel);
  }
});

/** El gancho pre-commit del repo, en una carpeta fuera de él (`core.hooksPath` local): `cuerpo` es bash. */
function gancho(t, d, cuerpo) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'save-ok-gancho-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'pre-commit'), `#!/usr/bin/env bash\n${cuerpo}\n`, { mode: 0o755 });
  sh(d, 'config', 'core.hooksPath', dir);
}

// 🔴 Falla con: un control del commit que frena después del ok (el «Sí» se pierde y hay que firmar otra vez), o un
// chequeo que mira el índice de la persona en vez de lo que guardaría el commit (lo sin seguimiento incluido).
test('ControlesDelCommit_UnControlQueFrena_NoSeFirma', (t) => {
  const a = repo(t);
  gancho(t, a, 'if git diff --cached -U0 | grep -q PROHIBIDO; then echo "datos estables: PROHIBIDO en lo que se guarda" >&2; exit 1; fi');
  escribir(a, 'nuevo.js', '// PROHIBIDO\n');            // sin seguimiento: el commit de todo lo lleva
  const indice = fs.readFileSync(path.join(a, '.git', 'index'));
  for (const via of ['ventana', 'terminal']) {
    const r = SO.antesDeFirmar({ via, marker: corridaLimpia([a]), repos: [a] });
    assert.strictEqual(r.codigo, 2, `${via}: ${r.motivo}`);
    assert.match(r.motivo, /los controles del commit[\s\S]*datos estables: PROHIBIDO/);
  }
  assert.deepStrictEqual(fs.readFileSync(path.join(a, '.git', 'index')), indice, 'el índice de la persona no se tocó');
  escribir(a, 'nuevo.js', '// permitido\n');
  const r = SO.antesDeFirmar({ via: 'ventana', marker: corridaLimpia([a]), repos: [a] });
  assert.strictEqual(r.codigo, 0, r.motivo);
});

// 🔴 Falla con: un control que escribe en el repo durante el chequeo (el ok nacería vencido), o el aviso de sólo
// lectura que no le llega al gancho.
test('ControlesDelCommit_SoloLectura_YLoQueEscribeNoSeFirma', (t) => {
  const a = repo(t);
  escribir(a, 'LEEME.md', 'cambiado\n');
  gancho(t, a, '[ "${TYCON_PRECOMMIT_READ_ONLY:-}" = 1 ] || { echo regenerado > generado.html; git add generado.html; }');
  const antes = SO.huella(a).arbol;
  let r = SO.antesDeFirmar({ via: 'ventana', marker: corridaLimpia([a]), repos: [a] });
  assert.strictEqual(r.codigo, 0, r.motivo);
  assert.ok(!fs.existsSync(path.join(a, 'generado.html')), 'con el aviso de sólo lectura el gancho no escribe');
  assert.strictEqual(SO.huella(a).arbol, antes);
  gancho(t, a, 'echo regenerado > generado.html');
  r = SO.antesDeFirmar({ via: 'ventana', marker: corridaLimpia([a]), repos: [a] });
  assert.strictEqual(r.codigo, 2);
  assert.match(r.motivo, /cambiaron el repo \(generado\.html\)/);
});

// 🔴 Falla con: un control colgado tomado por verde, o un repo sin gancho que no se puede firmar.
test('ControlesDelCommit_ColgadoNiega_SinGanchoPasa', (t) => {
  const a = repo(t);
  escribir(a, 'LEEME.md', 'cambiado\n');
  sh(a, 'config', 'core.hooksPath', path.join(a, '.git', 'sin-ganchos'));
  assert.strictEqual(SO.controlesDelCommit({ repos: [a] }).codigo, 0, 'sin gancho no hay nada que frene');
  gancho(t, a, 'sleep 5');
  const r = SO.controlesDelCommit({ repos: [a], timeoutMs: 500 });
  assert.strictEqual(r.codigo, 2);
  assert.match(r.motivo, /no terminaron/);
});

// 🔴 Falla con: un corte que alcanza sólo a git (lo que lanzó el gancho sigue vivo después de la respuesta, con la carpeta
// del repo tomada), o uno que se lleva también el gancho de otro guardado que corre a la vez. En Windows no se corta lo
// que lanzó el gancho (sus números no quedan reservados entre leerlos y cortar): falla con un motivo que no lo dice, o con
// un corte que se lo lleva igual.
test('ControlesDelCommit_AlVencerElPlazo_CortaLoQueLanzoSuGancho_YNoElDeOtro_EnWindowsLoDice', async (t) => {
  const vive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };
  const lanzado = "require('fs').writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => {}, 120000)";
  const conGancho = () => {
    const d = repo(t);
    escribir(d, 'LEEME.md', 'cambiado\n');
    const pidFile = path.join(d, '.git', 'lanzado.pid');
    // sin la salida del gancho, para que nadie lo espere por ella; y no es lo último, para que bash no se convierta en él
    gancho(t, d, `"${R.slashPath(process.execPath)}" -e "${lanzado}" "${R.slashPath(pidFile)}" > /dev/null 2>&1\ntrue`);
    return { d, pid: () => { try { return Number(fs.readFileSync(pidFile, 'utf8')); } catch (_) { return 0; } } };
  };
  const otro = conGancho();
  const guardado = spawn(process.execPath, ['-e', 'require(process.argv[1]).controlesDelCommit({ repos: [process.argv[2]] })', path.join(__dirname, '..', 'lib', 'save-ok.js'), otro.d], { stdio: 'ignore' });
  const termino = new Promise((ok) => { guardado.on('close', ok); });
  const a = conGancho();
  try {
    await esperarHasta(() => otro.pid() > 0, { que: 'el gancho del otro guardado arrancó', tope: 60000 });
    // el plazo cuenta desde antes del gancho: en una máquina cargada puede vencer sin que el gancho haya llegado a lanzarlo
    let r;
    for (const timeoutMs of [2000, 8000, 30000]) {
      r = SO.controlesDelCommit({ repos: [a.d], timeoutMs });
      if (a.pid()) break;
    }
    assert.ok(a.pid() > 0, 'el gancho llegó a lanzarlo');
    assert.strictEqual(r.codigo, 2);
    assert.match(r.motivo, /no terminaron en \d+ s \(ETIMEDOUT\)/);
    if (process.platform === 'win32') {
      assert.ok(r.motivo.endsWith(SO.SIGUE_EN_WINDOWS), r.motivo);
      assert.match(SO.SIGUE_EN_WINDOWS, /puede seguir corriendo/);
      assert.ok(vive(a.pid()), 'en Windows lo que lanzó el gancho no se corta');
    } else {
      assert.ok(!r.motivo.includes(SO.SIGUE_EN_WINDOWS), r.motivo);
      // recién cortado, el sistema puede tardar un instante en darlo por terminado
      for (let i = 0; i < 40 && vive(a.pid()); i += 1) await new Promise((ok) => { setTimeout(ok, 50); });
      assert.ok(!vive(a.pid()), `lo que lanzó el gancho (${a.pid()}) sigue vivo después del corte`);
    }
    assert.ok(vive(otro.pid()), 'el gancho del otro guardado sigue corriendo');
  } finally {
    for (const x of [a, otro]) if (x.pid() && vive(x.pid())) process.kill(x.pid(), 'SIGKILL');
    await termino; // sin lo que lanzó, el gancho del otro termina solo
  }
});

// 🔴 Falla con: el 124 de un gancho (el que deja `timeout`) contado como un plazo vencido, que pierde lo que dijo; o un
// plazo ya vencido que corre el gancho igual.
test('ControlesDelCommit_Gancho124_CuentaLoQueDijo_YPlazoVencidoNoLoCorre', (t) => {
  const a = repo(t);
  escribir(a, 'LEEME.md', 'cambiado\n');
  const corrio = path.join(a, '.git', 'corrio');
  gancho(t, a, `echo si > "${R.slashPath(corrio)}"\necho "las pruebas cortas tardaron de más" >&2\nexit 124`);
  let r = SO.controlesDelCommit({ repos: [a] });
  assert.strictEqual(r.codigo, 2);
  assert.match(r.motivo, /lo frenarían[\s\S]*las pruebas cortas tardaron de más/);
  assert.ok(fs.existsSync(corrio));
  fs.rmSync(corrio);
  r = SO.controlesDelCommit({ repos: [a], timeoutMs: 0 });
  assert.strictEqual(r.codigo, 2);
  assert.match(r.motivo, /no terminaron en 0 s \(ETIMEDOUT\)/);
  assert.ok(!fs.existsSync(corrio), 'con el plazo vencido, el gancho no corre');
});

// Las salidas y capturas de una prueba en vivo que el registro (`<clave>-smoke-ledger.jsonl`) nombra con su huella son
// evidencia: la matriz por criterio las exige, y el ok por delegación no puede tomarlas por código.
// 🔴 rojo con el código de antes: un `.png` o un `.txt` en la carpeta de la evidencia era «no es evidencia», y el ok
// de una historia con pruebas en vivo le tocaba siempre a una persona.
test('Evidencia_SalidasYCapturasDelRegistro_SonEvidencia', (t) => {
  const a = repo(t);
  const sha = (buf) => require('crypto').createHash('sha256').update(buf).digest('hex');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const txt = Buffer.from('salida del humo\n');
  escribir(a, '.advisors/dod-runtime/9.99-smoke-captures/20261101T120000-abc123.png', png);
  escribir(a, '.advisors/dod-runtime/9.99-smoke-outputs/20261101T120000-def456.txt', txt);
  escribir(a, '.advisors/dod-runtime/9.99-smoke-ledger.jsonl', `${JSON.stringify({ v: 2, acs: [1], output: '9.99-smoke-outputs/20261101T120000-def456.txt', output_sha: sha(txt), capture: '9.99-smoke-captures/20261101T120000-abc123.png', capture_sha: sha(png) })}\n`);
  assert.deepStrictEqual(SO.sensibles({ repos: [a] }), [], 'las anotadas son evidencia');
  // una captura suelta, o una anotada que cambió después de sellarla, no
  escribir(a, '.advisors/dod-runtime/9.99-smoke-captures/suelta.png', png);
  escribir(a, '.advisors/dod-runtime/9.99-smoke-outputs/20261101T120000-def456.txt', 'otra salida\n');
  const s = SO.sensibles({ repos: [a] }).map((x) => x.archivo).sort();
  assert.deepStrictEqual(s, ['.advisors/dod-runtime/9.99-smoke-captures/suelta.png', '.advisors/dod-runtime/9.99-smoke-outputs/20261101T120000-def456.txt']);
});

// El chequeo previo del ok mira lo preparado cuando la persona preparó algo: un cambio que entra en dos commits se firma
// sin sacar del disco el resto. Sin nada preparado, lo de siempre: lo que guardaría el commit de todo.
// 🔴 rojo con el código de antes: miraba siempre el disco, y el código sin preparar frenaba el ok del primer commit.
test('ControlesDelCommit_ConAlgoPreparado_MiraLoPreparado', (t) => {
  const a = repo(t);
  gancho(t, a, 'if git diff --cached -U0 | grep -q PROHIBIDO; then echo "datos estables: PROHIBIDO en lo que se guarda" >&2; exit 1; fi');
  escribir(a, 'excepcion.json', '{"permitido": true}\n');
  sh(a, 'add', 'excepcion.json');
  escribir(a, 'resto.js', '// PROHIBIDO hasta que entre la excepción\n');   // en el disco, sin preparar
  const indice = fs.readFileSync(path.join(a, '.git', 'index'));
  const r = SO.controlesDelCommit({ repos: [a] });
  assert.strictEqual(r.codigo, 0, r.motivo);
  assert.deepStrictEqual(fs.readFileSync(path.join(a, '.git', 'index')), indice, 'el índice de la persona no se tocó');
  // lo preparado que frena, frena, y el motivo dice que miró lo preparado. El contenido nuevo tiene otro tamaño: escribir
  // fija la misma fecha a todo, y con el mismo tamaño, el mismo inodo y el mismo segundo git add no lo ve cambiado
  escribir(a, 'excepcion.json', '{"PROHIBIDO": true, "desde": "ahora"}\n');
  sh(a, 'add', 'excepcion.json');
  assert.match(spawnSync('git', ['-C', a, 'show', ':excepcion.json'], { encoding: 'utf8' }).stdout, /PROHIBIDO/, 'lo preparado es lo nuevo');
  const n = SO.controlesDelCommit({ repos: [a] });
  assert.strictEqual(n.codigo, 2);
  assert.match(n.motivo, /lo preparado/);
});

// ── la foto del pedido y su evidencia ───────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con: la foto del pull request que mira sólo lo preparado (la memoria, que el cierre prepara antes) y deja
// cerrar el paso con código que el commit va a frenar.
test('8.242-FotoDelPedido_ConSoloLaMemoriaPreparada_MiraTodoElDisco @story-8.242 @ac-20', (t) => {
  const a = repo(t);
  gancho(t, a, 'if git diff --cached -U0 | grep -q PROHIBIDO; then echo "datos estables: PROHIBIDO en el código" >&2; exit 1; fi');
  escribir(a, 'a.js', '// PROHIBIDO\n');
  escribir(a, '.engram/manifest.json', '{"chunks":[]}\n');
  sh(a, 'add', '.engram/manifest.json');
  const f = SO.fotoDelPedido({ repos: [a] });
  assert.strictEqual(f.codigo, 2, JSON.stringify(f));
  assert.match(f.motivo, /PROHIBIDO/);
  // la firma de guardar sí mira sólo lo preparado (un cambio que entra en dos commits)
  assert.strictEqual(SO.controlesDelCommit({ repos: [a] }).codigo, 0);
});

// 🔴 Falla con: una foto que no dice en qué commit estaba la rama, y un empuje que no se puede atar a lo preparado.
test('8.242-Huella_DiceElCommitDeLaRama_YElArbolDeUnCommit @story-8.242 @ac-2', (t) => {
  const a = repo(t);
  escribir(a, 'app.js', 'x\n');
  const h = SO.huella(a);
  assert.strictEqual(h.cabeza, sh(a, 'rev-parse', 'HEAD'));
  // el árbol de un commit, sin el papeleo, como la huella: commiteado igual da el mismo
  sh(a, 'add', '-A');
  sh(a, 'commit', '-q', '-m', 'app');
  const c = SO.arbolDelCommit(a, 'HEAD');
  assert.strictEqual(c.arbol, h.arbol);
  assert.strictEqual(c.commit, sh(a, 'rev-parse', 'HEAD'));
  assert.ok(SO.arbolDelCommit(a, 'no-existe').error, 'una rama que no existe no se mide');
});

// 🔴 Falla con: cambiar el estado de la historia en el sprint, la evidencia o la memoria después de preparar el pedido
// vence la foto, y el pedido frena por papeleo que no es código.
/**
 * Un git que falla con 128 («no pude», no «no está») cuando sus argumentos contienen `patron`; para el resto, el de
 * verdad. Vale hasta el final de la prueba.
 */
function gitQueFalla(t, patron) {
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-falla-'));
  fs.writeFileSync(path.join(dir, 'git'), `#!/bin/sh\ncase " $* " in *"${patron}"*) echo "fatal: falla de prueba" >&2; exit 128;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const antes = process.env.PATH;
  process.env.PATH = `${dir}${path.delimiter}${antes}`;
  t.after(() => { process.env.PATH = antes; fs.rmSync(dir, { recursive: true, force: true }); });
}

// 🔴 Falla con: una falla de git (no «no existe») leída como falta de dato: la foto sale sin `cabeza` y lo que se empuja
// no se compara con ella, o los controles del commit miran el árbol vacío en lugar de frenar.
test('8.242-Rev_FallaDeGit_NoEsFaltaDeDato @story-8.242 @ac-2 @ac-20', { skip: process.platform === 'win32' }, (t) => {
  const a = repo(t);
  escribir(a, 'app.js', 'x\n');
  // lo que el repo no tiene es falta; un repo que git no puede leer no lo es
  assert.strictEqual(SO.arbolDelCommit(a, 'no-existe').falta, true);
  const fuera = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'save-ok-fuera-')));
  t.after(() => fs.rmSync(fuera, { recursive: true, force: true }));
  const r = SO.arbolDelCommit(fuera, 'HEAD');
  assert.ok(r.error, 'fuera de un repo no se mide');
  assert.ok(!r.falta, 'fuera de un repo no es «no existe»');
  gitQueFalla(t, '--verify --quiet HEAD ');
  const h = SO.huella(a);
  assert.ok(h.error, `si no pude leer HEAD, la foto no sale: ${JSON.stringify(h)}`);
  const c = SO.controlesDelCommit({ repos: [a], para: 'pedido' });
  assert.strictEqual(c.codigo, 2, `los controles no miran el árbol vacío: ${JSON.stringify(c)}`);
});

// 🔴 Falla con: la ventana del pull request que muestra «0» de algo que no se midió: un hallazgo con una severidad que
// no es CRITICAL ni WARNING desaparece, y un pase sin su número dice «0 confirmados».
test('8.242-Rev_Evidencia_NoInventaCeros @story-8.242 @ac-3', () => {
  const e = SO.evidenciaDelPedido({ marker: { adversarial: true, adversarialPasses: [{ tipo: '5b' }] }, findings: [{ severity: 'HIGH' }, { severity: 'CRITICAL' }, {}] });
  assert.match(e, /Pase: cerrado, sin el número de confirmados/, e);
  assert.match(e, /Hallazgos: 1 crítico, 0 avisos, 2 sin clasificar/, e);
  const limpio = SO.evidenciaDelPedido({ marker: { adversarial: true, adversarialPasses: [{ tipo: '5b', confirmados: 0 }] }, findings: [] });
  // el riesgo del cambio (T-566) va último: sin anotar dice «no medido», nunca un número
  assert.match(limpio, /Pase: cerrado con 0 confirmados · Hallazgos: 0 críticos, 0 avisos · Riesgo: no medido$/, limpio);
});

test('8.242-Huella_ElPapeleoNoLaVence (T27) @story-8.242 @ac-19', (t) => {
  const a = repo(t, { 'LEEME.md': 'hola\n', 'specs/sprint-status.yaml': 'x: ready-for-dev\n', 'app.js': '1\n' });
  const antes = SO.huella(a).arbol;
  escribir(a, 'specs/sprint-status.yaml', 'x: review\n');
  escribir(a, '.advisors/dod-runtime/9.99-runtime-matrix.md', '# matriz\n');
  escribir(a, '.engram/chunks/abc.jsonl.gz', 'trozo');
  assert.strictEqual(SO.huella(a).arbol, antes, 'el estado del sprint, la evidencia y la memoria son papeleo');
  // un .yaml que no es el estado del sprint sigue siendo código o configuración
  escribir(a, 'specs/pipeline.yaml', 'trigger: main\n');
  assert.notStrictEqual(SO.huella(a).arbol, antes, 'otro .yaml de specs/ no es papeleo');
  fs.rmSync(path.join(a, 'specs', 'pipeline.yaml'));
  escribir(a, 'sprint-status.yaml', 'x\n');
  assert.notStrictEqual(SO.huella(a).arbol, antes, 'el estado del sprint fuera de specs/ no es papeleo');
  fs.rmSync(path.join(a, 'sprint-status.yaml'));
  escribir(a, 'app.js', '2\n');
  otroSegundo(a, 'app.js');
  assert.notStrictEqual(SO.huella(a).arbol, antes, 'el código vence la foto');
});

// 🔴 Falla con: una evidencia que inventa un número donde la corrida no midió nada, que no separa los eximidos, o que
// lee los hallazgos sólo como lista.
test('EvidenciaDelPedido_PartesEnOrden_YNoMedido @story-8.242 @ac-3', () => {
  const vacio = SO.evidenciaDelPedido({ marker: { storyId: '9.99' }, findings: null });
  for (const parte of ['Pruebas', 'Revisores', 'Pase', 'Hallazgos']) assert.match(vacio, new RegExp(`${parte}: no medido`), vacio);
  assert.doesNotMatch(vacio, /\d/, `sin números inventados: ${vacio}`);
  const m = corridaLimpia([os.tmpdir()], {
    iterations: { 1: { ts: ANTES }, 2: { ts: DESPUES } },
    stepTimings: { reviewers: { startedAt: ANTES, completedAt: DESPUES } },
  });
  const findings = [
    { rule_id: 'A-C1', severity: 'CRITICAL', disposition: 'waived' },
    { rule_id: 'A-W1', severity: 'WARNING', disposition: 'open' },
    { rule_id: 'A-W2', severity: 'WARNING', disposition: 'fixed' },
  ];
  const e = SO.evidenciaDelPedido({ marker: m, findings });
  const orden = ['Pruebas', 'Revisores', 'Pase', 'Hallazgos'].map((p) => e.indexOf(`${p}:`));
  assert.deepStrictEqual([...orden].sort((x, y) => x - y), orden, `en orden: ${e}`);
  assert.match(e, /Pruebas: en verde \(test-gate\)/);
  assert.match(e, /Revisores: 2 vueltas/);
  assert.match(e, /Pase: cerrado con 2 confirmados/);
  assert.match(e, /Hallazgos: 1 crítico, 2 avisos; eximidos: 1/);
  // el archivo de hallazgos también se escribe como objeto
  assert.strictEqual(SO.evidenciaDelPedido({ marker: m, findings: { findings } }), e);
  // el pase salteado y las pruebas sin verde dicen lo que hay
  const s = SO.evidenciaDelPedido({ marker: { ...m, adversarial: null, adversarialPasses: [], adversarialSkip: { motivo: 'LOW', at: DESPUES }, checks: { tests: 'red' } }, findings: [] });
  assert.match(s, /Pruebas: red/);
  assert.match(s, /Pase: salteado por la regla/);
  assert.match(s, /Hallazgos: 0 críticos, 0 avisos/);
});

// ── La carpeta qa/ al lado de specs/ (8.271) ──────────────────────────────────────────────────────────────────────────
//
// Un repo que tiene `qa/` al lado de `specs/` (qa-dir.js) deja ahí la revisión de la pantalla y la guía del tester. Son
// informes, como la historia: cambiarlos después del ok de guardar no es cambiar el código. Sólo los `.md` hijos
// directos de una carpeta `qa`, con las exclusiones de siempre.

test('Papeleo_QaAlLadoDeSpecs_EsPapeleo @story-8.271 @ac-1', () => {
  assert.ok(SO.esPapeleoDeLaHuella('qa/9.9-legibilidad-ui.md', '100644'));
  assert.ok(SO.esPapeleoDeLaHuella('docs/qa/9.9-guia.md', '100644'));
});

test('Papeleo_QaCodigoOSubcarpetaOEnlace_NoEsPapeleo @story-8.271 @ac-2 @ac-15', () => {
  for (const rel of ['qa/helpers.js', 'qa/datos.json', 'qa/sub/x.md', '.qa/x.md', 'qa/.oculto/x.md']) {
    assert.ok(!SO.esPapeleoDeLaHuella(rel, '100644'), rel);
  }
  assert.ok(!SO.esPapeleoDeLaHuella('qa/x.md', '120000'), 'un enlace no es papeleo');
});

test('Huella_QaLegibilidadUiDespuesDelOk_NoLaVence @story-8.271 @ac-19', (t) => {
  const a = repo(t, { 'specs/story-9.99.md': '# 9.99\n', 'qa/9.99-legibilidad-ui.md': 'antes\n', 'qa/helpers.js': 'module.exports = 1;\n' });
  const antes = SO.huella(a).arbol;
  escribir(a, 'qa/9.99-legibilidad-ui.md', 'después de tocar el File List\n');
  assert.strictEqual(SO.huella(a).arbol, antes, 'la revisión de la pantalla no cambia la huella');
  escribir(a, 'qa/helpers.js', 'module.exports = 2;\n');
  otroSegundo(a, 'qa/helpers.js');
  assert.notStrictEqual(SO.huella(a).arbol, antes, 'un .js de qa/ sí la cambia');
});

// ── Los controles del privado con el público de la historia ──────────────────────────────────────────────────────────

/**
 * Un privado adelgazado de juguete que declara su hermano público en `.tycon/advisors.yaml` (`declara`, relativo al
 * privado). Su gancho corre `scripts/x.js` del arnés que le toque, como `harness_dir()`: `TYCON_GUIDES_DIR` si viene y
 * si no el «instalado» de juguete, que no lo trae; y anota qué carpeta usó y si le llegó la variable.
 */
function privadoConGancho(t, { declara = null } = {}) {
  const instalado = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'save-ok-instalado-')));
  t.after(() => fs.rmSync(instalado, { recursive: true, force: true }));
  fs.mkdirSync(path.join(instalado, 'scripts'));
  const priv = repo(t, {
    '.tycon/internal-forms.json': JSON.stringify({ layout: 'thin' }),
    'scripts/ci/overlay-harness.js': '// de juguete\n',
    ...(declara ? { '.tycon/advisors.yaml': `evidence:\n  companion_repos:\n    - ${declara}\n` } : {}),
    'specs/story-9.1-la-prueba.md': '---\nstory: "9.1"\n---\n',
  });
  const anota = path.join(instalado, 'uso.txt');
  gancho(t, priv, `d="\${TYCON_GUIDES_DIR:-${instalado}}"; printf '%s\\n%s\\n' "$d" "\${TYCON_GUIDES_DIR:-sin-variable}" > ${JSON.stringify(anota)}
[ -f "$d/scripts/x.js" ] || { echo "falta scripts/x.js en $d" >&2; exit 1; }`);
  const uso = () => { const [dir, variable] = fs.readFileSync(anota, 'utf8').split('\n'); return { dir, variable }; };
  return { priv, instalado, uso, story: path.join(priv, 'specs', 'story-9.1-la-prueba.md') };
}
/** El público de juguete con `version.json` y `scripts/`; `x` decide si trae el guion nuevo; `rama`, en qué rama queda. */
function publico(t, { x = true, rama = 'story/la-prueba' } = {}) {
  const pub = repo(t, { 'version.json': '{"version":"0.0.0"}\n', 'scripts/viejo.js': '// ya estaba\n', ...(x ? { 'scripts/x.js': '// el guion nuevo del pedido público\n' } : {}) });
  if (rama !== 'story/la-prueba') sh(pub, 'checkout', '-q', rama);
  return pub;
}
// el entorno de la sesión no decide: sin la variable, como en la CI
function sinVariable(t) {
  const antes = process.env.TYCON_GUIDES_DIR;
  delete process.env.TYCON_GUIDES_DIR;
  t.after(() => { if (antes === undefined) delete process.env.TYCON_GUIDES_DIR; else process.env.TYCON_GUIDES_DIR = antes; });
}

// 🔴 Falla con: los controles del privado con el arnés instalado, que no trae el guion nuevo del pedido público
// («Preparar» no cierra hasta el merge público), o la variable puesta también en los repos que no son el privado.
test('SaveOk_PrivateControls_FindScriptInStoryPublic @story-8.277 @ac-13: el gancho del privado corre con el público de la rama de la historia, con la historia y sin ella', (t) => {
  sinVariable(t);
  const pub = publico(t);
  const p = privadoConGancho(t, { declara: `../${path.basename(pub)}` });
  for (const [como, story] of [['con la historia (el ok de guardar)', p.story], ['sin la historia (la foto de «Preparar»)', undefined]]) {
    const r = SO.controlesDelCommit({ repos: [p.priv], story });
    assert.strictEqual(r.codigo, 0, `${como}: ${r.motivo}`);
    assert.strictEqual(p.uso().dir, pub, como);
  }
  // el público mismo, en la misma lista, corre como hoy: sin la variable
  const anota = path.join(p.instalado, 'uso-publico.txt');
  gancho(t, pub, `printf '%s' "\${TYCON_GUIDES_DIR:-sin-variable}" > ${JSON.stringify(anota)}`);
  assert.strictEqual(SO.controlesDelCommit({ repos: [p.priv, pub], story: p.story }).codigo, 0);
  assert.strictEqual(fs.readFileSync(anota, 'utf8'), 'sin-variable');
});

// 🔴 Falla con: tomar un clon del público en otra rama (o el primero que aparezca) como el de la historia, traer de la
// red en medio de los controles, o dejar pasar un guion que el público de la historia no trae.
test('SaveOk_NoCompanionOrMissing_AsToday @story-8.277 @ac-14 @ac-15: sin hermano, con el hermano fuera del disco o en otra rama, el arnés instalado; sin el guion, frena', (t) => {
  sinVariable(t);
  const casos = [
    ['sin hermano declarado', () => privadoConGancho(t)],
    ['el hermano declarado y no en disco', () => privadoConGancho(t, { declara: '../no-existe-este-publico-8277' })],
    ['el hermano en main', () => { const pub = publico(t, { rama: 'main' }); return { ...privadoConGancho(t, { declara: `../${path.basename(pub)}` }), pub }; }],
  ];
  for (const [como, armar] of casos) {
    const p = armar();
    for (const story of [p.story, undefined]) {
      const said = [];
      const write = process.stderr.write;
      process.stderr.write = (s) => { said.push(String(s)); return true; };
      let r;
      try { r = SO.controlesDelCommit({ repos: [p.priv], story }); } finally { process.stderr.write = write; }
      assert.strictEqual(r.codigo, 2, `${como}: frena como hoy, porque el instalado no trae el guion`);
      assert.deepStrictEqual(p.uso(), { dir: p.instalado, variable: 'sin-variable' }, como);
      // el hermano declarado que no está se dice: «no está» no se lee igual que «no hay»
      if (como === 'el hermano declarado y no en disco') assert.match(said.join(''), /el hermano declarado .*no-existe-este-publico-8277.* no está en disco: .*arnés instalado/, como);
    }
    if (p.pub) assert.ok(!fs.existsSync(path.join(p.pub, '.git', 'FETCH_HEAD')), `${como}: nada se trajo de la red`);
  }
  // una búsqueda del público que falla (acá, una historia que no es una ruta) no es «sin hermano»: corre con el
  // instalado, y se dice
  const roto = privadoConGancho(t);
  const said = [];
  const write = process.stderr.write;
  process.stderr.write = (s) => { said.push(String(s)); return true; };
  try { SO.controlesDelCommit({ repos: [roto.priv], story: 42 }); } finally { process.stderr.write = write; }
  assert.strictEqual(roto.uso().dir, roto.instalado);
  assert.match(said.join(''), /no pude buscar el público de la historia para .*: sus controles corren con el arnés instalado/);
  // el público de la historia sin el guion: frena, y usó ese público
  const pub = publico(t, { x: false });
  const p = privadoConGancho(t, { declara: `../${path.basename(pub)}` });
  const r = SO.controlesDelCommit({ repos: [p.priv], story: p.story });
  assert.strictEqual(r.codigo, 2);
  assert.match(r.motivo, /falta scripts\/x\.js/);
  assert.strictEqual(p.uso().dir, pub);
});

// Caso (T-866): la foto del pedido saca la historia de la corrida, los informes de su guía y su estado del sprint por su
// ruta exacta, también en una carpeta oculta (`.specs/`). La lista que guarda la foto se valida al compararla, y la
// coordinadora da el ok por delegación con la historia pasada a review después de preparar.
// 🔴 Falla con: un `storyPath` que no es una historia (las instrucciones de un agente, código) que sale de la foto; una
// ruta de código agregada a la lista guardada que deja de contar; o el ok por delegación que no sale con la historia en
// review, o que sale con el código cambiado.
const HISTORIA_OCULTA = '.specs/x/stories/R-1-algo.md';
const TEXTO_DE_LA_HISTORIA = '---\nstory: "R-1"\nstatus: in-progress\n---\n# R-1\n';
test('PapeleoDeLaHistoria_SoloUnaHistoriaDeVerdad_YLaListaSeValida (T-866)', (t) => {
  const a = repo(t, { 'LEEME.md': 'hola\n', [HISTORIA_OCULTA]: TEXTO_DE_LA_HISTORIA, '.specs/x/stories/sprint-status.yaml': 'r-1: in-progress\n',
    'CLAUDE.md': '# instrucciones\n', 'src/x.js': 'module.exports = 1;\n' });
  const p = SO.papeleoDeLaHistoria(a, path.join(a, HISTORIA_OCULTA));
  assert.strictEqual(p.historia, HISTORIA_OCULTA);
  assert.deepStrictEqual(p.qa, ['pasos', 'legibilidad', 'legibilidad-ui'].map((n) => `.specs/x/qa/R-1-${n}.md`));
  assert.strictEqual(p.sprint, '.specs/x/stories/sprint-status.yaml');
  // lo que no es una historia, o vive en otro repo, no sale
  for (const otra of [path.join(a, 'CLAUDE.md'), path.join(a, 'src', 'x.js'), path.join(os.tmpdir(), 'otra', 'story-1.md')]) {
    assert.deepStrictEqual(SO.sinLaHistoriaEn(a, otra), [], otra);
  }
  // la lista guardada se valida: lo que no es de la historia vuelve a contar
  const lista = SO.sinLaHistoriaEn(a, path.join(a, HISTORIA_OCULTA));
  assert.deepStrictEqual(SO.comoLaFoto({ repo: a, sinLaHistoria: lista }).sinLaHistoria, lista);
  assert.deepStrictEqual(SO.comoLaFoto({ repo: a, sinLaHistoria: [...lista, 'src/x.js', '.claude/qa/R-1-pasos.md', '../R-1-pasos.md'] }).sinLaHistoria, lista);
  assert.deepStrictEqual(SO.comoLaFoto({ repo: a, sinLaHistoria: ['CLAUDE.md', 'src/x.js'] }).sinLaHistoria, []);
  assert.deepStrictEqual(SO.comoLaFoto({ repo: a }).sinLaHistoria, [], 'una foto de antes compara como entonces');
});

// Caso (T-1791): el índice vive en una carpeta de arriba (`.specs/sprint-status.yaml`, las historias en `.specs/base/`).
// 🔴 Falla con: el índice de arriba que no sale de la foto (el empuje lo cuenta como código cambiado después de preparar),
// el de una carpeta de al lado que sale, o uno de arriba que la lista guardada no valida.
test('PapeleoDeLaHistoria_SprintStatusDeArriba_SaleYSeValida (T-1791)', (t) => {
  const historia = '.specs/base/story-2.3-ingreso.md';
  const a = repo(t, { 'LEEME.md': 'hola\n', [historia]: '---\nstory: "2.3"\nstatus: in-progress\n---\n# 2.3\n',
    '.specs/sprint-status.yaml': '2-3-ingreso: in-progress\n', '.specs/otra/sprint-status.yaml': 'x: y\n' });
  const p = SO.papeleoDeLaHistoria(a, path.join(a, historia));
  assert.strictEqual(p.sprint, '.specs/sprint-status.yaml');
  const lista = SO.sinLaHistoriaEn(a, path.join(a, historia));
  assert.ok(lista.includes('.specs/sprint-status.yaml'), JSON.stringify(lista));
  assert.deepStrictEqual(SO.comoLaFoto({ repo: a, sinLaHistoria: [...lista, '.specs/otra/sprint-status.yaml', 'sprint-status.yaml.js'] }).sinLaHistoria, lista);
  // sin ningún índice hacia arriba, no hay estado del sprint
  const b = repo(t, { 'LEEME.md': 'hola\n', [historia]: '---\nstory: "2.3"\n---\n# 2.3\n' });
  assert.strictEqual(SO.papeleoDeLaHistoria(b, path.join(b, historia)).sprint, null);
});

test('Delegada_HistoriaOcultaEnReview_FirmaYElCodigoNo (T-866)', (t) => {
  const a = repo(t, { 'LEEME.md': 'hola\n', [HISTORIA_OCULTA]: TEXTO_DE_LA_HISTORIA });
  escribir(a, 'LEEME.md', 'cambiado\n');
  const story = path.join(a, HISTORIA_OCULTA);
  const marker = corridaLimpia([a], { storyPath: story, prepareCommitHuellas: SO.huellas([a], { story }) });
  assert.deepStrictEqual(marker.prepareCommitHuellas[0].sinLaHistoria, SO.sinLaHistoriaEn(a, story));
  // el cierre la pasa a review y «Probar en vivo» deja su guía: no es un cambio
  escribir(a, HISTORIA_OCULTA, TEXTO_DE_LA_HISTORIA.replace('in-progress', 'review'));
  escribir(a, '.specs/x/qa/R-1-pasos.md', '# pasos\n');
  const r = porDelegacion(marker, { repos: [a] });
  assert.strictEqual(r.codigo, 0, r.motivo);
  // el ok de guardar se toma con la misma regla: pasar la historia a done después del ok no lo vence
  const ok = SO.constancia({ marker, via: 'ventana', previo: r, ahora: DESPUES });
  assert.deepStrictEqual(ok.huellas[0].sinLaHistoria, SO.sinLaHistoriaEn(a, story));
  escribir(a, HISTORIA_OCULTA, TEXTO_DE_LA_HISTORIA.replace('in-progress', 'done'));
  const v = SO.vigente({ saveOk: ok });
  assert.ok(v.ok, v.motivo);
  // el código cambiado después de preparar, sí
  escribir(a, 'LEEME.md', 'después de preparar\n');
  assert.match(porDelegacion(marker, { repos: [a] }).motivo || '', /cambió después de preparar/);
  assert.match(SO.vigente({ saveOk: ok }).motivo || '', /cambió después del ok/);
});

// Caso (segundo pase del P8, hallazgo confirmado): una corrida abierta antes de esta regla tiene la foto del pedido sin
// `sinLaHistoria` (con la historia adentro). El ok por delegación ahora mide sin la historia, y `limpia` decía «cambió»
// sin que nada cambiara.
// 🔴 Falla con: el ok por delegación que no sale con una foto vieja y nada cambiado, o que sale con el código cambiado.
test('Delegada_FotoDeAntesDeLaRegla_ComparaConSuRegla (segundo pase del P8)', (t) => {
  const a = repo(t, { 'LEEME.md': 'hola\n', [HISTORIA_OCULTA]: TEXTO_DE_LA_HISTORIA });
  escribir(a, 'LEEME.md', 'cambiado\n');
  const story = path.join(a, HISTORIA_OCULTA);
  // la foto de antes: sin la historia de la corrida afuera
  const marker = corridaLimpia([a], { storyPath: story, prepareCommitHuellas: SO.huellas([a]) });
  assert.strictEqual(marker.prepareCommitHuellas[0].sinLaHistoria, undefined);
  const r = porDelegacion(marker, { repos: [a] });
  assert.strictEqual(r.codigo, 0, r.motivo);
  escribir(a, 'LEEME.md', 'después de preparar\n');
  assert.match(porDelegacion(marker, { repos: [a] }).motivo || '', /cambió después de preparar/);
});

// Caso (tercer pase del P8, hallazgo confirmado): con el número de la historia repetido y una carpeta qa de antes, la
// validación de la lista buscaba la carpeta qa con una sola clave y elegía otra: los informes volvían a contar.
// 🔴 Falla con: `comoLaFoto` distinta de la lista que tomó la foto.
test('ComoLaFoto_NumeroRepetidoYQaDeAntes_MismaLista (tercer pase del P8)', (t) => {
  const historia = '---\nstory: "1.1"\nstatus: ready-for-dev\n---\n# 1.1\n';
  const a = repo(t, { 'LEEME.md': 'hola\n', 'specs/story-1-1.md': historia, 'specs/x/story-1-1.md': historia, 'qa/1.1-guia-qa.html': '<p>de antes</p>\n' });
  fs.mkdirSync(path.join(a, 'specs', 'qa'), { recursive: true });
  const lista = SO.sinLaHistoriaEn(a, path.join(a, 'specs', 'story-1-1.md'));
  assert.strictEqual(lista.length, 4, JSON.stringify(lista));
  assert.deepStrictEqual(SO.comoLaFoto({ repo: a, sinLaHistoria: lista }).sinLaHistoria, lista);
});

// Caso (pase del P8, hallazgo confirmado): con `storyPath` relativa, el ok la resolvía desde la carpeta del comando y la
// foto del pedido desde el repo de la corrida: el ok salía con la historia adentro y vencía al pasarla a review.
// 🔴 Falla con: el ok sin `sinLaHistoria` cuando el comando corre desde otra carpeta.
test('ApproveSave_HistoriaRelativa_DesdeOtraCarpeta_ComoLaFoto (pase del P8)', (t) => {
  const a = repo(t, { 'LEEME.md': 'hola\n', [HISTORIA_OCULTA]: TEXTO_DE_LA_HISTORIA });
  const marker = corridaLimpia([a], { storyPath: HISTORIA_OCULTA });
  const antes = process.cwd();
  const otra = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'save-ok-otra-')));
  t.after(() => { process.chdir(antes); fs.rmSync(otra, { recursive: true, force: true }); });
  process.chdir(otra);
  const r = SO.antesDeFirmar({ via: 'ventana', marker, repos: [a] });
  assert.strictEqual(r.codigo, 0, r.motivo);
  assert.deepStrictEqual(r.huellas[0].sinLaHistoria, SO.sinLaHistoriaEn(a, path.join(a, HISTORIA_OCULTA)));
  const ok = SO.constancia({ marker, via: 'ventana', previo: r, ahora: DESPUES });
  escribir(a, HISTORIA_OCULTA, TEXTO_DE_LA_HISTORIA.replace('in-progress', 'review'));
  const v = SO.vigente({ saveOk: ok });
  assert.ok(v.ok, v.motivo);
});

// Caso (T-909): la ruta del repo pasa por un enlace (en macOS, /var es /private/var) y la carpeta qa de la historia
// todavía no existe. La ruta de un informe no se resolvía contra la raíz real del repo, quedaba afuera, y la foto no
// sacaba los informes: escribirlos después de «Preparar» contaba como cambio.
// 🔴 Falla con: `papeleoDeLaHistoria` sin los tres informes cuando el repo se nombra por un enlace.
test('PapeleoDeLaHistoria_RepoPorUnEnlace_QaSinCrear_TraeLosInformes (T-909)', { skip: process.platform === 'win32' }, (t) => {
  const a = repo(t, { 'LEEME.md': 'hola\n', [HISTORIA_OCULTA]: TEXTO_DE_LA_HISTORIA });
  const enlace = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'save-ok-enlace-'))), 'repo');
  t.after(() => fs.rmSync(path.dirname(enlace), { recursive: true, force: true }));
  fs.symlinkSync(a, enlace);
  assert.strictEqual(fs.existsSync(path.join(a, '.specs', 'x', 'qa')), false);
  const p = SO.papeleoDeLaHistoria(enlace, path.join(enlace, HISTORIA_OCULTA));
  assert.strictEqual(p.historia, HISTORIA_OCULTA);
  assert.deepStrictEqual(p.qa, ['pasos', 'legibilidad', 'legibilidad-ui'].map((n) => `.specs/x/qa/R-1-${n}.md`));
  assert.deepStrictEqual(SO.comoLaFoto({ repo: enlace, sinLaHistoria: SO.sinLaHistoriaEn(enlace, path.join(enlace, HISTORIA_OCULTA)) }).sinLaHistoria,
    [HISTORIA_OCULTA, ...p.qa]);
});

// Caso (T-885): lo que valida la lista de la foto descarta también una ruta sensible, aunque tenga el nombre y el lugar
// de un informe de la guía.
// 🔴 Falla con: un informe con nombre de la lista de lo sensible que pasa como papeleo.
test('ComoLaFoto_InformeSensible_SeDescarta (T-885)', (t) => {
  const a = repo(t, { 'LEEME.md': 'hola\n', [HISTORIA_OCULTA]: TEXTO_DE_LA_HISTORIA });
  const lista = SO.sinLaHistoriaEn(a, path.join(a, HISTORIA_OCULTA));
  assert.ok(lista.length >= 4, JSON.stringify(lista));
  const sensible = lista[1];
  // con los patrones de fábrica la carpeta qa de una historia que no es sensible nunca lo es: la comprobación cuida los
  // que suma la organización. Se prueba con una lista que la incluye, sólo durante la prueba
  const sig = require(path.join(RAIZ, 'scripts', 'lib', 'signatures.js'));
  const deFabrica = sig.SENSITIVE;
  sig.SENSITIVE = [...deFabrica, sensible];
  t.after(() => { sig.SENSITIVE = deFabrica; });
  assert.ok(SO.esSensible(sensible), 'la ruta quedó en la lista de lo sensible');
  assert.deepStrictEqual(SO.comoLaFoto({ repo: a, sinLaHistoria: lista }).sinLaHistoria, lista.filter((r) => r !== sensible));
});

// Caso (T-885): sin la ruta de la historia en el marcador, el ok de guardar se toma como antes: sin `sinLaHistoria`.
// 🔴 Falla con: un ok con `sinLaHistoria` inventada, o que no se puede tomar, cuando el marcador no dice la historia.
test('ApproveSave_SinStoryPath_HuellaComoAntes (T-885)', (t) => {
  const a = repo(t, { 'LEEME.md': 'hola\n', [HISTORIA_OCULTA]: TEXTO_DE_LA_HISTORIA });
  const marker = corridaLimpia([a], { storyPath: undefined });
  const r = SO.antesDeFirmar({ via: 'ventana', marker, repos: [a] });
  assert.strictEqual(r.codigo, 0, r.motivo);
  assert.strictEqual(r.huellas[0].sinLaHistoria, undefined);
  assert.strictEqual(r.huellas[0].arbol, SO.huella(a).arbol);
});

// Caso (T-885): si la huella con la regla de la foto no se puede tomar, el ok por delegación no sale, y el motivo dice
// que no se pudo medir (no «cambió»). Se fuerza con la carpeta de objetos de git sin permiso de escritura: la huella
// sin la historia es un árbol nuevo que git no puede guardar.
// 🔴 Falla con: el ok por delegación que sale, o un motivo que dice «cambió» cuando lo que falló fue la medición.
test('Delegada_HuellaDeLaFotoSinMedir_NoFirmaYLoDice (T-885)', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, (t) => {
  const a = repo(t, { 'LEEME.md': 'hola\n', [HISTORIA_OCULTA]: TEXTO_DE_LA_HISTORIA });
  const story = path.join(a, HISTORIA_OCULTA);
  const marker = corridaLimpia([a], { storyPath: story, prepareCommitHuellas: SO.huellas([a], { story }) });
  // lo de ahora, tomado con otra regla (sin sacar la historia): limpia tiene que volver a medir con la de la foto
  const ahora = SO.huellas([a]);
  const objetos = path.join(a, '.git', 'objects');
  const carpetas = [objetos, ...fs.readdirSync(objetos).map((d) => path.join(objetos, d)).filter((d) => fs.statSync(d).isDirectory())];
  // un archivo nuevo obliga a git a escribir un árbol que no existe
  escribir(a, 'otro.md', 'nuevo\n');
  let l;
  // los permisos vuelven antes de que la limpieza del repo lo borre
  try {
    for (const d of carpetas) fs.chmodSync(d, 0o555);
    l = SO.limpia({ marker, repos: [a], ahora });
  } finally {
    for (const d of carpetas) fs.chmodSync(d, 0o755);
  }
  assert.ok(l.falta, JSON.stringify(l));
  assert.match(l.falta, /no pude medirlo con la regla de la foto del pedido/);
});

// Las carpetas de un mismo repo comparten la respuesta de git (T-1212, T-1266: en Windows, 13 carpetas eran más de 4 s
// del freno del commit). Mutación: preguntar por carpeta → cinco preguntas en vez de una; recordar sin mirar el `.git`
// más cercano → el repo anidado nuevo da la raíz del de afuera.
test('raizDe pregunta una vez por repo, y un repo anidado nuevo pregunta de nuevo (T-1266)', (t) => {
  const a = repo(t);
  for (const c of ['src', 'src/x', 'docs', 'specs']) escribir(a, `${c}/uno.js`, '1\n');
  const programa = `
    const cp = require('child_process');
    const orig = cp.spawnSync;
    let n = 0;
    cp.spawnSync = function (cmd, args, ...resto) { if (cmd === 'git' && args.includes('--show-toplevel')) n += 1; return orig.call(this, cmd, args, ...resto); };
    const SO = require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'save-ok.js'))});
    const a = ${JSON.stringify(a)};
    const raices = ['src', 'src/x', 'docs', 'specs', ''].map((c) => SO.raizDe(require('path').join(a, c, 'uno.js')));
    const antes = n;
    cp.execFileSync('git', ['init', '-q', require('path').join(a, 'docs')], { windowsHide: true });
    const anidado = SO.raizDe(require('path').join(a, 'docs', 'uno.js'));
    const deAfuera = SO.raizDe(require('path').join(a, 'src', 'uno.js'));
    let adentroDeGit;
    try { adentroDeGit = SO.raizDe(require('path').join(a, '.git', 'hooks', 'x')); } catch (_) { adentroDeGit = 'no contesta'; }
    process.stdout.write(JSON.stringify({ raices, antes, anidado, deAfuera, adentroDeGit, despues: n }));
  `;
  const r = spawnSync(process.execPath, ['-e', programa], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stderr);
  const v = JSON.parse(r.stdout);
  assert.deepStrictEqual(v.raices, [a, a, a, a, a], 'todas las carpetas son del mismo repo');
  assert.strictEqual(v.antes, 1, 'cinco carpetas de un repo: una sola pregunta');
  assert.strictEqual(v.anidado, fs.realpathSync(path.join(a, 'docs')), 'el repo anidado nuevo tiene su raíz');
  assert.strictEqual(v.deAfuera, a, 'el de afuera sigue igual');
  assert.strictEqual(v.adentroDeGit, 'no contesta', 'adentro de .git no hay árbol de trabajo: no toma la raíz recordada del repo');
  assert.strictEqual(v.despues, 3, 'el anidado y lo de adentro de .git preguntan; el de afuera, recordado');
});

// Mutación: compartir la raíz con un repo pelado que vive adentro del árbol → el pelado recibe la raíz del de afuera.
test('raizDe no le da a un repo pelado adentro del árbol la raíz del de afuera (T-1266)', (t) => {
  const a = repo(t);
  escribir(a, 'src/uno.js', '1\n');
  const pelado = path.join(a, 'pelado.git');
  spawnSync('git', ['init', '-q', '--bare', pelado], { windowsHide: true });
  const programa = `
    const SO = require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'save-ok.js'))});
    const p = require('path');
    const deAfuera = SO.raizDe(p.join(${JSON.stringify(a)}, 'src', 'uno.js'));
    let delPelado;
    try { delPelado = SO.raizDe(p.join(${JSON.stringify(pelado)}, 'refs', 'x')); } catch (_) { delPelado = 'no contesta'; }
    process.stdout.write(JSON.stringify({ deAfuera, delPelado }));
  `;
  const r = spawnSync(process.execPath, ['-e', programa], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stderr);
  const v = JSON.parse(r.stdout);
  assert.strictEqual(v.deAfuera, a);
  assert.notStrictEqual(v.delPelado, a, 'el pelado no es el repo de afuera');
});
