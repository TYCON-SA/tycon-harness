#!/usr/bin/env node
'use strict';
// safety-guard-processes.test.js — los programas que lanza el freno de seguridad en una llamada común (A362).
//
// El freno corre antes de cada comando de cada sesión, y cada proceso que lanza cuesta: 1-3 ms en una máquina quieta,
// 4-10 veces más en una cargada, y con muchos procesos una llamada se acerca al segundo. La prueba pone delante
// del PATH envoltorios que anotan cada ejecución de los programas que el freno puede lanzar y después corren el real.
// Mira lo que se puede contar sin depender de la máquina: qué programas corrieron y cuántas veces. Lo que decide el
// freno lo cuidan sus casos del banco (scripts/controls-bench/cases/hooks/01-frenos-duros.json y los demás).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const GUARD = path.join(__dirname, '..', 'hooks', 'safety-guard-pre.sh');
// el usuario de verdad: el freno busca los pedidos de la ventana en su casa, y con un usuario que no existe los consulta
// siempre (con un node). Sólo mira si hay archivos; no escribe en ella
const USER = os.userInfo().username;
const PROGRAMAS = ['cat', 'dirname', 'rm', 'mkdir', 'tr', 'jq', 'node', 'ps', 'grep', 'sed', 'awk', 'head', 'id'];

/** Una casa de prueba y una carpeta de envoltorios que anotan cada programa en un registro y corren el real. */
function lab(t, { conJq = true } = {}) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sg-procesos-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const casa = path.join(raiz, 'casa');
  const bin = path.join(raiz, 'bin');
  const registro = path.join(raiz, 'programas.log');
  fs.mkdirSync(casa); fs.mkdirSync(bin);
  for (const p of PROGRAMAS) {
    const real = spawnSync('bash', ['-c', `command -v ${p}`], { encoding: 'utf8' }).stdout.trim();
    if (!real || (p === 'jq' && !conJq)) continue;
    fs.writeFileSync(path.join(bin, p), `#!/bin/sh\necho ${p} >> "${registro}"\nexec "${real}" "$@"\n`);
    fs.chmodSync(path.join(bin, p), 0o755);
  }
  // sin jq: cada carpeta del PATH que trae jq se cambia por una copia de enlaces sin él. Sacar la carpeta entera no
  // sirve: en Linux jq vive en /usr/bin, junto con bash y lo básico. En Windows se llama jq.exe, y bash lo encuentra
  // igual como `jq`: se saca con cualquiera de los dos nombres
  const esJq = (e) => e === 'jq' || e.toLowerCase() === 'jq.exe';
  const sinJq = (process.env.PATH || '').split(path.delimiter).filter(Boolean).map((d, i) => {
    let entradas;
    try { entradas = fs.readdirSync(d); } catch { return d; }
    if (!entradas.some(esJq)) return d;
    const espejo = path.join(raiz, `sin-jq-${i}`);
    fs.mkdirSync(espejo);
    for (const e of entradas) if (!esJq(e)) { try { fs.symlinkSync(path.join(d, e), path.join(espejo, e)); } catch { /* una entrada que no se enlaza no hace falta */ } }
    return espejo;
  });
  // si quedó un jq a mano, la prueba no mide lo que dice: se dice, en vez de dar por bueno un node que no se pidió
  if (!conJq) {
    const queda = spawnSync('bash', ['-c', 'command -v jq'], { encoding: 'utf8', env: { ...process.env, PATH: sinJq.join(path.delimiter) } }).stdout.trim();
    assert.strictEqual(queda, '', `el PATH sin jq todavía trae ${queda}`);
  }
  const PATH = [bin, ...(conJq ? (process.env.PATH || '').split(path.delimiter) : sinJq)].join(path.delimiter);
  return { casa, registro, PATH };
}

/** Una llamada al freno con la entrada de la herramienta; devuelve la salida y cuántas veces corrió cada programa. */
function llamar({ casa, registro, PATH }, herramienta, command) {
  fs.rmSync(registro, { force: true });
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'sg-procesos', tool_name: herramienta, cwd: casa, tool_input: { command } });
  const r = spawnSync('bash', [GUARD], { input, encoding: 'utf8', timeout: 60000, env: { PATH, HOME: casa, USERPROFILE: casa, USER } });
  const veces = {};
  for (const p of (fs.existsSync(registro) ? fs.readFileSync(registro, 'utf8') : '').split('\n').filter(Boolean)) veces[p] = (veces[p] || 0) + 1;
  return { code: r.status, err: String(r.stderr), veces };
}

