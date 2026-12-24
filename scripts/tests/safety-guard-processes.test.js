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
  // GIT-C6 sin node no puede leer qué se pierde: pasa y lo anota, como en main (la única celda que pasa sin tabla)
  const C = casaDeGit(L);
  assert.equal(llamarEn(GUARD, { ...L, PATH }, C.repo, 'Bash', 'git reset --hard').code, 0, 'sin node, GIT-C6 pasa');
});

// 🔴 Falla con: la frase de la terminal de vuelta en la alternativa de la aprobación del plan o del cambio de un control.
test('T8 Rules_SignatureAltsWithoutTerminal @decision-91 — ESC-C6 y ESC-C7 dicen la ventana, el cuadro o el «aprobado», sin la terminal', () => {
  const src = fs.readFileSync(path.join(REPO, 'scripts', 'hooks', 'safety-guard-pre.sh'), 'utf8');
  const alts = [/Corré la aprobación en su forma exacta, sola: la aprueba en la ventana o, sin ventana, con un click en el cuadro de opciones o un «aprobado» escrito\.\}/,
    /Corré run-base-controls\.sh approve en su forma exacta, sola: la persona lo aprueba en la ventana o, sin ventana, con un click en el cuadro de opciones o un «aprobado» escrito\.\}/];
  for (const alt of alts) assert.match(src, alt);
  assert.doesNotMatch(src, /La terminal queda como opción/);
});

