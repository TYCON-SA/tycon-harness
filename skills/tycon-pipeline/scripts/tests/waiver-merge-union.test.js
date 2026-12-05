'use strict';
/**
 * waiver-merge-union.test.js — el freno de edición deja cerrar el choque de un merge en `.tycon/runtime-waivers.jsonl`
 * con la unión de los renglones firmados de las dos puntas, y nada más (T-508).
 *
 * El caso: dos ramas firman una exención en vivo cada una. Al traer main a la rama, el archivo choca; la resolución
 * correcta deja los dos renglones. El freno de edición frenaba toda escritura del archivo, también ésa, y el pedido
 * quedaba trabado. Ahora pasa la escritura cuyo resultado es exactamente la unión de los renglones de HEAD y de
 * MERGE_HEAD, cada uno igual, en el orden de su punta, y con la cadena de firmas entera. Sigue frenando: un renglón
 * nuevo, uno cambiado, uno sacado, uno repetido, el orden de una punta dado vuelta, las marcas del choque, y la misma
 * unión sin un merge en curso.
 *
 * Corre el despachador de edición de verdad (`dispatch.js pre-edit`, como lo llama Claude Code) sobre un repo armado
 * en una carpeta temporal, con una HOME temporal. Sin red: el remoto es un repo pelado en la misma carpeta.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { fakeHomeEnv } = require('./lib/fake-home.js');

const SCRIPTS = path.join(__dirname, '..');
const DISPATCH = path.join(SCRIPTS, 'dispatch.js');
const W = require(path.join(SCRIPTS, 'lib', 'runtime-waiver.js'));
const REL = '.tycon/runtime-waivers.jsonl';

/**
 * Un repo con una firma de base, una rama que firma una historia y un main que firma otra, con el merge de main en la
 * rama ya chocado (sin `chocar`, el repo queda en la rama sin merge en curso). `{ dir, r, home, log, head, merge }`.
 */
function lab(t, { chocar = true } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't508-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, 'home');
  const r = path.join(dir, 'repo');
  const bare = path.join(dir, 'origin.git');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(r, '.tycon'), { recursive: true });
  const env = { ...process.env, ...fakeHomeEnv(home) };
  for (const k of Object.keys(env)) if (/^GIT_/.test(k)) delete env[k];
  // la misma fecha en cada commit: la historia del laboratorio sale igual en cada vuelta
  Object.assign(env, { GIT_AUTHOR_DATE: '2026-12-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-12-01T00:00:00Z' });
  const git = (...a) => execFileSync('git', ['-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', '-c', 'maintenance.auto=false',
    '-c', 'gc.auto=0', '-c', 'commit.gpgsign=false', ...a], { cwd: r, env, encoding: 'utf8', stdio: 'pipe' });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare], { env, stdio: 'pipe' });
  git('init', '-q', '-b', 'main', '.');
  git('remote', 'add', 'origin', bare);
  const log = path.join(r, REL);
  const firmar = (story) => W.appendWaiver({ story, acs: [3], matrixHash: 'm', approvedBy: 'lab', nowIso: '2026-12-01T00:00:00Z',
    declHashByAc: { 3: `d${story}` }, logPath: log });
  fs.writeFileSync(path.join(r, 'README.md'), 'x\n');
  firmar('1.1');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('push', '-q', 'origin', 'main');
  git('checkout', '-q', '-b', 'rama');
  firmar('7.57');
  git('commit', '-q', '-am', 'la rama firma la 7.57');
  git('checkout', '-q', 'main');
  firmar('8.159');
  git('commit', '-q', '-am', 'main firma la 8.159');
  git('push', '-q', 'origin', 'main');
  git('checkout', '-q', 'rama');
  git('fetch', '-q', 'origin');
  const head = git('show', `HEAD:${REL}`);
  const merge = git('show', `origin/main:${REL}`);
  if (chocar) {
    assert.throws(() => git('merge', '-q', '--no-edit', 'origin/main'), 'el merge tiene que chocar');
    assert.match(fs.readFileSync(log, 'utf8'), /^<<<<<<< /m, 'el archivo quedó con las marcas del choque');
  }
  return { dir, r, home, env, log, head, merge, git };
}

