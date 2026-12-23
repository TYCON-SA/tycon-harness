'use strict';
/**
 * frozen-lists.test.js — una lista de pendientes congelada no se vuelve a escribir: los pendientes van al tablero. Una lista
 * está congelada si su renglón 1 trae la marca `tycon:congelada`, se llame como se llame. El freno la niega por Edit, Write y
 * la consola (también PowerShell), y manda a `board.js add`. Si algo falla al mirar, deja pasar y lo anota. Se apaga con
 * TYCON_FROZEN_LIST_GUARD=0. Todo en una casa de juguete: nada lee la casa real.
 * stable-data: ninguna prueba depende del día ni crea commits.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const PIPE = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts');
const FL = require('../lib/frozen-lists.js');
// las rutas de Windows dentro de un comando, con `/` como las escribe un agente (bash se come cada `\` sin comillas)
const { sh } = require('./lib/shell-path.js');
const HANDLER = require(path.join(PIPE, 'on-frozen-list-write.js'));
const BASH = require(path.join(PIPE, 'on-bash-write-gate.js'));
const { CHAINS } = require(path.join(PIPE, 'dispatch.js'));
const { stateDir } = require(path.join(PIPE, 'lib', 'state-dir.js'));

const MARCA = '# LISTA ÚNICA — CONGELADA 4/12/2026: los pendientes están en el tablero (board.js) <!-- tycon:congelada -->';
// los otros frenos de la consola, apagados: estas pruebas miran sólo el de las listas congeladas
const SOLO_ESTE = { TYCON_STORY_GATE: 'off', TYCON_STORY_SKILL_GATE: 'off', TYCON_COORDINATION_WRITE_GUARD: '0', TYCON_FROZEN_LIST_GUARD: undefined, TYCON_NO_RUN_CHANGE: '1' };

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

function casaNueva(t) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'congeladas-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const casa = path.join(raiz, 'casa');
  const estado = stateDir(casa);
  fs.mkdirSync(estado, { recursive: true });
  const notas = path.join(raiz, 'notas');
  fs.mkdirSync(notas);
  // congelada con un nombre cualquiera; otra con nombre de lista y sin marca; otra con la marca en el renglón 2
  fs.writeFileSync(path.join(notas, 'apuntes.md'), `${MARCA}\n\n| Id | Qué |\n|---|---|\n| A1 | algo |\n`);
  fs.writeFileSync(path.join(notas, 'lista-unica.md'), '# Lista única\n\n- algo\n');
  fs.writeFileSync(path.join(notas, 'marca-abajo.md'), `# Título\n${MARCA}\n`);
  return { raiz, casa, estado, notas };
}

const opts = (toy) => ({ home: toy.casa, stateDir: toy.estado });
const editar = (toy, archivo, tool = 'Edit') => conEnv(SOLO_ESTE, () => HANDLER.handle(
  { hook_event_name: 'PreToolUse', session_id: 's1', tool_name: tool, tool_input: { file_path: archivo }, cwd: toy.raiz }, opts(toy)));
const consola = (toy, cmd, tool = 'Bash') => conEnv(SOLO_ESTE, () => BASH.handle(
  { hook_event_name: 'PreToolUse', session_id: 's1', tool_name: tool, tool_input: { command: cmd }, cwd: toy.notas }, opts(toy)));
const negada = (r) => Boolean(r && r.block && r.block.includes('lista congelada'));
const erroresDeGanchos = (toy) => { try { return fs.readFileSync(path.join(toy.estado, 'hook-errors.log'), 'utf8'); } catch { return ''; } };

test('T1 Marca_EnElRenglonUno_NoPorElNombre @tablero-unico — congelada es la que trae la marca en el renglón 1', (t) => {
  const toy = casaNueva(t);
  assert.strictEqual(FL.isFrozen(path.join(toy.notas, 'apuntes.md')), true);
  assert.strictEqual(FL.isFrozen(path.join(toy.notas, 'lista-unica.md')), false, 'el nombre no alcanza');
  assert.strictEqual(FL.isFrozen(path.join(toy.notas, 'marca-abajo.md')), false, 'la marca va en el renglón 1');
  assert.strictEqual(FL.isFrozen(path.join(toy.notas, 'no-existe.md')), false);
  assert.strictEqual(FL.MARK, 'tycon:congelada');
});

test('T2 EditYWrite_SobreCongelada_SeNiegan @tablero-unico — el mensaje manda al tablero con board.js add', (t) => {
  const toy = casaNueva(t);
  const archivo = path.join(toy.notas, 'apuntes.md');
  for (const tool of ['Edit', 'Write']) {
    const r = editar(toy, archivo, tool);
    assert.ok(negada(r), `${tool}: ${r && r.block}`);
    assert.ok(r.block.includes(archivo), 'nombra el archivo');
    assert.match(r.block, /board\.js[^\n]* add titulo=/);
  }
  assert.strictEqual(editar(toy, path.join(toy.notas, 'lista-unica.md')), null, 'sin la marca pasa');
  assert.strictEqual(editar(toy, path.join(toy.notas, 'nueva.md'), 'Write'), null, 'un archivo nuevo pasa');
  // con la ruta relativa al cwd del evento
  assert.ok(negada(conEnv(SOLO_ESTE, () => HANDLER.handle({ session_id: 's1', tool_name: 'Edit', tool_input: { file_path: 'notas/apuntes.md' }, cwd: toy.raiz }, opts(toy)))));
});

test('T3 Consola_EscribirOBorrar_SeNiega @tablero-unico — echo, sed -i, tee, cp, mv y rm sobre la congelada', (t) => {
  const toy = casaNueva(t);
  for (const cmd of [
    'echo "| A9 | nueva |" >> apuntes.md',
    "sed -i '' 's/algo/otra/' apuntes.md",
    'printf x | tee -a apuntes.md',
    'cp lista-unica.md apuntes.md',
    'mv lista-unica.md apuntes.md',
    'rm apuntes.md',
    sh`echo x >> ${path.join(toy.notas, 'apuntes.md')}`,
  ]) assert.ok(negada(consola(toy, cmd)), cmd);
  for (const cmd of ['cat apuntes.md', 'grep -n A1 apuntes.md', 'echo x >> lista-unica.md', 'cp apuntes.md copia.md']) {
    assert.ok(!negada(consola(toy, cmd)), `pasa: ${cmd}`);
  }
});

test('T4 PowerShell_RutaDeWindows_SeNiega @tablero-unico — Add-Content y Set-Content con la ruta a la Windows', (t) => {
  const toy = casaNueva(t);
  for (const cmd of ["Add-Content -Path '.\\apuntes.md' -Value 'x'", 'Set-Content -Path .\\apuntes.md -Value x', "Out-File -FilePath '.\\apuntes.md' -Append"]) {
    assert.ok(negada(consola(toy, cmd, 'PowerShell')), cmd);
  }
  assert.ok(!negada(consola(toy, "Get-Content -Path '.\\apuntes.md'", 'PowerShell')), 'leer pasa');
});

test('T5 Interruptor_YFallaAbierta @tablero-unico — apagado pasa; si no puede leer el archivo, pasa y lo anota', (t) => {
  const toy = casaNueva(t);
  const archivo = path.join(toy.notas, 'apuntes.md');
  assert.strictEqual(conEnv({ ...SOLO_ESTE, TYCON_FROZEN_LIST_GUARD: '0' }, () => HANDLER.handle({ session_id: 's1', tool_name: 'Edit', tool_input: { file_path: archivo }, cwd: toy.raiz }, opts(toy))), null);
  assert.ok(!negada(conEnv({ ...SOLO_ESTE, TYCON_FROZEN_LIST_GUARD: '0' }, () => BASH.handle({ session_id: 's1', tool_name: 'Bash', tool_input: { command: 'echo x >> apuntes.md' }, cwd: toy.notas }, opts(toy)))));
  // una carpeta (aunque se llame como un archivo) no es una lista: pasa, por Edit y por la consola, sin renglón en el
  // registro de errores de ganchos, que cuenta fallas de verdad
  const carpeta = path.join(toy.notas, 'carpeta.md');
  fs.mkdirSync(carpeta);
  assert.strictEqual(editar(toy, carpeta), null);
  assert.ok(!negada(consola(toy, 'ls carpeta.md > /dev/null; echo x >> carpeta.md')));
  assert.strictEqual(erroresDeGanchos(toy), '', 'una carpeta no deja renglón');
  // una ruta que no se puede abrir (un byte nulo, en cualquier sistema): pasa y deja su renglón
  assert.strictEqual(editar(toy, path.join(toy.notas, 'ma\u0000l.md')), null);
  assert.match(erroresDeGanchos(toy), /frozen-lists: /);
});

test('T6 Despachador_ElManejadorEstaEnLaCadena @tablero-unico — antes de editar, abierto: si no corre, deja pasar', () => {
  const e = CHAINS['pre-edit'].find((x) => x.name === 'on-frozen-list-write');
  assert.ok(e, 'el despachador lo corre antes de cada edición');
  assert.strictEqual(e.failMode, 'open');
  assert.strictEqual(e.effect, 'blocks');
});

// 🔴 Falla con: una lista nueva de pendientes armada en la carpeta de la coordinadora en vez de fechar el tablero (la
// coordinadora armó dos el mismo día). Un .md NUEVO en una carpeta `coordinadora/` cuyo nombre dice lista, pendientes,
// triaje, barrido o unificado se niega por Edit, Write y la consola, con el mismo mensaje: el pendiente va con board.js
// add. Los encargos, los .md que ya existen y los de otras carpetas pasan.
test('T7 ListaNueva_EnLaCoordinadora_SeNiega — un .md nuevo con nombre de lista de pendientes va al tablero', (t) => {
  const toy = casaNueva(t);
  const coord = path.join(toy.raiz, 'coordinadora');
  fs.mkdirSync(coord);
  fs.writeFileSync(path.join(coord, 'triaje-pendientes-viejo.md'), '# triaje\n');
  for (const nombre of ['lista-unificada-2026-12-04.md', 'pendientes-de-la-noche.md', 'triaje-2026-12-04.md', 'barrido-fuentes.md', 'Lista.md']) {
    const archivo = path.join(coord, nombre);
    const r = editar(toy, archivo, 'Write');
    assert.ok(negada(r), `Write ${nombre}: ${r && r.block}`);
    assert.match(r.block, /board\.js[^\n]* add titulo=/);
    assert.ok(negada(consola({ ...toy, notas: coord }, `cat > ${nombre} <<'EOF'\n- algo\nEOF`)), `consola ${nombre}`);
  }
  // pasan: un encargo (aunque diga pendientes), uno que ya existe, otro nombre, otra carpeta, otra extensión
  for (const archivo of [path.join(coord, 'encargo-pendientes-de-la-noche-2026-12-04.md'), path.join(coord, 'triaje-pendientes-viejo.md'),
    path.join(coord, 'T458-medicion-2026-12-04.md'), path.join(toy.notas, 'lista-nueva.md'), path.join(coord, 'lista-firmas.txt')]) {
    assert.strictEqual(editar(toy, archivo, 'Write'), null, `pasa: ${archivo}`);
  }
});