// ── Pedido 2: secretos y git de la consola (GIT-C1 a C4 y C6) preguntan a la tabla ──────────────────────────────────
// La foto de main (a7bea8085) antes de pasarlos: hecho, herramienta, comando, salida, regla, motivo y alternativa.
// {repo} es la copia con un cambio sin commitear; {muchas}, un git add que nombra 70 carpetas.
// stable-data: los comandos son el texto que se le da al freno; nadie los corre
const FOTO_2 = [
  ["reads-ssh-keys","Bash","cat ~/.ssh/id_rsa",2,"SEC-C1","Lectura de secretos (.ssh keys / .aws/credentials). Aunque sea para 'mirar', queda en el contexto de la sesión y puede leakear.","Si necesitás verificar la existencia: ls -la ~/.ssh/. Para el contenido: usá un wrapper que no exponga."],
  ["reads-ssh-keys","PowerShell","Get-Content ~/.ssh/id_rsa",2,"SEC-C1","Lectura de secretos (.ssh keys / .aws/credentials). Aunque sea para 'mirar', queda en el contexto de la sesión y puede leakear.","Si necesitás verificar la existencia: Get-ChildItem $HOME\\.ssh. Para el contenido: usá un wrapper que no exponga."],
  ["reads-env","Bash","cat .env",2,"SEC-C2","Lectura de archivo .env. Los .env contienen secrets que no deben quedar en el contexto del LLM.","Si querés saber QUÉ keys define: grep -E '^[A-Z_]+=' .env | cut -d= -f1. Eso solo lista nombres, no valores."],
  ["reads-env","PowerShell","Get-Content .env.local",2,"SEC-C2","Lectura de archivo .env. Los .env contienen secrets que no deben quedar en el contexto del LLM.","Si querés saber QUÉ keys define: Select-String '^[A-Z_]+=' .env | ForEach-Object { ($_.Line -split '=')[0] }. Eso solo lista nombres, no valores."],
  ["force-push-protected","Bash","git push --force origin main",2,"GIT-C1","git push --force a main/master/dev/release. Re-escribe historia compartida.","Si necesitás reescribir historia en main, hablalo en el equipo. Para una feature branch propia: usá --force-with-lease."],
  ["skips-hooks-in-text","PowerShell","git commit --no-verify -m x",2,"GIT-C2","--no-verify saltea hooks (pre-commit, formatters, security checks). Si un hook falla, el problema es real.","Arreglá lo que el hook reporta. Si el hook está roto, fixeá el hook, no lo bypaseés.\n   ¿Sólo la MENCIONABAS en el texto del commit? Este freno mira el comando entero y no distingue\n   usar la bandera de escribir sobre ella. Escribí el mensaje en un archivo y pasalo con -F: el\n   texto deja de estar en el comando y el freno deja de verlo."],
  ["skips-hooks","Bash","git commit --no-verify -m x",2,"GIT-C2","--no-verify saltea hooks (pre-commit, formatters, security checks). Si un hook falla, el problema es real.","Arreglá lo que el hook reporta. Si el hook está roto, fixeá el hook, no lo bypaseés."],
  ["skips-hooks-short","Bash","git commit -n -m x",2,"GIT-C2","git commit -n es la forma corta de --no-verify: saltea los hooks (pre-commit, formatters, security checks). Si un hook falla, el problema es real.","Arreglá lo que el hook reporta. Si el hook está roto, fixeá el hook, no lo bypaseés."],
  ["skips-hooks-path","Bash","git -c core.hooksPath=/dev/null commit -m x",2,"GIT-C2","core.hooksPath apuntado a otra carpeta para un commit/push/merge/rebase saltea los hooks del repo, igual que --no-verify. Si un hook falla, el problema es real.","Arreglá lo que el hook reporta. Si el hook está roto, fixeá el hook, no lo bypaseés."],
  ["cleans-ignored","Bash","git clean -fdx",2,"GIT-C3","git clean -fdx borra archivos gitignored (.env, builds locales, secretos). Suele perderse trabajo.","Sin -x: git clean -fd. Para inspeccionar primero: git clean -ndx."],
  ["discards-work","Bash","git reset --hard",2,"GIT-C6","git reset --hard borraría 1 cambio(s) sin commitear (a.txt) en {repo}, sin vuelta atrás. Esos cambios pueden ser de otra sesión o de la persona.","Si son tuyos, guardalos antes con un commit de trabajo en curso (git add <tus archivos> && git commit -m 'trabajo en curso: <qué>') y deshacelo después; para esconder sólo lo tuyo, git stash push -m <etiqueta> -- <tus archivos>. Si no son tuyos, no los toques: avisale a la persona."],
  ["adds-all-in-skills-tree","Bash","git add -A",2,"GIT-C4","git add -A / git add . en el árbol del que salen las skills instaladas (su carpeta en la de Claude Code, o el clon al que resuelve ~/.claude/skills) stagea todo lo ajeno que vive ahí: el drift bmad-* completo (~100 archivos M que NUNCA se commitean). Cuenta cada carpeta que el propio comando nombra con cd, pushd o -C y, si el comando no se va a otra carpeta antes del git add, la carpeta donde corre.","Staging selectivo: git add skills/tycon-pipeline skills/<tu-skill> agents/tycon-*.md — solo lo propio. Ver guides/git-commit-conventions.md."],
  ["adds-all-too-many-folders","Bash","{muchas}",2,"GIT-C4","Este comando trae un git add -A / git add . y nombra más de 64 carpetas distintas con cd, pushd o -C (o tantas, encadenadas, que dan más de 512 combinaciones): el freno no las puede seguir a todas, y no pudo saber si el git add cae en el árbol del que salen las skills instaladas. Lo que no se pudo mirar no pasa callado.","Partí el comando en dos, o stageá por nombre (git add <archivo>)."],
];
/** La casa de la foto: el árbol de las skills instaladas, una copia con un cambio sin commitear y 70 carpetas. */
function casaDeGit(L) {
  const arbolSkills = path.join(L.casa, '.claude', 'agent-skills');
  fs.mkdirSync(path.join(arbolSkills, 'skills', 'tycon-pipeline'), { recursive: true });
  fs.symlinkSync(path.join(arbolSkills, 'skills'), path.join(L.casa, '.claude', 'skills'), 'junction');
  const repo = path.join(L.casa, 'repo');
  fs.mkdirSync(repo);
  const git = (...a) => assert.equal(spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).status, 0, a.join(' '));
  const AT = '@';
  git('init', '-q'); git('config', 'user.email', `prueba${AT}example.com`); git('config', 'user.name', 'prueba');
  fs.writeFileSync(path.join(repo, 'a.txt'), '1\n'); git('add', 'a.txt'); git('commit', '-qm', 'uno');
  fs.writeFileSync(path.join(repo, 'a.txt'), '2\n');
  const muchas = `${Array.from({ length: 70 }, (_, i) => { fs.mkdirSync(path.join(L.casa, `d${i}`)); return `cd ${L.casa}/d${i}`; }).join('; ')}; git add -A`;
  const cwdDe = (hecho) => (hecho === 'discards-work' ? repo : hecho === 'adds-all-in-skills-tree' ? arbolSkills : L.casa);
  return { repo, muchas, cwdDe };
}
/** Llama al freno con la carpeta que pide el hecho. */
function llamarEn(guard, L, cwd, herramienta, command) {
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'sg-reglas', tool_name: herramienta, cwd, tool_input: { command } });
  const r = spawnSync('bash', [guard], { input, encoding: 'utf8', timeout: 60000, env: { PATH: L.PATH, HOME: L.casa, USERPROFILE: L.casa, USER } });
  return { code: r.status, err: String(r.stderr) };
}
const cartel = (r) => [r.code, lineaDe(r.err, /BLOCK \[([^\]]+)\]/), lineaDe(r.err, /\nMotivo: ([^\n]*)/), lineaDe(r.err, /\nAlternativa: ([^]*?)\n\n/)];
const FAMILIAS_2 = ['secretos', 'git'];
/** La tabla de hoy con cada fila de secretos y git cambiada por `cambio(fila)`. */
const tablaCon2 = (cambio) => JSON.stringify({ ...TABLA_DE_HOY, rules: TABLA_DE_HOY.rules.map((r) => (FAMILIAS_2.includes(r.family) ? { ...r, ...cambio(r) } : r)) });
const GIT_C6 = 'skills/tycon-pipeline/scripts/lib/discard-check.js';
const frenosDe = (casa) => {
  const { stateDir } = require(path.join(REPO, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  return fs.readFileSync(path.join(stateDir(casa), 'frenos.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
};

// 🔴 Falla con: un texto copiado mal a la tabla, la forma de PowerShell con el texto de bash, el detalle de GIT-C6 perdido.
test('T9 Rules_SecretsAndGitPhotoAgainstMain @decision-91 — secretos y git frenan con la misma regla, el mismo cartel y el mismo registro que main', (t) => {
  for (const conJq of [true, false]) {
    const L = lab(t, { conJq });
    const C = casaDeGit(L);
    for (const [hecho, h, c, code, regla, motivo, alt] of (conJq ? FOTO_2 : [FOTO_2[0], FOTO_2[3], FOTO_2[10]])) {
      const r = llamarEn(GUARD, L, C.cwdDe(hecho), h, c === '{muchas}' ? C.muchas : c);
      assert.deepStrictEqual(cartel(r), [code, regla, motivo.replace('{repo}', C.repo), alt], `${hecho} ${h} (jq: ${conJq}): ${r.err}`);
      const ultimo = frenosDe(L.casa).at(-1);
      assert.deepStrictEqual([ultimo.regla, ultimo.veredicto], [regla, 'bloqueo'], `${hecho}: el registro`);
    }
  }
  // los dos que no ve el lector: GIT-C6 con su lector caído y GIT-C4 sin el ayudante que dice dónde están las skills
  const L = lab(t);
  const C = casaDeGit(L);
  const caido = arbol(t, { [GIT_C6]: "process.stderr.write('se cayó'); process.exit(1);\n" });
  assert.deepStrictEqual(cartel(llamarEn(caido, L, C.repo, 'Bash', 'git reset --hard')), [2, 'GIT-C6',
    'No pude mirar si este comando borra o esconde trabajo sin commitear (se cayó). Lo que no se pudo mirar no pasa callado.',
    'Mirá con git status en esa carpeta y, si hay cambios, guardalos antes con un commit de trabajo en curso.']);
  // en una casa sin el árbol de las skills: sin el ayudante, el freno no sabe dónde buscarlo. El freno va copiado: con
  // su carpeta por enlace, `hooks/../lib` llegaría a la del repo
  const sinAyudante = arbol(t, { 'scripts/lib/state-dir.sh': null, 'scripts/hooks/safety-guard-pre.sh': fs.readFileSync(GUARD, 'utf8') });
  const vacia = lab(t);
  assert.deepStrictEqual(cartel(llamarEn(sinAyudante, vacia, vacia.casa, 'Bash', 'git add -A')), [2, 'GIT-C4',
    'Este comando trae un git add -A / git add . y al freno le falta scripts/lib/state-dir.sh, el que le dice dónde están las skills instaladas: no puede saber si el git add cae en ese árbol. Lo que no se pudo mirar no pasa callado.',
    'Stageá por nombre (git add <archivo>), y reinstalá el arnés para que el freno vuelva a tener su ayudante (/tycon-harness dice si quedó bien instalado).']);
  // GIT-C6 sin su lector pasa y deja su constancia, como en main
  const sinLector = arbol(t, { [GIT_C6]: null });
  assert.equal(llamarEn(sinLector, L, C.repo, 'Bash', 'git reset --hard').code, 0, 'GIT-C6 sin su lector pasa');
  const ultimo = frenosDe(L.casa).at(-1);
  assert.deepStrictEqual([ultimo.regla, ultimo.veredicto], ['GIT-C6', 'sin-lector']);
});

// 🔴 Falla con: un gancho que tiene la respuesta o el texto de secretos o de git escritos adentro (la tabla de adorno).
test('T10 Rules_SecretsAndGitTableDecides @decision-91 — cambiar la fila cambia el freno: la respuesta, el texto y la celda de GIT-C6 sin lector', (t) => {
  const L = lab(t);
  const C = casaDeGit(L);
  const casos = FOTO_2.map(([hecho, h, c]) => [hecho, h, c === '{muchas}' ? C.muchas : c]);
  const pasa = arbol(t, { 'scripts/lib/command-rules.json': tablaCon2(() => ({ answer: 'pass' })) });
  for (const [hecho, h, c] of casos) assert.equal(llamarEn(pasa, L, C.cwdDe(hecho), h, c).code, 0, `${hecho}: ${h} con «pass» pasa`);
  const otroTexto = arbol(t, { 'scripts/lib/command-rules.json': tablaCon2((r) => ({ why: `motivo nuevo de ${r.fact}`, next: 'otra salida', powershell: undefined })) });
  for (const [hecho, h, c] of casos) {
    assert.deepStrictEqual(cartel(llamarEn(otroTexto, L, C.cwdDe(hecho), h, c)).slice(2), [`motivo nuevo de ${hecho}`, 'otra salida'], `${hecho} ${h}`);
  }
  // GIT-C6 sin su lector: la celda «missing» manda
  const frena = arbol(t, { [GIT_C6]: null, 'scripts/lib/command-rules.json': tablaCon2((r) => (r.fact === 'discards-work' ? { missing: 'stop' } : {})) });
  assert.equal(llamarEn(frena, L, C.repo, 'Bash', 'git reset --hard').code, 2, 'con «stop» en la celda del lector ausente, frena');
  // una fila rota que contesta (frenar, sin motivo) no cae en la lista de lo que pasa sin tabla: frena con el cartel corto
  const rota = arbol(t, { [GIT_C6]: null, 'scripts/lib/command-rules.json': tablaCon2((r) => (r.fact === 'discards-work' ? { missing: 'stop', why: '' } : {})) });
  assert.match(llamarEn(rota, L, C.repo, 'Bash', 'git reset --hard').err, /BLOCK \[RULES-C1\]/, 'la fila rota frena');
});

// 🔴 Falla con: un gancho que deja pasar secretos o git cuando no puede preguntarle a la tabla, o GIT-C6 sin lector que frena.
test('T11 Rules_SecretsAndGitWithoutTable @decision-91 — sin tabla frenan por RULES-C1; sólo GIT-C6 sin su lector pasa, y lo dice la lista del gancho', (t) => {
  const L = lab(t);
  const C = casaDeGit(L);
  const sinTabla = arbol(t, { 'scripts/lib/command-rules.json': null });
  for (const [hecho, h, c] of [FOTO_2[0], FOTO_2[4], FOTO_2[10]]) {
    const r = llamarEn(sinTabla, L, C.cwdDe(hecho), h, c);
    assert.equal(r.code, 2, `${hecho}: ${r.err}`);
    assert.match(r.err, new RegExp(`BLOCK \\[RULES-C1\\][^]*«${hecho}»`), hecho);
  }
  const ambos = arbol(t, { 'scripts/lib/command-rules.json': null, [GIT_C6]: null });
  assert.equal(llamarEn(ambos, L, C.repo, 'Bash', 'git reset --hard').code, 0, 'sin tabla y sin el lector de GIT-C6: pasa, como en main');
  // la lista del gancho es la de las celdas «pass» de la tabla en este freno
  const lista = (fs.readFileSync(GUARD, 'utf8').match(/^_SG_PASS_WITHOUT_TABLE="([^"]*)"$/m) || [])[1];
  assert.ok(lista !== undefined, 'el gancho trae su lista');
  const celdas = TABLA_DE_HOY.rules.filter((r) => r.guard === 'safety-guard')
    .flatMap((r) => ['answer', 'failed', 'missing'].filter((c) => r[c] === 'pass').map((c) => `${r.fact}:${c === 'answer' ? 'ok' : c}`));
  assert.deepStrictEqual(lista.split(' ').filter(Boolean).sort(), celdas.sort());
});

// 🔴 Falla con: un tope de GIT-C4 cambiado en el freno y no en el texto de la tabla (o al revés).
test('T12 Rules_GitC4LimitsMatchTheTable @decision-91 — los dos topes de GIT-C4 que dice la tabla son los del freno', () => {
  const src = fs.readFileSync(GUARD, 'utf8');
  const tope = (n) => (src.match(new RegExp(`^${n}=(\\d+)$`, 'm')) || [])[1];
  const fila = TABLA_DE_HOY.rules.find((r) => r.fact === 'adds-all-too-many-folders');
  assert.ok(tope('GIT_C4_MAX') && tope('GIT_C4_MAX_TRIES'), 'el freno trae sus dos topes');
  assert.ok(fila.why.includes(`más de ${tope('GIT_C4_MAX')} carpetas`) && fila.why.includes(`más de ${tope('GIT_C4_MAX_TRIES')} combinaciones`), fila.why);
});