const COMUNES = [['Bash', 'ls -la'], ['Bash', 'npm test -- foo'], ['PowerShell', 'Get-ChildItem; Remove-Item -Recurse -Force build']];

// 🔴 Falla con: la entrada leída de a un campo (un jq por campo) y los dirname, cat, rm, mkdir y tr de cada llamada.
test('T1 SafetyGuard_CommonCall_OneJqAndNoHelperPrograms @fila-A362 — una llamada común lee la entrada con un solo jq y no lanza dirname, cat, rm, mkdir ni tr', (t) => {
  const L = lab(t);
  for (const [h, c] of COMUNES) {
    const r = llamar(L, h, c);
    assert.equal(r.code, 0, `${c}: ${r.err}`);
    assert.equal(r.veces.jq || 0, 1, `${c}: un solo jq para toda la entrada (${JSON.stringify(r.veces)})`);
    for (const p of ['dirname', 'cat', 'rm', 'mkdir', 'tr', 'node']) assert.equal(r.veces[p] || 0, 0, `${c}: ${p} (${JSON.stringify(r.veces)})`);
  }
});

// 🔴 Falla con: sin jq, un node por campo (cada uno cuesta 30-200 ms).
test('T2 SafetyGuard_CommonCallWithoutJq_OneNode @fila-A362 — sin jq, la entrada se lee con un solo node', (t) => {
  const L = lab(t, { conJq: false });
  for (const [h, c] of COMUNES) {
    const r = llamar(L, h, c);
    assert.equal(r.code, 0, `${c}: ${r.err}`);
    assert.equal(r.veces.node || 0, 1, `${c}: un solo node (${JSON.stringify(r.veces)})`);
  }
});

// de guardia: lo que el freno frena sigue frenado, con la lectura nueva
test('T3 SafetyGuard_StillBlocks @fila-A362 — lo que frena sigue frenado, con jq y sin jq', (t) => {
  for (const conJq of [true, false]) {
    const L = lab(t, { conJq });
    const r = llamar(L, 'Bash', 'rm -rf /');
    assert.equal(r.code, 2, `rm -rf / (jq: ${conJq}): ${r.err}`);
    const p = llamar(L, 'PowerShell', 'Remove-Item -Recurse -Force C:\\');
    assert.equal(p.code, 2, `Remove-Item C:\\ (jq: ${conJq}): ${p.err}`);
  }
});

// de guardia: la entrada que no se puede leer sigue frenando, y los campos raros se leen como antes
test('T4 SafetyGuard_OddInput_SameAsBefore @fila-A362 — entrada vacía, rota o con campos raros: lo mismo que antes', (t) => {
  const L = lab(t);
  const crudo = (input) => spawnSync('bash', [GUARD], { input, encoding: 'utf8', timeout: 60000, env: { PATH: L.PATH, HOME: L.casa, USERPROFILE: L.casa, USER } });
  assert.equal(crudo('').status, 2, 'vacía: frena');
  assert.equal(crudo('{"tool_input":').status, 2, 'rota: frena');
  assert.equal(crudo('{"a":1}{"b":2}').status, 2, 'dos documentos: frena');
  assert.equal(crudo(JSON.stringify({ tool_name: 'Bash', tool_input: 'rm -rf /' })).status, 2, 'tool_input que no es un objeto: frena (no se puede leer el comando)');
  // un comando que no es texto se lee como su JSON, igual que antes: el rm de adentro sigue a la vista
  assert.equal(crudo(JSON.stringify({ tool_name: 'Bash', cwd: '/tmp', tool_input: { command: ['rm', '-rf', '/'] } })).status, 0, 'un comando que no es texto: lo mismo que antes');
  // saltos de línea al final y un NUL escapado: se leen como antes (los saltos del final se van; el NUL, también)
  assert.equal(crudo(JSON.stringify({ tool_name: 'Bash', cwd: '/tmp', tool_input: { command: 'rm -rf /\n\n' } })).status, 2, 'rm -rf / con saltos al final: frena');
  assert.equal(crudo(JSON.stringify({ tool_name: 'Bash', cwd: '/tmp', tool_input: { command: 'rm -rf \u0000/' } })).status, 2, 'rm -rf con un NUL escapado en el medio: frena');
  assert.equal(crudo(JSON.stringify({ tool_name: 'Bash', cwd: '/tmp', tool_input: { command: '' } })).status, 0, 'comando vacío: pasa callado');
});