const renglones = (s) => String(s).split('\n').filter(Boolean);
/** La unión: los renglones de HEAD y después los de MERGE_HEAD que HEAD no tiene. */
const union = (l) => `${[...new Set([...renglones(l.head), ...renglones(l.merge)])].join('\n')}\n`;

/** El despachador de edición sobre una herramienta y su entrada. `{ code, err }`. */
function edicion(l, tool, toolInput) {
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { file_path: l.log, ...toolInput }, cwd: l.r, session_id: 's-t508' });
  const p = spawnSync(process.execPath, [DISPATCH, 'pre-edit'], { input, cwd: l.r, encoding: 'utf8', env: l.env });
  return { code: p.status, err: p.stderr || '' };
}
const pasa = (r, que) => assert.notStrictEqual(r.code, 2, `no tenía que frenar (${que})\n${r.err}`);
const frena = (r, que) => {
  assert.strictEqual(r.code, 2, `tenía que frenar (${que}); salió ${r.code}\n${r.err}`);
  assert.match(r.err, /no se escribe a mano/, `${que}: el mensaje de la constancia`);
  return r;
};

test('T1 Union_ConMergeEnCurso_PorWrite_Pasa', (t) => {
  const l = lab(t);
  const u = union(l);
  assert.strictEqual(renglones(u).length, 3, 'la base, la de la rama y la de main');
  pasa(edicion(l, 'Write', { content: u }), 'la unión de las dos puntas');
  // main primero y la rama después también es la unión: cada punta conserva su orden
  pasa(edicion(l, 'Write', { content: `${[...new Set([...renglones(l.merge), ...renglones(l.head)])].join('\n')}\n` }), 'la unión con main primero');
  // la unión deja la cadena entera: ninguna firma de las dos puntas se descarta
  fs.writeFileSync(path.join(l.dir, 'u.jsonl'), u);
  assert.deepStrictEqual(W.verifyChain(path.join(l.dir, 'u.jsonl')).discarded, [], 'la cadena de la unión está entera');
});

test('T2 Union_ConMergeEnCurso_PorEdit_SobreLasMarcas_Pasa', (t) => {
  const l = lab(t);
  const actual = fs.readFileSync(l.log, 'utf8');
  const desde = actual.indexOf('<<<<<<< ');
  const hasta = actual.indexOf('\n', actual.indexOf('>>>>>>> ')) + 1;
  const bloque = actual.slice(desde, hasta);
  const nuevos = [...renglones(l.head), ...renglones(l.merge)].filter((x, i, a) => a.indexOf(x) === i && !actual.slice(0, desde).includes(x));
  pasa(edicion(l, 'Edit', { old_string: bloque, new_string: `${nuevos.join('\n')}\n` }), 'el bloque del choque cambiado por los dos renglones');
});

test('T3 Union_SigueFrenando_RenglonNuevo_Cambiado_Sacado_Repetido_Reordenado_Marcas', (t) => {
  const l = lab(t);
  const u = renglones(union(l));
  const otra = JSON.parse(u[1]);
  otra.story = '9.99';
  assert.match(frena(edicion(l, 'Write', { content: `${[...u, JSON.stringify(otra)].join('\n')}\n` }), 'un renglón nuevo').err, /no está firmado en ninguna/);
  const cambiada = JSON.parse(u[2]);
  cambiada.approvedBy = 'otro';
  assert.match(frena(edicion(l, 'Write', { content: `${[u[0], u[1], JSON.stringify(cambiada)].join('\n')}\n` }), 'un renglón cambiado').err, /no está firmado en ninguna/);
  frena(edicion(l, 'Write', { content: `${u[1]}x\n${u[0]}\n${u[2]}\n` }), 'un renglón con una letra de más');
  assert.match(frena(edicion(l, 'Write', { content: l.merge }), 'la versión de main sola: saca el renglón de la rama').err, /saca un renglón/);
  assert.match(frena(edicion(l, 'Write', { content: l.head }), 'la versión de la rama sola: saca el renglón de main').err, /saca un renglón/);
  assert.match(frena(edicion(l, 'Write', { content: `${[...u, u[1]].join('\n')}\n` }), 'un renglón repetido').err, /repite un renglón/);
  assert.match(frena(edicion(l, 'Write', { content: `${[u[1], u[0], u[2]].join('\n')}\n` }), 'el orden de la rama dado vuelta').err, /cambia el orden/);
  assert.match(frena(edicion(l, 'Write', { content: fs.readFileSync(l.log, 'utf8') }), 'las marcas del choque').err, /no está firmado en ninguna/);
  // una edición que no se puede aplicar (el texto viejo no está) no es la unión
  frena(edicion(l, 'Edit', { old_string: 'no está en el archivo', new_string: u.join('\n') }), 'un Edit que no aplica');
});

