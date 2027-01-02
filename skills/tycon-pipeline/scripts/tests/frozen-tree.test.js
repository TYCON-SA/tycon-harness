#!/usr/bin/env node
'use strict';
// frozen-tree.test.js — lo que se revisa, congelado (historia 8.161).
//
// Caso: los revisores leían la carpeta viva. Un cambio hecho después de la última vuelta llegaba al commit sin que
// nadie lo mirara, y nada comparaba lo revisado con lo que se guardaba. Ahora cada vuelta sella el árbol de cada repo
// (la huella de `git write-tree`), arma una copia de sólo lectura desde lo que git guardó en ese sello, y al guardar se
// compara lo revisado con lo que se guarda.
//
//   T1   sellar y congelar dos repos: sello completo, copia de sólo lectura fuera de los repos, nada del repo tocado
//   T11  sin poder sellar, frena con el motivo
//   T12  sin poder armar la copia, frena con el motivo
//   T15  (parte A) las copias se borran, también las de una corrida que ya no está abierta
//   T16  una copia alterada no coincide con su sello; los atributos de exportación no alteran el sello
//   T24-T27 el papeleo que escribe el cierre: la sección de seguimientos de los revisores y el
//        renglón de la historia en sprint-status.yaml no piden otra vuelta; otro renglón, otra sección o un sprint-status
//        que no se deja leer, sí
//   8.270 el papeleo de «Probar en vivo»: la marca DODRT-C8 de un criterio, el estado de una tanda y el guion de la
//        prueba en vivo que su registro nombra con la misma huella; el texto de un criterio y el código siguen contando
//   T9h-T9i un choque con main resuelto a mano se nombra con sus renglones y pide sólo la vuelta de main (T-872)
//   ListaDelPase_LoQuitado* la lista del pase trae lo que el cambio quitó (el código borrado y los renglones quitados),
//        con tope; sin nada quitado, la entrada no suma campos; si no se puede leer, el pase no se lanza
//   EntradasDelArbol_* leer un árbol una vez da, ruta por ruta, lo mismo que `ls-tree <árbol> -- <ruta>` (T-1016)
//
// Va por partes (lib/suite-parts.js; cuáles, lo dice suite-parts.json de esta carpeta): ninguna prueba puede depender de lo
// que dejó otra.
// Correr todo: node --test skills/tycon-pipeline/scripts/tests/frozen-tree.test.js < /dev/null

const { after } = require('node:test');
const test = require('./lib/suite-parts.js').test;
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const ft = () => require(path.join(SCRIPTS, 'lib', 'frozen-tree.js'));
// Niega la lectura en todos los sistemas, y la escritura donde los permisos frenan.
const NA = require(path.join(SCRIPTS, '..', '..', '..', 'scripts', 'tests', 'lib', 'no-access.js'));
// La primera aparición de un texto literal, como `replace` con un texto; con corchetes, `replace` se lee como si el
// texto quisiera ser una expresión regular (CodeQL lo marca).
const reemplazarTexto = (s, de, a) => { const i = s.indexOf(de); return i < 0 ? s : s.slice(0, i) + a + s.slice(i + de.length); };

const tmpDirs = [];
function tmp(prefix) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tmpDirs.push(d);
  return d;
}
// las copias son de sólo lectura: se devuelve el permiso antes de borrar. De a varias carpetas por comando (en Windows
// arrancar un proceso es lo caro), con un tope porque ahí el largo del comando también lo tiene
const CARPETAS_POR_COMANDO = 40;
after(() => {
  for (let i = 0; i < tmpDirs.length; i += CARPETAS_POR_COMANDO) {
    // una carpeta que ya no está hace salir mal al comando, que igual sigue con las demás
    try { execFileSync('chmod', ['-R', 'u+w', ...tmpDirs.slice(i, i + CARPETAS_POR_COMANDO)], { stdio: 'ignore' }); } catch { /* alguna ya no está */ }
  }
  for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
});

const FECHA = '2026-01-01T10:00:00';
// Un `.git` recién creado y con su identidad, armado una sola vez: cada repo de juguete lo copia en vez de arrancar un
// `git init` y dos `git config`. Sin las plantillas de git (los ganchos de ejemplo), que serían quince archivos por copia,
// y sin convertir los finales de línea: Git para Windows trae `core.autocrlf=true`, y la copia congelada saldría con «\r\n»
let gitRecienCreado = null;
function copiarGitRecienCreado(repo) {
  if (!gitRecienCreado) {
    const d = tmp('ft-git-');
    execFileSync('git', ['init', '-q', '--template=', '-b', 'feat/x', d], { stdio: ['ignore', 'pipe', 'pipe'] });
    fs.appendFileSync(path.join(d, '.git', 'config'), '[user]\n\temail = t@t\n\tname = t\n[core]\n\tautocrlf = false\n');
    gitRecienCreado = path.join(d, '.git');
  }
  fs.cpSync(gitRecienCreado, path.join(repo, '.git'), { recursive: true });
}
function repoDeJuguete(nombre, archivos) {
  const repo = path.join(tmp(`ft-${nombre}-`), nombre);
  fs.mkdirSync(repo, { recursive: true });
  const git = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', repo, ...a], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA },
  }).trim();
  copiarGitRecienCreado(repo);
  for (const [rel, txt] of Object.entries(archivos)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), txt);
  }
  git('add', '.');
  git('commit', '-qm', 'inicio');
  return { repo, git };
}
// el sello de referencia: la misma forma que treeShaDe (copia del índice, add -A, write-tree), sin cortar
function selloDeReferencia(repo) {
  const d = tmp('ft-ref-');
  const gitDir = execFileSync('git', ['-C', repo, 'rev-parse', '--absolute-git-dir'], { encoding: 'utf8' }).trim();
  fs.copyFileSync(path.join(gitDir, 'index'), path.join(d, 'idx'));
  const env = { ...process.env, GIT_INDEX_FILE: path.join(d, 'idx') };
  execFileSync('git', ['-C', repo, 'add', '-A'], { env, stdio: 'ignore' });
  return execFileSync('git', ['-C', repo, 'write-tree'], { env, encoding: 'utf8' }).trim();
}
// las rutas de adentro de una carpeta, con «/» en todos los sistemas, como las nombra git
const listar = (dir) => {
  const out = [];
  const ir = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) ir(p); else out.push(path.relative(dir, p).split(path.sep).join('/')); } };
  ir(dir);
  return out.sort();
};
const escribible = (p) => { try { fs.accessSync(p, fs.constants.W_OK); return true; } catch { return false; } };

test('T1 Freeze_SealsEachRepo_AndCopiesReadOnly @story-8.161 @ac-1 — sello completo y copia de sólo lectura por repo', () => {
  const historia = repoDeJuguete('historias', { 'specs/story-1.md': 'historia\n' });
  const codigo = repoDeJuguete('codigo', { 'src/a.js': 'module.exports = 1;\n', '.gitignore': 'node_modules/\n' });
  // cambios sin commitear: uno modificado y uno nuevo, y lo ignorado no entra
  fs.writeFileSync(path.join(codigo.repo, 'src', 'a.js'), 'module.exports = 2;\n');
  fs.writeFileSync(path.join(codigo.repo, 'src', 'nuevo.js'), 'module.exports = 3;\n');
  fs.mkdirSync(path.join(codigo.repo, 'node_modules'));
  fs.writeFileSync(path.join(codigo.repo, 'node_modules', 'x.js'), 'x\n');
  fs.writeFileSync(path.join(historia.repo, 'specs', 'story-1.md'), 'historia cambiada\n');
  const estado = (r) => ({ status: r.git('status', '--porcelain'), index: fs.readFileSync(path.join(r.repo, '.git', 'index')).toString('base64') });
  const antes = [estado(historia), estado(codigo)];
  const estadoDir = tmp('ft-estado-');
  for (const r of [historia, codigo]) {
    const s = ft().seal(r.repo);
    assert.ok(!s.error, s.error);
    assert.match(s.tree, /^[0-9a-f]{40}$/);
    assert.strictEqual(s.tree, selloDeReferencia(r.repo), 'el sello es el de treeShaDe, sin cortar');
    const dir = path.join(estadoDir, 'frozen', 's1', 'iter1', path.basename(r.repo));
    const f = ft().freeze(r.repo, s.tree, dir);
    assert.ok(!f.error, f.error);
    assert.strictEqual(f.copy, dir);
    assert.ok(!dir.startsWith(r.repo), 'la copia vive fuera del repo');
    assert.ok(!escribible(path.join(dir, listar(dir)[0])), 'sólo lectura');
  }
  const copiaCodigo = path.join(estadoDir, 'frozen', 's1', 'iter1', 'codigo');
  assert.deepStrictEqual(listar(copiaCodigo), ['.gitignore', 'src/a.js', 'src/nuevo.js']);
  assert.strictEqual(fs.readFileSync(path.join(copiaCodigo, 'src', 'a.js'), 'utf8'), 'module.exports = 2;\n');
  // el índice real y el árbol de trabajo, sin cambios
  assert.deepStrictEqual([estado(historia), estado(codigo)], antes);
  // con la configuración de fábrica de Git para Windows la copia sale con «\r\n», y sigue siendo la del mismo sello
  codigo.git('config', 'core.autocrlf', 'true');
  const { tree } = ft().seal(codigo.repo);
  assert.strictEqual(tree, selloDeReferencia(codigo.repo));
  const crlfCopy = path.join(estadoDir, 'frozen', 's1', 'iter2', 'codigo');
  assert.deepStrictEqual(ft().freeze(codigo.repo, tree, crlfCopy), { copy: crlfCopy });
  assert.strictEqual(fs.readFileSync(path.join(crlfCopy, 'src', 'a.js'), 'utf8'), 'module.exports = 2;\r\n');
  assert.deepStrictEqual(ft().verify(codigo.repo, crlfCopy, tree), { ok: true });
});

test('T11 Freeze_TreeFails_Blocks @story-8.161 @ac-10 — sin poder sellar, el motivo en una línea', () => {
  const noRepo = tmp('ft-norepo-');
  const s = ft().seal(noRepo);
  assert.ok(s.error, 'sin repo no hay sello');
  assert.ok(!s.tree);
  assert.doesNotMatch(s.error, /\n/, 'una línea');
});

// negar escribir en una carpeta depende de los permisos: donde no frenan, la prueba se saltea con su motivo
test('T12 Freeze_CopyFails_Blocks @story-8.161 @ac-11 — sin poder armar la copia, el motivo en una línea', { skip: !NA.frenan() && NA.SIN_FRENO }, () => {
  const r = repoDeJuguete('codigo', { 'src/a.js': '1\n' });
  const s = ft().seal(r.repo);
  const padre = tmp('ft-sinpermiso-');
  NA.sinEscritura(padre);
  try {
    const f = ft().freeze(r.repo, s.tree, path.join(padre, 'copia'));
    assert.ok(f.error, 'sin permiso no hay copia');
    assert.ok(!f.copy);
    assert.doesNotMatch(f.error, /\n/, 'una línea');
  } finally {
    NA.devolver(padre, 0o700);
  }
});

test('T16 Freeze_AlteredCopy_Blocks @story-8.161 @ac-16 — la copia alterada no coincide; los atributos de exportación no la alteran', () => {
  const r = repoDeJuguete('codigo', {
    'src/a.js': '1\n',
    'docs/interno.md': 'no se exporta\n',
    'src/version.js': '// $Format:%H$\n',
    '.gitattributes': 'docs/interno.md export-ignore\nsrc/version.js export-subst\n',
  });
  const s = ft().seal(r.repo);
  const dir = path.join(tmp('ft-estado-'), 'frozen', 's1', 'iter1', 'codigo');
  ft().freeze(r.repo, s.tree, dir);
  // sin tocar: vuelve a sellar igual, aunque haya export-ignore y export-subst
  assert.deepStrictEqual(ft().verify(r.repo, dir, s.tree), { ok: true });
  assert.ok(fs.existsSync(path.join(dir, 'docs', 'interno.md')), 'export-ignore no saca el archivo de la copia');
  // con el permiso devuelto y un archivo cambiado: no coincide, con el repo y el sello
  fs.chmodSync(path.join(dir, 'src', 'a.js'), 0o644);
  fs.writeFileSync(path.join(dir, 'src', 'a.js'), '2\n');
  const v = ft().verify(r.repo, dir, s.tree);
  assert.strictEqual(v.ok, false);
  assert.match(v.error, /la copia de la vuelta no coincide con su sello/);
  assert.ok(v.error.includes(s.tree) && v.error.includes(r.repo), v.error);
});

// la vuelta extra que el laboratorio deja usada al arrancar (la primera de la ejecución, sin firma)
const VUELTA_YA_USADA = 99;
// ── La corrida de juguete: la historia en un repo, el código en otro, una HOME propia ──────────────────────────────
const { spawnSync } = require('child_process');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
// `antesDeArrancar(codigo)`: lo que el repo del código ya trae cuando arranca la corrida
// `declaraTambien`: archivos de más en `files_to_modify` (los de un repo hermano, con su nombre adelante: sólo los
// hermanos con archivos declarados se sellan)
function corrida(sid, { masHistorias = {}, antesDeArrancar = null, declaraTambien = [] } = {}) {
  const base = tmp('ft-corrida-');
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.symlinkSync(RAIZ, path.join(home, '.claude', 'agent-skills'));
  fs.symlinkSync(RAIZ, path.join(home, '.claude', 'tycon-harness'));
  const historias = repoDeJuguete('historias', {
    'specs/story-9.9-sello.md': ['---', 'story: "9.9"', 'title: "sello"', 'status: ready-for-dev', 'files_to_modify:', '  - src/a.js', ...declaraTambien.map((f) => `  - ${f}`), '---',
      '# Story 9.9', '', '## Acceptance Criteria', '', '1. **Given** algo, **Then** resultado.', '', '### Tests', '',
      '| ID | Test | AC | Nivel | Escenario | Esperado |', '|---|---|---|---|---|---|', '| T1 | `a.caso1` | 1 | unit | x | y |', '',
      '## Tasks / Subtasks', '', '- [ ] Task 1: hacerlo (AC: 1)', '', '## Change Log', '', '- hoy: escrita', ''].join('\n'),
    'tasks/todo.md': '- nada\n',
    ...masHistorias,
  });
  const codigo = repoDeJuguete('codigo', { 'src/a.js': 'module.exports = 1;\n', 'src/b.js': 'module.exports = 2;\n' });
  const story = path.join(historias.repo, 'specs', 'story-9.9-sello.md');
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: sid, TYCON_LANE_LLM: '0', TYCON_HOME: '', TYCON_TIME_TRACKING: 'none', TYCON_MUTATION_CHECK: 'off' };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID']) delete env[k];
  const correr = (script, args) => spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { encoding: 'utf8', env, input: '', cwd: codigo.repo });
  const estado = () => [path.join(home, '.tycon', 'state'), path.join(home, '.claude', '.tycon-pipeline')].find((d) => fs.existsSync(path.join(d, 'active')));
  const marcador = () => JSON.parse(fs.readFileSync(path.join(estado(), 'active', `${sid}.json`), 'utf8'));
  if (antesDeArrancar) antesDeArrancar(codigo);
  const r = correr('pipeline.js', ['start', '--story', story, '--repo', codigo.repo, '--brief']);
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  // la primera vuelta extra de la ejecución sale sin firma (T-1026); estas pruebas miden desde la segunda, la que firma
  // una persona: la primera queda usada al arrancar, con una vuelta que ninguna prueba pide
  fs.appendFileSync(path.join(estado(), 'gates.log'), `${JSON.stringify({ ts: new Date(Date.parse(marcador().startedAt) + 1).toISOString(),
    name: 'extra-round', status: 'ok', story: String(marcador().storyId), iter: VUELTA_YA_USADA, via: 'primera-sin-firma' })}\n`);
  const vuelta = (iter = 1) => {
    const v = correr('pipeline.js', [iter > 1 ? 'smart-reloop' : 'advisors', '--story', story, '--repo', codigo.repo, '--files', 'src/a.js', '--iter', String(iter)]);
    return { r: v, json: (() => { try { return JSON.parse(v.stdout); } catch { return {}; } })() };
  };
  return { home, historias, codigo, story, sid, correr, estado, marcador, vuelta };
}
const salida = (r) => `${r.stdout}\n${r.stderr}`;

test('T2 Freeze_ContextFileNamesTheCopy @story-8.161 @ac-1 — el contexto de los revisores nombra la copia y el sello', () => {
  const C = corrida('s-ft2');
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), 'module.exports = 10;\n');
  const { r, json } = C.vuelta();
  assert.strictEqual(r.status, 0, salida(r));
  assert.ok(Array.isArray(json.frozen) && json.frozen.length === 2, salida(r));
  const ctx = fs.readFileSync(json.context_file, 'utf8');
  for (const f of json.frozen) {
    assert.match(f.tree, /^[0-9a-f]{40}$/);
    assert.ok(ctx.includes(f.copy) && ctx.includes(f.tree), `el contexto nombra ${f.copy} y ${f.tree}`);
    assert.ok(f.copy.startsWith(C.estado()), 'la copia vive en la carpeta de estado');
  }
  assert.match(ctx, /no la carpeta viva/);
});

test('T3 Freeze_LiveEditDoesNotTouchTheCopy @story-8.161 @ac-2 — editar la carpeta viva no toca la copia; la foto guarda el sello del lanzamiento', () => {
  const C = corrida('s-ft3');
  const { json } = C.vuelta();
  const delCodigo = json.frozen.find((f) => f.repo === C.codigo.repo);
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), 'module.exports = 99;\n');
  const s = C.correr('marker.js', ['snapshot-iter', '1']);
  assert.strictEqual(s.status, 0, salida(s));
  assert.strictEqual(fs.readFileSync(path.join(delCodigo.copy, 'src', 'a.js'), 'utf8'), 'module.exports = 1;\n');
  const foto = C.marcador().iterations['1'];
  assert.strictEqual((foto.sellos || {})[C.codigo.repo], delCodigo.tree, JSON.stringify(foto));
});

test('T4 Adversarial_ResultCarriesLaunchedTree @story-8.161 @ac-3 — el resultado del pase trae los sellos de su lanzamiento', () => {
  const C = corrida('s-ft4');
  const l = C.correr('marker.js', ['mark-adversarial-launched', 'r1', '4']);
  assert.strictEqual(l.status, 0, salida(l));
  const sellos = C.marcador().adversarial.sellos;
  assert.deepStrictEqual(Object.keys(sellos).sort(), [C.codigo.repo, C.historias.repo].sort(), JSON.stringify(sellos));
  const res = (extra) => {
    const f = path.join(tmp('ft-res-'), 'step-05b-adversarial.json');
    fs.writeFileSync(f, JSON.stringify({ confirmed: [], ...extra }));
    return C.correr('marker.js', ['mark-adversarial-result', '0', '--type', '5b', '--result', f, '--run', 'r1']);
  };
  const sinSellos = res({});
  assert.strictEqual(sinSellos.status, 2, salida(sinSellos));
  assert.match(salida(sinSellos), /sellos/);
  const deMenos = res({ sellos: { [C.codigo.repo]: sellos[C.codigo.repo] } });
  assert.strictEqual(deMenos.status, 2, salida(deMenos));
  const otro = res({ sellos: { ...sellos, [C.codigo.repo]: '0'.repeat(40) } });
  assert.strictEqual(otro.status, 2, salida(otro));
  const bien = res({ sellos });
  assert.strictEqual(bien.status, 0, salida(bien));
  assert.ok((C.marcador().adversarialPasses || []).length === 1, 'lo guarda');
});

// «Preparar el pull request» hasta el freno de lo revisado: los pasos de antes, por fuera del orden
const prepararCommit = (C) => C.correr('marker.js', ['complete-step', 'prepare-commit', '--out-of-order']);
const MISMATCH = /lo que se guarda no es lo revisado/;

test('T5 PrepareCommit_SameTree_Passes @story-8.161 @ac-4 — sin cambios después de la vuelta, dice la huella y sigue', () => {
  const C = corrida('s-ft5');
  const { json } = C.vuelta();
  const r = prepararCommit(C);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  const delCodigo = json.frozen.find((f) => f.repo === C.codigo.repo);
  assert.match(salida(r), new RegExp(`lo que se guarda es lo revisado[^\\n]*${delCodigo.tree.slice(0, 12)}`), salida(r));
});

test('T6 PrepareCommit_ChangedCode_NamesFilesAndReloop @story-8.161 @ac-5 — un archivo cambiado después de la vuelta frena', () => {
  const C = corrida('s-ft6');
  C.vuelta();
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'b.js'), 'module.exports = 3;\n');
  let r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), MISMATCH, salida(r));
  assert.match(salida(r), /src\/b\.js/);
  assert.match(salida(r), /smart-reloop .*--iter 2 --files/);
  // la vuelta nueva sobre lo cambiado: sigue
  assert.strictEqual(C.vuelta(2).r.status, 0);
  r = prepararCommit(C);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
});

test('T7 PrepareCommit_PaperworkOnly_DoesNotBlock @story-8.161 @ac-6 — el papeleo no frena; un criterio o un .js de .advisors sí', () => {
  const C = corrida('s-ft7');
  C.vuelta();
  const st = fs.readFileSync(C.story, 'utf8');
  fs.writeFileSync(C.story, reemplazarTexto(st.replace('status: in-progress', 'status: review'), '- [ ] Task 1', '- [x] Task 1').replace('- hoy: escrita', '- hoy: escrita\n- después: cerrada'));
  fs.writeFileSync(path.join(C.historias.repo, 'tasks', 'todo.md'), '- otra cosa\n');
  fs.mkdirSync(path.join(C.codigo.repo, '.advisors', 'dod-runtime'), { recursive: true });
  fs.writeFileSync(path.join(C.codigo.repo, '.advisors', 'dod-runtime', 'x.json'), '{}\n');
  let r = prepararCommit(C);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  assert.match(salida(r), /papeleo/);
  // un criterio de la historia cambiado: frena
  fs.writeFileSync(C.story, fs.readFileSync(C.story, 'utf8').replace('**Then** resultado.', '**Then** otro resultado.'));
  r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /story-9\.9-sello\.md/);
  // un .js en .advisors (en la evidencia, que viaja; el resto lo ignora git): frena
  const C2 = corrida('s-ft7b');
  C2.vuelta();
  fs.mkdirSync(path.join(C2.codigo.repo, '.advisors', 'dod-runtime'), { recursive: true });
  fs.writeFileSync(path.join(C2.codigo.repo, '.advisors', 'dod-runtime', 'ayuda.js'), 'x\n');
  r = prepararCommit(C2);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /\.advisors\/dod-runtime\/ayuda\.js/);
});

