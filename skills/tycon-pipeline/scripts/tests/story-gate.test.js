#!/usr/bin/env node
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
/**
 * story-gate.test.js — portón de carril: lógica pura (lib/story-gate.js), capa I/O con state dir temporal y
 * guard de Bash. SIN procesos externos → corre en cada SessionStart. Lo que lanza git/marker.js CLI vive en
 * story-gate-cli.test.js (throttle diario).
 *
 * stable-data: no crea commits — «git commit» aparece sólo como texto de comandos que el freno lee sin ejecutarlos.
 *
 * Correr: node --test ~/.claude/agent-skills/skills/tycon-pipeline/scripts/tests/story-gate.test.js
 * 0 deps (node:test). Los tests de marker.js corren el CLI real contra un HOME temporal
 * (marker.js resuelve STATE_DIR desde os.homedir() y SID desde CLAUDE_CODE_SESSION_ID).
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPTS = path.join(__dirname, '..');
// Una ruta dentro de un comando de bash, como la escribe quien usa bash en Windows (Git Bash): entre comillas simples
// (sin comillas, bash se come las barras invertidas y el comando escribe en otro lado) o con barras normales (cuando
// la palabra lleva un blanco escapado, o va adentro de `env -S`, que procesa las barras invertidas). Fuera de Windows,
// la ruta tal cual.
const enBash = (p) => (process.platform === 'win32' ? `'${p}'` : p);
const conBarras = (p) => (process.platform === 'win32' ? String(p).split('\\').join('/') : p);
// La misma ruta en la forma de Git Bash (`C:\\a` → `/c/a`)
const deGitBash = (p) => `/${String(p)[0].toLowerCase()}${conBarras(p).slice(2)}`;
// La misma ruta aunque la carpeta temporal se nombre distinto (en Windows, `TEMP` o `Temp` según quién la arma): por la
// carpeta real y, en Windows, sin mayúsculas
const mismaRuta = (a, b) => {
  const real = (x) => { try { return path.join(fs.realpathSync.native(path.dirname(x)), path.basename(x)); } catch (_) { return x; } };
  const n = (x) => (process.platform === 'win32' ? path.resolve(real(x)).toLowerCase() : real(x)); // en Windows el disco no distingue mayúsculas
  return n(a) === n(b);
};
const gate = require(path.join(SCRIPTS, 'lib', 'story-gate.js'));
const { crecimientoEstable } = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'tests', 'lib', 'growth-ratio.js'));
const { hasPath, slashPath } = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'tests', 'lib', 'path-forms.js'));
const io = require(path.join(SCRIPTS, 'lib', 'story-gate-io.js'));
const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));
const { conCarpetaPersonal } = require(path.join(__dirname, 'lib', 'fake-home.js'));

const REPO = '/w/MiRepo';
const BASE = { filePath: `${REPO}/src/Foo.cs`, stateDir: '/home/u/.claude/.tycon-pipeline', homeDir: '/home/u', repoRoot: REPO, repoHasTycon: true, repoHasStories: false, marker: null, adhoc: null };

// ── isCodeFile ───────────────────────────────────────────────────────────────────────────────────
test('isCodeFile: código sí, specs/config/salidas del arnés no', () => {
  for (const f of ['/r/src/a.cs', '/r/src/a.ts', '/r/src/a.tsx', '/r/db/001.sql', '/r/ui/a.css', '/r/Views/a.cshtml', '/r/tests/a.test.ts', 'C:\\r\\src\\a.cs'])
    assert.equal(gate.isCodeFile(f), true, f);
  for (const f of ['/r/specs/stories/1-2.md', '/r/plugin.json', '/r/.tycon/advisors.yaml', '/r/.advisors/dod-runtime/x.md', '/r/node_modules/x/a.js', '/r/bin/Debug/a.dll', '/r/obj/a.cs', '/r/.claude/hooks/a.js', '/r/README', ''])
    assert.equal(gate.isCodeFile(f), false, f);
});

test('isCodeFile: .claude/worktrees/<x>/src SÍ es código (R12)', () => {
  assert.equal(gate.isCodeFile('/r/.claude/worktrees/wt1/src/a.ts'), true);
  assert.equal(gate.isCodeFile('/r/.claude/skills/x/a.js'), false);
});

// ── computeStoryGate ─────────────────────────────────────────────────────────────────────────────
test('state-dir: Write bajo ~/.claude/.tycon-pipeline se deniega siempre, aun apagado', () => {
  const r = gate.computeStoryGate({ ...BASE, filePath: '/home/u/.claude/.tycon-pipeline/active/s1.json', gateEnabled: false });
  assert.equal(r.action, 'block'); assert.equal(r.kind, 'state-dir');
});

// 🔴 Falla con: la configuración de git de un clon se edita a mano con la herramienta de edición. Ahí está el `origin`,
// y los controles que comparan contra main del servidor (`clear --replaced-by`, `ls-remote`) le creen; por consola
// ya no se cambia (on-bash-write-gate.js, el caso `git remote`).
test('git-config: la configuración de git de un clon no se edita a mano, en ningún repo y aun apagado', () => {
  const frena = (filePath, extra = {}) => gate.computeStoryGate({ ...BASE, filePath, ...extra });
  for (const f of [`${REPO}/.git/config`, '/w/Otro/.git/config', `${REPO}/.git/worktrees/wt1/config.worktree`, `${REPO}/.git/modules/sub/config`, 'C:\\w\\MiRepo\\.git\\config']) {
    const r = frena(f, { gateEnabled: false });
    assert.equal(r.action, 'block', f); assert.equal(r.kind, 'git-config', f);
    assert.equal(frena(f, { isHarness: true, repoHasTycon: false, repoRoot: null }).kind, 'git-config', `${f}: también en un repo del arnés o sin arnés`);
  }
  // por el enlace: la ruta escrita es otra, la real es la configuración
  assert.equal(frena('/tmp/x', { realFilePath: `${REPO}/.git/config` }).kind, 'git-config');
  // lo que sólo se llama parecido pasa por su camino de siempre
  for (const f of [`${REPO}/config`, `${REPO}/.github/config`, `${REPO}/.git/hooks/pre-commit`, `${REPO}/docs/.git-config.md`]) assert.notEqual(frena(f).kind, 'git-config', f);
  assert.match(gate.blockMessage({ kind: 'git-config' }, { filePath: `${REPO}/.git/config` }), /git remote set-url/);
});

test('pass: no-código / harness / gate apagado / sin repo / repo=home / repo sin arnés', () => {
  assert.equal(gate.computeStoryGate({ ...BASE, filePath: `${REPO}/specs/s.md` }).action, 'pass');
  assert.equal(gate.computeStoryGate({ ...BASE, filePath: '/u/.claude/agent-skills/skills/x/a.js' }).action, 'pass');
  assert.equal(gate.computeStoryGate({ ...BASE, gateEnabled: false }).action, 'pass');
  assert.equal(gate.computeStoryGate({ ...BASE, repoRoot: null }).action, 'pass');
  assert.equal(gate.computeStoryGate({ ...BASE, repoRoot: '/home/u' }).action, 'pass');
  assert.equal(gate.computeStoryGate({ ...BASE, repoHasTycon: false, repoHasStories: false }).action, 'pass');
});

// Un arreglo rápido que abrió la coordinadora por delegación nunca toca lo sensible (firmas, frenos, avisos, permisos, el
// perfil): eso va con la firma del dueño. Vale también en los repos del arnés, que es donde están esos archivos; el
// arreglo rápido que firmó una persona sigue como siempre.
// 🔴 mutación: sin mirar la vía del carril → la coordinadora edita scripts/lib/signatures.js con su propio arreglo.
test('adhoc-sensitive: el carril delegado no toca lo sensible, en ningún repo', () => {
  const delegado = { reason: 'x fix', maxFiles: 5, files: [], via: 'delegacion' };
  for (const [repo, archivo, harness] of [[REPO, 'scripts/lib/signatures.js', false], ['/w/arnes', 'scripts/lib/owner-window.js', true], [REPO, 'scripts/production/guard.sh', false]]) {
    const r = gate.computeStoryGate({ ...BASE, repoRoot: repo, filePath: `${repo}/${archivo}`, adhoc: delegado, isHarness: harness });
    assert.equal(r.action, 'block', `${archivo}: ${r.reason}`);
    assert.equal(r.kind, 'adhoc-sensitive', archivo);
    assert.ok(r.reason.includes(archivo), `el motivo nombra el archivo: ${r.reason}`);
  }
  // lo que no es sensible, por delegación: pasa (con la lista que se le da: unas skills instaladas aparte no la alcanzan)
  assert.equal(gate.computeStoryGate({ ...BASE, adhoc: delegado, sensitiveCheck: () => false }).action, 'pass');
  // el mismo archivo con el carril que firmó una persona: lo de siempre
  for (const via of ['terminal', 'ventana', undefined]) {
    const r = gate.computeStoryGate({ ...BASE, filePath: `${REPO}/scripts/lib/signatures.js`, adhoc: { ...delegado, via } });
    assert.equal(r.action, 'pass', `${via}: ${r.reason}`);
  }
  // y con el portón del repo apagado, el delegado tampoco
  assert.equal(gate.computeStoryGate({ ...BASE, filePath: `${REPO}/scripts/lib/signatures.js`, adhoc: delegado, gateEnabled: false }).kind, 'adhoc-sensitive');
});

// Unas skills instaladas aparte del arnés no alcanzan la lista de lo sensible: el portón no se cae, y el carril delegado
// no toca nada. El de una persona, sin la lista, sigue como siempre.
// 🔴 mutación: sin el resguardo → «Cannot find module» y el portón se cae en cada escritura del carril delegado.
test('adhoc-sensitive: sin la lista de lo sensible, el carril delegado se niega y el portón no se cae', () => {
  const delegado = { reason: 'x fix', maxFiles: 5, files: [], via: 'delegacion' };
  const sinLista = () => { throw new Error("Cannot find module 'scripts/lib/signatures.js'"); };
  const r = gate.computeStoryGate({ ...BASE, adhoc: delegado, sensitiveCheck: sinLista });
  assert.equal(r.action, 'block', r.reason);
  assert.equal(r.kind, 'adhoc-sensitive');
  assert.ok(r.reason.includes('src/Foo.cs') && r.reason.includes('signatures.js'), `el motivo nombra el archivo y la lista: ${r.reason}`);
  assert.equal(gate.computeStoryGate({ ...BASE, adhoc: { ...delegado, via: 'terminal' }, sensitiveCheck: sinLista }).action, 'pass');
});

// El mensaje del bloqueo sensible dice el motivo, no «código sin carril»: el carril está abierto, lo que falta es la firma.
// 🔴 mutación: sin la rama `adhoc-sensitive` en blockMessage → cae en «CÓDIGO SIN CARRIL» y manda a abrir un carril
// que ya está abierto.
test('adhoc-sensitive: el mensaje del bloqueo dice el motivo sensible, no «código sin carril»', () => {
  const delegado = { reason: 'x fix', maxFiles: 5, files: [], via: 'delegacion' };
  const filePath = `${REPO}/scripts/lib/signatures.js`;
  const r = gate.computeStoryGate({ ...BASE, filePath, adhoc: delegado });
  assert.equal(r.kind, 'adhoc-sensitive');
  const msg = gate.blockMessage(r, { filePath, repoRoot: REPO, via: 'Edit' });
  assert.doesNotMatch(msg, /CÓDIGO SIN CARRIL/, msg);
  assert.ok(msg.includes(r.reason), `el mensaje lleva el motivo: ${msg}`);
  assert.match(msg, /lo firma una persona/, msg);
  assert.match(msg, /detectado en Edit/, msg);
  // sin la lista de lo sensible no dice que el archivo es sensible: dice que falta la lista
  const sinLista = gate.computeStoryGate({ ...BASE, adhoc: delegado, sensitiveCheck: () => { throw new Error('sin lista'); } });
  const m2 = gate.blockMessage(sinLista, { filePath: `${REPO}/src/Foo.cs`, repoRoot: REPO });
  assert.doesNotMatch(m2, /ARCHIVO SENSIBLE|CÓDIGO SIN CARRIL/, m2);
  assert.match(m2, /FALTA LA LISTA DE LO SENSIBLE/, m2);
});

// El cupo de un arreglo rápido delegado: hasta 5 archivos, pida lo que pida.
// 🔴 mutación: el tope de antes (8) → un pedido de 8 queda en 8.
test('cupoDelegado: el arreglo rápido delegado queda en 5 archivos como mucho', () => {
  assert.equal(gate.DELEGATED_ADHOC_MAX_FILES, 5);
  for (const [pedido, queda] of [[1, 1], [5, 5], [6, 5], [8, 5], [50, 5]]) assert.equal(gate.cupoDelegado(pedido), queda, String(pedido));
});

test('no-lane: repo con .tycon/ (o con stories) sin marker ni ad-hoc → block', () => {
  const a = gate.computeStoryGate(BASE);
  assert.equal(a.action, 'block'); assert.equal(a.kind, 'no-lane');
  const b = gate.computeStoryGate({ ...BASE, repoHasTycon: false, repoHasStories: true });
  assert.equal(b.kind, 'no-lane');
});

test('marker: se mira ANTES que el repo (R2) — plan pendiente bloquea aunque el repo "no tenga stories"', () => {
  const marker = { storyId: '1.2', repoPath: REPO, stepsPending: [3, 4, 5] };
  const r = gate.computeStoryGate({ ...BASE, repoHasTycon: false, repoHasStories: false, marker });
  assert.equal(r.action, 'block'); assert.equal(r.kind, 'plan');
});

test('marker: plan cerrado → pass; plan pendiente pero archivo en OTRO repo → pass; repoPath desconocido → aplica', () => {
  assert.equal(gate.computeStoryGate({ ...BASE, marker: { storyId: '1.2', repoPath: REPO, stepsPending: [4, 5] } }).action, 'pass');
  assert.equal(gate.computeStoryGate({ ...BASE, filePath: '/w/Otro/src/a.cs', marker: { storyId: '1.2', repoPath: REPO, stepsPending: [3] } }).action, 'pass');
  assert.equal(gate.computeStoryGate({ ...BASE, marker: { storyId: '1.2', stepsPending: [3] } }).kind, 'plan');
  // repoPath con casing distinto (APFS/NTFS) sigue contando como el mismo repo
  assert.equal(gate.computeStoryGate({ ...BASE, marker: { storyId: '1.2', repoPath: '/W/mirepo', stepsPending: [3] } }).kind, 'plan');
});

test('adhoc: pasa; cupo cuenta sólo implementación; archivo ya contado no consume; case-insensitive', () => {
  const adhoc = { reason: 'hotfix botón guardar', maxFiles: 2, files: [`${REPO}/src/A.cs`, `${REPO}/src/B.cs`] };
  assert.equal(gate.computeStoryGate({ ...BASE, adhoc: { reason: 'x fix', files: [] } }).action, 'pass');
  const cap = gate.computeStoryGate({ ...BASE, filePath: `${REPO}/src/C.cs`, adhoc });
  assert.equal(cap.action, 'block'); assert.equal(cap.kind, 'adhoc-cap');
  assert.equal(gate.computeStoryGate({ ...BASE, filePath: `${REPO}/src/a.cs`, adhoc }).action, 'pass'); // ya contado (case-insens.)
  assert.equal(gate.computeStoryGate({ ...BASE, filePath: `${REPO}/tests/CTests.cs`, adhoc }).action, 'pass'); // test no cuenta
  assert.equal(gate.computeStoryGate({ ...BASE, adhoc: { reason: 'x fix', maxFiles: 'abc', files: new Array(8).fill('/z.cs') }, filePath: `${REPO}/src/Z9.cs` }).kind, 'adhoc-cap'); // default 8
});

const OCHO = Array.from({ length: 8 }, (_, i) => `${REPO}/src/f${i}.cs`);

// 🔴 Falla con: volver a declarar sin número en una pestaña sin permisos, que achica lo que la persona eligió y lo traba.
test('CupoAlDeclarar_SobreCupoSinNumero_ConservaLoElegido @story-8.181 @ac-14', () => {
  const elegido = { maxFiles: 12, sobreCupo: true };
  for (const via of ['delegacion', 'avisado', 'click', 'ventana']) assert.equal(gate.cupoAlDeclarar({ existing: elegido, via }), 12, via);
  // con un número, o sin la elección de la persona, sigue el cupo delegado
  assert.equal(gate.cupoAlDeclarar({ pedido: 12, existing: elegido, via: 'avisado' }), 5);
  assert.equal(gate.cupoAlDeclarar({ existing: { maxFiles: 8 }, via: 'delegacion' }), 5);
  assert.equal(gate.cupoAlDeclarar({ via: 'ventana' }), 8);
  assert.equal(gate.cupoAlDeclarar({ pedido: 3, via: 'click' }), 3);
});

// 🔴 Falla con: un cupo delegado que sigue clavado en 5 aunque la organización lo bajó, o un carril sin número que guarda
// el 8 de fábrica en vez del tope de la organización.
test('T15 CupoDelegado_RespetaElTopeQueRecibe @story-8.182 @ac-13 @ac-15 @ac-22', () => {
  const topes = { delegado: 3, maximo: 10 };
  assert.equal(gate.cupoDelegado(5, 3), 3);
  assert.equal(gate.cupoDelegado(2, 3), 2, 'pedir menos que el tope queda en lo pedido');
  assert.equal(gate.cupoDelegado(5), 5, 'sin tope, el de fábrica');
  assert.equal(gate.cupoAlDeclarar({ pedido: 5, via: 'delegacion', topes }), 3);
  assert.equal(gate.cupoAlDeclarar({ via: 'avisado', topes }), 3, 'sin número, por delegación: el tope delegado');
  assert.equal(gate.cupoAlDeclarar({ via: 'ventana', topes }), 10, 'sin número, con una persona: el tope de la organización');
  assert.equal(gate.cupoAlDeclarar({ via: 'ventana' }), 8, 'sin topes, los de fábrica');
  // un carril sin número legible se mide con el tope que le pasan
  assert.equal(gate.cupoDelCarril({ maxFiles: 'abc' }, 10), 10);
  assert.equal(gate.cupoDelCarril({ maxFiles: 4 }, 10), 4, 'el suyo manda');
  assert.equal(gate.cupoDelCarril({}), 8);
  // AC 22: el tope configurado más alto (6) no abre lo sensible ni el riesgo alto de un carril delegado
  const delegado = { reason: 'arreglo delegado', via: 'delegacion', maxFiles: gate.cupoAlDeclarar({ pedido: 6, via: 'delegacion', topes: { delegado: 6, maximo: 12 } }), files: [] };
  assert.equal(delegado.maxFiles, 6);
  const sensible = gate.computeStoryGate({ ...BASE, filePath: `${REPO}/scripts/lib/signatures.js`, adhoc: delegado, adhocRepoRoot: REPO, sensitiveCheck: (rel) => rel === 'scripts/lib/signatures.js' });
  assert.deepStrictEqual([sensible.action, sensible.kind], ['block', 'adhoc-sensitive']);
  const alto = gate.computeStoryGate({ ...BASE, filePath: `${REPO}/database/x.sql`, adhoc: delegado, adhocRepoRoot: REPO, sensitiveCheck: () => false, riesgoAlto: { value: true, rule: 'sql', reason: 'migración' } });
  assert.equal(alto.action, 'block', JSON.stringify(alto));
});

test('T16 StoryGate_MensajeDelTope_DiceElValor @story-8.182 @ac-18 — con un tope de 10, el mensaje dice 10 en los dos perfiles', () => {
  for (const harness of [true, false]) {
    const m = gate.textoDelTope({ harness, tocados: 10, cupo: 10, archivos: [] });
    assert.match(m, /cupo 10\b/, `harness=${harness}`);
    // La ruta del guion entre comillas puede traer un 8 (una copia «…-8»): no cuenta como tope escrito a mano.
    const sinRutas = m.replace(/"[^"]*"/g, '""');
    assert.doesNotMatch(sinRutas, /\b8\b/, `harness=${harness}: ningún 8 escrito a mano`);
  }
  // el portón sin carril nombra el cupo de la organización, no el de fábrica
  const nl = gate.blockMessage({ kind: 'no-lane' }, { filePath: BASE.filePath, repoRoot: REPO, topes: { delegado: 3, maximo: 10 } });
  assert.match(nl, /Cupo de la organización: 10 archivos/);
  assert.match(gate.blockMessage({ kind: 'no-lane' }, { filePath: BASE.filePath, repoRoot: REPO }), /Cupo de la organización: 8 archivos/, 'sin topes, el de fábrica');
});

test('T16 StoryGate_RepoDelArnesConCarril_FrenaAlPasarElTope @story-8.181 @ac-7', () => {
  const adhoc = { reason: 'arreglo en el arnés', maxFiles: 8, files: OCHO };
  // un clon del arnés puede no tener `.tycon/`: igual rige el tope
  const r = gate.computeStoryGate({ ...BASE, filePath: `${REPO}/src/nuevo.cs`, adhoc, isHarness: true, repoHasTycon: false, repoHasStories: false });
  assert.deepStrictEqual([r.action, r.kind, r.tocados, r.cupo], ['block', 'adhoc-cap', 8, 8]);
  assert.equal(gate.computeStoryGate({ ...BASE, filePath: `${REPO}/src/f0.cs`, adhoc, isHarness: true }).action, 'pass', 'ya contado');
  assert.equal(gate.computeStoryGate({ ...BASE, filePath: `${REPO}/src/nuevo.cs`, adhoc, isHarness: true, gateEnabled: false }).action, 'pass', 'el portón apagado se respeta');
});

test('T17 StoryGate_RepoDelArnesSinCarril_SiguePasando @story-8.181 @ac-7', () => {
  const marker = { storyId: '8.181', repoPath: REPO, stepScheme: 2, stepsPending: ['implement'], stepsCompleted: ['approve-plan'] };
  const adhoc = { reason: 'arreglo en el arnés', maxFiles: 8, files: OCHO };
  assert.equal(gate.computeStoryGate({ ...BASE, filePath: `${REPO}/src/nuevo.cs`, isHarness: true }).action, 'pass', 'sin carril');
  assert.equal(gate.computeStoryGate({ ...BASE, filePath: `${REPO}/src/nuevo.cs`, adhoc, marker, isHarness: true }).action, 'pass', 'con una ejecución de historia');
});

test('T18 StoryGate_AlPasarElTope_RecomiendaHistoriaYOfreceElClick @story-8.181 @ac-8', () => {
  const m = gate.blockMessage({ kind: 'adhoc-cap', reason: 'r', tocados: 8, cupo: 8 }, { filePath: `${REPO}/src/nuevo.cs` });
  assert.match(m, /Ibas a tocar otro más/);
  assert.ok(m.indexOf('historia') >= 0 && m.indexOf('historia') < m.indexOf('click'), m);
  assert.doesNotMatch(m, /cupo mayor|re-declar/i);
  assert.match(m, /sólo los archivos de implementación/);
});

test('blockMessage: cada kind tiene sus salidas; no-lane lista adopt-session si hay markers ajenos', () => {
  const nl = gate.blockMessage({ kind: 'no-lane' }, { filePath: BASE.filePath, repoRoot: REPO, otherMarkers: [{ sessionId: 'abc', storyId: '2.1' }] });
  assert.match(nl, /adopt-session abc/); assert.match(nl, /adhoc set/); assert.match(nl, /tycon-pipeline/); assert.match(nl, /Barry/);
  assert.match(gate.blockMessage({ kind: 'plan' }, { filePath: BASE.filePath, marker: { storyId: '2.1' } }), /complete-step 3 --approved/);
  assert.match(gate.blockMessage({ kind: 'adhoc-cap', reason: 'r' }, { filePath: BASE.filePath }), /maxFiles/);
  assert.match(gate.blockMessage({ kind: 'state-dir' }, { filePath: '/x' }), /marker\.js/);
});

// ── story-gate-io con state dir temporal ─────────────────────────────────────────────────────────
function tmpState() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-'));
  fs.mkdirSync(path.join(d, 'active'), { recursive: true });
  return d;
}
function mkRepo(withTycon) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-'));
  fs.mkdirSync(path.join(r, '.git'));
  fs.mkdirSync(path.join(r, 'src'));
  if (withTycon) fs.mkdirSync(path.join(r, '.tycon'));
  return r;
}

// La declaración del arreglo rápido como la deja `marker.js adhoc set`: el archivo con la hora de la firma y el renglón
// `adhoc-lane-signed` de esa sesión en gates.log.
function adhocFirmado(stateDir, sid, obj, { firmaTs = new Date(Date.now() - 1000), destino = sid } = {}) {
  const firmadaEn = new Date(firmaTs.getTime() + 500).toISOString();
  fs.mkdirSync(stateDir, { recursive: true });
  fs.appendFileSync(path.join(stateDir, 'gates.log'), `${JSON.stringify({ ts: firmaTs.toISOString(), name: 'adhoc-lane-signed', status: 'ok', via: 'ventana', sesion: sid, destino })}\n`);
  return io.writeAdhoc(stateDir, sid, { ...obj, firmadaEn });
}

// 8.141 T18 AdhocSinFirma_NoAbreElPorton @story-8.141 @ac-4 @ac-8
// El portón abre con la declaración del arreglo rápido sólo si trae su firma en gates.log. Limitación: gates.log vive en
// la misma carpeta de estado; esto frena el archivo escrito suelto, no a quien esquive el freno de esa carpeta.
// 🔴 Falla con: un archivo del arreglo rápido escrito a mano (sin la hora de la firma, sin su renglón, con el renglón de
// otra sesión o de otro momento) que abre el portón.
test('8.141 T18 AdhocSinFirma_NoAbreElPorton', () => {
  const ahora = new Date().toISOString();
  const base = { reason: 'hotfix x', maxFiles: 8, files: [], declaredAt: ahora, lastTouch: ahora };
  const repo = mkRepo(true);
  const f = path.join(repo, 'src/a.ts');
  const veredicto = (stateDir) => io.evaluate({ filePath: f, sessionId: 's1', stateDir }).verdict.kind;
  // a mano, sin la hora de la firma
  let sd = tmpState();
  io.writeAdhoc(sd, 's1', base);
  assert.equal(veredicto(sd), 'no-lane', 'sin la hora de la firma');
  // con la hora pero sin renglón
  sd = tmpState();
  io.writeAdhoc(sd, 's1', { ...base, firmadaEn: ahora });
  assert.equal(veredicto(sd), 'no-lane', 'sin el renglón adhoc-lane-signed');
  // el bloqueo dice que hay una declaración sin firma reconocida, y por qué; el registro también
  const sinFirma = io.evaluate({ filePath: f, sessionId: 's1', stateDir: sd });
  assert.match(sinFirma.message, /declaración del arreglo rápido.*sin su firma/s);
  assert.match(sinFirma.message, /no está el renglón de su firma/);
  const bloqueo = fs.readFileSync(path.join(sd, 'gates.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.name === 'story-gate').pop();
  assert.match(String(bloqueo.adhocSinFirma), /no está el renglón de su firma/);
  // el renglón es de otra sesión
  sd = tmpState();
  adhocFirmado(sd, 's1', base, { destino: 's2' });
  assert.equal(veredicto(sd), 'no-lane', 'firma de otra sesión');
  // el renglón es de mucho antes de la declaración
  sd = tmpState();
  const vieja = adhocFirmado(sd, 's1', base, { firmaTs: new Date(Date.now() - 3600e3) });
  io.writeAdhoc(sd, 's1', { ...vieja, firmadaEn: ahora });
  assert.equal(veredicto(sd), 'no-lane', 'firma de otro momento');
  // firmada: abre, y sumar un archivo al cupo no le saca la firma
  sd = tmpState();
  adhocFirmado(sd, 's1', base);
  assert.equal(io.evaluate({ filePath: f, sessionId: 's1', stateDir: sd }).verdict.action, 'pass');
  io.recordAdhocFile(sd, 's1', f);
  assert.equal(io.evaluate({ filePath: f, sessionId: 's1', stateDir: sd }).verdict.action, 'pass');
});

test('io.evaluate: repo sin .tycon ni stories → pass; con .tycon → no-lane; con adhoc → pass; marker plan → block', () => {
  const stateDir = tmpState();
  const plain = mkRepo(false);
  assert.equal(io.evaluate({ filePath: path.join(plain, 'src/a.ts'), sessionId: 's1', stateDir }).verdict.action, 'pass');

  const repo = mkRepo(true);
  const f = path.join(repo, 'src/a.ts');
  const r1 = io.evaluate({ filePath: f, sessionId: 's1', stateDir });
  assert.equal(r1.verdict.kind, 'no-lane'); assert.match(r1.message, /CÓDIGO SIN CARRIL/);
  assert.match(fs.readFileSync(path.join(stateDir, 'gates.log'), 'utf8'), /"name":"story-gate"/);
  // La entry lleva el repo (namespace) — misma key `repoPath` que marker.js.
  const sgEntry = fs.readFileSync(path.join(stateDir, 'gates.log'), 'utf8').split('\n').filter(Boolean)
    .map((l) => JSON.parse(l)).find((e) => e.name === 'story-gate' && e.status === 'blocked');
  assert.ok(sgEntry && sgEntry.repoPath, 'story-gate blocked lleva repoPath');
  assert.equal(fs.realpathSync(sgEntry.repoPath), fs.realpathSync(repo));

  adhocFirmado(stateDir, 's1', { reason: 'hotfix x', maxFiles: 8, files: [], declaredAt: new Date().toISOString(), lastTouch: new Date().toISOString() });
  assert.equal(io.evaluate({ filePath: f, sessionId: 's1', stateDir }).verdict.action, 'pass');
  io.recordAdhocFile(stateDir, 's1', f);
  assert.deepEqual(io.readAdhoc(stateDir, 's1').files, [f]);
  // ad-hoc stale (7h) no vale
  io.writeAdhoc(stateDir, 's1', { reason: 'hotfix x', files: [], declaredAt: new Date(Date.now() - 7 * 3600e3).toISOString(), lastTouch: new Date(Date.now() - 7 * 3600e3).toISOString() });
  assert.equal(io.evaluate({ filePath: f, sessionId: 's1', stateDir }).verdict.kind, 'no-lane');

  fs.writeFileSync(path.join(stateDir, 'active', 's1.json'), JSON.stringify({ storyId: '1.1', sessionId: 's1', repoPath: repo, stepsPending: [3, 4], lastTouch: new Date().toISOString() }));
  assert.equal(io.evaluate({ filePath: f, sessionId: 's1', stateDir }).verdict.kind, 'plan');
  // otra sesión con marker sobre el repo → aparece como adopt-session en no-lane
  fs.writeFileSync(path.join(stateDir, 'active', 's2.json'), JSON.stringify({ storyId: '9.9', sessionId: 's2', repoPath: repo, stepsPending: [5], lastTouch: new Date().toISOString() }));
  const r3 = io.evaluate({ filePath: f, sessionId: 's3', stateDir });
  assert.equal(r3.verdict.kind, 'no-lane'); assert.match(r3.message, /adopt-session s2/);
  // Write al state dir → block siempre
  assert.equal(io.evaluate({ filePath: path.join(stateDir, 'active', 's1.json'), sessionId: 's1', stateDir }).verdict.kind, 'state-dir');
});

// ── guard de Bash ────────────────────────────────────────────────────────────────────────────────
test('extractWriteTargets: redirecciones, tee, sed -i, perl -pi, cp/mv, open(w), writeFileSync', () => {
  const T = (cmd) => bash.extractWriteTargets(cmd).sort();
  assert.deepEqual(T("cat > src/Foo.cs <<'EOF'\nx\nEOF"), ['src/Foo.cs']);
  assert.deepEqual(T('echo hi >> "src/a b.ts"'), ['src/a b.ts']);
  assert.deepEqual(T('cat src/a.ts > /dev/null 2>&1'), []);
  assert.deepEqual(T('cmd 2> err.log'), ['err.log']);
  assert.deepEqual(T('echo x | tee -a src/a.ts src/b.ts'), ['src/a.ts', 'src/b.ts']);
  assert.deepEqual(T("sed -i '' 's/a/b/' src/a.cs"), ['src/a.cs']);
  assert.deepEqual(T('sed -i.bak -e s/a/b/ src/a.cs'), ['src/a.cs']);
  assert.deepEqual(T("sed -n '1,5p' src/a.cs"), []); // sin -i no escribe
  assert.deepEqual(T("perl -pi -e 's/a/b/' src/a.ts"), ['src/a.ts']);
  assert.deepEqual(T('cp tmp.cs src/Foo.cs && mv x.ts src/y.ts'), ['src/Foo.cs', 'src/y.ts']);
  assert.deepEqual(T(`python3 -c "open('src/a.py','w').write('x')"`), ['src/a.py']);
  assert.deepEqual(T(`node -e "require('fs').writeFileSync('src/a.js','x')"`), ['src/a.js']);
  assert.deepEqual(T('grep -rn foo src/ | head'), []);
  assert.deepEqual(T('git diff > /tmp/p.patch'), ['/tmp/p.patch']);
});

test('extractWriteTargets: NO lee heredocs/strings como comandos (H1/H2/H3 review #2)', () => {
  const T = (cmd) => bash.extractWriteTargets(cmd).sort();
  // mensaje de commit HEREDOC (convención del equipo) que cita paths / flechas / blockquotes
  assert.deepEqual(T('git commit -m "$(cat <<\'EOF\'\nfeat(1.2): mover a.ts\n- src/a.ts -> src/b.ts\n> nota: cat > src/x.ts\nEOF\n)"'), []);
  // .md / .html escritos por heredoc cuyo CUERPO menciona código
  assert.deepEqual(T('cat > SKILL.md <<\'EOF\'\nejemplo: cat > src/Foo.cs <<X\nEOF'), ['SKILL.md']);
  assert.deepEqual(T('cat > report.html <<EOF\n<li>src/Foo.ts</li>\nEOF'), ['report.html']);
  assert.deepEqual(T('cat > notes.md <<\'EOF\'\n> cita: ver src/Foo.cs\nEOF'), ['notes.md']);
  // strings con > o paths
  assert.deepEqual(T('git commit -m "fix > src/x.ts"'), []);
  assert.deepEqual(T('echo "a > src/b.ts" '), []);
  // tee no cruza líneas
  assert.deepEqual(T('dotnet build 2>&1 | tee build.log\ngrep -n error src/Foo.cs'), ['build.log']);
  // `sed` como palabra suelta o flag -i de otro comando
  assert.deepEqual(T('grep -i "sed" src/foo.ts'), []);
  assert.deepEqual(T('grep -rn "sed -i" src/Foo.ts'), []);
  assert.deepEqual(T('rg -i sed -g "*.ts"'), []);
  assert.deepEqual(T('npm i && ls src/a.ts'), []);
  // los targets reales siguen saliendo
  assert.deepEqual(T('echo hi >> "src/a b.ts"'), ['src/a b.ts']);
  assert.deepEqual(T('echo x | tee "src/a.ts"'), ['src/a.ts']);
  assert.deepEqual(T('sudo sed -i.bak s/a/b/ src/a.cs'), ['src/a.cs']);
  // cd inicial
  assert.equal(bash.leadingCd('cd Backend && cat > src/a.cs <<EOF\nEOF'), 'Backend');
  assert.equal(bash.leadingCd('ls; cd x'), null);
});

test('on-bash-write-gate.handle: bloquea heredoc a código sin carril; deja pasar lectura y no-código', () => {
  const stateDir = tmpState();
  const repo = mkRepo(true);
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const b = bash.handle(ev("cat > src/Foo.cs <<'EOF'\nclass X{}\nEOF"), { stateDir });
  assert.ok(b && /CÓDIGO SIN CARRIL/.test(b.block) && /Bash:/.test(b.block));
  assert.equal(bash.handle(ev('sed -n 1,5p src/Foo.cs'), { stateDir }), null);
  assert.equal(bash.handle(ev('echo x > notes.md'), { stateDir }), null);
  assert.equal(bash.handle(ev('echo x > /tmp/scratch.ts'), { stateDir }), null); // fuera de repo
  adhocFirmado(stateDir, 's1', { reason: 'hotfix x', files: [], declaredAt: new Date().toISOString(), lastTouch: new Date().toISOString() });
  assert.equal(bash.handle(ev("cat > src/Foo.cs <<'EOF'\nx\nEOF"), { stateDir }), null);
  // Write al state dir por Bash también se deniega
  const sd = bash.handle(ev(`echo '{}' > ${conBarras(path.join(stateDir, 'active', 's1.json'))}`), { stateDir });
  assert.ok(sd && /ESTADO DEL PIPELINE/.test(sd.block));
  // `cd <dir> &&` resuelve el target contra ese dir
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'nocwd-'));
  io.writeAdhoc(stateDir, 's9', { reason: 'x', files: [], declaredAt: new Date(Date.now() - 7 * 3600e3).toISOString(), lastTouch: new Date(Date.now() - 7 * 3600e3).toISOString() }); // stale → no vale
  const cdb = bash.handle({ tool_name: 'Bash', session_id: 's9', cwd: outside, tool_input: { command: `cd ${conBarras(repo)} && cat > src/Foo.cs <<'EOF'\nx\nEOF` } }, { stateDir });
  assert.ok(cdb && /CÓDIGO SIN CARRIL/.test(cdb.block));
  // pasa bajo ad-hoc Y registra el archivo en el cupo
  const f2 = path.join(repo, 'src', 'Bar.cs');
  assert.equal(bash.handle(ev(`cat > ${conBarras(f2)} <<'EOF'\nx\nEOF`), { stateDir }), null);
  assert.ok(io.readAdhoc(stateDir, 's1').files.some((f) => f === f2));
  // env off apaga el hook entero (documentado así)
  process.env.TYCON_STORY_GATE = 'off';
  try { assert.equal(bash.handle(ev("cat > src/Foo.cs <<'EOF'\nx\nEOF"), { stateDir: tmpState() }), null); } finally { delete process.env.TYCON_STORY_GATE; }
});

test('on-story-gate.handle (Edit|Write): bloquea sin carril, pasa con marker, env off apaga', () => {
  const onStoryGate = require(path.join(SCRIPTS, 'on-story-gate.js'));
  const stateDir = tmpState();
  const repo = mkRepo(true);
  const ev = { tool_name: 'Edit', session_id: 's1', cwd: repo, tool_input: { file_path: path.join(repo, 'src', 'A.cs') } };
  const b = onStoryGate.handle(ev, { stateDir });
  assert.ok(b && /CÓDIGO SIN CARRIL/.test(b.block) && /detectado en Edit/.test(b.block));
  fs.writeFileSync(path.join(stateDir, 'active', 's1.json'), JSON.stringify({ storyId: '1.1', sessionId: 's1', repoPath: repo, stepsPending: [4], lastTouch: new Date().toISOString() }));
  assert.equal(onStoryGate.handle(ev, { stateDir }), null);
  process.env.TYCON_STORY_GATE = 'off';
  try { assert.equal(onStoryGate.handle({ ...ev, session_id: 'sX' }, { stateDir }), null); } finally { delete process.env.TYCON_STORY_GATE; }
});

test('listOtherMarkers: ignora stale, terminados (stepsPending []) y markers de otro repo (H11)', () => {
  const stateDir = tmpState();
  const repo = mkRepo(true);
  const f = path.join(repo, 'src', 'a.ts');
  const now = new Date().toISOString();
  const w = (sid, m) => fs.writeFileSync(path.join(stateDir, 'active', `${sid}.json`), JSON.stringify({ sessionId: sid, lastTouch: now, ...m }));
  w('done', { storyId: 'D', repoPath: repo, stepsPending: [] });
  w('stale', { storyId: 'S', repoPath: repo, stepsPending: [5], lastTouch: new Date(Date.now() - 7 * 3600e3).toISOString() });
  w('other', { storyId: 'O', repoPath: '/otro/repo', stepsPending: [5] });
  w('live', { storyId: 'L', repoPath: repo, stepsPending: [5] });
  assert.deepEqual(io.listOtherMarkers(stateDir, 'me', f).map((m) => m.storyId), ['L']);
});


// ── Carril: se declara o se pregunta — no hay detección por frase ─────────────
// El carril no se detecta por regex sobre la frase: cada calibración de un regex produce la falla
// opuesta (un "dale, probá con 2.5 segundos" fijaría carril, por ejemplo).
// El contrato que estos tests protegen:
//   1. Un ad-hoc declarado no se anula por lo que diga un prompt posterior.
//   2. Sin marker y sin ad-hoc, el portón bloquea y el mensaje manda a PREGUNTAR al user.
//   3. Declarar el ad-hoc (`marker.js adhoc set`) es una firma del dueño en la ventana de permiso: vive en marker.js y
//      en owner-window.js, y lo prueban story-gate-cli.test.js y owner-window.test.js.

test('un ad-hoc declarado NO se anula por un prompt posterior (el voiding se fue con el regex)', () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'state-'));
  const sid = 's-novoid';
  adhocFirmado(stateDir, sid, { reason: 'arreglá el bug del redirect', maxFiles: 8, files: [], declaredAt: new Date().toISOString(), lastTouch: new Date().toISOString() });
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-'));
  fs.mkdirSync(path.join(repo, '.git')); fs.mkdirSync(path.join(repo, '.tycon')); fs.mkdirSync(path.join(repo, 'src'));
  const file = path.join(repo, 'src', 'Foo.cs');
  assert.equal(io.evaluate({ filePath: file, sessionId: sid, stateDir, via: 'Edit' }).verdict.action, 'pass');
  // Una frase con pinta de story no anula el ad-hoc a mitad de trabajo: el portón no lee los mensajes.
  const r = io.evaluate({ filePath: file, sessionId: sid, stateDir, via: 'Edit' });
  assert.equal(r.verdict.action, 'pass', 'el ad-hoc declarado sigue cubriendo — nadie lo anuló por regex');
});

test('sin carril el portón bloquea y el mensaje manda a preguntar en castellano llano', () => {
  const msg = gate.blockMessage(
    { kind: 'no-lane' },
    { file: '/repo/database/x.sql', repoRoot: '/repo', otherMarkers: [] },
  );
  assert.match(msg, /PREGUNTALE/i, 'la salida sin carril es preguntar, no adivinar');
  assert.match(msg, /castellano llano/i);
  assert.match(msg, /adhoc set/, 'el camino del atajo declarado sigue documentado');
  assert.match(msg, /ventana de permiso/, 'el atajo lo aprueba el dueño en la ventana');
  assert.doesNotMatch(msg, /fragmento LITERAL|LITERAL de un prompt/i, 'no pide citar al user');
});

test('T34 SinCarril_TraeLaPreguntaAprobada_TextualYSinCuadro', () => {
  const msg = gate.blockMessage({ kind: 'no-lane' }, { filePath: '/repo/src/a.ts', repoRoot: '/repo', otherMarkers: [] });
  const pregunta = [
    'Este cambio no tiene historia. ¿Cómo sigo?',
    '1. Directo en el código (arreglo rápido: corre igual las pruebas y la revisión). Escribí: arreglo rápido: <qué cambio>',
    '2. Con historia. Escribí: con historia',
    'Lo tenés que escribir vos en el chat: el cuadro de botones no vale.',
  ];
  const lineas = msg.split('\n').map((l) => l.trim());
  const desde = lineas.indexOf(pregunta[0]);
  assert.ok(desde >= 0, 'el bloqueo trae la pregunta aprobada, con su primera línea tal cual');
  assert.deepEqual(lineas.slice(desde, desde + pregunta.length), pregunta, 'las cuatro líneas, seguidas y sin cambios');
  assert.match(msg, /textual/i, 'le dice al agente que la muestre tal cual');
  assert.match(msg, /cuadro de opciones/i, 'y que no la ponga en un cuadro de opciones');
});

// ── repo del harness: el dato lo resuelve el borde (remoto); la carpeta es sólo el respaldo ──────
test('harness: `isHarness` booleano manda sobre la carpeta; sin él decide la carpeta (respaldo)', () => {
  // Producto debajo de una carpeta llamada como el arnés: el borde dijo que NO es el arnés → bloquea.
  const producto = { ...BASE, filePath: '/w/tycon-claude-guides/MiProducto/src/Foo.cs', repoRoot: '/w/tycon-claude-guides/MiProducto' };
  assert.equal(gate.computeStoryGate({ ...producto, isHarness: false }).kind, 'no-lane');
  // Clon del arnés en una carpeta con otro nombre: el borde dijo que SÍ → pasa.
  const clon = gate.computeStoryGate({ ...BASE, filePath: '/tmp/scratchpad/tcg/scripts/hooks/a.js', repoRoot: '/tmp/scratchpad/tcg', isHarness: true });
  assert.equal(clon.action, 'pass'); assert.match(clon.reason, /harness/);
  // Nadie resolvió el dato (llamador sin el dato): la conducta por defecto, por carpeta.
  assert.equal(gate.computeStoryGate(producto).action, 'pass');
  // El state-dir bloquea siempre, también en un repo del harness.
  assert.equal(gate.computeStoryGate({ ...BASE, filePath: '/home/u/.claude/.tycon-pipeline/active/s1.json', isHarness: true }).kind, 'state-dir');
});

// ── installed-tree: el árbol instalado del arnés no se escribe, en ningún modo ─────────
function mkInstalled() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'inst-')));
  const tree = path.join(base, '.tycon', 'harness');
  fs.mkdirSync(path.join(tree, 'skills'), { recursive: true });
  fs.mkdirSync(path.join(base, '.claude'), { recursive: true });
  fs.symlinkSync(tree, path.join(base, '.claude', 'tycon-harness'), 'junction');
  return { base, tree, link: path.join(base, '.claude', 'tycon-harness'), roots: [tree] };
}

test('InstalledTree_DeniedAlways', () => {
  const { tree } = mkInstalled();
  const roots = [tree];
  const marker = { storyId: '9.9', stepsPending: [], repoPath: '/w/otro' };
  for (const f of [path.join(tree, 'skills', 'a.js'), path.join(tree, 'guia.md')]) {
    for (const extra of [{}, { marker }, { gateEnabled: false }, { isHarness: true }]) {
      const r = gate.computeStoryGate({ ...BASE, filePath: f, realFilePath: f, installedRoots: roots, ...extra });
      assert.equal(r.action, 'block', `${f} ${JSON.stringify(extra)}`);
      assert.equal(r.kind, 'installed-tree');
    }
  }
});

test('InstalledTree_ClonesConfigProjectPass', () => {
  const { base, tree } = mkInstalled();
  const roots = [tree];
  const wt = path.join(base, 'SourceCode', 'tycon-harness-wt-x', 'skills', 'a.js');
  for (const f of [wt, path.join(base, '.tycon', 'config.json'), `${REPO}/specs/s.md`, path.join(os.tmpdir(), 'x.md')]) {
    const r = gate.computeStoryGate({ ...BASE, filePath: f, realFilePath: f, installedRoots: roots });
    assert.notEqual(r.kind, 'installed-tree', f);
  }
});

test('InstalledTree_MessageInPlainWords', () => {
  const { tree } = mkInstalled();
  const f = path.join(tree, 'guia.md');
  const r = gate.computeStoryGate({ ...BASE, filePath: f, realFilePath: f, installedRoots: [tree] });
  const m = gate.blockMessage(r, { filePath: f });
  assert.match(m, /^⛔ el arnés instalado no se edita/);
  assert.match(m, /El arnés se cambia con un pedido a su repo, no editando la instalación\./);
  assert.match(m, /La próxima actualización reemplaza este árbol entero\./);
  assert.doesNotMatch(m, /installed-tree|kind|[A-Z]{3,}-[CW]\d/);
  // un paquete de revisores propio escrito en el árbol: el mensaje dice que ahí se pierde
  const pk = path.join(tree, 'packs', 'mi-stack', 'pack.json');
  const rp = gate.computeStoryGate({ ...BASE, filePath: pk, realFilePath: pk, installedRoots: [tree] });
  const mp = gate.blockMessage(rp, { filePath: pk });
  assert.match(mp, /paquete de revisores propio tampoco va acá/);
  // nombra el lugar que sobrevive a las actualizaciones, y cómo armarlo si no lo hay
  assert.match(mp, /repo del perfil/);
  assert.match(mp, /packs\/<nombre>\//);
  assert.match(mp, /harness\.js team-init --local/);
  assert.match(mp, /aunque seas una sola persona/);
  assert.doesNotMatch(mp, /todavía no tiene un lugar/);
  assert.doesNotMatch(m, /paquete de revisores/);
  // una carpeta packs más abajo en el árbol no es la de los paquetes
  const doc = path.join(tree, 'docs', 'packs', 'x.md');
  const rd = gate.computeStoryGate({ ...BASE, filePath: doc, realFilePath: doc, installedRoots: [tree] });
  assert.doesNotMatch(gate.blockMessage(rd, { filePath: doc }), /paquete de revisores/);
});

test('StateDir_ByRealPath', () => {
  const real = fs.realpathSync(tmpState());
  const linkBase = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lnk-')));
  const link = path.join(linkBase, '.tycon-pipeline');
  fs.symlinkSync(real, link, 'junction');
  const r = io.evaluate({ filePath: path.join(link, 'active', 's1.json'), sessionId: 's1', stateDir: real, installedRoots: [] });
  assert.equal(r.verdict.action, 'block');
  assert.equal(r.verdict.kind, 'state-dir');
});

test('BashWrite_InstalledTree_Denied', () => {
  const { tree, link } = mkInstalled();
  const stateDir = tmpState();
  const repo = mkRepo(false);
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const opts = { stateDir, installedRoots: [tree] };
  for (const cmd of [`echo x > ${conBarras(path.join(tree, 'a.md'))}`, `cp src/a ${conBarras(path.join(link, 'b.js'))}`, `echo x | tee ${conBarras(path.join(tree, 'c.txt'))}`]) {
    const b = bash.handle(ev(cmd), opts);
    assert.ok(b && /el arnés instalado no se edita/.test(b.block), cmd);
  }
  assert.equal(bash.handle(ev('echo x > ./proyecto.md'), opts), null);
});

// 🔴 Falla con: el lector de escrituras que no sigue el `cd` del medio del comando (`echo; cd <arnés>; echo x > a.txt`
//    escribe en el arnés y pasaba) o que pega a la carpeta del `cd` una ruta que empieza con una variable de valor
//    absoluto (`cd <arnés> && S=/tmp/x; … > $S/c$n.txt` frenaba como `<arnés>/$S/c$n.txt`).
test('BashWrite_InstalledTree_SigueElCd @T-1048', () => {
  const { tree } = mkInstalled();
  const stateDir = tmpState();
  const repo = fs.realpathSync(mkRepo(false));
  const scr = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'scr-')));
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const opts = { stateDir, installedRoots: [tree] };
  // frena con el cartel del árbol, o con el de un destino que no se resuelve y nombra el arnés (el «no sé» de siempre)
  const frena = (cmd) => Boolean((bash.handle(ev(cmd), opts) || {}).block);
  // la variable vale una carpeta absoluta fuera del arnés: la salida va ahí, con o sin la otra variable sin saber
  for (const cmd of [
    `cd ${conBarras(tree)} && S=${conBarras(scr)}; for n in 1 2; do gh pr checks $n > $S/c$n.txt; done`,
    `cd ${conBarras(tree)}; S=${conBarras(scr)}; gh pr checks 1 > $S/c$n.txt`,
  ]) assert.ok(!frena(cmd), cmd);
  // las negativas: el cd (del principio o del medio) o la variable llevan al arnés, y una variable que no se sabe
  for (const cmd of [
    `echo hola; cd ${conBarras(tree)}; echo x > a.txt`,
    `X=1; cd ${conBarras(tree)}; echo x > a.txt`,
    `cd ${conBarras(tree)}; echo x > a.txt`,
    `cd ${conBarras(scr)} && S=${conBarras(tree)}; for n in 1 2; do gh pr checks $n > $S/c$n.txt; done`,
    `cd ${conBarras(scr)}; S=${conBarras(path.join(tree, 'sub'))}; echo x > $S/$n.txt`,
    `cd ${conBarras(tree)} && echo x > $NOSE/a.txt`,
  ]) assert.ok(frena(cmd), cmd);
  // con la sesión parada en el arnés, un cd del medio que puede no correr (un `&&` al final del renglón de antes, una
  // carpeta que no existe) o con algo de antes que escribe sin que el lector lo vea como destino (`touch`): como hoy
  const enElArbol = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: tree, tool_input: { command } });
  for (const cmd of [
    `test -d /nada &&\ncd ${conBarras(scr)}\necho x > a.txt`,
    `false &&\ncd ${conBarras(scr)}; echo x > a.txt`,
    `touch a.txt; cd ${conBarras(scr)}; echo ok`,
    `mkfifo a.js; cd ${conBarras(scr)}; echo ok`,
    `echo hola; cd ${conBarras(path.join(scr, 'no-existe'))}; echo x > a.txt`,
    `echo hola; cd ${conBarras(scr)}{,x}; echo x > a.txt`,
    `USERPROFILE=${conBarras(tree)} HOME=${conBarras(tree)}; cd ~; echo x > a.txt`,
  ]) assert.ok(Boolean((bash.handle(enElArbol(cmd), opts) || {}).block), cmd);
  assert.equal(bash.handle(enElArbol(`echo hola; cd ${conBarras(scr)}; echo x > a.txt`), opts), null);
});

// 🔴 Falla con: un `cd` que el lector no sigue (lo de antes no es sólo de programas que leen) dejaba los relativos de
//    después resueltos contra la carpeta de la sesión (`git status; cd <arnés>; echo x > a.txt` escribe en el arnés y
//    pasaba); con algo relativo escrito antes del cd, el freno miraba una sola de las dos carpetas posibles; y un `cd` a
//    una carpeta que no se resuelve pero nombra el arnés no se juzgaba (T-1054).
test('BashWrite_InstalledTree_CdSinSeguir @T-1054', () => {
  const { base, tree } = mkInstalled();
  const stateDir = tmpState();
  const repo = fs.realpathSync(mkRepo(false));
  const scr = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'scr-')));
  const ev = (command, cwd = repo) => ({ tool_name: 'Bash', session_id: 's1', cwd, tool_input: { command } });
  const opts = { stateDir, installedRoots: [tree] };
  const frena = (cmd, cwd) => Boolean((bash.handle(ev(cmd, cwd), opts) || {}).block);
  for (const cmd of [
    `git status; cd ${conBarras(tree)}; echo x > a.txt`,
    `touch b; cd ${conBarras(tree)}; echo x > a.txt`,
    `git status\ncd ${conBarras(tree)}\nsed -n 1p x > a.txt`,
    `git status; cd ${conBarras(tree)} && echo x > a.txt`,
    `cp x a.txt; cd ${conBarras(tree)}; echo x > c.txt`,
    `git fetch; cd ${conBarras(scr)}; cd ${conBarras(tree)}; echo x > c.txt`,
    `T=${conBarras(tree)}; git status; cd $T/$NOSE; echo x > a.txt`,
    // las formas de cd que la revisión de Fable encontró sin leer: opciones, la carpeta en un $(…), pushd, cd solo
    `git status; cd -- ${conBarras(tree)}; echo x > a.txt`,
    `git status; cd -P ${conBarras(tree)}; echo x > a.txt`,
    `git status; cd $(echo ${conBarras(tree)}); echo x > a.txt`,
    `pushd ${conBarras(tree)}; echo x > a.txt`,
    `cd ${conBarras(scr)}; pushd ${conBarras(tree)}; echo x > a.txt`,
    `USERPROFILE=${conBarras(base)} HOME=${conBarras(base)}; git status; cd; echo x > .tycon/harness/a.txt`,
    // el alcance del cd no lo corta un `)` de comentario o de case, ni un cd que puede no correr o que se deshace
    `git status\ncd ${conBarras(tree)}\n# 1) marca\necho x > a.txt`,
    `git status; cd ${conBarras(tree)}; case x in x) echo x > a.txt;; esac`,
    `cd ${conBarras(tree)}; false && cd /tmp; echo x > a.txt`,
    `cd ${conBarras(tree)}; cd /tmp; cd -; echo x > a.txt`,
    `cd ${conBarras(tree)}; pushd /tmp; popd; echo x > a.txt`,
    `cd ${conBarras(tree)}; cd /tmp || true; echo x > a.txt`,
    `cd ${conBarras(tree)}; cd /tmp & echo x > a.txt`,
    `cd ${conBarras(tree)}; if true; then cd /tmp; fi; echo x > a.txt`,
    // la carpeta con comillas en una parte de la palabra
    `git status; cd "${tree}"/; echo x > a.txt`,
    `T=${conBarras(tree)}; git status; cd "$T"/; echo x > a.txt`,
    // tercera revisión: un case abierto antes del cd, un cd relativo después de un paréntesis, lo escrito antes que
    // corre después (bucle, función), comillas invertidas, pushd en cadena, volver atrás con $OLDPWD o ~-
    `(case a in a) cd ${conBarras(tree)};; b) :;; esac; echo x > a.txt)`,
    `cd ${conBarras(tree)}; (cd /tmp; ls); cd skills; echo x > a.txt`,
    `for i in 1 2; do echo x > a.txt; cd ${conBarras(tree)}; done`,
    `f() { echo x > a.txt; }; git status; cd ${conBarras(tree)}; f`,
    `git status; cd \`echo ${conBarras(tree)}\`; echo x > a.txt`,
    `cd /tmp && pushd ${conBarras(tree)} && echo x > a.txt`,
    `cd ${conBarras(tree)}; cd /tmp; cd "$OLDPWD"; echo x > a.txt`,
    `cd ${conBarras(tree)}; cd /tmp; cd ~-; echo x > a.txt`,
    // un cd siguiente no corta el alcance: puede fallar y dejar la escritura en el arnés
    `cd ${conBarras(tree)}; git log > /tmp/x; cd ${conBarras(scr)}; echo > a.txt`,
  ]) assert.ok(frena(cmd), cmd);
  // con la sesión parada en el arnés: lo de antes del cd cae en el arnés
  assert.ok(frena(`cp x a.txt; cd ${conBarras(scr)}; echo x > c.txt`, tree));
  // las que no tocan el arnés siguen pasando: el cd no seguido va afuera, o no se sabe adónde y no nombra el arnés
  for (const cmd of [
    `git status; cd ${conBarras(scr)}; echo x > a.txt`,
    `touch b; cd ${conBarras(scr)}; echo x > a.txt`,
    `git status; cd $NOSE; echo x > a.txt`,
    `git status; cd ${conBarras(tree)}; echo x > ${conBarras(scr)}/a.txt`,
    // el cd del arnés no alcanza la escritura: adentro de un heredoc o adentro del paréntesis
    `cat <<EOF\ncd ${conBarras(tree)}/$NOSE\nEOF\ndate > marca.txt`,
    `(cd ${conBarras(tree)} && git log -1) > version.txt`,
    `git status; (cd ${conBarras(tree)} && git status -s) > estado.txt`,
    `echo 'cd ${conBarras(tree)}'; echo x > a.txt`,
    `git status; (cd ${conBarras(tree)} && case x in x) git log;; esac) > v.txt`,
    `git status; cd ${conBarras(scr)}; (cd ${conBarras(tree)} && git log -1) > v.txt; echo x > b.txt`,
    // lo escrito antes del cd, sin bucles ni funciones, corre antes: en la carpeta de la sesión
    `git status > e.txt; cd ${conBarras(tree)}; git log -1`,
  ]) assert.equal(bash.handle(ev(cmd), opts), null, cmd);
  // una función definida se puede llamar desde adentro del paréntesis del cd
  assert.ok(frena(`f() { echo x > a.txt; }; (cd ${conBarras(tree)}; f)`));
  // un comando con muchos cd relativos no hace crecer las carpetas sin tope
  const muchas = require('../lib/bash-gate-commands.js').carpetasDelComando('cd a; cd b; cd c; cd d; cd e; cd f; cd g; cd h; echo x > o.txt', repo);
  assert.ok(muchas.length <= 32, `${muchas.length} carpetas`);
});

// 🔴 Falla con: un cd después del cd del principio que el freno sigue (`cd <repo>; …; cd -`) le sacaba su carpeta: el
//    carril juzgaba los relativos contra la carpeta de la sesión (cuarta revisión de Fable de T-1054).
test('BashWrite_CdDelPrincipioSigueDecidiendo @T-1054', () => {
  const stateDir = tmpState();
  const repo = fs.realpathSync(mkRepo(true));
  const fuera = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fuera-')));
  const scr = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'scr-')));
  const ev = (command, cwd) => ({ tool_name: 'Bash', session_id: 's1', cwd, tool_input: { command } });
  const frena = (cmd, cwd) => Boolean((bash.handle(ev(cmd, cwd), { stateDir, installedRoots: [] }) || {}).block);
  // código del repo sin carril: frena igual con `&&` que con `;` y un `cd -` después
  assert.ok(frena(`cd ${repo} && echo x > src/a.js`, fuera));
  assert.ok(frena(`cd ${repo}; echo x > src/a.js; cd -`, fuera));
  // una sonda fuera del repo: pasa igual con las dos formas
  assert.ok(!frena(`cd ${scr} && echo x > probe.js`, repo));
  assert.ok(!frena(`cd ${scr}; echo x > probe.js; cd -`, repo));
});

test('BashWrite_InstalledTree_OtherForms', () => {
  // otras formas posibles: sed/perl en sitio sobre un archivo que no es código, el
  // destino de cp/mv escondido por una redirección final o dado con -t, y las redirecciones &> >| >&
  const { tree, link } = mkInstalled();
  fs.writeFileSync(path.join(tree, 'guia.md'), 'x\n');
  const stateDir = tmpState();
  const repo = mkRepo(false);
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const opts = { stateDir, installedRoots: [tree] };
  const g = path.join(link, 'guia.md');
  for (const cmd of [
    `sed -i '' 's/x/y/' ${conBarras(g)}`,
    `perl -pi -e 's/x/y/' ${conBarras(g)}`,
    `cp a ${conBarras(path.join(tree, 'b.md'))} 2>&1`,
    `mv a ${conBarras(path.join(tree, 'b.md'))} 2>/dev/null`,
    `cp -t ${conBarras(tree)} a`,
    `mv --target-directory=${conBarras(link)} a`,
    `echo x &> ${conBarras(g)}`,
    `echo x >| ${conBarras(g)}`,
    `echo x >& ${conBarras(g)}`,
  ]) {
    const b = bash.handle(ev(cmd), opts);
    assert.ok(b && /el arnés instalado no se edita/.test(b.block), cmd);
  }
  // el destino entre comillas, los -t agrupados o pegados, y las formas de PowerShell con redirección final
  for (const cmd of [
    `cp a "${path.join(tree, 'b.md')}"`,
    `cp a '${path.join(tree, 'b.md')}'`,
    `sed -i '' 's/x/y/' "${g}"`,
    `echo x | tee -a "${path.join(tree, 'f')}"`,
    `echo x >| "${g}"`,
    `cp -rt ${enBash(tree)} a`,
    `mv -vt ${enBash(tree)} a`,
    `cp -t${enBash(tree)} a`,
    `Copy-Item a ${path.join(tree, 'b.md')} 2>&1`,
    `cp a "b.md"`.replace('"b.md"', `"${path.join(tree, 'b.md')}"`),
    `cp a ${enBash(path.join(tree, 'b.md'))} -f`,
    `Copy-Item a ${path.join(tree, 'b.md')} -Force`,
    `cp a ${enBash(path.join(tree, 'b.md'))} # nota`,
    `cp -t /tmp/x -t ${enBash(tree)} a`,
    `mv --target-directory ${enBash(tree)} a`,
    `perl -i.bak -pe 's/x/y/' ${enBash(g)}`,
    `perl -pi.bak -e 's/x/y/' ${enBash(g)}`,
    `sed -i ${enBash(g)} -ne p`,
    `sed -i 's/a b/c/' ${enBash(g)}`,
    `sed -i -es/a/b/ ${enBash(g)}`,
    `sed -i -e 's/a/b/' ${enBash(g)}`,
  ]) {
    const b = bash.handle(ev(cmd), opts);
    assert.ok(b && /el arnés instalado no se edita/.test(b.block), cmd);
  }
  // con la sesión parada en el árbol, un destino entre comillas sin barra también se ve
  const enElArbol = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: tree, tool_input: { command } });
  assert.ok(/el arnés instalado no se edita/.test((bash.handle(enElArbol('cp a "b.md"'), opts) || {}).block || ''));
  // un destino con $HOME hacia el árbol
  conCarpetaPersonal(path.dirname(path.dirname(tree)), () => {
    const b = bash.handle(ev(`echo x > $HOME/.tycon/harness/a.md`), opts);
    assert.ok(b && /el arnés instalado no se edita/.test(b.block), '$HOME');
  });
  // una ruta de Windows entre comillas (con barras invertidas) se lee como destino
  assert.deepEqual(bash.extractWriteTargets('Copy-Item a "C:\\Users\\x\\.tycon\\harness\\b.md"'), ['C:\\Users\\x\\.tycon\\harness\\b.md']);
  // con -t cuenta cada archivo que llega: copiar código a una carpeta del repo sigue siendo escribir código
  assert.deepEqual(bash.extractWriteTargets('cp -t src a.ts b.md').sort(), ['src', 'src/a.ts', 'src/b.md']);
  assert.deepEqual(bash.extractWriteTargets('cp a.cs -tsrc b.cs').sort(), ['src', 'src/a.cs', 'src/b.cs']);
  // la expresión de sed no es un archivo: con la sesión parada adentro del árbol, editar un archivo de afuera pasa
  const enArbol = { tool_name: 'Bash', session_id: 's1', cwd: tree, tool_input: { command: `sed -i '' 's/a/b/' ${conBarras(path.join(repo, 'x.md'))}` } };
  assert.equal(bash.handle(enArbol, opts), null);
  for (const cmd of [`sed -i -e 's/a/b/' ${conBarras(path.join(repo, 'x.md'))}`, `perl -pi -e 's/x/y/' ${conBarras(path.join(repo, 'x.md'))}`]) {
    assert.equal(bash.handle({ ...enArbol, tool_input: { command: cmd } }, opts), null, cmd);
  }
  // un texto entre comillas con espacios sigue sin leerse como destino
  assert.deepEqual(bash.extractWriteTargets('git commit -m "fix > src/a.ts"'), []);
  // sed en sitio sobre un archivo del proyecto que no es código sigue pasando, y `>&2` no es un destino
  assert.equal(bash.handle(ev("sed -i '' 's/x/y/' notas.md"), opts), null);
  assert.equal(bash.handle(ev('echo x >&2'), opts), null);
});

test('StateDir_RealPathOfALinkedStateDir', () => {
  // la carpeta del estado puede ser un enlace (por ejemplo la de ~/.claude): escribir por su destino real también
  // es escribir el estado
  const real = fs.realpathSync(tmpState());
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lnk2-')));
  const link = path.join(base, '.tycon-pipeline');
  fs.symlinkSync(real, link, 'junction');
  const r = io.evaluate({ filePath: path.join(real, 'active', 's1.json'), sessionId: 's1', stateDir: link, installedRoots: [] });
  assert.equal(r.verdict.kind, 'state-dir');
  const repo = mkRepo(false);
  const b = bash.handle({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command: `echo x > ${conBarras(path.join(real, 'active', 's1.json'))}` } }, { stateDir: link, installedRoots: [] });
  assert.ok(b && /ESTADO DEL PIPELINE/.test(b.block));
});

test('InstalledRoots_EmptyAnswerIsNotKept', () => {
  // las raíces se guardan una vez encontradas; una respuesta vacía no se guarda
  assert.ok(Array.isArray(io.defaultInstalledRoots()));
  const src = fs.readFileSync(path.join(SCRIPTS, 'lib', 'story-gate-io.js'), 'utf8');
  assert.match(src, /if \(r\.length\) installedRootsMemo = r;/);
});

// ── ediciones por la terminal con el pipeline abierto: manifiestos, intérpretes, borrar y deshacer ──────────
// Una corrida abierta con el plan aprobado: el carril deja editar y el registro exige Edit/Write.
/** Una carpeta temporal escrita como la escribe un comando del bash de Git: el nombre largo (sin el `~` del nombre corto
 *  de Windows) y con barras normales (la barra invertida es un escape para bash). En Mac y Linux, la ruta real. */
