'use strict';
// cli-options.test.js — lo que contesta cada programa que lee sus opciones con scripts/lib/cli-options.js, letra por letra.
// Cada caso: los argumentos y lo que da. Un texto es el error («tira: …» si corta con una excepción); un objeto, los campos
// que quedan si se leyó bien. El último caso de cada programa pasa todas las opciones con valor, cada una con uno distinto.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const abs = (p) => path.resolve(p);
const PROGRAMS = {
  'metrics/daily-control-changes.js parseArgs': [
    [['--repo', 'r', '--nope'], 'tira: no entiendo «--nope»'],
    [['--repo'], 'tira: a --repo le falta el valor'],
    [['--nope', '--repo'], 'tira: no entiendo «--nope»'],
    [['--repo', 'r', '--ref', '--json'], { ref: '--json', json: false }],
    [['--repo', 'r', '--ref', '', '--json', '--help'], { ref: '', json: true, help: true }],
    [['--repo', 'r', '--repo', 's', '--ref', 'x', '--ref', 'y', '--since', '2026-11-09', '--until', '2026-11-10', '--out', 'o', '--home', 'h', '--line', '-h'],
      { repos: [abs('r'), abs('s')], ref: 'y', desde: '2026-11-09', hasta: '2026-11-10', out: abs('o'), home: abs('h'), line: true, help: true }],
  ],
  'metrics/retro-sweep.js args': [
    [['--out', 'o', '--nope'], 'opción desconocida: --nope'],
    [['--out'], '--out pide un valor'],
    [['--nope', '--out'], '--out pide un valor'],
    [['--out', 'o', '--repo'], '--repo pide <nombre>=<carpeta|url>: '],
    [['--out', 'o', '--repo', '=x'], '--repo pide <nombre>=<carpeta|url>: =x'],
    [['--out', ''], 'falta --out'],
    [['--out', '--since'], { out: '--since', since: null }],
    [['--out', 'o', '--out', 'p', '--repo', 'a=b=c', '--covered-in', 'x', '--covered-in', 'y', '--team-repos', 't', '--clone-dir', 'd', '--since', '2026-11-09', '--report', 'i', '--config', 'g'],
      { out: 'p', repos: [{ nombre: 'a', fuente: 'b=c' }], coveredIn: ['x', 'y'], teamRepos: 't', clones: 'd', since: '2026-11-09', report: 'i', config: 'g' }],
  ],
  'nightly/assigned/assigned-items.js parseArgs': [
    [['--nope'], 'opción desconocida: --nope'],
    [['--today'], 'falta el valor de --today'],
    [['--nope', '--today'], 'falta el valor de --today'],
    [['--today', '--out'], 'falta el valor de --today'],
    [['--today', '--out', 'o'], 'opción desconocida: o'],
    [['--out', '', '--org', 'a', '--org', 'b', '--today', 'h', '--repos', 'r', '--provider', 'p'], { out: '', org: 'b', hoy: 'h', repos: 'r', provider: 'p' }],
  ],
  'nightly/dependencies/daily-summary.js parseArgs': [
    [['build', '--nope'], 'opción desconocida: --nope'],
    [['build', '--today'], 'falta el valor de --today'],
    [['build', '--nope', '--today'], 'falta el valor de --today'],
    [['build', '--today', '--out'], 'falta el valor de --today'],
    [['build', '--out', '', '--runs', 'x', '--runs', 'y', '--json', '--help'], { out: '', runs: 'y', json: true, dryRun: false, ayuda: true }],
    [['build', '--source', '1', '--today', '2', '--out', '3', '--pending', '4', '--config', '5', '--summary-config', '6', '--watcher-out', '7', '--deps-out', '8',
      '--extra', '9', '--extra', '10', '--retros', '11', '--tests-without-ci', '12', '--runs-review', '13', '--weekly', '14', '--runs', '15', '--operations', '16',
      '--profile', '17', '--team-repos', '18', '--clone-dir', '19', '--site-check', '20', '--site-update', '21', '--instincts', '22', '--dry-run', '-h'],
    { cmd: 'build', fuente: '1', hoy: '2', out: '3', pending: '4', config: '5', resumenConfig: '6', vigOut: '7', depsOut: '8', extra: ['9', '10'], retros: '11',
      pruebasSinCi: '12', runsReview: '13', weekly: '14', runs: '15', operations: '16', profile: '17', teamRepos: '18', cloneDir: '19', siteCheck: '20',
      siteUpdate: '21', instincts: '22', dryRun: true, json: false, ayuda: true }],
  ],
  'nightly/open-prs/open-prs.js parseArgs': [
    [['--nope'], 'opción desconocida: --nope'],
    [['--today'], 'falta el valor de --today'],
    [['--nope', '--today'], 'falta el valor de --today'],
    [['--today', '--out'], 'falta el valor de --today'],
    [['--out', '', '--days', '3', '--days', '4', '--help'], { out: '', dias: '4', ayuda: true }],
    [['--today', '1', '--days', '2', '--out', '3', '--json', '4', '--provider', '5', '--org', '6', '--repos', '7', '--outside-from', '8', '--outside-out', '9', '--profile', '10', '-h'],
      { hoy: '1', dias: '2', out: '3', json: '4', provider: '5', org: '6', repos: '7', afuera: '8', afueraOut: '9', perfil: '10', ayuda: true }],
  ],
  'nightly/projects/snapshot.js parseArgs': [
    [['--nope'], 'argumento desconocido: --nope'],
    [['--repo', 'r', '--out'], '--out necesita un valor'],
    [['--nope', '--out'], '--out necesita un valor'],
    [['--repo', 'r', '--out', 'o', '--sdlc', '--scan'], '--sdlc necesita un valor'],
    [['--repo', 'r', '--out', 'o', '--sdlc', ''], '--sdlc necesita un valor'],
    [['--transitions-budget-ms'], '--transitions-budget-ms inválido'],
    [['--transitions-budget-ms', '0'], '--transitions-budget-ms inválido'],
    [['constructor'], 'argumento desconocido: constructor'],
    [['--repo', 'r', '--scan', 's', '--out', 'o', '--out', 'p', '--sdlc', 'd', '--org-config', 'c', '--transitions-budget-ms', '5', '--only-harness'],
      { repos: [abs('r')], scan: [abs('s')], out: abs('p'), sdlc: abs('d'), orgConfig: abs('c'), budgetMs: 5, onlyHarness: true }],
  ],
  'nightly/weekly-review/weekly-review.js args': [
    [['--out', 'o', '--nope'], 'opción desconocida: --nope'],
    [['--out'], '--out pide un valor'],
    [['--nope', '--out'], '--out pide un valor'],
    [['--out', 'o', '--repo'], '--repo pide <nombre>=<carpeta|url>: '],
    [['--out', 'o', '--max-chars', ''], '--max-chars pide un entero'],
    [['--out', '--model'], { out: '--model', model: 'opus', push: true, ifDue: false }],
    [['--out', 'o', '--repo', 'a=b', '--team-repos', 't', '--org-config', 'c', '--clone-dir', 'd', '--max-chars', '9', '--budget', '2', '--budget', '3', '--model', 'm', '--stamp', 's', '--if-due', '--no-push'],
      { out: 'o', repos: [{ nombre: 'a', fuente: 'b' }], teamRepos: 't', orgConfig: 'c', clones: 'd', maxChars: 9, budget: 3, model: 'm', stamp: 's', ifDue: true, push: false }],
  ],
};

for (const [name, cases] of Object.entries(PROGRAMS)) {
  test(`${name}: contesta lo mismo a cada opción`, () => {
    const [file, fn] = name.split(' ');
    const read = require(path.join(__dirname, '..', file))[fn];
    for (const [argv, expected] of cases) {
      let got;
      try { got = read(argv); } catch (e) { got = { error: `tira: ${e.message}` }; }
      const fields = typeof expected === 'string' ? { error: expected } : { error: undefined, ...expected };
      const seen = Object.fromEntries(Object.keys(fields).map((k) => [k, k === 'error' ? got.error || undefined : got[k]]));
      assert.deepStrictEqual(seen, fields, argv.join(' '));
    }
  });
}