// El caso de una historia real: después de la última vuelta, el portón de navegador deja sus capturas en una carpeta con
// la hora (otra en cada corrida), la guía de la prueba a mano se regenera, y la historia suma a sus archivos las pruebas
// que se escribieron. Nada de eso es código revisado; cada cosa pedía otra vuelta.
// 🔴 Falla con: una captura del portón que su índice nombra, la guía HTML de qa/ o una prueba sumada a files_to_modify que
//    frenan; o una captura que su índice no nombra con esa huella, o un archivo de código sumado a la lista, que no frenan.
test('PrepareCommit_EvidenciaDelPortonGuiaYPruebasDeLaHistoria_NoFrenan', () => {
  const C = corrida('s-ft-portón');
  C.vuelta();
  const capturas = (repo, hora, nombre, contenido, enIndice = contenido) => {
    const dir = path.join(repo, '.advisors', 'dod-runtime', `9.9-captures-${hora}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, nombre), contenido);
    const sha = require('crypto').createHash('sha256').update(enIndice).digest('hex');
    fs.writeFileSync(path.join(dir, 'captures.json'), JSON.stringify([{ file: nombre, title: 'el caso', acs: ['1'], sha256: sha }]));
  };
  capturas(C.codigo.repo, '20261122T014109Z', '01-el-caso.png', 'PNG-1');
  fs.mkdirSync(path.join(C.historias.repo, 'specs', 'qa'), { recursive: true });
  fs.writeFileSync(path.join(C.historias.repo, 'specs', 'qa', 'story-9.9-sello-guia-qa.html'), '<html>guía</html>\n');
  fs.writeFileSync(C.story, fs.readFileSync(C.story, 'utf8').replace('  - src/a.js\n', '  - src/a.js\n  - tests/a.test.js\n  - "src/__tests__/b.test.tsx"\n'));
  let r = prepararCommit(C);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  // otra corrida del portón, con otra hora: tampoco
  capturas(C.codigo.repo, '20261122T020054Z', '01-el-caso.png', 'PNG-2');
  r = prepararCommit(C);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  // una captura que su índice no nombra con esa huella: frena
  capturas(C.codigo.repo, '20261122T030000Z', '01-el-caso.png', 'PNG-3', 'otra cosa');
  r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /9\.9-captures-20261122T030000Z\/01-el-caso\.png/);
  // un archivo de código sumado a la lista de la historia: frena
  const C2 = corrida('s-ft-portón-b');
  C2.vuelta();
  fs.writeFileSync(C2.story, fs.readFileSync(C2.story, 'utf8').replace('  - src/a.js\n', '  - src/a.js\n  - src/c.js\n'));
  r = prepararCommit(C2);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /story-9\.9-sello\.md/);
  // un guion en la carpeta de capturas, aunque su índice lo nombre, y otra guía que no es la de la historia: frenan
  const C3 = corrida('s-ft-portón-c');
  C3.vuelta();
  capturas(C3.codigo.repo, '20261122T040000Z', 'ayuda.js', 'console.log(1)\n');
  fs.mkdirSync(path.join(C3.codigo.repo, 'public', 'qa'), { recursive: true });
  fs.writeFileSync(path.join(C3.codigo.repo, 'public', 'qa', 'story-9.9-sello-guia-qa.html'), '<script>x()</script>\n');
  r = prepararCommit(C3);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /9\.9-captures-20261122T040000Z\/ayuda\.js/);
  assert.match(salida(r), /public\/qa\/story-9\.9-sello-guia-qa\.html/);
});

test('T13 PrepareCommit_OldRunWithoutTree_NotMeasured @story-8.161 @ac-12 — una vuelta sin sello no se compara, y se dice', () => {
  const C = corrida('s-ft13');
  const r = prepararCommit(C);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  assert.match(salida(r), /la vuelta no tiene sello: no se pudo comparar/, salida(r));
  const gates = fs.readFileSync(path.join(C.estado(), 'gates.log'), 'utf8');
  assert.match(gates, /"name":"reviewed-tree"[^\n]*"status":"no-medido"/);
});

test('T16b Freeze_AlteredCopy_Blocks @story-8.161 @ac-16 — snapshot-iter, el resultado del pase y el guardado frenan con la copia alterada', () => {
  const C = corrida('s-ft16');
  const { json } = C.vuelta();
  const delCodigo = json.frozen.find((f) => f.repo === C.codigo.repo);
  fs.chmodSync(path.join(delCodigo.copy, 'src', 'a.js'), 0o644);
  fs.writeFileSync(path.join(delCodigo.copy, 'src', 'a.js'), 'alterado\n');
  for (const r of [C.correr('marker.js', ['snapshot-iter', '1']), prepararCommit(C)]) {
    assert.strictEqual(r.status, 2, salida(r));
    assert.match(salida(r), /la copia de la vuelta no coincide con su sello/);
    assert.ok(salida(r).includes(delCodigo.tree), salida(r));
  }
  // el pase: su copia alterada frena el resultado
  assert.strictEqual(C.correr('marker.js', ['mark-adversarial-launched', 'r1', '4']).status, 0);
  const m = C.marcador();
  const copia = m.adversarial.copias[C.codigo.repo];
  fs.chmodSync(path.join(copia, 'src', 'a.js'), 0o644);
  fs.writeFileSync(path.join(copia, 'src', 'a.js'), 'alterado\n');
  const f = path.join(tmp('ft-res-'), 'step-05b-adversarial.json');
  fs.writeFileSync(f, JSON.stringify({ confirmed: [], sellos: m.adversarial.sellos }));
  const res = C.correr('marker.js', ['mark-adversarial-result', '0', '--type', '5b', '--result', f, '--run', 'r1']);
  assert.strictEqual(res.status, 2, salida(res));
  assert.match(salida(res), /la copia de la vuelta no coincide con su sello/);
});

test('T17 Sensitive_CoversDecisionFiles @story-8.161 @ac-17 — lo que decide qué cuenta es sensible', () => {
  const sig = require(path.join(RAIZ, 'scripts', 'lib', 'signatures.js'));
  const so = require(path.join(SCRIPTS, 'lib', 'save-ok.js'));
  for (const rel of ['skills/tycon-pipeline/scripts/lib/frozen-tree.js', 'skills/tycon-pipeline/scripts/runtime-matrix.js', 'skills/tycon-pipeline/scripts/smoke-run.sh',
    'skills/tycon-pipeline/scripts/lib/reviewed-diff.js', 'skills/tycon-pipeline/scripts/lib/reloop-code.js']) {
    assert.ok(sig.SENSITIVE.includes(rel), `${rel} en SENSITIVE`);
    assert.ok(so.esSensible(rel), `${rel} pide save:sensible`);
  }
});

// ── Cada prueba con su procedencia ──────────────────────────────────────────────────────────────────────
const LEDGER = require(path.join(__dirname, 'lib', 'smoke-ledger-line.js'));
// Un repo con la historia y su código, y una HOME propia: el espejo de los humos vive en ella.
test('T7b PaperworkUnderSubheadings_AndLiveEvidence_DoNotBlock @story-8.161 @ac-6 — (pase de la 8.243) los ### del Dev Agent Record, el estado del cuerpo y la evidencia de un humo son papeleo', () => {
  const base = ['---', 'story: "9.9"', 'status: in-progress', '---', '', '## Story', 'algo', '', 'Status: in-progress', '',
    '## Dev Agent Record', '', '### Completion Notes List', '', '- nada todavía', '', '### File List', '', '- a.js', '',
    '## Cambios de comportamiento', '', '### Tanda C', '', '- `node cli.js save`: dice frena', '', '## Change Log', '', '### 2026-11-09', '- escrita', ''].join('\n');
  const despues = base.replace('- nada todavía', '- implementado y probado').replace('- a.js', '- a.js\n- b.js').replace('Status: in-progress', 'Status: review')
    .replace('- `node cli.js save`: dice frena', '- `node cli.js save`: dice frena con dos puntos').replace('- escrita', '- escrita\n- cerrada');
  assert.strictEqual(ft().sinPapeleoDeLaHistoria(base), ft().sinPapeleoDeLaHistoria(despues), 'todo eso es papeleo');
  // la sección siguiente al papeleo vuelve a contar
  assert.notStrictEqual(ft().sinPapeleoDeLaHistoria(base), ft().sinPapeleoDeLaHistoria(base.replace('## Story\nalgo', '## Story\notra cosa')));
  // la salida de un humo que su registro nombra con la misma huella es papeleo; un archivo suelto en esa carpeta, no
  const R = repoDeJuguete('evidencia', { 'src/a.js': 'module.exports = 1;\n' });
  const antes = ft().seal(R.repo).tree;
  const dir = path.join(R.repo, '.advisors', 'dod-runtime');
  // el registro y la salida con la forma que deja smoke-run.sh (línea `v:2`), sin espejo: acá sólo cuenta el repo
  LEDGER.append({ dodDir: dir, story: '9.9', acs: [6], mirror: false, v2: { pasaSi: 'sale 0', outputText: 'sale 0\n' } });
  let d = ft().changed(R.repo, antes, ft().seal(R.repo).tree);
  assert.deepStrictEqual(d.files, [], JSON.stringify(d));
  fs.writeFileSync(path.join(dir, '9.9-smoke-outputs', 'suelto.txt'), 'x\n');
  d = ft().changed(R.repo, antes, ft().seal(R.repo).tree);
  assert.deepStrictEqual(d.files, ['.advisors/dod-runtime/9.9-smoke-outputs/suelto.txt']);
});

test('T15c Cleanup_DotDotSession_StaysInside @story-8.161 @ac-14 — (pase de la 8.243) un nombre de sesión «..» no sale de la carpeta de las copias', () => {
  const estado = tmp('ft-estado-');
  fs.writeFileSync(path.join(estado, 'gates.log'), 'no se borra\n');
  ft().remove(estado, '..');
  ft().remove(estado, '.');
  assert.ok(fs.existsSync(path.join(estado, 'gates.log')), 'la carpeta de estado sigue entera');
  const R = repoDeJuguete('punto', { 'a.js': '1\n' });
  const d = ft().copyDir(estado, '..', '..', R.repo);
  assert.ok(d.startsWith(path.join(estado, 'frozen') + path.sep), d);
  // la procedencia sin sesión dice por qué no tiene corrida
  const p = ft().procedencia(R.repo, { env: {}, proceso: 'prueba' });
  assert.strictEqual(p.run, null);
  assert.match(p.run_error, /sin sesión/);
});

test('T15d Provenance_MarkerStoryWithoutRunDir_SaysWhy — (diferido de la 8.243) un marcador con historia y sin carpeta: la calcula, o dice por qué no', () => {
  const R = repoDeJuguete('procedencia', { 'a.js': '1\n' });
  const home = tmp('ft-home-proc-');
  const activos = path.join(require(path.join(SCRIPTS, 'lib', 'state-dir.js')).stateDir(home), 'active');
  fs.mkdirSync(activos, { recursive: true });
  fs.writeFileSync(path.join(activos, 's-proc.json'), JSON.stringify({ storyId: '9.8', repoPath: R.repo }));
  const leer = () => ft().procedencia(R.repo, { env: { CLAUDE_CODE_SESSION_ID: 's-proc' }, home });
  // sin carpeta de corrida todavía
  let p = leer();
  assert.strictEqual(p.run, null);
  assert.strictEqual(p.run_error, 'la historia del marcador todavía no tiene carpeta de corrida');
  // con su carpeta, la que calcula el pipeline para la historia
  const carpeta = path.join(R.repo, '.advisors', 'pipeline-runs', '9.8-20260101000000');
  fs.mkdirSync(carpeta, { recursive: true });
  p = leer();
  assert.strictEqual(p.run, carpeta);
  assert.ok(!('run_error' in p));
  // y si calcularla falla, lo dice con su motivo
  const RD = require(path.join(SCRIPTS, 'lib', 'run-dir.js'));
  const original = RD.resolveRunDir;
  RD.resolveRunDir = () => { throw new Error('sin permiso\nsegunda línea'); };
  try { p = leer(); } finally { RD.resolveRunDir = original; }
  assert.strictEqual(p.run, null);
  assert.strictEqual(p.run_error, 'no pude calcular la carpeta de la corrida (sin permiso)');
});

function repoConHistoria() {
  const home = tmp('ft-home-');
  const r = repoDeJuguete('producto', {
    'specs/story-9.8-humo.md': ['---', 'story: "9.8"', 'title: "humo"', 'status: in-progress', 'files_to_modify:', '  - src/a.js', '---', '',
      '## Acceptance Criteria', '', '1. **Given** algo, **Then** resultado.', '', '### Tests', '',
      '| ID | Test | AC | Nivel | Escenario | Esperado |', '|---|---|---|---|---|---|', '| T1 | `a.caso1` | 1 | integration | x | y |', ''].join('\n'),
    'src/a.js': 'module.exports = 1;\n',
    'src/z.js': 'module.exports = 26;\n',
  });
  const story = path.join(r.repo, 'specs', 'story-9.8-humo.md');
  const dodDir = path.join(r.repo, '.advisors', 'dod-runtime');
  const gatesLog = path.join(home, '.claude', '.tycon-pipeline', 'gates.log');
  fs.mkdirSync(path.dirname(gatesLog), { recursive: true });
  return { ...r, home, story, dodDir, gatesLog };
}
const SMOKE = path.join(SCRIPTS, 'smoke-run.sh');
const humoReal = (R, extraEnv = {}) => spawnSync('bash', [SMOKE, R.dodDir, R.story, '--acs', '1', '--pass-if', 'sale 0', '--', 'true'], {
  encoding: 'utf8', cwd: R.repo, env: { ...process.env, HOME: R.home, USERPROFILE: R.home, TYCON_HOME: '', CLAUDE_CODE_SESSION_ID: 's-humo', ...extraEnv },
});
const renglones = (R) => fs.readFileSync(path.join(R.dodDir, '9.8-smoke-ledger.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

test('T8 Smoke_RowCarriesProvenance @story-8.161 @ac-7 — el renglón del humo trae su procedencia', () => {
  const R = repoConHistoria();
  const r = humoReal(R);
  assert.strictEqual(r.status, 0, r.stderr);
  const [e] = renglones(R);
  for (const k of ['run', 'tree', 'commit', 'acs', 'cmd', 'exit', 'ts', 'env', 'by']) assert.ok(k in e, `falta ${k}: ${JSON.stringify(e)}`);
  assert.match(e.tree, /^[0-9a-f]{40}$/);
  assert.match(e.commit, /^[0-9a-f]{40}$/);
  assert.deepStrictEqual(Object.keys(e.env).sort(), ['node', 'os', 'tool']);
  assert.strictEqual(e.env.tool, 'claude-code');
  assert.strictEqual(e.by.session, 's-humo');
  // el sello también va al espejo
  assert.ok(fs.readFileSync(R.gatesLog, 'utf8').includes(`"tree":"${e.tree}"`));
});

test('T9 TestGate_ResultCarriesProvenance @story-8.161 @ac-8 — el resultado del portón de pruebas trae su procedencia', () => {
  const R = repoConHistoria();
  const resultados = tmp('ft-resultados-');
  const out = path.join(tmp('ft-out-'), 'tests-result.json');
  const tg = require(path.join(SCRIPTS, 'lib', 'test-gate-report.js'));
  const antes = process.env.CLAUDE_CODE_SESSION_ID;
  process.env.CLAUDE_CODE_SESSION_ID = 's-portón';
  try {
    tg.informe(['node', R.repo, R.repo, resultados, out, '0', '', '', new Date().toISOString()]);
  } finally {
    if (antes === undefined) delete process.env.CLAUDE_CODE_SESSION_ID; else process.env.CLAUDE_CODE_SESSION_ID = antes;
  }
  const res = JSON.parse(fs.readFileSync(out, 'utf8'));
  for (const k of ['run', 'tree', 'commit', 'cmd', 'exit', 'ts', 'env', 'by']) assert.ok(k in res, `falta ${k}`);
  assert.match(res.tree, /^[0-9a-f]{40}$/);
  assert.strictEqual(res.by.session, 's-portón');
});

test('T10 Matrix_OtherTree_IsNotRun @story-8.161 @ac-9 — un humo de otra versión de lo declarado no cuenta', () => {
  const R = repoConHistoria();
  const rm = require(path.join(SCRIPTS, 'runtime-matrix.js'));
  const h1 = ft().seal(R.repo).tree;
  LEDGER.append({ dodDir: R.dodDir, gatesLog: R.gatesLog, story: '9.8', acs: [1], sello: { tree: h1 } });
  const matriz = () => rm.compute({ storyPath: R.story, gatesLogPath: R.gatesLog });
  // con lo declarado igual, cuenta
  assert.strictEqual(matriz().perAc[1].verdict, 'RUNTIME');
  // un archivo no declarado distinto: sigue contando
  fs.writeFileSync(path.join(R.repo, 'src', 'z.js'), 'module.exports = 27;\n');
  assert.strictEqual(matriz().perAc[1].verdict, 'RUNTIME', 'un cambio en un archivo no declarado no lo vence');
  // el declarado distinto: sin correr, con la nota
  fs.writeFileSync(path.join(R.repo, 'src', 'a.js'), 'module.exports = 2;\n');
  let m = matriz();
  assert.strictEqual(m.perAc[1].verdict, 'NOT-RUN');
  assert.ok(m.warnings.some((w) => w.includes(`otra versión de lo declarado (${h1.slice(0, 12)})`)), m.warnings.join('\n'));
  // un humo de la versión actual: corrido
  const h2 = ft().seal(R.repo).tree;
  // stable-data: un segundo después, para no compartir la hora con el anterior
  LEDGER.append({ dodDir: R.dodDir, gatesLog: R.gatesLog, story: '9.8', acs: [1], sello: { tree: h2 }, ts: new Date(Date.now() + 1000).toISOString().replace(/\.\d+Z$/, 'Z') });
  m = matriz();
  assert.strictEqual(m.perAc[1].verdict, 'RUNTIME', m.warnings.join('\n'));
});

// negar escribir en una carpeta depende de los permisos: donde no frenan, la prueba se saltea con su motivo
test('T14 Smoke_TreeFails_NotCountedAsCurrent @story-8.161 @ac-13 — sin poder sellar, el humo no cuenta como de la versión actual', { skip: !NA.frenan() && NA.SIN_FRENO }, () => {
  const R = repoConHistoria();
  // un archivo cambiado y la base de objetos sin permiso: git no puede escribir el árbol
  fs.writeFileSync(path.join(R.repo, 'src', 'a.js'), 'module.exports = 3;\n');
  const objetos = path.join(R.repo, '.git', 'objects');
  // en Mac y Linux, toda la base sin escritura (las subcarpetas de objetos también: el ayudante niega sólo la carpeta
  // que se le da); en Windows la niega la lista de permisos (lo de adentro hereda el no borrar, y git no puede mover un
  // objeto nuevo a su lugar)
  const enWindows = process.platform === 'win32';
  if (enWindows) NA.sinEscritura(objetos); else execFileSync('chmod', ['-R', 'a-w', objetos]);
  let r;
  try { r = humoReal(R); } finally { if (enWindows) NA.devolver(objetos); else execFileSync('chmod', ['-R', 'u+w', objetos]); }
  assert.strictEqual(r.status, 0, r.stderr);
  const [e] = renglones(R);
  assert.strictEqual(e.tree, null);
  assert.ok(e.tree_error, JSON.stringify(e));
  const m = require(path.join(SCRIPTS, 'runtime-matrix.js')).compute({ storyPath: R.story, gatesLogPath: R.gatesLog });
  assert.strictEqual(m.perAc[1].verdict, 'NOT-RUN', m.warnings.join('\n'));
});

test('T15b Regression_OldLedgersAndCleanup @story-8.161 @ac-15 — (parte B) un renglón viejo, sin los campos nuevos, se lee como antes', () => {
  const R = repoConHistoria();
  // el código, viejo: la evidencia de ahora es posterior
  // stable-data: una hora antes, para que la regla de la fecha decida como antes
  const viejo = new Date(Date.now() - 60 * 60 * 1000);
  fs.utimesSync(path.join(R.repo, 'src', 'a.js'), viejo, viejo);
  LEDGER.append({ dodDir: R.dodDir, gatesLog: R.gatesLog, story: '9.8', acs: [1] });
  const m = require(path.join(SCRIPTS, 'runtime-matrix.js')).compute({ storyPath: R.story, gatesLogPath: R.gatesLog });
  assert.strictEqual(m.perAc[1].verdict, 'RUNTIME', m.warnings.join('\n'));
});

test('T15 Regression_OldLedgersAndCleanup @story-8.161 @ac-14 — (parte A) las copias se borran, también las de una corrida cerrada', () => {
  const r = repoDeJuguete('codigo', { 'src/a.js': '1\n' });
  const s = ft().seal(r.repo);
  const estado = tmp('ft-estado-');
  for (const sid of ['s-abierta', 's-cerrada', 's-propia']) ft().freeze(r.repo, s.tree, ft().copyDir(estado, sid, 'iter1', r.repo));
  // la propia se borra al cerrar la corrida, aunque sea de sólo lectura
  ft().remove(estado, 's-propia');
  assert.ok(!fs.existsSync(path.join(estado, 'frozen', 's-propia')));
  // la próxima vuelta barre las de las corridas que ya no están abiertas
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.writeFileSync(path.join(estado, 'active', 's-abierta.json'), JSON.stringify({ storyId: '1' }));
  const barridas = ft().sweep(estado);
  assert.deepStrictEqual(barridas, ['s-cerrada']);
  assert.ok(fs.existsSync(path.join(estado, 'frozen', 's-abierta')));
  assert.ok(!fs.existsSync(path.join(estado, 'frozen', 's-cerrada')));
});

// El barrido de las copias de las corridas cerradas (`barrerCorridasCerradas`, que corren el cierre y hunter-lab.js new)
// 🔴 Falla con: las copias de una corrida podada o cortada quedando para siempre (8,4 GB en una máquina, una semana
// después), o un barrido que se lleva las de una sesión en uso: la que adoptó la ejecución abierta lee las vueltas de la
// anterior, una sesión viva o una podada hace poco la puede rearmar. Sin saber cuáles están en uso, no borra nada.
test('Barrido_CopiasDeCorridasCerradas — se borran las de sesiones sin uso; las de una ejecución abierta, viva o podada hace poco (con su cadena) quedan', () => {
  const home = tmp('ft-barrido-');
  const estado = path.join(home, 'estado');
  const poner = (rel, texto = null) => {
    const p = path.join(estado, rel);
    fs.mkdirSync(texto === null ? p : path.dirname(p), { recursive: true });
    if (texto !== null) fs.writeFileSync(p, texto);
  };
  poner(path.join('active', 's-abierta.json'), JSON.stringify({ sessionId: 's-abierta', lastTouch: new Date().toISOString(), sesionesAnteriores: ['s-adoptada'] }));
  // la podada hace poco adoptó otra: rearmada, vuelve a leer lo que congeló ésa (hallazgo del pase)
  poner(path.join('pruned', 's-podada.json'), JSON.stringify({ adoptedFrom: 's-de-la-podada' }));
  const copias = ['frozen/s-abierta', 'frozen/s-adoptada', 'frozen/s-podada', 'frozen/s-de-la-podada', 'frozen/s-viva', 'compare-previous/s-abierta',
    'green-full/s-abierta-0123456789ab', 'green-full/sesion-0123456789ab'];
  const cerradas = ['frozen/s-cerrada', 'compare-previous/s-cerrada', 'green-full/s-cerrada-0123456789ab', 'red-full/s-cerrada-0123456789ab'];
  for (const c of [...copias, ...cerradas]) poner(path.join(c, 'algo.txt'), 'x\n');
  // la cadena de sesiones de una ejecución, como la pasan el cierre y hunter-lab.js
  const sesionesDe = require(path.join(SCRIPTS, 'lib', 'advisor-round.js')).sesionesDeLaEjecucion;
  const barrerComparados = require(path.join(SCRIPTS, 'lib', 'compare-previous.js')).barrer;
  // sin la cadena, o sin las sesiones vivas (la casa de la prueba no tiene la carpeta de Claude Code), no se sabe cuáles
  // están en uso: no borra ninguna y dice por qué
  assert.deepStrictEqual(ft().barrerCorridasCerradas(estado, { home }).motivo, 'no sé leer la cadena de sesiones de una ejecución');
  const sinSaber = ft().barrerCorridasCerradas(estado, { home, sesionesDe });
  assert.deepStrictEqual(sinSaber, { barridas: [], motivo: 'no pude leer las sesiones vivas', fallas: [] });
  for (const c of [...copias, ...cerradas]) assert.ok(fs.existsSync(path.join(estado, c)), c);
  // con ellas: la viva, con el proceso de la prueba
  fs.mkdirSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'sessions', '1.json'), JSON.stringify({ pid: process.pid, sessionId: 's-viva' }));
  const r = ft().barrerCorridasCerradas(estado, { home, sesionesDe, barrerComparados });
  assert.deepStrictEqual(r, { barridas: ['s-cerrada'], motivo: null, fallas: [] });
  for (const c of copias) assert.ok(fs.existsSync(path.join(estado, c)), `${c} está en uso y quedó borrada`);
  for (const c of cerradas) assert.ok(!fs.existsSync(path.join(estado, c)), `${c} es de una corrida cerrada y quedó`);
  // lo que no se deja borrar o mirar se dice en `fallas`, no se calla (fuera de Windows y sin ser el administrador, que
  // no respetan los permisos de una carpeta)
  if (process.platform !== 'win32' && !(typeof process.getuid === 'function' && process.getuid() === 0)) {
    poner(path.join('red-full', 's-otra-0123456789ab', 'algo.txt'), 'x\n');
    poner(path.join('compare-previous', 's-otra', 'algo.txt'), 'x\n');
    fs.chmodSync(path.join(estado, 'red-full'), 0o555);
    fs.chmodSync(path.join(estado, 'compare-previous'), 0o555);
    fs.chmodSync(path.join(estado, 'green-full'), 0o000);
    try {
      const f = ft().barrerCorridasCerradas(estado, { home, sesionesDe, barrerComparados });
      assert.deepStrictEqual(f.barridas, []);
      assert.deepStrictEqual(f.fallas.map((x) => x.split(':')[0]).sort(), ['compare-previous/s-otra', 'green-full', 'red-full/s-otra-0123456789ab']);
      assert.ok(fs.existsSync(path.join(estado, 'red-full', 's-otra-0123456789ab')));
    } finally { for (const d of ['red-full', 'compare-previous', 'green-full']) fs.chmodSync(path.join(estado, d), 0o755); }
  }
  // sin copias no mira nada: ni las sesiones vivas
  fs.rmSync(path.join(home, '.claude', 'sessions'), { recursive: true });
  const vacio = tmp('ft-barrido-vacio-');
  assert.deepStrictEqual(ft().barrerCorridasCerradas(vacio, { home }), { barridas: [], motivo: null, fallas: [] });
});

// ── El papeleo que escribe el cierre ─────────────────────────────────────────────────────────────────────────────────
// Sin esto, una historia frenaba sólo por su sección de seguimientos, u otra por esa sección más su renglón de
// sprint-status, y cada una pedía una vuelta de revisores sin nada que revisar.
// La sección que escribe `pipeline.js write-followups` en «Hallazgos», con la forma de `renderFollowupItem`.
const SEGUIMIENTOS = ['', '', '## Review Follow-ups (Advisors)', '',
  '<!-- tycon-pipeline: generado por el paso de hallazgos. Cada item = finding advisor no resuelto (CRITICAL waived o WARNING). -->', '',
  '- [x] **[WARNING]** SILENT-W2 — `src/a.js:3` — un aviso que no se veía <!-- fkey:SILENT-W2|src/a.js -->',
  '- [ ] **[WARNING]** VAL-W15 — `specs/story-9.9-sello.md` — papeleo al día <!-- fkey:VAL-W15|specs/story-9.9-sello.md -->', ''].join('\n');
const SPRINT = ['# generated: 2026-01-01', '# STATUS DEFINITIONS: backlog | done', '', 'development_status:', '', 'epic-9: in-progress',
  '9-8-otra: done   # 2026-01-01: cerrada', '9-9-sello: ready-for-dev   # 2026-01-01: escrita', '9-90-otra: backlog', ''].join('\n');
const SPRINT_REL = path.join('specs', 'sprint-status.yaml');

test('T24 PrepareCommit_ReviewFollowupsSection_IsPaperwork @story-8.263 @ac-21 — la sección de seguimientos que escribe «Hallazgos» es papeleo', () => {
  const C = corrida('s-ft24');
  const { json } = C.vuelta();
  const deLaHistoria = json.frozen.find((f) => f.repo === C.historias.repo);
  const rel = path.relative(C.historias.repo, C.story).split(path.sep).join('/');
  // «Hallazgos» agrega la sección al final de la historia, además del papeleo de siempre
  fs.writeFileSync(C.story, reemplazarTexto(fs.readFileSync(C.story, 'utf8'), '- [ ] Task 1', '- [x] Task 1') + SEGUIMIENTOS);
  let d = ft().changed(C.historias.repo, deLaHistoria.tree, ft().seal(C.historias.repo).tree, { storyRel: rel });
  assert.deepStrictEqual([d.files, d.papeleo], [[], [rel]]);
  let r = prepararCommit(C);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  assert.match(salida(r), new RegExp(`lo que se guarda es lo revisado[^\\n]*papeleo cambiado después[^\\n]*story-9\\.9-sello\\.md`), salida(r));
  // tildar un seguimiento después también es papeleo
  fs.writeFileSync(C.story, reemplazarTexto(fs.readFileSync(C.story, 'utf8'), '- [ ] **[WARNING]** VAL-W15', '- [x] **[WARNING]** VAL-W15'));
  r = prepararCommit(C);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  // la sección llega hasta el próximo título de nivel 2: lo que sigue vuelve a contar
  fs.writeFileSync(C.story, `${fs.readFileSync(C.story, 'utf8')}\n## Notas\n\nun criterio nuevo escondido\n`);
  d = ft().changed(C.historias.repo, deLaHistoria.tree, ft().seal(C.historias.repo).tree, { storyRel: rel });
  assert.deepStrictEqual(d.files, [rel]);
  r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), MISMATCH);
});

// Caso (T-858): T24 arma la sección a mano sobre una historia que termina en Change Log. El escritor real agrega un
// renglón en blanco antes del título, pasa CRLF a LF y cortaba la sección sólo en un título `## `: después de Dev Notes,
// en una historia con CRLF o con un título `# ` después, la historia entera contaba como cambio.
// 🔴 Falla con: `files` con la historia después de write-followups, o un criterio cambiado en la misma pasada que no cuenta.
test('T24b PrepareCommit_RealWriteFollowups_IsPaperwork (T-858) — después de Dev Notes, con CRLF y con un título # que sigue', () => {
  const { writeFollowups } = require(path.join(SCRIPTS, 'lib', 'pipeline-findings.js'));
  const base = ['---', 'story: "9.9"', 'status: in-progress', '---', '# Historia 9.9', '', '## Acceptance Criteria', '', '1. algo',
    '', '## Dev Notes', '', 'notas', ''];
  // la sección ya escrita por una vuelta anterior, con un título de nivel 1 después
  const conSeccionYAnexo = [...base, '## Review Follow-ups (Advisors)', '',
    '- [ ] **[WARNING]** X-W1 — `src/a.js:1` — viejo <!-- fkey:X-W1|src/a.js -->', '', '# Anexo', '', 'texto del anexo', ''];
  // una sección con un bloque de código pegado a mano, con un renglón `# …` adentro: no es un título
  const conBloque = [...base, '## Review Follow-ups (Advisors)', '',
    '- [ ] **[WARNING]** X-W1 — `src/a.js:1` — viejo <!-- fkey:X-W1|src/a.js -->', '', '```bash', '# instalar', 'npm i', '```', ''];
  // código en línea con tres comillas invertidas (abre y cierra en el mismo renglón), y una sección después (pase del P8)
  const conCodigoEnLinea = [...base, '## Review Follow-ups (Advisors)', '',
    '- [ ] **[WARNING]** X-W1 — `src/a.js:1` — viejo <!-- fkey:X-W1|src/a.js -->', '```x```', '', '## Otra', '', 'texto de otra', ''];
  const variantes = [['lf', base.join('\n')], ['crlf', base.join('\r\n')], ['h1-despues', conSeccionYAnexo.join('\n')],
    ['doble-blanco', `${base.join('\n')}\n\n`], ['bloque', conBloque.join('\n')], ['codigo-en-linea', conCodigoEnLinea.join('\n')],
    // un bloque abierto a mano en la sección que no cierra, con el Change Log después (tercer pase del P8)
    ['bloque-sin-cerrar', [...base, '## Review Follow-ups (Advisors)', '',
      '- [ ] **[WARNING]** X-W1 — `src/a.js:1` — viejo <!-- fkey:X-W1|src/a.js -->', '```', '', '## Change Log', '', '- una entrada', ''].join('\n')]];
  for (const [nombre, texto] of variantes) {
    const R = repoDeJuguete(`wf-${nombre}`, { 'specs/story-9.9-x.md': texto, 'src/a.js': 'module.exports = 1;\n' });
    const story = path.join(R.repo, 'specs', 'story-9.9-x.md');
    const findings = path.join(tmp('wf-findings-'), 'f.json');
    fs.writeFileSync(findings, JSON.stringify([{ severity: 'WARNING', ruleId: 'SILENT-W2', file: 'src/a.js', line: 1, summary: 'un aviso' }]));
    const antes = ft().seal(R.repo).tree;
    const w = writeFollowups({ story, findings });
    assert.strictEqual(w.wrote, true, JSON.stringify(w));
    let d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel: 'specs/story-9.9-x.md' });
    assert.deepStrictEqual([d.files, d.papeleo], [[], ['specs/story-9.9-x.md']], `${nombre}: ${JSON.stringify(d)}`);
    // una segunda pasada (la vuelta siguiente) tampoco cuenta, ni se come lo que sigue a la sección
    fs.writeFileSync(findings, JSON.stringify([{ severity: 'WARNING', ruleId: 'SILENT-W3', file: 'src/a.js', line: 2, summary: 'otro' }]));
    writeFollowups({ story, findings });
    d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel: 'specs/story-9.9-x.md' });
    assert.deepStrictEqual(d.files, [], `${nombre} (2.ª pasada): ${JSON.stringify(d)}`);
    if (nombre === 'h1-despues') assert.match(fs.readFileSync(story, 'utf8'), /# Anexo\n\ntexto del anexo/);
    if (nombre === 'crlf') assert.doesNotMatch(fs.readFileSync(story, 'utf8').replace(/\r\n/g, ''), /\n/, 'conserva el fin de renglón');
    if (nombre === 'lf' || nombre === 'doble-blanco') assert.match(fs.readFileSync(story, 'utf8'), /notas\n\n## Review Follow-ups/, `${nombre}: un solo blanco antes del título`);
    if (nombre === 'bloque') assert.doesNotMatch(fs.readFileSync(story, 'utf8'), /^# instalar$/m, 'el bloque es de la sección y se reescribe con ella');
    if (nombre === 'codigo-en-linea') assert.match(fs.readFileSync(story, 'utf8'), /## Otra\n\ntexto de otra/, 'la sección que sigue no se borra');
    if (nombre === 'bloque-sin-cerrar') assert.match(fs.readFileSync(story, 'utf8'), /## Change Log\n\n- una entrada/, 'un bloque que no cierra no se lleva lo que sigue');
    // un criterio cambiado en la misma pasada sigue contando
    fs.writeFileSync(story, fs.readFileSync(story, 'utf8').replace('1. algo', '1. algo distinto'));
    d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel: 'specs/story-9.9-x.md' });
    assert.deepStrictEqual(d.files, ['specs/story-9.9-x.md'], nombre);
  }
});

// Caso (pase del P8, hallazgo confirmado): sacar los blancos al ENTRAR a una sección de papeleo se llevaba el que separa
// la sección anterior de la siguiente cuando el papeleo se agrega en el medio de la historia (un Change Log antes de
// Dev Notes): la historia contaba como cambio.
// 🔴 Falla con: la historia con un Change Log agregado en el medio distinta de la de antes, o un blanco quitado de un
// criterio que deja de contar como texto del criterio.
// Caso (T-903): la cerca de un bloque se cierra sólo con otra del mismo tipo y por lo menos del mismo largo (regla de
// Markdown). Un bloque de cuatro comillas con un ``` adentro, y un `## Change Log` también adentro, se tomaba como
// cerrado antes del título: el título abría una sección de papeleo y el criterio que sigue al bloque dejaba de contar.
// 🔴 Falla con: un criterio cambiado después de un bloque anidado que no cuenta como cambio; o una sección de
// seguimientos que, reescrita, se lleva lo que sigue a un bloque así.
test('StoryPaperwork_BloqueAnidado_ElCriterioQueSigueCuenta (T-903)', () => {
  const B3 = '`'.repeat(3);
  const B4 = '`'.repeat(4);
  for (const [nombre, abre, adentro, cierra] of [['comillas', `${B4}md`, B3, B4], ['tildes', '~~~~', '~~~', '~~~~'], ['mezcla', B3, '~~~', B3]]) {
    const antes = ['---', 'story: "9.9"', '---', '# h', '', '## Acceptance Criteria', '', abre, adentro, '## Change Log', adentro, cierra,
      '1. algo', '', '## Dev Notes', '', 'notas', ''].join('\n');
    assert.notStrictEqual(ft().sinPapeleoDeLaHistoria(antes.replace('1. algo', '1. algo distinto')), ft().sinPapeleoDeLaHistoria(antes), nombre);
  }
  // un bloque que nunca cierra no esconde lo que sigue: ni un criterio después de un Change Log con un bloque roto, ni el
  // papeleo después de un ejemplo anidado del mismo largo en Dev Notes (revisión de Fable)
  const roto = ['---', 'story: "9.9"', '---', '# h', '', '## Change Log', '', '- ejemplo:', `${B3}md`, `${B3}js`, 'x', B3, B3,
    '## Acceptance Criteria', '', '1. algo', ''].join('\n');
  assert.notStrictEqual(ft().sinPapeleoDeLaHistoria(roto.replace('1. algo', '1. algo distinto')), ft().sinPapeleoDeLaHistoria(roto), 'bloque roto en el Change Log');
  const enNotas = ['---', 'story: "9.9"', '---', '# h', '', '## Dev Notes', '', `${B3}md`, `${B3}js`, 'x', B3, B3, '', '## Change Log', '', '- una', ''].join('\n');
  assert.strictEqual(ft().sinPapeleoDeLaHistoria(`${enNotas}- otra\n`), ft().sinPapeleoDeLaHistoria(enNotas), 'el Change Log después de un ejemplo anidado sigue siendo papeleo');
  // el escritor de seguimientos corta igual: con un bloque anidado en la sección, lo que sigue al bloque no es de ella
  const { parseFollowupsSection } = require(path.join(SCRIPTS, 'lib', 'pipeline-findings.js'));
  const texto = ['# h', '', '## Review Follow-ups (Advisors)', '', `${B4}md`, B3, '## no es un título', B3, B4, '', '## Change Log', '', '- entrada', ''].join('\n');
  const sec = parseFollowupsSection(texto);
  assert.strictEqual(texto.split('\n')[sec.end], '## Change Log', JSON.stringify(sec));
});

test('StoryPaperwork_SeccionAgregadaEnElMedio_EsPapeleo (pase del P8)', () => {
  const antes = ['---', 'story: "9.9"', '---', '# h', '', '## Acceptance Criteria', '', '1. algo', '', '## Dev Notes', '', 'notas', ''].join('\n');
  for (const seccion of ['## Change Log', '## Review Follow-ups (Advisors)']) {
    const despues = antes.replace('## Dev Notes', `${seccion}\n\n- un renglón de papeleo\n\n## Dev Notes`);
    assert.strictEqual(ft().sinPapeleoDeLaHistoria(despues), ft().sinPapeleoDeLaHistoria(antes), seccion);
  }
  assert.notStrictEqual(ft().sinPapeleoDeLaHistoria(antes.replace('1. algo', '1. algo\n2. otro')), ft().sinPapeleoDeLaHistoria(antes));
  // un bloque con una cerca de seis comillas, con un `## Change Log` adentro, no es una sección: el criterio que sigue cuenta
  const conBloque = antes.replace('## Acceptance Criteria\n\n1. algo', '## Acceptance Criteria\n\n``````\n## Change Log\n``````\n1. algo');
  assert.notStrictEqual(ft().sinPapeleoDeLaHistoria(conBloque.replace('1. algo', '1. algo distinto')), ft().sinPapeleoDeLaHistoria(conBloque));
});

test('T25 PrepareCommit_SprintStatusOwnRow_IsPaperwork @story-8.263 @ac-22 — el renglón de la historia en sprint-status.yaml es papeleo, también si se agrega', () => {
  // el estado y el comentario del propio renglón
  const C = corrida('s-ft25', { masHistorias: { [SPRINT_REL]: SPRINT } });
  const { json } = C.vuelta();
  const sello = json.frozen.find((f) => f.repo === C.historias.repo).tree;
  const rel = path.relative(C.historias.repo, C.story).split(path.sep).join('/');
  const sprint = path.join(C.historias.repo, SPRINT_REL);
  fs.writeFileSync(sprint, SPRINT.replace('9-9-sello: ready-for-dev   # 2026-01-01: escrita', '9-9-sello: review   # 2026-01-02: implementada, 1 vuelta'));
  let d = ft().changed(C.historias.repo, sello, ft().seal(C.historias.repo).tree, { storyRel: rel });
  assert.deepStrictEqual([d.files, d.papeleo], [[], ['specs/sprint-status.yaml']]);
  let r = prepararCommit(C);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  assert.match(salida(r), /papeleo cambiado después[^\n]*sprint-status\.yaml/, salida(r));
  // el renglón que no estaba y se agrega
  const sinRenglon = SPRINT.replace('9-9-sello: ready-for-dev   # 2026-01-01: escrita\n', '');
  const C2 = corrida('s-ft25b', { masHistorias: { [SPRINT_REL]: sinRenglon } });
  const sello2 = C2.vuelta().json.frozen.find((f) => f.repo === C2.historias.repo).tree;
  fs.writeFileSync(path.join(C2.historias.repo, SPRINT_REL), SPRINT);
  d = ft().changed(C2.historias.repo, sello2, ft().seal(C2.historias.repo).tree, { storyRel: rel });
  assert.deepStrictEqual(d.files, []);
  r = prepararCommit(C2);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
});

test('PrepareCommit_SubStoryRow_StillBlocks @story-8.263 @ac-23 — el renglón de una sub-historia empieza igual y no es el propio', () => {
  const conSub = SPRINT.replace('9-90-otra: backlog', '9-9-1-sub-historia: backlog\n9-90-otra: backlog');
  const C = corrida('s-ft26s', { masHistorias: { [SPRINT_REL]: conSub } });
  C.vuelta();
  fs.writeFileSync(path.join(C.historias.repo, SPRINT_REL), conSub.replace('9-9-1-sub-historia: backlog', '9-9-1-sub-historia: done'));
  const r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), MISMATCH);
  assert.ok(salida(r).includes('specs/sprint-status.yaml'), salida(r));
});