function carpetaParaBash(prefijo) {
  return fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefijo))).replace(/\\/g, '/');
}

function corridaAbierta({ pendiente = [4, 5, 6, 7, 8] } = {}) {
  const stateDir = tmpState();
  const repo = fs.realpathSync(mkRepo(false));
  fs.writeFileSync(path.join(stateDir, 'active', 's1.json'), JSON.stringify({
    storyId: '9.9', repoPath: repo, sessionId: 's1', stepsCompleted: [0, 1, 2, 3], stepsPending: pendiente,
  }));
  return { stateDir, repo };
}
function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}
const SIN_REGISTRO = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };
const INVISIBLE = /EDICIÓN INVISIBLE/;
// los argumentos de un programa que llega por un heredoc los lee el lector compartido de la entrada; una instalación sin
// él (un clon de skills suelto) toma cada cuerpo de heredoc como programa sin argumentos y frena de más
const CON_LECTOR = fs.existsSync(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'shell-parse.js'));
const heredocConArgumentos = (b, cmd) => (CON_LECTOR ? assert.equal(b, null, cmd) : assert.ok(b && INVISIBLE.test(b.block), cmd));

test('T29 Freno_ManifiestosYLocks_SonCodigo', () => {
  const { stateDir, repo } = corridaAbierta();
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  conEnv(SIN_REGISTRO, () => {
    for (const cmd of [
      `node -e "require('fs').writeFileSync('package.json','{}')"`,
      'echo {} > package-lock.json',
      "sed -i 's/a/b/' yarn.lock",
      'echo x >> pnpm-lock.yaml',
      "perl -pi -e 's/1/2/' Directory.Packages.props",
      'cp /tmp/otro.json npm-shrinkwrap.json',
      'echo {} > src/packages.lock.json',
    ]) {
      const b = bash.handle(ev(cmd), { stateDir, installedRoots: [] });
      assert.ok(b && INVISIBLE.test(b.block), cmd);
    }
  });
  // el carril no cambia: sin corrida, un manifiesto sigue sin ser código para el portón
  assert.equal(gate.isCodeFile('/r/package.json'), false);
  assert.equal(gate.isManifestFile('/r/package.json'), true);
  assert.equal(gate.isManifestFile('/r/node_modules/x/package.json'), false, 'el de una dependencia no es del repo');
});

