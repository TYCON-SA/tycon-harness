#!/usr/bin/env node
'use strict';
/**
 * adhoc-list-windows.test.js — la lista del camino corto con rutas de Windows: la letra de unidad no distingue mayúsculas.
 *
 * VS Code abre la carpeta como `d:\workspace\…` y el editor pasa las rutas como `D:\workspace\…`. Una lista guardada con
 * `d:` frenaba cada edición de sus propios archivos, y ampliarla desde `D:\` no contenía la firmada.
 *
 *   W1 la letra de unidad pasa a mayúscula; una ruta de Mac o Linux no cambia
 *   W2 la lista pedida desde `d:\` se guarda con `D:`
 *   W3 un archivo de la lista pasa con cualquiera de las dos letras, también una lista guardada con `d:` antes del arreglo
 *   W4 un archivo fuera de la lista sigue frenando con la letra en mayúscula
 *   W5 la prueba de un archivo de la lista pasa aunque la raíz del repo venga con `d:`
 *   W6 la carpeta personal se reconoce con cualquiera de las dos letras
 *   W7 ampliar la lista: la nueva con `D:` contiene la firmada con `d:`; un archivo que falta, falta
 *   W8 cada entrada se escribe con `/`: la de la carpeta, la de más arriba, la de un repo hermano y la del texto del riesgo
 *   W9 de la carpeta personal pasa sólo lo que se reconoce, con cualquiera de las dos barras, y también en esta máquina
 *
 * Se ejercita en cualquier sistema: la biblioteca se carga con las rutas de Windows (`path.win32`) y un disco simulado
 * que, como `realpathSync` en Windows, devuelve la letra tal como vino.
 * Correr: node --test skills/tycon-pipeline/scripts/tests/adhoc-list-windows.test.js
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

const LIB = path.join(__dirname, '..', 'lib', 'adhoc-list.js');
const RUTAS = require('../lib/path-resolver.js');
const REPO = 'd:\\workspace\\acme';
const HOME = 'c:\\Users\\dev';
// las carpetas que existen en el disco simulado, comparadas sin mayúsculas como en Windows
const CARPETAS = new Set(['c:\\', 'c:\\users', HOME, 'd:\\', 'd:\\workspace', REPO, `${REPO}\\src`, `${REPO}\\src\\__tests__`].map((c) => c.toLowerCase()));

const enoent = (p) => Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
const fsDeWindows = {
  realpathSync: (p) => { if (CARPETAS.has(path.win32.resolve(p).toLowerCase())) return path.win32.resolve(p); throw enoent(p); },
  statSync: (p) => { if (CARPETAS.has(path.win32.resolve(p).toLowerCase())) return { isDirectory: () => true }; throw enoent(p); },
};
const osDeWindows = { homedir: () => HOME, tmpdir: () => `${HOME}\\AppData\\Local\\Temp` };
// git devuelve la raíz con la letra como la tiene la carpeta abierta
const baseDeWindows = {
  ubicar: (p) => (String(p).toLowerCase().startsWith(REPO.toLowerCase()) ? { raiz: REPO } : { fuera: true }),
};

/** Corre `fn` con lo que la biblioteca pide (al cargarse y al usarse) cambiado por lo de Windows. */
function conWindows(fn) {
  const cargar = Module._load;
  const jobDir = process.env.CLAUDE_JOB_DIR;
  delete process.env.CLAUDE_JOB_DIR;
  const DE_WINDOWS = { path: path.win32, fs: fsDeWindows, os: osDeWindows, './adhoc-base.js': baseDeWindows,
    './path-resolver.js': { ...RUTAS, nearestGitFolder: (p) => (baseDeWindows.ubicar(p).raiz || null) } };
  Module._load = function (pedido, padre, ...resto) {
    if (padre && padre.filename === LIB && DE_WINDOWS[pedido]) return DE_WINDOWS[pedido];
    return cargar.call(this, pedido, padre, ...resto);
  };
  try { return fn(); } finally {
    Module._load = cargar;
    if (jobDir !== undefined) process.env.CLAUDE_JOB_DIR = jobDir;
  }
}

/** La biblioteca cargada con las rutas, el disco y la carpeta personal de Windows. */
function listaDeWindows() {
  const L = conWindows(() => { delete require.cache[require.resolve(LIB)]; return require(LIB); });
  delete require.cache[require.resolve(LIB)];
  // `./adhoc-base.js` se pide al usarse, no al cargar
  const usar = (f) => (...args) => conWindows(() => f(...args));
  return { ...L, fueraDeLaLista: usar(L.fueraDeLaLista), normalizar: usar(L.normalizar) };
}