test('T26 PrepareCommit_OtherRowsOrSections_StillBlock @story-8.263 @ac-23 — otro renglón, otra carpeta u otra sección siguen frenando', () => {
  const C = corrida('s-ft26', { masHistorias: { [SPRINT_REL]: SPRINT, 'otra/sprint-status.yaml': SPRINT } });
  C.vuelta();
  const sprint = path.join(C.historias.repo, SPRINT_REL);
  const otra = path.join(C.historias.repo, 'otra', 'sprint-status.yaml');
  const historiaBase = fs.readFileSync(C.story, 'utf8');
  const conDevNotes = historiaBase.replace('## Tasks / Subtasks', '## Dev Notes\n\nnada\n\n## Tasks / Subtasks');
  const casos = [
    ['el renglón de otra historia con el mismo comienzo', () => fs.writeFileSync(sprint, SPRINT.replace('9-90-otra: backlog', '9-90-otra: done')), 'specs/sprint-status.yaml'],
    ['la épica', () => fs.writeFileSync(sprint, SPRINT.replace('epic-9: in-progress', 'epic-9: done')), 'specs/sprint-status.yaml'],
    ['un comentario suelto', () => fs.writeFileSync(sprint, SPRINT.replace('epic-9: in-progress', '# nota suelta\nepic-9: in-progress')), 'specs/sprint-status.yaml'],
    ['la cabecera', () => fs.writeFileSync(sprint, SPRINT.replace('# generated: 2026-01-01', '# generated: 2026-01-02')), 'specs/sprint-status.yaml'],
    ['el renglón propio en un sprint-status de otra carpeta', () => fs.writeFileSync(otra, SPRINT.replace('9-9-sello: ready-for-dev', '9-9-sello: review')), 'otra/sprint-status.yaml'],
    ['los seguimientos de BMAD', () => fs.writeFileSync(C.story, historiaBase + SEGUIMIENTOS.replace('(Advisors)', '(AI)')), 'story-9.9-sello.md'],
    ['un título con texto de más', () => fs.writeFileSync(C.story, historiaBase + SEGUIMIENTOS.replace('(Advisors)', '(Advisors) extra')), 'story-9.9-sello.md'],
    ['un ### dentro de otra sección', () => fs.writeFileSync(C.story, conDevNotes.replace('nada\n', `nada\n\n### Review Follow-ups (Advisors)\n\n- [ ] algo\n`)), 'story-9.9-sello.md'],
  ];
  for (const [nombre, cambiar, archivo] of casos) {
    fs.writeFileSync(sprint, SPRINT);
    fs.writeFileSync(otra, SPRINT);
    fs.writeFileSync(C.story, historiaBase);
    cambiar();
    const r = prepararCommit(C);
    assert.strictEqual(r.status, 2, `${nombre}: ${salida(r)}`);
    assert.match(salida(r), MISMATCH, nombre);
    assert.ok(salida(r).includes(archivo), `${nombre}: nombra ${archivo}`);
    assert.match(salida(r), /smart-reloop .*--iter 2/, nombre);
  }
});

test('T27 PrepareCommit_SprintStatusMissingOrStoryWithoutId_Blocks @story-8.263 @ac-24 — sin saber de qué historia es el renglón, o sin el archivo en un sello, cuenta como cambio', () => {
  const historia = (frontmatter) => ['---', ...frontmatter, 'status: in-progress', '---', '', '# Story', ''].join('\n');
  const STORY = 'specs/story-9.9-sello.md';
  const conRenglon = (estado) => SPRINT.replace('9-9-sello: ready-for-dev', `9-9-sello: ${estado}`);
  const casos = [
    ['creado después con sólo su renglón', { [STORY]: historia(['story: "9.9"']) }, () => ({ [SPRINT_REL]: '9-9-sello: review\n' })],
    ['borrado después', { [STORY]: historia(['story: "9.9"']), [SPRINT_REL]: SPRINT }, () => ({ [SPRINT_REL]: null })],
    ['la historia sin story:', { [STORY]: historia([]), [SPRINT_REL]: SPRINT }, () => ({ [SPRINT_REL]: conRenglon('review') })],
    ['la historia con story: "9.9b"', { [STORY]: historia(['story: "9.9b"']), [SPRINT_REL]: SPRINT }, () => ({ [SPRINT_REL]: conRenglon('review') })],
  ];
  for (const [nombre, inicio, despues] of casos) {
    const R = repoDeJuguete('t27', inicio);
    const a = ft().seal(R.repo).tree;
    for (const [rel, txt] of Object.entries(despues())) {
      if (txt === null) fs.rmSync(path.join(R.repo, rel));
      else { fs.mkdirSync(path.dirname(path.join(R.repo, rel)), { recursive: true }); fs.writeFileSync(path.join(R.repo, rel), txt); }
    }
    const d = ft().changed(R.repo, a, ft().seal(R.repo).tree, { storyRel: STORY });
    assert.deepStrictEqual(d.files, ['specs/sprint-status.yaml'], nombre);
  }
});

// --- lo que trae main después de la última vuelta (historia 8.272) ------------------------------------------------
// Un repo con su origin: main con dos archivos; la rama de la corrida cambia `a.js` y se sella. Después main cambia
// `otro.js` (y, según el caso, `a.js`) desde otro clon, y la rama lo trae por merge o por rebase
const enConMain = (dir) => (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
// Los tres repos (el origin, el de la corrida y el otro clon), armados una sola vez: `conMain` los copia
let conMainArmado = null;
function armarConMain() {
  const base = tmp('ft-main-armado-');
  const origen = path.join(base, 'origen.git');
  const repo = path.join(base, 'repo');
  const otro = path.join(base, 'otro');
  execFileSync('git', ['init', '-q', '--bare', '--template=', '-b', 'main', origen]);
  fs.mkdirSync(repo);
  const git = enConMain(repo);
  git('init', '-q', '--template=', '-b', 'main');
  git('remote', 'add', 'origin', origen);
  fs.writeFileSync(path.join(repo, 'a.js'), 'uno\ndos\ntres\ncuatro\ncinco\n');
  fs.writeFileSync(path.join(repo, 'otro.js'), 'otro\n');
  fs.writeFileSync(path.join(repo, 'quieto.sh'), 'echo quieto\n');
  git('add', '.');
  git('commit', '-qm', 'inicio');
  git('push', '-q', 'origin', 'main');
  git('fetch', '-q', 'origin');
  git('checkout', '-q', '-b', 'story/9.9');
  fs.writeFileSync(path.join(repo, 'a.js'), 'uno de la corrida\ndos\ntres\ncuatro\ncinco\n');
  git('commit', '-qam', 'la corrida');
  enConMain(base)('clone', '-q', '--template=', origen, otro);
  return base;
}
function conMain() {
  if (!conMainArmado) conMainArmado = armarConMain();
  const base = tmp('ft-main-');
  fs.cpSync(conMainArmado, base, { recursive: true });
  const origen = path.join(base, 'origen.git');
  const repo = path.join(base, 'repo');
  const otro = path.join(base, 'otro');
  const git = enConMain(repo);
  const o = enConMain(otro);
  // cada copia con su propio origin; el `fetch` deja también su dirección en FETCH_HEAD
  git('remote', 'set-url', 'origin', origen);
  o('remote', 'set-url', 'origin', origen);
  git('fetch', '-q', 'origin');
  const avanzarMain = (cambios) => {
    for (const [rel, txt] of Object.entries(cambios)) fs.writeFileSync(path.join(otro, rel), txt);
    o('commit', '-qam', 'otro pedido');
    o('push', '-q', 'origin', 'main');
    git('fetch', '-q', 'origin');
  };
  return { repo, git, avanzarMain };
}

test('T8 Seal_MainBroughtFileRunDidNotTouch_IsPaperwork @story-8.272 @ac-9 — lo que trae main en un archivo que la corrida no tocó es papeleo', () => {
  for (const como of ['merge', 'rebase']) {
    const R = conMain();
    const v = ft().sealAndFreeze({ stateDir: tmp('ft-main-estado-'), sid: 's-main', etiqueta: 'rev-iter1', repos: [R.repo] });
    assert.ok(!v.error, v.error);
    const antes = v.repos[0];
    assert.match(String(antes.mainBase), /^[0-9a-f]{40}$/, `${como}: el sello anota el punto en común con main`);
    R.avanzarMain({ 'otro.js': 'otro cambiado por main\n' });
    if (como === 'merge') R.git('merge', '-q', '--no-edit', 'origin/main');
    else R.git('rebase', '-q', 'origin/main');
    const ahora = ft().puntoComunConMain(R.repo);
    assert.ok(ahora.sha, ahora.error);
    let d = ft().changed(R.repo, antes.tree, ft().seal(R.repo).tree, { mainAntes: antes.mainBase, mainAhora: ahora.sha });
    assert.deepStrictEqual([d.files, d.deMain], [[], ['otro.js']], como);
    // main vuelve a cambiar el archivo y la rama no lo trae: el punto en común no cambia, sigue siendo papeleo
    R.avanzarMain({ 'otro.js': 'otro cambiado otra vez\n' });
    const otraVez = ft().puntoComunConMain(R.repo);
    assert.strictEqual(otraVez.sha, ahora.sha, como);
    d = ft().changed(R.repo, antes.tree, ft().seal(R.repo).tree, { mainAntes: antes.mainBase, mainAhora: otraVez.sha });
    assert.deepStrictEqual([d.files, d.deMain], [[], ['otro.js']], como);
  }
});

test('T9 Seal_RunFileAlsoChangedByMain_Counts @story-8.272 @ac-10 @ac-26 — un archivo de la corrida que main también cambió cuenta; si fue una fusión limpia, se nombra como tal', () => {
  const R = conMain();
  const antes = ft().seal(R.repo).tree;
  const mainAntes = ft().puntoComunConMain(R.repo).sha;
  R.avanzarMain({ 'a.js': 'uno\ndos\ntres\ncuatro\ncinco de main\n', 'otro.js': 'otro de main\n' });
  R.git('merge', '-q', '--no-edit', 'origin/main');
  const d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes, mainAhora: ft().puntoComunConMain(R.repo).sha });
  // sigue contando (lo que trajo la mezcla se revisa); por ser lo revisado más una fusión limpia, también va a mezclaLimpia
  assert.deepStrictEqual(d.files, ['a.js']);
  assert.deepStrictEqual(d.deMain, ['otro.js']);
  assert.deepStrictEqual(d.mezclaLimpia || [], ['a.js']);
  // un cambio de la corrida después de la vuelta sigue frenando
  fs.writeFileSync(path.join(R.repo, 'a.js'), 'uno otra vez\n');
  const d2 = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes, mainAhora: ft().puntoComunConMain(R.repo).sha });
  assert.ok(d2.files.includes('a.js'));
});

// 🔴 Falla con: una fusión limpia de main en un archivo que la rama también cambió no se distingue de un cambio propio, y
// pasado el tope pide una vuelta con firma. Sigue contando (lo que trae main se revisa), pero se nombra en `mezclaLimpia` con la misma regla que la
// constancia de controles (refresh-after-main.js): lo de ahora es lo que da `git merge-file` de lo revisado sobre main,
// sin choques. Lo escrito a mano al resolver un choque, o un cambio propio después de la vuelta, no va a `mezclaLimpia`.
test('T9d Seal_CleanMergeOfMainOverReviewed_IsNamed — lo revisado más una fusión limpia de main se nombra aparte', () => {
  // fusión limpia: la corrida cambió la línea 1, main la 5
  let R = conMain();
  let antes = ft().seal(R.repo).tree;
  let mainAntes = ft().puntoComunConMain(R.repo).sha;
  R.avanzarMain({ 'a.js': 'uno\ndos\ntres\ncuatro\ncinco de main\n' });
  R.git('merge', '-q', '--no-edit', 'origin/main');
  let d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes, mainAhora: ft().puntoComunConMain(R.repo).sha });
  assert.deepStrictEqual([d.files, d.mezclaLimpia, d.deMain], [['a.js'], ['a.js'], []], 'fusión limpia');
  // lo mismo por rebase
  R = conMain();
  antes = ft().seal(R.repo).tree;
  mainAntes = ft().puntoComunConMain(R.repo).sha;
  R.avanzarMain({ 'a.js': 'uno\ndos\ntres\ncuatro\ncinco de main\n' });
  R.git('rebase', '-q', 'origin/main');
  d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes, mainAhora: ft().puntoComunConMain(R.repo).sha });
  assert.deepStrictEqual([d.files, d.mezclaLimpia || []], [['a.js'], ['a.js']], 'rebase limpio');
  // un choque resuelto a mano: lo escrito al resolverlo no lo vio nadie, cuenta
  R = conMain();
  antes = ft().seal(R.repo).tree;
  mainAntes = ft().puntoComunConMain(R.repo).sha;
  R.avanzarMain({ 'a.js': 'uno de main\ndos\ntres\ncuatro\ncinco\n' });
  try { R.git('merge', '-q', '--no-edit', 'origin/main'); } catch (_) { /* choca: se resuelve a mano */ }
  fs.writeFileSync(path.join(R.repo, 'a.js'), 'uno resuelto a mano\ndos\ntres\ncuatro\ncinco\n');
  R.git('add', 'a.js');
  R.git('commit', '-qm', 'resuelto');
  d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes, mainAhora: ft().puntoComunConMain(R.repo).sha });
  assert.deepStrictEqual([d.files, d.mezclaLimpia || []], [['a.js'], []], 'choque resuelto a mano');
  // fusión limpia y además un cambio propio después de la vuelta: cuenta
  R = conMain();
  antes = ft().seal(R.repo).tree;
  mainAntes = ft().puntoComunConMain(R.repo).sha;
  R.avanzarMain({ 'a.js': 'uno\ndos\ntres\ncuatro\ncinco de main\n' });
  R.git('merge', '-q', '--no-edit', 'origin/main');
  fs.writeFileSync(path.join(R.repo, 'a.js'), 'uno de la corrida\ndos cambiado después\ntres\ncuatro\ncinco de main\n');
  d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes, mainAhora: ft().puntoComunConMain(R.repo).sha });
  assert.deepStrictEqual([d.files, d.mezclaLimpia || []], [['a.js'], []], 'cambio propio después de la vuelta');
  // sin traer main (el punto en común no cambió), nada es de main
  R = conMain();
  antes = ft().seal(R.repo).tree;
  mainAntes = ft().puntoComunConMain(R.repo).sha;
  fs.writeFileSync(path.join(R.repo, 'a.js'), 'uno de la corrida\ndos\ntres\ncuatro\ncinco de main\n');
  d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes, mainAhora: ft().puntoComunConMain(R.repo).sha });
  assert.deepStrictEqual([d.files, d.mezclaLimpia || []], [['a.js'], []], 'sin traer main');
});

// 🔴 Falla con: `git hash-object --stdin` de la fusión limpia sin tope; un git que no termina deja colgado al gancho
test('T9j Seal_CleanMergeHashThatNeverEnds_IsCutAndNotNamed — si git no termina de calcular la fusión, se corta y no se nombra como limpia', { skip: process.platform === 'win32' ? 'el git de mentira es un guion de sh' : false }, (t) => {
  const R = conMain();
  const antes = ft().seal(R.repo).tree;
  const mainAntes = ft().puntoComunConMain(R.repo).sha;
  R.avanzarMain({ 'a.js': 'uno\ndos\ntres\ncuatro\ncinco de main\n' });
  R.git('merge', '-q', '--no-edit', 'origin/main');
  const fakeDir = tmp('ft-git-colgado-');
  fs.writeFileSync(path.join(fakeDir, 'git'), '#!/bin/sh\nexec /bin/sleep 30\n', { mode: 0o755 });
  const cp = require('child_process');
  const original = cp.spawnSync;
  const cut = [];
  // la de la fusión va por runGit: con su tope, y acá un git que no termina y un tope corto para no esperar dos minutos
  t.mock.method(cp, 'spawnSync', (cmd, args, opts) => {
    if (cmd !== 'git' || !args.includes('hash-object')) return original(cmd, args, opts);
    assert.ok(Number.isInteger(opts.timeout) && opts.timeout > 0, 'la llamada lleva tope');
    const r = original(cmd, args, { ...opts, timeout: 500, env: { ...opts.env, PATH: fakeDir } });
    cut.push(r.error && r.error.code);
    return r;
  });
  const d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes, mainAhora: ft().puntoComunConMain(R.repo).sha });
  assert.deepStrictEqual(cut, ['ETIMEDOUT'], 'git se cortó por el tope');
  // cortado, no es una fusión limpia: cuenta como cambio y no se nombra aparte
  assert.deepStrictEqual([d.files, d.mezclaLimpia || []], [['a.js'], []]);
});

// Los revisores de una vuelta, lanzados de verdad: el renglón que escribe el gancho de cada lanzamiento en el registro
// de la sesión (la vuelta de main sólo vale sobre una vuelta vista entera, review-rounds.js rondaVistaEntera)
function lanzarLaVuelta(C, json) {
  const nombres = json.rerun || json.all || [];
  assert.ok(nombres.length, 'la vuelta trae revisores');
  const reg = path.join(C.estado(), 'advisor-runs', `${C.sid}.jsonl`);
  fs.mkdirSync(path.dirname(reg), { recursive: true });
  for (const a of nombres) fs.appendFileSync(reg, `${JSON.stringify({ ts: new Date(Date.now() + 1000).toISOString(), advisor: a })}\n`);
}

// 🔴 Falla con: «Preparar» trataba lo que trajo una mezcla limpia de main en un archivo de la rama como un cambio propio:
// pasado el tope pedía la vuelta extra con firma del dueño. Ahora pide la vuelta de main, sólo sobre esos archivos, y
// esa vuelta pasa el tope sin firma; un cambio propio después de la vuelta sigue frenando como siempre.
test('T9e PrepareCommit_CleanMainMerge_AsksMainRoundPastCapWithoutSignature — la vuelta de main no cuenta para el tope ni pide firma', () => {
  const CINCO = 'const uno = 1;\nconst dos = 2;\nconst tres = 3;\nconst cuatro = 4;\nmodule.exports = uno;\n';
  const C = corrida('s-ft9e', { antesDeArrancar: (codigo) => {
    fs.writeFileSync(path.join(codigo.repo, 'src', 'a.js'), CINCO);
    fs.mkdirSync(path.join(codigo.repo, '.tycon'), { recursive: true });
    fs.writeFileSync(path.join(codigo.repo, '.tycon', 'advisors.yaml'), 'review:\n  max_rounds: 1\n');
    codigo.git('add', '.');
    codigo.git('commit', '-qm', 'base');
    codigo.git('branch', 'main');
  } });
  const g = C.codigo.git;
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), CINCO.replace('const uno = 1;', 'const uno = 10;'));
  g('commit', '-qam', 'la corrida');
  const v1 = C.vuelta(1);
  assert.strictEqual(v1.r.status, 0, salida(v1.r));
  lanzarLaVuelta(C, v1.json);
  assert.strictEqual(C.correr('marker.js', ['snapshot-iter', '1']).status, 0);
  // main cambia otra línea del mismo archivo y la rama lo trae: mezcla limpia
  g('checkout', '-q', 'main');
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), CINCO.replace('const cuatro = 4;', 'const cuatro = 40;'));
  g('commit', '-qam', 'otro pedido');
  g('checkout', '-q', 'feat/x');
  g('merge', '-q', '--no-edit', 'main');
  const r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  assert.match(salida(r), /vuelta de main/);
  assert.match(salida(r), /No cuenta para el tope de vueltas ni pide firma/);
  assert.match(salida(r), /src\/a\.js/);
  assert.doesNotMatch(salida(r), /--extra-round/);
  // la vuelta 2 pasa el tope de 1 sin firma, sólo sobre lo que tocó la mezcla
  const v2 = C.vuelta(2);
  assert.strictEqual(v2.r.status, 0, salida(v2.r));
  assert.strictEqual(v2.json.mode, 'main-merge-round', salida(v2.r));
  assert.deepStrictEqual(v2.json.main_merge_files, ['src/a.js']);
  assert.ok((v2.json.rerun || []).length > 0, 'vuelve algún revisor');
  const log = fs.readFileSync(path.join(C.estado(), 'gates.log'), 'utf8');
  assert.match(log, /"name":"main-merge-round","status":"ok"/);
  assert.ok(!gatesDe(C).some((g) => g.name === 'extra-round' && g.iter !== VUELTA_YA_USADA), 'la vuelta de main no anota una vuelta extra');
  // un cambio propio después: sigue frenando como siempre, y pasado el tope pide la firma
  assert.strictEqual(C.correr('marker.js', ['snapshot-iter', '2']).status, 0);
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), CINCO.replace('const dos = 2;', 'const dos = 20;'));
  const r2 = prepararCommit(C);
  assert.strictEqual(r2.status, 2, salida(r2));
  assert.match(salida(r2), MISMATCH, salida(r2));
  assert.match(salida(r2), /--extra-round/, salida(r2));
});

// La vuelta de main armada: tope de vueltas `tope`, la corrida cambia la línea 1 de src/a.js, la vuelta 1 se lanza
// (foto), y `traerMain` hace que main cambie la línea 4 y la rama lo mezcle sin choques
const CINCO_9F = 'const uno = 1;\nconst dos = 2;\nconst tres = 3;\nconst cuatro = 4;\nmodule.exports = uno;\n';
function vueltaDeMainArmada(sid, tope) {
  const C = corrida(sid, { antesDeArrancar: (codigo) => {
    fs.writeFileSync(path.join(codigo.repo, 'src', 'a.js'), CINCO_9F);
    fs.mkdirSync(path.join(codigo.repo, '.tycon'), { recursive: true });
    fs.writeFileSync(path.join(codigo.repo, '.tycon', 'advisors.yaml'), `review:\n  max_rounds: ${tope}\n`);
    codigo.git('add', '.');
    codigo.git('commit', '-qm', 'base');
    codigo.git('branch', 'main');
  } });
  const g = C.codigo.git;
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), CINCO_9F.replace('const uno = 1;', 'const uno = 10;'));
  g('commit', '-qam', 'la corrida');
  const v1 = C.vuelta(1);
  assert.strictEqual(v1.r.status, 0, salida(v1.r));
  lanzarLaVuelta(C, v1.json);
  assert.strictEqual(C.correr('marker.js', ['snapshot-iter', '1']).status, 0);
  const traerMain = () => {
    g('checkout', '-q', 'main');
    fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), CINCO_9F.replace('const cuatro = 4;', 'const cuatro = 40;'));
    g('commit', '-qam', 'otro pedido');
    g('checkout', '-q', 'feat/x');
    g('merge', '-q', '--no-edit', 'main');
  };
  const reloop = (iter, files) => {
    const v = C.correr('pipeline.js', ['smart-reloop', '--story', C.story, '--repo', C.codigo.repo, '--files', ...files, '--iter', String(iter)]);
    return { r: v, json: (() => { try { return JSON.parse(v.stdout); } catch { return {}; } })() };
  };
  return { C, traerMain, reloop };
}

// 🔴 Falla con: pedida con otro --files, la vuelta de main pasaba el tope sin firma con el set y el
// contexto de esos otros archivos: nadie leía el archivo mezclado y «Preparar» lo daba por revisado
test('T9f MainRound_OtherFiles_ReviewsTheMergedFiles — la vuelta de main revisa los archivos mezclados, diga lo que diga --files', () => {
  const { C, traerMain, reloop } = vueltaDeMainArmada('s-ft9f', 1);
  traerMain();
  const v2 = reloop(2, [C.story]);
  assert.strictEqual(v2.r.status, 0, salida(v2.r));
  assert.strictEqual(v2.json.mode, 'main-merge-round', salida(v2.r));
  assert.deepStrictEqual(v2.json.main_merge_files, ['src/a.js']);
  const ctx = fs.readFileSync(v2.json.context_file, 'utf8');
  assert.match(ctx, /src\/a\.js/, 'el contexto trae el archivo mezclado');
});

// 🔴 Falla con: la vuelta de main comparaba contra la última vuelta pedida, no contra la última que vieron
// los revisores. Un cambio propio sellado en una vuelta pedida y nunca lanzada pasaba sin que nadie lo viera
test('T9g MainRound_OwnChangeInUnlaunchedRound_IsNotMainRound — un cambio propio en una vuelta no lanzada (aun con su foto a mano) no entra como vuelta de main', () => {
  const { C, traerMain, reloop } = vueltaDeMainArmada('s-ft9g', 2);
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'b.js'), 'module.exports = 22;\n');
  C.codigo.git('commit', '-qam', 'cambio propio');
  // la vuelta 2 se pide (y se sella con el cambio propio) pero no se lanza; su foto se toma a mano
  reloop(2, ['src/a.js', 'src/b.js']);
  C.correr('marker.js', ['snapshot-iter', '2']);
  traerMain();
  const v3 = reloop(3, ['src/a.js']);
  assert.notStrictEqual(v3.json.mode, 'main-merge-round', salida(v3.r));
  assert.notStrictEqual(v3.r.status, 0, salida(v3.r));
  const log = fs.readFileSync(path.join(C.estado(), 'gates.log'), 'utf8');
  assert.doesNotMatch(log, /"name":"main-merge-round"/);
});

// 🔴 Falla con: un choque con main resuelto a mano contaba como un cambio propio del pedido entero: pasado el tope pedía
// la vuelta extra con firma del dueño, aunque lo único que nadie vio era lo resuelto (T-872). Ahora se nombra en `choqueResuelto` con los renglones de lo resuelto, y «Preparar» pide la vuelta de main sobre ese
// archivo, sin tope ni firma. Un cambio propio fuera del choque no entra ahí, y sigue pidiendo la vuelta de siempre.
test('T9h Seal_ConflictResolvedByHand_IsNamedWithItsLines (T-872) — un choque resuelto a mano se nombra con sus renglones', () => {
  const resolver = (R, texto) => {
    R.avanzarMain({ 'a.js': 'uno de main\ndos\ntres\ncuatro\ncinco\n' });
    try { R.git('merge', '-q', '--no-edit', 'origin/main'); } catch (_) { /* choca: se resuelve a mano */ }
    fs.writeFileSync(path.join(R.repo, 'a.js'), texto);
    R.git('add', 'a.js');
    R.git('commit', '-qm', 'resuelto');
  };
  let R = conMain();
  let antes = ft().seal(R.repo).tree;
  let mainAntes = ft().puntoComunConMain(R.repo).sha;
  resolver(R, 'uno resuelto a mano\notro renglón del choque\ndos\ntres\ncuatro\ncinco\n');
  let d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes, mainAhora: ft().puntoComunConMain(R.repo).sha });
  assert.deepStrictEqual([d.files, d.mezclaLimpia || [], d.choqueResuelto], [['a.js'], [], [{ f: 'a.js', renglones: [{ desde: 1, hasta: 2 }] }]]);
  // además un cambio propio fuera del choque: no es «sólo el choque»
  R = conMain();
  antes = ft().seal(R.repo).tree;
  mainAntes = ft().puntoComunConMain(R.repo).sha;
  resolver(R, 'uno resuelto a mano\ndos\ntres cambiado después\ncuatro\ncinco\n');
  d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes, mainAhora: ft().puntoComunConMain(R.repo).sha });
  assert.deepStrictEqual([d.files, d.choqueResuelto || []], [['a.js'], []]);
  // el choque en el último renglón, resuelto sin salto al final (hallazgo del pase): se nombra igual, con su renglón
  R = conMain();
  mainAntes = ft().puntoComunConMain(R.repo).sha;
  R.avanzarMain({ 'a.js': 'uno\ndos\ntres\ncuatro\ncinco de main\n' });
  fs.writeFileSync(path.join(R.repo, 'a.js'), 'uno\ndos\ntres\ncuatro\ncinco de la corrida\n');
  R.git('commit', '-qam', 'la corrida cambia el último renglón');
  antes = ft().seal(R.repo).tree;
  try { R.git('merge', '-q', '--no-edit', 'origin/main'); } catch (_) { /* choca: se resuelve a mano */ }
  fs.writeFileSync(path.join(R.repo, 'a.js'), 'uno\ndos\ntres\ncuatro\ncinco resuelto');
  R.git('add', 'a.js');
  R.git('commit', '-qm', 'resuelto sin salto al final');
  d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes, mainAhora: ft().puntoComunConMain(R.repo).sha });
  assert.deepStrictEqual(d.choqueResuelto || [], [{ f: 'a.js', renglones: [{ desde: 5, hasta: 5 }] }], JSON.stringify(d));
  // sin traer main no hay choque que nombrar
  R = conMain();
  antes = ft().seal(R.repo).tree;
  mainAntes = ft().puntoComunConMain(R.repo).sha;
  fs.writeFileSync(path.join(R.repo, 'a.js'), 'uno cambiado\ndos\ntres\ncuatro\ncinco\n');
  d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes, mainAhora: ft().puntoComunConMain(R.repo).sha });
  assert.deepStrictEqual([d.files, d.choqueResuelto || []], [['a.js'], []]);
});

test('T9i PrepareCommit_ConflictResolvedByHand_AsksMainRoundOnlyForIt (T-872) — el choque resuelto pide la vuelta de main, sin tope ni firma', () => {
  const { C, reloop } = vueltaDeMainArmada('s-ft9i', 1);
  const g = C.codigo.git;
  // main cambia el mismo renglón que la corrida: choque, resuelto a mano
  g('checkout', '-q', 'main');
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), CINCO_9F.replace('const uno = 1;', 'const uno = 7;'));
  g('commit', '-qam', 'otro pedido');
  g('checkout', '-q', 'feat/x');
  try { g('merge', '-q', '--no-edit', 'main'); } catch (_) { /* choca */ }
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), CINCO_9F.replace('const uno = 1;', 'const uno = 17;'));
  g('add', 'src/a.js');
  g('commit', '-qm', 'choque resuelto');
  const r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  assert.match(salida(r), /choque resuelto a mano en los renglones 1-1/);
  assert.doesNotMatch(salida(r), /--extra-round/);
  const v2 = reloop(2, ['src/a.js']);
  assert.strictEqual(v2.r.status, 0, salida(v2.r));
  assert.strictEqual(v2.json.mode, 'main-merge-round', salida(v2.r));
  assert.deepStrictEqual(v2.json.main_merge_conflicts, ['src/a.js (renglones 1-1)']);
  assert.match(v2.json.note, /Con choque resuelto a mano/);
});

// 🔴 Falla con: un archivo cuenta como de main sólo si en la foto revisada era igual al de main. En una rama apilada sobre
// otra (la historia de abajo ya lo había cambiado), traer main con esa historia adentro lo dejaba como cambio de la
// corrida, aunque ahora sea idéntico al de main y el pedido no lo cambie (T-502)
test('T9b Seal_StackedBranch_FileEqualToMain_IsFromMain (T-502) — un archivo que ahora es igual al de main no es de la corrida, aunque la foto traía otra versión', () => {
  const R = conMain();
  // la historia de abajo cambió otro.js antes de la vuelta
  fs.writeFileSync(path.join(R.repo, 'otro.js'), 'otro de la historia de abajo\n');
  R.git('commit', '-qam', 'la historia de abajo');
  const antes = ft().seal(R.repo).tree;
  const mainAntes = ft().puntoComunConMain(R.repo).sha;
  // la de abajo entra a main (con un retoque) y la rama trae main
  R.avanzarMain({ 'otro.js': 'otro de la historia de abajo, como entró\n' });
  R.git('merge', '-q', '--no-edit', '-X', 'theirs', 'origin/main');
  const d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes, mainAhora: ft().puntoComunConMain(R.repo).sha });
  assert.deepStrictEqual([d.files, d.deMain], [[], ['otro.js']]);
  // lo que la corrida cambia después, en ese mismo archivo, sigue contando
  fs.writeFileSync(path.join(R.repo, 'otro.js'), 'otro tocado después de la vuelta\n');
  const d2 = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes, mainAhora: ft().puntoComunConMain(R.repo).sha });
  assert.deepStrictEqual(d2.files, ['otro.js']);
});

// 🔴 Falla con: la mezcla con main a medio cerrar (un choque resuelto, sin el commit todavía). El punto en común con main
// sale de HEAD, que no se movió: todo lo que trajo main contaba como cambio de la corrida. Se mide contra la base de la
// mezcla en curso; lo que se escribió a mano al resolver el choque sigue contando (T-502)
test('T9c Seal_MergeInProgress_MeasuresAgainstTheMergeBase (T-502) — con la mezcla sin cerrar, lo de main no cuenta y lo resuelto a mano sí', () => {
  const R = conMain();
  const antes = ft().seal(R.repo).tree;
  const mainAntes = ft().puntoComunConMain(R.repo).sha;
  R.avanzarMain({ 'a.js': 'uno de main\ndos\ntres\ncuatro\ncinco\n', 'otro.js': 'otro de main\n' });
  // a.js choca: se resuelve a mano y la mezcla queda sin commitear
  try { R.git('merge', '-q', '--no-edit', 'origin/main'); } catch (_) { /* el choque esperado */ }
  fs.writeFileSync(path.join(R.repo, 'a.js'), 'uno resuelto a mano\ndos\ntres\ncuatro\ncinco\n');
  R.git('add', 'a.js');
  const ahora = ft().puntoComunConMain(R.repo);
  assert.ok(ahora.sha, ahora.error);
  const d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes, mainAhora: ahora.sha });
  assert.deepStrictEqual([d.files, d.deMain], [['a.js'], ['otro.js']]);
});