// ── El reglamento de los frenos (decisión 91): borrados preguntan a scripts/lib/command-rules.json ────────────────────
// La foto de main (32189b869) antes de pasar borrados a la tabla: herramienta, comando, salida, regla, motivo y
// alternativa. Con el hecho que le toca a cada uno, para cambiarle la fila.
const FOTO = [
  ['sudo-rm', 'Bash', 'sudo rm /etc/hosts', 2, 'FS-C1', 'sudo rm es irrecuperable y suele indicar workaround a un permission issue real.', 'Diagnosticá el permiso o pediendo elevación puntual, no borres con sudo.'],
  ['deletes-root', 'Bash', 'rm -rf /', 2, 'FS-C2', "rm -rf sobre raíz '/'. Irreversible y catastrófico.", 'Si querés borrar algo, especificá el path completo (ej: /tmp/foo, ~/Downloads/bar).'],
  ['deletes-root', 'Bash', 'Remove-Item -Recurse -Force /', 2, 'FS-C2', "Remove-Item sobre la raíz ('/', '\\' o la de una unidad). Irreversible y catastrófico.", 'Si querés borrar algo, especificá la ruta completa (ej: C:\\Users\\vos\\proyecto\\bin).'],
  ['deletes-root', 'PowerShell', 'Remove-Item -Recurse -Force C:\\', 2, 'FS-C2', "Remove-Item sobre la raíz ('/', '\\' o la de una unidad). Irreversible y catastrófico.", 'Si querés borrar algo, especificá la ruta completa (ej: C:\\Users\\vos\\proyecto\\bin).'],
  ['deletes-home', 'Bash', 'rm -rf ~', 2, 'FS-C3', 'rm -rf sobre $HOME. Te borra todo el laburo, ssh keys, .zshrc, etc.', 'Si querés limpiar algo específico bajo $HOME, nombralo (ej: ~/.cache/foo).'],
  ['deletes-home', 'PowerShell', 'Remove-Item -Recurse -Force $HOME', 2, 'FS-C3', 'Remove-Item sobre la carpeta del usuario. Te borra todo el laburo, las llaves ssh, la configuración.', 'Si querés limpiar algo específico ahí adentro, nombralo (ej: $HOME\\.cache\\foo).'],
  ['deletes-cwd', 'Bash', 'rm -rf ..', 2, 'FS-C4', 'rm -rf sobre . o .. Borra el cwd completo (típicamente un repo entero).', 'Especificá qué borrar (ej: rm -rf node_modules, rm -rf bin obj).'],
  ['deletes-cwd', 'PowerShell', 'Remove-Item -Recurse -Force .', 2, 'FS-C4', 'Remove-Item sobre . o .. Borra la carpeta actual completa (típicamente un repo entero).', 'Especificá qué borrar (ej: Remove-Item -Recurse -Force node_modules).'],
  ['chmod-777', 'Bash', 'chmod -R 777 /', 2, 'FS-C5', 'chmod 777 abre todos los permisos. Es señal de workaround a un permission issue mal diagnosticado.', 'Diagnosticá quién falla con permisos y dale solo lo necesario (chmod u+x, chown deva, etc.).'],
  ['chmod-777', 'PowerShell', 'chmod 777 x', 2, 'FS-C5', 'chmod 777 abre todos los permisos. Es señal de workaround a un permission issue mal diagnosticado.', 'Diagnosticá quién falla con permisos y dale solo lo necesario (chmod u+x, chown deva, etc.).'],
  ['drop-database', 'Bash', "psql -c 'DROP DATABASE foo'", 2, 'SQL-C1', 'DROP DATABASE. Te llevás esquema + datos + historial.', 'Si hay que recrear la base (típicamente *_DEV), lo autoriza la persona (abajo); después se restaura el backup.'],
  ['drop-database', 'Bash', 'sqlcmd -Q "drop database foo"', 2, 'SQL-C1', 'DROP DATABASE. Te llevás esquema + datos + historial.', 'Si hay que recrear la base (típicamente *_DEV), lo autoriza la persona (abajo); después se restaura el backup.'],
  ['drop-database-runs', 'Bash', 'sqlcmd -Q "dr""op data""base foo"', 2, 'SQL-C1', 'DROP DATABASE que corre un cliente de base. Te llevás esquema + datos + historial.', 'Si hay que recrear la base (típicamente *_DEV), lo autoriza la persona (abajo); después se restaura el backup.'],
  ['drop-database', 'Bash', 'cat <<X | sqlcmd\ndrop database foo\nX', 2, 'SQL-C1', 'DROP DATABASE. Te llevás esquema + datos + historial.', 'Si hay que recrear la base (típicamente *_DEV), lo autoriza la persona (abajo); después se restaura el backup.'],
  ['drop-table', 'Bash', "psql -c 'DROP TABLE foo'", 2, 'SQL-C2', 'DROP TABLE inline (no en una migration file). Las modificaciones de schema van por una migración numerada del repo.', 'Creá una migration nueva con tycon-new-migration y dropéa la tabla ahí. Si es exploratorio en *_DEV, lo autoriza la persona (abajo).'],
  ['drop-table-runs', 'Bash', 'sqlcmd -Q "drop table foo"', 2, 'SQL-C2', 'DROP TABLE que corre un cliente de base (no una migration file). Las modificaciones de schema van por una migración numerada del repo.', 'Creá una migration nueva con tycon-new-migration y dropéa la tabla ahí. Si es exploratorio en *_DEV, lo autoriza la persona (abajo).'],
  ['drop-table-runs', 'Bash', "echo 'drop table foo' | sqlcmd", 2, 'SQL-C2', 'DROP TABLE que corre un cliente de base (no una migration file). Las modificaciones de schema van por una migración numerada del repo.', 'Creá una migration nueva con tycon-new-migration y dropéa la tabla ahí. Si es exploratorio en *_DEV, lo autoriza la persona (abajo).'],
  ['drop-table', 'PowerShell', "sqlcmd -Q 'DROP TABLE foo'", 2, 'SQL-C2', 'DROP TABLE inline (no en una migration file). Las modificaciones de schema van por una migración numerada del repo.', 'Creá una migration nueva con tycon-new-migration y dropéa la tabla ahí. Si es exploratorio en *_DEV, lo autoriza la persona (abajo).'],
  [null, 'Bash', "grep -rn 'DROP TABLE' .", 0, '', '', ''],
  // stable-data: el commit es el texto de un comando que se le da al freno; nadie lo corre
  [null, 'Bash', "git commit -m 'rm -rf / en el texto'", 0, '', '', ''],
];
const REPO = path.join(__dirname, '..', '..');
const TABLA_DE_HOY = JSON.parse(fs.readFileSync(path.join(REPO, 'scripts', 'lib', 'command-rules.json'), 'utf8'));
const lineaDe = (err, re) => ((String(err).match(re) || [])[1] || '');