test('T-269 W1 la letra de unidad pasa a mayúscula; una ruta de Mac o Linux no cambia', () => {
  const { unidadEnMayuscula } = require(LIB);
  assert.equal(unidadEnMayuscula('d:\\workspace\\a.ts'), 'D:\\workspace\\a.ts');
  assert.equal(unidadEnMayuscula('d:/workspace/a.ts'), 'D:/workspace/a.ts');
  assert.equal(unidadEnMayuscula('D:\\workspace\\a.ts'), 'D:\\workspace\\a.ts');
  assert.equal(unidadEnMayuscula('d:'), 'D:');
  assert.equal(unidadEnMayuscula('/Users/dev/d:/a.ts'), '/Users/dev/d:/a.ts');
  assert.equal(unidadEnMayuscula('/workspace/src/a.ts'), '/workspace/src/a.ts');
  assert.equal(unidadEnMayuscula('d:relativa'), 'd:relativa', 'sin barra no es una ruta con unidad');
  assert.equal(unidadEnMayuscula('ab:\\x'), 'ab:\\x');
});

test('T-269 W2 la lista pedida desde d:\\ se guarda con D:', () => {
  const L = listaDeWindows();
  const r = L.normalizar(['src\\a.ts', 'src/b.ts'], { cwd: REPO });
  assert.equal(r.problema, undefined);
  assert.deepEqual(r.lista, ['D:\\workspace\\acme\\src\\a.ts', 'D:\\workspace\\acme\\src\\b.ts']);
  assert.deepEqual(r.sinRepo, []);
  const desdeMayuscula = L.normalizar(['src\\a.ts'], { cwd: 'D:\\workspace\\acme' });
  assert.deepEqual(desdeMayuscula.lista, r.lista.slice(0, 1), 'desde D:\\ sale la misma lista');
});

test('T-269 W3 un archivo de la lista pasa con cualquiera de las dos letras, también una lista guardada con d: antes del arreglo', () => {
  const L = listaDeWindows();
  const guardadaAntes = [`${REPO}\\src\\a.ts`];
  const nueva = L.normalizar(['src\\a.ts'], { cwd: REPO }).lista;
  for (const lista of [guardadaAntes, nueva]) {
    for (const filePath of ['D:\\workspace\\acme\\src\\a.ts', `${REPO}\\src\\a.ts`]) {
      assert.equal(L.fueraDeLaLista({ lista, filePath, real: filePath, repoRoot: 'D:\\workspace\\acme', home: HOME }), null, `${lista[0]} contra ${filePath}`);
      assert.equal(L.fueraDeLaLista({ lista, filePath, repoRoot: null, home: HOME }), null, `${lista[0]} contra ${filePath}, raíz por git`);
    }
  }
});

test('T-269 W4 un archivo fuera de la lista sigue frenando con la letra en mayúscula', () => {
  const L = listaDeWindows();
  const fuera = L.fueraDeLaLista({ lista: [`${REPO}\\src\\a.ts`], filePath: 'D:\\workspace\\acme\\src\\b.ts', repoRoot: null, home: HOME });
  assert.deepEqual(fuera, { archivo: 'D:\\workspace\\acme\\src\\b.ts', motivo: 'no está en la lista' });
  const sinRepo = L.fueraDeLaLista({ lista: [`${REPO}\\src\\a.ts`], filePath: 'E:\\otro\\c.ts', repoRoot: null, home: HOME });
  assert.deepEqual(sinRepo, { archivo: 'E:\\otro\\c.ts', motivo: 'fuera de un repo' });
});

test('T-269 W5 la prueba de un archivo de la lista pasa aunque la raíz del repo venga con d:', () => {
  const L = listaDeWindows();
  const lista = ['D:\\workspace\\acme\\src\\a.ts'];
  assert.equal(L.fueraDeLaLista({ lista, filePath: 'D:\\workspace\\acme\\src\\a.test.ts', repoRoot: null, home: HOME }), null);
  assert.equal(L.fueraDeLaLista({ lista: [`${REPO}\\src\\a.ts`], filePath: 'D:\\workspace\\acme\\src\\__tests__\\a.ts', repoRoot: REPO, home: HOME }), null);
});

test('T-269 W6 la carpeta personal se reconoce con cualquiera de las dos letras', () => {
  const L = listaDeWindows();
  const lista = [`${REPO}\\src\\a.ts`];
  const archivo = 'C:\\Users\\dev\\notas.md';
  assert.equal(L.fueraDeLaLista({ lista, filePath: archivo, repoRoot: null, home: HOME }), null, 'el carril de una persona no frena en su carpeta');
  assert.deepEqual(L.fueraDeLaLista({ lista, filePath: archivo, repoRoot: null, home: HOME, delegado: true }), { archivo, motivo: 'carpeta personal' });
});