test('T10 Seal_NoMainBaseOrNoMain_CountsAsToday @story-8.272 @ac-11 — sin la base de main en el sello, o sin main, todo cuenta como hoy', () => {
  const R = conMain();
  const antes = ft().seal(R.repo).tree;
  R.avanzarMain({ 'otro.js': 'otro de main\n' });
  R.git('merge', '-q', '--no-edit', 'origin/main');
  const ahora = ft().puntoComunConMain(R.repo).sha;
  // un sello de antes, sin mainBase
  const d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes: null, mainAhora: ahora });
  assert.deepStrictEqual([d.files, d.deMain], [['otro.js'], []]);
  // un repo sin origin/main ni main: el motivo
  const J = repoDeJuguete('t10', { 'x.js': 'x\n' });
  const sin = ft().puntoComunConMain(J.repo);
  assert.strictEqual(sin.sha, undefined);
  assert.match(sin.error, /sin origin\/main ni main/);
});

test('PrepareCommit_NoMainToSeparate_SaysWhy @story-8.272 @ac-11 — (revisores de la 8.272) sin main para separar, «Preparar» frena como hoy y dice por qué', () => {
  // los repos de la corrida de juguete no tienen origin/main ni main: el sello no anota el punto en común
  const C = corrida('s-ft11');
  C.vuelta();
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'b.js'), 'module.exports = 4;\n');
  const r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), MISMATCH);
  assert.match(salida(r), /No pude separar lo que trajo main \(.*(sin el punto en común con main|sin origin\/main ni main).*\): cuenta como cambio/, salida(r));
});

test('Seal_ModeOrSubmoduleChangedByRun_CountsEvenAfterMain @story-8.272 @ac-10 — (pase de la 8.272) un cambio de permisos o de submódulo de la corrida no pasa como «lo trajo main»', () => {
  const R = conMain();
  // un submódulo de juguete: un repo adentro, que git anota por su puntero (el commit de su HEAD)
  const sub = path.join(R.repo, 'sub');
  const enSub = (...a) => execFileSync('git', ['-C', sub, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim();
  fs.mkdirSync(sub);
  enSub('init', '-q');
  fs.writeFileSync(path.join(sub, 'x'), '1\n');
  enSub('add', '.');
  enSub('commit', '-qm', 'uno');
  R.git('add', 'sub');
  R.git('commit', '-qm', 'el submódulo');
  const antes = ft().seal(R.repo).tree;
  const mainAntes = ft().puntoComunConMain(R.repo).sha;
  R.avanzarMain({ 'otro.js': 'otro de main\n' });
  R.git('merge', '-q', '--no-edit', 'origin/main');
  // después de traer main, la sesión hace dos cambios que nadie revisó: el permiso de ejecución y el puntero
  fs.chmodSync(path.join(R.repo, 'quieto.sh'), 0o755);
  fs.writeFileSync(path.join(sub, 'x'), '2\n');
  enSub('commit', '-qam', 'dos');
  R.git('add', 'quieto.sh', 'sub');
  // el bit de ejecución también en el índice: en Windows git no lo lee del disco (core.filemode=false)
  R.git('update-index', '--cacheinfo', `100755,${R.git('rev-parse', ':quieto.sh')},quieto.sh`);
  R.git('commit', '-qm', 'cambios sin revisar');
  const d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { mainAntes, mainAhora: ft().puntoComunConMain(R.repo).sha });
  assert.deepStrictEqual([d.files.sort(), d.deMain], [['quieto.sh', 'sub'], ['otro.js']]);
});

// ── El papeleo de «Probar en vivo» (@story-8.270, AC 4-7, 19, 23) ────────────────────────────────────────────────────
// «Probar en vivo» corre después de la última vuelta y deja siempre lo mismo: la marca DODRT-C8 de un criterio, el estado
// de la tanda en `pipelines:` y el guion de la prueba en vivo, que su registro de humos nombra con la misma huella.

const HISTORIA_870 = 'specs/story-9.9-vivo.md';
const historiaConTandas = () => ['---', 'story: "9.9"', 'status: in-progress', 'pipelines:', '  a:', '    name: "la tanda A"',
  '    status: in-progress', '    files:', '      - src/a.js', '    acs_pending: [1, 2]', '    tasks_pending: [1]', '    tests_pending: [T1]', '---', '',
  '## Acceptance Criteria', '', '1. **Given** algo **Then** resultado.', '2. **Given** otra cosa **Then** otro resultado.', '',
  '## Tasks', '', '- [ ] Task 1', ''].join('\n');
const sha256 = (txt) => require('crypto').createHash('sha256').update(txt).digest('hex');

test('Seal_RuntimeExemptMarkAfterRound_IsPaperwork @story-8.270 @ac-4 — la marca DODRT-C8 en un criterio es papeleo', () => {
  const R = repoDeJuguete('marca', { [HISTORIA_870]: historiaConTandas(), 'src/a.js': '1\n' });
  const antes = ft().seal(R.repo).tree;
  const f = path.join(R.repo, HISTORIA_870);
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('**Then** resultado.', '**Then** resultado. @runtime-exempt(DODRT-C8): se lee, no se ejecuta'));
  const d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel: HISTORIA_870 });
  assert.deepStrictEqual(d, { files: [], papeleo: [HISTORIA_870], deMain: [] });
  // la misma marca fuera de los criterios no es papeleo
  fs.writeFileSync(f, `${fs.readFileSync(f, 'utf8')}\nNota @runtime-exempt(DODRT-C8): fuera\n`);
  assert.deepStrictEqual(ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel: HISTORIA_870 }).files, [HISTORIA_870]);
});

test('Seal_BatchStatusFieldsAfterRound_ArePaperwork @story-8.270 @ac-5 — el estado y lo pendiente de una tanda son papeleo', () => {
  const R = repoDeJuguete('tanda', { [HISTORIA_870]: historiaConTandas(), 'src/a.js': '1\n' });
  const antes = ft().seal(R.repo).tree;
  const f = path.join(R.repo, HISTORIA_870);
  const cerrada = [['    acs_pending: [1, 2]', '    acs_pending: []'], ['    tests_pending: [T1]', '    tests_pending:\n      - T1\n      - T2'],
    ['    tasks_pending: [1]', '    tasks_pending:\n    - 1\n    - 2']].reduce((s, [de, a]) => reemplazarTexto(s, de, a), fs.readFileSync(f, 'utf8').replace('    status: in-progress', '    status: done'));
  fs.writeFileSync(f, cerrada);
  const d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel: HISTORIA_870 });
  assert.deepStrictEqual(d, { files: [], papeleo: [HISTORIA_870], deMain: [] });
});

// 🔴 Falla con: cerrar la tanda en done (los pendientes pasan a `acs`, `tasks` y `tests`) contado como código cambiado
// después de la vuelta (T-1189). Cubrir algo que no estaba en la tanda, o sacar algo de lo cubierto, sigue contando.
test('T1189-Seal_BatchPendingMovedToCovered_IsPaperwork — mover lo pendiente a lo cubierto de la misma tanda es papeleo', () => {
  const R = repoDeJuguete('tanda-cubierta', { [HISTORIA_870]: historiaConTandas(), 'src/a.js': '1\n' });
  const antes = ft().seal(R.repo).tree;
  const f = path.join(R.repo, HISTORIA_870);
  const original = fs.readFileSync(f, 'utf8');
  const cerrar = (extraAcs) => ['    status: in-progress', '    status: done', '    acs_pending: [1, 2]', `    acs: [1, 2${extraAcs}]\n    acs_pending: []`,
    '    tasks_pending: [1]', '    tasks:\n      - 1', '    tests_pending: [T1]', '    tests: ["T1"]'];
  const aplicar = (pares) => { const out = []; for (let i = 0; i < pares.length; i += 2) out.push([pares[i], pares[i + 1]]); return out.reduce((s, [de, a]) => reemplazarTexto(s, de, a), original); };
  fs.writeFileSync(f, aplicar(cerrar('')));
  assert.deepStrictEqual(ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel: HISTORIA_870 }), { files: [], papeleo: [HISTORIA_870], deMain: [] });
  // un criterio cubierto que no estaba en la tanda: cuenta
  fs.writeFileSync(f, aplicar(cerrar(', 3')));
  assert.deepStrictEqual(ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel: HISTORIA_870 }).files, [HISTORIA_870]);
  // sacar algo de lo cubierto: cuenta
  const conCubiertos = (txt) => ft().mismaHistoriaSinPapeleo(reemplazarTexto(txt, '    acs_pending: [1, 2]', '    acs: [1, 2]'), reemplazarTexto(txt, '    acs_pending: [1, 2]', '    acs: [1]'));
  assert.strictEqual(conCubiertos(original), false);
  // (Fable) dos tandas: cubrir en `b`, que no tenía listas, lo pendiente de `a` cuenta; agregar o sacar el primer pendiente
  // de una tanda es papeleo
  const dos = ['---', 'story: "9.9"', 'pipelines:', '  - name: a', '    status: pending', '    acs_pending: [3]', '  - name: b', '    status: pending', '---', ''].join('\n');
  assert.strictEqual(ft().mismaHistoriaSinPapeleo(dos, reemplazarTexto(reemplazarTexto(dos, '    acs_pending: [3]\n', ''), '  - name: b\n', '  - name: b\n    acs: [3]\n')), false, 'de otra tanda');
  assert.strictEqual(ft().mismaHistoriaSinPapeleo(dos, dos.replace('  - name: b\n', '  - name: b\n    tasks_pending: [1]\n')), true, 'primer pendiente');
  assert.strictEqual(ft().mismaHistoriaSinPapeleo(dos, reemplazarTexto(dos, '    acs_pending: [3]\n', '')), true, 'sin el único pendiente');
});

// 🔴 Falla con: la declaración `runtime_not_verifiable:` que escribe «Probar en vivo» contada como código cambiado después
// de la vuelta (T-1201): pedía otra vuelta que se cerraba sola con 0 revisores. Otra clave escondida en el bloque cuenta.
test('T1201-Seal_RuntimeNotVerifiableAfterRound_IsPaperwork — la declaración de lo que no se prueba en vivo es papeleo', () => {
  const base = historiaConTandas();
  const decl = ['runtime_not_verifiable:', '  - ac: 2', '    reason: >-', '      no hay segundo inquilino', '      en el entorno', '    covered_by: T1'].join('\n');
  const conDecl = base.replace('pipelines:', `${decl}\npipelines:`);
  assert.ok(ft().mismaHistoriaSinPapeleo(base, conDecl), 'agregada: papeleo');
  assert.ok(ft().mismaHistoriaSinPapeleo(conDecl, conDecl.replace('no hay segundo inquilino', 'otra razón')), 'cambiada: papeleo');
  assert.ok(!ft().mismaHistoriaSinPapeleo(base, conDecl.replace('    covered_by: T1', '    covered_by: T1\n    files_to_create: [src/b.js]')), 'otra clave adentro: cuenta');
  assert.ok(!ft().mismaHistoriaSinPapeleo(base, conDecl.replace('pipelines:', 'files_to_create:\n  - src/b.js\npipelines:')), 'lo que sigue al bloque cuenta');
  // (Fable) una clave escondida en la continuación de la razón cuenta
  assert.ok(!ft().mismaHistoriaSinPapeleo(base, conDecl.replace('      en el entorno', '      files_to_create:\n        - src/b.js')), 'clave en la razón: cuenta');
});

// el guion de la prueba en vivo y el renglón del registro de humos que lo nombra
function conGuion(nombre, { huella } = {}) {
  const R = repoDeJuguete(nombre, { [HISTORIA_870]: historiaConTandas(), 'src/a.js': '1\n', '.advisors/dod-runtime/9.9-en-vivo.js': 'console.log(1);\n' });
  const antes = ft().seal(R.repo).tree;
  const guion = path.join(R.repo, '.advisors', 'dod-runtime', '9.9-en-vivo.js');
  fs.writeFileSync(guion, 'console.log(2);\n');
  const rel = '.advisors/dod-runtime/9.9-en-vivo.js';
  fs.writeFileSync(path.join(R.repo, '.advisors', 'dod-runtime', '9.9-smoke-ledger.jsonl'),
    `${JSON.stringify({ v: 2, story: '9.9', acs: [1], exit: 0, cmd: `node ${rel}`, script: rel, script_sha: huella || sha256('console.log(2);\n') })}\n`);
  return { R, antes, rel };
}

test('Seal_LiveCheckScriptNamedByLedger_IsPaperwork @story-8.270 @ac-6 — el guion que el registro nombra con su huella es papeleo', () => {
  const { R, antes, rel } = conGuion('guion');
  const d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel: HISTORIA_870 });
  assert.deepStrictEqual(d.files, [], JSON.stringify(d));
  assert.ok(d.papeleo.includes(rel), JSON.stringify(d));
});

test('Seal_LiveCheckScriptOtherHash_Counts @story-8.270 @ac-6 — con otra huella, o sin renglón que lo nombre, cuenta', () => {
  const { R, antes, rel } = conGuion('otra-huella', { huella: sha256('console.log(1);\n') });
  assert.deepStrictEqual(ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel: HISTORIA_870 }).files, [rel]);
  fs.writeFileSync(path.join(R.repo, '.advisors', 'dod-runtime', '9.9-smoke-ledger.jsonl'), `${JSON.stringify({ v: 2, story: '9.9', acs: [1], exit: 0 })}\n`);
  assert.deepStrictEqual(ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel: HISTORIA_870 }).files, [rel]);
});

test('Seal_RuntimeExemptMarkEveryForm_IsPaperwork @story-8.270 @ac-4 — (pase de la 8.270) la marca entre comillas invertidas, en su renglón, con el motivo partido o después de un bloque de código', () => {
  // las formas que escriben las historias reales y la que pide la guía del pipeline (entre comillas invertidas)
  const base = ['---', 'story: "9.9"', 'status: in-progress', '---', '', '## Acceptance Criteria', '',
    '1. **Given** algo **Then** resultado.', '   ```bash', '   # un comentario dentro del bloque', '   node x.js', '   ```',
    '2. **Given** otra cosa **Then** otro resultado.', '', '## Tasks', '', '- [ ] Task 1', ''].join('\n');
  const formas = [
    ['entre comillas invertidas', (s) => s.replace('**Then** resultado.', '**Then** resultado. `@runtime-exempt(DODRT-C8): se lee`')],
    ['en su renglón', (s) => s.replace('**Then** resultado.', '**Then** resultado.\n   @runtime-exempt(DODRT-C8): se lee')],
    ['en su renglón, entre comillas', (s) => s.replace('**Then** resultado.', '**Then** resultado.\n   `@runtime-exempt(DODRT-C8): se lee`')],
    ['con el motivo partido', (s) => s.replace('**Then** resultado.', '**Then** resultado.\n   @runtime-exempt(DODRT-C8): se lee y no se\n   ejecuta nunca')],
    ['después de un bloque con #', (s) => s.replace('**Then** otro resultado.', '**Then** otro resultado. @runtime-exempt(DODRT-C8): se lee')],
  ];
  for (const [nombre, cambio] of formas) {
    assert.strictEqual(ft().sinPapeleoDeLaHistoria(cambio(base)), ft().sinPapeleoDeLaHistoria(base), nombre);
  }
  // lo que sigue a la marca y es otro criterio, otra sección o texto nuevo sigue contando
  const conMarca = formas[1][1](base);
  assert.notStrictEqual(ft().sinPapeleoDeLaHistoria(conMarca.replace('2. **Given** otra cosa', '2. **Given** otra cosa distinta')), ft().sinPapeleoDeLaHistoria(base));
  assert.notStrictEqual(ft().sinPapeleoDeLaHistoria(base.replace('# un comentario dentro del bloque', '# otro comentario')), ft().sinPapeleoDeLaHistoria(base));
});

test('Seal_AcWordingOrBatchFilesChanged_Counts @story-8.270 @ac-7 @ac-19 — el texto de un criterio, los archivos de una tanda o el código siguen contando', () => {
  const casos = [
    ['texto', (s) => s.replace('**Then** resultado.', '**Then** resultado distinto.'), [HISTORIA_870]],
    ['files', (s) => s.replace('      - src/a.js', '      - src/a.js\n      - src/b.js'), [HISTORIA_870]],
    ['name', (s) => s.replace('la tanda A', 'otra tanda'), [HISTORIA_870]],
  ];
  for (const [nombre, cambio, esperado] of casos) {
    const R = repoDeJuguete(`cuenta-${nombre}`, { [HISTORIA_870]: historiaConTandas(), 'src/a.js': '1\n' });
    const antes = ft().seal(R.repo).tree;
    const f = path.join(R.repo, HISTORIA_870);
    fs.writeFileSync(f, cambio(fs.readFileSync(f, 'utf8')));
    assert.deepStrictEqual(ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel: HISTORIA_870 }).files, esperado, nombre);
  }
  const R = repoDeJuguete('cuenta-codigo', { [HISTORIA_870]: historiaConTandas(), 'src/a.js': '1\n' });
  const antes = ft().seal(R.repo).tree;
  fs.writeFileSync(path.join(R.repo, 'src', 'a.js'), '2\n');
  assert.deepStrictEqual(ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel: HISTORIA_870 }).files, ['src/a.js']);
});

test('SmokeRun_LiveCheckScript_LedgerCarriesScriptSha @story-8.270 @ac-23 — el renglón del humo trae el guion que corrió y su huella', () => {
  const R = repoConHistoria();
  fs.mkdirSync(R.dodDir, { recursive: true });
  const guion = path.join(R.dodDir, '9.8-en-vivo.js');
  fs.writeFileSync(guion, 'process.exit(0);\n');
  // con su propio temporal: el arranque que la red del humo escribe para cada node (lib/isolated-run.js) queda ahí un día
  const temporal = tmp('ft-humo-tmp-');
  // sin el encierro de macOS: al terminar lee el registro del sistema, que con la máquina cargada no contesta a tiempo y
  // deja el humo «sin medir». Acá se mira el renglón; el encierro lo prueba test-run-isolation.test.js
  const correr = (args) => spawnSync('bash', [SMOKE, R.dodDir, R.story, '--acs', '1', '--pass-if', 'sale 0', '--', ...args], {
    encoding: 'utf8', cwd: R.repo, env: { ...process.env, HOME: R.home, USERPROFILE: R.home, TYCON_HOME: '', TYCON_COMPARE_SANDBOX: 'off', CLAUDE_CODE_SESSION_ID: 's-humo', TMPDIR: temporal, TEMP: temporal, TMP: temporal },
  });
  let r = correr(['node', '.advisors/dod-runtime/9.8-en-vivo.js', 'x']);
  assert.strictEqual(r.status, 0, r.stderr);
  r = correr(['echo', 'hola']);
  assert.strictEqual(r.status, 0, r.stderr);
  // otra forma: dentro de una consola, la palabra es todo el texto, y no nombra el guion
  r = correr(['bash', '-c', 'node .advisors/dod-runtime/9.8-en-vivo.js']);
  assert.strictEqual(r.status, 0, r.stderr);
  const [conGuionL, sinGuion, enConsola] = renglones(R);
  assert.strictEqual(conGuionL.script, '.advisors/dod-runtime/9.8-en-vivo.js');
  assert.strictEqual(conGuionL.script_sha, sha256('process.exit(0);\n'));
  for (const e of [sinGuion, enConsola]) assert.ok(!('script' in e) && !('script_sha' in e), JSON.stringify(e));
});

test('Seal_QaLegibilidadUiAfterRound_IsPaperwork @story-8.271 @ac-3 @ac-15 — la revisión de la pantalla en qa/ al lado de specs/ es papeleo; el código no', () => {
  const R = repoDeJuguete('qa-al-lado', { 'specs/story-9.9.md': '---\nstory: "9.9"\n---\n', 'qa/9.9-legibilidad-ui.md': 'antes\n', 'src/a.js': 'module.exports = 1;\n' });
  const antes = ft().seal(R.repo).tree;
  fs.writeFileSync(path.join(R.repo, 'qa', '9.9-legibilidad-ui.md'), 'después\n');
  let d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel: 'specs/story-9.9.md' });
  assert.deepStrictEqual(d.files, [], JSON.stringify(d));
  assert.deepStrictEqual(d.papeleo, ['qa/9.9-legibilidad-ui.md']);
  fs.writeFileSync(path.join(R.repo, 'src', 'a.js'), 'module.exports = 2;\n');
  d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel: 'specs/story-9.9.md' });
  assert.deepStrictEqual(d.files, ['src/a.js']);
});

// Caso (T-861, R-14 de un cliente): la guía del tester que pide DODRT-C7 después de la última vuelta vive en
// `.specs/<tema>/qa/`. La carpeta oculta la sacaba del papeleo y cada historia así pagaba una vuelta firmada. Sólo los
// tres informes de ESTA historia, por su ruta exacta y como archivos comunes: la regla de las carpetas ocultas no se afloja.
// 🔴 Falla con: los tres informes que cuentan como cambio, o un `.claude/qa/x.md`, la guía de otra historia o un enlace
// que pasan como papeleo.
test('Seal_QaGuideInHiddenFolder_IsPaperwork (T-861) — los informes de la guía de ESTA historia en .specs/<tema>/qa/ son papeleo; nada más', () => {
  const qa = '.specs/x/qa';
  const informes = ['pasos', 'legibilidad', 'legibilidad-ui'].map((n) => `${qa}/R-14-${n}.md`);
  const R = repoDeJuguete('qa-oculta', {
    '.specs/x/stories/R-14-algo.md': '---\nstory: "R-14"\nstatus: in-progress\n---\n# R-14\n',
    ...Object.fromEntries(informes.map((f) => [f, 'antes\n'])),
    [`${qa}/R-15-pasos.md`]: 'antes\n', '.claude/qa/x.md': 'antes\n', 'src/a.js': 'module.exports = 1;\n',
  });
  const storyRel = '.specs/x/stories/R-14-algo.md';
  const antes = ft().seal(R.repo).tree;
  for (const f of informes) fs.writeFileSync(path.join(R.repo, f), 'después\n');
  let d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel });
  assert.deepStrictEqual(d.files, [], JSON.stringify(d));
  assert.deepStrictEqual([...d.papeleo].sort(), [...informes].sort());
  // la guía de otra historia y un archivo de instrucciones en otra carpeta oculta siguen contando
  fs.writeFileSync(path.join(R.repo, qa, 'R-15-pasos.md'), 'después\n');
  fs.writeFileSync(path.join(R.repo, '.claude', 'qa', 'x.md'), 'después\n');
  d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel });
  assert.deepStrictEqual([...d.files].sort(), ['.claude/qa/x.md', `${qa}/R-15-pasos.md`]);
  // el caso de DODRT-C7: los informes nacen después de la última vuelta (no estaban en el sello)
  const N = repoDeJuguete('qa-oculta-nueva', { [storyRel]: '---\nstory: "R-14"\nstatus: in-progress\n---\n# R-14\n', 'src/a.js': 'module.exports = 1;\n' });
  const sinInformes = ft().seal(N.repo).tree;
  for (const f of informes) { fs.mkdirSync(path.dirname(path.join(N.repo, f)), { recursive: true }); fs.writeFileSync(path.join(N.repo, f), 'nuevo\n'); }
  const dN = ft().changed(N.repo, sinInformes, ft().seal(N.repo).tree, { storyRel });
  assert.deepStrictEqual([dN.files, [...dN.papeleo].sort()], [[], [...informes].sort()], JSON.stringify(dN));
  // un informe vuelto enlace no es un archivo común: cuenta
  fs.rmSync(path.join(R.repo, informes[0]));
  fs.symlinkSync('../../../src/a.js', path.join(R.repo, informes[0]));
  d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel });
  assert.ok(d.files.includes(informes[0]), JSON.stringify(d));
});

// Caso (T-1791, 2.3 de un cliente): el índice vive en `.specs/sprint-status.yaml` y las historias en `.specs/base/`.
// «Preparar» manda pasar el renglón de la historia a review, y el control lo contaba como código sin revisar porque sólo
// buscaba el índice en la carpeta de la historia.
// 🔴 Falla con: el renglón propio en el índice de una carpeta de arriba que cuenta como cambio; o, en ese índice, el
// renglón de otra historia que deja de contar.
test('ReviewedTree_SprintStatusInParentFolder_OwnRowIsPaperwork (T-1791) — el índice de una carpeta de arriba también es papeleo por su renglón', () => {
  const storyRel = '.specs/base/story-2.3-ingreso.md';
  const SPRINT = 'development_status:\n  2-3-ingreso: in-progress\n  2-4-ficha: backlog\n';
  const R = repoDeJuguete('sprint-arriba', {
    [storyRel]: '---\nstory: "2.3"\nstatus: in-progress\n---\n# 2.3\n', '.specs/sprint-status.yaml': SPRINT, 'src/a.js': 'module.exports = 1;\n',
  });
  const antes = ft().seal(R.repo).tree;
  fs.writeFileSync(path.join(R.repo, '.specs', 'sprint-status.yaml'), SPRINT.replace('2-3-ingreso: in-progress', '2-3-ingreso: review'));
  let d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel });
  assert.deepStrictEqual([d.files, d.papeleo], [[], ['.specs/sprint-status.yaml']], JSON.stringify(d));
  // el renglón de otra historia sigue contando
  fs.writeFileSync(path.join(R.repo, '.specs', 'sprint-status.yaml'), SPRINT.replace('2-4-ficha: backlog', '2-4-ficha: done'));
  d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel });
  assert.deepStrictEqual(d.files, ['.specs/sprint-status.yaml'], JSON.stringify(d));
  // con un índice en la carpeta de la historia, manda ése: el de arriba vuelve a contar entero
  const C = repoDeJuguete('sprint-cerca', {
    [storyRel]: '---\nstory: "2.3"\nstatus: in-progress\n---\n# 2.3\n', '.specs/sprint-status.yaml': SPRINT, '.specs/base/sprint-status.yaml': SPRINT,
  });
  const antesC = ft().seal(C.repo).tree;
  fs.writeFileSync(path.join(C.repo, '.specs', 'sprint-status.yaml'), SPRINT.replace('2-3-ingreso: in-progress', '2-3-ingreso: review'));
  const dC = ft().changed(C.repo, antesC, ft().seal(C.repo).tree, { storyRel });
  assert.deepStrictEqual(dC.files, ['.specs/sprint-status.yaml'], JSON.stringify(dC));
});

// Caso (T-1881, 2.24 de un cliente): la guía del tester pide en «Preparar» corregir la maqueta y aprobarla de nuevo, y
// el control contaba la maqueta, su aprobación y sus capturas como cambio sin revisar: otra vuelta y dos firmas.
// 🔴 Falla con: la maqueta con su aprobación vigente que cuenta como cambio; o una maqueta cambiada sin aprobar, la de
// otra historia, o un archivo cualquiera en la carpeta qa que pasan como papeleo.
test('ReviewedTree_MockupWithCurrentApproval_IsPaperwork (T-1881) — la maqueta aprobada de ESTA historia es papeleo; sin aprobación vigente, no', () => {
  const { mockupHash } = require(path.join(SCRIPTS, 'mockup.js'));
  const qa = '.specs/qa';
  const storyRel = '.specs/base/story-2.24-tablero.md';
  const aprobacion = (html) => `${JSON.stringify({ schema: 1, story: '2.24', file: '2.24-mockup.html', sha256: mockupHash(html), approvedAt: '2026-12-21T10:00:00Z' })}\n`;
  const v1 = '<html>v1</html>\n';
  const R = repoDeJuguete('maqueta', {
    [storyRel]: '---\nstory: "2.24"\nstatus: in-progress\n---\n# 2.24\n',
    [`${qa}/2.24-mockup.html`]: v1, [`${qa}/2.24-mockup-approval.json`]: aprobacion(v1), [`${qa}/2.24-mockup-1440.png`]: 'png1',
    [`${qa}/2.25-mockup.html`]: v1, [`${qa}/notas.html`]: 'x', 'src/a.js': 'module.exports = 1;\n',
  });
  const antes = ft().seal(R.repo).tree;
  const v2 = '<html>v2</html>\n';
  const propios = [`${qa}/2.24-mockup-1440.png`, `${qa}/2.24-mockup-approval.json`, `${qa}/2.24-mockup-review.json`, `${qa}/2.24-mockup.html`];
  fs.writeFileSync(path.join(R.repo, qa, '2.24-mockup.html'), v2);
  fs.writeFileSync(path.join(R.repo, qa, '2.24-mockup-approval.json'), aprobacion(v2));
  fs.writeFileSync(path.join(R.repo, qa, '2.24-mockup-1440.png'), 'png2');
  fs.writeFileSync(path.join(R.repo, qa, '2.24-mockup-review.json'), '{}\n');
  let d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel });
  assert.deepStrictEqual([d.files, [...d.papeleo].sort()], [[], propios], JSON.stringify(d));
  // la maqueta cambiada después de aprobada: la aprobación no es de ella, y todo vuelve a contar
  fs.writeFileSync(path.join(R.repo, qa, '2.24-mockup.html'), '<html>v3</html>\n');
  d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel });
  assert.deepStrictEqual([...d.files].sort(), propios, JSON.stringify(d));
  // con la aprobación vigente, la maqueta de otra historia y otro archivo de la carpeta qa siguen contando
  fs.writeFileSync(path.join(R.repo, qa, '2.24-mockup.html'), v2);
  fs.writeFileSync(path.join(R.repo, qa, '2.25-mockup.html'), v2);
  fs.writeFileSync(path.join(R.repo, qa, 'notas.html'), 'y');
  d = ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel });
  assert.deepStrictEqual([...d.files].sort(), [`${qa}/2.25-mockup.html`, `${qa}/notas.html`], JSON.stringify(d));
});

test('T16 ReviewedTree_ControlChangeConstancy_NotAChange @story-8.277 @ac-22 — una constancia de cambio de control después de la vuelta es papeleo', () => {
  const C = corrida('s-ft-t16');
  C.vuelta();
  fs.mkdirSync(path.join(C.codigo.repo, '.github', 'control-changes'), { recursive: true });
  fs.writeFileSync(path.join(C.codigo.repo, '.github', 'control-changes', 'x.json'), '{"firma":"acme"}\n');
  const r = prepararCommit(C);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  assert.match(salida(r), /papeleo[^\n]*\.github\/control-changes\/x\.json/, salida(r));
});