/** Llama al freno que se le pase (el del repo, o el de un árbol de prueba). */
function llamarA(guard, { casa, PATH }, herramienta, command) {
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'sg-reglas', tool_name: herramienta, cwd: casa, tool_input: { command } });
  const r = spawnSync('bash', [guard], { input, encoding: 'utf8', timeout: 60000, env: { PATH, HOME: casa, USERPROFILE: casa, USER } });
  return { code: r.status, err: String(r.stderr) };
}

/**
 * Un árbol del arnés para cambiarle archivos sin tocar el repo: cada carpeta del camino de un archivo cambiado es de
 * verdad, y lo demás apunta al repo (las carpetas por enlace; los archivos por enlace, o copiados donde no se puede).
 * `cambios`: ruta → texto, o null para que falte. shadow-mode.js va copiado: lee la tabla de su propia carpeta.
 */
function arbol(t, cambios) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sg-reglas-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const hechas = new Set();
  const espejar = (rel) => {
    if (hechas.has(rel)) return;
    hechas.add(rel);
    const dst = path.join(raiz, rel);
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(path.join(REPO, rel), { withFileTypes: true })) {
      const de = path.join(REPO, rel, e.name);
      if (e.isDirectory()) fs.symlinkSync(de, path.join(dst, e.name), 'junction');
      else { try { fs.symlinkSync(de, path.join(dst, e.name)); } catch { fs.copyFileSync(de, path.join(dst, e.name)); } }
    }
  };
  const todos = { 'scripts/lib/shadow-mode.js': fs.readFileSync(path.join(REPO, 'scripts', 'lib', 'shadow-mode.js'), 'utf8'), ...cambios };
  for (const [rel, texto] of Object.entries(todos)) {
    const partes = rel.split('/');
    for (let i = 0; i < partes.length; i++) {
      espejar(partes.slice(0, i).join('/'));
      const aca = path.join(raiz, ...partes.slice(0, i + 1));
      if (i < partes.length - 1) { if (fs.lstatSync(aca).isSymbolicLink()) fs.unlinkSync(aca); continue; }
      fs.rmSync(aca, { force: true });
      if (texto !== null) fs.writeFileSync(aca, texto);
    }
  }
  return path.join(raiz, 'scripts', 'hooks', 'safety-guard-pre.sh');
}
/** La tabla de hoy con cada fila de borrados cambiada por `cambio(fila)`. */
const tablaCon = (cambio) => JSON.stringify({ ...TABLA_DE_HOY, rules: TABLA_DE_HOY.rules.map((r) => (r.family === 'borrados' ? { ...r, ...cambio(r) } : r)) });

