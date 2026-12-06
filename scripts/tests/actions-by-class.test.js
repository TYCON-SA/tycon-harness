#!/usr/bin/env node
/**
 * actions-by-class.test.js — red de `scripts/metrics/actions-by-class.js` (T-528): cuántas acciones hicieron los agentes
 * de cada clase (lectura, escritura, destructiva, sin clasificar), por repo y por semana.
 *
 * Lo que fija, y por qué cada caso:
 *   · cada herramienta cae en su clase: Read/Grep/Glob leen, Edit/Write escriben;
 *   · un comando de la terminal toma la clase más grave de sus partes: `ls; rm -rf x` es destructiva, `cat a > b` es
 *     escritura, `git log | head` es lectura;
 *   · lo que no se reconoce queda «sin clasificar», nunca se cuenta como lectura: un informe que da todo por inofensivo
 *     esconde justo lo que tiene que mostrar;
 *   · un comando cortado por el grabador (termina en «...») sin nada grave a la vista queda sin clasificar: lo que no se
 *     ve puede ser cualquier cosa;
 *   · el informe agrupa por repo y por semana (lunes, ISO) y separa las acciones sin repo;
 *   · sin registros dice «no medido», nunca 0 acciones.
 *
 * Todo contra una carpeta de registros de mentira en un tmpdir: no lee el estado real.
 * stable-data: no crea commits ni corre git; «git commit» y «git push» son texto que se clasifica, y la semana sale de
 * horas fijas, no del reloj.
 *
 * Correr: node scripts/tests/actions-by-class.test.js
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const MOD = path.resolve(__dirname, '..', 'metrics', 'actions-by-class.js');

let n = 0;
let fallas = 0;
function t(name, fn) {
  n++;
  try { fn(); console.log(`ok ${n} - ${name}`); } catch (e) { fallas++; console.log(`not ok ${n} - ${name}\n  ${e && e.message}`); }
}

function cargar() { return require(MOD); }

t('T1 cada herramienta cae en su clase', () => {
  const { classify } = cargar();
  assert.strictEqual(classify({ tool: 'Read' }), 'lectura');
  assert.strictEqual(classify({ tool: 'Grep' }), 'lectura');
  assert.strictEqual(classify({ tool: 'Glob' }), 'lectura');
  assert.strictEqual(classify({ tool: 'Edit' }), 'escritura');
  assert.strictEqual(classify({ tool: 'Write' }), 'escritura');
  assert.strictEqual(classify({ tool: 'NotebookEdit' }), 'escritura');
  assert.strictEqual(classify({ tool: 'mcp__algo__raro' }), 'sin clasificar');
});

t('T2 un comando toma la clase más grave de sus partes', () => {
  const { classify } = cargar();
  const b = (summary) => classify({ tool: 'Bash', summary });
  assert.strictEqual(b('git log --oneline | head -5'), 'lectura');
  assert.strictEqual(b('ls -la; cat a.txt && grep -rn x src 2>/dev/null'), 'lectura');
  assert.strictEqual(b('cat a.txt > b.txt'), 'escritura');
  assert.strictEqual(b("sed -i 's/a/b/' x.js"), 'escritura');
  assert.strictEqual(b('git commit -m "x" && git push -u origin rama'), 'escritura');
  assert.strictEqual(b('ls; rm -rf build'), 'destructiva');
  assert.strictEqual(b('git reset --hard origin/main'), 'destructiva');
  assert.strictEqual(b('git push --force origin rama'), 'destructiva');
  assert.strictEqual(b('sqlcmd -Q "DROP TABLE Clientes"'), 'destructiva');
  assert.strictEqual(b('find . -name "*.tmp" -delete'), 'destructiva');
});

t('T2b la herramienta de una plataforma se juzga por el verbo de su subcomando, sin nombrarla', () => {
  const { classify } = cargar();
  const b = (summary) => classify({ tool: 'Bash', summary });
  assert.strictEqual(b('plataforma pr view 12 --json title'), 'lectura');
  assert.strictEqual(b('plataforma pr create --title x'), 'escritura');
  assert.strictEqual(b('plataforma repo delete org/x'), 'destructiva');
  assert.strictEqual(b('plataforma api -X DELETE repos/x'), 'destructiva');
  assert.strictEqual(b('plataforma api -X POST repos/x/issues'), 'escritura');
  assert.strictEqual(b('plataforma api repos/x'), 'sin clasificar');
  assert.strictEqual(b('./deploy.sh list'), 'sin clasificar');
});

t('T3 lo que no se reconoce queda sin clasificar, no como lectura', () => {
  const { classify } = cargar();
  assert.strictEqual(classify({ tool: 'Bash', summary: 'node scripts/tools/algo.js --apply' }), 'sin clasificar');
  assert.strictEqual(classify({ tool: 'Bash', summary: 'ls; ./deploy.sh' }), 'sin clasificar');
  assert.strictEqual(classify({ tool: 'Bash', summary: '' }), 'sin clasificar');
  // una redirección a /dev/null o 2>&1 no escribe un archivo
  assert.strictEqual(classify({ tool: 'Bash', summary: 'grep x y 2>&1 >/dev/null' }), 'lectura');
});

t('T4 un comando cortado sin nada grave a la vista queda sin clasificar', () => {
  const { classify } = cargar();
  assert.strictEqual(classify({ tool: 'Bash', summary: 'ls -la; cat a.txt; grep ...' }), 'sin clasificar');
  assert.strictEqual(classify({ tool: 'Bash', summary: 'rm -rf build; ls ...' }), 'destructiva');
});

function lab(lineas) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't528-'));
  fs.writeFileSync(path.join(dir, '2026-12.jsonl'), lineas.map((o) => JSON.stringify(o)).join('\n') + '\n');
  return dir;
}
const ts = (iso) => Math.floor(Date.parse(iso) / 1000);

t('T5 agrupa por repo y por semana, y separa lo que no tiene repo', () => {
  const { report } = cargar();
  const dir = lab([
    { ts: ts('2026-12-01T10:00:00Z'), tool: 'Read', repo: 'SourceCode/a' },
    { ts: ts('2026-12-02T10:00:00Z'), tool: 'Edit', repo: 'SourceCode/a' },
    { ts: ts('2026-12-03T10:00:00Z'), tool: 'Bash', summary: 'rm -rf x', repo: 'SourceCode/a' },
    { ts: ts('2026-12-08T10:00:00Z'), tool: 'Read', repo: 'SourceCode/a' },
    { ts: ts('2026-12-02T10:00:00Z'), tool: 'Grep', repo: 'SourceCode/b' },
    { ts: ts('2026-12-02T10:00:00Z'), tool: 'Bash', summary: 'node x.js' },
  ]);
  const r = report({ dir });
  assert.strictEqual(r.medido, true);
  assert.strictEqual(r.total, 6);
  const fila = (repo, semana) => r.filas.find((f) => f.repo === repo && f.semana === semana);
  assert.deepStrictEqual(fila('SourceCode/a', '2026-11-30').cuentas, { lectura: 1, escritura: 1, destructiva: 1, 'sin clasificar': 0 });
  assert.deepStrictEqual(fila('SourceCode/a', '2026-12-07').cuentas, { lectura: 1, escritura: 0, destructiva: 0, 'sin clasificar': 0 });
  assert.deepStrictEqual(fila('SourceCode/b', '2026-11-30').cuentas, { lectura: 1, escritura: 0, destructiva: 0, 'sin clasificar': 0 });
  assert.deepStrictEqual(fila('(sin repo)', '2026-11-30').cuentas, { lectura: 0, escritura: 0, destructiva: 0, 'sin clasificar': 1 });
});

t('T6 una copia de trabajo cuenta en su repo (--wt-Zorzal y .claude/worktrees/x son tycon-harness)', () => {
  const { report } = cargar();
  const dir = lab([
    { ts: ts('2026-12-02T10:00:00Z'), tool: 'Read', repo: 'SourceCode/tycon-harness--wt-Zorzal' },
    { ts: ts('2026-12-02T11:00:00Z'), tool: 'Read', repo: 'SourceCode/tycon-harness' },
    { ts: ts('2026-12-02T12:00:00Z'), tool: 'Read', repo: 'SourceCode/tycon-harness/.claude/worktrees/F21-a' },
  ]);
  const r = report({ dir });
  assert.strictEqual(r.filas.length, 1);
  assert.strictEqual(r.filas[0].repo, 'SourceCode/tycon-harness');
  assert.strictEqual(r.filas[0].cuentas.lectura, 3);
});

t('T7 sin registros dice «no medido», nunca 0', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't528-vacio-'));
  const r = cargar().report({ dir: path.join(dir, 'no-existe') });
  assert.strictEqual(r.medido, false);
  const out = spawnSync(process.execPath, [MOD, '--dir', path.join(dir, 'no-existe')], { encoding: 'utf8' });
  assert.strictEqual(out.status, 0);
  assert.match(out.stdout, /no medido/);
  assert.doesNotMatch(out.stdout, /\b0 acciones\b/);
});

t('T8 la salida por terminal muestra la tabla y el porcentaje sin clasificar', () => {
  const dir = lab([
    { ts: ts('2026-12-02T10:00:00Z'), tool: 'Read', repo: 'SourceCode/a' },
    { ts: ts('2026-12-02T10:00:00Z'), tool: 'Bash', summary: 'node x.js', repo: 'SourceCode/a' },
  ]);
  const out = spawnSync(process.execPath, [MOD, '--dir', dir, '--all'], { encoding: 'utf8' });
  assert.strictEqual(out.status, 0, out.stderr);
  assert.match(out.stdout, /SourceCode\/a/);
  assert.match(out.stdout, /2026-11-30/);
  assert.match(out.stdout, /sin clasificar: 50%/);
});

console.log(`\n${n - fallas}/${n} ok`);
process.exit(fallas ? 1 : 0);