test('T16 ReviewedTree_CodeOrOtherDotFile_StillBlocks @story-8.277 @ac-22 — un .js o un workflow después de la vuelta siguen frenando', () => {
  for (const [sid, rel] of [['s-ft-t16b', 'src/b.js'], ['s-ft-t16c', '.github/workflows/ci.yml']]) {
    const C = corrida(sid);
    C.vuelta();
    fs.mkdirSync(path.dirname(path.join(C.codigo.repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(C.codigo.repo, rel), 'cambio\n');
    const r = prepararCommit(C);
    assert.strictEqual(r.status, 2, salida(r));
    assert.match(salida(r), MISMATCH, salida(r));
    assert.ok(salida(r).includes(rel), `${rel} nombrado: ${salida(r)}`);
  }
});

test('T11 FrozenTree_ReemplazoLiteral_SinHallazgoCodeQL @story-8.283 @ac-21 — un reemplazo de texto con forma de expresión regular se escribe como texto', () => {
  // CodeQL marca «String instead of regular expression» en un `.replace` cuyo texto lleva corchetes: se lee como si
  // quisiera ser una expresión. Acá esos reemplazos van por `reemplazarTexto`, que dice que es un texto literal.
  const fuente = fs.readFileSync(__filename, 'utf8');
  const conCorchete = [...fuente.matchAll(/\.replace\(('(?:[^'\\\n]|\\.)*')/g)].map((m) => m[1]).filter((s) => s.includes('['));
  assert.deepStrictEqual(conCorchete, []);
  assert.strictEqual(reemplazarTexto('a [x] b [x]', '[x]', '[ok]'), 'a [ok] b [x]');
  assert.strictEqual(reemplazarTexto('sin nada', '[x]', '[ok]'), 'sin nada');
});

// ── Mover un comentario no reabre a los revisores (historia 8.217) ──────────────────────────────────────────────
// Una corrida de juguete con una vuelta sellada y cerrada: `src/a.js` trae un comentario antes de la vuelta, y después
// se edita. El primer freno (`reviewersRound`) se mira en este proceso, con la HOME de la corrida; el segundo, con
// `complete-step prepare-commit`.
const PRE_8217 = "'use strict';\n";
const A_REVISADO = `${PRE_8217}// la suma de los dos\nconst a = 1;\nconst b = 2;\nmodule.exports = a + b;\n`;
const A_MOVIDO = `${PRE_8217}const a = 1;\nconst b = 2;\n// la suma de los dos\nmodule.exports = a + b;\n`;
const A_CODIGO = `${PRE_8217}// la suma de los dos\nconst a = 1;\nconst b = 3;\nmodule.exports = a + b;\n`;
const B_REVISADO = `${PRE_8217}module.exports = 2;\n`;
const B_CODIGO = `${PRE_8217}module.exports = 20;\n`;
const HECHOS_8217 = ['start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests', 'reviewers', 'adversarial-pass', 'findings'];

/** Una corrida con `src/a.js` y `src/b.js` revisados en una vuelta (sellada, y cerrada si `cerrar`). */
function corridaRevisada(sid, { cerrar = true, extra = {} } = {}) {
  const C = corrida(sid);
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), A_REVISADO);
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'b.js'), B_REVISADO);
  for (const [rel, txt] of Object.entries(extra)) { fs.mkdirSync(path.dirname(path.join(C.codigo.repo, rel)), { recursive: true }); fs.writeFileSync(path.join(C.codigo.repo, rel), txt); }
  const v = C.vuelta();
  assert.strictEqual(v.r.status, 0, salida(v.r));
  const cierre = Date.now() + 1000;
  const archivo = path.join(C.estado(), 'active', `${sid}.json`);
  const escribir = (cambios) => { const m = JSON.parse(fs.readFileSync(archivo, 'utf8')); fs.writeFileSync(archivo, JSON.stringify({ ...m, ...cambios(m) }, null, 2)); };
  if (cerrar) {
    // con «Aprobar el plan» hecho, la ejecución trae su aprobación anotada
    escribir((m) => ({ planApproval: { mode: 'user', text: 'aprobado en la prueba', at: '2026-05-01T09:00:00.000Z' }, stepScheme: 2, stepsCompleted: [...new Set([...(m.stepsCompleted || []), ...HECHOS_8217])],
      stepsPending: ['live-check', 'prepare-commit'], stepTimings: { ...(m.stepTimings || {}), reviewers: { completedAt: new Date(cierre).toISOString(), rounds: 1 } } }));
  }
  let n = 0;
  /** Una edición posterior al cierre, con su evento como lo anota on-edit (si `evento`). */
  const editar = (rel, txt, { evento = true } = {}) => {
    const abs = path.join(C.codigo.repo, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, txt);
    if (evento) escribir((m) => ({ fileEvents: [...(m.fileEvents || []), { path: abs, ts: new Date(cierre + 1000 * ++n).toISOString(), code: true }] }));
  };
  /** El primer freno, en este proceso, con la HOME de la corrida. */
  const ronda = (opts) => {
    const antes = process.env.HOME;
    process.env.HOME = C.home;
    try { return require(path.join(SCRIPTS, 'lib', 'steps.js')).reviewersRound(C.marcador(), opts); } finally { process.env.HOME = antes; }
  };
  return { ...C, cierre, editar, escribir, ronda };
}
const gatesDe = (C) => fs.readFileSync(path.join(C.estado(), 'gates.log'), 'utf8').trim().split('\n').map((l) => { try { return JSON.parse(l); } catch { return {}; } });

test('T2 ReviewersRound_BloqueSubidoSobreComentario_NoPideVuelta @story-8.217 @ac-1 — un comentario movido no pide otra vuelta', () => {
  const C = corridaRevisada('s-ft-8217-t2');
  C.editar('src/a.js', A_MOVIDO);
  assert.strictEqual(C.ronda(), null);
  const antes = process.env.HOME;
  process.env.HOME = C.home;
  try { assert.strictEqual(require(path.join(SCRIPTS, 'lib', 'steps.js')).otraVueltaDe(C.marcador()), null); } finally { process.env.HOME = antes; }
});

test('T3 ReviewedTree_ComentarioMovido_NoFrenaYLoDice @story-8.217 @ac-2 — «Preparar el pull request» sigue y lo anota', () => {
  const C = corridaRevisada('s-ft-8217-t3');
  C.editar('src/a.js', A_MOVIDO);
  const r = prepararCommit(C);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  assert.match(salida(r), /sólo se movieron comentarios: src\/a\.js/, salida(r));
  const ok = gatesDe(C).filter((g) => g.name === 'reviewed-tree' && g.status === 'ok').pop();
  assert.strictEqual(ok && ok.comentarios_movidos, 1, JSON.stringify(ok));
});

test('T4 ReviewersRound_ContenidoIgualAlSello_NoPideVuelta @story-8.217 @ac-3 — vuelto a lo revisado: un .js y un .ts no cuentan; un .py sí', () => {
  // el .ts se lee desde lib/change-kind.js; un lenguaje sin lector sigue contando como código
  const C = corridaRevisada('s-ft-8217-t4', { extra: { 'src/c.ts': 'export const c = 1;\n', 'src/d.py': 'c = 1\n' } });
  C.editar('src/a.js', A_CODIGO);
  C.editar('src/a.js', A_REVISADO);
  C.editar('src/c.ts', 'export const c = 2;\n');
  C.editar('src/c.ts', 'export const c = 1;\n');
  C.editar('src/d.py', 'c = 2\n');
  C.editar('src/d.py', 'c = 1\n');
  const r = C.ronda();
  assert.ok(r, 'la vuelta se pide por el .py');
  assert.deepStrictEqual(r.archivos, ['src/d.py']);
});

// ── Sólo comentarios no pide vuelta; sólo textos pide la vuelta chica ──
const B_TEXTO = "'use strict';\nmodule.exports = { n: 2, motivo: 'sin permiso' };\n";
test('T80b ReviewersRound_ComentarioCambiado_NoPideVuelta: el texto de un comentario cambiado, en un .ts, no reabre a los revisores', () => {
  const C = corridaRevisada('s-ft-80b', { extra: { 'src/c.ts': '// la constante\nexport const c = 1;\n' } });
  C.editar('src/c.ts', '// la constante de la prueba, explicada\nexport const c = 1;\n');
  assert.strictEqual(C.ronda(), null);
});

test('T80c ReviewersRound_SoloTextos_VueltaChica: un texto cambiado pide la vuelta chica; con la otra decisión, ninguna', () => {
  const C = corridaRevisada('s-ft-80c', { extra: { 'src/m.js': B_TEXTO } });
  C.editar('src/m.js', B_TEXTO.replace('sin permiso', 'no autorizado'));
  const r = C.ronda();
  assert.ok(r, 'la vuelta se pide');
  assert.deepStrictEqual(r.archivos, ['src/m.js']);
  assert.strictEqual(r.chica, true, JSON.stringify(r));
  // `next` lo dice al pedir la vuelta
  assert.match(salida(C.correr('pipeline.js', ['next'])), /Sólo cambiaron textos: es una vuelta chica/);
  assert.strictEqual(C.ronda({ textosConVueltaChica: false }), null, 'si el dueño elige que los textos no pidan vuelta');
  // un texto y una línea de código: la vuelta de siempre
  C.editar('src/b.js', B_CODIGO);
  const r2 = C.ronda();
  assert.deepStrictEqual(r2.archivos.sort(), ['src/b.js', 'src/m.js']);
  assert.strictEqual(r2.chica, undefined, JSON.stringify(r2));
});

test('T80j ReviewersRound_ArchivoGrande_CuentaComoCodigo: un archivo de más de 256 KiB no se lee en el gancho y cuenta como código', () => {
  const grande = `${B_TEXTO}${'const x = 1;\n'.repeat(22000)}`;
  const C = corridaRevisada('s-ft-80j', { extra: { 'src/g.js': grande } });
  C.editar('src/g.js', grande.replace('sin permiso', 'no autorizado'));
  const r = C.ronda();
  assert.deepStrictEqual(r && r.archivos, ['src/g.js']);
  assert.strictEqual(r.chica, undefined, JSON.stringify(r));
  // la comparación del sello tampoco lo lee: un comentario cambiado en un archivo grande cuenta como cambio
  const sello = require(path.join(SCRIPTS, 'lib', 'frozen-tree.js'));
  const g = (...a) => spawnSync('git', ['-C', C.codigo.repo, ...a], { encoding: 'utf8' }).stdout.trim();
  const blob = (txt) => { fs.writeFileSync(path.join(C.codigo.repo, 'src', 'g.js'), txt); g('add', 'src/g.js'); return g('write-tree'); };
  const antes = blob(grande);
  const despues = blob(grande.replace("'use strict';\n", "'use strict';\n// nota\n"));
  const c = sello.changed(C.codigo.repo, antes, despues, { comentarios: true });
  assert.ok(c.files.includes('src/g.js'), JSON.stringify(c));
  const chico = blob(B_TEXTO);
  const chicoConNota = blob(B_TEXTO.replace("'use strict';\n", "'use strict';\n// nota\n"));
  assert.deepStrictEqual(sello.changed(C.codigo.repo, chico, chicoConNota, { comentarios: true }).comentarios, ['src/g.js'], 'uno chico sí se lee');
});

test('T80d ReviewersRound_PedidaComoCodigo_NoSeAchica: lo ya pedido como código no se vuelve chico con un texto después', () => {
  const C = corridaRevisada('s-ft-80d', { extra: { 'src/m.js': B_TEXTO } });
  C.escribir(() => ({ otraVuelta: { round: 2, archivos: ['src/b.js'], desde: new Date(C.cierre + 500).toISOString() } }));
  C.editar('src/m.js', B_TEXTO.replace('sin permiso', 'no autorizado'));
  const r = C.ronda();
  assert.deepStrictEqual(r.archivos.sort(), ['src/b.js', 'src/m.js']);
  assert.strictEqual(r.chica, undefined, JSON.stringify(r));
});

/**
 * Los lanzamientos de los revisores de la vuelta `iter`, como los anota el gancho de cada lanzamiento: después del sello
 * de la vuelta, o antes con `antes` (un set pedido otra vez a mitad de la vuelta la vuelve a sellar).
 */
function lanzarRevisores(C, iter, { antes = false } = {}) {
  const reg = path.join(C.estado(), 'advisor-runs', `${C.sid}.jsonl`);
  const inicio = fs.readFileSync(reg, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.event === 'step5-start' && Number(l.iter) === 1).pop();
  const ts = new Date(antes ? Date.parse(inicio.ts) - 60000 : C.cierre - 200).toISOString();
  const nuevas = iter === 1 ? [] : [{ ts: new Date(C.cierre - 400).toISOString(), event: 'step5-start', iter, expected: inicio.expected }];
  for (const a of inicio.expected) nuevas.push({ ts, advisor: a });
  fs.appendFileSync(reg, `${nuevas.map((l) => JSON.stringify(l)).join('\n')}\n`);
}

/** La foto de la vuelta 1, de antes del cierre, como la deja el arnés al lanzar el último revisor, y sus lanzamientos. */
function conFotoDeLaVuelta(C, rels, { antes = false } = {}) {
  const abs = rels.map((r) => path.join(C.codigo.repo, r));
  C.escribir(() => ({ iterations: { 1: { ts: new Date(C.cierre - 500).toISOString(), filesSnapshot: abs } }, filesTouched: abs }));
  lanzarRevisores(C, 1, { antes });
}

test('T80f SmartReloop_SoloTextos_VueltaChica: con sólo textos cambiados vuelve el revisor de seguridad; con código, el set de siempre', () => {
  const C = corridaRevisada('s-ft-80f', { extra: { 'src/m.js': B_TEXTO } });
  conFotoDeLaVuelta(C, ['src/a.js', 'src/b.js', 'src/m.js']);
  C.editar('src/m.js', B_TEXTO.replace('sin permiso', 'no autorizado'));
  const v = C.vuelta(2);
  assert.strictEqual(v.r.status, 0, salida(v.r));
  assert.strictEqual(v.json.mode, 'small-round', salida(v.r));
  assert.deepStrictEqual(v.json.rerun, ['tycon-plugin-security-basics']);
  assert.ok(v.json.skipped.length > 0 && v.json.skipped.every((s) => /textos/.test(s.reason)), JSON.stringify(v.json.skipped));
  C.editar('src/b.js', B_CODIGO);
  const v2 = C.vuelta(2);
  assert.strictEqual(v2.r.status, 0, salida(v2.r));
  assert.notStrictEqual(v2.json.mode, 'small-round', salida(v2.r));
});

test('T80i SmartReloop_RevisorLanzadoAntesDelSello_NoAchica: si un revisor no leyó el sello, ni se cierra sola ni es chica', () => {
  // el set se pidió otra vez a mitad de la vuelta: el sello trae un arreglo que los revisores lanzados antes no vieron
  for (const [nombre, editar] of [['un texto', (C) => C.editar('src/m.js', B_TEXTO.replace('sin permiso', 'no autorizado'))],
    ['un comentario', (C) => C.editar('src/m.js', B_TEXTO.replace("'use strict';\n", "'use strict';\n// el motivo\n"))]]) {
    const C = corridaRevisada(`s-ft-80i-${nombre.length}`, { extra: { 'src/m.js': B_TEXTO } });
    conFotoDeLaVuelta(C, ['src/a.js', 'src/b.js', 'src/m.js'], { antes: true });
    editar(C);
    const v = C.vuelta(2);
    assert.strictEqual(v.r.status, 0, salida(v.r));
    assert.notStrictEqual(v.json.mode, 'small-round', `${nombre}: ${salida(v.r)}`);
    assert.ok(!v.json.no_code_delta, `${nombre}: la vuelta no se cierra sola`);
    assert.ok(v.json.rerun.length > 1, `${nombre}: ${JSON.stringify(v.json.rerun)}`);
  }
});

test('T80g Tope_VueltaChica_PasaSinFirma: pasado el tope, sólo textos se sirve sin firma y queda anotado; código pide la vuelta extra', () => {
  const tope = { '.tycon/advisors.yaml': 'review:\n  max_rounds: 1\n' };
  // el tope del repo se lee de lo commiteado
  const commitearElTope = (X) => {
    for (const a of [['add', '.tycon/advisors.yaml'], ['commit', '-qm', 'tope']]) {
      const g = spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-C', X.codigo.repo, ...a], { encoding: 'utf8' });
      assert.strictEqual(g.status, 0, g.stderr);
    }
  };
  const C = corridaRevisada('s-ft-80g', { extra: { 'src/m.js': B_TEXTO, ...tope } });
  commitearElTope(C);
  conFotoDeLaVuelta(C, ['src/a.js', 'src/b.js', 'src/m.js']);
  C.editar('src/m.js', B_TEXTO.replace('sin permiso', 'no autorizado'));
  const v = C.vuelta(2);
  assert.strictEqual(v.r.status, 0, salida(v.r));
  assert.strictEqual(v.json.mode, 'small-round', salida(v.r));
  assert.match(v.r.stderr, /pasa el tope de 1 como vuelta chica/);
  assert.ok(gatesDe(C).some((g) => g.name === 'small-round' && g.status === 'ok'), 'la vuelta chica queda anotada');
  const C2 = corridaRevisada('s-ft-80g2', { extra: tope });
  commitearElTope(C2);
  conFotoDeLaVuelta(C2, ['src/a.js', 'src/b.js']);
  C2.editar('src/b.js', B_CODIGO);
  const v2 = C2.vuelta(2);
  assert.strictEqual(v2.r.status, 3, salida(v2.r));
  assert.match(v2.r.stderr, /Llegaste al tope de 1/);
  assert.ok(!gatesDe(C2).some((g) => g.name === 'small-round'), 'el código no pasa como vuelta chica');
  // con un crítico de seguridad abierto, la vuelta chica tampoco pasa el tope: lo decide una persona
  const C3 = corridaRevisada('s-ft-80g3', { extra: { 'src/m.js': B_TEXTO, ...tope } });
  commitearElTope(C3);
  conFotoDeLaVuelta(C3, ['src/a.js', 'src/b.js', 'src/m.js']);
  const corridas = path.join(C3.codigo.repo, '.advisors', 'pipeline-runs');
  const run = path.join(corridas, fs.readdirSync(corridas)[0]);
  fs.writeFileSync(path.join(run, 'findings.json'), JSON.stringify([{ rule_id: 'SEC-C1', severity: 'CRITICAL', advisor: 'tycon-plugin-security-basics', file: 'src/m.js', disposition: 'open' }]));
  C3.editar('src/m.js', B_TEXTO.replace('sin permiso', 'no autorizado'));
  const v3 = C3.vuelta(2);
  assert.strictEqual(v3.r.status, 3, salida(v3.r));
  assert.match(v3.r.stderr, /SEC-C1/);
  assert.ok(!gatesDe(C3).some((g) => g.name === 'small-round'), 'con un crítico abierto no pasa como vuelta chica');
});

// Caso: tras la última vuelta permitida sólo cambiaron pruebas E2E y la historia. El portón de «Preparar» lo contaba como
// código sin revisar y pedía otra vuelta; el re-loop la negaba por el tope y hacía falta la firma del dueño para una vuelta
// que salía vacía. Una vuelta sin código se cierra sola: sin tope, sin firma y sin nota de repensar.
// 🔴 Falla con: la vuelta sin código frenada por el tope (sale 3), o una firma de vuelta extra anotada.
test('Tope_VueltaSinCodigo_SeCierraSolaSinFirma: pasado el tope, sólo pruebas E2E y la historia se cierran solas', () => {
  const C = corridaRevisada('s-ft-a66', { extra: { '.tycon/advisors.yaml': 'review:\n  max_rounds: 1\n' } });
  for (const a of [['add', '.tycon/advisors.yaml'], ['commit', '-qm', 'tope']]) {
    const g = spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-C', C.codigo.repo, ...a], { encoding: 'utf8' });
    assert.strictEqual(g.status, 0, g.stderr);
  }
  conFotoDeLaVuelta(C, ['src/a.js', 'src/b.js']);
  C.editar('tests/e2e/flujo.spec.ts', "test('flujo', async () => { expect(1).toBe(1); });\n");
  fs.writeFileSync(C.story, fs.readFileSync(C.story, 'utf8').replace('- hoy: escrita', '- hoy: escrita\n- después: pruebas E2E'));
  const v = C.vuelta(2);
  assert.strictEqual(v.r.status, 0, salida(v.r));
  assert.strictEqual(v.json.no_code_delta, true, salida(v.r));
  assert.deepStrictEqual(v.json.rerun, []);
  assert.ok(!gatesDe(C).some((g) => g.name === 'extra-round' && g.iter !== VUELTA_YA_USADA), 'una vuelta sin código no pide firma');
  // el código, en cambio, sigue frenando en el tope
  C.editar('src/b.js', B_CODIGO);
  const v2 = C.vuelta(3);
  assert.strictEqual(v2.r.status, 3, salida(v2.r));
  assert.match(v2.r.stderr, /Llegaste al tope de 1/);
});

// El otro lado: el portón de «Preparar» usa el lector del re-loop y, de lo que el re-loop no revisa, perdona sólo lo que
// no se ejecuta: una prueba del proyecto cambiada después de la vuelta no pide otra. El código, una nota .md suelta (puede
// ser la instrucción de un agente), la configuración y la historia siguen por sus reglas.
// 🔴 Falla con: una prueba E2E cambiada después de la vuelta que frena, o un .js o una nota .md que no frenan.
test('PrepareCommit_PruebasDespuesDeLaVuelta_NoFrenan: el mismo lector de código que el re-loop', () => {
  const C = corrida('s-ft-a66-b');
  C.vuelta();
  fs.mkdirSync(path.join(C.codigo.repo, 'tests', 'e2e'), { recursive: true });
  fs.writeFileSync(path.join(C.codigo.repo, 'tests', 'e2e', 'flujo.spec.ts'), "test('flujo', () => {});\n");
  let r = prepararCommit(C);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  assert.match(salida(r), /no se ejecuta[^\n]*tests\/e2e\/flujo\.spec\.ts/, salida(r));
  // una nota suelta, la configuración de una herramienta y el código siguen frenando
  fs.mkdirSync(path.join(C.codigo.repo, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(C.codigo.repo, 'docs', 'notas.md'), '# notas\n');
  fs.writeFileSync(path.join(C.codigo.repo, 'package.json'), '{"scripts":{"test":"true"}}\n');
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'b.js'), 'module.exports = 3;\n');
  r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /package\.json/);
  assert.match(salida(r), /src\/b\.js/);
  assert.match(salida(r), /docs\/notas\.md/);
  assert.doesNotMatch(salida(r), /· tests\/e2e\/flujo\.spec\.ts/);
});

// Pasado el tope, la coordinadora no firma sola un cambio de código. «Preparar»
// dice las tres salidas: volver a lo revisado (con los comandos), llevarlo a una historia de arreglo, o la vuelta extra
// que firma el dueño.
// 🔴 Falla con: el aviso que sólo manda a otra vuelta, comandos que no vuelven a lo revisado, o un `$` que se expande.
test('PrepareCommit_PastTheCap_RestoreToReviewed: pasado el tope, los comandos para volver a lo revisado', () => {
  const C = corrida('s-ft-s254-tope', { antesDeArrancar: (codigo) => {
    fs.mkdirSync(path.join(codigo.repo, '.tycon'), { recursive: true });
    fs.writeFileSync(path.join(codigo.repo, '.tycon', 'advisors.yaml'), 'review:\n  max_rounds: 1\n');
    for (const a of [['add', '.tycon/advisors.yaml'], ['commit', '-qm', 'tope']]) {
      const g = spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-C', codigo.repo, ...a], { encoding: 'utf8' });
      assert.strictEqual(g.status, 0, g.stderr);
    }
  } });
  assert.strictEqual(C.vuelta(1).r.status, 0);
  // un arreglo después de la última vuelta: un .js cambiado, uno nuevo sin agregar y uno con `$` en el nombre
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'b.js'), 'module.exports = 3;\n');
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'c.js'), 'module.exports = 4;\n');
  fs.writeFileSync(path.join(C.codigo.repo, 'src', '$HOME`id`.js'), 'module.exports = 5;\n');
  const r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /Pasaste el tope de 1 vuelta/, salida(r));
  assert.match(salida(r), /historia de arreglo/);
  assert.match(salida(r), /--extra-round[^\n]*(\n[^\n]*)?una persona/);
  const comandos = salida(r).split('\n').map((l) => l.trim()).filter((l) => /^git -C /.test(l));
  assert.ok(comandos.some((l) => / stash push --include-untracked /.test(l)), salida(r));
  // los comandos, tal cual y con el shell, guardan el cambio y vuelven a lo revisado; el `$` no se expande
  for (const l of comandos) execFileSync('bash', ['-c', l], { stdio: 'ignore', env: { ...process.env, HOME: C.home } });
  assert.strictEqual(fs.existsSync(path.join(C.codigo.repo, 'src', 'c.js')), false);
  assert.match(execFileSync('git', ['-C', C.codigo.repo, 'stash', 'show', '--include-untracked', '--name-only'], { encoding: 'utf8' }), /src\/\$HOME`id`\.js/);
  const despues = prepararCommit(C);
  assert.doesNotMatch(salida(despues), MISMATCH, salida(despues));
});

// Caso (T-857, R-14 de un cliente): pasado el tope, con la historia cambiada además del código, «Preparar» sugería
// `restore --source=<sello> … -- <historia>`, que el freno de escritura frena. Para la historia muestra lo revisado (sólo
// lee) y manda a Edit/Write; para el código, el stash y el restore de siempre.
// 🔴 Falla con: un renglón `git -C` que nombra la historia, sin el `show <sello>:` de la historia, o un renglón sugerido
// que el freno de escritura frena.
test('PrepareCommit_PastTheCap_StoryNotRestoredByConsole (T-857) — la historia vuelve con Edit/Write, no por consola', () => {
  const C = corrida('s-ft-t857-tope', { antesDeArrancar: (codigo) => {
    fs.mkdirSync(path.join(codigo.repo, '.tycon'), { recursive: true });
    fs.writeFileSync(path.join(codigo.repo, '.tycon', 'advisors.yaml'), 'review:\n  max_rounds: 1\n');
    for (const a of [['add', '.tycon/advisors.yaml'], ['commit', '-qm', 'tope']]) {
      const g = spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-C', codigo.repo, ...a], { encoding: 'utf8' });
      assert.strictEqual(g.status, 0, g.stderr);
    }
  } });
  // otra historia que estaba en lo revisado y después se borra: se juzga por cómo estaba en el sello
  fs.mkdirSync(path.join(C.historias.repo, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(C.historias.repo, 'docs', 'story-9.97-vieja.md'), '---\nstory: "9.97"\nstatus: done\n---\n# vieja\n');
  // seguida por git: un archivo suelto que desaparece es de otra sesión y no cuenta
  for (const a of [['add', 'docs/story-9.97-vieja.md'], ['commit', '-qm', 'una historia vieja']]) {
    const g = spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-C', C.historias.repo, ...a], { encoding: 'utf8' });
    assert.strictEqual(g.status, 0, g.stderr);
  }
  assert.strictEqual(C.vuelta(1).r.status, 0);
  fs.rmSync(path.join(C.historias.repo, 'docs', 'story-9.97-vieja.md'));
  const rel = path.relative(C.historias.repo, C.story).split(path.sep).join('/');
  // después de la última vuelta: el código y un criterio de la historia (no es papeleo)
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'b.js'), 'module.exports = 3;\n');
  fs.writeFileSync(C.story, `${fs.readFileSync(C.story, 'utf8')}\n## Acceptance Criteria extra\n\n9. un criterio nuevo\n`);
  // y otra historia que no estaba en lo revisado: tampoco se toca por consola
  fs.mkdirSync(path.join(C.historias.repo, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(C.historias.repo, 'docs', 'story-9.98-nueva.md'), '---\nstory: "9.98"\nstatus: draft\n---\n# nueva\n');
  const r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /Pasaste el tope de 1 vuelta/, salida(r));
  const comandos = salida(r).split('\n').map((l) => l.trim()).filter((l) => /^git -C /.test(l));
  const deLaHistoria = comandos.filter((l) => l.includes(rel));
  assert.ok(deLaHistoria.length === 1 && / show '[0-9a-f]{40,64}:/.test(deLaHistoria[0]), salida(r));
  const vieja = comandos.filter((l) => l.includes('story-9.97-vieja.md'));
  assert.ok(vieja.length === 1 && / show '[0-9a-f]{40,64}:docs\/story-9\.97-vieja\.md'/.test(vieja[0]), `la historia borrada se muestra, no se repone: ${salida(r)}`);
  assert.match(salida(r), /Edit\/Write/);
  assert.ok(comandos.some((l) => / stash push /.test(l) && l.includes('src/b.js')), salida(r));
  assert.ok(!comandos.some((l) => / (stash|restore) /.test(l) && l.includes(rel)), salida(r));
  assert.match(salida(r), /docs\/story-9\.98-nueva\.md no estaba en lo revisado[^\n]*Edit\/Write/, salida(r));
  assert.ok(!comandos.some((l) => l.includes('story-9.98-nueva.md')), salida(r));
  // ningún renglón sugerido escribe la historia por consola. Otro freno puede pararlos según dónde corra (el del código
  // sin carril, sin camino corto abierto): eso no es de esta prueba
  const bash = require(path.join(SCRIPTS, 'on-bash-write-gate.js'));
  const estado = tmp('ft-t857-estado-');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  for (const l of comandos) {
    const repo = l.match(/^git -C '([^']+)'/)[1];
    const b = bash.handle({ tool_name: 'Bash', session_id: 'sesion-t857', cwd: repo, tool_input: { command: l } }, { stateDir: estado, installedRoots: [] });
    assert.ok(!(b && b.block && b.block.includes('HISTORIA ESCRITA POR CONSOLA')), `${l}: ${b && b.block}`);
  }
  // en el mismo laboratorio, la sugerencia de antes (reponer la historia desde el sello) frena: la prueba no pasa de vacío
  const sello = deLaHistoria[0].match(/ show '([0-9a-f]{40,64}):/)[1];
  const viejo = `git -C '${C.historias.repo}' restore --source=${sello} --staged --worktree -- '${rel}'`;
  const bv = bash.handle({ tool_name: 'Bash', session_id: 'sesion-t857', cwd: C.historias.repo, tool_input: { command: viejo } }, { stateDir: estado, installedRoots: [] });
  assert.ok(bv && bv.block && bv.block.includes('HISTORIA ESCRITA POR CONSOLA'), JSON.stringify(bv));
});

// Caso: al abrir una historia de arreglo, el arnés le agrega a la que sigue su enlace `followed_up_by:` en el encabezado;
// después de la tercera vuelta, ese renglón pedía una cuarta que no existe. Es papeleo, como para la revisión del plan.
test('T35 StoryPaperwork_FollowedUpBy_IsPaperwork — el enlace a la historia que la sigue; otro campo del encabezado cuenta', () => {
  const base = ['---', 'story: "9.9"', 'title: "x"', 'status: review', '---', '# h', '', '## Acceptance Criteria', '', '1. algo', ''].join('\n');
  const conEnlace = base.replace('status: review\n', 'status: review\nfollowed_up_by:\n  - id: "9.10"\n    date: "2026-11-20"\n    summary: "el arreglo"\n');
  const aLaMisma = base.replace('status: review\n', 'status: review\nfollowed_up_by:\n- id: "9.10"\n  type: "gap-fill"\n');
  assert.strictEqual(ft().sinPapeleoDeLaHistoria(conEnlace), ft().sinPapeleoDeLaHistoria(base));
  assert.strictEqual(ft().sinPapeleoDeLaHistoria(aLaMisma), ft().sinPapeleoDeLaHistoria(base));
  // otro campo del encabezado, o uno que viene después del enlace, sigue contando
  assert.notStrictEqual(ft().sinPapeleoDeLaHistoria(base.replace('title: "x"', 'title: "y"')), ft().sinPapeleoDeLaHistoria(base));
  const despues = conEnlace.replace('---\n# h', 'files_to_modify:\n  - src/a.js\n---\n# h');
  assert.notStrictEqual(ft().sinPapeleoDeLaHistoria(despues), ft().sinPapeleoDeLaHistoria(base));
  // una clave que no es del enlace, escondida con sangría dentro de él, cuenta
  const escondida = conEnlace.replace('    summary: "el arreglo"\n', '    summary: "el arreglo"\n  files_to_create:\n    - src/b.js\n');
  assert.notStrictEqual(ft().sinPapeleoDeLaHistoria(escondida), ft().sinPapeleoDeLaHistoria(base));
});

// Caso: en un producto con la historia y el código en el mismo repo, la corrida en una copia de trabajo
// (worktree) y la historia nombrada en la copia principal. Después de la tercera vuelta sólo cambió el papeleo de la
// historia en la copia (el registro de cambios y la sección de seguimientos, nueva), y el freno la contaba como código.
test('T36 PrepareCommit_StoryInAnotherCopyOfTheRepo_PaperworkStillPaperwork — la misma historia en otra copia del repo', () => {
  const base = tmp('ft-copia-');
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.symlinkSync(RAIZ, path.join(home, '.claude', 'agent-skills'));
  fs.symlinkSync(RAIZ, path.join(home, '.claude', 'tycon-harness'));
  const historia = ['---', 'story: "9.9"', 'title: "sello"', 'status: ready-for-dev', 'files_to_modify:', '  - src/a.js', '---',
    '# Story 9.9', '', '## Acceptance Criteria', '', '1. **Given** algo, **Then** resultado.', '', '### Tests', '',
    '| ID | Test | AC | Nivel | Escenario | Esperado |', '|---|---|---|---|---|---|', '| T1 | `a.caso1` | 1 | unit | x | y |', '',
    '## Tasks / Subtasks', '', '- [ ] Task 1: hacerlo (AC: 1)', '', '## Change Log', '', '- hoy: escrita', ''].join('\n');
  const uno = repoDeJuguete('uno', { 'stories/story-9.9-sello.md': historia, 'src/a.js': 'module.exports = 1;\n' });
  const copia = path.join(base, 'uno--wt-9.9');
  uno.git('worktree', 'add', '-q', '-b', 'wt/9.9', copia);
  const enLaPrincipal = path.join(uno.repo, 'stories', 'story-9.9-sello.md');
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CODE_SESSION_ID: 's-ft36', TYCON_LANE_LLM: '0', TYCON_HOME: '', TYCON_TIME_TRACKING: 'none', TYCON_MUTATION_CHECK: 'off' };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID']) delete env[k];
  const correr = (script, args) => spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { encoding: 'utf8', env, input: '', cwd: copia });
  const r0 = correr('pipeline.js', ['start', '--story', enLaPrincipal, '--repo', copia, '--brief']);
  assert.strictEqual(r0.status, 0, salida(r0));
  const v = correr('pipeline.js', ['advisors', '--story', enLaPrincipal, '--repo', copia, '--files', 'src/a.js', '--iter', '1']);
  assert.strictEqual(v.status, 0, salida(v));
  // en la copia: entradas nuevas en el registro y la sección de seguimientos que escribe «Hallazgos», por primera vez
  const enLaCopia = path.join(copia, 'stories', 'story-9.9-sello.md');
  fs.writeFileSync(enLaCopia, `${fs.readFileSync(enLaCopia, 'utf8')}- después: revisores, vuelta 1\n${SEGUIMIENTOS}`);
  let r = correr('marker.js', ['complete-step', 'prepare-commit', '--out-of-order']);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  // un criterio cambiado en la copia sigue contando
  fs.writeFileSync(enLaCopia, fs.readFileSync(enLaCopia, 'utf8').replace('**Then** resultado.', '**Then** otro resultado.'));
  r = correr('marker.js', ['complete-step', 'prepare-commit', '--out-of-order']);
  assert.match(salida(r), MISMATCH, salida(r));
});