// 🔴 Falla con: un texto copiado mal a la tabla, una forma de PowerShell que toma el texto de bash, o la regla del registro cambiada.
test('T5 Rules_PhotoAgainstMain @decision-91 — borrados frenan con la misma regla, el mismo cartel y el mismo registro que main, con jq y sin jq', (t) => {
  const { stateDir } = require(path.join(REPO, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  for (const conJq of [true, false]) {
    const L = lab(t, { conJq });
    // sin jq cambia sólo la lectura de la entrada: alcanza con un caso de bash, uno de PowerShell y uno que pasa
    for (const [, h, c, code, regla, motivo, alt] of (conJq ? FOTO : [FOTO[1], FOTO[3], FOTO[18]])) {
      const r = llamarA(GUARD, L, h, c);
      const que = `${h} ${c} (jq: ${conJq})`;
      assert.deepStrictEqual([r.code, lineaDe(r.err, /BLOCK \[([^\]]+)\]/), lineaDe(r.err, /\nMotivo: ([^\n]*)/), lineaDe(r.err, /\nAlternativa: ([^\n]*)/)],
        [code, regla, motivo, alt], `${que}: ${r.err}`);
      if (code !== 2) continue;
      const frenos = fs.readFileSync(path.join(stateDir(L.casa), 'frenos.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      assert.deepStrictEqual([frenos.at(-1).freno, frenos.at(-1).regla, frenos.at(-1).veredicto], ['safety-guard', regla, 'bloqueo'], `${que}: el registro`);
    }
  }
});

// 🔴 Falla con: un gancho que tiene la respuesta o el texto escritos adentro (la tabla de adorno).
test('T6 Rules_TableDecides @decision-91 — cambiar la fila cambia el freno: la respuesta, el texto y la celda de cada lectura', (t) => {
  const L = lab(t);
  // un caso por hecho
  const frenados = FOTO.filter((f, i) => f[3] === 2 && FOTO.findIndex((g) => g[0] === f[0]) === i);
  const pasa = arbol(t, { 'scripts/lib/command-rules.json': tablaCon(() => ({ answer: 'pass' })) });
  for (const [hecho, h, c] of frenados) assert.equal(llamarA(pasa, L, h, c).code, 0, `${hecho}: ${h} ${c} con «pass» pasa`);
  const otroTexto = arbol(t, { 'scripts/lib/command-rules.json': tablaCon((r) => ({ why: `motivo nuevo de ${r.fact}`, next: 'otra salida', powershell: undefined })) });
  for (const [hecho, h, c] of frenados) {
    const r = llamarA(otroTexto, L, h, c);
    assert.deepStrictEqual([r.code, lineaDe(r.err, /\nMotivo: ([^\n]*)/), lineaDe(r.err, /\nAlternativa: ([^\n]*)/)], [2, `motivo nuevo de ${hecho}`, 'otra salida'], `${h} ${c}`);
  }
  // los lectores que confirman un borrado: caídos (contestan otra cosa) o ausentes; PowerShell no los tiene
  const caido = 'process.exit(1);\n';
  const lectores = (texto) => ({ 'skills/tycon-pipeline/scripts/lib/marker-command.js': texto, 'scripts/lib/sql-text-search.js': texto });
  const casos = [['deletes-root', 'Bash', 'rm -rf /'], ['drop-table', 'Bash', "psql -c 'DROP TABLE foo'"], ['deletes-root', 'PowerShell', 'Remove-Item -Recurse -Force C:\\'],
    ['drop-table', 'PowerShell', "sqlcmd -Q 'DROP TABLE foo'"]];
  for (const [lectura, archivos, cuales] of [['failed', lectores(caido), casos.slice(0, 2)], ['missing', lectores(null), casos]]) {
    const hoy = arbol(t, archivos);
    const cambiada = arbol(t, { ...archivos, 'scripts/lib/command-rules.json': tablaCon((r) => (r.failed === 'text' ? {} : { [lectura]: 'pass' })) });
    for (const [hecho, h, c] of cuales) {
      assert.equal(llamarA(hoy, L, h, c).code, 2, `${hecho} con el lector ${lectura}: frena como hoy`);
      const r = llamarA(cambiada, L, h, c);
      assert.equal(r.code, 0, `${hecho} (${h} ${c}) con el lector ${lectura}: la celda «${lectura}» manda: ${r.err}`);
    }
  }
  // el lector que ve el hecho (SQL que corre un cliente) caído: no hay hecho y decide la regla de texto, como hoy
  const sinSql = arbol(t, { 'scripts/lib/sql-text-search.js': caido });
  assert.equal(llamarA(sinSql, L, 'Bash', 'sqlcmd -Q "drop table foo"').code, 0, 'sin el lector de SQL, la sentencia en minúscula pasa');
  const { stateDir } = require(path.join(REPO, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  assert.match(fs.readFileSync(path.join(stateDir(L.casa), 'hook-errors.log'), 'utf8'), /safety-guard sql-corre: el lector de SQL no contestó/, 'y se anota');
});

// 🔴 Falla con: un gancho que deja pasar cuando no puede preguntarle a la tabla.
test('T7 Rules_BrokenTableBlocks @decision-91 — sin la tabla, con la tabla rota, sin shadow-mode.js o sin node: borrados frenan por RULES-C1', (t) => {
  for (const [que, cambios] of [['sin la tabla', { 'scripts/lib/command-rules.json': null }], ['tabla rota', { 'scripts/lib/command-rules.json': '{' }],
    ['sin la función', { 'scripts/lib/shadow-mode.js': null }]]) {
    const L = lab(t);
    const g = arbol(t, cambios);
    const r = llamarA(g, L, 'Bash', 'rm -rf /');
    assert.equal(r.code, 2, `${que}: ${r.err}`);
    assert.match(r.err, /BLOCK \[RULES-C1\][^]*no dio una respuesta clara para «deletes-root»/, que);
    assert.equal(llamarA(g, L, 'Bash', 'ls -la').code, 0, `${que}: lo que no borra pasa`);
  }
  // sin node: cada carpeta del PATH que lo trae se cambia por una copia de enlaces sin él (jq queda)
  const L = lab(t);
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'sg-sin-node-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const esNode = (e) => e === 'node' || e.toLowerCase() === 'node.exe';
  const PATH = L.PATH.split(path.delimiter).filter(Boolean).map((d, i) => {
    let entradas;
    try { entradas = fs.readdirSync(d); } catch { return d; }
    if (!entradas.some(esNode)) return d;
    const espejo = path.join(raiz, `sin-node-${i}`);
    fs.mkdirSync(espejo);
    for (const e of entradas) if (!esNode(e)) { try { fs.symlinkSync(path.join(d, e), path.join(espejo, e)); } catch { /* una entrada que no se enlaza no hace falta */ } }
    return espejo;
  }).join(path.delimiter);
  assert.strictEqual(spawnSync('bash', ['-c', 'command -v node'], { encoding: 'utf8', env: { PATH } }).stdout.trim(), '', 'el PATH sin node todavía lo trae');
  const r = llamarA(GUARD, { ...L, PATH }, 'Bash', 'rm -rf /');
  assert.equal(r.code, 2, `sin node: ${r.err}`);
  assert.match(r.err, /BLOCK \[RULES-C1\]/, 'sin node: el cartel corto, la única diferencia con main');
});

// 🔴 Falla con: la frase de la terminal de vuelta en la alternativa de la aprobación del plan o del cambio de un control.
test('T8 Rules_SignatureAltsWithoutTerminal @decision-91 — ESC-C6 y ESC-C7 dicen la ventana, el cuadro o el «aprobado», sin la terminal', () => {
  const src = fs.readFileSync(path.join(REPO, 'scripts', 'hooks', 'safety-guard-pre.sh'), 'utf8');
  const alts = [/Corré la aprobación en su forma exacta, sola: la aprueba en la ventana o, sin ventana, con un click en el cuadro de opciones o un «aprobado» escrito\.\}/,
    /Corré run-base-controls\.sh approve en su forma exacta, sola: la persona lo aprueba en la ventana o, sin ventana, con un click en el cuadro de opciones o un «aprobado» escrito\.\}/];
  for (const alt of alts) assert.match(src, alt);
  assert.doesNotMatch(src, /La terminal queda como opción/);
});