// lo que el camino corto delegado puede escribir de la carpeta personal, y lo que no. Las que dependen del disco (un repo, un
// enlace) están en adhoc-list.test.js
const PERSONAL = {
  passes: ['Documents/notas/a.md', 'Documents/a.txt', 'Documents/notas/b/c/d.md', 'Documents/notas/x.patch', 'Documents/notas/x.diff', 'Documents/tabla.csv', 'Documents/informe.PDF', ...['png', 'jpg', 'jpeg', 'gif', 'webp'].map((e) => `Documents/captura.${e}`),
    'Documents/Cloud/skills.md', 'Documents/agentes.md', 'Documentos/a.md', 'OneDrive/Documents/a.md', 'OneDrive - Acme/Documentos/a.md', '.claude/jobs/ab/tmp/x.js', '.claude/jobs/ab/tmp/a/.oculto',
    '.claude/projects/p/memory/nota.md', '.claude/projects/p/memory/MEMORY.md', '.Trash/a.js', '.Trash/carpeta/b.js', '.local/share/Trash/files/a'],
  blocked: ['.claude/settings.json', '.claude/settings.local.json', '.claude/CLAUDE.md', '.claude/hooks/x.js', '.claude/skills/x/SKILL.md', '.claude/agents/x.md', '.claude/commands/x.md', '.claude/plugins/x.json', '.claude/jobs/ab/state.json',
    '.claude/jobs/tmp/x', '.claude/jobs/ab/tmpx/x', '.claude/jobs/ab/tmp/../state.json', '.claude/projects/p/s.jsonl', '.claude/projects/p/memoryx/a', '.claude/projects/p/memory/../s.jsonl', '.claude/projects/p/memory/CLAUDE.md', '.claude/projects/p/memory/CLAUDE.local.md', '.Trash/a/AGENTS.override.md', '.claude/channels/x/.env',
    '.codex/config.toml', '.codex/AGENTS.md', '.zshrc', '.bashrc', '.profile', '.gitconfig', '.ssh/config', '.ssh/id_rsa', '.aws/credentials', '.npmrc', '.config/gh/hosts.yml', '.tycon/state/x.json', '.tycon/harness/scripts/x.js', '.tycon/mode-choices/x',
    'Library/LaunchAgents/x.plist', 'Library/Application Support/Claude/x.json', 'AppData/Roaming/Code/User/settings.json', 'bin/x', 'notas.md', 'Desktop/a.md', 'Downloads/a.sh', 'Documents', 'Documentsx/a.md', 'Documents.md',
    // las instrucciones de un agente, con cualquier agregado y cualquier mayúscula
    'Documents/CLAUDE.md', 'Documents/claude.md', 'Documents/a/AGENTS.md', 'Documents/a/GEMINI.md', 'Documents/a/SKILL.md', 'Documents/a/CLAUDE.local.md', 'Documents/a/AGENTS.override.md', 'Documents/a/Claude-ideas.md', 'Documents/a/copilot-instructions.md', 'OneDrive/Documents/Agents.MD',
    // lo oculto
    'Documents/.env', 'Documents/a/.env.local', 'Documents/.claude/settings.json', 'Documents/.claude/rules/x.md', 'Documents/a/.github/workflows/x.yml', 'Documents/a/.github/x.md', 'Documents/a/.vscode/tasks.json', 'Documents/a/.mcp.json', 'Documents/.zshrc', 'Documents/.nota.md', '.Trash/.ssh/config',
    // lo que otro programa corre solo, y todo lo que no es una nota
    'Documents/PowerShell/Microsoft.PowerShell_profile.ps1', 'Documents/PowerShell/profile.ps1', 'Documents/WindowsPowerShell/Microsoft.PowerShell_profile.ps1', 'Documents/PowerShell/Modules/x/x.psm1', 'Documents/PowerShell/powershell.config.json',
    'OneDrive/Documents/PowerShell/profile.ps1', 'Documents/notas/guion.js', 'Documents/notas/guion.sh', 'Documents/notas/datos.json', 'Documents/macro.xlsm', 'Documents/sin-tipo', 'Documents/a.md.exe',
    // un repo sin copia de trabajo, y un `.git` que todavía no existe
    '.claude/jobs/ab/tmp/nuevo/.git', '.Trash/nuevo/.git', 'Documents/espejo.git/hooks/post-receive', 'Documents/espejo.git/description.txt', 'Documents/ESPEJO.GIT/hooks/x.md', '.claude/jobs/ab/tmp/espejo.git/hooks/x', '.Trash/espejo.git/config',
    // una ruta que sale de la carpeta con `..`
    'Documents/../.ssh/config', 'Documents/notas/../../.zshrc'],
};