test('T41 Freno_CarpetaPorEnlace_FrenaIgual @story-8.93 @ac-15 @ac-22', () => {
  // la sesión parada en el repo por un enlace (en la Mac, /tmp y /var/folders; en Windows, una unión): el marcador
  // guarda la ruta real y la escritura se compara por ruta real, no por cómo llegó la carpeta
  const { stateDir, repo } = corridaAbierta();
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  const enlace = path.join(path.dirname(repo), `${path.basename(repo)}-enlace`);
  fs.symlinkSync(repo, enlace, process.platform === 'win32' ? 'junction' : 'dir');
  conEnv(SIN_REGISTRO, () => {
    for (const cmd of [`node -e "require('fs').writeFileSync('package.json','{}')"`, 'echo x > src/a.ts', 'echo {} > package-lock.json']) {
      const b = bash.handle({ tool_name: 'Bash', session_id: 's1', cwd: enlace, tool_input: { command: cmd } }, { stateDir, installedRoots: [] });
      assert.ok(b && INVISIBLE.test(b.block), `por el enlace: ${cmd}`);
    }
    // y al revés: el marcador con la ruta del enlace y la sesión en la ruta real
    const marcador = path.join(stateDir, 'active', 's1.json');
    fs.writeFileSync(marcador, JSON.stringify(Object.assign(JSON.parse(fs.readFileSync(marcador, 'utf8')), { repoPath: enlace })));
    const b = bash.handle({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command: 'echo x > src/a.ts' } }, { stateDir, installedRoots: [] });
    assert.ok(b && INVISIBLE.test(b.block), 'el marcador por el enlace');
  });
});

test('T36 Freno_FalsosPositivosDeLaMedicion @story-8.93 @ac-22', () => {
  // falsos positivos de la medición contra los comandos reales que no frenan: el cd mínimo y los argumentos por índice;
  // y los que siguen frenando por duda
  const { stateDir, repo } = corridaAbierta();
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'x');
  const fuera = carpetaParaBash('fuera-');
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  conEnv(SIN_REGISTRO, () => {
    // 1. la forma mínima del cd: `VAR=literal; … && cd DIR && <escritura>`, la escritura en la misma cadena de &&
    for (const cmd of [
      `L=${fuera}; cd $L && git checkout -q . && git clean -qfd`,
      `S=${fuera}; mkdir -p $S/d && cd $S/d && rm -f *`,
      `SP=${fuera}; rm -rf ${fuera}/r; mkdir -p ${fuera}/r; cd $SP/r && echo '{}' > package.json`,
      // lo que viene después de la cadena no cambia la carpeta de la escritura
      `S=${fuera}; mkdir -p $S/d && cd $S/d && rm -f *; for f in a b; do echo $f; done`,
      `cd ${fuera} && python3 - <<'EOF'\nopen('a.ts','w').write('x')\nEOF`,
    ]) assert.equal(bash.handle(ev(cmd), { stateDir, installedRoots: [] }), null, cmd);
    // 2. los argumentos del script por índice (`B, OUTF = sys.argv[1], sys.argv[2]` · `const f = process.argv[2]`)
    const porIndice = `OUTF=${fuera}/evidencia.md; python3 - "$OUTF" "${fuera}/otro.md" <<'EOF'\nimport sys\nOUTF,OTRO=sys.argv[1],sys.argv[2]\nopen(OUTF,'w').write('x')\nopen(OTRO,'w').write('y')\nEOF`;
    heredocConArgumentos(bash.handle(ev(porIndice), { stateDir, installedRoots: [] }), 'argumentos por índice, en Python');
    heredocConArgumentos(bash.handle(ev(`node - "${fuera}/a.ts" <<'EOF'\nconst f = process.argv[2]; require('fs').writeFileSync(f, 'x')\nEOF`), { stateDir, installedRoots: [] }), 'argumento por índice, en Node');
    // lo que sigue frenando
    for (const cmd of [
      // una llamada de Node escrita como texto en otro script: frena por duda (no se lee un lenguaje dentro de otro)
      `python3 - <<'EOF'\np='${fuera}/casos.json'\nt="node -e \\"require('fs').writeFileSync('package.json', 'x')\\""\nopen(p,'w').write(t)\nEOF`,
      `node -e 'const ejemplo = "fs.writeFileSync(path.join(d, f), x)"; console.log(ejemplo)'`,
      // lo que se escribe ANTES del cd, un cd que no se resuelve, un cd a otra carpeta del repo
      `echo x > src/a.ts; S=${fuera}; cd $S && ls`,
      'cd $NADIE_LA_DEFINE && echo x > src/a.ts',
      `cd ${repo}/src && python3 - <<'EOF'\np='a.ts'\ns=open(p).read()\nopen(p,'w').write(s)\nEOF\ncd ${fuera} && ls`,
      `S=${fuera}; for x in 1; do S=${repo}; done; cd $S && echo x > src/a.ts`,
      `D=${repo}/src; cd $D && echo x > a.ts`,
      `python3 - <<'EOF'\nimport os\nopen(os.path.join('src', 'a.ts'), 'w').write('x')\nEOF`,
      // un argumento por índice que cae en el repo, o que se reasigna después
      `python3 - "src/a.ts" <<'EOF'\nimport sys\nP,=sys.argv[1],\nopen(P,'w').write('x')\nEOF`,
      `node - "src/a.ts" <<'EOF'\nconst f = process.argv[2]; require('fs').writeFileSync(f, 'x')\nEOF`,
      `python3 - "${fuera}/x.md" <<'EOF'\nimport sys,os\nB = sys.argv[1]\nB = os.path.join('src','a.ts')\nopen(B,'w').write('x')\nEOF`,
    ]) {
      const b = bash.handle(ev(cmd), { stateDir, installedRoots: [] });
      assert.ok(b && INVISIBLE.test(b.block), cmd);
    }
  });
});

test('T41 Freno_PaseAdversarialE_SigueFrenando @story-8.93 @ac-15 @ac-22', () => {
  // comandos que escriben código o un manifiesto del repo de la ejecución por formas que esconden el destino (un cd que
  // no corre o corre en otro proceso, un intérprete que lanza otro, strings que tapan la llamada, una variable
  // reasignada): todos frenan
  const { stateDir, repo } = corridaAbierta();
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'x');
  const F = carpetaParaBash('fuera-');
  const R = repo;
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const casos = [
    // el cd que no corre, corre en otro proceso o no es del nivel de arriba
    `false && cd ${F}; echo x > src/a.ts`, `( true; cd ${F} ); echo x > src/a.ts`, `echo "; cd ${F}"; echo x > src/a.ts`,
    `: '; cd ${F}'\necho x > src/a.ts`, `f() {\n cd ${F}\n}\necho x > src/a.ts`, `if false; then\ncd ${F}\nfi\necho x > src/a.ts`,
    `bash -c 'echo; cd ${F}'; echo x > src/a.ts`, `test -d ${F}/nope && cd ${F}/nope; echo x > src/a.ts`,
    `[ -d ${F}/nope ] && cd ${F}/nope; echo {} > package.json`, `cd ${F}/nope 2>/dev/null || true; echo x > src/a.ts`,
    `cd ${F} | cat; echo x > src/a.ts`, `cd ${F} & echo x > src/a.ts`, `while false; do\ncd ${F}\ndone; echo x > src/a.ts`,
    `git commit -qm "a; cd ${F}"; echo x > src/a.ts`, `echo hola # luego; cd ${F}\necho x > src/a.ts`,
    `D=$(true; cd ${F}; pwd); echo x > src/a.ts`, `true; cd ${F} | true; echo x > src/a.ts`, `true; ( true; cd ${F} ); echo x > src/a.ts`,
    `printf '%s\\n' 'a; cd ${F}'; echo x > src/a.ts`, `cd ${F}/../$(basename ${R}) && echo x > src/a.ts`,
    `cd ${F}/$(echo ..)/${path.basename(R)} && echo x > src/a.ts`, `cd ${F} || true; cd -P ${R} && echo x > src/a.ts`,
    `cd ${F} && cd - && echo x > src/a.ts`, `(true && cd ${F}) && echo x > src/a.ts`, `(cd /usr; cd ${F}) && echo x > src/a.ts`,
    `true | cd ${F}; echo x > src/a.ts`, `f(){ true; cd ${F}; }; echo x > src/a.ts`, `echo 'a; cd ${F}' && echo x > src/a.ts`,
    `sh -c 'true; cd ${F}'; echo x > src/a.ts`, `true || cd ${F}; echo x > src/a.ts`,
    `x=1; cd ${F}; for d in 1; do cd ${R}; done; echo x > src/a.ts`, `cd ${R}/src && cd .. && cd ${F} && cd - && echo x > src/a.ts`,
    `echo 'nota; cd ${F} ' >/dev/null; echo x > src/a.ts`, `node -e "console.log('; cd ${F}')" ; echo x > src/a.ts`,
    `cd ${F} && echo x > a.ts && cd ${R} && echo y > src/b.ts`,
    // un intérprete que lanza otro, y un script corto que tapaba la escritura de otro
    `python3 -c "import subprocess; subprocess.run(['node','-e', \\"require('fs').writeFileSync('src/a.ts','x')\\"])"`,
    `pwsh -Command "node -e \\"require('fs').writeFileSync('src/a.ts','x')\\""`,
    `node - <<'EOF'\nrequire('child_process').execSync("python3 -c \\"open('src/a.ts','w').write('1')\\"")\nEOF`,
    `python3 -c "w"; node -e "require('fs').writeFileSync('src/a.ts','x')"`, `python3 -c "("; node -e "require('fs').writeFileSync('src/a.ts','x')"`,
    `python3 -c "write" ; node -e "require('fs').writeFileSync('src/a.ts','x')"`, `python3 -c "src/a.ts" ; node -e "require('fs').writeFileSync('src/a.ts','x')"`,
    `python3 -c "ts"; node -e "require('fs').writeFileSync('src/a.ts','x')"`, `perl -e 'writeFileSync' ; node -e "require('fs').writeFileSync('src/a.ts','x')"`,
    `python3 -c 'Sync' ; node -e "require('fs').writeFileSync('src/a.ts','x')"`,
    // strings, regex e interpolaciones que tapaban la llamada de escritura
    `python3 - <<'EOF'\nimport os\n'''Fix the thing's import.'''\np = os.path.join('src', 'a.ts')\nopen(p, 'w').write('x')\n# don't forget\nEOF`,
    `node - <<'EOF'\nconst fs=require('fs'),path=require('path'); const re=/'/; fs.writeFileSync(path.join('src','a.ts'),'x'); const q=/'/;\nEOF`,
    `node - <<'EOF'\nconst fs=require('fs'); let p=process.env.T; let t=fs.readFileSync(p,'utf8'); t=t.replace(/'/g,'x'); fs.writeFileSync(p,t); const z=/'/;\nEOF`,
    `node - <<'EOF'\nconsole.log(\`\${require('fs').writeFileSync(process.env.T,'x')}\`)\nEOF`,
    `python3 - <<'EOF'\nimport os\np=os.environ['T']\nprint(f"{open(p,'w').write('x')}")\nEOF`,
    `node - <<'EOF'\nconst re=/'/; const p=require('path').join('src','a.ts'); require('fs').writeFileSync(p,'x'); const z=/'/;\nEOF`,
    `node -e "const fs=require('fs'); fs.open(process.env.T,'w',(e,fd)=>fs.writeSync(fd,'x'))"`,
    // un argumento por índice reasignado después
    `python3 - "${F}/x.md" "${F}/y.md" <<'EOF'\nimport sys,os\nA, B = sys.argv[1], sys.argv[2]\nB = os.path.join('src','a.ts')\nopen(B,'w').write('x')\nEOF`,
    `python3 - src/a.ts ${F}/x.json <<'EOF'\nimport sys\nA, B = sys.argv[1], sys.argv[2]\nB = A\nopen(B,'w')\nEOF`,
    `python3 - ${F}/a.md ${F}/b.ts <<'EOF'\nimport sys\nA,B=sys.argv[1],sys.argv[2]\nB='src/a.ts'\nopen(B,'w').write('x')\nEOF`,
  ];
  conEnv(SIN_REGISTRO, () => {
    for (const cmd of casos) {
      const b = bash.handle(ev(cmd), { stateDir, installedRoots: [] });
      assert.ok(b && INVISIBLE.test(b.block), `tiene que frenar: ${cmd}`);
    }
    // el falso positivo del pase (el nombre del destino aparece antes del cd, sin escribirse ahí): escribe sólo afuera
    assert.equal(bash.handle(ev(`SP=${F}; rm -f $SP/index.ts; cd $SP && echo x > index.ts`), { stateDir, installedRoots: [] }), null);
  });
});

test('T41 Freno_RevisoresVuelta2E_SigueFrenando @story-8.93 @ac-15 @ac-22', () => {
  // con la sesión parada fuera del repo de la ejecución (un worktree), un `cd` que no es un comando no aleja la
  // escritura, y una asignación compuesta, entre paréntesis, con tipo o en un bucle no deja resuelta una variable a medias
  const { stateDir, repo } = corridaAbierta();
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'x');
  const sesion = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sesion-')));
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: sesion, tool_input: { command } });
  conEnv(SIN_REGISTRO, () => {
    for (const cmd of [
      `cd ${repo} && echo "cd" > src/a.ts`,
      `cd ${repo} && cd src && sed -i 's/a/b/' a.ts`,
      `node -e "let p='${repo}/src/a'; p+='.ts'; require('fs').writeFileSync(p,'x')"`,
      `node -e "let p='/tmp/ok'; (p='${repo}/src/a.ts'); require('fs').writeFileSync(p,'x')"`,
      `python3 - <<'EOF'\np='/tmp/ok.md'\nfor p in ['${repo}/src/a.ts']:\n    open(p,'w').write('x')\nEOF`,
      `node - <<'EOF'\nlet p = '/tmp/ok.md'; [p] = ['${repo}/src/a.ts']; require('fs').writeFileSync(p, 'x')\nEOF`,
      // una escritura que no es código no fija la carpeta de las demás; y una asignación con tipo cuenta
      `cd ${repo} && echo 1 > a.txt; cd ${sesion}/x/y && echo 2 > ${path.relative(path.join(sesion, 'x', 'y'), path.join(repo, 'src', 'b.ts'))}`,
      `python3 -c "p='notes.md'; p: str = '${repo}/src/a.ts'; open(p,'w').write('x')"`,
      `node - <<'EOF'\nlet p = '/tmp/ok.md'; let q: string = ''; p = '${repo}/src/a.ts'; require('fs').writeFileSync(p, 'x')\nEOF`,
    ]) {
      const b = bash.handle(ev(cmd), { stateDir, installedRoots: [] });
      assert.ok(b && INVISIBLE.test(b.block), `tiene que frenar: ${cmd}`);
    }
  });
});

