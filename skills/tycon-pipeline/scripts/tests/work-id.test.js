#!/usr/bin/env node
'use strict';
// work-id.test.js — la clave de un trabajo sale del checkout principal de su repo y de la rama de su copia
// (@story-10.34).
//
// Un camino corto, una reserva del turno y el sello de un pase quedaban atados al número de la sesión: si la sesión se
// retomaba con otro número, los perdía. La clave del trabajo no cambia con la sesión: dos copias del mismo repo en ramas
// distintas son dos trabajos, y la misma copia escrita de tres formas en Windows es uno solo.
//
// Correr: node --test skills/tycon-pipeline/scripts/tests/work-id.test.js < /dev/null

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const { trabajoDe } = require(path.join(SCRIPTS, 'lib', 'work-id.js'));

// fecha fija y sin mantenimiento automático: un commit de juguete no depende del reloj ni lanza git gc de fondo
const GIT_ENV = { ...process.env, GIT_AUTHOR_DATE: '2026-12-19T12:00:00Z', GIT_COMMITTER_DATE: '2026-12-19T12:00:00Z' };
const gitReal = (dir, args) => spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: GIT_ENV });

function repoConDosCopias() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'work-id-')));
  const repo = path.join(base, 'R');
  fs.mkdirSync(repo);
  const g = (dir, ...args) => {
    const r = gitReal(dir, args);
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return String(r.stdout).trim();
  };
  g(repo, 'init', '-q', '-b', 'main');
  g(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'uno');
  const a = path.join(base, 'R--wt-a');
  const b = path.join(base, 'R--wt-b');
  g(repo, 'worktree', 'add', '-q', '-b', 'a', a);
  g(repo, 'worktree', 'add', '-q', '-b', 'b', b);
  return { base, repo, a, b, g };
}