// 🔴 Falla con: soltar de la carpeta personal algo que no se reconoce como una nota, también si la ruta viene con la otra barra o
//    con la otra letra de unidad; y con frenar la carpeta temporal, que en Windows vive adentro de la personal
test('W9 de la carpeta personal pasa sólo lo que se reconoce: lo temporal, las notas, la memoria y la papelera — @ficha-T-2584', () => {
  const L = listaDeWindows();
  const fuera = (filePath) => L.fueraDeLaLista({ lista: [`${REPO}\\src\\a.ts`], filePath, real: filePath, repoRoot: null, home: HOME, delegado: true });
  for (const casa of ['C:/Users/dev', 'c:/Users/dev']) for (const barra of ['/', '\\']) {
    const ruta = (rel) => `${casa}/${rel}`.split('/').join(barra);
    for (const rel of ['AppData/Local/Temp/claude/x/nota.txt', ...PERSONAL.passes]) assert.equal(fuera(ruta(rel)), null, ruta(rel));
    for (const rel of PERSONAL.blocked) assert.equal((fuera(ruta(rel)) || {}).motivo, 'carpeta personal', ruta(rel));
  }
});

test('W9 lo mismo con las rutas de esta máquina — @ficha-T-2584', (t) => {
  const { fueraDeLaLista } = require(LIB);
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'personal-')));
  const jobDir = process.env.CLAUDE_JOB_DIR;
  delete process.env.CLAUDE_JOB_DIR;
  t.after(() => { fs.rmSync(home, { recursive: true, force: true }); if (jobDir !== undefined) process.env.CLAUDE_JOB_DIR = jobDir; });
  const fuera = (rel) => fueraDeLaLista({ lista: [path.join(home, 'repo', 'a.js')], filePath: `${home}/${rel}`, real: path.resolve(home, rel), repoRoot: null, home, delegado: true });
  for (const rel of PERSONAL.passes) assert.equal(fuera(rel), null, rel);
  for (const rel of PERSONAL.blocked) assert.equal((fuera(rel) || {}).motivo, 'carpeta personal', rel);
});

test('T-269 W7 ampliar la lista: la nueva con D: contiene la firmada con d:; un archivo que falta, falta', () => {
  const { faltanEnLaNueva } = require(LIB);
  const firmada = [`${REPO}\\src\\a.ts`, `${REPO}\\src\\b.ts`];
  assert.deepEqual(faltanEnLaNueva(firmada, ['D:\\workspace\\acme\\src\\a.ts', 'D:\\workspace\\acme\\src\\b.ts', 'D:\\workspace\\acme\\src\\c.ts']), []);
  assert.deepEqual(faltanEnLaNueva(firmada, ['D:\\workspace\\acme\\src\\a.ts']), [`${REPO}\\src\\b.ts`]);
  assert.deepEqual(faltanEnLaNueva(['/repo/a.ts'], ['/repo/a.ts']), [], 'en Mac y Linux, igual que antes');
  assert.deepEqual(faltanEnLaNueva(['/repo/A.ts'], ['/repo/a.ts']), ['/repo/A.ts'], 'fuera de la letra de unidad, las mayúsculas cuentan');
});

// 🔴 Falla con: escribir la entrada con la barra de `path.relative`: la lista sugerida, el resumen que lee quien firma y los
// textos del riesgo decían `src\a.ts` en Windows y `src/a.ts` en la Mac, para la misma lista (T-2034)
test('T-2034 W8 cada entrada de la lista se escribe con /, también en Windows', () => {
  const L = listaDeWindows();
  const { lista } = L.normalizar(['src\\a.ts', 'src/b.ts'], { cwd: REPO });
  assert.deepEqual(lista.map((f) => L.relDeLaLista(f, REPO)), ['src/a.ts', 'src/b.ts']);
  assert.equal(L.relDeLaLista('D:\\workspace\\acme\\docs\\x.md', `${REPO}\\src`), '../docs/x.md', 'la de más arriba');
  assert.equal(L.relDeLaLista('E:\\otro\\c.ts', REPO), 'E:/otro/c.ts', 'la de otra unidad queda entera');
  assert.equal(L.relDeLaLista('D:\\workspace\\B\\src\\z.ts', REPO, new Map([['D:\\workspace\\B', 'B']])), 'B/src/z.ts', 'la de un repo hermano');
  const archivo = 'D:\\workspace\\acme\\src\\a.ts';
  assert.equal(L.textoDelRiesgo({ regla: 'controles', archivo }, { cwd: REPO }), 'riesgo alto (regla: controles, src/a.ts)');
  const comun = L.clasificarCarril({ lista: [archivo], datos: 'sin-cambio', cwd: REPO, riesgo: () => null, esBajo: () => false, delArnes: () => false });
  assert.match(comun.motivo, /^src\/a\.ts es de un producto/);
});