// Caso: después de la tercera vuelta, «Probar en vivo» marcó un criterio con
// `@sin-pantalla` y pedía una cuarta vuelta. La marca de pantalla de un criterio es papeleo; el texto del criterio, no.
test('T37 StoryPaperwork_ScreenMarkOnCriterion_IsPaperwork — @sin-pantalla suelta; @pantalla, una marca pegada y el texto siguen contando', () => {
  const base = ['---', 'story: "9.9"', 'status: review', '---', '# h', '', '## Acceptance Criteria', '', '1. **Given** algo, **Then** resultado.', '', '## Tasks', ''].join('\n');
  for (const marca of [' `@sin-pantalla`', ' @sin-pantalla']) {
    assert.strictEqual(ft().sinPapeleoDeLaHistoria(base.replace('resultado.', `resultado.${marca}`)), ft().sinPapeleoDeLaHistoria(base), marca);
  }
  assert.notStrictEqual(ft().sinPapeleoDeLaHistoria(base.replace('resultado.', 'otro resultado. @sin-pantalla')), ft().sinPapeleoDeLaHistoria(base));
  // `@pantalla` (agregarla o cambiarla) y una marca pegada a otra palabra cuentan
  const conPantalla = base.replace('resultado.', 'resultado. @pantalla');
  assert.notStrictEqual(ft().sinPapeleoDeLaHistoria(conPantalla), ft().sinPapeleoDeLaHistoria(base));
  assert.notStrictEqual(ft().sinPapeleoDeLaHistoria(conPantalla.replace('@pantalla', '@sin-pantalla')), ft().sinPapeleoDeLaHistoria(conPantalla));
  assert.notStrictEqual(ft().sinPapeleoDeLaHistoria(base.replace('resultado.', 'resultado@sin-pantallax.')), ft().sinPapeleoDeLaHistoria(base));
  // fuera de los criterios, la palabra no se toca
  assert.notStrictEqual(ft().sinPapeleoDeLaHistoria(base.replace('## Tasks\n', '## Tasks\n\n- usar @sin-pantalla\n')), ft().sinPapeleoDeLaHistoria(base));
});

// Caso: después de la tercera vuelta, un control de la historia pidió cambiar la columna «Bloquea» del archivo de
// intención (`<historia>.intent.md`) de «sólo T14» a «no», y esa palabra pedía una cuarta vuelta. Las tablas de ese
// archivo son el registro de lo preguntado y lo decidido: papeleo. Su encabezado (el objetivo y los resultados) cuenta.
test('T38 Changed_IntentFile_TablesArePaperwork_HeaderCounts — el archivo de intención de la historia', () => {
  // 🔴 mutación: sacar la rama del archivo de intención en changed (entonces la respuesta cuenta como código).
  const intencion = ['---', 'id: story-9.9-sello', 'status: draft', 'objective: "que algo pase"', 'outcomes:', '  - "resultado uno"', '---', '',
    '# Sello', '', '## Preguntas abiertas', '', '| # | Pregunta | Bloquea | Estado | Respuesta |', '|---|---|---|---|---|',
    '| Q1 | ¿Algo? | sólo T14 | abierta | |', ''].join('\n');
  // la historia en `stories/`, como en los productos con la historia y el código en el mismo repo (`specs/` ya es papeleo)
  const R = repoDeJuguete('intencion', { 'stories/story-9.9-sello.md': '---\nstory: "9.9"\n---\n# 9.9\n', 'stories/story-9.9-sello.intent.md': intencion, 'src/a.js': '1;\n' });
  const rel = 'stories/story-9.9-sello.md';
  const relI = 'stories/story-9.9-sello.intent.md';
  const antes = ft().seal(R.repo).tree;
  const archivo = path.join(R.repo, relI);
  const cambiar = (de, a) => fs.writeFileSync(archivo, reemplazarTexto(fs.readFileSync(archivo, 'utf8'), de, a));
  const d = () => ft().changed(R.repo, antes, ft().seal(R.repo).tree, { storyRel: rel });
  cambiar('| sólo T14 | abierta | |', '| no | contestada | Sí, con lo que dijo el dueño. |');
  cambiar('status: draft', 'status: approved');
  assert.deepStrictEqual([d().files, d().papeleo], [[], [relI]]);
  // el objetivo o un resultado cambiado cuenta
  cambiar('"resultado uno"', '"resultado distinto"');
  assert.deepStrictEqual(d().files, [relI]);
});

// Lo que no se ejecuta no pide otra vuelta (una imagen suelta, la guía o el informe de la historia en su carpeta qa), pero
// una instrucción para un agente o una imagen que compara una prueba visual sí: cambian lo que un agente hace o lo que la
// prueba acepta.
// 🔴 Falla con: una imagen suelta que frena, o una instrucción de un agente o una imagen de referencia que no frenan.
test('PrepareCommit_NoSeEjecuta_NoFrena_InstruccionesEImagenesDePrueba_Si', () => {
  const C = corrida('s-ft-noejec');
  C.vuelta();
  fs.mkdirSync(path.join(C.codigo.repo, 'docs', 'img'), { recursive: true });
  fs.writeFileSync(path.join(C.codigo.repo, 'docs', 'img', 'pantalla.png'), 'PNG');
  fs.mkdirSync(path.join(C.historias.repo, 'specs', 'qa'), { recursive: true });
  fs.writeFileSync(path.join(C.historias.repo, 'specs', 'qa', 'story-9.9-sello-informe.pdf'), 'PDF');
  let r = prepararCommit(C);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  const casos = [['skills/x/SKILL.md', '# haz esto\n'], ['CLAUDE.local.md', '# instrucciones\n'], ['tests/visual/__screenshots__/home.png', 'PNG2']];
  for (const [rel, txt] of casos) {
    const C2 = corrida(`s-ft-noejec-${rel.length}`);
    C2.vuelta();
    fs.mkdirSync(path.dirname(path.join(C2.codigo.repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(C2.codigo.repo, rel), txt);
    r = prepararCommit(C2);
    assert.strictEqual(r.status, 2, `${rel}: ${salida(r)}`);
    assert.match(salida(r), MISMATCH, `${rel}: ${salida(r)}`);
    assert.match(salida(r), new RegExp(rel.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')), rel);
  }
});

// ── La vuelta sin código: sólo con lo revisado visto, y pasado el tope sólo si «Preparar» pasaría ──
const dormirMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const conTopeCommiteado = (C, n) => {
  fs.mkdirSync(path.join(C.codigo.repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(C.codigo.repo, '.tycon', 'advisors.yaml'), `review:\n  max_rounds: ${n}\n`);
  for (const a of [['add', '.tycon/advisors.yaml'], ['commit', '-qm', 'tope']]) {
    const g = spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-C', C.codigo.repo, ...a], { encoding: 'utf8' });
    assert.strictEqual(g.status, 0, g.stderr);
  }
};
const editarConEvento = (C, rel, txt) => {
  const abs = path.join(C.codigo.repo, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, txt);
  C.escribir((m) => ({ filesTouched: [...new Set([...(m.filesTouched || []), abs])], fileEvents: [...(m.fileEvents || []), { path: abs, ts: new Date().toISOString() }] }));
};
const tocarLaHistoria = (C, t) => {
  fs.writeFileSync(C.story, fs.readFileSync(C.story, 'utf8').replace('- hoy: escrita', `- hoy: escrita\n- después: ${t}`));
  C.escribir((m) => ({ filesTouched: [...new Set([...(m.filesTouched || []), C.story])], fileEvents: [...(m.fileEvents || []), { path: C.story, ts: new Date().toISOString() }] }));
};

// Caso: la vuelta 1 se pidió y no se lanzó ningún revisor (la sesión se cortó); después sólo cambió la historia. La vuelta
// siguiente no puede cerrarse sola: nadie vio lo que se selló.
// 🔴 Falla con: la vuelta 2 cerrada sola (no_code_delta, sin revisores) sobre una vuelta 1 que nadie lanzó.
test('SmartReloop_VueltaPedidaSinLanzar_NoSeCierraSola', () => {
  const C = corrida('s-ft-sinlanzar');
  const archivo = path.join(C.estado(), 'active', `${C.sid}.json`);
  const escribir = (cambios) => { const m = JSON.parse(fs.readFileSync(archivo, 'utf8')); fs.writeFileSync(archivo, JSON.stringify({ ...m, ...cambios(m) }, null, 2)); };
  escribir((m) => ({ stepScheme: 2, stepsCompleted: [...new Set([...(m.stepsCompleted || []), 'start', 'validate-story', 'plan', 'approve-plan', 'implement', 'run-tests'])] }));
  const a = path.join(C.codigo.repo, 'src', 'a.js');
  fs.writeFileSync(a, A_CODIGO);
  escribir(() => ({ filesTouched: [a], fileEvents: [{ path: a, ts: new Date().toISOString() }] }));
  dormirMs(50);
  // la vuelta 1 se pide y no se lanza ningún revisor
  assert.strictEqual(C.vuelta(1).r.status, 0);
  dormirMs(50);
  fs.writeFileSync(C.story, fs.readFileSync(C.story, 'utf8').replace('- hoy: escrita', '- hoy: escrita\n- después: algo'));
  escribir((m) => ({ filesTouched: [...new Set([...(m.filesTouched || []), C.story])], fileEvents: [...(m.fileEvents || []), { path: C.story, ts: new Date().toISOString() }] }));
  dormirMs(50);
  const v2 = C.vuelta(2);
  assert.strictEqual(v2.r.status, 0, salida(v2.r));
  assert.ok(!v2.json.no_code_delta, `se cerró sola sobre una vuelta que nadie lanzó: ${salida(v2.r).slice(0, 300)}`);
  assert.ok((v2.json.rerun || []).length > 0, JSON.stringify(v2.json.rerun));
});

// Caso: pasado el tope, cambió código; la vuelta frena. Una foto «al lanzar» tomada a mano no tapa ese código: sin el
// sello de esa vuelta no se toma, y la vuelta sin código siguiente no sella el código sin firma.
// 🔴 Falla con: `snapshot-iter N --at-launch` que escribe una foto sin el sello de la vuelta N, o «Preparar» que pasa con
//    el código cambiado después de la última vuelta revisada.
test('Tope_FotoAMano_NoTapaCodigo', () => {
  const C = corridaRevisada('s-ft-fotoamano', { extra: { '.tycon/advisors.yaml': 'review:\n  max_rounds: 1\n' } });
  conTopeCommiteado(C, 1);
  conFotoDeLaVuelta(C, ['src/a.js', 'src/b.js']);
  dormirMs(1100);
  editarConEvento(C, 'src/b.js', B_CODIGO);
  dormirMs(50);
  assert.strictEqual(C.vuelta(2).r.status, 3, 'el código pasado el tope frena');
  const s = C.correr('marker.js', ['snapshot-iter', '2', '--at-launch']);
  assert.notStrictEqual(s.status, 0, `la foto a mano se tomó sin el sello de la vuelta 2: ${salida(s)}`);
  assert.ok(!(C.marcador().fotosAlLanzar || {})['2'], 'no quedó la foto');
  dormirMs(50);
  tocarLaHistoria(C, 'dos');
  dormirMs(50);
  const v3 = C.vuelta(3);
  assert.strictEqual(v3.r.status, 3, `la vuelta se cerró sola con código sin revisar: ${salida(v3.r).slice(0, 400)}`);
});

// Pasado el tope, lo que se ejecuta y no es código por su extensión (la configuración de una herramienta, un workflow,
// un Dockerfile, una vista) no pasa como vuelta sin código: «Preparar» lo frena, y la vuelta tampoco lo sella sola.
// 🔴 Falla con: la vuelta que se cierra sola pasado el tope con uno de esos archivos cambiado.
test('Tope_LoQueSeEjecuta_NoPasaComoVueltaSinCodigo', () => {
  for (const [rel, txt] of [['package.json', '{"scripts":{"postinstall":"true"}}\n'], ['.github/workflows/deploy.yml', 'on: push\n'],
    ['Dockerfile', 'FROM scratch\n'], ['appsettings.json', '{"AllowedHosts":"*"}\n']]) {
    const C = corridaRevisada(`s-ft-ejec-${rel.length}`, { extra: { '.tycon/advisors.yaml': 'review:\n  max_rounds: 1\n' } });
    conTopeCommiteado(C, 1);
    conFotoDeLaVuelta(C, ['src/a.js', 'src/b.js']);
    dormirMs(1100);
    editarConEvento(C, rel, txt);
    dormirMs(50);
    const v = C.vuelta(2);
    assert.strictEqual(v.r.status, 3, `${rel}: ${salida(v.r).slice(0, 400)}`);
    assert.match(v.r.stderr, /tope de 1/, rel);
  }
});

const carpetaDeLaCorridaDe = (C) => { const d = path.join(C.codigo.repo, '.advisors', 'pipeline-runs'); return path.join(d, fs.readdirSync(d)[0]); };
const lanzarYa = (C, nombres) => { for (const a of nombres) fs.appendFileSync(path.join(C.estado(), 'advisor-runs', `${C.sid}.jsonl`), `${JSON.stringify({ ts: new Date().toISOString(), advisor: a })}\n`); };

// Caso: la vuelta 2 se pidió (con un arreglo en el sello) y no se lanzó entera; el orquestador corrió `snapshot-iter 2`
// como dice el flujo; después sólo cambió la historia. La vuelta 3 no se cierra sola: la ronda 2 no la vio entera nadie.
// 🔴 Falla con: la vuelta 3 cerrada sola (pasado el tope, sin firma) sobre una ronda que nadie lanzó o lanzó a medias.
test('SmartReloop_RondaIncompletaConFotoDeSiempre_NoSeCierraSola', () => {
  for (const lanzados of [0, 1]) {
    const C = corridaRevisada(`s-ft-incompleta-${lanzados}`, { extra: { '.tycon/advisors.yaml': 'review:\n  max_rounds: 2\n' } });
    conTopeCommiteado(C, 2);
    conFotoDeLaVuelta(C, ['src/a.js', 'src/b.js']);
    dormirMs(1100);
    editarConEvento(C, 'src/b.js', B_CODIGO);
    dormirMs(50);
    const v2 = C.vuelta(2);
    assert.strictEqual(v2.r.status, 0, salida(v2.r));
    dormirMs(50);
    lanzarYa(C, (v2.json.rerun || []).slice(0, lanzados));
    dormirMs(50);
    C.correr('marker.js', ['snapshot-iter', '2']);
    dormirMs(1100);
    tocarLaHistoria(C, 'uno');
    dormirMs(50);
    const v3 = C.vuelta(3);
    assert.ok(!v3.json.no_code_delta, `lanzados ${lanzados}: se cerró sola: ${salida(v3.r).slice(0, 300)}`);
    assert.strictEqual(v3.r.status, 3, `lanzados ${lanzados}: pasado el tope, sin firma: ${salida(v3.r).slice(0, 300)}`);
  }
});

// Pasado el tope, con nada abierto y algo cambiado después de la última vuelta revisada que «Preparar» cuenta, el tope
// no dice «no hace falta otra vuelta»: frena con las salidas, y la vuelta extra del dueño se puede pedir.
// 🔴 Falla con: el tope que sale 0 «sin nada abierto», o que niega --extra-round «porque no quedó nada abierto».
test('Tope_NadaAbiertoConCambios_NoEsCallejonSinSalida', () => {
  const C = corridaRevisada('s-ft-callejon', { extra: { '.tycon/advisors.yaml': 'review:\n  max_rounds: 1\n' } });
  conTopeCommiteado(C, 1);
  conFotoDeLaVuelta(C, ['src/a.js', 'src/b.js']);
  dormirMs(1100);
  editarConEvento(C, 'docs/notas.md', '# notas\n');
  dormirMs(50);
  fs.writeFileSync(path.join(carpetaDeLaCorridaDe(C), 'findings.json'), '[]\n');
  const v = C.vuelta(2);
  assert.strictEqual(v.r.status, 3, salida(v.r).slice(0, 400));
  assert.doesNotMatch(v.r.stderr, /no hace falta otra vuelta/);
  assert.match(v.r.stderr, /--extra-round/);
  const x = C.correr('pipeline.js', ['smart-reloop', '--story', C.story, '--repo', C.codigo.repo, '--files', 'src/a.js', '--iter', '2', '--extra-round']);
  assert.doesNotMatch(x.stderr, /no necesita la vuelta extra/, x.stderr.slice(0, 400));
});

// Adentro de una carpeta que la app compila, «Preparar» perdona sólo un archivo con nombre de prueba: una carpeta `test/`
// o `specs/` ahí puede ser una ruta de la app, y `*Test.cs` fuera de un proyecto de pruebas es código.
// 🔴 Falla con: `app/api/test/route.ts` (una ruta que la app sirve) perdonado como prueba.
test('PrepareCommit_PruebaPorCarpetaEnLaApp_Frena', () => {
  for (const [rel, frena] of [['app/api/test/route.ts', true], ['pages/test/index.tsx', true], ['src/Domain/LabTest.cs', true],
    ['src/specs/build.ts', true], ['src/__tests__/a.test.ts', false], ['src/Proyecto.Tests/FooTests.cs', false]]) {
    const C = corrida(`s-ft-n3-${rel.length}-${frena ? 1 : 0}`);
    C.vuelta();
    fs.mkdirSync(path.dirname(path.join(C.codigo.repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(C.codigo.repo, rel), 'export const x = 1;\n');
    const r = prepararCommit(C);
    if (frena) assert.match(salida(r), MISMATCH, `${rel}: ${salida(r).slice(0, 300)}`);
    else assert.doesNotMatch(salida(r), MISMATCH, `${rel}: ${salida(r).slice(0, 300)}`);
  }
});

// Caso: la vuelta 2 se pidió (con un arreglo en el sello) y nadie la lanzó; se tomó a mano la foto de una vuelta 3 que
// nunca se pidió; después sólo cambió la historia. La vuelta 4 no pasa el tope sola: la ronda base no consta vista.
// 🔴 Falla con: la vuelta 4 cerrada sola pasado el tope, sin firma, sobre un arreglo que nadie revisó.
test('Tope_FotoDeUnaVueltaQueNoExiste_NoPasaSola', () => {
  const C = corridaRevisada('s-ft-n8a', { extra: { '.tycon/advisors.yaml': 'review:\n  max_rounds: 2\n' } });
  conTopeCommiteado(C, 2);
  conFotoDeLaVuelta(C, ['src/a.js', 'src/b.js']);
  dormirMs(1100);
  editarConEvento(C, 'src/b.js', B_CODIGO);
  dormirMs(50);
  assert.strictEqual(C.vuelta(2).r.status, 0);
  dormirMs(50);
  C.correr('marker.js', ['snapshot-iter', '3']);
  dormirMs(1100);
  tocarLaHistoria(C, 'uno');
  dormirMs(50);
  const v4 = C.vuelta(4);
  assert.strictEqual(v4.r.status, 3, `la vuelta 4 pasó el tope sola: ${salida(v4.r).slice(0, 400)}`);
});

// Caso: pasado el tope, cambian una nota y la configuración; el dueño firma la vuelta extra, que sale con el revisor de
// seguridad y sella lo cambiado. Pedir el set otra vez sin --extra-round no la cierra sola: lo cambiado sigue sin revisar
// contra la última vuelta vista.
// 🔴 Falla con: el pedido repetido que sale 0 sin revisores, o la vuelta firmada sin revisores.
test('Tope_VueltaExtraFirmadaPedidaOtraVez_NoSeCierraSola', () => {
  const { conVentana } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'window-passed.js'));
  const C = corridaRevisada('s-ft-n8b', { extra: { '.tycon/advisors.yaml': 'review:\n  max_rounds: 1\n' } });
  conTopeCommiteado(C, 1);
  conFotoDeLaVuelta(C, ['src/a.js', 'src/b.js']);
  dormirMs(1100);
  editarConEvento(C, 'docs/notas.md', '# notas\n');
  editarConEvento(C, 'package.json', '{ "scripts": { "postinstall": "node x.js" } }\n');
  dormirMs(50);
  fs.writeFileSync(path.join(carpetaDeLaCorridaDe(C), 'findings.json'), '[]\n');
  assert.strictEqual(C.vuelta(2).r.status, 3, 'el tope frena con las salidas');
  const env = { ...process.env, HOME: C.home, USERPROFILE: C.home, CLAUDE_CODE_SESSION_ID: C.sid, TYCON_LANE_LLM: '0', TYCON_HOME: '', TYCON_TIME_TRACKING: 'none', TYCON_MUTATION_CHECK: 'off' };
  for (const k of ['NODE_TEST_CONTEXT', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID']) delete env[k];
  const f = spawnSync(process.execPath, [path.join(SCRIPTS, 'pipeline.js'), 'smart-reloop', '--story', C.story, '--repo', C.codigo.repo, '--files', 'src/a.js', '--iter', '2', '--extra-round'],
    { encoding: 'utf8', env: conVentana(env), input: '', cwd: C.codigo.repo });
  assert.strictEqual(f.status, 0, f.stderr.slice(0, 400));
  assert.ok(JSON.parse(f.stdout).rerun.length > 0, 'la vuelta firmada sale con revisores');
  dormirMs(50);
  const sin = C.vuelta(2);
  assert.ok(!(sin.r.status === 0 && sin.json.no_code_delta && !(sin.json.rerun || []).length), `el pedido repetido se cerró solo: ${salida(sin.r).slice(0, 400)}`);
});

// Caso: la vuelta 1 completa; cambia la configuración; se pide otra vez el set de la vuelta 1 (vuelve a sellar con esa
// etiqueta) y no se lanza; después sólo cambia la historia. La vuelta siguiente no pasa el tope sola: los revisores de la
// ronda base leyeron el primer sello, no el que trae el cambio.
// 🔴 Falla con: la vuelta que pasa el tope sin firma comparando contra el sello repetido que nadie leyó.
test('Tope_SelloRepetidoSinLanzar_NoPasaSola', () => {
  const C = corridaRevisada('s-ft-n9e2', { extra: { '.tycon/advisors.yaml': 'review:\n  max_rounds: 2\n' } });
  conTopeCommiteado(C, 2);
  conFotoDeLaVuelta(C, ['src/a.js', 'src/b.js']);
  fs.writeFileSync(path.join(carpetaDeLaCorridaDe(C), 'findings.json'), '[]\n');
  dormirMs(1100);
  editarConEvento(C, 'package.json', '{ "scripts": { "postinstall": "node x.js" } }\n');
  dormirMs(50);
  assert.strictEqual(C.correr('pipeline.js', ['advisors', '--story', C.story, '--repo', C.codigo.repo, '--files', 'src/a.js', 'src/b.js', '--iter', '1']).status, 0);
  dormirMs(1100);
  tocarLaHistoria(C, 'uno');
  C.escribir((m) => ({ filesTouchedAt: { ...(m.filesTouchedAt || {}), [C.story]: { ts: Date.now() } } }));
  dormirMs(50);
  const v2 = C.vuelta(2);
  assert.ok(!(v2.r.status === 0 && v2.json.no_code_delta && !(v2.json.rerun || []).length), `pasó sola: ${salida(v2.r).slice(0, 400)}`);
  assert.ok(!gatesDe(C).some((g) => g.name === 'no-code-round'), 'no queda la constancia de una vuelta sin código');
});

// Caso: vuelta 2 al tope, lanzada a medias, un arreglo por consola y, en el medio, un pedido de vuelta de otro repo sin
// --story. Pedir la vuelta 2 otra vez es una vuelta nueva (se lanzaron revisores desde que se sirvió): el pedido del otro
// repo no corta la cuenta.
// 🔴 Falla con: la vuelta 2 servida otra vez como «la misma» por el pedido del otro repo.
test('Rondas_PedidoDeOtroRepoEnElMedio_NoCortaLaCuenta', () => {
  const C = corridaRevisada('s-ft-n8c', { extra: { '.tycon/advisors.yaml': 'review:\n  max_rounds: 2\n' } });
  conTopeCommiteado(C, 2);
  conFotoDeLaVuelta(C, ['src/a.js', 'src/b.js']);
  dormirMs(1100);
  editarConEvento(C, 'src/b.js', B_CODIGO);
  dormirMs(50);
  const v2 = C.vuelta(2);
  assert.strictEqual(v2.r.status, 0, salida(v2.r));
  dormirMs(1100);
  lanzarYa(C, (v2.json.rerun || []).slice(0, -1));
  dormirMs(50);
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'b.js'), `${B_CODIGO}// arreglo de lo que dijeron\n`);
  const otro = repoDeJuguete('otro', { 'src/x.js': 'module.exports = 1;\n' });
  fs.writeFileSync(path.join(otro.repo, 'src', 'x.js'), 'module.exports = 2;\n');
  C.correr('pipeline.js', ['advisors', '--repo', otro.repo, '--files', 'src/x.js', '--iter', '1']);
  dormirMs(50);
  const v2b = C.vuelta(2);
  assert.strictEqual(v2b.r.status, 3, `la vuelta 2 se sirvió otra vez como la misma: ${salida(v2b.r).slice(0, 300)}`);
});

test('T80h Rethink_VueltaChica_SinNota: la tercera vuelta, si es chica, no pide la nota de repensar; con código, sí', () => {
  const tercera = (C) => {
    const abs = ['src/a.js', 'src/b.js', 'src/m.js'].map((r) => path.join(C.codigo.repo, r));
    const foto = { ts: new Date(C.cierre - 500).toISOString(), filesSnapshot: abs };
    C.escribir(() => ({ iterations: { 1: foto, 2: foto }, filesTouched: abs }));
    lanzarRevisores(C, 2);
  };
  const C = corridaRevisada('s-ft-80h', { extra: { 'src/m.js': B_TEXTO } });
  tercera(C);
  C.editar('src/m.js', B_TEXTO.replace('sin permiso', 'no autorizado'));
  const v = C.vuelta(3);
  assert.strictEqual(v.r.status, 0, salida(v.r));
  assert.strictEqual(v.json.mode, 'small-round', salida(v.r));
  const C2 = corridaRevisada('s-ft-80h2', { extra: { 'src/m.js': B_TEXTO } });
  tercera(C2);
  C2.editar('src/b.js', B_CODIGO);
  const v2 = C2.vuelta(3);
  assert.strictEqual(v2.r.status, 3, salida(v2.r));
  assert.match(salida(v2.r), /repens|nota/i);
});

test('T80e ReviewedTree_ComentarioCambiado_NoFrena_TextoSi: «Preparar el pull request» perdona un comentario cambiado y frena un texto', () => {
  const C = corridaRevisada('s-ft-80e');
  C.editar('src/a.js', A_REVISADO.replace('la suma de los dos', 'la suma de a y b'), { evento: false });
  const r = prepararCommit(C);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  const C2 = corridaRevisada('s-ft-80e2', { extra: { 'src/m.js': B_TEXTO } });
  C2.editar('src/m.js', B_TEXTO.replace('sin permiso', 'no autorizado'), { evento: false });
  const r2 = prepararCommit(C2);
  assert.strictEqual(r2.status, 2, salida(r2));
  assert.match(salida(r2), MISMATCH);
  assert.match(salida(r2), /src\/m\.js/);
});

test('T7 ReviewedTree_CodigoCambiado_SigueFrenando @story-8.217 @ac-5 — una línea de código cambiada frena como hoy', () => {
  const C = corridaRevisada('s-ft-8217-t7');
  C.editar('src/a.js', A_CODIGO, { evento: false });
  const r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), MISMATCH, salida(r));
  assert.match(salida(r), /src\/a\.js/);
  assert.ok(gatesDe(C).some((g) => g.name === 'reviewed-tree-mismatch'));
});

test('T19 ReviewersRound_ConsolaYLuegoComentario_PideVuelta @story-8.217 @ac-13 — se compara el disco con lo revisado, no con la edición anterior', () => {
  const C = corridaRevisada('s-ft-8217-t19');
  // código por consola, sin evento; después una edición que sólo mueve el comentario de ese código
  C.editar('src/a.js', A_CODIGO, { evento: false });
  C.editar('src/a.js', A_CODIGO.replace('// la suma de los dos\nconst a = 1;\nconst b = 3;\n', 'const a = 1;\nconst b = 3;\n// la suma de los dos\n'));
  const r = C.ronda();
  assert.ok(r && r.archivos.includes('src/a.js'), JSON.stringify(r));
});

test('T20 ReviewedTree_ConsolaSinEvento_Frena @story-8.217 @ac-14 — un cambio de código por consola, sin evento, frena', () => {
  const C = corridaRevisada('s-ft-8217-t20');
  C.editar('src/b.js', B_CODIGO, { evento: false });
  const r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /src\/b\.js/);
});

test('T22 ReviewersRound_NoComparable_PideVuelta @story-8.217 @ac-15 — lo que no se puede comparar cuenta', () => {
  // archivo nuevo (no está en el sello)
  let C = corridaRevisada('s-ft-8217-t22a');
  C.editar('src/nuevo.js', `${PRE_8217}// x\nmodule.exports = 1;\n`);
  assert.deepStrictEqual((C.ronda() || {}).archivos, ['src/nuevo.js'], 'nuevo');
  // permisos cambiados
  C = corridaRevisada('s-ft-8217-t22b');
  C.editar('src/a.js', A_MOVIDO);
  const beforeMode = ft().seal(C.codigo.repo).tree;
  fs.chmodSync(path.join(C.codigo.repo, 'src', 'a.js'), 0o755);
  // el disco de Windows no guarda el permiso de ejecución: ahí la edición es sólo el comentario movido
  assert.deepStrictEqual((C.ronda() || {}).archivos, process.platform === 'win32' ? undefined : ['src/a.js'], 'permisos');
  // anotado en el índice, la comparación de los sellos lo ve en todos los sistemas
  C.codigo.git('update-index', '--cacheinfo', `100755,${C.codigo.git('hash-object', '-w', 'src/a.js')},src/a.js`);
  assert.deepStrictEqual(ft().changed(C.codigo.repo, beforeMode, ft().seal(C.codigo.repo).tree, { comentarios: true }).files, ['src/a.js'], 'permisos en el sello');
  // vuelta de otra historia
  C = corridaRevisada('s-ft-8217-t22c');
  C.editar('src/a.js', A_MOVIDO);
  C.escribir(() => ({ storyId: '9.8' }));
  assert.deepStrictEqual((C.ronda() || {}).archivos, ['src/a.js'], 'otra historia');
  // vuelta sin historia
  C = corridaRevisada('s-ft-8217-t22d');
  C.editar('src/a.js', A_MOVIDO);
  const reg = path.join(C.estado(), 'frozen', 's-ft-8217-t22d', 'vueltas.jsonl');
  fs.writeFileSync(reg, fs.readFileSync(reg, 'utf8').split('\n').filter(Boolean).map((l) => JSON.stringify({ ...JSON.parse(l), story: null })).join('\n') + '\n');
  assert.deepStrictEqual((C.ronda() || {}).archivos, ['src/a.js'], 'story: null');
  // más de 20 archivos en la misma decisión
  C = corridaRevisada('s-ft-8217-t22e');
  C.editar('src/a.js', A_MOVIDO);
  for (let k = 0; k < 20; k++) C.editar(`src/otro-${k}.js`, `${PRE_8217}module.exports = ${k};\n`);
  assert.ok(((C.ronda() || {}).archivos || []).includes('src/a.js'), 'con 21 archivos no se mira ninguno');
});

test('T23 ReviewersRound_SelloSinCerrar_PideVuelta @story-8.217 @ac-16 — una vuelta lanzada y sin cerrar no perdona nada', () => {
  const C = corridaRevisada('s-ft-8217-t23');
  C.editar('src/a.js', A_CODIGO);
  // la vuelta 2 sella el arreglo y no cierra: después, sólo se mueve un comentario
  assert.strictEqual(C.vuelta(2).r.status, 0);
  // lanzada después del cierre de la vuelta 1 (la corrida de juguete fecha ese cierre un segundo adelante)
  const reg = path.join(C.estado(), 'frozen', 's-ft-8217-t23', 'vueltas.jsonl');
  const vs = fs.readFileSync(reg, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  vs[vs.length - 1].ts = new Date(C.cierre + 5000).toISOString();
  fs.writeFileSync(reg, vs.map((v) => JSON.stringify(v)).join('\n') + '\n');
  C.editar('src/a.js', A_CODIGO.replace('// la suma de los dos\nconst a = 1;\nconst b = 3;\n', 'const a = 1;\nconst b = 3;\n// la suma de los dos\n'));
  const r = C.ronda();
  assert.ok(r && r.archivos.includes('src/a.js'), JSON.stringify(r));
});

test('T24 ReviewedTree_SelloSinCerrar_NoPerdonaComentarios @story-8.217 @ac-16 — con la última vuelta sin cerrar, el segundo freno frena', () => {
  const C = corridaRevisada('s-ft-8217-t24', { cerrar: false });
  C.editar('src/a.js', A_MOVIDO, { evento: false });
  const r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /src\/a\.js/);
});

test('T26 ReviewersRound_LectorFalla_PideVuelta @story-8.217 @ac-18 — si el lector lanza, el archivo cuenta y queda en hook-errors.log', () => {
  const C = corridaRevisada('s-ft-8217-t26');
  C.editar('src/a.js', A_MOVIDO);
  const ruta = require.resolve(path.join(SCRIPTS, 'lib', 'change-kind.js'));
  const original = require.cache[ruta];
  require(ruta);
  const guardado = require.cache[ruta].exports;
  require.cache[ruta].exports = { ...guardado, queCambio: () => { throw new Error('lector roto de prueba'); } };
  try {
    const r = C.ronda();
    assert.ok(r && r.archivos.includes('src/a.js'), JSON.stringify(r));
  } finally { if (original) require.cache[ruta] = original; require.cache[ruta].exports = guardado; }
  // la falla dentro de tipoContraElSello la absorbe: cuenta. Una que sale de frozen-tree.js queda en el registro
  const ft = path.join(SCRIPTS, 'lib', 'frozen-tree.js');
  const ftMod = require(ft);
  const guardadoFt = ftMod.tiposDesdeLaVuelta;
  ftMod.tiposDesdeLaVuelta = () => { throw new Error('frozen-tree roto de prueba'); };
  try {
    const r = C.ronda();
    assert.ok(r && r.archivos.includes('src/a.js'), JSON.stringify(r));
  } finally { ftMod.tiposDesdeLaVuelta = guardadoFt; }
  assert.match(fs.readFileSync(path.join(C.estado(), 'hook-errors.log'), 'utf8'), /frozen-tree roto de prueba/);
});

test('T27 FrozenTree_ChangedSinOpcion_ComoHoy @story-8.217 @ac-19 — changed sin la opción devuelve lo de hoy', () => {
  const C = corridaRevisada('s-ft-8217-t27');
  const v = ft().ultimaVuelta(C.estado(), 's-ft-8217-t27', 'revisores');
  const r = v.repos.find((x) => x.repo === C.codigo.repo);
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), A_MOVIDO);
  const ahora = ft().seal(C.codigo.repo).tree;
  const sin = ft().changed(C.codigo.repo, r.tree, ahora);
  assert.deepStrictEqual(sin.files, ['src/a.js']);
  assert.ok(!('comentarios' in sin), JSON.stringify(sin));
  const con = ft().changed(C.codigo.repo, r.tree, ahora, { comentarios: true });
  assert.deepStrictEqual([con.files, con.comentarios], [[], ['src/a.js']]);
});