test('Trabajo_Clave_RepoPrincipalYRama (@story-10.34 @ac-5 T7)', () => {
  const { base, repo, a, b } = repoConDosCopias();
  try {
    const ta = trabajoDe(a);
    const tb = trabajoDe(b);
    assert.ok(ta.clave, JSON.stringify(ta));
    assert.ok(tb.clave, JSON.stringify(tb));
    assert.strictEqual(ta.repo, repo);
    assert.strictEqual(tb.repo, repo);
    assert.strictEqual(ta.rama, 'a');
    assert.strictEqual(tb.rama, 'b');
    assert.notStrictEqual(ta.clave, tb.clave, 'dos copias en ramas distintas son dos trabajos');
    // la clave es un nombre de archivo seguro y no cambia entre lecturas
    assert.match(ta.clave, /^[\w.-]+$/);
    assert.strictEqual(trabajoDe(a).clave, ta.clave);
    // el checkout principal en la rama `main` es otro trabajo
    assert.notStrictEqual(trabajoDe(repo).clave, ta.clave);
    // una subcarpeta de la copia es el mismo trabajo
    const sub = path.join(a, 'sub');
    fs.mkdirSync(sub);
    assert.strictEqual(trabajoDe(sub).clave, ta.clave);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('CabezaSuelta_NoAbreCarril (@story-10.34 @ac-16 T19): sin rama ni rama anotada no hay trabajo; con la anotada, sí', () => {
  const { base, a, g } = repoConDosCopias();
  try {
    g(a, 'checkout', '-q', '--detach');
    const t = trabajoDe(a);
    assert.ok(!t.clave, JSON.stringify(t));
    assert.ok(!t.noMedido, 'una cabeza suelta se sabe: no es «no medido»');
    assert.match(t.problema, /rama/);
    g(a, 'config', '--local', 'tycon.runBranch', 'story/x');
    const conAnotada = trabajoDe(a);
    assert.strictEqual(conAnotada.rama, 'story/x');
    assert.ok(conAnotada.clave);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('GitQueNoContesta_NoMedido (@story-10.34 @ac-17 T20): git que no contesta es «no medido», nunca un trabajo', () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'work-id-nm-')));
  try {
    const sinRespuesta = () => ({ error: Object.assign(new Error('spawnSync git ETIMEDOUT'), { code: 'ETIMEDOUT' }), status: null, stdout: '', stderr: '' });
    const t = trabajoDe(base, { git: sinRespuesta });
    assert.strictEqual(t.noMedido, true, JSON.stringify(t));
    assert.ok(!t.clave);
    assert.match(t.problema, /git/);
    // la rama que no contesta también es «no medido»
    const comunOk = (dir, args) => (args.includes('--git-common-dir')
      ? { status: 0, stdout: `${path.join(base, '.git')}\n`, stderr: '' }
      : { status: 129, stdout: '', stderr: 'fatal: algo raro' });
    const r = trabajoDe(base, { git: comunOk });
    assert.strictEqual(r.noMedido, true, JSON.stringify(r));
    // un git viejo que no conoce --path-format repite la opción como texto: no es una ruta, es «no medido»
    const sinRuta = trabajoDe(base, { git: () => ({ status: 0, stdout: '--path-format=absolute\n', stderr: '' }) });
    assert.strictEqual(sinRuta.noMedido, true, JSON.stringify(sinRuta));
    assert.match(sinRuta.problema, /no es una ruta/);
    // salida 128 sin texto es «no es un repo», no «no medido»
    const muda128 = trabajoDe(base, { git: () => ({ status: 128, stdout: '', stderr: '' }) });
    assert.ok(muda128.fuera && !muda128.noMedido, JSON.stringify(muda128));
    // cabeza suelta y la rama anotada que no se puede leer: «no medido», nunca «suelta»
    const anotadaMuda = trabajoDe(base, { git: (dir, args) => (args.includes('--git-common-dir') ? { status: 0, stdout: `${path.join(base, '.git')}\n`, stderr: '' }
      : args[0] === 'symbolic-ref' ? { status: 1, stdout: '', stderr: '' } : { status: 128, stdout: '', stderr: 'fatal: no puedo leer la config' }) });
    assert.strictEqual(anotadaMuda.noMedido, true, JSON.stringify(anotadaMuda));
    assert.match(anotadaMuda.problema, /no puedo leer la config/);
    // una carpeta que no es un repo se sabe: no es «no medido»
    const fuera = trabajoDe(base);
    assert.ok(!fuera.clave && !fuera.noMedido, JSON.stringify(fuera));
    assert.match(fuera.problema, /repo/);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

// 🔴 Falla con: con la cabeza suelta, la rama anotada que git devuelve con salida 0 y sin texto se tomaba como la rama
// (un trabajo de rama vacía, con clave) o como «suelta», cuando git no dijo nada: es «no medido» (T-1921)
test('RamaAnotadaVacia_ConSalidaCero_NoMedido (@story-10.34 @ac-17 T-1921)', () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'work-id-av-')));
  try {
    const anotadaVacia = (dir, args) => (args.includes('--git-common-dir') ? { status: 0, stdout: `${path.join(base, '.git')}\n`, stderr: '' }
      : args[0] === 'symbolic-ref' ? { status: 1, stdout: '', stderr: '' } : { status: 0, stdout: ' \n', stderr: '' });
    const t = trabajoDe(base, { git: anotadaVacia });
    assert.strictEqual(t.noMedido, true, JSON.stringify(t));
    assert.ok(!t.clave && t.rama === undefined, JSON.stringify(t));
    assert.match(t.problema, /git no contestó al leer la rama/);
    assert.doesNotMatch(t.problema, /commit suelto/);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

// 🔴 Falla con: `trabajoDe` sin carpeta le preguntaba a git por la carpeta del proceso (o por «undefined») y devolvía
// el trabajo de otra copia, o «no medido», en vez de decir que no sabe de qué repo es (T-1921)
test('TrabajoDe_SinCarpeta_NoPreguntaAGit_YLoDice (@story-10.34 T-1921)', () => {
  for (const carpeta of [undefined, null, '']) {
    const llamadas = [];
    const t = trabajoDe(carpeta, { git: (dir, args) => { llamadas.push([dir, ...args]); return { status: 0, stdout: '/x/.git\n', stderr: '' }; } });
    assert.deepStrictEqual(llamadas, [], `${JSON.stringify(carpeta)}: no le pregunta a git`);
    assert.ok(!t.clave && !t.noMedido && !t.fuera, `${JSON.stringify(carpeta)}: ${JSON.stringify(t)}`);
    assert.match(t.problema, /sin carpeta: no sé de qué repo es/, JSON.stringify(carpeta));
  }
});

// 🔴 Falla con: una copia cuya carpeta de git no se llama `.git` (--separate-git-dir, un submódulo) contaba como «fuera
// de un repo» y abría el carril sin clave; una etiqueta con el nombre de la rama daba la rama «heads/<rama>» (pase adversarial)
test('CopiaConGitAparte_YEtiquetaConElNombreDeLaRama_MismoTrabajo (@story-10.34 @ac-5)', () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'work-id-sep-')));
  try {
    const copia = path.join(base, 'copia');
    const gitAparte = path.join(base, 'git-aparte');
    fs.mkdirSync(copia);
    assert.strictEqual(gitReal(copia, ['init', '-q', '--template=', '-b', 'feat/x', `--separate-git-dir=${gitAparte}`]).status, 0);
    fs.writeFileSync(path.join(copia, 'a.txt'), 'a\n');
    gitReal(copia, ['add', '.']);
    assert.strictEqual(gitReal(copia, ['-c', 'user.email=a@b', '-c', 'user.name=a', 'commit', '-qm', 'base']).status, 0);
    const t = trabajoDe(copia);
    assert.ok(t.clave && !t.fuera, JSON.stringify(t));
    assert.strictEqual(t.rama, 'feat/x');
    // una etiqueta que se llama igual que la rama no cambia la rama ni la clave
    assert.strictEqual(gitReal(copia, ['tag', 'feat/x']).status, 0);
    const conEtiqueta = trabajoDe(copia);
    assert.strictEqual(conEtiqueta.rama, 'feat/x', JSON.stringify(conEtiqueta));
    assert.strictEqual(conEtiqueta.clave, t.clave);
    // un repo pelado sí está fuera: no hay copia donde trabajar
    const pelado = path.join(base, 'pelado.git');
    assert.strictEqual(gitReal(base, ['init', '-q', '--bare', pelado]).status, 0);
    const p = trabajoDe(pelado);
    assert.ok(!p.clave && !p.noMedido, JSON.stringify(p));
    // con la carpeta de git aparte, git que no dice si es pelado (o dice otra cosa) es «no medido», nunca «fuera»
    const aparte = (pelo) => (dir, args) => (args.includes('--git-common-dir') ? { status: 0, stdout: `${gitAparte}\n`, stderr: '' }
      : args.includes('--is-bare-repository') ? pelo : { status: 0, stdout: 'refs/heads/feat/x\n', stderr: '' });
    for (const pelo of [{ status: 129, stdout: '', stderr: 'fatal: algo raro' }, { status: 0, stdout: 'quizás\n', stderr: '' }]) {
      const r = trabajoDe(copia, { git: aparte(pelo) });
      assert.strictEqual(r.noMedido, true, JSON.stringify(r));
      assert.ok(!r.clave && !r.fuera);
    }
    // una cabeza que no apunta a una rama local tampoco se adivina
    const otraRef = trabajoDe(copia, { git: (dir, args) => (args.includes('--git-common-dir') ? { status: 0, stdout: `${path.join(copia, '.git')}\n`, stderr: '' }
      : { status: 0, stdout: 'refs/remotes/origin/x\n', stderr: '' }) });
    assert.strictEqual(otraRef.noMedido, true, JSON.stringify(otraRef));
    assert.match(otraRef.problema, /refs\/remotes\/origin\/x/);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('Windows_TresFormasDeLaRuta_UnSoloTrabajo (@story-10.34 @ac-19 T22)', () => {
  const claves = ['D:\\a', 'D:/a', '/d/a', 'd:\\A\\'].map((forma) => {
    const git = (dir, args) => (args.includes('--git-common-dir')
      ? { status: 0, stdout: `${forma.replace(/[\\/]+$/, '')}/.git\n`, stderr: '' }
      : { status: 0, stdout: 'refs/heads/story/x\n', stderr: '' });
    const t = trabajoDe(forma, { plataforma: 'win32', git });
    assert.ok(t.clave, JSON.stringify(t));
    return t.clave;
  });
  assert.strictEqual(new Set(claves).size, 1, `una sola clave: ${claves.join(' · ')}`);
  // otra rama, otro trabajo
  const otra = trabajoDe('D:\\a', { plataforma: 'win32', git: (d, args) => (args.includes('--git-common-dir') ? { status: 0, stdout: 'D:/a/.git\n' } : { status: 0, stdout: 'refs/heads/main\n' }) });
  assert.notStrictEqual(otra.clave, claves[0]);
});

// ── @story-10.34 B4: dos trabajos por sesión, un número por carril, un solo lector ──────────────────────────────────

const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const io = require(path.join(SCRIPTS, 'lib', 'story-gate-io.js'));
const toma = require(path.join(SCRIPTS, 'lib', 'adhoc-take.js'));
const retomadas = require(path.join(RAIZ, 'scripts', 'lib', 'resumed-sessions.js'));

/** Una casa de juguete con la carpeta del estado y sus carriles: `{ home, state, carril(sid, campos) }`. */
function casa(base) {
  const home = path.join(base, 'home');
  const state = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(state, 'adhoc'), { recursive: true });
  const carril = (sid, campos) => {
    fs.writeFileSync(path.join(state, 'adhoc', `${sid}.json`), JSON.stringify(campos));
    return path.join(state, 'adhoc', `${sid}.json`);
  };
  return { home, state, carril };
}

/** Los nombres y el contenido de todo lo que hay bajo `dir`: dos fotos iguales son «no se escribió nada». */
function foto(dir) {
  const out = [];
  const andar = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { out.push(`${path.relative(dir, p)}/`); andar(p); } else out.push(`${path.relative(dir, p)}:${fs.readFileSync(p, 'utf8')}`);
    }
  };
  andar(dir);
  return out;
}