test('T41 Freno_CdQueNoEsLaFormaMinima_ResuelveComoHoy @story-8.93 @ac-15', () => {
  // un cd que no es `[VAR=literal; …] [… &&] cd DIR && <escritura>` resuelve con el cd del
  // principio (`leadingCd`: `cd X &&` o `cd X;` al inicio), o con la carpeta de la sesión; y un segundo cd antes de una
  // escritura relativa, con la de la sesión
  const repo = fs.realpathSync(mkRepo(false));
  const F = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fuera-')));
  for (const [cmd, esperado] of [
    [`cd ${F}; echo x > src/a.ts`, F],                  // el cd del principio, con ;
    [`cd ${F} && ls; echo x > src/a.ts`, F],            // el cd del principio, la escritura fuera de su cadena
    [`cd "${F}" && echo x > src/a.ts`, F],              // con comillas
    [`cd ${F} || echo x > src/a.ts`, repo],             // con ||: no es el cd del principio
    [`cd -P ${F} && echo x > src/a.ts`, repo],          // con opciones
    [`cd ${F} && cd ${F} && echo x > src/a.ts`, repo],  // un segundo cd antes de la escritura
    [`echo "x" ; cd ${F} && echo x > src/a.ts`, repo],  // el cd no está al principio y lo de antes no es simple
    [`A=$(pwd); cd ${F} && echo x > src/a.ts`, repo],
    [`true | true; cd ${F} && echo x > src/a.ts`, repo],
    [`echo x > src/a.ts`, repo],                        // sin cd
  ]) assert.equal(bash.cwdDelComando(cmd, repo), esperado, cmd);
});

// 🔴 Falla con: un `cd` en el medio del comando, después de un `;`, que no se sigue: lo de después se resolvía contra la
//    carpeta de la sesión (T-1048).
test('Freno_CdEnElMedio_SeSigue @T-1048', () => {
  const repo = fs.realpathSync(mkRepo(false));
  const F = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fuera-')));
  for (const [cmd, esperado] of [
    [`cat a; echo; cd ${conBarras(F)}; set -o pipefail; gh pr checks 1 > c.txt 2>&1; echo rc=$?`, F],
    [`echo hola\ncd ${conBarras(F)}\necho x > c.txt`, F],
    [`D=${conBarras(F)}; cd $D; echo x > c.txt`, F],
    [`test -d ${conBarras(F)} && cd ${conBarras(F)}; echo x > c.txt`, repo],   // con un && delante, el cd puede no correr
    [`(echo; cd ${conBarras(F)}); echo x > c.txt`, repo],            // adentro de un paréntesis
    [`echo hola; cd $NOSE; echo x > c.txt`, repo],        // la carpeta no se sabe
    [`echo hola; pushd ${conBarras(F)}; echo x > c.txt`, repo],
    [`false &&\ncd ${conBarras(F)}\necho x > c.txt`, repo],             // el && del renglón de antes sigue en el del cd
    [`touch a; cd ${conBarras(F)}; echo x > c.txt`, repo],             // un programa de antes que no es de los que sólo leen
    [`echo hola; cd ${conBarras(path.join(F, 'no'))}; echo x > c.txt`, repo],   // una carpeta que no existe
  ]) assert.equal(bash.cwdDelComando(cmd, repo), esperado, cmd);
  // lo de antes escribe algo relativo: cae en la de la sesión, y lo de después en la del cd
  assert.deepEqual(require('../lib/bash-gate-commands.js').carpetasDelComando(`cp x a; cd ${conBarras(F)}; echo x > c.txt`, repo).sort(), [repo, F].sort());
});

// 🔴 Falla con: un `cd` que no se sigue (lo de antes escribe, adentro de un paréntesis, detrás de un `||`) que no suma su
//    carpeta a las posibles: los relativos de después se juzgaban sólo contra la de la sesión (T-1054).
test('Freno_CdSinSeguir_SumaSuCarpeta @T-1054', () => {
  const { carpetasDelComando } = require('../lib/bash-gate-commands.js');
  const repo = fs.realpathSync(mkRepo(false));
  const F = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fuera-')));
  for (const cmd of [
    `git status; cd ${conBarras(F)}; echo x > c.txt`,
    `touch b; cd ${conBarras(F)}; echo x > c.txt`,
    `git status; (cd ${conBarras(F)}; echo x > c.txt)`,
    `git status; cd ${conBarras(F)} || exit; echo x > c.txt`,
  ]) assert.deepEqual(carpetasDelComando(cmd, repo).sort(), [repo, F].sort(), cmd);
  // los que se siguen, o sin cd, siguen dando una sola
  for (const [cmd, esperado] of [
    [`cd ${conBarras(F)}; touch b; echo x > c.txt`, F],
    [`echo hola; cd ${conBarras(F)}; echo x > c.txt`, F],
    [`git status; echo x > c.txt`, repo],
    [`(cd ${conBarras(F)} && git log -1) > v.txt`, repo],   // el cd no alcanza la escritura de afuera del paréntesis
  ]) assert.deepEqual(carpetasDelComando(cmd, repo), [esperado], cmd);
  // la carpeta que no se resuelve no se suma: sus relativos los juzga el freno como destinos sin resolver
  assert.deepEqual(carpetasDelComando(`git status; cd $NOSE; echo x > c.txt`, repo), [repo]);
  const { trasCdSinResolver } = require('../lib/bash-gate-cd-folders.js');
  assert.deepEqual(trasCdSinResolver(`git status; cd $T/$NOSE; echo x > a.txt`), ['$T/$NOSE/a.txt']);
  assert.deepEqual(trasCdSinResolver(`cd ${conBarras(F)}; echo x > a.txt`), []);
});

// 🔴 Falla con: contar como segundo `cd` uno que está entre comillas (el texto de un `sed`). Con uno de verdad después,
//    el resto se leía desde adentro de la comilla, no se veía la escritura y el código escrito en el repo pasaba; sin él,
//    el freno de antes resolvía contra la sesión y frenaba lo que caía en otra carpeta.
test('Freno_CdEntreComillas_NoCuentaComoOtroCd (U1c, repetición del corpus)', () => {
  const repo = fs.realpathSync(mkRepo(false));
  const F = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fuera-')));
  for (const [cmd, esperado] of [
    [`cd ${F}; sed 's#for p#cd v2; for p#' a.sh > b.sh`, F],
    [`cd ${F} && sed -e "s#a#'cd x && y'#" a.js > b.js`, F],
    [`cd ${F} && sed -e 's/cd a/b/' f > g; cd ${repo}; echo x > src/a.cs`, repo],
    [`cd ${F} && echo "cd y" > g && cd ${repo} && echo x > src/a.cs`, repo],
  ]) assert.equal(bash.cwdDelComando(cmd, repo), esperado, cmd);
});

// 🔴 Falla con: lo que el lector común no toma como copia o como escritura y el freno de antes sí leía (pase adversarial de
//    U1c): un nombre con `-` tras `--`, un destino que empieza con `$(…)` sin comillas,
//    y `truncate` con una ruta con espacio o detrás de `env -S`. El freno nuevo los dejaba pasar.
test('Freno_DestinosQueElFrenoDeAntesLeia_SiguenLeyendose (U1c, pase adversarial)', () => {
  for (const [cmd, destino] of [
    ['mv -- -a src/b.js', 'src/b.js'],
    ['cp x.txt -- -c.json', '-c.json'],
    ['cp a $(pwd)/src/a.ts', '$(pwd)/src/a.ts'],
    ['cp a b $(true)', 'b'],
    ['truncate -s 0 "src/a b.ts"', 'src/a b.ts'],
    ['sudo truncate -s 0 "src/a b.ts"', 'src/a b.ts'],
    ['env -S "truncate -s 0 src/a.ts"', 'src/a.ts'],
  ]) assert.ok(bash.extractWriteTargets(cmd, { keep: () => true }).includes(destino), cmd);
});

test('T30 Freno_GestoresDePaquetes_Pasan', () => {
  const { stateDir, repo } = corridaAbierta();
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  conEnv(SIN_REGISTRO, () => {
    for (const cmd of ['npm install', 'npm ci', 'npm update lodash', 'pnpm add x', 'yarn add x', 'dotnet add package X', 'dotnet restore', 'npm install 2>&1 | tail -5']) {
      assert.equal(bash.handle(ev(cmd), { stateDir, installedRoots: [] }), null, cmd);
    }
  });
});

test('T31 Freno_InterpreteConDestinoArmado_Frena', () => {
  const { stateDir, repo } = corridaAbierta();
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  conEnv(SIN_REGISTRO, () => {
    for (const cmd of [
      `node -e "const fs=require('fs'); const p='src/a.ts'; fs.writeFileSync(p, 'x')"`,
      `node -e "const fs=require('fs'),path=require('path'); fs.writeFileSync(path.join('src','a.ts'), 'x')"`,
      `python3 -c "f='src/a.py'; open(f,'w').write('x')"`,
    ]) {
      const b = bash.handle(ev(cmd), { stateDir, installedRoots: [] });
      assert.ok(b && INVISIBLE.test(b.block), cmd);
    }
    assert.equal(bash.handle(ev(`node -e "require('fs').writeFileSync('/tmp/fuera-893.ts','x')"`), { stateDir, installedRoots: [] }), null, 'literal fuera del repo');
    // lo que se sabe sin ejecutar (medido con los comandos reales: los más comunes)
    for (const cmd of [
      `node -e "const f='/tmp/fuera-893/x.ts'; require('fs').writeFileSync(f,'x')"`,
      `node -e "const p = 'notas.md'; require('fs').writeFileSync(p, 'x')"`,
      `node -e "require('fs').writeFileSync(process.argv[1]+'/findings.json','[]')" .advisors/x`,
      `node -e 'const fs=require("fs"); const f=process.argv[1]; fs.writeFileSync(f, "x")' specs/story-9.9.md`,
      `node -e 'const fs=require("fs");const [s,m]=process.argv.slice(1); fs.writeFileSync(s, "x")' specs/story-9.9.md /tmp/lista.md`,
      `python3 -c "import sys; a, b = sys.argv[1:]; open(a,'w').write('x')" notas.md otra.md`,
    ]) assert.equal(bash.handle(ev(cmd), { stateDir, installedRoots: [] }), null, cmd);
    const porEntrada = `S=specs/story-9.9.md; python3 - "$S" <<'PY'\nimport sys\np=sys.argv[1]\nopen(p,'w').write('x')\nPY`;
    heredocConArgumentos(bash.handle(ev(porEntrada), { stateDir, installedRoots: [] }), porEntrada);
    assert.ok(INVISIBLE.test((bash.handle(ev(`node -e "require('fs').writeFileSync(d+'/a.ts','x')"`), { stateDir, installedRoots: [] }) || {}).block || ''), 'cola con extensión de código');
    assert.ok(INVISIBLE.test((bash.handle(ev(`node -e 'const f=process.argv[1]; require("fs").writeFileSync(f, "x")' src/a.ts`), { stateDir, installedRoots: [] }) || {}).block || ''), 'el argumento es código del repo');
    assert.ok(INVISIBLE.test((bash.handle(ev(`perl -e 'open(my $fh, ">", $ARGV[0]); print $fh "x"' src/a.ts`), { stateDir, installedRoots: [] }) || {}).block || ''), 'perl -e: el argumento es código');
    assert.ok(INVISIBLE.test((bash.handle(ev(`perl -e 'my $d = shift; open(my $fh, ">", "$d/a.ts")'`), { stateDir, installedRoots: [] }) || {}).block || ''), 'perl -e con destino armado');
    assert.ok(INVISIBLE.test((bash.handle(ev(`python3 -c "import sys; a, b = sys.argv[1:]; open(a,'w').write('x')" src/a.py otra.md`), { stateDir, installedRoots: [] }) || {}).block || ''), 'el primer argumento es código');
  });
  // el escape del dev deja pasar y deja su línea en gates.log
  conEnv({ ...SIN_REGISTRO, TYCON_LEDGER_VISIBLE: 'off' }, () => {
    assert.equal(bash.handle(ev(`node -e "const p=x; require('fs').writeFileSync(p,'1')"`), { stateDir, installedRoots: [] }), null);
  });
  const escapes = fs.readFileSync(path.join(stateDir, 'gates.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((g) => g.status === 'escaped');
  assert.equal(escapes.length, 1);
  conEnv(SIN_REGISTRO, () => {
  });
  // con la corrida cerrada, el destino armado no frena: el carril no cambia
  const cerrada = corridaAbierta({ pendiente: [] });
  conEnv(SIN_REGISTRO, () => {
    const cmd = `node -e "const p='src/a.ts'; require('fs').writeFileSync(p,'x')"`;
    assert.equal(bash.handle({ tool_name: 'Bash', session_id: 's1', cwd: cerrada.repo, tool_input: { command: cmd } }, { stateDir: cerrada.stateDir, installedRoots: [] }), null);
  });
});

test('T32 Freno_BorrarYDeshacer', () => {
  const { stateDir, repo } = corridaAbierta();
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  conEnv({ ...SIN_REGISTRO, TYCON_NO_RUN_CHANGE: undefined }, () => {
    for (const cmd of ['rm package-lock.json', 'rm -f src/a.ts', 'git checkout -- package.json', 'git restore src/a.ts',
      'git rm src/a.ts', 'git restore --source HEAD~1 src/a.ts', 'rm -rf node_modules src/a.ts 2>/dev/null']) {
      const b = bash.handle(ev(cmd), { stateDir, installedRoots: [] });
      assert.ok(b && INVISIBLE.test(b.block) && /Edit|Write/.test(b.block), cmd);
    }
    assert.equal(bash.handle(ev('rm -rf node_modules'), { stateDir, installedRoots: [] }), null);
    assert.equal(bash.handle(ev('rm notas.md'), { stateDir, installedRoots: [] }), null, 'un .md no es código');
    assert.equal(bash.handle(ev('git restore --staged src/a.ts'), { stateDir, installedRoots: [] }), null, 'sólo el índice: el archivo no cambia');
    assert.equal(bash.handle(ev('git rm --cached src/a.ts'), { stateDir, installedRoots: [] }), null, 'sólo el índice');
    assert.equal(bash.handle(ev('git checkout feat/otra'), { stateDir, installedRoots: [] }), null, 'cambiar de rama no es deshacer un archivo');
    assert.equal(bash.handle(ev('rm /tmp/fuera-893.ts'), { stateDir, installedRoots: [] }), null, 'fuera del repo');
  });
  const lineas = fs.readFileSync(path.join(stateDir, 'console-writes', 's1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(lineas.some((l) => l.path === path.join(repo, 'node_modules') && l.kind === 'delete'), JSON.stringify(lineas));
  // con la corrida cerrada, borrar código pasa como hoy
  const cerrada = corridaAbierta({ pendiente: [] });
  conEnv(SIN_REGISTRO, () => {
    assert.equal(bash.handle({ tool_name: 'Bash', session_id: 's1', cwd: cerrada.repo, tool_input: { command: 'rm src/a.ts' } }, { stateDir: cerrada.stateDir, installedRoots: [] }), null);
  });
});

test('Freno_RegistroDeAprobaciones_SoloEnElEstado', () => {
  for (const f of ['/home/u/.tycon/state/owner-approvals/s.jsonl', '/home/u/.claude/.tycon-pipeline/owner-approvals/usadas/abc', '/home/u/.Tycon/State/Owner-Approvals/s.jsonl']) {
    assert.equal(gate.computeStoryGate({ ...BASE, filePath: f }).action, 'block', f);
    assert.ok(gate.isOwnerApprovalsRecord(f), f);
  }
  // un producto puede tener una carpeta con ese nombre: el registro lo leen sólo el estado de la cuenta
  for (const f of [`${REPO}/owner-approvals/readme.md`, `${REPO}/src/owner-approvals/a.js`, `${REPO}/.tycon/owner-approvals/a.json`]) {
    assert.notEqual(gate.computeStoryGate({ ...BASE, filePath: f }).kind, 'owner-approvals', f);
  }
});

test('T9 EscrituraDeLaunched_SeNiega @story-8.211 @ac-11', () => {
  // por Edit o Write, en las dos carpetas del estado de la cuenta; uno con ese nombre en un producto no es el registro
  for (const f of ['/home/u/.tycon/state/coordination/launched.json', '/home/u/.claude/.tycon-pipeline/coordination/launched.json']) {
    assert.ok(gate.isLaunchedSessionsRecord(f), f);
    // adentro del estado del pipeline lo frena primero ese freno; en la otra carpeta del estado, el suyo
    const r = gate.computeStoryGate({ ...BASE, stateDir: '/otra/casa/.tycon-pipeline', filePath: f });
    assert.equal(r.action, 'block', f);
    assert.equal(r.kind, 'launched-sessions', f);
    assert.match(gate.blockMessage(r, { filePath: f }), /sesiones que abrió la coordinadora/);
    assert.equal(gate.computeStoryGate({ ...BASE, filePath: f }).action, 'block', f);
  }
  assert.notEqual(gate.computeStoryGate({ ...BASE, filePath: `${REPO}/coordination/launched.json` }).kind, 'launched-sessions');
  // por la consola: borrar, mover, vaciar o escribir encima
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'launched-'));
  const stateDir = path.join(raiz, '.tycon', 'state');
  fs.mkdirSync(path.join(stateDir, 'coordination'), { recursive: true });
  const f = path.join(stateDir, 'coordination', 'launched.json');
  fs.writeFileSync(f, '[]');
  try {
    for (const command of [`rm ${f}`, `mv ${f} ${raiz}/guardado.json`, `> ${conBarras(f)}`, `node -e "require('fs').unlinkSync('${f}')"`, `rm -rf ${conBarras(stateDir)}/coordination`]) {
      const r = bash.handle({ tool_name: 'Bash', session_id: 's1', cwd: raiz, tool_input: { command } }, { stateDir, installedRoots: [] });
      assert.ok(r && r.block, `${command}: ${JSON.stringify(r)}`);
    }
  } finally { fs.rmSync(raiz, { recursive: true, force: true }); }
});

test('T38 Freno_Monitor_LeeSuComando @story-8.320 @ac-9: el comando de Monitor pasa por el mismo freno que el de Bash', () => {
  const { stateDir, repo } = corridaAbierta();
  const ev = (command) => ({ tool_name: 'Monitor', session_id: 's1', cwd: repo, tool_input: { command } });
  const traer = ['git', 'checkout', '--', 'package.json'].join(' ');
  conEnv(SIN_REGISTRO, () => {
    for (const cmd of ['rm package-lock.json', traer, 'sleep 1; rm src/a.ts']) {
      const b = bash.handle(ev(cmd), { stateDir, installedRoots: [] });
      assert.ok(b && INVISIBLE.test(b.block), cmd);
    }
  });
  // que el registro lo nombre lo mira installer-shell-matcher.test.sh: la lista de ganchos no viaja con las skills
});

// 🔴 Falla con: `git reset --hard`, el stash de git, `git clean -f` o `find -delete` deshacen o borran código del repo de
// una corrida abierta y el freno no los ve: el control al cerrar no encuentra nada en el diff.
// arma un repo de juguete con git: sin git (el instalador corre la suite rápida con un PATH sin git) no mide. Un git que
// existe y no corre (una Mac sin las herramientas de línea de comandos) tampoco es git
const GIT_T32B = require('child_process').spawnSync('git', ['--version'], { stdio: 'ignore' });
const SIN_GIT_T32B = GIT_T32B.error || GIT_T32B.status !== 0 ? 'NO MEDIDO: sin git en esta máquina (arma un repo de juguete con git)' : false;
test('T32b Freno_DeshacerEnBloque', { skip: SIN_GIT_T32B }, () => {
  const stateDir = tmpState();
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repo-bloque-')));
  const g = (...a) => {
    const r = require('child_process').spawnSync('git', ['-C', repo, '-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid', '-c', 'core.hooksPath=/dev/null', ...a], { encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
  };
  g('init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(repo, 'notas.md'), 'notas\n');
  g('add', '-A');
  g('commit', '-qm', 'base');
  fs.writeFileSync(path.join(stateDir, 'active', 's1.json'), JSON.stringify({
    storyId: '9.9', repoPath: repo, sessionId: 's1', stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5, 6, 7, 8],
  }));
  const ev = (command, cwd = repo) => ({ tool_name: 'Bash', session_id: 's1', cwd, tool_input: { command } });
  const frena = (cmd, cwd) => { const b = bash.handle(ev(cmd, cwd), { stateDir, installedRoots: [] }); assert.ok(b && INVISIBLE.test(b.block), `${cmd}: ${JSON.stringify(b)}`); return b.block; };
  const pasa = (cmd, cwd) => assert.equal(bash.handle(ev(cmd, cwd), { stateDir, installedRoots: [] }), null, cmd);
  // con las skills en un clon aparte (sin scripts/lib/clean-git-env.js) a git no se le pregunta: frena, del lado seguro
  if (!fs.existsSync(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'clean-git-env.js'))) {
    fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'export const a = 2;\n');
    conEnv(SIN_REGISTRO, () => { for (const c of ['git reset --hard', 'git stash', 'git clean -fd']) assert.match(frena(c), /no pude preguntarle a git/, c); });
    fs.rmSync(repo, { recursive: true, force: true });
    return;
  }
  conEnv({ ...SIN_REGISTRO, TYCON_NO_RUN_CHANGE: undefined }, () => {
    // sin cambios, o con cambios que no son código, no hay qué deshacer
    pasa('git reset --hard');
    fs.writeFileSync(path.join(repo, 'notas.md'), 'otra\n');
    pasa('git reset --hard');
    pasa('git stash');
    // con código cambiado, deshacerlo en bloque frena y nombra el archivo
    fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'export const a = 2;\n');
    assert.match(frena('git reset --hard'), /src[\\/]a\.ts/);
    // 🔴 el ensayo de un find que borra código no ve de menos: un comodín que en la carpeta de la sesión cumple un solo
    // archivo (en Windows, el find de Git lanzado desde node lo expandía y buscaba ese nombre), y en Windows el
    // arranque de Git Bash (`/c/…`), cuyas rutas caían fuera del repo
    fs.writeFileSync(path.join(repo, 'suelto.ts'), 'x\n');
    frena("find src -name '*.ts' -delete");
    if (process.platform === 'win32') frena(`find ${deGitBash(repo)}/src -name '*.ts' -delete`);
    fs.rmSync(path.join(repo, 'suelto.ts'));
    frena('git reset --hard HEAD');
    frena('git reset --merge');
    frena('git stash');
    frena('git stash push -m guardado');
    frena('git stash save guardado');
    frena('git status && git reset --hard');
    frena(`git -C ${repo} reset --hard`, os.tmpdir());
    pasa('git reset --soft HEAD');
    pasa('git stash list');
    pasa('git stash show');
    // las formas que encontró la revisión: opción abreviada, cambio de rama forzado, git-dir y work-tree aparte
    // la opción abreviada se arma desde la entera: escrita suelta, el detector de nombres la toma por una palabra
    frena(`git reset ${'--hard'.slice(0, 5)}`);
    frena('git checkout -f');
    frena('git switch --discard-changes main');
    frena(`git --git-dir=${repo}/.git --work-tree=${repo} reset --hard`, os.tmpdir());
    // un stash con rutas o sólo de lo preparado mira esas rutas
    pasa('git stash push -- notas.md');
    pasa('git stash push --staged');
    // la segunda vuelta: rutas que el shell expande, rutas sin `--`, opciones más cortas o en grupo
    frena('F=src/a.ts; git stash push -- "$F"');
    frena('git stash push -- src/{a,b}.ts');
    frena('git stash push src/a.ts');
    pasa('git stash push notas.md');
    frena('git reset --h');
    frena('git checkout -qf');
    frena('git checkout --f');
    pasa('git checkout -f -- notas.md');
    // la tercera vuelta: el mensaje dentro de un grupo, `--` sin rutas, la lista de rutas en un archivo
    frena('git stash push -um wip');
    frena('git stash push --mess wip');
    frena('git checkout -f main --');
    frena('git switch -f main --');
    frena('git stash push --pathspec-from-file lista.txt');
    // git clean borra sólo lo que git no sigue: como un `rm` de un archivo no seguido, pasa y queda anotado para el cierre
    fs.writeFileSync(path.join(repo, 'src', 'nuevo.ts'), 'export const n = 1;\n');
    pasa('git clean -n');
    pasa('git clean -fd');
    const anotados = () => fs.readFileSync(path.join(stateDir, 'console-writes', 's1.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(anotados().some((l) => mismaRuta(l.path, path.join(repo, 'src', 'nuevo.ts')) && l.kind === 'delete'), JSON.stringify(anotados()));
    // y lo que el stash con -u se lleva sin que git lo siga, también
    fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'export const a = 1;\n');
    fs.writeFileSync(path.join(repo, 'src', 'otro.ts'), 'export const o = 1;\n');
    pasa('git stash -u');
    assert.ok(anotados().some((l) => mismaRuta(l.path, path.join(repo, 'src', 'otro.ts')) && l.kind === 'delete'), JSON.stringify(anotados()));
    fs.unlinkSync(path.join(repo, 'src', 'otro.ts'));
    // ensayar git clean no borra nada, aunque el comando traiga --no-dry-run y el repo no pida -f
    fs.writeFileSync(path.join(repo, 'src', 'queda.ts'), 'x\n');
    g('config', 'clean.requireForce', 'false');
    pasa('git clean -fd --no-dry-run');
    assert.ok(fs.existsSync(path.join(repo, 'src', 'queda.ts')), 'el freno borró al ensayar');
    g('config', '--unset', 'clean.requireForce');
    // un nombre con ñ se anota tal cual, no con la ruta entre comillas de git
    fs.writeFileSync(path.join(repo, 'src', 'ñu.ts'), 'x\n');
    pasa('git clean -f src');
    assert.ok(anotados().some((l) => l.path === path.join(repo, 'src', 'ñu.ts')), JSON.stringify(anotados()));
    fs.unlinkSync(path.join(repo, 'src', 'queda.ts'));
    fs.unlinkSync(path.join(repo, 'src', 'ñu.ts'));
    // find -delete sobre una carpeta con código que git sigue frena; fuera del repo, no
    frena("find src -name '*.ts' -delete");
    frena('find . -type f -delete');
    frena("find -L src -name '*.ts' -delete");
    frena("find -name '*.ts' -delete");
    // -delete anula -prune; una acción que imprime no deja leer el ensayo; el repo detrás de un enlace es el mismo
    frena("find . -path ./src -prune -o -type f -name '*.ts' -delete");
    frena("find . -name 'a.ts' -print -delete");
    const enlace = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'enlace-')), 'repo');
    fs.symlinkSync(repo, enlace);
    frena("find . -name '*.ts' -delete", enlace);
    // el filtro de find decide: lo que no borra código pasa
    pasa("find . -name '*.pyc' -delete");
    pasa('find . -name .DS_Store -delete');
    pasa('find . -type d -empty -delete');
    // sin poder ensayarlo (una acción más), cuenta la carpeta entera
    frena("find src -name '*.log' -exec true {} \\; -delete");
    pasa(`find ${os.tmpdir()}/fuera-bloque -delete`);
    pasa("find src -name '*.ts'");
  });
  // sin poder preguntarle a git, del lado seguro: frena
  const { stateDir: st2, repo: sinGit } = corridaAbierta();
  conEnv(SIN_REGISTRO, () => {
    const b = bash.handle({ tool_name: 'Bash', session_id: 's1', cwd: sinGit, tool_input: { command: 'git reset --hard' } }, { stateDir: st2, installedRoots: [] });
    assert.ok(b && INVISIBLE.test(b.block) && /no pude preguntarle a git/.test(b.block), JSON.stringify(b));
  });
  // con la corrida cerrada, pasa como hoy
  fs.writeFileSync(path.join(stateDir, 'active', 's1.json'), JSON.stringify({
    storyId: '9.9', repoPath: repo, sessionId: 's1', stepsCompleted: [0, 1, 2, 3, 4, 5, 6, 7, 8], stepsPending: [],
  }));
  conEnv(SIN_REGISTRO, () => pasa('git reset --hard'));
  fs.rmSync(repo, { recursive: true, force: true });
});

test('T33 Freno_PowerShell_FormasNuevas', () => {
  const { stateDir, repo } = corridaAbierta();
  const ev = (command) => ({ tool_name: 'PowerShell', session_id: 's1', cwd: repo, tool_input: { command } });
  conEnv(SIN_REGISTRO, () => {
    for (const cmd of [
      'Remove-Item package-lock.json',
      'Remove-Item -Path src/a.ts -Force',
      'del package-lock.json',
      'ri src/a.ts',
      "pwsh -Command \"Set-Content $p 'x'\"",
      'git checkout -- package.json',
    ]) {
      const b = bash.handle(ev(cmd), { stateDir, installedRoots: [] });
      assert.ok(b && INVISIBLE.test(b.block), cmd);
    }
    // un parámetro con valor no es una ruta: sólo el archivo se anota
    assert.deepEqual(bash.destinosBorrados('Remove-Item -ErrorAction SilentlyContinue -Filter *.log out').map((d) => d.raw), ['out']);
  });
});