test('T4 Union_SinMergeEnCurso_Frena', (t) => {
  const l = lab(t, { chocar: false });
  frena(edicion(l, 'Write', { content: union(l) }), 'la misma unión sin un merge en curso');
  frena(edicion(l, 'Edit', { old_string: renglones(l.head)[1], new_string: renglones(l.head)[1] }), 'un Edit sin un merge en curso');
});

test('T5 Union_ConstanciaDeOtroArchivo_SigueFrenando', (t) => {
  const l = lab(t);
  // la excepción es sólo para las exenciones en vivo: otra constancia del mismo repo, con el mismo merge, frena igual
  const otra = path.join(l.r, '.tycon', 'exemptions.jsonl');
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: otra, content: union(l) }, cwd: l.r, session_id: 's-t508' });
  const p = spawnSync(process.execPath, [DISPATCH, 'pre-edit'], { input, cwd: l.r, encoding: 'utf8', env: l.env });
  assert.strictEqual(p.status, 2, `exemptions.jsonl tenía que frenar\n${p.stderr}`);
});

/** El freno de consola sobre `command`, corrido en el repo del laboratorio. `{ code, err }`. */
function consola(l, command) {
  const env = { ...l.env };
  for (const k of Object.keys(env)) if (/^TYCON_|^CLAUDE_CODE_SESSION_ID$|^CODEX_/.test(k)) delete env[k];
  env.TYCON_GUIDES_DIR = path.join(SCRIPTS, '..', '..', '..');
  const p = spawnSync(process.execPath, [path.join(SCRIPTS, 'on-bash-write-gate.js')], { cwd: l.r, env, encoding: 'utf8',
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 's-t511', cwd: l.r, tool_name: 'Bash', tool_input: { command } }) });
  return { code: p.status, err: p.stderr || '' };
}

test('T6 MergeFile_PorConsola_EscribeLaConstancia_Frena @T-511', (t) => {
  // `git merge-file` escribe el resultado sobre su primer archivo. El freno de consola no lo contaba como escritura, y
  // dejaba pasar cualquier texto sobre las exenciones en vivo sin mirarlo: el choque se cierra con la herramienta de
  // edición (la unión, T1) o con catch-up-main.js, que miran el contenido
  const l = lab(t);
  const base = path.join(l.dir, 'base.jsonl');
  const otra = path.join(l.dir, 'main.jsonl');
  fs.writeFileSync(base, '');
  fs.writeFileSync(otra, l.merge);
  frena(consola(l, `git merge-file --union ${REL} ${base} ${otra}`), 'merge-file --union sobre las exenciones en vivo');
  frena(consola(l, `git merge-file ${REL} ${base} ${otra}`), 'merge-file sin --union');
  frena(consola(l, `git -C ${l.r} merge-file -L rama -L base -L main --union ${REL} ${base} ${otra}`), 'con -C y las etiquetas antes');
  frena(consola(l, `git merge-file --union --diff-algorithm histogram -q -- ${REL} ${base} ${otra}`), 'con una opción con valor y --');
  frena(consola(l, `git merge-file --union .tycon/exemptions.jsonl ${base} ${otra}`), 'sobre otra constancia');
  // a la salida estándar no escribe el archivo; el resultado redirigido a él lo frena la regla de siempre
  const p = consola(l, `git merge-file -p --union ${REL} ${base} ${otra}`);
  assert.notStrictEqual(p.code, 2, `merge-file -p no escribe el archivo: no tenía que frenar\n${p.err}`);
  frena(consola(l, `git merge-file --stdout --union ${REL} ${base} ${otra} > ${REL}`), 'el resultado redirigido al archivo');
});