// stable-data: horas relativas a ahora; sólo importa cuál carril es más reciente
const haceMin = (min) => new Date(Date.now() - min * 60000).toISOString();

/** El almacén exporta el lector del carril: sin él, la prueba dice qué falta en vez de tropezar con un `undefined`. */
function exigeElAlmacen(...nombres) {
  const faltan = nombres.filter((n) => typeof io[n] !== 'function');
  assert.deepStrictEqual(faltan, [], `el almacén (story-gate-io.js) no exporta: ${faltan.join(', ')}`);
}

// 🔴 Falla con: un carril que una sesión tomó como segundo (en `adhoc/trabajos/<sesión>/`) no lo veía nadie: la oficina,
// /wip, el aviso de la hora y el estado de la sesión leían `adhoc/<sesión>.json` a mano, y la cadena no lo tomaba si la
// sesión ya llevaba uno de otra copia
test('LectoresDelCarril_LoVenPorLaSesionQueLoLleva (@story-10.34 @ac-23 T25)', () => {
  const { base, a, b } = repoConDosCopias();
  try {
    const { home, state, carril } = casa(base);
    const S1 = 'a1111111-uno';
    const S2 = 'b2222222-dos';
    carril(S2, { reason: 'lo de S2 en la copia A', maxFiles: 3, files: [], allowedFiles: [path.join(a, 'x.js')], cwd: a,
      declaredAt: haceMin(60), lastTouch: haceMin(60), firmadaEn: haceMin(60), datos: 'sin-cambio' });
    const hasta = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
    carril(S1, { reason: 'el de S1 en la copia B, que tomó S2', maxFiles: 3, files: [], allowedFiles: [path.join(b, 'y.js')], cwd: b,
      declaredAt: haceMin(5), lastTouch: haceMin(5), firmadaEn: haceMin(5), datos: 'sin-cambio', until: hasta });
    assert.ok(retomadas.anotarRetomada(state, { de: S1, a: S2 }).ok);
    // S2 ya lleva uno de la copia A: la cadena le pasa el de S1, de la copia B, como su segundo carril
    toma.tomarPorLaCadena(state, S2);
    assert.ok(!fs.existsSync(path.join(state, 'adhoc', `${S1}.json`)), 'la cadena toma el carril de S1 aunque S2 ya lleve uno de otra copia');
    exigeElAlmacen('carrilesQueLleva');
    const lleva = io.carrilesQueLleva(state, S2);
    assert.strictEqual(lleva.carriles.length, 2, JSON.stringify(lleva));
    const segundo = lleva.carriles.find((c) => c.numero !== S2);
    assert.strictEqual(path.dirname(segundo.archivo), path.join(state, 'adhoc', 'trabajos', S2), 'el segundo vive en trabajos/<S2>/');
    assert.strictEqual(segundo.carril.reason, 'el de S1 en la copia B, que tomó S2');
    assert.deepStrictEqual(io.carrilesQueLleva(state, S1).carriles, [], 'S1 ya no lleva nada');

    // la sesión viva es S2; S1 no tiene registro: si algún lector se lo atribuye, sale nombrada
    const sesiones = path.join(home, '.claude', 'sessions');
    fs.mkdirSync(sesiones, { recursive: true });
    fs.writeFileSync(path.join(sesiones, '1.json'), JSON.stringify({ sessionId: S2, pid: process.pid, name: 'Sesion Dos', cwd: b, status: 'idle' }));
    fs.mkdirSync(path.join(state, 'sessions'), { recursive: true });
    for (const s of [S1, S2]) fs.writeFileSync(path.join(state, 'sessions', `${s}.json`), '{}');

    // el estado de la sesión: lo que hace S2 es su carril más reciente, el que tomó; S1 no hace nada
    const SS = require(path.join(RAIZ, 'scripts', 'lib', 'session-state.js'));
    const deS2 = SS.fromDisk(state, S2, { home });
    assert.match(deS2.sentence, /que tomó S2/, JSON.stringify(deS2));
    assert.strictEqual(deS2.endAt, hasta);
    assert.strictEqual(SS.fromDisk(state, S1, { home }).sentence, SS.NO_PIPELINE);

    // el aviso de la hora: S2 anotó su hora en el carril que lleva; a S1 no le queda la de ese carril
    const { hourNotice } = require(path.join(RAIZ, 'scripts', 'lib', 'hour-notice.js'));
    assert.strictEqual(hourNotice({ stateDir: state, sessionId: S2, markerJs: 'marker.js', env: {} }), null);
    assert.ok(hourNotice({ stateDir: state, sessionId: S1, markerJs: 'marker.js', env: {} }), 'el carril ya no da la hora de S1');

    // /wip (y la oficina, que dibuja lo mismo): la fila del carril es de S2; S1 no sale en ningún lado
    const wip = require(path.join(RAIZ, 'scripts', 'tools', 'work-in-progress.js'));
    const w = wip.buildWip({ home, stateDir: state, sessionsDir: sesiones, projectsDir: path.join(home, '.claude', 'projects'), codexHome: path.join(home, '.codex') });
    const fila = w.rows.find((r) => String(r.work).includes('que tomó S2'));
    assert.ok(fila, w.text);
    assert.strictEqual(fila.session, 'Sesion Dos');
    assert.ok(!w.text.includes(S1.slice(0, 8)), w.text);
    assert.ok(!w.halfwayItems.some((x) => x.sid === S1), JSON.stringify(w.halfwayItems));

    // la oficina vuelve a dibujar cuando cambia la carpeta de los carriles de S2
    const { watchedDirs } = require(path.join(RAIZ, 'scripts', 'tools', 'office', 'server.js'));
    assert.ok(watchedDirs(home, state).includes(path.join(state, 'adhoc', 'trabajos', S2)), JSON.stringify(watchedDirs(home, state)));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

// El almacén del camino corto: los únicos archivos que arman la ruta de un carril o recorren `adhoc/`.
const ALMACEN = new Set(['skills/tycon-pipeline/scripts/lib/story-gate-io.js', 'skills/tycon-pipeline/scripts/lib/adhoc-take.js']);
// `estanteDe` lo define adhoc-base.js y lo usa con el número que le pasan: ahí no es una lectura a mano
const DEFINE_EL_ESTANTE = 'skills/tycon-pipeline/scripts/lib/adhoc-base.js';
const LITERAL_ADHOC = /['"`]adhoc['"`]/;

/**
 * El código de `src` sin sus comentarios, con los textos y las expresiones regulares intactos y los renglones en su
 * lugar (un comentario de bloque deja sus saltos de renglón).
 */
function sinComentarios(src) {
  let out = '';
  let i = 0;
  let ultimo = '';
  const pila = [];
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (pila.length && pila[pila.length - 1] === '`') {
      if (c === '\\') { out += c + (d || ''); i += 2; continue; }
      if (c === '`') { pila.pop(); out += c; i += 1; ultimo = c; continue; }
      if (c === '$' && d === '{') { pila.push('{'); out += '${'; i += 2; ultimo = '{'; continue; }
      out += c; i += 1; continue;
    }
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') i += 1; continue; }
    if (c === '/' && d === '*') {
      const f = src.indexOf('*/', i + 2);
      const fin = f < 0 ? n : f + 2;
      out += src.slice(i, fin).replace(/[^\n]/g, '');
      i = fin;
      continue;
    }
    if (c === '\'' || c === '"') {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1); i = j + 1; ultimo = c; continue;
    }
    if (c === '`') { pila.push('`'); out += c; i += 1; continue; }
    if (c === '{') pila.push('{');
    if (c === '}' && pila.length && pila[pila.length - 1] === '{') pila.pop();
    if (c === '/' && (ultimo === '' || /[(,=:[!&|?{};+\-*%<>~^]/.test(ultimo) || /\b(?:return|typeof|case|in|of)$/.test(out.trimEnd()))) {
      let j = i + 1;
      let clase = false;
      while (j < n && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '[') clase = true;
        else if (src[j] === ']') clase = false;
        else if (src[j] === '/' && !clase) break;
        j += 1;
      }
      out += src.slice(i, j + 1); i = j + 1; ultimo = '/';
      continue;
    }
    out += c;
    if (!/\s/.test(c)) ultimo = c;
    i += 1;
  }
  return out;
}

/** Los argumentos (el texto entre los paréntesis, balanceado) y el renglón de cada llamada que empieza con `re`. */
function llamadas(code, re) {
  const out = [];
  const g = new RegExp(re.source, 'g');
  let m;
  while ((m = g.exec(code))) {
    let i = m.index + m[0].length;
    let prof = 1;
    const desde = i;
    while (i < code.length && prof > 0) {
      if (code[i] === '(') prof += 1;
      else if (code[i] === ')') prof -= 1;
      i += 1;
    }
    out.push({ args: code.slice(desde, i - 1), renglon: code.slice(0, m.index).split('\n').length });
  }
  return out;
}

/** Por qué `src` (de `rel`, relativa a la raíz) lee un carril a mano: un renglón por cada forma, o [] si no lo hace. */
function formasAMano(rel, src) {
  if (ALMACEN.has(rel)) return [];
  const code = sinComentarios(src);
  const out = [];
  for (const { args, renglon } of llamadas(code, /(?:\bpath\.|\b(?:posix|win32)\.|(?<![.\w$]))(?:join|resolve)\(/)) {
    if (LITERAL_ADHOC.test(args)) out.push(`${renglon}: une la ruta con 'adhoc'`);
  }
  code.split('\n').forEach((l, k) => {
    if (/\badhoc\/\$\{/.test(l) || /\badhoc\\\\/.test(l)) out.push(`${k + 1}: arma adhoc/\${…}`);
    if (/\badhocPath\(/.test(l) && !/function\s+adhocPath\(/.test(l)) out.push(`${k + 1}: llama a adhocPath(`);
    if (/\b[\w$.]+\(\s*['"`]adhoc['"`]\s*\)/.test(l)) out.push(`${k + 1}: pasa 'adhoc' como único argumento`);
  });
  if (rel !== DEFINE_EL_ESTANTE) {
    for (const { args, renglon } of llamadas(code, /\bestanteDe\(/)) {
      if (/sid|sesi[oó]n|session/i.test(args)) out.push(`${renglon}: llama a estanteDe( con una sesión`);
    }
  }
  for (const { args, renglon } of llamadas(code, /\b(?:readdir|readdirSync|opendir|opendirSync)\(/)) {
    if (/adhoc(?!-shelf)/i.test(args)) out.push(`${renglon}: lista la carpeta adhoc`);
  }
  return out;
}

/**
 * Los archivos de `scripts/` y `skills/` de `raiz` (sin `tests/`, `node_modules/` ni carpetas ocultas) que leen un
 * carril a mano, fuera del almacén: `[{ archivo, formas }]`, con la ruta relativa a `raiz` y `/`.
 */
function lectoresDelCarrilAMano(raiz) {
  const out = [];
  const andar = (dir) => {
    let entradas;
    try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entradas) {
      if (e.name === 'node_modules' || e.name === 'tests' || e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) andar(p);
      else if (/\.[cm]?js$/.test(e.name)) {
        const rel = path.relative(raiz, p).split(path.sep).join('/');
        const formas = formasAMano(rel, fs.readFileSync(p, 'utf8'));
        if (formas.length) out.push({ archivo: rel, formas });
      }
    }
  };
  for (const d of ['scripts', 'skills']) andar(path.join(raiz, d));
  return out.sort((x, y) => x.archivo.localeCompare(y.archivo));
}

module.exports = { lectoresDelCarrilAMano, formasAMano, sinComentarios };

// 🔴 Falla con: quince lugares armaban `adhoc/<sesión>.json` o recorrían `adhoc/` a mano; con dos carriles por sesión,
// cada uno elegía mal a su manera. Lo que lee un carril pasa por el almacén
test('RutaDelCarrilAMano_FueraDelAlmacen_DaRojo (@story-10.34 @ac-23 T26)', () => {
  // las formas sembradas en una carpeta de juguete: cada una da rojo y nombra su archivo
  const juguete = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lectores-carril-')));
  try {
    const sembrar = (rel, txt) => {
      fs.mkdirSync(path.dirname(path.join(juguete, rel)), { recursive: true });
      fs.writeFileSync(path.join(juguete, rel), txt);
    };
    sembrar('scripts/lib/une-la-ruta.js', "const f = path.join(dir, 'adhoc', `${sid}.json`);\n");
    sembrar('scripts/lib/llama-adhoc-path.js', 'const f = io.adhocPath(state, sid);\n');
    sembrar('skills/x/scripts/lista-la-carpeta.js', 'const carpetaAdhoc = donde();\nfor (const n of fs.readdirSync(carpetaAdhoc)) usar(n);\n');
    sembrar('scripts/hooks/leer-adhoc.js', "const carril = leer('adhoc');\n");
    // lo que no es leer a mano: un comentario, el estante con su nombre, el almacén, las pruebas y node_modules
    sembrar('scripts/lib/limpio.js', "// path.join(dir, 'adhoc', sid) y adhocPath(x)\n/* fs.readdirSync(adhocDir) */\nconst e = path.join(dir, 'adhoc-shelf', 'x.json');\nconst t = 'no es adhoc';\n");
    sembrar('skills/tycon-pipeline/scripts/lib/story-gate-io.js', "function adhocPath(d, s) { return path.join(d, 'adhoc', `${s}.json`); }\n");
    sembrar('scripts/tests/algo.test.js', "path.join(dir, 'adhoc', 'x.json');\n");
    sembrar('scripts/node_modules/m/index.js', "path.join(dir, 'adhoc', 'x.json');\n");
    const hallados = lectoresDelCarrilAMano(juguete);
    assert.deepStrictEqual(hallados.map((h) => h.archivo), [
      'scripts/hooks/leer-adhoc.js', 'scripts/lib/llama-adhoc-path.js', 'scripts/lib/une-la-ruta.js', 'skills/x/scripts/lista-la-carpeta.js',
    ], JSON.stringify(hallados, null, 1));
  } finally { fs.rmSync(juguete, { recursive: true, force: true }); }
  // el árbol: nadie fuera del almacén lee un carril a mano
  const aMano = lectoresDelCarrilAMano(RAIZ);
  assert.deepStrictEqual(aMano, [], `leen el carril a mano, fuera del almacén (pasalos a carrilesQueLleva / carrilDeLaSesion / todosLosCarriles / archivoDelCarril):\n${aMano.map((h) => `  ${h.archivo}\n    ${h.formas.join('\n    ')}`).join('\n')}`);
});

// 🔴 Falla con: un carril de hoy (`adhoc/<sesión>.json`, con clave o sin ella) se perdía o se mudaba al actualizar; o el
// segundo carril quedaba a la vista de una versión anterior, que lo tomaba por una sesión
test('CarrilDeHoy_SeLeeIgual_YElPrimeroNoSeMuda (@story-10.34 @ac-12 @ac-13 T32)', () => {
  const { base, a, b } = repoConDosCopias();
  try {
    const { state, carril } = casa(base);
    const S = 's1034t32a';
    const VIEJA = 's1034t32v';
    const t = trabajoDe(a);
    // uno de la B1 (con la clave de su trabajo) y uno de antes (sin clave)
    const deB1 = carril(S, { reason: 'carril de la B1 con su clave', maxFiles: 3, files: [], allowedFiles: [path.join(a, 'x.js')], cwd: a,
      trabajo: { clave: t.clave, repo: t.repo, rama: t.rama }, llevaDesde: haceMin(10), declaredAt: haceMin(10), lastTouch: haceMin(10), firmadaEn: haceMin(10), datos: 'sin-cambio' });
    const deAntes = carril(VIEJA, { reason: 'carril de antes, sin clave', maxFiles: 3, files: [], allowedFiles: [path.join(b, 'y.js')], cwd: b,
      declaredAt: haceMin(10), lastTouch: haceMin(10), firmadaEn: haceMin(10) });
    exigeElAlmacen('carrilesQueLleva', 'carrilDeLaSesion', 'carrilDeLaCopia', 'sesionDelNumero', 'archivoDelCarril', 'carpetaDelPase');
    const antes = foto(state);
    for (const [sid, archivo, copia] of [[S, deB1, a], [VIEJA, deAntes, b]]) {
      const lleva = io.carrilesQueLleva(state, sid);
      assert.deepStrictEqual(lleva.carriles.map((c) => [c.numero, c.archivo]), [[sid, archivo]], `${sid}: es su primer carril, con el número de la sesión`);
      assert.deepStrictEqual(lleva.ilegibles, []);
      const elegido = io.carrilDeLaSesion(state, sid, { cwd: copia });
      assert.strictEqual(elegido && elegido.numero, sid, JSON.stringify(elegido));
      assert.ok(io.readAdhoc(state, sid), `${sid}: se sigue leyendo con la sesión`);
      assert.strictEqual(io.sesionDelNumero(sid), sid);
      assert.strictEqual(io.archivoDelCarril(state, sid), archivo);
    }
    assert.deepStrictEqual(foto(state), antes, 'leerlos no escribe nada: no se migra ni se muda');

    // con un solo carril, la B4 escribe sólo adhoc/<S>.json
    io.recordAdhocFile(state, S, path.join(a, 'x.js'));
    assert.ok(JSON.parse(fs.readFileSync(deB1, 'utf8')).files.includes(path.join(a, 'x.js')));
    assert.ok(!fs.existsSync(path.join(state, 'adhoc', 'trabajos')), 'nada en trabajos/');
    // una sesión sin carril abre en su primer lugar
    assert.deepStrictEqual(io.carrilDeLaCopia(state, 's1034t32n', a), { numero: 's1034t32n', carril: null });

    // los nombres del segundo: <S>~<copia>, con su archivo en trabajos/<S>/ y lo demás al lado, como el primero
    const otra = io.carrilDeLaCopia(state, S, b);
    assert.strictEqual(otra.carril, null, JSON.stringify(otra));
    const m = /^(.+)~([\w-]{12})$/.exec(otra.numero);
    assert.ok(m && m[1] === S, `el número del segundo es ${S}~<12 letras de la copia>: ${otra.numero}`);
    assert.strictEqual(io.sesionDelNumero(otra.numero), S);
    const archivo2 = io.archivoDelCarril(state, otra.numero);
    assert.strictEqual(archivo2, path.join(state, 'adhoc', 'trabajos', S, `${m[2]}.json`));
    assert.strictEqual(io.carpetaDelPase(state, otra.numero), path.join(state, 'adhoc', `${otra.numero}-pase`));
    // el estante sale del número (adhoc-base.js cambia el `~` por `_`): es otro archivo que el de la sesión, y ninguna
    // sesión de verdad (un uuid) se llama así
    const { estanteDe } = require(path.join(SCRIPTS, 'lib', 'adhoc-base.js'));
    const estante = estanteDe(state, otra.numero);
    assert.strictEqual(estante, path.join(state, 'adhoc-shelf', `${S}_${m[2]}.json`));
    assert.notStrictEqual(estante, estanteDe(state, S));
    // quien recorre adhoc/ con el filtro de hoy (sólo `.json`, sin bajar a subcarpetas) no los ve como una sesión
    fs.mkdirSync(path.dirname(archivo2), { recursive: true });
    fs.writeFileSync(archivo2, JSON.stringify({ reason: 'el segundo carril de S', cwd: b }));
    fs.mkdirSync(io.carpetaDelPase(state, otra.numero), { recursive: true });
    fs.mkdirSync(path.dirname(estante), { recursive: true });
    fs.writeFileSync(estante, '[]');
    const comoHoy = fs.readdirSync(path.join(state, 'adhoc')).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -'.json'.length)).sort();
    assert.deepStrictEqual(comoHoy, [S, VIEJA].sort());
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