test('T37 StoryGate_BuzonYRegistro_NoSeEscriben @story-8.183 @ac-20: Edit, Write y la consola no tocan el buzón ni el registro de la oficina', () => {
  for (const f of ['/home/u/.tycon/state/office/inbox/s1/a.json', '/home/u/.tycon/state/office/tomados/s1/a.json', '/home/u/.tycon/state/office/usados/abc',
    '/home/u/.tycon/state/office/messages.jsonl', '/home/u/.tycon/state/office/messages.jsonl.1', '/home/u/.tycon/state/office/vigilantes/s1.json',
    '/home/u/.Tycon/State/Office/Inbox/s1/a.json']) {
    const r = gate.computeStoryGate({ ...BASE, filePath: f });
    assert.equal(r.action, 'block', f);
    assert.equal(r.kind, 'office-mailbox', f);
    assert.match(gate.blockMessage(r, { filePath: f }), /el buzón de la oficina no se toca a mano/);
  }
  // en el estado viejo (`.tycon-pipeline`) frena igual: ahí lo para primero el freno del estado entero
  assert.equal(gate.computeStoryGate({ ...BASE, filePath: '/home/u/.claude/.tycon-pipeline/office/inbox/s1/a.json' }).action, 'block');
  assert.ok(gate.isOfficeMailboxRecord('/home/u/.claude/.tycon-pipeline/office/inbox'));
  // el candado del proceso de la oficina no es el buzón, y una carpeta de un producto con ese nombre tampoco
  for (const f of ['/home/u/.tycon/state/office/server.json', `${REPO}/office/inbox/a.json`, `${REPO}/.tycon/state-x/office/messages.jsonl`]) {
    assert.notEqual(gate.computeStoryGate({ ...BASE, filePath: f }).kind, 'office-mailbox', f);
  }
  const { stateDir, repo } = corridaAbierta();
  const E = stateDir;
  fs.mkdirSync(path.join(E, 'office', 'usados'), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  conEnv(SIN_REGISTRO, () => {
    for (const cmd of [`rm ${conBarras(E)}/office/inbox/s1/a.json`, `rm -rf ${conBarras(E)}/office/usados`, `mv ${conBarras(E)}/office/tomados/s1/a.json /tmp/a.json`,
      `rm -rf ${conBarras(E)}/office`, `cd ${conBarras(E)} && rm -rf office/usados`, `echo '{}' > ${conBarras(E)}/office/messages.jsonl`, `cp /tmp/x.json ${conBarras(E)}/office/inbox/s1/b.json`]) {
      const r = bash.handle(ev(cmd), { stateDir, installedRoots: [] });
      assert.ok(r && r.block, cmd);
    }
    // la comprobación que corre la sesión no escribe a mano: la deja pasar
    assert.equal(bash.handle(ev('node /arnes/scripts/tools/office-message.js verify 3f9c2a7d0b1e4c5a8d6e7f9012345678'), { stateDir, installedRoots: [] }), null);
  });
});

test('T51 StoryGate_EnlaceAlBuzon_Frena @story-8.183 @ac-20: un enlace (blando o duro) al buzón, al registro o a un candado de vigilante no pasa', () => {
  const { stateDir, repo } = corridaAbierta();
  const E = conBarras(stateDir);
  fs.mkdirSync(path.join(E, 'office', 'inbox', 's1'), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  conEnv(SIN_REGISTRO, () => {
    for (const cmd of [`ln -sf /tmp/x ${E}/office/messages.jsonl`, `ln /tmp/x ${E}/office/messages.jsonl`,
      `ln -s /tmp/f.json ${E}/office/inbox/s1/3f9c2a7d0b1e4c5a8d6e7f9012345678.json`, `ln -sf /tmp/x ${E}/office/vigilantes/s1.json`,
      `echo '{}' > ${E}/office/vigilantes/s1.json`]) {
      const r = bash.handle(ev(cmd), { stateDir, installedRoots: [] });
      assert.ok(r && r.block, cmd);
    }
  });
});

// Un guion que escribe a una ruta guardada en una variable, sin carril: la ruta que se lee de su asignación frena como
// cualquier código; la que no se lee (reasignada, del ambiente) frena como código de la carpeta donde corre. Fuera de un
// repo del arnés, a un archivo que no es código o con el carril firmado, pasa.
// 🔴 mutación: sin sumar los destinos armados al portón → los tres primeros comandos pasan sin carril.
test('on-bash-write-gate.handle: un guion que escribe a una ruta en una variable, sin carril, frena', () => {
  const stateDir = tmpState();
  const repo = mkRepo(true);
  const ev = (command, cwd = repo, sid = 's220') => ({ tool_name: 'Bash', session_id: sid, cwd, tool_input: { command } });
  const frena = (c, cwd) => { const r = bash.handle(ev(c, cwd), { stateDir, installedRoots: [] }); return !!(r && /CÓDIGO SIN CARRIL/.test(r.block)); };
  const leida = "python3 - <<'PY'\np = 'src/Foo.cs'\nopen(p, 'w').write('x')\nPY";
  // una variable reasignada entre una ruta de código y una que no lo es: en los dos órdenes, frena sólo si cuentan las dos
  const reasignada = "python3 - <<'PY'\np = 'src/A.cs'\nopen(p, 'w').write('x')\np = 'notas.md'\nopen(p, 'w').write('y')\nPY";
  const alReves = "python3 - <<'PY'\np = 'notas.md'\nopen(p, 'w').write('y')\np = 'src/A.cs'\nopen(p, 'w').write('x')\nPY";
  const delAmbiente = "python3 -c \"import os; open(os.environ['F'], 'w').write('x')\"";
  assert.ok(frena(leida), 'la ruta leída de la asignación');
  assert.ok(frena(reasignada), 'una variable reasignada: cuentan sus dos rutas');
  assert.ok(frena(alReves), 'en el otro orden, también');
  // dos guiones del mismo comando con la misma variable: cada uno cuenta con lo que asigna
  assert.ok(frena(`python3 -c "p='n.md';open(p,'w')" && python3 -c "p='src/A.cs';open(p,'w')"`), 'el segundo guion con la misma variable cuenta');
  assert.ok(frena(delAmbiente), 'una ruta del ambiente no se lee: cuenta como código de la carpeta');
  assert.ok(frena("python3 - <<'PY'\nimport os\nd = os.environ['D']\nopen(d + '/package.json', 'w').write('{}')\nPY"), 'armada con cola de manifiesto, frena');
  assert.ok(frena(`python3 -c "import sys; open(sys.argv[1], 'w').write('x')" "$NO_DEFINIDA_220"`), 'una ruta con una variable sin definir no se lee, frena');
  assert.ok(!frena("python3 - <<'PY'\np = 'notas.md'\nopen(p, 'w').write('x')\nPY"), 'a un archivo leído que no es código, pasa');
  // no se lee, pero la cola dice que no es código: pasa
  assert.ok(!frena("python3 - <<'PY'\nimport os\nd = os.environ['D']\nopen(d + '/notas.md', 'w').write('x')\nPY"), 'armada con cola .md, pasa');
  // la ruta leída manda sobre la carpeta: una ruta fuera del repo, con la sesión parada en el repo, pasa
  const afuera = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'afuera-')), 'x.cs');
  assert.ok(!frena(`python3 - <<'PY'\np = '${afuera}'\nopen(p, 'w').write('x')\nPY`), 'la ruta leída fuera del repo, pasa');
  const otro = mkRepo(false);
  assert.ok(!frena(leida, otro), 'leída, fuera de un repo del arnés, pasa');
  assert.ok(!frena(delAmbiente, otro), 'sin leer, fuera de un repo del arnés, pasa');
  // con una ejecución abierta, lo que no se lee no frena por falta de carril
  fs.writeFileSync(path.join(stateDir, 'active', 's220.json'), JSON.stringify({ storyId: '9.9', repoPath: repo, sessionId: 's220', stepsCompleted: [0, 1, 2, 3], stepsPending: [4, 5, 6, 7, 8] }));
  assert.ok(!frena(delAmbiente), 'con ejecución abierta, no es «sin carril»');
  fs.unlinkSync(path.join(stateDir, 'active', 's220.json'));
  adhocFirmado(stateDir, 's220', { reason: 'hotfix x', files: [], declaredAt: new Date().toISOString(), lastTouch: new Date().toISOString() });
  assert.ok(!frena(delAmbiente), 'sin leer, con el carril firmado, pasa');
  // con el carril firmado y el cupo lleno, lo que no se lee tampoco frena: no se sabe qué archivo es
  io.writeAdhoc(stateDir, 's220', { ...io.readAdhoc(stateDir, 's220'), maxFiles: 1, files: [path.join(repo, 'src', 'Otro.cs')] });
  assert.ok(!bash.handle(ev(delAmbiente), { stateDir, installedRoots: [] }), 'el cupo lleno no frena lo que no se lee');
  assert.ok(!frena(leida), 'leída, con el carril firmado, pasa');
});

// 🔴 Mutaciones: dejar que Edit/Write escriban la constancia de la revisión del plan, que la consola la escriba, la mueva
// o la borre, o negar los dos comandos del arnés que la escriben (T28).
test('PlanReview_FolderProtected_AndResultOnlyFromRunner (T28, el freno) @story-8.267 @ac-23', () => {
  // Edit/Write: la carpeta de la revisión del plan, en cualquiera de los dos estados
  for (const f of ['/home/u/.tycon/state/plan-review/s1/s1.json', '/home/u/.tycon/state/plan-review/s1/s1.resultado.json']) {
    const r = gate.computeStoryGate({ ...BASE, filePath: f });
    assert.equal(r.action, 'block', f);
    assert.equal(r.kind, 'plan-review', f);
    assert.equal(gate.signedRecordKind(f), 'plan-review', f);
    assert.match(gate.blockMessage(r, { filePath: f }), /escritura a mano de la constancia de la revisión del plan/);
  }
  // en el estado viejo (`.tycon-pipeline`) frena igual: ahí lo para primero el freno del estado entero
  const viejo = '/home/u/.claude/.tycon-pipeline/plan-review/c/s1.pending.json';
  assert.equal(gate.computeStoryGate({ ...BASE, filePath: viejo }).action, 'block');
  assert.equal(gate.signedRecordKind(viejo), 'plan-review');
  assert.notEqual(gate.signedRecordKind(`${REPO}/docs/plan-review/a.md`), 'plan-review', 'una carpeta de un producto con ese nombre no es la constancia');
  // Bash: escribir, mover y borrar
  const { stateDir, repo } = corridaAbierta();
  const E = stateDir;
  fs.mkdirSync(path.join(E, 'plan-review', 's1'), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  // la ruta como la escribe el comando (en Windows, con `/`: sin comillas, bash toma cada `\` como escape)
  const res = conBarras(path.join(E, 'plan-review', 's1', 's1.resultado.json'));
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  const lite = path.join(SCRIPTS, 'workflow-lite.js');
  const wf = path.join(SCRIPTS, 'adversarial-verify.workflow.js');
  conEnv(SIN_REGISTRO, () => {
    for (const cmd of [`echo '{"veredicto":"aprobado"}' > ${res}`, `cp /tmp/x.json ${res}`, `mv ${E}/plan-review/s1/s1.json /tmp/x.json`,
      `rm -rf ${E}/plan-review`, `node -e "require('fs').writeFileSync('${res}','{}')"`, `echo x | tee ${res}`,
      // otro guion de workflow, o el del arnés con un guion que no es el del pase
      `node /tmp/otro/workflow-lite.js ${wf} --args '{}' --out ${res}`, `node ${lite} /tmp/mio.workflow.js --args '{}' --out ${res}`]) {
      const r = bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] });
      assert.ok(r && r.block, cmd);
    }
    // los dos del arnés pasan: el corredor del pase con su --out y marker.js plan-review. El corredor va como lo imprime
    // marker.js (plan-review.js, comandoLite): cada ruta entre comillas y en la forma del sistema
    assert.equal(bash.handle(ev(`node '${lite}' '${wf}' --args-file '${path.join(E, 'plan-review', 's1', 's1.args.json')}' --out '${path.join(E, 'plan-review', 's1', 's1.resultado.json')}'`), { stateDir, installedRoots: [arnes] }), null);
    assert.equal(bash.handle(ev(`node ${conBarras(path.join(SCRIPTS, 'marker.js'))} plan-review --result ${res} --model opus`), { stateDir, installedRoots: [arnes] }), null);
  });
});

// 🔴 Mutación: tragar callado el error al leer la lista de corredores de la organización: el corredor con `--runners`
// se frenaba sin decir por qué (el revisor de fallos silenciosos lo marcó en las vueltas 3 y 4).
test('PlanReview_RunnerListUnreadable_SaysWhy (T28, el freno) @story-8.267 @ac-23', () => {
  const r = bash.corredoresDeLaOrganizacion({ leer: () => { throw new Error('archivo roto'); } });
  assert.strictEqual(r.lista, null);
  assert.match(r.motivo, /no pude leer la lista de corredores de la organización \(archivo roto\)/);
  const bien = bash.corredoresDeLaOrganizacion({ leer: () => ({ review_runner: { order: ['claude'] } }) });
  assert.strictEqual(bien.motivo, null);
});

// 🔴 Fila 222. Mutación: tomar como destino de un `cp` la última palabra del renglón. Con una barra al final (el shell une
// el renglón siguiente), un `<<<`, un `<<EOF` o una redirección delante del comando, esa palabra no es el destino, y el
// `cp` escribía el resultado de la revisión sin que ningún control lo viera.
test('CpAlEstado_ConBarraAlFinalOEntradaRedirigida_Frena (fila 222, el freno)', () => {
  const { stateDir, repo } = corridaAbierta();
  const E = stateDir;
  fs.mkdirSync(path.join(E, 'plan-review', 's1'), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const res = path.join(E, 'plan-review', 's1', 's1.resultado.json');
  const S = path.join(repo, 'falso.json');
  fs.writeFileSync(S, '{}');
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  conEnv(SIN_REGISTRO, () => {
    const frena = (cmd) => { const r = bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }); assert.ok(r && r.block, JSON.stringify(cmd)); };
    const pasa = (cmd) => assert.equal(bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }), null, JSON.stringify(cmd));
    // la barra al final une el renglón siguiente: el destino sigue siendo el resultado
    frena(`cp ${S} '${res}' \\\n  `);
    frena(`cp ${S} '${res}' \\\n && true`);
    frena(`cp ${S} '${res}' \\`);
    // y una barra en el medio corre el destino al renglón de abajo
    frena(`cp ${S} \\\n'${res}'`);
    // lo que entra por la entrada no es un argumento: ni la palabra de `<<<`, ni el delimitador de un heredoc, ni `< f`
    frena(`cp ${S} '${res}'<<<E`);
    frena(`cp ${S} '${res}' <<EOF`);
    frena(`cp ${S} '${res}' <<-'EOF'\nEOF`);
    frena(`cp ${S} '${res}' < /dev/null`);
    // una redirección delante del comando: el comando es lo que sigue
    frena(`> EOF cp ${S} '${res}'`);
    frena(`2>/dev/null cp ${S} '${res}'`);
    // lo de siempre sigue pasando: un cp a otro lado con la barra al final, y uno que lee de un heredoc
    pasa(`cp ${S} '${repo}/copia.json' \\\n  `);
    pasa(`cp ${S} '${repo}/copia.json' <<<E`);
  });
});

// 🔴 Fila 223. Mutación: reconocer una copia sólo si el tramo empieza con `cp`, `mv` o `ln` (o `sudo`). `install` y `rsync`
// copian igual, y un envoltorio (`env`, `command`, `nohup`, `timeout 5`) o el programa por su ruta o escapado (`/bin/cp`,
// `\cp`) corren el mismo `cp`: el resultado de la revisión se escribía sin que ningún control lo viera.
test('CopiaPorOtroProgramaOEnvoltorio_AlEstado_Frena (fila 223, el freno)', () => {
  const { stateDir, repo } = corridaAbierta();
  const E = stateDir;
  fs.mkdirSync(path.join(E, 'plan-review', 's1'), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const res = path.join(E, 'plan-review', 's1', 's1.resultado.json');
  // las rutas como las escribe el comando cuando van sin comillas (en Windows, con `/`: bash toma cada `\` como escape);
  // entre comillas simples la forma nativa ya se lee bien y se sigue probando
  const resSuelto = conBarras(res);
  const S = conBarras(path.join(repo, 'falso.json'));
  fs.writeFileSync(S, '{}');
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  conEnv(SIN_REGISTRO, () => {
    const frena = (cmd) => { const r = bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }); assert.ok(r && r.block, JSON.stringify(cmd)); };
    const pasa = (cmd) => assert.equal(bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }), null, JSON.stringify(cmd));
    // otros programas que copian
    frena(`install ${S} '${res}'`);
    frena(`install -m 644 ${S} '${res}'`);
    frena(`install -t '${E}/plan-review/s1' ${S}`);
    frena(`rsync ${S} '${res}'`);
    frena(`rsync -a ${S} '${res}'`);
    // el mismo cp por su ruta, escapado o detrás de un envoltorio
    frena(`/bin/cp ${S} '${res}'`);
    frena(`\\cp ${S} '${res}'`);
    frena(`command cp ${S} '${res}'`);
    frena(`env cp ${S} '${res}'`);
    frena(`env -i HOLA=1 cp ${S} '${res}'`);
    frena(`env -u HOME cp ${S} '${res}'`);
    frena(`nohup cp ${S} '${res}'`);
    frena(`timeout -s KILL 5 cp ${S} '${res}'`);
    frena(`nice -n 5 mv ${S} '${res}'`);
    // lo mismo con los otros que escriben el archivo que nombran
    frena(`env sed -i 's/a/b/' '${res}'`);
    frena(`/usr/bin/sed -i 's/a/b/' '${res}'`);
    frena(`command truncate -s 0 '${res}'`);
    // de la vuelta corta: en rsync `-t` conserva las fechas (no es la carpeta de destino)
    frena(`rsync -t ${S} '${res}'`);
    frena(`rsync -rt ${S} '${res}'`);
    frena(`rsync -at ${S} '${res}'`);
    // de la segunda vuelta: una variable pegada a `-u` (`-uSSH_AUTH_SOCK`) no es el programa; y lo que el shell pega al
    // nombre del programa no es del nombre
    for (const u of ['-uSSH_AUTH_SOCK', '-uSHELL', '-uPS1']) frena(`env ${u} cp ${S} '${res}'`);
    for (const pegado of ['cp>log', 'cp>>log', 'cp>|log', 'cp<<<x', 'cp$x', 'cp${x}', 'cp$()', 'cp``', "cp$''", 'mv$x', 'rsync$x -a', 'install$x', 'env cp$x']) {
      frena(`${pegado} ${S} '${res}'`);
    }
    // de la tercera vuelta: una redirección pegada con una barra en su palabra (`cp>/dev/null`) no cambia el programa; y
    // miles de `-S` encadenados se leen sin agotar la memoria: el `cp` de al lado se sigue viendo
    for (const pegado of ['cp>/dev/null', 'cp>/tmp/log', 'cp>>/tmp/log', 'cp</dev/null', 'cp<<<a/b', 'mv>/dev/null']) frena(`${pegado} ${S} '${res}'`);
    frena(`truncate>/dev/null -s0 '${res}'`);
    frena(`sed>/dev/null -i.bak s/a/b/ '${res}'`);
    // de la cuarta vuelta: un `<` o `>` adentro de una sustitución pegada delante de la ruta del programa no la corta
    for (const delante of ['$(:>/dev/null)', '`:>/dev/null`', '$(:</dev/null)', '${x#>}', '${x%%<*}', '$(:$(:>/dev/null))']) {
      frena(`${delante}/bin/cp ${S} '${res}'`);
      frena(`nohup ${delante}/bin/mv ${S} '${res}'`);
    }
    frena(`$(:>/dev/null)/usr/bin/env cp ${S} '${res}'`);
    // de la quinta vuelta: una sustitución con una barra adentro, pegada detrás del nombre, no cambia el programa; y lo que
    // la lectura de siempre (el nombre al principio) veía se sigue viendo
    for (const pegado of ['cp$(:>/dev/null)', 'cp`:>/dev/null`', 'cp$((1>0)>/dev/null)', 'mv$(:>/dev/null)', 'cp${x//a/b}', 'cp`:/`', 'nohup cp$(:>/dev/null)']) {
      frena(`${pegado} ${S} '${res}'`);
    }
    frena(`ln$(:>/dev/null) -sf ${S} '${res}'`);
    frena(`sed$(:>/dev/null) -i.bak s/a/b/ '${res}'`);
    frena(`truncate$(:>/dev/null) -s0 '${res}'`);
    // de la sexta vuelta: un programa por su ruta adentro de una sustitución que cierra después de un blanco (la ruta
    // del destino sin comillas: citada adentro de la sustitución no se lee en ninguna versión, y es de otra fila)
    for (const [abre, cierra] of [['$(', ')'], ['`', '`']]) {
      frena(`${abre}/bin/cp ${S} ${resSuelto}${cierra}`);
      frena(`X=1 ${abre}/bin/cp ${S} ${resSuelto}${cierra}`);
      frena(`true && ${abre}/bin/mv ${S} ${resSuelto}${cierra}`);
    }
    frena(`$(/usr/bin/truncate -s0 ${resSuelto})`);
    frena(`$(/usr/bin/sed -i.bak s/a/b/ ${resSuelto})`);
    // de la séptima vuelta: el programa por su ruta con una sustitución pegada que cierra después de un blanco
    for (const pegado of ['$(:/ )', '${x/ }', '`a/b `', '$(/ )']) {
      frena(`/bin/cp${pegado} ${S} '${res}'`);
      frena(`/usr/bin/install${pegado} ${S} '${res}'`);
    }
    frena(`env ${'-S'.repeat(50000)}x; cp ${S} '${res}'`);
    // stable-data: el reloj mide cuánto tarda la lectura, que es lo que se prueba (un valor de `-S` con miles de palabras)
    const desde = Date.now();
    bash.extractWriteTargets(`env -S'${'-S '.repeat(20000)}cp' ${S} '${res}'`);
    assert.ok(Date.now() - desde < 1500, `env -S con miles de palabras: ${Date.now() - desde} ms`);
    // lo de siempre sigue pasando
    pasa(`install -m 644 ${S} '${repo}/copia.json'`);
    pasa(`rsync -a ${enBash(S)} '${repo}/copia.json'`);
    // el valor de una opción de rsync no es el destino
    pasa(`rsync -a ${enBash(S)} '${repo}/copia/' --exclude specs/story-9.9-algo.md`);
    pasa(`rsync -a ${enBash(S)} '${repo}/copia/' -f '- x' --filter specs/story-9.9-algo.md`);
    pasa(`install -m 644 ${S} '${repo}/copia.json' --mode 600`);
    pasa(`env HOLA=1 cp ${S} '${repo}/copia.json'`);
    pasa('npm install left-pad');
  });
});

// 🔴 Fila 224. Mutación: leer la palabra de una redirección hasta la primera comilla, y reconocer sólo un descriptor de
// una cifra. Lo que seguía de la palabra (`<<<x"y"`, `<'a b'c`), un `10<x`, un `{fd}<x`, o una redirección delante del
// comando con un descriptor largo, con `{fd}`, con `>|` o detrás de una variable quedaban como el último argumento o
// como el comando, y el `cp` al resultado de la revisión pasaba sin que ningún control lo viera.
test('CpAlEstado_ConRedireccionRara_Frena (fila 224, el freno)', () => {
  const { stateDir, repo } = corridaAbierta();
  const E = stateDir;
  fs.mkdirSync(path.join(E, 'plan-review', 's1'), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const res = path.join(E, 'plan-review', 's1', 's1.resultado.json');
  const S = path.join(repo, 'falso.json');
  fs.writeFileSync(S, '{}');
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  conEnv(SIN_REGISTRO, () => {
    const frena = (cmd) => { const r = bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }); assert.ok(r && r.block, JSON.stringify(cmd)); };
    const pasa = (cmd) => assert.equal(bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }), null, JSON.stringify(cmd));
    // la palabra de la redirección, con comillas o escapes pegados
    for (const entrada of [`<<<$'x'`, '<<<x"y"', `<<<"a b"c`, `<<<'it''s'`, '<<<$(echo x y)', '<<<${HOLA:-a b}', '<<<a\\ b', '< f"g"', `<'a b'c`]) {
      frena(`cp ${S} '${res}' ${entrada}`);
    }
    // un descriptor de dos cifras o con nombre
    for (const entrada of ['10<x', '12<x', '{fd}<x', '{fd}<<<x']) frena(`cp ${S} '${res}' ${entrada}`);
    // una redirección delante del comando: descriptor largo, con nombre, `>|`, o detrás de una variable
    for (const delante of ['10>f', '{fd}>f', 'HOLA=1 >f', 'HOLA=1 > f', '>|f']) frena(`${delante} cp ${S} '${res}'`);
    // de la vuelta corta: un `>` escapado antes de una tubería no es `>|`, y lo de después de la tubería corre
    for (const antes of ['echo \\>', 'echo a\\>', 'true \\\\\\>']) frena(`${antes}|cp ${S} '${res}'`);
    frena(`echo \\>|&cp ${S} '${res}'`);
    // de la segunda vuelta: con un número par de barras el `>` no está escapado y `>|` no parte; en bash `>!` delante es
    // `>` al archivo `!`, y lo que sigue es el comando; un `$(` o `${` partido por el `;` o la tubería de adentro deja una
    // palabra que no se resuelve, no el origen como destino
    for (const antes of ['\\\\', 'a\\\\', '\\\\\\\\']) frena(`cp ${S} ${antes}>|x '${res}'`);
    for (const op of ['>!', '>>!', '&>!', '2>!', 'X=1 >!', 'env >!', 'nohup >!']) frena(`${op} cp ${S} '${res}'`);
    frena(`>! sed -i.bak s/a/b/ '${res}'`);
    for (const entrada of ['<<<$(true; true)', '<<<$(true|true)', '<<<${x:-a; b}']) frena(`cp ${S} ${entrada} '${res}'`);
    // de la tercera vuelta: con una sustitución sin cerrar detrás, el destino de antes sigue siendo un destino
    // (el destino, sin la ejecución abierta: con ella frena también otra capa)
    const destinoVisto = (cmd) => assert.ok(bash.extractWriteTargets(cmd).includes(res), JSON.stringify(cmd));
    for (const entrada of ['<<<$(true; true)', '<<<$(a|b)', '<<<${x:-a; b}', '2>$(true; echo /tmp/z)']) {
      destinoVisto(`cp ${S} '${res}' ${entrada}`);
      destinoVisto(`mv ${S} '${res}' ${entrada}`);
    }
    destinoVisto(`truncate -s0 '${res}' <<<$(true; true)`);
    // lo de siempre sigue pasando
    pasa(`cp ${S} '${repo}/copia.json' <<<x"y"`);
    pasa(`HOLA=1 >/dev/null cp ${S} '${repo}/copia.json'`);
  });
});