test('T29 ReviewersRound_ArchivoYaAnotado_SeConserva @story-8.217 @ac-20 — lo ya pedido no se retira', () => {
  for (const [sid, final] of [['s-ft-8217-t29a', A_MOVIDO], ['s-ft-8217-t29b', A_REVISADO]]) {
    const C = corridaRevisada(sid);
    C.editar('src/a.js', A_CODIGO);
    const pedida = C.ronda();
    assert.ok(pedida && pedida.archivos.includes('src/a.js'));
    C.escribir(() => ({ otraVuelta: pedida }));
    C.editar('src/a.js', final);
    const r = C.ronda();
    assert.ok(r && r.archivos.includes('src/a.js'), `${sid}: ${JSON.stringify(r)}`);
  }
});

test('T30 ReviewersRound_MezclaConCambioReal_NombraElReal @story-8.217 @ac-21 — un comentario movido y un cambio de código', () => {
  const C = corridaRevisada('s-ft-8217-t30');
  C.editar('src/a.js', A_MOVIDO);
  C.editar('src/b.js', B_CODIGO);
  assert.deepStrictEqual((C.ronda() || {}).archivos, ['src/b.js']);
});

test('T31 ReviewedTree_MezclaConCambioReal_FrenaPorElReal @story-8.217 @ac-21 — frena y nombra sólo el de código', () => {
  const C = corridaRevisada('s-ft-8217-t31');
  C.editar('src/a.js', A_MOVIDO, { evento: false });
  C.editar('src/b.js', B_CODIGO, { evento: false });
  const r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /· src\/b\.js/, salida(r));
  assert.doesNotMatch(salida(r), /· src\/a\.js/, salida(r));
});

// ── El pase congela también los repos hermanos ───────────────────────────────────────────────────────────────────────
// Caso: el pase sellaba sólo el repo de la historia; el código de los repos hermanos (backend y formularios) podía cambiar
// mientras corría, y el pase daba por bueno algo que ya no era lo que miró.
function conHermano() {
  const front = repoDeJuguete('Front', { 'src/x.js': 'module.exports = 1;\n', 'tests/x.test.js': '// prueba\n' });
  const priv = repoDeJuguete('Priv', { 'specs/s.md': '# historia\n' });
  fs.mkdirSync(path.join(priv.repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(priv.repo, '.tycon', 'advisors.yaml'),
    `evidence:\n  companion_repos:\n    - ${path.relative(priv.repo, front.repo)}\n`);
  priv.git('add', '.');
  priv.git('commit', '-qm', 'declara el hermano');
  return { front, priv, story: path.join(priv.repo, 'specs', 's.md') };
}

test('Pase_ReposDelPase_SumaLosHermanos — el congelado del pase incluye cada repo hermano declarado', () => {
  // 🔴 rojo si: el pase congela sólo la historia y el repo de la corrida → el código del hermano no tiene sello.
  const { front, priv, story } = conHermano();
  const r = ft().reposDelPase({ story, repo: priv.repo });
  assert.ok(!r.error, JSON.stringify(r));
  assert.deepStrictEqual(r.repos, [priv.repo, front.repo]);
  assert.deepStrictEqual(r.hermanos, [front.repo]);
  // una configuración que no se deja leer no es «sin hermanos»: el congelado frena con el motivo
  fs.writeFileSync(path.join(priv.repo, '.tycon', 'advisors.yaml'), 'evidence:\n  companion_repos: [\n');
  const roto = ft().reposDelPase({ story, repo: priv.repo });
  assert.ok(roto.error, `una configuración rota no da «sin hermanos»: ${JSON.stringify(roto)}`);
});

test('Pase_HermanoCambiado_FrenaElCierre — si el código de un hermano cambió desde el lanzamiento, el cierre lo nombra; las pruebas propias declaradas no cuentan', () => {
  // 🔴 rojo si: el cierre compara sólo las copias → un cambio en el hermano durante el pase pasa sin que nadie lo vea.
  const { front } = conHermano();
  const sello = ft().seal(front.repo).tree;
  const sellos = { [front.repo]: sello };
  assert.deepStrictEqual(ft().hermanosCambiados({ sellos, hermanos: [front.repo] }), [], 'sin cambios no frena');
  fs.writeFileSync(path.join(front.repo, 'src', 'x.js'), 'module.exports = 2;\n');
  fs.writeFileSync(path.join(front.repo, 'tests', 'x.test.js'), '// prueba de regresión del pase\n');
  const cambio = ft().hermanosCambiados({ sellos, hermanos: [front.repo] });
  assert.deepStrictEqual(cambio, [{ repo: front.repo, files: ['src/x.js', 'tests/x.test.js'] }]);
  // la prueba propia que el cierre declara (--own --in) no cuenta; el código sí
  const conPropia = ft().hermanosCambiados({ sellos, hermanos: [front.repo], permitidos: [path.join(front.repo, 'tests', 'x.test.js')] });
  assert.deepStrictEqual(conPropia, [{ repo: front.repo, files: ['src/x.js'] }]);
  // sin el sello del lanzamiento no se sabe: cuenta como cambio, con el motivo
  const sinSello = ft().hermanosCambiados({ sellos: {}, hermanos: [front.repo] });
  assert.strictEqual(sinSello.length, 1);
  assert.match(sinSello[0].error, /sello/);
});

test('Pase_PropiaDelHermanoConRepo_NoFrenaElCierre — la prueba propia declarada como `(<repo>) <ruta>` no cuenta como cambio del hermano; el código sí', () => {
  // 🔴 rojo si: el cierre toma el `--in` crudo y lo resuelve contra la raíz del hermano → la forma `(Front) tests/x.test.js`,
  // la que pide el paso del pase, frena el cierre como si el hermano hubiera cambiado.
  const C = corrida('s-ft-hermano', { declaraTambien: ['Front/src/x.js'] });
  const front = repoDeJuguete('Front', { 'src/x.js': 'module.exports = 1;\n', 'tests/x.test.js': '// prueba\n' });
  fs.mkdirSync(path.join(C.codigo.repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(C.codigo.repo, '.tycon', 'advisors.yaml'),
    `evidence:\n  companion_repos:\n    - ${path.relative(C.codigo.repo, front.repo)}\n`);
  C.codigo.git('add', '.');
  C.codigo.git('commit', '-qm', 'declara el hermano');
  const l = C.correr('marker.js', ['mark-adversarial-launched', 'r1', '4']);
  assert.strictEqual(l.status, 0, salida(l));
  const sellos = C.marcador().adversarial.sellos;
  assert.ok(sellos[front.repo], `el lanzamiento sella el hermano: ${JSON.stringify(sellos)}`);
  const cerrar = () => {
    const f = path.join(tmp('ft-res-'), 'step-05b-adversarial.json');
    fs.writeFileSync(f, JSON.stringify({ confirmed: [{ lens: 'x', summary: 'y' }], sellos }));
    return C.correr('marker.js', ['mark-adversarial-result', '1', '--type', '5b', '--result', f, '--run', 'r1', '--tests', '1', '--own', '1', '--in', '(Front) tests/x.test.js']);
  };
  const HERMANO = /el código de un repo hermano cambió/;
  fs.writeFileSync(path.join(front.repo, 'tests', 'x.test.js'), '// prueba de regresión del pase\n');
  const propia = cerrar();
  assert.doesNotMatch(salida(propia), HERMANO, salida(propia));
  fs.writeFileSync(path.join(front.repo, 'src', 'x.js'), 'module.exports = 2;\n');
  const codigo = cerrar();
  assert.strictEqual(codigo.status, 2, salida(codigo));
  assert.match(salida(codigo), HERMANO);
  assert.match(salida(codigo), /Front: src\/x\.js$/m);
});

// Arreglar los hallazgos del pase en un repo hermano obligaba a relanzar el pase entero: el cierre frenaba cualquier
// cambio del hermano, y la vuelta de revisores, que cubre los arreglos del repo principal, no sellaba los hermanos.
function corridaConHermano(sid) {
  const front = repoDeJuguete('Front', { 'src/x.js': 'module.exports = 1;\n', 'tests/x.test.js': '// prueba\n' });
  const C = corrida(sid, { declaraTambien: ['Front/src/x.js'], antesDeArrancar: (codigo) => {
    fs.mkdirSync(path.join(codigo.repo, '.tycon'), { recursive: true });
    fs.writeFileSync(path.join(codigo.repo, '.tycon', 'advisors.yaml'), `evidence:\n  companion_repos:\n    - ${path.relative(codigo.repo, front.repo)}\n`);
    codigo.git('add', '.');
    codigo.git('commit', '-qm', 'declara el hermano');
  } });
  const cerrarPase = (confirmados) => {
    const f = path.join(tmp('ft-res-'), 'step-05b-adversarial.json');
    fs.writeFileSync(f, JSON.stringify({ confirmed: Array.from({ length: confirmados }, (_, i) => ({ lens: 'x', summary: `y${i}` })), sellos: C.marcador().adversarial.sellos }));
    const destino = confirmados ? ['--tests', '0', '--deferred', String(confirmados), '--reason', 'caso de prueba'] : [];
    return C.correr('marker.js', ['mark-adversarial-result', String(confirmados), '--type', '5b', '--result', f, '--run', 'r1', ...destino]);
  };
  return { ...C, front, cerrarPase };
}
const HERMANO_CAMBIADO = /el código de un repo hermano cambió/;

test('Revisores_LaVueltaSellaLosHermanos — la vuelta de revisores congela cada repo hermano, y guardar un hermano distinto de lo revisado frena', () => {
  // 🔴 rojo si: la vuelta sella sólo la historia y el código → el arreglo del hermano no tiene contra qué compararse al guardar.
  const C = corridaConHermano('s-ft-hermano-vuelta');
  const { r } = C.vuelta();
  assert.strictEqual(r.status, 0, salida(r));
  const v = ft().ultimaVuelta(C.estado(), C.sid, 'revisores');
  assert.ok(v && (v.repos || []).some((x) => x.repo === C.front.repo), `la vuelta sella el hermano: ${JSON.stringify(v)}`);
  fs.writeFileSync(path.join(C.front.repo, 'src', 'x.js'), 'module.exports = 2;\n');
  const p = prepararCommit(C);
  assert.strictEqual(p.status, 2, salida(p));
  assert.match(salida(p), MISMATCH);
  assert.match(salida(p), /src\/x\.js/);
});

test('Pase_ArregloDelHermanoConHallazgos_QuedaParaLaVuelta — con hallazgos, el arreglo del hermano no frena el cierre y queda anotado; sin hallazgos frena como antes', () => {
  // 🔴 rojo si: el cierre frena cualquier cambio del hermano → arreglar los hallazgos obliga a relanzar el pase entero.
  const C = corridaConHermano('s-ft-hermano-arreglo');
  assert.strictEqual(C.vuelta().r.status, 0);
  const l = C.correr('marker.js', ['mark-adversarial-launched', 'r1', '4']);
  assert.strictEqual(l.status, 0, salida(l));
  fs.writeFileSync(path.join(C.front.repo, 'src', 'x.js'), 'module.exports = 2;\n');
  const con = C.cerrarPase(1);
  assert.strictEqual(con.status, 0, salida(con));
  assert.doesNotMatch(salida(con), HERMANO_CAMBIADO, salida(con));
  assert.match(salida(con), /lo revisa la próxima vuelta de revisores/);
  const anotado = gatesDe(C).filter((g) => g.name === 'frozen-sibling');
  assert.deepStrictEqual(anotado.map((g) => g.status), ['al-re-loop']);
  assert.deepStrictEqual(anotado[0].repos, [{ repo: C.front.repo, files: ['src/x.js'] }]);
  // sin hallazgos no hay nada que arreglar: un cambio del hermano es código que nadie miró
  const S = corridaConHermano('s-ft-hermano-sin');
  assert.strictEqual(S.vuelta().r.status, 0);
  assert.strictEqual(S.correr('marker.js', ['mark-adversarial-launched', 'r1', '4']).status, 0);
  fs.writeFileSync(path.join(S.front.repo, 'src', 'x.js'), 'module.exports = 2;\n');
  const sin = S.cerrarPase(0);
  assert.strictEqual(sin.status, 2, salida(sin));
  assert.match(salida(sin), HERMANO_CAMBIADO);
});

// ¿El disco de las pruebas distingue mayúsculas? APFS y NTFS no; ext4 sí.
const sinDistinguirMayusculas = (() => {
  const d = tmp('ft-mayus-');
  fs.writeFileSync(path.join(d, 'a'), '');
  return fs.existsSync(path.join(d, 'A'));
})();

test('Pase_HermanoAusenteQueLaHistoriaNoNombra_AvisaYSigue — un hermano declarado que no está clonado no frena el pase si la historia no lo nombra; si lo nombra, frena (T-837)', (t) => {
  // 🔴 rojo si: el congelado frena todo el pase por un repo hermano que no está en la máquina y que la historia no toca.
  const { front, priv, story } = conHermano();
  const ausente = path.join(path.dirname(front.repo), 'UtilesAusenteBackend');
  fs.writeFileSync(path.join(priv.repo, '.tycon', 'advisors.yaml'),
    `evidence:\n  companion_repos:\n    - ${path.relative(priv.repo, front.repo)}\n    - ${path.relative(priv.repo, ausente)}\n`);
  // «no está en la máquina» se sabe mirando la raíz de repos: la de la prueba, vacía (sin ella, en una casa vacía no se
  // puede mirar y el ausente frena, con razón)
  const antes = process.env.TYCON_REPOS_ROOT;
  process.env.TYCON_REPOS_ROOT = tmp('ft-raiz-vacia-');
  t.after(() => { if (antes === undefined) delete process.env.TYCON_REPOS_ROOT; else process.env.TYCON_REPOS_ROOT = antes; });
  const r = ft().reposDelPase({ story, repo: priv.repo });
  assert.ok(!r.error, `un hermano ausente que la historia no nombra no frena: ${JSON.stringify(r)}`);
  assert.deepStrictEqual(r.repos, [priv.repo, front.repo]);
  assert.ok((r.avisos || []).some((a) => /UtilesAusenteBackend/.test(a)), `el ausente se avisa, no se calla: ${JSON.stringify(r.avisos)}`);
  // la historia que lo nombra (con otras mayúsculas) lo necesita: sin el clon su código no se puede sellar
  fs.writeFileSync(story, '# historia\n\nfiles_to_modify:\n  - (utilesausentebackend) src/y.cs\n');
  const nombrado = ft().reposDelPase({ story, repo: priv.repo });
  assert.ok(nombrado.error, `un hermano ausente que la historia nombra frena: ${JSON.stringify(nombrado)}`);
  assert.match(nombrado.error, /UtilesAusenteBackend/);
  // sin historia que leer no hay cómo saber si lo toca: frena como antes
  const sinHistoria = ft().reposDelPase({ story: path.join(priv.repo, 'specs', 'no-esta.md'), repo: priv.repo });
  assert.ok(sinHistoria.error, `sin historia, el ausente frena: ${JSON.stringify(sinHistoria)}`);
});

test('Pase_HermanoAusente_UnicoODudoso — el único hermano ausente no frena; uno con dos clones del mismo nombre, o escrito con «\\» y nombrado, frena (T-837)', () => {
  // 🔴 rojo si: con un solo hermano declarado y ausente cae en «no pude leer el bloque»; o si se perdona a un hermano que
  //    sí está en la máquina pero no se pudo elegir (sus cambios quedarían sin sellar); o si la entrada con «\\» no se
  //    reconoce en la historia que la nombra.
  const { priv, story } = conHermano();
  const yaml = (lista) => fs.writeFileSync(path.join(priv.repo, '.tycon', 'advisors.yaml'), `evidence:\n  companion_repos:\n${lista.map((e) => `    - ${e}\n`).join('')}`);
  const raiz = tmp('ft-raiz-');
  const antes = process.env.TYCON_REPOS_ROOT;
  process.env.TYCON_REPOS_ROOT = raiz;
  try {
    yaml(['NoEstaEnNingunLado']);
    const unico = ft().reposDelPase({ story, repo: priv.repo });
    assert.ok(!unico.error, `el único hermano, ausente y sin nombrar, no frena: ${JSON.stringify(unico)}`);
    assert.deepStrictEqual(unico.repos, [priv.repo]);
    for (const d of ['A', 'B']) { fs.mkdirSync(path.join(raiz, d, 'Dudoso', '.git'), { recursive: true }); }
    yaml(['Dudoso']);
    const dudoso = ft().reposDelPase({ story, repo: priv.repo });
    assert.ok(dudoso.error, `dos clones con su nombre: puede tener cambios de la corrida, frena: ${JSON.stringify(dudoso)}`);
    assert.match(dudoso.error, /Dudoso/);
    yaml(['..\\FrontWin']);
    fs.writeFileSync(story, '# historia\n\nfiles_to_modify:\n  - (FrontWin) src/x.js\n');
    const win = ft().reposDelPase({ story, repo: priv.repo });
    assert.ok(win.error, `la historia nombra al ausente escrito con «\\»: frena: ${JSON.stringify(win)}`);
  } finally {
    if (antes === undefined) delete process.env.TYCON_REPOS_ROOT; else process.env.TYCON_REPOS_ROOT = antes;
  }
});

test('Pase_HermanoSinGit_FallaCerrado — un hermano declarado que está en disco pero no es un repo git frena el congelado y nombra la carpeta', () => {
  // 🔴 rojo si: la carpeta sin git se descarta con un aviso → su código queda sin sello y el cierre no lo mira.
  const { front, priv, story } = conHermano();
  const sinGit = path.join(tmp('ft-sin-git-'), 'SinGit');
  fs.mkdirSync(path.join(sinGit, 'src'), { recursive: true });
  fs.writeFileSync(path.join(sinGit, 'src', 'y.js'), 'module.exports = 1;\n');
  fs.writeFileSync(path.join(priv.repo, '.tycon', 'advisors.yaml'),
    `evidence:\n  companion_repos:\n    - ${path.relative(priv.repo, front.repo)}\n    - ${path.relative(priv.repo, sinGit)}\n`);
  const r = ft().reposDelPase({ story, repo: priv.repo });
  assert.ok(r.error, `un hermano sin git no se deja afuera callado: ${JSON.stringify(r)}`);
  assert.match(r.error, /SinGit/);
});

test('Pase_ListaVaciaExplicita_SinHermanosSinError — `companion_repos: []`, la llave sin valor o el bloque vacío dicen «sin hermanos»; lo que no se entiende sigue frenando', () => {
  // 🔴 rojo si: el congelado toma una lista vacía declarada a propósito por un bloque que no se pudo leer → el pase no se lanza.
  const { priv, story } = conHermano();
  const conYaml = (txt) => {
    fs.writeFileSync(path.join(priv.repo, '.tycon', 'advisors.yaml'), txt);
    return ft().reposDelPase({ story, repo: priv.repo });
  };
  for (const txt of ['evidence:\n  companion_repos: []\n', 'evidence:\n  companion_repos: [] # ninguno\n  fe_paths: []\n', 'evidence:\n  companion_repos:\n', 'evidence:\n']) {
    const r = conYaml(txt);
    assert.ok(!r.error, `${JSON.stringify(txt)} es «sin hermanos»: ${JSON.stringify(r)}`);
    assert.deepStrictEqual(r.repos, [priv.repo]);
    assert.deepStrictEqual(r.hermanos, []);
  }
  for (const txt of ['evidence:\n  companion_repos: [\n', 'evidence:\n  companion_repos: ../Front\n', 'evidence: {companion_repos: [../Front]}\n']) {
    const r = conYaml(txt);
    assert.ok(r.error, `${JSON.stringify(txt)} no se pudo leer, no es «sin hermanos»: ${JSON.stringify(r)}`);
  }
});

test('Pase_PropiaConOtrasMayusculas_NoFrena — la prueba propia declarada con otras mayúsculas libera el mismo archivo donde el disco no las distingue', () => {
  // 🔴 rojo si: el cierre compara las rutas de --in distinguiendo mayúsculas → en APFS o NTFS `(Front) Tests/X.test.js`
  // frena el cierre aunque verificarPruebasPropias lo acepta como la misma prueba.
  const { front } = conHermano();
  const sellos = { [front.repo]: ft().seal(front.repo).tree };
  fs.writeFileSync(path.join(front.repo, 'tests', 'x.test.js'), '// prueba de regresión del pase\n');
  fs.mkdirSync(path.join(front.repo, 'Specs'), { recursive: true });
  fs.writeFileSync(path.join(front.repo, 'Specs', 'Foo.test.js'), '// prueba nueva\n');
  // una prueba declarada que es un enlace al código no libera nada: ni el enlace ni el código al que apunta
  const enlace = repoDeJuguete('Enlace', { 'src/x.js': 'module.exports = 1;\n' });
  const selloDelEnlace = { [enlace.repo]: ft().seal(enlace.repo).tree };
  fs.writeFileSync(path.join(enlace.repo, 'src', 'x.js'), 'module.exports = 2;\n');
  fs.mkdirSync(path.join(enlace.repo, 'tests'), { recursive: true });
  let hayEnlaces = true;
  try { fs.symlinkSync(path.join('..', 'src', 'x.js'), path.join(enlace.repo, 'tests', 'x.test.js')); } catch (_) { hayEnlaces = false; }
  if (hayEnlaces) {
    const conEnlace = ft().hermanosCambiados({ sellos: selloDelEnlace, hermanos: [enlace.repo], permitidos: [path.join(enlace.repo, 'tests', 'x.test.js')] });
    assert.deepStrictEqual(conEnlace, [{ repo: enlace.repo, files: ['src/x.js', 'tests/x.test.js'] }]);
  }
  const permitidos = [path.join(front.repo, 'Tests', 'X.test.js'), path.join(front.repo, 'specs', 'foo.test.js')];
  const r = ft().hermanosCambiados({ sellos, hermanos: [front.repo], permitidos });
  // donde el disco sí las distingue, son otros archivos: no liberan nada
  if (!sinDistinguirMayusculas) { assert.deepStrictEqual(r, [{ repo: front.repo, files: ['Specs/Foo.test.js', 'tests/x.test.js'] }]); return; }
  assert.deepStrictEqual(r, [], JSON.stringify(r));
  // el cierre entero, con la forma `(<repo>) <ruta>` y otras mayúsculas
  const C = corrida('s-ft-mayus');
  const fr = repoDeJuguete('Front', { 'src/x.js': 'module.exports = 1;\n', 'tests/x.test.js': '// prueba\n' });
  fs.mkdirSync(path.join(C.codigo.repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(C.codigo.repo, '.tycon', 'advisors.yaml'), `evidence:\n  companion_repos:\n    - ${path.relative(C.codigo.repo, fr.repo)}\n`);
  C.codigo.git('add', '.');
  C.codigo.git('commit', '-qm', 'declara el hermano');
  const l = C.correr('marker.js', ['mark-adversarial-launched', 'r1', '4']);
  assert.strictEqual(l.status, 0, salida(l));
  const lanzados = C.marcador().adversarial.sellos;
  fs.writeFileSync(path.join(fr.repo, 'tests', 'x.test.js'), '// prueba de regresión del pase\n');
  const f = path.join(tmp('ft-res-'), 'step-05b-adversarial.json');
  fs.writeFileSync(f, JSON.stringify({ confirmed: [{ lens: 'x', summary: 'y' }], sellos: lanzados }));
  const cierre = C.correr('marker.js', ['mark-adversarial-result', '1', '--type', '5b', '--result', f, '--run', 'r1', '--tests', '1', '--own', '1', '--in', '(Front) Tests/X.test.js']);
  assert.doesNotMatch(salida(cierre), /el código de un repo hermano cambió/, salida(cierre));
});

test('Pase_HermanoConSubmodulo_FrenaSiCambiaAdentro — un archivo sin commitear dentro de un submódulo o de un repo anidado del hermano frena el cierre y nombra la carpeta', () => {
  // 🔴 rojo si: el sello anota sólo el commit de cada submódulo → editar sus archivos después de lanzar el pase no cambia
  // el sello y el cierre no lo ve.
  const sub = repoDeJuguete('Sub', { 's.js': 'module.exports = 1;\n', 'tests/s.test.js': '// prueba\n' });
  const sib = repoDeJuguete('Sib', { 'a.js': 'module.exports = 1;\n' });
  sib.git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub.repo, 'vend');
  // un repo anidado sin registrar como submódulo: `add -A` también lo anota sólo por su commit
  const anidado = path.join(sib.repo, 'anidado');
  fs.mkdirSync(anidado);
  fs.writeFileSync(path.join(anidado, 'n.js'), 'module.exports = 1;\n');
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['add', '.'], ['commit', '-qm', 'anidado']]) {
    execFileSync('git', ['-C', anidado, ...a], { stdio: 'ignore' });
  }
  sib.git('add', '-A');
  sib.git('commit', '-qm', 'con submódulo y repo anidado');
  const sellos = { [sib.repo]: ft().seal(sib.repo).tree };
  const cambio = (permitidos) => ft().hermanosCambiados({ sellos, hermanos: [sib.repo], permitidos });
  assert.deepStrictEqual(cambio(), [], 'limpio no frena');
  fs.writeFileSync(path.join(sib.repo, 'vend', 's.js'), 'module.exports = 2;\n');
  assert.deepStrictEqual(cambio(), [{ repo: sib.repo, files: ['vend/s.js'] }]);
  fs.writeFileSync(path.join(anidado, 'nuevo.js'), 'module.exports = 3;\n');
  assert.deepStrictEqual(cambio(), [{ repo: sib.repo, files: ['anidado/nuevo.js', 'vend/s.js'] }]);
  // la prueba propia que el cierre declara adentro del submódulo no cuenta, como afuera; el código sí
  fs.writeFileSync(path.join(sib.repo, 'vend', 'tests', 's.test.js'), '// prueba de regresión del pase\n');
  assert.deepStrictEqual(cambio([path.join(sib.repo, 'vend', 'tests', 's.test.js')]), [{ repo: sib.repo, files: ['anidado/nuevo.js', 'vend/s.js'] }]);
});

test('PrepareCommit_SubmoduloDelPrincipal_FrenaSiCambiaAdentro — lo sin commitear dentro de un submódulo o de un repo anidado del repo de la corrida frena «Preparar» y nombra la carpeta; si no se puede mirar, también', () => {
  // 🔴 rojo si: el sello anota sólo el commit de cada submódulo → editar sus archivos después de la vuelta no cambia el
  // sello, y lo que se guarda pasa por revisado.
  const sub = repoDeJuguete('Sub', { 's.js': 'module.exports = 1;\n' });
  const C = corrida('s-ft-sub-principal', { antesDeArrancar: (codigo) => {
    codigo.git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub.repo, 'vend');
    codigo.git('commit', '-qm', 'con submódulo');
    // un repo anidado sin registrar: el sello también lo anota sólo por su commit
    const dir = path.join(codigo.repo, 'anidado');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'n.js'), 'module.exports = 1;\n');
    for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['add', '.'], ['commit', '-qm', 'anidado']]) {
      execFileSync('git', ['-C', dir, ...a], { stdio: 'ignore' });
    }
  } });
  const anidado = path.join(C.codigo.repo, 'anidado');
  const v = C.vuelta();
  assert.strictEqual(v.r.status, 0, salida(v.r));
  let r = prepararCommit(C);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  // editado sin commitear adentro del submódulo: frena con la carpeta adelante y dice cómo salir. El
  // archivo se devuelve con sus mismos bytes: el submódulo es un clon, y en Windows baja con «\r\n»
  const originalBytes = fs.readFileSync(path.join(C.codigo.repo, 'vend', 's.js'));
  fs.writeFileSync(path.join(C.codigo.repo, 'vend', 's.js'), 'module.exports = 2;\n');
  r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), MISMATCH);
  assert.match(salida(r), /vend\/s\.js/);
  assert.match(salida(r), /submódulo/);
  assert.ok(gatesDe(C).some((g) => g.name === 'reviewed-tree-mismatch'));
  // nuevo adentro del repo anidado: también
  fs.writeFileSync(path.join(C.codigo.repo, 'vend', 's.js'), originalBytes);
  fs.writeFileSync(path.join(anidado, 'nuevo.js'), 'module.exports = 3;\n');
  r = prepararCommit(C);
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /anidado\/nuevo\.js/);
  assert.doesNotMatch(salida(r), /vend\/s\.js/, 'lo que volvió a como estaba no cuenta');
  fs.rmSync(path.join(anidado, 'nuevo.js'));
  r = prepararCommit(C);
  assert.doesNotMatch(salida(r), MISMATCH, salida(r));
  // uno cuyo estado no se puede leer no se da por igual: frena con su carpeta (el sello del repo no lee el índice de un
  // repo anidado sin registrar; el de un submódulo registrado, sí, y sin él ya frenaba). El índice pasa a ser una
  // carpeta: git no lo puede leer en ningún sistema, también con root
  const indice = path.join(anidado, '.git', 'index');
  NA.sinLectura(indice);
  try {
    r = prepararCommit(C);
  } finally {
    NA.devolver(indice);
  }
  assert.strictEqual(r.status, 2, salida(r));
  assert.match(salida(r), /no pude ver el estado del submódulo anidado/, salida(r));
});

// ── Reusar la copia del pase (historia 8.330) ─────────────────────────────────────────────────────────────────────
// Caso: el pase y la primera vuelta de revisores sellaban y copiaban los mismos repos dos veces (con un repo grande,
// cientos de MB cada vez), aunque nada hubiera cambiado entre los dos.
const congelarElPase = (C) => {
  const r = C.correr('marker.js', ['freeze-adversarial']);
  assert.strictEqual(r.status, 0, salida(r));
  return ft().ultimaVuelta(C.estado(), C.sid, 'pase');
};
const tocarLaCopia = (copia, rel) => {
  fs.chmodSync(path.join(copia, rel), 0o644);
  fs.appendFileSync(path.join(copia, rel), '// tocada a mano\n');
};