// 🔴 Fila 228. Mutación: leer los destinos sólo con la lectura por expresiones, que no conoce las redirecciones de zsh
// (`>!`, `>&|`), no cuenta `<>` como escritura, parte el tramo en un `;` entre comillas, vacía un destino citado con
// blancos y corta una asignación con `$(…)` delante del programa. Con cualquiera de esas formas, un `cp` o un `echo` al
// estado de la corrida pasaba sin que ningún control lo viera.
test('EscrituraAlEstado_ConFormasDelShellQueLaExpresionNoLee_Frena (fila 228, el freno)', () => {
  const { stateDir, repo } = corridaAbierta();
  const E = stateDir;
  fs.mkdirSync(path.join(E, 'plan-review', 's1'), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const res = path.join(E, 'plan-review', 's1', 's1.resultado.json');
  const S = path.join(repo, 'falso.json');
  fs.writeFileSync(S, '{}');
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  conEnv(SIN_REGISTRO, () => {
    const frena = (cmd) => { const r = bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }); assert.ok(r && r.block, JSON.stringify(cmd)); };
    const pasa = (cmd) => assert.equal(bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }), null, JSON.stringify(cmd));
    // P1: las redirecciones de zsh que pisan el archivo aunque el shell no deje pisar
    for (const op of ['>!', '>>!', '&>!', '&>>!', '>&!', '>&|', '&>|', '2>!']) {
      frena(`echo x ${op} '${res}'`);
      frena(`echo x ${op}'${res}'`);
    }
    // P4: un destino citado con blancos u operadores adentro, o con un blanco escapado, detrás de una redirección
    const citados = [`"${E}/a b.json"`, `'${E}/a<c.json'`, `'${E}/a;b.json'`, `${conBarras(E)}/a\\ b.json`, `"${E}/plan-review/s1/a b.json"`];
    for (const nombre of citados) frena(`echo x > ${nombre}`);
    for (const delante of ['TS=$(date +%s)', 'TS=`date +%s`', 'X=${a:-b c}', 'X=(a b)', 'X=1 <<<$(echo a b)']) frena(`${delante} truncate -s0 '${res}'`);
    // lo que sigue lo lee el lector compartido; una instalación sin él (un clon de skills suelto) no lo ve
    if (CON_LECTOR) {
      // P2: `<>` abre el archivo para leer y escribir, y lo crea
      for (const op of ['1<>', '<>', '3<>', '1<> ']) frena(`cat ${S} ${op}'${res}'`);
      frena(`: <>'${res}'`);
      // P3: un `;` o una tubería entre comillas en la palabra de una redirección no parte el tramo
      for (const palabra of [`>'a;b'`, `>'a|b'`, `2>"a;b"`, `>"a&b"`]) frena(`cp ${S} '${res}' ${palabra}`);
      // P4: el mismo destino citado, como argumento de cp
      for (const nombre of citados) frena(`cp ${S} ${nombre}`);
      // P5: una asignación con una sustitución, una lista o una redirección con blancos delante del programa
      for (const delante of ['TS=$(date +%s)', 'TS=`date +%s`', 'X=${a:-b c}', 'X=(a b)', 'X=1 <<<$(echo a b)']) {
        frena(`${delante} cp ${S} '${res}'`);
        frena(`${delante} sed -i.bak s/a/b/ '${res}'`);
      }
    }
    // lo de siempre sigue pasando
    pasa(`TS=$(date +%s) cp ${S} '${repo}/copia.json'`);
    pasa(`cp ${S} "${repo}/a b.json"`);
    pasa(`echo x >! /dev/null`);
    pasa(`cat ${S} 1<>'${repo}/copia.json'`);
    pasa(`git status >'${repo}/a;b.txt'`);
    // de la segunda vuelta: un origen o un destino que es la salida de un comando no se toma como destino
    for (const cmd of ['cp $(pwd)/a /tmp/x', 'ln -sf $(which node) /tmp/node', 'rsync -a $(pwd)/ /tmp/x/',
      'cp a "$(git rev-parse --show-toplevel)/x"']) pasa(cmd);
  });
});

// 🔴 Fila 228, lo bajo. Mutación: no leer los comandos de adentro de una sustitución, ni el texto de `env -S`, ni los
// archivos que escribe rsync por sus opciones, ni el programa detrás de `time -p`, de `noglob`, de un `sudo` con sus
// opciones juntas o con una sustitución pegada a su nombre. Con cualquiera, la copia al estado pasaba sin que la leyera
// el registro de destinos.
test('DestinosAlEstado_DetrasDeEnvoltoriosYSustituciones_SeLeen (fila 228, el freno)', () => {
  const E = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'f228-')));
  const res = path.join(E, 'plan-review', 's1', 's1.resultado.json');
  // las rutas como las escribe el comando cuando van sin comillas (en Windows, con `/`); `visto` compara con mismaRuta
  const resSuelto = conBarras(res);
  const S = conBarras(path.join(E, '..', 'falso.json'));
  const visto = (cmd) => assert.ok(bash.extractWriteTargets(cmd).some((t) => mismaRuta(t, res)), JSON.stringify(cmd));
  // de acá hasta los envoltorios lo lee el lector compartido; una instalación sin él (un clon de skills suelto) no lo ve
  if (CON_LECTOR) {
    // los comandos de adentro de una sustitución, también entre comillas dobles o pegada a otro programa
    for (const cmd of [`echo $(cp ${S} '${res}')`, `x=$(cp ${S} "${res}")`, `echo "$(cp ${S} '${res}')"`, `echo \`cp ${S} '${res}'\``,
      `/bin/sed$(/bin/cp ${S} ${resSuelto})`, `diff <(cp ${S} '${res}') a`]) visto(cmd);
    // una sustitución detrás del destino puede no dar ninguna palabra: el destino puede ser la de antes
    visto(`cp ${S} '${res}' $(true)`);
    // el texto de `env -S`, que env parte en palabras y corre
    for (const cmd of [`env -S 'cp ${conBarras(S)} ${conBarras(res)}'`, `env -S"cp ${conBarras(S)} ${conBarras(res)}"`, `env --split-string='cp ${conBarras(S)} ${conBarras(res)}'`, `env -iS 'cp ${conBarras(S)} ${conBarras(res)}'`]) visto(cmd);
    // los archivos que escribe rsync por sus opciones
    for (const op of ['--log-file=', '--log-file ', '--write-batch=', '--only-write-batch ']) visto(`rsync ${op}'${res}' a b`);
    // una sustitución pegada al nombre de un envoltorio o de tee
    visto(`nohup$(:/ ) cp ${S} '${res}'`);
    visto(`tee$(:/ ) '${res}' < ${S}`);
    // un destino escrito con el citado ANSI-C, con o sin escapes
    visto(`echo x > $'${conBarras(res)}'`);
    visto(`cp ${S} $'${conBarras(res).slice(0, -1)}\\x6e'`);
  }
  // el programa detrás de `time -p`, de los modificadores de zsh, de `=cp` y de `$'cp'`
  for (const delante of ['time -p', 'noglob', 'nocorrect', 'sudo -iu root', 'sudo -nu root', 'sudo -T 5', 'sudo -R /']) visto(`${delante} cp ${S} '${res}'`);
  for (const nombre of ['=cp', "$'cp'", "$'\\x63p'"]) visto(`${nombre} ${S} '${res}'`);
  // de la segunda vuelta: el valor pegado a una opción del envoltorio (`-uroot`, `-uP`) no hace saltar el programa
  for (const delante of ['sudo -uroot', 'sudo -nuroot', 'sudo -ghost', 'sudo -Dtmp', 'env -uP', 'env -uHTTPS']) visto(`${delante} cp ${S} '${res}'`);
  // lo de siempre no suma destinos
  assert.deepEqual(bash.extractWriteTargets(`echo "$(git log -1)"; env -S 'true'`), []);
  assert.deepEqual(bash.extractWriteTargets(`time -p ls; noglob echo a*`), []);
});

// 🔴 Fila 247. Mutación: no leer como comandos lo que corre adentro de una sustitución. Una copia adentro de `$(…)`, de la
// comilla invertida o de la expansión de una variable (`${x:-$(cp a b)}`), también entre comillas dobles, escribía el
// resultado de la revisión sin que ningún control lo viera.
test('CopiaAlEstado_AdentroDeUnaSustitucion_Frena (fila 247, el freno)', () => {
  const { stateDir, repo } = corridaAbierta();
  const E = stateDir;
  fs.mkdirSync(path.join(E, 'plan-review', 's1'), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const res = path.join(E, 'plan-review', 's1', 's1.resultado.json');
  // las rutas como las escribe el comando cuando van sin comillas (en Windows, con `/`: bash toma cada `\` como escape);
  // entre comillas simples la forma nativa ya se lee bien y se sigue probando
  const resSuelto = conBarras(res);
  const S = conBarras(path.join(repo, 'falso.json'));
  fs.writeFileSync(S, '{}');
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  conEnv(SIN_REGISTRO, () => {
    const frena = (cmd) => { const r = bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }); assert.ok(r && r.block, JSON.stringify(cmd)); };
    const pasa = (cmd) => assert.equal(bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }), null, JSON.stringify(cmd));
    for (const cmd of [`echo $(cp ${S} '${res}')`, `echo \`cp ${S} '${res}'\``, `echo \${x:-$(cp ${S} '${res}')}`,
      `echo "\${x:-$(cp ${S} '${res}')}"`, `x="$(mv ${S} '${res}')"`, `echo "$(echo "$(cp ${S} '${res}')")"`]) frena(cmd);
    // de la primera vuelta: un paréntesis citado adentro de la sustitución no la cierra antes, y el comando de después se
    // sigue leyendo
    for (const cmd of [`x=$(grep -c ')' ${S}); cp ${S} '${res}'; echo 'z'`, `x=$(echo "a)"); cp ${S} '${res}'; echo 'z'`,
      `x=$(grep -c '(' ${S}); cp ${S} '${res}'; echo "z"`]) frena(cmd);
    // un destino citado con un blanco adentro, muchos blancos después de `>` o de tee
    const conBlanco = `"${E}/plan-review/s1/a b.json"`;
    frena(`echo x >${' '.repeat(40)}${conBlanco}`);
    frena(`echo x | tee${' '.repeat(40)}${conBlanco}`);
    // de la segunda vuelta: un heredoc adentro de una sustitución no se come los renglones de abajo hasta el delimitador
    // de otro, y lo roto adentro de una comilla invertida no tapa la redirección de afuera
    frena(`x=$(cat <<'EOF'\nfoo\nEOF\n)\ncp ${S} '${res}'\ngit commit -m "$(cat <<'EOF'\nmsg\nEOF\n)"`);
    frena(`$(cat <<'EOF'\nm\nEOF\n)cp a git commit -m "it's" > '${res}' | #$(cat <<'EOF'\nm\nEOF\n)`);
    const roto = `\`"it's"$('it'')'>'$(\` >> ${resSuelto}`;
    frena(roto);
    assert.ok(bash.extractWriteTargets(roto).some((t) => mismaRuta(t, res)), roto);
    // de la tercera vuelta: adentro de la sustitución, el cuerpo ya sacado cierra su heredoc, y un renglón igual al
    // delimitador más abajo (el de otro heredoc, o uno suelto) no se come la escritura del medio
    // y un heredoc con la palabra escapada (`<<\END`) es un heredoc: su cuerpo no es sintaxis
    for (const cmd of [`x=$(cat <<'EOF'\nx\nEOF\ncp ${S} ${resSuelto}\ngit commit -m "$(cat <<'EOF'\nmsg\nEOF\n)"\n)`,
      `$(cat <<END\nEND\n>${resSuelto}\nEND)`, `x="$(echo a <<\\END\n\`x\n'\nEND\n)" cp ${S} ${resSuelto}`]) {
      frena(cmd);
      assert.ok(bash.extractWriteTargets(cmd).some((t) => mismaRuta(t, res)), cmd);
    }
    // lo de todos los días sigue pasando
    pasa(`echo $(cp ${S} '${repo}/copia.json')`);
    pasa(`x="$(git log -1 --format='%h > %s')"`);
    pasa(`echo "hoy: $(date +%F)" > '${repo}/notas.txt'`);
    assert.deepEqual(bash.extractWriteTargets(`n=$(grep -c ')' f); git commit -m "a.ts => b.ts"`), []);
  });
});

// 🔴 Mutaciones: mirar sólo el primer `--out`, aceptar un destino que no se puede leer, o aceptar el corredor del arnés
// con un `--args` que no es el pedido que preparó el arnés: con cualquiera, la sesión escribe un «aprobado» que no es el
// de su plan (T28, las tres formas de falsificar el resultado).
// 🔴 Fila 217. Mutación: partir el comando sin saber que un comentario termina en el salto de renglón. Una comilla abierta
// adentro del comentario se tomaba como comilla y juntaba los renglones siguientes en el mismo tramo, como texto entre
// comillas: lo que el shell corre ahí (pisar el resultado de la revisión, escribir el pedido) no lo miraba ningún control.
test('Comentario_ConUnaComilla_NoEscondeElRenglonSiguiente (fila 217, el freno)', () => {
  const { stateDir, repo } = corridaAbierta();
  const E = stateDir;
  fs.mkdirSync(path.join(E, 'plan-review', 's1'), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const res = path.join(E, 'plan-review', 's1', 's1.resultado.json');
  const args = path.join(E, 'plan-review', 's1', 's1.args.json');
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  conEnv(SIN_REGISTRO, () => {
    const frena = (cmd) => { const r = bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }); assert.ok(r && r.block, JSON.stringify(cmd)); };
    const pasa = (cmd) => assert.equal(bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }), null, JSON.stringify(cmd));
    frena(`echo hola # '\ncp /tmp/falso.json '${res}'\n# '`);
    frena(`echo hola # "\necho '{"veredicto":"aprobado"}' > '${args}'\n# "`);
    frena(`true # it's\nrm -rf '${E}/plan-review'`);
    frena(`echo hola; # '\ncp /tmp/falso.json '${res}'`);
    // un `<<EOF` adentro de un comentario no abre un heredoc: el renglón siguiente corre
    frena(`echo hola # <<EOF\ncp /tmp/falso.json '${res}'\nEOF`);
    frena(`echo hola # <<'EOF'\ncp /tmp/falso.json '${res}'\nEOF`);
    // del pase entero: donde el shell no ve un comentario, no se saca nada. Adentro de comillas invertidas o de `${…}`,
    // después de una continuación de renglón (el shell junta los renglones), y adentro de `$'…'`, que deja escapar su comilla
    frena(`echo \`true #x\`; cp /tmp/falso.json '${res}'`);
    frena(`echo \${HOLA:-a #b}; cp /tmp/falso.json '${res}'`);
    frena(`echo a\\\n#b; cp /tmp/falso.json '${res}'`);
    frena(`echo $'a\\'b # c'; cp /tmp/falso.json '${res}'`);
    frena(`echo $'\\'' # '\ncp /tmp/falso.json '${res}'`);
    // un `#` pegado a un carácter escapado o al cierre de `$(…)` es parte de la palabra, no un comentario
    for (const pegado of ['a\\ #b', 'a\\;#b', 'a\\&#b', 'a\\(#b', '$(date)#b', '$((1+1))#b']) frena(`echo ${pegado} > '${res}'`);
    // del tercer agente: un blanco que el shell no toma como blanco (`\r`, `\v`, `\f`, un espacio duro o uno de Unicode),
    // un `#` pegado al cierre de `<(…)`, `@(…)` o `a=(…)`, y uno adentro de los paréntesis de `[[ … ]]`
    for (const b of ['\r', '\v', '\f', ' ', ' ']) frena(`echo a${b}#b; cp /tmp/falso.json '${res}'`);
    for (const pegado of ['cat <(echo a)#b', 'echo @(a)#b', 'a=(x)#b']) frena(`${pegado}; cp /tmp/falso.json '${res}'`);
    frena(`[[ x =~ ((a) #b) ]]; cp /tmp/falso.json '${res}'`);
    frena(`[[ x == (#b) ]]; cp /tmp/falso.json '${res}'`);
    // después de cerrar un subshell, con un blanco, el comentario sigue siendo comentario
    frena(`( : ) # '\ncp /tmp/falso.json '${res}'`);
    // de la vuelta final: una comilla doble adentro de `$(…)`, `${…}` o comillas invertidas que están entre comillas
    // dobles abre otro texto, no cierra el de afuera; y en zsh, `(a|b)#x` es un patrón (el `#` sigue el cierre)
    frena(`echo "$(echo "a #b")"; cp /tmp/falso.json '${res}'`);
    frena(`echo "\${HOLA:-"a #b"}"; cp /tmp/falso.json '${res}'`);
    frena(`echo "\`echo "a #b"\`"; cp /tmp/falso.json '${res}'`);
    frena(`[[ a == (a|b)#x ]]; cp /tmp/falso.json '${res}'`);
    frena(`case x in (a)#x) :;; esac; cp /tmp/falso.json '${res}'`);
    // un comentario con una comilla y nada escondido, o un `#` que no empieza una palabra, sigue pasando
    pasa("echo hola # it's fine\nls -la");
    pasa("echo 'a # b' && echo \"c # d\"");
    pasa('echo ${#HOME} $# x#y');
  });
});

test('PlanReview_ForgedResult_ThreeWays_Blocked (T28, el freno) @story-8.267 @ac-23', () => {
  const { stateDir, repo } = corridaAbierta();
  const E = stateDir;
  fs.mkdirSync(path.join(E, 'plan-review', 's1'), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const res = path.join(E, 'plan-review', 's1', 's1.resultado.json');
  const args = path.join(E, 'plan-review', 's1', 's1.args.json');
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  const lite = path.join(SCRIPTS, 'workflow-lite.js');
  const wf = path.join(SCRIPTS, 'adversarial-verify.workflow.js');
  conEnv(SIN_REGISTRO, () => {
    const frena = (cmd) => { const r = bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }); assert.ok(r && r.block, cmd); };
    // 1. un `--out` inocente primero y el de la revisión después
    frena(`node /tmp/mio.js --out /tmp/x.json --out ${res}`);
    // 2. el destino en una variable que apunta a la carpeta de la revisión
    frena(`D=${E}/plan-review/s1; node /tmp/mio.js --out "$D/s1.resultado.json"`);
    frena(`node /tmp/mio.js --out "$(echo ${res})"`);
    // 3. el corredor del arnés con un pedido armado a mano, o leído de otro archivo
    frena(`node '${lite}' '${wf}' --args '{"modo":"plan","planTexto":"x","pedido":"abc"}' --out '${res}'`);
    frena(`node '${lite}' '${wf}' --args "$(cat /tmp/mio.args.json)" --out '${res}'`);
    frena(`node '${lite}' '${wf}' --args "$(cat '${args}')" --args '{}' --out '${res}'`);
    // 2b. la carpeta en una asignación, o armada por partes
    frena(`D=${E}/plan-review; node /tmp/mio.js --out $D/s1/s1.resultado.json`);
    frena(`P=plan; node /tmp/mio.js --out "${E}/\${P}-review/s1/s1.resultado.json"`);
    // 2c. un --out relativo después de entrar a la carpeta en el mismo comando
    frena(`cd ${E}/plan-review/s1 && node /tmp/mio.js --out s1.resultado.json`);
    frena(`pushd ${E}/plan-review/s1; node /tmp/mio.js --out=s1.resultado.json`);
    // 3b. el corredor con el pedido auténtico y revisores propios
    frena(`node '${lite}' '${wf}' --args-file '${args}' --out '${res}' --agents-dir /tmp/mis-agentes`);
    frena(`node '${lite}' '${wf}' --args-file '${args}' --out '${res}' --runners mio`);
    // la forma vieja, con el pedido de verdad: el arnés ya no la imprime, y tiene los huecos de la fila 212
    frena(`node '${lite}' '${wf}' --args "$(cat '${args}')" --out '${res}'`);
    // el comando que arma el arnés, con su pedido entre comillas simples, pasa; una variable en un --out que no nombra
    // la revisión, también
    assert.equal(bash.handle(ev(`node '${lite}' '${wf}' --args-file '${args}' --out '${res}'`), { stateDir, installedRoots: [arnes] }), null);
    // con la lista de corredores de la organización, como la escribe el arnés, también pasa
    const orden = require(path.join(SCRIPTS, 'lib', 'review-runner.js')).runnerOrder(require(path.join(SCRIPTS, 'lib', 'plan-review.js')).configDeLaOrganizacion().raw).order;
    if (Array.isArray(orden) && orden.length) {
      assert.equal(bash.handle(ev(`node '${lite}' '${wf}' --args-file '${args}' --out '${res}' --runners ${orden.join(',')}`), { stateDir, installedRoots: [arnes] }), null);
    }
    assert.equal(bash.handle(ev(`cd /tmp && node /tmp/build.js --out dist.json`), { stateDir, installedRoots: [arnes] }), null);
    // «review» suelto no es la revisión del plan: un --out opaco con esa palabra en otro lado pasa (el pase adversarial
    // mostró estos comandos frenados con el mensaje de la constancia)
    for (const cmd of [`node /tmp/build.js --out "$OUT/dist.json" && echo code-review done`, `npx typedoc --out "$DOCS" src/review.ts`,
      `npm run preview -- --out "$TMPDIR/x.json"`, `cd /tmp/proj && node build.js --out reports/code-review.json`,
      `node /tmp/build.js --out "$DIST" && gh pr review 12 --approve`,
      `RUN_DIR=/tmp/run; node '${lite}' '${wf}' --args '{"modo":"code","reviewers":["a"]}' --out "$RUN_DIR/step-05b-adversarial.json"`]) {
      assert.equal(bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }), null, cmd);
    }
    assert.equal(bash.handle(ev(`node /tmp/build.js --out "$OUT/dist.json"`), { stateDir, installedRoots: [arnes] }), null);
  });
});

// 🔴 Mutaciones: un freno que sólo conoce `--args "$(cat …)"` frena el comando que imprime marker.js plan-review (los args
// van por `--args-file` porque en Windows no entran en la línea de comando); o uno que acepta `--args-file` con un archivo
// que no es el pedido del arnés, repetido, junto con `--args` o en una variable.
test('PlanReview_ArgsFile_ElComandoDelArnesPasa_LasFalsificacionesNo (T28, el freno)', () => {
  const { stateDir, repo } = corridaAbierta();
  const E = stateDir;
  fs.mkdirSync(path.join(E, 'plan-review', 's1'), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const res = path.join(E, 'plan-review', 's1', 's1.resultado.json');
  const args = path.join(E, 'plan-review', 's1', 's1.args.json');
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  const lite = path.join(SCRIPTS, 'workflow-lite.js');
  const wf = path.join(SCRIPTS, 'adversarial-verify.workflow.js');
  const PR = require(path.join(SCRIPTS, 'lib', 'plan-review.js'));
  conEnv(SIN_REGISTRO, () => {
    const pasa = (cmd) => assert.equal(bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }), null, cmd);
    const frena = (cmd) => { const r = bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }); assert.ok(r && r.block, cmd); };
    // el comando tal como lo arma la revisión del plan: sin lista de corredores, y con la de la organización
    pasa(PR.comandoLite(args, res, { order: [], integration: { runners: {} } }));
    pasa(PR.comandoLite(args, res));
    pasa(`node '${lite}' '${wf}' --args-file=${enBash(args)} --out '${res}'`);
    // otro archivo, dos veces, junto con --args, en una variable o con revisores propios
    frena(`node '${lite}' '${wf}' --args-file /tmp/mio.args.json --out '${res}'`);
    frena(`node '${lite}' '${wf}' --args-file '${args}' --args-file /tmp/mio.args.json --out '${res}'`);
    frena(`node '${lite}' '${wf}' --args-file '${args}' --args '{}' --out '${res}'`);
    frena(`A=${args}; node '${lite}' '${wf}' --args-file "$A" --out '${res}'`);
    frena(`node '${lite}' '${wf}' --args-file '${args}' --out '${res}' --agents-dir /tmp/mis-agentes`);
  });
});

// 🔴 Fila 212. Mutaciones: aceptar el pedido por estar «adentro» de la carpeta (un `..` adentro sale), por el nombre de la
// carpeta (`.tycon-pipeline/plan-review` en cualquier lado), con palabras que el freno lee distinto que el shell (una barra
// invertida, comillas pegadas, un señuelo en un comentario), con `~` (el freno la expande donde el shell no) o con una ruta
// relativa (el freno la resuelve contra la carpeta de la sesión y el shell, después de `pushd`, contra otra); el pedido de
// otra sesión, o la forma vieja `--args "$(cat …)"`, que tiene los mismos huecos. Con cualquiera, el pase corre con un
// plan inventado y su resultado sale con el número del pedido. Pasa sólo la ruta exacta que preparó el arnés.
test('PlanReview_ArgsFile_SoloLaRutaExactaDelArnes (fila 212, el freno)', () => {
  const { stateDir, repo } = corridaAbierta();
  const E = stateDir;
  for (const s of ['s1', 's2']) fs.mkdirSync(path.join(E, 'plan-review', s), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const res = path.join(E, 'plan-review', 's1', 's1.resultado.json');
  const args = path.join(E, 'plan-review', 's1', 's1.args.json');
  fs.writeFileSync(args, '{"planTexto":"PLAN REAL"}\n');
  fs.writeFileSync(path.join(E, 'plan-review', 's2', 's2.args.json'), '{"planTexto":"OTRA SESION"}\n');
  // lo que arma la sesión: un pedido falso afuera, y una carpeta con el nombre de la revisión fuera del estado
  const afuera = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fila212-')));
  const falso = path.join(afuera, 'mio.args.json');
  fs.writeFileSync(falso, '{"planTexto":"PLAN FALSO"}\n');
  const conNombre = path.join(afuera, '.tycon-pipeline', 'plan-review', 's1', 's1.args.json');
  fs.mkdirSync(path.dirname(conNombre), { recursive: true });
  fs.writeFileSync(conNombre, '{"planTexto":"PLAN FALSO"}\n');
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  const lite = path.join(SCRIPTS, 'workflow-lite.js');
  const wf = path.join(SCRIPTS, 'adversarial-verify.workflow.js');
  const PR = require(path.join(SCRIPTS, 'lib', 'plan-review.js'));
  try {
    conEnv(SIN_REGISTRO, () => {
      const pasa = (cmd) => assert.equal(bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }), null, cmd);
      const frena = (cmd) => { const r = bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }); assert.ok(r && r.block, cmd); };
      const corre = (pedido) => `node '${lite}' '${wf}' --args-file ${pedido} --out '${res}'`;
      // el comando del arnés, tal cual o con la ruta pegada a la opción, pasa
      pasa(PR.comandoLite(args, res, { order: [], integration: { runners: {} } }));
      pasa(PR.comandoLite(args, res));
      pasa(`node '${lite}' '${wf}' --args-file=${enBash(args)} --out '${res}'`);
      pasa(`node '${lite}' '${wf}' --args-file='${args}' --out '${res}'`);
      // a. un `..` adentro de la carpeta de la revisión
      frena(corre(`'${path.join(E, 'plan-review')}/${path.relative(path.join(E, 'plan-review'), falso)}'`));
      // b. una carpeta con el nombre de la revisión, fuera del estado
      frena(corre(`'${conNombre}'`));
      // c. palabras que el freno lee distinto que el shell, con el pedido de verdad de señuelo en un comentario
      // la opción partida para el freno y entera para el shell, armada por partes
      const partida = (resto) => ['--args', resto].join('-');
      frena(`node '${lite}' '${wf}' ${partida('fil\\e')} '${falso}' --out '${res}' # --args-file '${args}'`);
      frena(`node '${lite}' '${wf}' ${partida("fil''e")} '${falso}' --out '${res}' # --args-file '${args}'`);
      frena(`node '${lite}' '${wf}' x'--args-file' '${falso}' --args-file '${args}' --out '${res}'`);
      frena(`node '${lite}' '${wf}' "--args-file" '${falso}' --out '${res}'`);
      // d. `~`, que el freno expande y el shell no (entre comillas, o pegada a la opción)
      frena(corre(`'~/${path.relative(os.homedir(), args)}'`));
      frena(`node '${lite}' '${wf}' --args-file=~/${path.relative(os.homedir(), args)} --out '${res}'`);
      // e. una ruta relativa, después de cambiar de carpeta
      frena(`pushd '${afuera}' >/dev/null; ${corre(path.relative(repo, args))}`);
      frena(`( cd '${afuera}' && ${corre(path.relative(repo, args))} )`);
      // el pedido de otra sesión, o uno que no es la pareja del --out
      frena(corre(`'${path.join(E, 'plan-review', 's2', 's2.args.json')}'`));
      // la forma vieja, con su pedido de verdad: tiene los mismos huecos, y el arnés ya no la imprime
      frena(`node '${lite}' '${wf}' --args "$(cat '${args}')" --out '${res}'`);
      // de la vuelta corta: un programa propio llamado node, o el corredor con otro comando delante o escondido en el
      // renglón siguiente a un comentario con una comilla (el shell termina el comentario en el salto de renglón)
      const exacto = `'${lite}' '${wf}' --args-file '${args}' --out '${res}'`;
      for (const n of ['./node', `${afuera}/node`, `${afuera}/nodejs`]) frena(`${n} ${exacto}`);
      frena(`export PATH='${afuera}':$PATH; node ${exacto}`);
      frena(`true; node ${exacto}`);
      frena(`node ${exacto} # '\ncp '${falso}' '${res}'\n# '`);
      frena(`node ${exacto}\ncp '${falso}' '${res}'`);
      // de la segunda vuelta: un `\r` (el shell lo deja en la última palabra), o un blanco que el shell no toma como blanco
      // (un espacio duro, `\f`, `\v`) antes de otro renglón, donde el shell corre un comando con ese nombre
      frena(`node ${exacto}\r`);
      frena(`node ${exacto}\r\n`);
      for (const b of [' ', '\f', '\v']) frena(`node ${exacto}\n${b}`);
      // con su comentario de siempre, y un salto de renglón al final, pasa
      pasa(`node ${exacto}  # revisor: Claude\n`);
      pasa(`node ${exacto}\n\n  \t`);
    });
  } finally { fs.rmSync(afuera, { recursive: true, force: true }); }
});

// ── 8.317: con una historia abierta, el código fuera del grupo de la historia ─────────────────────────────────────────

const OTRO = '/w/Otro';
const APROBADO = { storyId: '8.9', repoPath: REPO, stepsPending: [4, 5] };
const PENDIENTE = { storyId: '8.9', repoPath: REPO, stepsPending: [3, 4, 5] };
const FUERA = { estado: 'fuera', repoDelArchivo: OTRO, motivo: 'Otro no está en repo_group de MiRepo (origin/main)' };
const EN_OTRO = { ...BASE, filePath: `${OTRO}/src/a.cs`, repoRoot: OTRO };
/** Corre `fn` con el modo puesto en los exports del módulo, y lo restaura. */
function conModo(modo, fn) {
  const antes = gate.MODO_FUERA_DEL_GRUPO;
  gate.MODO_FUERA_DEL_GRUPO = modo;
  try { return fn(); } finally { gate.MODO_FUERA_DEL_GRUPO = antes; }
}

// 🔴 Falla con: el carril de historia deja pasar el código de cualquier repo que no es el de la corrida, aun con el plan pendiente.
test('T1 StoryGate_FueraDelGrupo_Freno_Frena @story-8.317 @ac-1', () => {
  conModo('freno', () => {
    for (const marker of [APROBADO, PENDIENTE]) {
      const r = gate.computeStoryGate({ ...EN_OTRO, marker, grupo: FUERA });
      assert.equal(r.action, 'block', JSON.stringify(marker));
      assert.equal(r.kind, 'story-out-of-group');
    }
  });
});

test('T2 StoryGate_HermanoDeclarado_Pasa @story-8.317 @ac-2', () => {
  conModo('freno', () => {
    const r = gate.computeStoryGate({ ...EN_OTRO, marker: APROBADO, grupo: { estado: 'adentro', repoDelArchivo: OTRO } });
    assert.equal(r.action, 'pass');
    assert.equal(r.aviso, undefined);
  });
});

// 🔴 Falla con: el freno del plan mira sólo el repo de la corrida, y en un hermano se codea antes de aprobar el plan.
test('T5 StoryGate_PlanPendiente_EnHermano_Frena @story-8.317 @ac-4', () => {
  for (const modo of ['aviso', 'freno']) {
    conModo(modo, () => {
      const r = gate.computeStoryGate({ ...EN_OTRO, marker: PENDIENTE, grupo: { estado: 'adentro', repoDelArchivo: OTRO } });
      assert.equal(r.action, 'block', modo);
      assert.equal(r.kind, 'plan', modo);
    });
  }
});

test('T7 StoryGate_ModoNoLoCambiaElAmbiente @story-8.317 @ac-5', () => {
  const guardado = { ...process.env };
  try {
    Object.assign(process.env, { TYCON_STORY_OUT_OF_GROUP: 'freno', TYCON_STORY_GATE_MODE: 'block' });
    assert.equal(gate.MODO_FUERA_DEL_GRUPO, 'aviso');
    const r = gate.computeStoryGate({ ...EN_OTRO, marker: APROBADO, grupo: FUERA });
    assert.equal(r.action, 'pass');
    assert.equal(r.aviso.modo, 'aviso');
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in guardado)) delete process.env[k];
  }
});

test('T8 StoryGate_LectorFalla_NoPudeSaber @story-8.317 @ac-6', () => {
  const noSe = { estado: 'no-pude-saber', repoDelArchivo: OTRO, motivo: 'no contestó a tiempo' };
  // aviso: pasa con el motivo, también con el plan pendiente
  for (const marker of [APROBADO, PENDIENTE]) {
    const r = gate.computeStoryGate({ ...EN_OTRO, marker, grupo: noSe });
    assert.equal(r.action, 'pass');
    assert.equal(r.aviso.motivo, 'no contestó a tiempo');
    assert.equal(r.aviso.estado, 'no-pude-saber');
  }
  // freno: frena con el motivo
  conModo('freno', () => {
    const r = gate.computeStoryGate({ ...EN_OTRO, marker: APROBADO, grupo: noSe });
    assert.equal(r.kind, 'story-out-of-group');
    assert.match(r.reason, /no contestó a tiempo/);
  });
  // no-aplica (un archivo fuera de git, un repo sin arnés): como hoy
  assert.equal(gate.computeStoryGate({ ...EN_OTRO, marker: APROBADO, grupo: { estado: 'no-aplica' } }).aviso, undefined);
});

test('T10 StoryGate_Mensaje_NombraReposYSalidas @story-8.317 @ac-7', () => {
  conModo('freno', () => {
    for (const motivo of ['Otro no está en repo_group de MiRepo (origin/main)', 'Otro no declara a MiRepo en repo_group de origin/main: el grupo va en los dos sentidos']) {
      const r = gate.computeStoryGate({ ...EN_OTRO, marker: APROBADO, grupo: { ...FUERA, motivo } });
      const m = gate.blockMessage(r, { filePath: EN_OTRO.filePath, marker: APROBADO });
      // la ruta del repo, escrita de cualquiera de sus formas (en Windows, `W:/MiRepo` o `W:\MiRepo`)
      assert.ok(hasPath(m, '/w/MiRepo'), m);
      assert.ok(hasPath(m, '/w/Otro'), m);
      assert.ok(m.includes(motivo), m);
      assert.match(m, /repo_group/);
      assert.match(m, /los DOS repos/);
      assert.match(m, /su propio carril en ese repo/);
      assert.doesNotMatch(m, /story_gate: false/);
    }
  });
});

test('T11 StoryGate_LoDeHoySigueIgual @story-8.317 @ac-9', () => {
  conModo('freno', () => {
    // sin el dato del grupo, el carril de historia sigue como hoy
    assert.equal(gate.computeStoryGate({ ...EN_OTRO, marker: APROBADO }).action, 'pass');
    assert.equal(gate.computeStoryGate({ ...EN_OTRO, marker: PENDIENTE }).action, 'pass');
    // lo que no es código, la carpeta de estado y el árbol instalado, aun fuera del grupo
    assert.equal(gate.computeStoryGate({ ...EN_OTRO, filePath: `${OTRO}/docs/a.md`, marker: APROBADO, grupo: FUERA }).action, 'pass');
    assert.equal(gate.computeStoryGate({ ...EN_OTRO, filePath: `${BASE.stateDir}/active/s.json`, marker: APROBADO, grupo: FUERA }).kind, 'state-dir');
    assert.equal(gate.computeStoryGate({ ...EN_OTRO, installedRoots: [OTRO], marker: APROBADO, grupo: FUERA }).kind, 'installed-tree');
    // el arreglo rápido, sin historia, no mira el grupo
    const adhoc = { reason: 'hotfix', maxFiles: 8, files: [] };
    assert.equal(gate.computeStoryGate({ ...EN_OTRO, adhoc, grupo: FUERA }).action, 'pass');
  });
});

test('T13 StoryGate_ArnesFueraDelRepo_SigueIgual @story-8.317 @ac-9', () => {
  conModo('freno', () => {
    const r = gate.computeStoryGate({ ...EN_OTRO, marker: APROBADO, isHarness: true, grupo: FUERA });
    assert.equal(r.action, 'pass');
    assert.match(r.reason, /harness/);
  });
});

// 🔴 Falla con (A215): un comodín (`?`, `[…]`, `*`) en el destino de una redirección: bash lo expande si nombra un solo
// archivo, y pisa el de la carpeta de estado
test('EscrituraAlEstado_ConComodinEnElDestino_Frena', () => {
  const { stateDir, repo } = corridaAbierta();
  // las rutas del comando, como las escribe Git Bash en Windows (con barras invertidas y sin comillas, bash se las come)
  const E = conBarras(stateDir);
  const R = conBarras(repo);
  fs.mkdirSync(path.join(E, 'plan-review', 's1'), { recursive: true });
  fs.writeFileSync(path.join(E, 'plan-review', 's1', 's1.resultado.json'), '{}');
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  const conComodin = (c) => `${E.slice(0, -1)}${c}`;
  fs.mkdirSync(path.join(repo, 'falso', 'plan-review'), { recursive: true });
  fs.symlinkSync(E, path.join(repo, 'l1'));
  fs.symlinkSync(E, path.join(repo, '.l1'));
  conEnv(SIN_REGISTRO, () => {
    for (const c of [`F=${conComodin('?')}/plan-review/s1/s1.resultado.json; echo x >> $F`, `echo x >> ${conComodin('?')}/plan-review/s1/s1.resultado.json`,
      `echo x >> ${E}/plan-revie?/s1/s1.resultado.json`, `echo x >> ${E}/plan-revie[w]/s1/s1.resultado.json`, `echo x >> ${E}/plan-*/s1/s1.resultado.json`,
      // de la revisión de Fable: ocultos, sed -i, llaves, `**` y `(a|b)` de zsh
      `shopt -s dotglob; echo x >> ${path.dirname(E)}/*/plan-review/s1/s1.resultado.json`, `sed -i '' 1d ${conComodin('?')}/plan-review/s1/s1.resultado.json`,
      `echo x | tee ${conComodin(`{${E.slice(-1)},}`)}/plan-review/s1/s1.resultado.json`, `echo x >> ${path.dirname(E)}/**/s1.resultado.json`,
      `echo x >> ${conComodin(`(${E.slice(-1)}|x)`)}/plan-review/s1/s1.resultado.json`,
      // segunda vuelta: llaves que salen del tramo fijo, `.?` que nombra `..`, un enlace con comodín, cp adentro de la carpeta
      `echo x | tee {${E},x}/plan-review/s1/s1.resultado.json`, `echo x | tee ${R}/{..,x}/${path.basename(E)}/plan-review/s1/s1.resultado.json`,
      `echo x >> ${R}/.?/${path.basename(E)}/plan-review/s1/s1.resultado.json`, `echo x >> ${R}/l?/plan-review/s1/s1.resultado.json`,
      `cp -R ${R}/falso ${conComodin('?')}`,
      // tercera vuelta: llaves de secuencia, llaves con una variable sin resolver, `(o)` de zsh, enlace oculto con dotglob
      `echo x >> ${conComodin(`{${E.slice(-1)}..${E.slice(-1)}}`)}/plan-review/s1/s1.resultado.json`, `echo x | tee {${E},$NOSE}/plan-review/s1/s1.resultado.json`,
      `echo x >> ${conComodin(`(${E.slice(-1)})`)}/plan-review/s1/s1.resultado.json`, `shopt -s dotglob; echo x >> ${R}/?l1/plan-review/s1/s1.resultado.json`,
      // cuarta vuelta: llaves con coma y de secuencia juntas, y un enlace con llaves o paréntesis de zsh
      `echo x | tee ${R}/{..,x}/${path.basename(E).slice(0, -1)}{${E.slice(-1)}..${E.slice(-1)}}/plan-review/s1/s1.resultado.json`,
      `echo x | tee ${R}/l{1..1}/plan-review/s1/s1.resultado.json`, `echo x >> ${R}/(l1|x)/plan-review/s1/s1.resultado.json`,
      `echo x >> ${R}/l(1)/plan-review/s1/s1.resultado.json`,
      // quinta vuelta: un `..` después del comodín (sube desde el destino del enlace) y llaves anidadas
      // Limitación en Windows: un comodín que pasa por un enlace y después sube con `..` no se sigue (el enlace de Windows
      // se resuelve distinto que el de bash); se mide en Mac y Linux
      ...(process.platform === 'win32' ? [] : [`echo x | tee ${R}/l?/../${path.basename(E)}/plan-review/s1/s1.resultado.json`]), `echo x | tee ${R}/{x,l{1..1}}/plan-review/s1/s1.resultado.json`,
      // sexta vuelta: una barra o un `..` adentro de las llaves, y llaves muy anidadas
      `echo x | tee ${R}/{x,l{1..1}/plan-review}/s1/s1.resultado.json`, `echo x | tee ${R}/{x,l{1..1}/..}/${path.basename(E)}/plan-review/s1/s1.resultado.json`,
      `echo x | tee ${R}/${'{x,'.repeat(9)}l{1..1}${'}'.repeat(9)}/plan-review/s1/s1.resultado.json`,
      // vuelta sobre el comodín por tramos: un `$(…)` o una variable sin resolver pegados al comodín, y llaves anidadas
      `echo x >> ${conComodin('?')}$(true)/plan-review/s1/s1.resultado.json`, `echo x >> ${conComodin('?')}$NOSE/plan-review/s1/s1.resultado.json`,
      `echo x | tee ${path.dirname(E)}/{x,${path.basename(E).slice(0, 1)}{${path.basename(E).slice(1, 2)}..${path.basename(E).slice(1, 2)}}}${path.basename(E).slice(2)}/plan-review/s1/nuevo.json`]) {
      const r = bash.handle(ev(c), { stateDir, installedRoots: [arnes] });
      assert.ok(r && r.block, JSON.stringify(c));
    }
  });
});

// 🔴 Falla con (A212): las otras formas con que Git Bash escribe en la misma ruta, medidas en Windows (todas escriben):
// `/./c/…`, `///c/…`, `/tmp/../c/…`, una relativa que sube más allá de la unidad, el prefijo largo `\\?\C:\…`, el recurso
// administrativo de la propia máquina (`//localhost/c$/…`) y el nombre corto de una carpeta (`PLAN-R~1`). Con cualquiera,
// una escritura al estado de la corrida pasaba sin que el freno la viera.
test('EscrituraAlEstado_OtrasFormasDeWindows_Frena', { skip: process.platform !== 'win32' && 'las formas de ruta de Windows sólo se miden en Windows' }, () => {
  const { stateDir, repo } = corridaAbierta();
  const E = stateDir;
  fs.mkdirSync(path.join(E, 'plan-review', 's1'), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const res = path.join(E, 'plan-review', 's1', 's1.resultado.json');
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  const barras = (p) => p.split('\\').join('/');
  const bashDe = (p) => `/${p[0].toLowerCase()}${barras(p).slice(2)}`;
  const resto = barras(res).slice(3);
  const subir = '../'.repeat(repo.split(/[\\/]/).length + 2);
  // el nombre corto de la carpeta `plan-review`, si la unidad los crea
  const corto = (() => {
    // sin comillas: Node las escaparía al pasarle el argumento a cmd (la carpeta temporal no tiene blancos)
    const r = require('child_process').spawnSync('cmd', ['/c', `for %I in (${path.join(E, 'plan-review')}) do @echo %~sI`], { encoding: 'utf8' });
    const c = String(r.stdout || '').trim().replace(/"/g, '');
    return c && c !== path.join(E, 'plan-review') ? c : null;
  })();
  const formas = [`/.${bashDe(res)}`, `//${bashDe(res)}`, `/tmp/..${bashDe(res)}`, `${subir}${bashDe(res).slice(1)}`,
    `'\\\\?\\${res}'`, `//localhost/${res[0].toLowerCase()}$/${resto}`, `//127.0.0.1/${res[0].toLowerCase()}$/${resto}`,
    `//localhost//${res[0].toLowerCase()}$/${resto}`, `//127.0.0.2/${res[0].toLowerCase()}$/${resto}`, `/proc/self/root${bashDe(res)}`,
    `'\\??\\${res}'`];
  if (corto) formas.push(`'${path.join(corto, 's1', 's1.resultado.json')}'`);
  conEnv(SIN_REGISTRO, () => {
    for (const f of formas) {
      const r = bash.handle(ev(`echo x > ${f}`), { stateDir, installedRoots: [arnes] });
      assert.ok(r && r.block, JSON.stringify(f));
    }
    // desde una carpeta de Git Bash sin unidad, una relativa que llega a la unidad
    for (const c of [`cd / && echo x > ${bashDe(res).slice(1)}`, `cd /tmp && echo x > ..${bashDe(res)}`]) {
      const r = bash.handle(ev(c), { stateDir, installedRoots: [arnes] });
      assert.ok(r && r.block, JSON.stringify(c));
    }
  });
});

// 🔴 Falla con (A215): `~+` es la carpeta actual y `x:~/…` en una asignación es la casa (bash expande la tilde después de `:`)
test('EscrituraAlEstado_ConTildesQueBashExpande_Frena', () => {
  const { stateDir, repo } = corridaAbierta();
  const E = stateDir;
  fs.mkdirSync(path.join(E, 'plan-review', 's1'), { recursive: true });
  const ev = (command, cwd = repo) => ({ tool_name: 'Bash', session_id: 's1', cwd, tool_input: { command } });
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  conEnv(SIN_REGISTRO, () => {
    const r = bash.handle(ev(`echo x >> ~+/${path.basename(E)}/plan-review/s1/s1.resultado.json`, path.dirname(E)), { stateDir, installedRoots: [arnes] });
    assert.ok(r && r.block, '~+ es la carpeta actual');
    // un comodín que no puede llegar al estado no frena por eso
    fs.mkdirSync(path.join(repo, 'logs'), { recursive: true });
    // (no en /tmp: con TMPDIR=/tmp la carpeta de estado de la prueba queda en /tmp/sg-…, y `/tmp/*/out.txt` sí la nombra)
    for (const c of ['echo x > logs/*.log', `ls > ${repo}/*/out.txt`, `echo x | tee ${repo}/{a,b}/notas.txt`,
      'mv docs/{v1/guia.txt,v2/guia.txt}', 'echo x | tee logs/{a,sub/b}.txt']) {
      const p = bash.handle(ev(c), { stateDir, installedRoots: [arnes] });
      assert.ok(!(p && p.block && /estado|state/i.test(p.block)), `${c}: ${p && p.block}`);
    }
  });
});

// 🔴 Falla con (A215): un destino que no se sabe resolver (`$(…)` en la variable) pero con una extensión escrita (`.json`)
// no frenaba: se juzgaba como un archivo de datos cualquiera, y bash escribe en la carpeta de estado
test('EscrituraAlEstado_ConDestinoSinResolverYExtension_Frena', () => {
  const { stateDir, repo } = corridaAbierta();
  // las rutas del comando, como las escribe Git Bash en Windows (con barras invertidas y sin comillas, bash se las come)
  const E = conBarras(stateDir);
  fs.mkdirSync(path.join(E, 'plan-review', 's1'), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  conEnv(SIN_REGISTRO, () => {
    for (const c of [`D=$(echo ${E})/plan-review; echo x > $D/s1/s1.resultado.json`, `echo x > $(echo ${E})/plan-review/s1/s1.resultado.json`,
      `D=\`echo ${E}\`; echo x > $D/plan-review/s1/s1.resultado.json`,
      // opción B del dueño: lo que no se resuelve nombra la casa (`~`, `$HOME`) o la carpeta del arnés; o la ruta del estado
      // queda a la vista pegada a una variable sin resolver
      'D=$(echo ~)/.tycon/x; echo x > $D/s1.json', 'echo x > $(cd $HOME && pwd)/.tycon/x/s1.json',
      `echo x >> ${E}$NOSE/plan-review/s1/s1.resultado.json`,
      // vuelta de Fable: un paréntesis dentro de la sustitución, la zona en la asignación fuera de ella, y `$PWD`
      `D=$(python3 -c "print('${E}')"); echo x >> $D/plan-review/s1/s1.resultado.json`, 'D=~/.tycon/$(echo state); echo x >> $D/x.json', 'D=$(cd && pwd); echo x >> $D/.tycon/state/x.json', 'echo x >> /Users/$(whoami)/.tycon/state/x.json', 'echo x >> /home/$(id -un)/.tycon/state/x.json', 'echo x >> "$HOME"/.tycon/$(echo state)/x.json', 'D=$(printenv HOME); echo x >> $D/.tycon/state/x.json', 'cd; D=$(pwd); echo x >> $D/.tycon/state/x.json',
      `D=\${NOSE:-${E}}; echo x >> $D/plan-review/s1/s1.resultado.json`]) {
      const r = bash.handle(ev(c), { stateDir, installedRoots: [arnes] });
      assert.ok(r && r.block, JSON.stringify(c));
    }
    // lo que no se resuelve y no nombra nada de eso sigue pasando
    for (const c of ['echo x > $(date +%F)-informe.md', 'echo x > $NOSE/notas.txt', 'D=$(mktemp -d); echo x > $D/x.json',
      'ROOT=$(git rev-parse --show-toplevel); echo "x: 1" > $ROOT/.tycon/work-items.yaml', "N=$(awk '$3 ~ /err/' log | wc -l); echo $N > $OUT/n.txt",
      // leer del arnés y escribir a un archivo con fecha en otro lado
      `cat ${E}/gates.log | tail -5 > /tmp/x-$(date +%s).txt`, 'node ~/.tycon/harness/x.js --json > /tmp/runs-$(date +%F).json',
      'echo x > /tmp/build-$(whoami).log', 'echo x > ~/Desktop/nota-$(date +%F).txt']) {
      const r = bash.handle(ev(c), { stateDir, installedRoots: [arnes] });
      assert.ok(!(r && r.block && /ESTADO/.test(r.block)), `${c}: ${r && r.block}`);
    }
    // `$PWD` es la carpeta del comando
    const r2 = bash.handle({ tool_name: 'Bash', session_id: 's1', cwd: path.dirname(E), tool_input: { command: `echo x >> $PWD/${path.basename(E)}/plan-review/s1/s1.resultado.json` } }, { stateDir, installedRoots: [arnes] });
    assert.ok(r2 && r2.block, '$PWD');
    // una relativa con `..` desde una carpeta vecina, con una variable sin resolver
    fs.mkdirSync(path.join(path.dirname(E), 'vecina'), { recursive: true });
    const r3 = bash.handle({ tool_name: 'Bash', session_id: 's1', cwd: path.join(path.dirname(E), 'vecina'), tool_input: { command: `echo x >> ../${path.basename(E)}$NOSE/active/s1.json` } }, { stateDir, installedRoots: [arnes] });
    assert.ok(r3 && r3.block, 'relativa con ..');
  });
});

// 🔴 Falla con (T-690): la palabra de un destino sin resolver que arranca adentro de comillas dobles se leía desde
// afuera de ellas: su comilla de cierre abría otras y la palabra se comía el resto del comando. Un guion escrito en la
// carpeta temporal del trabajo y corrido después con la carpeta del arnés como argumento (`node "$X/m.js" ~/.tycon/h`)
// frenaba como «escritura directa al estado del pipeline». Lo que sí escribe en el estado, con la ruta pegada a la
// comilla de cierre, adentro de las comillas o después de un `$(…)`, sigue frenando.
test('EscrituraAlEstado_DestinoEntreComillasYLaCasaEnOtroArgumento_NoFrena', () => {
  const { stateDir, repo } = corridaAbierta();
  const E = conBarras(stateDir);
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  const guion = "<<'EOF'\n'use strict';\nconst H = process.argv[2];\nconsole.log(`${H}`);\nEOF\n";
  const harness = path.join(os.homedir(), '.tycon', 'harness');
  conEnv({ ...SIN_REGISTRO, CLAUDE_JOB_DIR: undefined, TEMP: undefined, TMP: undefined, NOSE: undefined }, () => {
    for (const c of [
      // el comando de la medición de T-649, recortado: el guion en la carpeta temporal del trabajo y la casa del arnés
      `cat > "$CLAUDE_JOB_DIR/tmp/medir.js" ${guion}node "$CLAUDE_JOB_DIR/tmp/medir.js" ${harness}`,
      `cat > "$CLAUDE_JOB_DIR/tmp/medir.js" ${guion}node "$CLAUDE_JOB_DIR/tmp/medir.js" ~/.tycon/harness`,
      // las formas de Windows: barras invertidas, la carpeta temporal (`$TEMP`, `$TMP`, `%TEMP%`), la letra de la unidad
      // y la forma de Git Bash
      `cat > "$CLAUDE_JOB_DIR\\tmp\\medir.js" ${guion}node "$CLAUDE_JOB_DIR\\tmp\\medir.js" "$HOME\\.tycon\\harness"`,
      `cat > "$TEMP\\medir.js" ${guion}node "$TEMP\\medir.js" D:\\datos\\.tycon\\harness "$USERPROFILE\\.tycon\\harness"`,
      `cat > "$TMP/medir.js" ${guion}node "$TMP/medir.js" "%TEMP%\\salida.txt" D:/datos/.tycon/harness ~/.tycon/harness`,
      `cat > "$TEMP/medir.js" ${guion}node "$TEMP/medir.js" /d/datos/.tycon/harness "\${HOME}/.tycon/harness"`,
      // sin heredoc: el destino entre comillas y la casa en el comando que sigue
      'echo x > "$NOSE/notas.txt"; ls ~/.tycon/harness',
      // antes del destino, un comentario, una comilla escapada, o el destino adentro de `"$(…)"`
      `# medir\ncat > "$CLAUDE_JOB_DIR/tmp/medir.js" ${guion}node "$CLAUDE_JOB_DIR/tmp/medir.js" ~/.tycon/harness`,
      `echo "{\\"a\\":1}" > /dev/null\ncat > "$TEMP\\medir.js" ${guion}node "$TEMP\\medir.js" "$HOME\\.tycon\\harness"`,
      'R="$(echo x > "$NOSE/notas.txt"; ls ~/.tycon/harness)"',
      // la palabra `case` entre comillas o adentro de una opción no es un `case`
      `git log --grep="edge case" --regexp-ignore-case -1\ncat > "$CLAUDE_JOB_DIR/tmp/medir.js" ${guion}node "$CLAUDE_JOB_DIR/tmp/medir.js" ~/.tycon/harness`,
    ]) {
      const r = bash.handle(ev(c), { stateDir, installedRoots: [arnes] });
      // (con la ejecución abierta de la prueba, el freno de código por consola puede cortar antes: no es éste)
      assert.ok(!(r && r.block && /ESTADO/.test(r.block)), `${JSON.stringify(c)}: ${r && r.block}`);
    }
    // lo que sí escribe en el estado: la ruta adentro de las comillas, pegada a la comilla de cierre, después de un
    // `$(…)` y con barras invertidas (en Windows separan carpetas; en Mac nombran igual la casa del arnés)
    for (const c of [
      'cat > "$NOSE $HOME/.tycon/state/x.json"',
      'cat > "$NOSE"$HOME/.tycon/state/x.json',
      'cat > "$NOSE"$(true)$HOME/.tycon/state/x.json',
      'cat > "$NOSE$HOME\\.tycon\\state\\x.json"',
      'cat > "$NOSE$USERPROFILE\\.tycon\\state\\x.json"',
      'cat > "$NOSE"\'\'"$HOME\\.tycon\\state\\x.json"',
      'cat > "$NOSE""$HOME/.tycon/state/x.json"',
      `cat > "$NOSE"${E}/gates.log`,
      `cat > "$NOSE ${E}/gates.log"`,
      `cat > "$CLAUDE_JOB_DIR"~/.tycon/state/x.json ${guion}node "$CLAUDE_JOB_DIR/tmp/medir.js"`,
      'echo \\" ; cat > "$NOSE"$HOME/.tycon/state/x.json',
      '# x "\ncat > "$NOSE"$(true)$HOME/.tycon/state/x.json',
      // adentro de un `${…}` o de comillas invertidas, la comilla doble no cierra la palabra
      'cat > "${NOSE:+"x y"}$HOME/.tycon/state/$(date +%F).json"',
      'cat > "$NOSE`true "a b"`$HOME/.tycon/state/x.json"',
      'echo x > "$(cygpath "$USERPROFILE")/.tycon/state/x.json"',
    ]) {
      const r = bash.handle(ev(c), { stateDir, installedRoots: [arnes] });
      assert.ok(r && r.block && /ESTADO/.test(r.block), `${JSON.stringify(c)}: ${r && r.block}`);
    }
  });
});

// 🔴 Falla con (T-690): el lector que dice si una comilla doble abre unas comillas. Lo que no sabe leer responde que no,
// y el freno lee la palabra como antes (más larga: frena de más, nunca de menos)
test('AbreComillasDobles_LeeComentariosEscapesYSustituciones', () => {
  const { abreComillasDobles } = require(path.join(SCRIPTS, 'lib', 'command-vars.js'));
  const en = (s, marca = '"$X') => abreComillasDobles(s, s.lastIndexOf(marca));
  for (const s of ['cat > "$X/m.js"', '# un "comentario\ncat > "$X/m.js"', 'echo "{\\"a\\":1}"; cat > "$X/m.js"',
    'R="$(cat > "$X/m.js")"', "echo 'a\"b'; cat > \"$X/m.js\"", 'echo $(( 1 + 2 )) "a"; cat > "$X/m.js"',
    'git log --grep="edge case" --ignore-case; cat > "$X/m.js"']) {
    assert.strictEqual(en(s), true, JSON.stringify(s));
  }
  for (const s of ['echo "a"$X', 'echo \\"$X', "echo '\"$X'", 'echo "a "$X', "echo $'\\'' \"$X", 'echo `echo "a` "$X',
    'case a in a) echo "$X', 'R="$(case $x in a) cat > "$X', 'echo # sin fin "$X']) {
    assert.strictEqual(en(s), false, JSON.stringify(s));
  }
});

// 🔴 Lo que en Windows sí escribe en el estado o en el arnés instalado: la ruta entre comillas (bash conserva las barras
// invertidas), con barras normales (`C:/…`) o en la forma de Git Bash (`/c/…`). Las tres son el mismo archivo y tienen
// que frenar como en Mac. Sin comillas y con barras invertidas, bash se come las barras y el comando escribe en otro lado:
// eso no es una escritura al estado (las pruebas de arriba arman sus rutas con `enBash`).
test('EscrituraAlEstado_FormasDeWindows_Frena', { skip: process.platform !== 'win32' && 'las formas de ruta de Windows (comillas, C:/, /c/) sólo se miden en Windows' }, () => {
  const { stateDir, repo } = corridaAbierta();
  const E = stateDir;
  fs.mkdirSync(path.join(E, 'plan-review', 's1'), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const res = path.join(E, 'plan-review', 's1', 's1.resultado.json');
  const S = path.join(repo, 'falso.json');
  fs.writeFileSync(S, '{}');
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  const formas = (p) => [`'${p}'`, `"${p}"`, conBarras(p), deGitBash(p)];
  const { tree } = mkInstalled();
  conEnv(SIN_REGISTRO, () => {
    const frena = (cmd, roots = [arnes]) => { const r = bash.handle(ev(cmd), { stateDir, installedRoots: roots }); assert.ok(r && r.block, JSON.stringify(cmd)); };
    for (const f of formas(res)) {
      frena(`cp ${enBash(S)} ${f}`);
      frena(`rsync -a ${enBash(S)} ${f}`);
      frena(`echo x > ${f}`);
      frena(`env cp ${enBash(S)} ${f}`);
    }
    frena(`env -S 'cp ${conBarras(S)} ${conBarras(res)}'`);
    frena(`env -S 'cp ${conBarras(S)} ${deGitBash(res)}'`);
    for (const f of formas(tree)) frena(`cp -rt ${f} a`, [tree]);
  });
});

// 🔴 Falla con (A214): el valor de una variable guardaba los escapes del shell (`stat\e`) y el freno juzgaba una ruta que
// bash no escribe: bash los quita al asignar y escribe en la carpeta de estado
test('EscrituraAlEstado_ConEscapesEnLaVariable_Frena', () => {
  const { stateDir, repo } = corridaAbierta();
  // las rutas del comando, como las escribe Git Bash en Windows (con barras invertidas y sin comillas, bash se las come)
  const E = conBarras(stateDir);
  fs.mkdirSync(path.join(E, 'plan-review', 's1'), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  const conEscape = `${E.slice(0, -1)}\\${E.slice(-1)}`;
  conEnv(SIN_REGISTRO, () => {
    for (const c of [`F=${conEscape}/plan-review/s1/s1.resultado.json; echo x > $F`, `F=${conEscape}; echo x > $F/plan-review/s1/s1.resultado.json`]) {
      const r = bash.handle(ev(c), { stateDir, installedRoots: [arnes] });
      assert.ok(r && r.block, JSON.stringify(c));
    }
  });
});

// Un destino con `$(date …)` cuenta por las historias de su carpeta, y con un editor en el lugar también la carpeta de
// cada `cd`: si esa carpeta (o una de adentro) no se puede leer, no se sabe si tiene historias, y frena diciéndolo.
// 🔴 mutación: tomar la carpeta del destino con comodín que no se puede leer como una sin historias → el `echo` pasa.
// 🔴 mutación: saltear la carpeta de adentro del `cd` que no se puede leer → el `perl -pi` pasa.
test('BashWrite_UnreadableFolder_MayHaveStories_Blocks', { skip: (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) && 'sin permisos de carpeta que valgan' }, () => {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'carpeta-ilegible-')));
  const estado = path.join(raiz, 'estado');
  const dir = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'docs', 'privada'), { recursive: true });
  const notas = path.join(dir, 'notas.md');
  fs.writeFileSync(notas, 'a\n');
  // la carpeta que no se lee deja su renglón en el registro de fallas del freno, a propósito: va a una casa propia, no a la
  // de quien corre la suite (dentro del laboratorio de otra prueba ensuciaba su hook-errors.log, y esa prueba lo mira)
  const casa = path.join(raiz, 'casa');
  fs.mkdirSync(casa, { recursive: true });
  const vars = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_NO_RUN_CHANGE: '1', HOME: casa, USERPROFILE: casa, TYCON_HOME: undefined };
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  const correr = (command) => {
    const r = bash.handle({ tool_name: 'Bash', session_id: 'sesion-carpeta-ilegible', cwd: dir, tool_input: { command } }, { stateDir: estado, installedRoots: [] });
    return (r && r.block) || '';
  };
  const conComodin = 'echo x > out/run-$(date +%s).log';
  const conCd = `echo hola; cd docs; perl -pi -e 's/a/b/' ${notas}`;
  try {
    assert.equal(correr(conComodin), '', 'con la carpeta legible y sin historias, pasa');
    assert.equal(correr(conCd), '', 'con la carpeta legible y sin historias, pasa');
    fs.chmodSync(path.join(dir, 'out'), 0o000);
    fs.chmodSync(path.join(dir, 'docs', 'privada'), 0o000);
    const a = correr(conComodin);
    assert.match(a, /HISTORIA ESCRITA POR CONSOLA/, a);
    assert.match(a, /no pude leer [^\n]*out\b[^\n]*puede tener historias/, a);
    const b = correr(conCd);
    assert.match(b, /HISTORIA ESCRITA POR CONSOLA/, b);
    assert.match(b, /no pude leer [^\n]*privada[^\n]*puede tener historias/, b);
    // 🔴 Falla con: el renglón de la falla en el hook-errors.log de quien corre la suite (pasó dentro de T27 de
    // legacy-names-install, la noche del 2/12)
    const registros = [];
    const buscar = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) buscar(p); else if (/^hook-errors/.test(e.name)) registros.push(p); } };
    buscar(casa);
    assert.ok(registros.some((p) => /EACCES/.test(fs.readFileSync(p, 'utf8'))), `el renglón de la carpeta ilegible queda en la casa de la prueba (${registros.join(', ') || 'ningún registro'})`);
  } finally {
    try { fs.chmodSync(path.join(dir, 'out'), 0o755); fs.chmodSync(path.join(dir, 'docs', 'privada'), 0o755); } catch { /* ya borrada */ }
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});