test('T7 SealAndFreeze_ReusaLaCopiaDelPase @story-8.330 @ac-7 — sin cambios entre el pase y la vuelta 1, la vuelta usa la copia del pase y no arma otra', () => {
  // 🔴 rojo si: la vuelta vuelve a copiar lo que el pase ya copió con el mismo sello.
  const C = corrida('s-ft-reusa');
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), 'module.exports = 10;\n');
  const pase = congelarElPase(C);
  const { r, json } = C.vuelta();
  assert.strictEqual(r.status, 0, salida(r));
  const v = ft().ultimaVuelta(C.estado(), C.sid, 'revisores');
  assert.strictEqual(v.repos.length, pase.repos.length, JSON.stringify(v));
  for (const x of v.repos) {
    const delPase = pase.repos.find((p) => p.repo === x.repo);
    assert.ok(delPase, `el pase congeló ${x.repo}`);
    assert.strictEqual(x.copy, delPase.copy, 'la copia del pase');
    assert.strictEqual(x.reusada_de, pase.etiqueta, 'y anota de dónde salió');
    assert.ok(!fs.existsSync(ft().copyDir(C.estado(), C.sid, 'rev-iter1', x.repo)), 'no se armó la copia de la vuelta');
  }
  // el contexto de los revisores nombra la copia que usan
  const ctx = fs.readFileSync(json.context_file, 'utf8');
  for (const p of pase.repos) assert.ok(ctx.includes(p.copy), `el contexto nombra ${p.copy}`);
});

test('T8 SealAndFreeze_CambioOCopiaTocada_CopiaDeNuevo_Vuelta2NoBorraLaQueNombra @story-8.330 @ac-8 — lo que cambió o se tocó se copia de nuevo, lo demás se reusa, y la vuelta 2 no borra lo que usa', () => {
  // 🔴 rojo si: se reusa una copia de otro sello o una tocada a mano, o la vuelta 2 borra una copia que ella misma nombra.
  const C = corridaConHermano('s-ft-reusa-cambio');
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), 'module.exports = 10;\n');
  const pase = congelarElPase(C);
  const copiaDelPase = (repo) => pase.repos.find((p) => p.repo === repo).copy;
  // el código cambia después del pase; la copia de la historia se toca a mano; el hermano queda igual
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), 'module.exports = 11;\n');
  tocarLaCopia(copiaDelPase(C.historias.repo), path.join('specs', 'story-9.9-sello.md'));
  assert.strictEqual(C.vuelta().r.status, 0);
  const v1 = ft().ultimaVuelta(C.estado(), C.sid, 'revisores');
  const en = (v, repo) => v.repos.find((x) => x.repo === repo);
  for (const repo of [C.codigo.repo, C.historias.repo]) {
    assert.strictEqual(en(v1, repo).reusada_de, undefined, `${path.basename(repo)} se copia de nuevo`);
    assert.strictEqual(en(v1, repo).copy, ft().copyDir(C.estado(), C.sid, 'rev-iter1', repo));
    assert.deepStrictEqual(ft().verify(repo, en(v1, repo).copy, en(v1, repo).tree), { ok: true });
  }
  assert.strictEqual(en(v1, C.front.repo).reusada_de, pase.etiqueta, 'el hermano sin cambios se reusa');
  assert.strictEqual(en(v1, C.front.repo).copy, copiaDelPase(C.front.repo));
  // la vuelta 2, sin cambios: reusa lo de la vuelta 1, y borrar las copias de la vuelta 1 no toca las que ella nombra
  assert.strictEqual(C.vuelta(2).r.status, 0);
  const v2 = ft().ultimaVuelta(C.estado(), C.sid, 'revisores');
  for (const x of v2.repos) assert.ok(fs.existsSync(x.copy), `la vuelta 2 no borró la copia que usa: ${x.copy}`);
  assert.strictEqual(en(v2, C.codigo.repo).copy, en(v1, C.codigo.repo).copy);
});

// Hallazgo del pase (integration-contracts): una vuelta que se relanza con la misma etiqueta rearmaba su copia en la
// misma carpeta, aunque el pase abierto la estuviera leyendo porque la reusó.
test('T8c SealAndFreeze_MismaEtiqueta_NoPisaLaCopiaQueElPaseReuso @story-8.330 @ac-8 — relanzar la vuelta 1 con un cambio arma su copia aparte; la del pase sigue siendo la de su sello', () => {
  // 🔴 rojo si: la vuelta relanzada vuelve a armar su copia en la carpeta que el pase reusó y la pisa con otro sello.
  const C = corrida('s-ft-reusa-misma-etiqueta');
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), 'module.exports = 10;\n');
  assert.strictEqual(C.vuelta().r.status, 0);
  const pase = congelarElPase(C);
  const delPase = pase.repos.find((p) => p.repo === C.codigo.repo);
  assert.strictEqual(delPase.copy, ft().copyDir(C.estado(), C.sid, 'rev-iter1', C.codigo.repo), 'el pase reusó la copia de la vuelta 1');
  const l = C.correr('marker.js', ['mark-adversarial-launched', 'r1', '4']);
  assert.strictEqual(l.status, 0, salida(l));
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), 'module.exports = 11;\n');
  assert.strictEqual(C.vuelta().r.status, 0, 'la vuelta 1 se relanza con el cambio');
  assert.deepStrictEqual(ft().verify(C.codigo.repo, delPase.copy, delPase.tree), { ok: true }, 'la copia que lee el pase sigue siendo la de su sello');
  const v = ft().ultimaVuelta(C.estado(), C.sid, 'revisores').repos.find((x) => x.repo === C.codigo.repo);
  assert.notStrictEqual(v.copy, delPase.copy, 'la vuelta relanzada armó su copia aparte');
  assert.deepStrictEqual(ft().verify(C.codigo.repo, v.copy, v.tree), { ok: true });
});

test('T8b SealAndFreeze_Vuelta2_NoBorraLaCopiaDelPaseAbierto @story-8.330 @ac-8 — la copia del pase que reusó la vuelta 1 sigue en disco mientras el pase no se anota', () => {
  // 🔴 rojo si: pedir revisores otra vez borra, con las copias de lo pedido antes, la copia que el pase abierto sigue leyendo.
  const C = corrida('s-ft-reusa-abierto');
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), 'module.exports = 10;\n');
  const pase = congelarElPase(C);
  const copiaDelCodigo = pase.repos.find((p) => p.repo === C.codigo.repo).copy;
  const l = C.correr('marker.js', ['mark-adversarial-launched', 'r1', '4']);
  assert.strictEqual(l.status, 0, salida(l));
  assert.strictEqual(C.vuelta().r.status, 0);
  assert.strictEqual(ft().ultimaVuelta(C.estado(), C.sid, 'revisores').repos.find((x) => x.repo === C.codigo.repo).copy, copiaDelCodigo, 'la vuelta 1 reusó la copia del pase');
  // un arreglo en el código antes de lanzar a nadie: la vuelta 1 se pide de nuevo, copia el código otra vez y borra lo que
  // copió antes, menos lo del pase abierto (la vuelta 2 no sale con el pase abierto: espera su resultado)
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), 'module.exports = 11;\n');
  assert.strictEqual(C.vuelta().r.status, 0);
  assert.notStrictEqual(ft().ultimaVuelta(C.estado(), C.sid, 'revisores').repos.find((x) => x.repo === C.codigo.repo).copy, copiaDelCodigo, 'la vuelta pedida de nuevo tiene su copia');
  assert.ok(fs.existsSync(copiaDelCodigo), 'la copia del pase abierto sigue en disco');
  const conElPaseAbierto = C.vuelta(2).r;
  assert.strictEqual(conElPaseAbierto.status, 3, 'la vuelta 2 espera al pase');
  assert.ok(fs.existsSync(copiaDelCodigo), 'la vuelta que espera tampoco la borra');
  // anotado el pase, lo próximo que se pide sí la borra
  const f = path.join(tmp('ft-res-'), 'step-05b-adversarial.json');
  fs.writeFileSync(f, JSON.stringify({ confirmed: [], sellos: C.marcador().adversarial.sellos }));
  C.correr('marker.js', ['mark-adversarial-result', '0', '--type', '5b', '--result', f, '--run', 'r1']);
  assert.ok((C.marcador().adversarialPasses || []).some((p) => p.tipo === '5b'), 'el pase quedó anotado');
  fs.writeFileSync(path.join(C.codigo.repo, 'src', 'a.js'), 'module.exports = 12;\n');
  const anotado = C.vuelta().r;
  assert.strictEqual(anotado.status, 0, salida(anotado));
  assert.ok(!fs.existsSync(copiaDelCodigo), 'anotado el pase, lo próximo que se pide la borra');
});

// ── Lo que el cambio quitó, en la lista del pase ───────────────────────────────────────────────────────────────────
// Las lentes leen la copia, y un archivo de código borrado o los renglones que el cambio sacó (un permiso, una
// validación) ya no están ahí: sin esta parte de la lista, nadie mira lo que el cambio quitó.
const GUARDIA = "'use strict';\nfunction exigirPermiso(u) {\n  if (!u.admin) throw new Error('prohibido');\n}\nmodule.exports = { exigirPermiso };\n";
const API_CON_PERMISO = "const { exigirPermiso } = require('./guard');\nfunction api(u) {\n  exigirPermiso(u);\n  return 1;\n}\nmodule.exports = api;\n";

test('ListaDelPase_LoQuitado_BorradosYRenglones — los archivos de código borrados y, por archivo, los renglones quitados con su lugar', () => {
  // 🔴 rojo si: la lista no trae lo borrado, trae lo que no es código, o mezcla lo agregado con lo quitado.
  const r = repoDeJuguete('Quita', { 'src/guard.js': GUARDIA, 'src/api.js': API_CON_PERMISO, 'src/viejo.js': 'a\nb\nc\nd\ne\nf\ng\nh\n', 'notas.md': 'una nota\n' });
  const base = r.git('rev-parse', 'HEAD');
  fs.unlinkSync(path.join(r.repo, 'src', 'guard.js'));
  fs.unlinkSync(path.join(r.repo, 'notas.md'));
  fs.writeFileSync(path.join(r.repo, 'src', 'api.js'), 'function api(u) {\n  return 1;\n}\nmodule.exports = api;\n');
  r.git('mv', 'src/viejo.js', 'src/nuevo.js');
  fs.writeFileSync(path.join(r.repo, 'src', 'nuevo.js'), 'a\nb\nc\nd\nX\nf\ng\nh\n');
  fs.writeFileSync(path.join(r.repo, 'src', 'agregado.js'), 'module.exports = 3;\n');
  const sello = ft().seal(r.repo).tree;
  const l = ft().listaDelPase([{ repo: r.repo, sello, base }]);
  assert.deepStrictEqual(l.frenan, []);
  const x = l.repos[0];
  assert.deepStrictEqual(x.files, ['src/agregado.js', 'src/api.js', 'src/nuevo.js'], 'files sigue siendo lo que está en la copia');
  assert.deepStrictEqual(x.borrados, ['src/guard.js'], 'el código borrado; la nota no es código');
  assert.deepStrictEqual((x.quitado || []).map((q) => q.file), ['src/api.js', 'src/nuevo.js', 'src/guard.js'], 'primero los que siguen y después los borrados, cada grupo en orden de ruta, sin el archivo agregado');
  const de = (f) => x.quitado.find((q) => q.file === f);
  assert.match(de('src/api.js').texto, /^-  exigirPermiso\(u\);$/m, 'el renglón que sacó el permiso');
  assert.match(de('src/api.js').texto, /^@@ -3 \+1,0 @@/m, 'con el lugar de su trozo');
  assert.doesNotMatch(de('src/api.js').texto, /^\+/m, 'sin lo que el cambio agregó');
  assert.strictEqual(de('src/api.js').renglones, 2);
  assert.strictEqual(de('src/api.js').faltan, 0);
  assert.strictEqual(de('src/guard.js').borrado, true);
  assert.match(de('src/guard.js').texto, /throw new Error\('prohibido'\)/, 'lo que tenía el archivo borrado');
  assert.strictEqual(de('src/nuevo.js').desde, 'src/viejo.js', 'el renombre dice de dónde viene');
  assert.match(de('src/nuevo.js').texto, /^-e$/m);
  // lo mismo por la línea de comandos, que es lo que corre el paso
  const f = path.join(tmp('ft-lista-'), 'congelado.json');
  fs.writeFileSync(f, JSON.stringify({ sellos: {}, copias: {}, repos: [{ repo: r.repo, sello, base }] }));
  const cli = spawnSync(process.execPath, [path.join(SCRIPTS, 'lib', 'frozen-tree.js'), 'lista-del-pase', f], { encoding: 'utf8', env: { ...process.env, HOME: tmp('ft-casa-') } });
  assert.strictEqual(cli.status, 0, salida(cli));
  assert.deepStrictEqual(JSON.parse(cli.stdout).repos, l.repos);
});

test('ListaDelPase_LoQuitado_RutaConCorchetes — lo quitado de una ruta con corchetes (app/[id]/page.js) es sólo suyo', () => {
  // 🔴 rojo si: la ruta va a git como patrón y sus corchetes se leen como comodines (A342): «app/[id]/page.js» también
  // nombra a «app/i/page.js», y lo quitado de ese otro archivo se mezcla con el de la ruta dinámica de Next.js
  const r = repoDeJuguete('Corchetes', {
    'app/[id]/page.js': 'function page(u) {\n  if (!u.admin) throw new Error("no");\n  return 1;\n}\nmodule.exports = page;\n',
    'app/i/page.js': 'function otra() {\n  revisarFirma();\n  return 2;\n}\nmodule.exports = otra;\n',
  });
  const base = r.git('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(r.repo, 'app', '[id]', 'page.js'), 'function page(u) {\n  return 1;\n}\nmodule.exports = page;\n');
  fs.writeFileSync(path.join(r.repo, 'app', 'i', 'page.js'), 'function otra() {\n  return 2;\n}\nmodule.exports = otra;\n');
  const sello = ft().seal(r.repo).tree;
  const x = ft().listaDelPase([{ repo: r.repo, sello, base }]).repos[0];
  const de = (f) => (x.quitado || []).find((q) => q.file === f);
  assert.match(de('app/[id]/page.js').texto, /u\.admin/);
  assert.doesNotMatch(de('app/[id]/page.js').texto, /revisarFirma/, 'lo quitado de app/i/page.js no se cuela en el de app/[id]/page.js');
  assert.strictEqual(de('app/[id]/page.js').renglones, 1);
  assert.match(de('app/i/page.js').texto, /revisarFirma/);
});

test('ListaDelPase_SinQuitarNada_SinCamposDeMas — un cambio que sólo agrega deja la entrada sin campos de lo quitado', () => {
  // 🔴 rojo si: un cambio que no quita nada trae campos nuevos (todo pase cambiaría, aunque no haya nada que mirar).
  const r = repoDeJuguete('Agrega', { 'src/a.js': 'module.exports = 1;\n' });
  const base = r.git('rev-parse', 'HEAD');
  fs.appendFileSync(path.join(r.repo, 'src', 'a.js'), 'module.exports.b = 2;\n');
  fs.writeFileSync(path.join(r.repo, 'src', 'nuevo.js'), 'module.exports = 3;\n');
  const sello = ft().seal(r.repo).tree;
  // archivos_en_el_diff no es de lo quitado: es el conteo con el que el guion sabe si el cazador miró este cambio
  assert.deepStrictEqual(ft().listaDelPase([{ repo: r.repo, sello, base }]).repos, [{ repo: r.repo, base, files: ['src/a.js', 'src/nuevo.js'], archivos_en_el_diff: 2 }]);
});

test('ListaDelPase_SoloBorraCodigo_EntraConLoBorrado — un repo cuyo cambio sólo borra código entra a la lista; uno que sólo borra una nota, no', () => {
  // 🔴 rojo si: el repo que sólo borró un permiso queda afuera del pase, o entra uno que no tocó código.
  const r = repoDeJuguete('SoloBorra', { 'src/guard.js': GUARDIA, 'src/queda.js': 'module.exports = 1;\n' });
  const base = r.git('rev-parse', 'HEAD');
  fs.unlinkSync(path.join(r.repo, 'src', 'guard.js'));
  const nota = repoDeJuguete('SoloNota', { 'notas.md': 'nota\n', 'src/a.js': 'module.exports = 1;\n' });
  const baseNota = nota.git('rev-parse', 'HEAD');
  fs.unlinkSync(path.join(nota.repo, 'notas.md'));
  const l = ft().listaDelPase([{ repo: r.repo, sello: ft().seal(r.repo).tree, base }, { repo: nota.repo, sello: ft().seal(nota.repo).tree, base: baseNota }]);
  assert.deepStrictEqual(l.frenan, []);
  assert.deepStrictEqual(l.repos.map((x) => x.repo), [r.repo], 'el que sólo borró una nota queda afuera');
  assert.deepStrictEqual(l.repos[0].files, []);
  assert.deepStrictEqual(l.repos[0].borrados, ['src/guard.js']);
  assert.match(l.repos[0].quitado[0].texto, /exigirPermiso/);
});

test('ListaDelPase_LoQuitado_ConTope — el texto tiene tope por archivo y en total; lo que no entra se cuenta, con sus renglones', () => {
  // 🔴 rojo si: un borrado grande llena la lista sin tope, o lo que no entra desaparece sin decir cuánto falta.
  const { TOPE_QUITADO_POR_ARCHIVO: porArchivo, TOPE_QUITADO_TOTAL: total } = ft();
  assert.ok(porArchivo > 0 && total >= porArchivo, 'los topes se publican');
  const largo = Array.from({ length: 400 }, (_, i) => `const renglon${i} = ${i}; // un renglón de relleno para el tope`).join('\n') + '\n';
  const archivos = {};
  for (let i = 0; i < 12; i++) archivos[`src/grande${String(i).padStart(2, '0')}.js`] = largo;
  const r = repoDeJuguete('Grande', archivos);
  const base = r.git('rev-parse', 'HEAD');
  for (const rel of Object.keys(archivos)) fs.unlinkSync(path.join(r.repo, rel));
  fs.writeFileSync(path.join(r.repo, 'src', 'queda.js'), 'module.exports = 1;\n');
  const x = ft().listaDelPase([{ repo: r.repo, sello: ft().seal(r.repo).tree, base }]).repos[0];
  assert.strictEqual(x.borrados.length, 12);
  const suma = x.quitado.reduce((n, q) => n + q.texto.length + q.file.length, 0);
  assert.ok(suma <= total, `el texto de toda la lista, con sus nombres, no pasa el tope total (${suma} > ${total})`);
  for (const q of x.quitado) {
    assert.ok(q.texto.length > 0 && q.texto.length <= porArchivo, `${q.file}: trae texto, sin pasar el tope por archivo`);
    assert.strictEqual(q.renglones, 400);
    const mostrados = q.texto.split('\n').filter((l) => l.startsWith('-')).length;
    assert.strictEqual(q.faltan, 400 - mostrados, `${q.file}: faltan dice cuántos renglones no van`);
  }
  assert.ok(x.quitado.length > 0 && x.quitado.length < 12, 'entran algunos, no todos');
  assert.deepStrictEqual(x.quitado_mas, { archivos: 12 - x.quitado.length, renglones: (12 - x.quitado.length) * 400 }, 'los que no entran, contados');
});

test('ListaDelPase_LoQuitadoNoSeLee_Frena — si no se puede leer lo que el cambio quitó, el pase no se lanza y se dice por qué', () => {
  // 🔴 rojo si: un error al leer lo quitado se toma por «no quitó nada» y la lente de integración no lo mira.
  const l = ft().listaDelPase([{ repo: '/repo/a', sello: 'a'.repeat(40), base: 'b'.repeat(40) }], {
    archivosDe: () => ({ files: ['src/a.js'] }),
    quitadoDe: () => ({ error: 'a: no pude leer lo que el cambio quitó (git roto)' }),
  });
  assert.deepStrictEqual(l.repos, []);
  assert.deepStrictEqual(l.frenan, [{ repo: '/repo/a', motivo: 'a: no pude leer lo que el cambio quitó (git roto)' }]);
});

test('ListaDelPase_LoQuitado_BorradoGrande_ListaAcotada — un cambio que borra cientos de archivos deja la lista con tope y lo de más señal primero', () => {
  // 🔴 rojo si: la lista crece con cada archivo borrado (el pedido de integración no entra y el pase sale no medido
  // siempre), o el renglón quitado de un archivo que sigue queda sin texto detrás de los borrados.
  const { TOPE_QUITADO_TOTAL: total, TOPE_NOMBRES_QUITADO: nombres } = ft();
  assert.ok(nombres > 0, 'el tope de los nombres se publica');
  const archivos = { 'src/api.js': API_CON_PERMISO };
  const cuerpo = Array.from({ length: 40 }, (_, k) => `export function f${k}(x) { if (x < 0) throw new Error('no'); return x + ${k}; }`).join('\n') + '\n';
  for (let i = 0; i < 300; i++) archivos[`src/modulo-viejo/servicio-de-algo-${String(i).padStart(3, '0')}.js`] = cuerpo;
  const r = repoDeJuguete('MuyGrande', archivos);
  const base = r.git('rev-parse', 'HEAD');
  r.git('rm', '-rq', 'src/modulo-viejo');
  fs.writeFileSync(path.join(r.repo, 'src', 'api.js'), 'function api(u) {\n  return 1;\n}\nmodule.exports = api;\n');
  const l = ft().listaDelPase([{ repo: r.repo, sello: ft().seal(r.repo).tree, base }]);
  assert.deepStrictEqual(l.frenan, []);
  const x = l.repos[0];
  const largo = JSON.stringify(l.repos).length;
  assert.ok(largo <= total + nombres + 2048, `la lista entera tiene tope: ${largo} caracteres con 300 archivos borrados`);
  assert.strictEqual(x.borrados.length + (x.borrados_mas || 0), 300, 'los borrados que no se nombran se cuentan');
  assert.ok(x.borrados_mas > 0, 'pasado el tope de nombres, se cuentan');
  assert.strictEqual(x.quitado[0].file, 'src/api.js', 'primero lo quitado de un archivo que sigue');
  assert.match(x.quitado[0].texto, /exigirPermiso\(u\);/);
  const mas = x.quitado_mas || { archivos: 0, renglones: 0 };
  assert.strictEqual(x.quitado.length + mas.archivos, 301, 'los archivos con renglones quitados que no entran se cuentan');
  const enLista = x.quitado.reduce((n, q) => n + q.renglones, 0);
  assert.strictEqual(enLista + mas.renglones, 2 + 300 * 40, 'con sus renglones');
  for (const q of x.quitado) assert.ok(q.texto.length > 0, `${q.file}: lo que se nombra trae su texto`);
});

test('ListaDelPase_RenombreANoCodigo_CuentaComoBorrado — un archivo de código que pasa a no ser código (guard.js → guard.js.off) es código borrado', () => {
  // 🔴 rojo si: apagar un permiso renombrándolo no aparece en lo quitado, o el repo ni entra a la lista.
  const solo = repoDeJuguete('Apaga', { 'src/guard.js': GUARDIA, 'src/a.js': 'module.exports = 1;\n' });
  const baseSolo = solo.git('rev-parse', 'HEAD');
  solo.git('mv', 'src/guard.js', 'src/guard.js.off');
  const otro = repoDeJuguete('ApagaYToca', { 'src/guard.js': GUARDIA, 'src/a.js': 'module.exports = 1;\n' });
  const baseOtro = otro.git('rev-parse', 'HEAD');
  otro.git('mv', 'src/guard.js', 'docs-guard.txt');
  fs.appendFileSync(path.join(otro.repo, 'src', 'a.js'), 'module.exports.b = 2;\n');
  const l = ft().listaDelPase([{ repo: solo.repo, sello: ft().seal(solo.repo).tree, base: baseSolo }, { repo: otro.repo, sello: ft().seal(otro.repo).tree, base: baseOtro }]);
  assert.deepStrictEqual(l.frenan, []);
  assert.deepStrictEqual(l.repos.map((x) => x.repo), [solo.repo, otro.repo], 'el repo que sólo apagó el archivo entra');
  for (const x of l.repos) {
    assert.deepStrictEqual(x.borrados, ['src/guard.js'], `${path.basename(x.repo)}: la ruta de antes, como borrada`);
    const q = x.quitado.find((e) => e.file === 'src/guard.js');
    assert.ok(q && q.borrado === true, `${path.basename(x.repo)}: su entrada, como borrado`);
    assert.strictEqual(q.renglones, 5);
    assert.match(q.texto, /throw new Error\('prohibido'\)/, 'con el contenido de la base');
  }
  assert.deepStrictEqual(l.repos[1].files, ['src/a.js']);
});

test('ListaDelPase_LoQuitado_SinRetornoDeCarro — un archivo con fin de renglón CRLF da sus renglones quitados sin el \\r', () => {
  // 🔴 rojo si: el \r del fin de renglón viaja al pedido del cazador.
  const r = repoDeJuguete('Crlf', { 'src/a.js': 'uno();\r\nValidar();\r\ndos();\r\n' });
  const base = r.git('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(r.repo, 'src', 'a.js'), 'uno();\r\ndos();\r\n');
  const x = ft().listaDelPase([{ repo: r.repo, sello: ft().seal(r.repo).tree, base }]).repos[0];
  assert.match(x.quitado[0].texto, /^-Validar\(\);$/m);
  assert.doesNotMatch(x.quitado[0].texto, /\r/);
});

// 🔴 Falla con: la lectura del árbol entero no da, para alguna ruta, lo mismo que `ls-tree <árbol> -- <ruta>` de a una
// (una carpeta, un submódulo, un permiso, un enlace, un nombre con espacios, comodines o «:», una ruta que no está), y el
// freno de guardar decide distinto que antes de leer cada árbol una vez (T-1016).
test('EntradasDelArbol_RutaPorRuta_IgualQueLsTreeDeAUna (T-1016)', () => {
  const r = repoDeJuguete('arbol', { 'a.js': 'a\n', 'src/b.js': 'b\n', 'src/hondo/c.js': 'c\n', 'con espacio.txt': 'e\n', 'ñandú/ü.txt': 'u\n', 'run.sh': 'echo\n' });
  // el permiso de ejecución, anotado directo en el índice (en Windows el disco no lo guarda)
  const ejecutable = execFileSync('git', ['-C', r.repo, 'hash-object', '-w', path.join(r.repo, 'run.sh')], { encoding: 'utf8' }).trim();
  r.git('update-index', '--cacheinfo', `100755,${ejecutable},run.sh`);
  r.git('update-index', '--add', '--cacheinfo', `160000,${r.git('rev-parse', 'HEAD')},sub`);
  if (process.platform !== 'win32') { fs.symlinkSync('a.js', path.join(r.repo, 'enlace')); r.git('add', 'enlace'); }
  r.git('commit', '-qm', 'variedad');
  // un nombre que Windows no admite ni en el disco ni en el índice entra directo al árbol
  const blobOf = (txt) => execFileSync('git', ['-C', r.repo, 'hash-object', '-w', '--stdin'], { input: txt, encoding: 'utf8' }).trim();
  const treeWith = (tree, rel, txt) => execFileSync('git', ['-C', r.repo, 'mktree', '-z'], { encoding: 'utf8',
    input: `${execFileSync('git', ['-C', r.repo, 'ls-tree', '-z', tree], { encoding: 'utf8' })}100644 blob ${blobOf(txt)}\t${rel}\0` }).trim();
  const arbol = treeWith('HEAD', 'raro[*]?.md', 'r\n');
  const deAUna = (rel) => execFileSync('git', ['-C', r.repo, '--literal-pathspecs', 'ls-tree', arbol, '--', rel], { encoding: 'utf8' }).trim().split('\t')[0];
  const rutas = ['a.js', 'src', 'src/b.js', 'src/hondo', 'src/hondo/c.js', 'con espacio.txt', 'raro[*]?.md', 'ñandú', 'ñandú/ü.txt', 'run.sh', 'sub',
    'no-esta.js', 'a.js/adentro', 'src/no-esta', ...(process.platform !== 'win32' ? ['enlace'] : [])];
  for (const rel of rutas) assert.strictEqual(ft().entradaEnElArbol(r.repo, arbol, rel), deAUna(rel), rel);
  assert.match(ft().entradaEnElArbol(r.repo, arbol, 'sub'), /^160000 commit /);
  assert.match(ft().entradaEnElArbol(r.repo, arbol, 'run.sh'), /^100755 blob /);
  assert.match(ft().entradaEnElArbol(r.repo, arbol, 'src'), /^040000 tree /);
  assert.strictEqual(ft().entradaEnElArbol(r.repo, arbol, 'no-esta.js'), '');
  // un nombre que empieza con «:» se lee por su entrada: leído como una ruta mágica de git daría «», como si no estuviera, y
  // un cambio propio ahí pasaría por igual a main
  const conDosPuntos = treeWith(arbol, ':raro.js', 'dos puntos\n');
  assert.strictEqual(ft().entradaEnElArbol(r.repo, conDosPuntos, ':raro.js'), `100644 blob ${blobOf('dos puntos\n')}`);
  // un árbol que no existe no se lee: null, como cuando fallaba el `ls-tree` de cada ruta
  assert.strictEqual(ft().entradaEnElArbol(r.repo, '0'.repeat(40), 'a.js'), null);
  assert.match(ft().entradasDelArbol(r.repo, '0'.repeat(40)).error, /no pude leer el árbol/);
});

// 🔴 Falla con: una vuelta extra lanzada después de Hallazgos, sin volver a cerrar el paso de revisores, no mueve su
// cierre: el arreglo hecho antes de sellarla (y que sus revisores leyeron en la copia) seguía contando como «cambió código
// después de los revisores», y pasado el tope pedía otra vuelta con la firma del dueño. Lo editado después del sello de
// la última vuelta vista entera sigue pidiendo otra vuelta.
test('T1273 ReviewersRound_VueltaVistaEnteraSinCerrar_LoSelladoNoPideOtra (T-1273)', () => {
  const C = corridaRevisada('s-ft-1273');
  // el cierre de la vuelta 1, una hora antes del arranque de la corrida: la vuelta 2 se sella y se lanza después
  const cierre = Date.parse(C.marcador().startedAt) - 3600 * 1000;
  C.escribir((m) => ({ stepTimings: { ...m.stepTimings, reviewers: { completedAt: new Date(cierre).toISOString(), rounds: 1 } } }));
  const b = path.join(C.codigo.repo, 'src', 'b.js');
  // el arreglo después de Hallazgos, con su evento como lo anota on-edit: pide la vuelta 2
  fs.writeFileSync(b, B_CODIGO);
  C.escribir((m) => ({ fileEvents: [...(m.fileEvents || []), { path: b, ts: new Date(cierre + 60000).toISOString(), code: true }] }));
  assert.deepStrictEqual((C.ronda() || {}).archivos, ['src/b.js'], 'el arreglo pide la vuelta 2');
  const v2 = C.vuelta(2);
  assert.strictEqual(v2.r.status, 0, salida(v2.r));
  // sus revisores se lanzan enteros después del sello; nadie corre `complete-step reviewers`
  lanzarLaVuelta(C, { rerun: [...v2.json.rerun, ...((v2.json.skipped || []).map((s) => s.name))] });
  const registro = path.join(C.estado(), 'advisor-runs', `${C.sid}.jsonl`);
  const esperados = fs.readFileSync(registro, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((d) => d.event === 'step5-start' && d.iter === 2).pop();
  assert.ok(esperados && esperados.expected.length, 'la vuelta 2 anota a quiénes espera');
  assert.ok(C.marcador().fotosAlLanzar && C.marcador().fotosAlLanzar['2'], 'la vuelta 2 deja su foto al lanzar');
  // lanzados no es contados: sin el conteo real de la vuelta, el arreglo sigue pidiéndola
  assert.deepStrictEqual((C.ronda() || {}).archivos, ['src/b.js'], 'sin el conteo de la vuelta 2, sigue pedida');
  const sello = Date.parse(require(path.join(SCRIPTS, 'lib', 'frozen-tree.js')).vueltas(C.estado(), C.sid).filter((x) => x.etiqueta === 'rev-iter2').pop().ts);
  // un conteo verde de antes del sello no vale para esta vuelta
  const contar = (ms) => C.escribir((m) => ({ checks: { ...(m.checks || {}), advisors: 'green' }, checksProvenance: { ...(m.checksProvenance || {}), advisors: 'run-check' },
    checksAt: { ...(m.checksAt || {}), advisors: new Date(ms).toISOString() } }));
  contar(sello - 1000);
  assert.deepStrictEqual((C.ronda() || {}).archivos, ['src/b.js'], 'un conteo anterior al sello no cuenta');
  contar(sello + 30000);
  assert.strictEqual(C.ronda(), null, 'lo que leyó la vuelta 2, contada, no pide otra vuelta');
  // después del sello, un comentario cambiado se compara contra el sello de la vuelta 2: no pide vuelta
  fs.writeFileSync(b, `${B_CODIGO}// el valor de la prueba\n`);
  C.escribir((m) => ({ fileEvents: [...(m.fileEvents || []), { path: b, ts: new Date(sello + 40000).toISOString(), code: true }] }));
  assert.strictEqual(C.ronda(), null, 'sólo un comentario después del sello');
  // un cambio de código después del sello de la vuelta 2 sí la pide
  fs.writeFileSync(b, B_CODIGO.replace('20', '21'));
  C.escribir((m) => ({ fileEvents: [...(m.fileEvents || []), { path: b, ts: new Date(sello + 60000).toISOString(), code: true }] }));
  assert.deepStrictEqual((C.ronda() || {}).archivos, ['src/b.js'], 'lo editado después del sello pide otra vuelta');
});