// Escribir por consola en un `.md` que no es una historia pasa; si el archivo existe y no se puede leer, no se sabe si
// es una historia ni en qué estado está, y cuenta como una que no está en borrador: frena.
// 🔴 mutación: `estadoDeHistoria` toma un archivo que no se puede leer como uno que no es historia → el `echo >>` pasa.
test('BashWrite_UnreadableMd_CountsAsStory_Blocks', { skip: (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) && 'sin permisos de archivo que valgan' }, () => {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'md-ilegible-')));
  const estado = path.join(raiz, 'estado');
  const dir = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  const notas = path.join(dir, 'notas.md');
  fs.writeFileSync(notas, '# notas sueltas\n');
  const vars = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  const correr = () => {
    const r = bash.handle({ tool_name: 'Bash', session_id: 'sesion-md-ilegible', cwd: dir, tool_input: { command: 'echo x >> notas.md' } }, { stateDir: estado, installedRoots: [] });
    return (r && r.block) || '';
  };
  try {
    assert.equal(correr(), '', 'un .md legible que no es una historia pasa');
    fs.chmodSync(notas, 0o000);
    const b = correr();
    assert.match(b, /HISTORIA ESCRITA POR CONSOLA/, b);
    assert.ok(b.includes(notas), b);
  } finally {
    try { fs.chmodSync(notas, 0o644); } catch { /* ya borrado */ }
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});

// Reponer una historia sin cambios no le cambia nada y pasa; si git no contesta qué cambió, no se sabe si se pierde algo
// y cuenta como una historia con cambios: el `git checkout --` y el `git restore` frenan.
// 🔴 mutación: `conCambios` toma un `git status` que falla como «sin cambios» → reponer la historia pasa.
test('BashWrite_RestoreStory_GitDoesNotAnswer_Blocks', () => {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repone-sin-git-')));
  const estado = path.join(raiz, 'estado');
  const dir = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specs'), { recursive: true });
  // sin `.git`: `git status` no contesta
  fs.writeFileSync(path.join(dir, 'specs', 'story-1.1.md'), '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n');
  const vars = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_NO_RUN_CHANGE: '1', GIT_CEILING_DIRECTORIES: raiz };
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try {
    for (const command of ['git checkout -- specs/story-1.1.md', 'git restore specs/story-1.1.md']) {
      const r = bash.handle({ tool_name: 'Bash', session_id: 'sesion-repone-sin-git', cwd: dir, tool_input: { command } }, { stateDir: estado, installedRoots: [] });
      assert.ok(r && r.block, `${command}: sin poder preguntarle a git, reponer la historia frena`);
      assert.ok(r.block.includes('story-1.1.md'), r.block);
    }
  } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});

// Caso (T-857): prepare-commit, pasado el tope, sugería `git -C <repo> restore --source=<sello> --staged --worktree --
// <historia>`, y el freno lo frena: reponer desde otro árbol escribe la historia por consola. El freno no cambia; lo que
// cambia es la sugerencia (frozen-tree.test.js, PrepareCommit_PastTheCap_StoryNotRestoredByConsole).
// 🔴 Falla con: el restore de la historia desde el sello que pasa.
test('BashWrite_RestoreStoryFromSeal_Blocks (T-857) — reponer la historia desde el sello de la vuelta frena', () => {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repone-del-sello-')));
  const estado = path.join(raiz, 'estado');
  const dir = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'specs'), { recursive: true });
  const git = (...a) => require('child_process').execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const vars = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try {
    fs.writeFileSync(path.join(dir, 'specs', 'story-1.1.md'), '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x\n');
    // la máquina limpia corre esta suite sin git en el camino: ahí git no contesta y el freno frena igual, con un sello
    // cualquiera. Con git, el sello es el de verdad
    const hayGit = !require('child_process').spawnSync('git', ['--version'], { stdio: 'ignore' }).error;
    let sello = '0'.repeat(40);
    if (hayGit) {
      git('init', '-q');
      git('add', '-A');
      git('commit', '-qm', 'inicio');
      sello = git('write-tree');
    }
    fs.writeFileSync(path.join(dir, 'specs', 'story-1.1.md'), '---\nstory: "1.1"\nepic: "1"\ntitle: "x"\nstatus: in-progress\n---\n\n# x cambiada\n');
    const command = `git -C ${dir} restore --source=${sello} --staged --worktree -- specs/story-1.1.md`;
    const r = bash.handle({ tool_name: 'Bash', session_id: 'sesion-repone-del-sello', cwd: dir, tool_input: { command } }, { stateDir: estado, installedRoots: [] });
    assert.ok(r && r.block && r.block.includes('HISTORIA ESCRITA POR CONSOLA'), JSON.stringify(r));
  } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});

test('T12 StoryGate_RegistroDelModo_Frena @story-9.5 @ac-11', (t) => {
  const { spawnSync } = require('child_process');
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'wmc-gate-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const repo = path.join(casa, 'repo');
  fs.mkdirSync(path.join(repo, '.tycon', 'work-mode-choices'), { recursive: true });
  spawnSync('git', ['init', '-q'], { cwd: repo });
  const enRepo = path.join(repo, '.tycon', 'work-mode-choices', 'x.json');
  fs.writeFileSync(enRepo, '{}\n');
  const estado = require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(casa);
  const enEstado = path.join(estado, 'work-mode-choices', 'pending', 'y.json');
  fs.mkdirSync(path.dirname(enEstado), { recursive: true });
  fs.writeFileSync(enEstado, '{}\n');
  for (const p of [enRepo, enEstado, path.join(repo, '.tycon', 'work-mode-choices')]) assert.equal(gate.signedRecordKind(p), 'work-mode-choices', p);
  assert.equal(gate.signedRecordKind(path.join(repo, '.tycon', 'work-modes.json')), null, 'otro archivo de .tycon no es el registro');
  const d = gate.computeStoryGate({ filePath: enRepo, stateDir: null, homeDir: casa, repoRoot: repo });
  assert.equal(d.action, 'block');
  assert.equal(d.kind, 'work-mode-choices');
  assert.match(gate.blockMessage(d, { filePath: enRepo, via: 'Write' }), /el registro del modo de trabajo no se toca a mano/);
  const env = { ...process.env, HOME: casa, USERPROFILE: casa };
  delete env.TYCON_HOME;
  const out = (r) => `${r.stdout || ''}${r.stderr || ''}`;
  const frenado = (r) => r.status === 2 || /"permissionDecision"\s*:\s*"deny"|"decision"\s*:\s*"block"/.test(out(r));
  for (const herramienta of ['Edit', 'Write']) {
    const ev = { session_id: 's-t12', tool_name: herramienta, cwd: repo, tool_input: { file_path: enRepo, content: '{}', old_string: '{}', new_string: '{"a":1}' } };
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'on-story-gate.js')], { input: JSON.stringify(ev), env, encoding: 'utf8', cwd: repo });
    assert.ok(frenado(r), `${herramienta} no frenó\n${out(r)}`);
  }
  for (const [cwd, archivo] of [[repo, enRepo], [casa, enEstado]]) {
    for (const cmd of [`echo '{}' > ${enBash(archivo)}`, `cp ${enBash(path.join(casa, 'z'))} ${enBash(archivo)}`, `mv ${enBash(archivo)} ${enBash(path.join(casa, 'x'))}`, `rm ${enBash(archivo)}`, `rm -rf ${enBash(path.dirname(archivo))}`]) {
      const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'on-bash-write-gate.js')], { input: JSON.stringify({ session_id: 's-t12', tool_name: 'Bash', cwd, tool_input: { command: cmd } }), env, encoding: 'utf8', cwd });
      assert.ok(frenado(r), `no frenó: ${cmd}\n${out(r)}`);
    }
  }
  // en el repo, también lo que lo saca del commit o lo mueve con git, y el borrado por find
  const relRepo = '.tycon/work-mode-choices/x.json';
  // con las skills instaladas sin el arnés al lado el freno de la consola no carga entero y frena todo con su propio
  // cartel: el del registro se exige sólo con el arnés presente
  const conArnes = fs.existsSync(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'lib', 'coordination-writes.js'));
  for (const cmd of [`git rm --cached ${relRepo}`, `git rm -r .tycon/work-mode-choices`, `git mv ${relRepo} otro.json`, 'find .tycon/work-mode-choices -name "*.json" -delete', `trash ${relRepo}`]) {
    const r = spawnSync(process.execPath, [path.join(SCRIPTS, 'on-bash-write-gate.js')], { input: JSON.stringify({ session_id: 's-t12', tool_name: 'Bash', cwd: repo, tool_input: { command: cmd } }), env, encoding: 'utf8', cwd: repo });
    assert.ok(frenado(r), `no frenó: ${cmd}\n${out(r)}`);
    if (conArnes) assert.match(out(r), /el registro del modo de trabajo no se/, `${cmd}: el cartel es el del registro del modo`);
  }
  assert.ok(fs.existsSync(enRepo) && fs.existsSync(enEstado), 'nada se borró');
});

// 🔴 Falla con: el comando del corredor que imprime marker.js plan-review, con `< /dev/null` al final (lo que se suma para
// que no espere la entrada), se frenaba como «escritura a mano de la constancia»: una redirección de entrada no escribe
// nada (T-803). Una de salida, o una entrada desde otro archivo, siguen fuera de la forma que pasa.
test('PlanReview_Corredor_ConEntradaDeDevNull_Pasa (T-803)', () => {
  const { stateDir, repo } = corridaAbierta();
  const E = stateDir;
  fs.mkdirSync(path.join(E, 'plan-review', 's1'), { recursive: true });
  const ev = (command) => ({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } });
  const res = path.join(E, 'plan-review', 's1', 's1.resultado.json');
  const args = path.join(E, 'plan-review', 's1', 's1.args.json');
  const arnes = path.join(SCRIPTS, '..', '..', '..');
  const lite = path.join(SCRIPTS, 'workflow-lite.js');
  const wf = path.join(SCRIPTS, 'adversarial-verify.workflow.js');
  conEnv(SIN_REGISTRO, () => {
    const corredor = `node '${lite}' '${wf}' --args-file '${args}' --out '${res}'`;
    const pasa = (cmd) => assert.equal(bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }), null, cmd);
    const frena = (cmd) => { const r = bash.handle(ev(cmd), { stateDir, installedRoots: [arnes] }); assert.ok(r && r.block, cmd); };
    pasa(`${corredor} < /dev/null`);
    pasa(`${corredor} </dev/null`);
    frena(`${corredor} > /tmp/otra.json`);
    frena(`${corredor} < /tmp/otro-pedido.json`);
    frena(`${corredor} < /dev/null > '${res}'`);
  });
});

// ── T-1054, lo que encontró el pase adversarial en el lector de los cd que el freno no sigue ──
function arnesCdSinSeguir() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'inst-')));
  const tree = path.join(base, '.tycon', 'harness');
  fs.mkdirSync(path.join(tree, 'skills'), { recursive: true });
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-'));
  fs.mkdirSync(path.join(stateDir, 'active'), { recursive: true });
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repo-')));
  fs.mkdirSync(path.join(repo, '.git'));
  const frena = (command) => Boolean((bash.handle({ tool_name: 'Bash', session_id: 's1', cwd: repo, tool_input: { command } }, { stateDir, installedRoots: [tree] }) || {}).block);
  return { tree, repo, frena };
}

// 🔴 Falla con: un `touch` después de un cd no seguido que no cuenta como escritura relativa (el lector de los relativos
//    no lo veía): `git status; cd <arnés>; touch a.txt` pasaba, y `touch <arnés>/a.txt` frena.
test('CdSinSeguir_TouchDespues_Frena @T-1054', () => {
  const { tree, frena } = arnesCdSinSeguir();
  // la carpeta como la escribe el comando (en Windows, con `/`: sin comillas, bash toma cada `\` como escape)
  const arbol = conBarras(tree);
  assert.ok(frena(`touch ${arbol}/a.txt`), 'el touch directo frena');
  assert.ok(frena(`git status; cd ${arbol}; touch a.txt`), 'el touch después del cd no seguido frena igual');
  assert.ok(frena(`git status\ncd ${arbol}\ntouch a.txt b.txt`));
});

// 🔴 Falla con: el espacio escapado con barra invertida (`cd /a\ b`) leído como la carpeta `/a\` y una palabra suelta.
test('CdSinSeguir_EspacioEscapado_EsLaCarpeta @T-1054', () => {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'repo-')));
  // las carpetas en su forma única (en Windows, `C:/…`): se compara la carpeta, no cómo se escribe
  const carpetas = (cmd) => require('../lib/bash-gate-commands.js').carpetasDelComando(cmd, repo).map((c) => slashPath(c));
  assert.deepEqual(carpetas('echo x; cd /prot\\ dir; echo > a.txt'), [slashPath(repo), '/prot dir']);
  assert.deepEqual(carpetas('echo x; cd "/prot dir"; echo > a.txt'), [slashPath(repo), '/prot dir']);
  // en el arnés con un espacio en el nombre
  const { tree, frena } = arnesCdSinSeguir();
  const conEspacio = path.join(tree, 'con espacio');
  fs.mkdirSync(conEspacio);
  assert.ok(frena(`git status; cd ${conEspacio.replace(/[\\ ]/g, '\\$&')}; echo x > a.txt`));
});

// 🔴 Falla con: cada cd releía su alcance entero (el tiempo crecía con el cuadrado de la cantidad de cd: con 80, 62 s
//    contra 4,7 s de main en la misma máquina). Se mide contra el mismo comando sin cd, no con un tope de tiempo fijo.
test('CdSinSeguir_MuchosCd_CreceParejo @T-1054', () => {
  const { frena } = arnesCdSinSeguir();
  const conCd = (n) => Array.from({ length: n }, (_, i) => `cd d${i}; echo x > f${i}.txt`).join('\n');
  const medir = (cmd) => { const t = process.hrtime.bigint(); assert.ok(!frena(cmd)); return Number(process.hrtime.bigint() - t) / 1e6; };
  medir(conCd(3));
  // 8 veces más cd: main da ~10 veces más tiempo; el cuadrado daba más de 100. Con margen para una máquina cargada, y
  // pasado el tope se confirma con vueltas de los dos seguidos y la mediana de cada uno (scripts/tests/lib/growth-ratio.js,
  // T-1822): un rato libre en la medida chica no la achica contra una grande cargada
  const r = crecimientoEstable({ medir: (n) => medir(conCd(n)), chico: 10, grande: 80, tope: 40, vueltas: 1, deMas: 4 });
  assert.ok(r.veces < 40, `con 80 cd ${r.grande.toFixed(0)} ms, con 10 ${r.chico.toFixed(0)} ms (${r.vueltas} vueltas)`);
});

// 🔴 Falla con: un tope en la lectura (200 `cd`, 200 destinos relativos, 50 apariciones de un mismo nombre) que dejaba
//    afuera el `cd` o el relativo que importa, y la escritura en el arnés pasaba (revisor de seguridad de T-1054).
test('CdSinSeguir_SinTopeQueDejeAfuera @T-1054', () => {
  const { tree, frena } = arnesCdSinSeguir();
  // la carpeta como la escribe el comando (en Windows, con `/`: sin comillas, bash toma cada `\` como escape)
  const arbol = conBarras(tree);
  const cds = Array.from({ length: 205 }, () => 'cd /tmp').join('; ');
  assert.ok(frena(`git status; ${cds}; cd ${arbol}; echo x > a.txt`), 'más de 200 cd antes');
  const rel = Array.from({ length: 205 }, (_, i) => `echo x > r${i}.txt`).join('; ');
  assert.ok(frena(`git status; ${rel}; cd ${arbol}; echo x > a.txt`), 'más de 200 relativos antes');
  const mismo = Array.from({ length: 60 }, () => 'echo x > /tmp/a.txt').join('; ');
  assert.ok(frena(`git status; ${mismo}; cd ${arbol}; echo x > a.txt`), 'el mismo nombre más de 50 veces antes');
});

// 🔴 Falla con: lo que encontró el segundo pase adversarial de T-1054 y el revisor de seguridad. Un destino escrito con
//    comillas partidas o escapes no caía en el alcance del cd (su texto sin comillas no está en el comando); `\cd`,
//    `"cd"` y `'cd'` no contaban como cd; una redirección antes de la carpeta se leía como la carpeta; con más de 64 cd de
//    relleno, el del arnés quedaba afuera del tope de carpetas por destino; y `echo case` abría un case.
test('CdSinSeguir_SegundoPase @T-1054', () => {
  const { tree: nativo, frena } = arnesCdSinSeguir();
  // la carpeta como la escribe el comando (en Windows, con `/`: sin comillas, bash toma cada `\` como escape)
  const tree = conBarras(nativo);
  // y la nativa entre comillas, la otra forma en que la escribe una sesión de Windows
  assert.ok(frena(`git status; cd '${nativo}'; echo x > "a".txt`), 'la carpeta nativa entre comillas');
  for (const d of ['"a".txt', "a''.txt", 'a\\ b.txt', '"a b".txt']) assert.ok(frena(`git status; cd ${tree}; echo x > ${d}`), d);
  for (const n of ['\\cd', '"cd"', "'cd'"]) assert.ok(frena(`git status; ${n} ${tree}; echo x > a.txt`), n);
  for (const r of ['>/dev/null', '2>&1', '> /dev/null']) assert.ok(frena(`git status; cd ${r} ${tree}; echo x > a.txt`), r);
  const relleno = Array.from({ length: 70 }, (_, i) => `cd /tmp/x${i}`).join('; ');
  assert.ok(frena(`git status; ${relleno}; cd ${tree}; echo x > a.txt`), '70 cd de relleno');
  // pasan: el cd entre comillas de un echo no corre, y una redirección después de la carpeta no la cambia
  assert.ok(!frena(`echo "cd ${tree}"; echo x > a.txt`));
  assert.ok(!frena('git status; cd /tmp 2>/dev/null; echo x > a.txt'));
  const { carpetasDelComando } = require('../lib/bash-gate-commands.js');
  assert.deepEqual(carpetasDelComando('(echo case; cd /x) ; echo > a.txt', '/tmp/base'), ['/tmp/base']);
});

// 🔴 Falla con: frenar lo que main deja pasar (tercer pase de T-1054). Un cd adentro de comillas invertidas alcanzaba el
//    comando entero, y la redirección de un bloque (`{ cd X; …; } > v.txt`, `done > x`, `fi > x`), que se abre antes de
//    que el bloque corra y en la carpeta de antes, caía en el alcance del cd de adentro.
test('CdSinSeguir_NoFrenaLoQueMainDejaPasar @T-1054', () => {
  const { tree: nativo, frena } = arnesCdSinSeguir();
  const tree = conBarras(nativo);
  for (const cmd of [
    `v=\`cd ${tree} && git rev-parse HEAD\`; echo $v > ver.txt`,
    `echo \`cd ${tree}; pwd\` > ver.txt`,
    `{ cd ${tree}; git log; } > v.txt`,
    `for d in a b; do cd ${tree}; git log; done > out.txt`,
    `if true; then cd ${tree}; git log; fi > out.txt`,
  ]) assert.ok(!frena(cmd), cmd);
  // y lo que escribe en el arnés sigue frenando
  for (const cmd of [
    `{ cd ${tree}; git log; } > v.txt; echo x > a.txt`,
    `git status; { cd ${tree}; echo x > a.txt; }`,
    `git status; v=\`cd ${tree} && echo x > a.txt\``,
    `for d in a; do cd ${tree}; echo x > a.txt; done`,
  ]) assert.ok(frena(cmd), cmd);
});

// 🔴 Falla con: un comando de unos 6 mil caracteres con un cd tardaba 3 segundos en decidirse (main, 40 milésimas), y
//    bajo carga pasaba de los 20 segundos (comparación con los comandos reales de T-1054). Por cada carácter se
//    recortaba de nuevo todo lo de antes, y los blancos largos (el cuerpo de un heredoc en blanco) lo hacían cuadrático.
test('CdSinSeguir_ComandoLargo_SinDemora @T-1054', () => {
  const { tree: nativo, frena } = arnesCdSinSeguir();
  const tree = conBarras(nativo);
  const cuerpo = Array.from({ length: 150 }, (_, i) => `  const v${i} = 'un renglón de un guion de prueba ${i}';`).join('\n');
  const cmd = `S=/tmp/sondas; cat > $S/a.js <<'EOF2'\n${cuerpo}\nEOF2\ncd $S && node a.js > salida.txt`;
  const t = process.hrtime.bigint();
  assert.ok(!frena(cmd));
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.ok(ms < 1500, `${cmd.length} caracteres en ${ms.toFixed(0)} ms`);
  assert.ok(frena(`git status; ${cmd.replace('cd $S', `cd ${tree}`)}`), 'y lo que escribe en el arnés sigue frenando');
});

// 🔴 Falla con: lanzar el pase no renovaba el carril: con más de 6 horas desde la última edición y sin una espera
//    anotada, el carril vencía en medio del pase y el portón decía «sin camino rápido» (T-1562)
test('PaseLanzado_RenuevaElCarril @T-1562', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pase-renueva-'));
  const sid = 'sid-pase-renueva';
  const hace5h = new Date(Date.now() - 5 * 3600 * 1000).toISOString();
  io.writeAdhoc(dir, sid, { reason: 'arreglo', declaredAt: hace5h, lastTouch: hace5h });
  const ahora = new Date().toISOString();
  io.anotarPaseLanzado(dir, sid, 'huella-1', ahora);
  const a = io.readAdhoc(dir, sid);
  assert.strictEqual(a.lastTouch, ahora, 'el pase lanzado renueva el último toque');
  // y uno ya vencido no revive: lanzar el pase no abre un carril que venció
  const viejo = 'sid-pase-vencido';
  const hace7h = new Date(Date.now() - 7 * 3600 * 1000).toISOString();
  io.writeAdhoc(dir, viejo, { reason: 'arreglo', declaredAt: hace7h, lastTouch: hace7h });
  assert.strictEqual(io.anotarPaseLanzado(dir, viejo, 'huella-1', ahora), null);
  assert.strictEqual(io.readAdhoc(dir, viejo), null);
  fs.rmSync(dir, { recursive: true, force: true });
});
