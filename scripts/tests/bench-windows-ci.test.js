#!/usr/bin/env node
'use strict';
// bench-windows-ci.test.js — el banco de controles en la CI de Windows: partido en partes, cada freno
// lanzado por PowerShell y por el bash de Git, y los huecos de Windows con su motivo y lo que los cierra. Corre en
// cualquier sistema: Windows se inyecta (`ctx.platform`) sin tocar `process.platform`. Al revés no se puede: en una Windows
// de verdad el banco no lanza un gancho como en Linux (busca `/` en la ruta del programa, no la encuentra en la de
// `node.exe` y da ENOENT). Lo que no prueba una plataforma corre con la de la máquina (`PLATAFORMA`).
// stable-data: no lee el reloj ni la red.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const RUNNER = path.join(ROOT, 'scripts', 'controls-bench', 'runner.js');
const B = require(RUNNER);
const EN_WINDOWS = process.platform === 'win32';
const PLATAFORMA = EN_WINDOWS ? 'win32' : 'linux';

const temporal = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-win-ci-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

/** El código del gancho de juguete, fijo: el nombre de la variable que lo deja pasar lo lee de `<gancho>.pasa`. */
const CODIGO_DEL_GANCHO = "const v=require('fs').readFileSync(__filename+'.pasa','utf8');let d='';process.stdin.on('data',(b)=>{d+=b;});process.stdin.on('end',()=>{if(process.env[v]){process.exit(0);}process.stderr.write('frenado. Cómo seguir: corré otra cosa\\n');process.exit(2);});\n";

/** Un gancho de Node de juguete: frena (sale 2) salvo que el entorno traiga la variable `pasaSi`. */
function gancho(dir, nombre, { pasaSi = 'NO_EXISTE_NUNCA' } = {}) {
  const script = path.join(dir, nombre);
  fs.writeFileSync(script, CODIGO_DEL_GANCHO);
  fs.writeFileSync(`${script}.pasa`, pasaSi);
  return script;
}

/**
 * Corre el banco de juguete (`main`) con argumentos, plataforma y huecos inyectados. En Windows, sin huecos salvo los que
 * trae la prueba: los de verdad vencen, y el resultado dependería del día.
 */
function banco(t, { hooks, args = [], platform = PLATAFORMA, gaps = EN_WINDOWS ? [] : null, ctx = {}, env: extra = {} }) {
  const dir = temporal(t);
  fs.mkdirSync(path.join(dir, 'casos'));
  fs.writeFileSync(path.join(dir, 'casos', '01-juguete.json'), JSON.stringify({ hooks: hooks(dir) }));
  const json = path.join(dir, 'reporte.json');
  const env = { ...process.env, RUNNER, ARGS: JSON.stringify(['--tool', 'claude', '--json', json, ...args]), BENCH_CONTEXT: JSON.stringify({ platform, ...ctx }), ...extra, TYCON_BENCH_CASES_DIR: path.join(dir, 'casos'), TYCON_BENCH_BASELINE: path.join(dir, 'base.json') };
  if (gaps) { fs.writeFileSync(path.join(dir, 'gaps.json'), JSON.stringify({ gaps })); env.TYCON_BENCH_KNOWN_GAPS = path.join(dir, 'gaps.json'); }
  const codigo = 'process.argv=[process.argv[0],"runner",...JSON.parse(process.env.ARGS)];const p=require(process.env.RUNNER).problemaDeArgumentos(process.argv.slice(2));if(p){console.error(p);process.exitCode=2;}else process.exitCode=require(process.env.RUNNER).main(JSON.parse(process.env.BENCH_CONTEXT));';
  const r = spawnSync(process.execPath, ['-e', codigo], { encoding: 'utf8', env });
  const reporte = fs.existsSync(json) ? JSON.parse(fs.readFileSync(json, 'utf8')) : null;
  const corrieron = reporte ? Object.keys(reporte.results).filter((k) => reporte.results[k].tools.claude && !reporte.results[k].tools.claude.skipped).sort() : [];
  return { status: r.status, out: r.stdout + r.stderr, reporte, corrieron };
}

// la hora del banco va fija: la fecha de un hueco se mide contra ella y no contra el reloj de la máquina
const NOW = Date.UTC(2026, 11, 17, 12);

/** El entorno de una Windows de juguete con git y node en su PATH (separado por «;»); el de POSIX corre el gancho. */
function windowsDeJuguete(t) {
  if (process.platform === 'win32') return {};
  const win = path.join(temporal(t), 'win-bin');
  fs.mkdirSync(win);
  for (const exe of ['git.exe', 'node.exe']) fs.writeFileSync(path.join(win, exe), '');
  return { env: { ...process.env, PATH: `${win};x:${path.dirname(process.execPath)}:${process.env.PATH}`, CLAUDE_CODE_GIT_BASH_PATH: '/bin/bash' } };
}

const siete = (dir) => [{ hook: 'g.js', script: gancho(dir, 'g.js'), event: 'PreToolUse', matcher: 'Bash',
  cases: Array.from({ length: 7 }, (_, i) => ({ id: `c${i}`, type: 'must-block', stdin: { tool_name: 'Bash', tool_input: { command: 'x' } } })) }];

test('T1 Banco_Partes_CubrenTodoSinRepetir @story-10.25 @ac-1', (t) => {
  const partes = [1, 2, 3].map((i) => banco(t, { hooks: siete, args: ['--part', `${i}/3`] }));
  for (const p of partes) assert.ok([0, 3].includes(p.status), p.out);
  const todas = partes.flatMap((p) => p.corrieron);
  assert.strictEqual(todas.length, 7, `cada caso en una sola parte: ${todas.join(', ')}`);
  assert.strictEqual(new Set(todas).size, 7);
  // estable: la misma parte, el mismo reparto
  assert.deepStrictEqual(banco(t, { hooks: siete, args: ['--part', '2/3'] }).corrieron, partes[1].corrieron);
  // la cuenta de una clave no depende del orden de los casos
  assert.strictEqual(B.partOf('g.js::c3', 3), B.partOf('g.js::c3', 3));
});

test('T2 Banco_ParteMalEscrita_SaleDos @story-10.25 @ac-2', (t) => {
  for (const mal of ['0/3', '4/3', 'a/b', '1/0', '1']) {
    const r = banco(t, { hooks: siete, args: ['--part', mal] });
    assert.strictEqual(r.status, 2, `${mal}: ${r.out}`);
    assert.strictEqual(r.reporte, null, `${mal} no corre ningún caso`);
  }
});

test('T3 Banco_LanzaPorPowerShell_ArmaElComando @story-10.25 @ac-5', () => {
  const ctx = { platform: 'win32', pwsh: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' };
  const argv = B.launchArgv('pwsh', [process.execPath, 'C:\\h\\guard.js', '--gate', 'x'], ctx);
  assert.deepStrictEqual(argv.slice(0, 4), [ctx.pwsh, '-NoProfile', '-NonInteractive', '-Command']);
  assert.strictEqual(argv[4], 'node "C:\\h\\guard.js" "--gate" "x"');
  // un $ o una comilla en un argumento no se interpretan: van escapados con el acento grave
  assert.strictEqual(B.launchArgv('pwsh', [process.execPath, 'C:\\h\\g.js', 'a$b"c'], ctx)[4], 'node "C:\\h\\g.js" "a`$b`"c"');
});

test('T4 Banco_LanzaPorGitBash_ArmaElComando @story-10.25 @ac-5', () => {
  const ctx = { platform: 'win32', env: { TYCON_GIT_BASH: 'C:\\Program Files\\Git\\bin\\bash.exe' }, exists: () => true };
  const bash = B.benchShell(ctx).path;
  assert.ok(bash, 'el bash de Git inyectado');
  const argv = B.launchArgv('gitbash', [process.execPath, 'C:\\h\\guard.js'], ctx);
  assert.deepStrictEqual(argv, [bash, '-c', 'node "C:/h/guard.js"']);
  // un gancho de bash se lanza con `bash` por su nombre adentro del bash de Git
  assert.deepStrictEqual(B.launchArgv('gitbash', [bash, 'C:/h/guard.sh'], ctx), [bash, '-c', 'bash "C:/h/guard.sh"']);
  // un $ o una comilla no se interpretan
  assert.strictEqual(B.launchArgv('gitbash', [process.execPath, 'C:\\h\\g.js', 'a$b"c'], ctx)[2], 'node "C:/h/g.js" "a\\$b\\"c"');
  // fuera de Windows no hay con qué lanzar: null
  assert.strictEqual(B.launchArgv('gitbash', [process.execPath, '/h/g.js'], { platform: 'linux' }), null);
});

test('T5 Banco_UnCasoPorFreno_SoloElPrimeroQueFrena @story-10.25 @ac-6', (t) => {
  const r = banco(t, {
    args: ['--one-per-guard'],
    hooks: (dir) => [
      { hook: 'a.js', script: gancho(dir, 'a.js'), event: 'PreToolUse', matcher: 'Bash', cases: [
        { id: 'pasa-1', type: 'must-not-block', stdin: {} },
        { id: 'mac', type: 'must-block', so: ['darwin'], stdin: {} },
        { id: 'frena-1', type: 'must-block', stdin: {} },
        { id: 'frena-2', type: 'must-block', stdin: {} },
        { id: 'pasa-2', type: 'must-not-block', stdin: {} },
      ] },
      { hook: 'b.js', script: gancho(dir, 'b.js'), event: 'PreToolUse', matcher: 'Bash', cases: [{ id: 'solo-pasa', type: 'must-not-block', stdin: {} }] },
      { hook: 'c.js', script: gancho(dir, 'c.js'), event: 'PreToolUse', matcher: 'Bash', so: ['darwin'], cases: [{ id: 'frena-mac', type: 'must-block', stdin: {} }] },
    ],
  });
  assert.strictEqual(r.status, 0, r.out);
  assert.deepStrictEqual(r.corrieron, ['a.js::frena-1']);
  // el resumen de los frenos: dos frenos (los que tienen un «debe frenar»), uno medido y uno declarado fuera de este sistema
  assert.deepStrictEqual(r.reporte.guards.measured, ['a.js']);
  assert.deepStrictEqual(r.reporte.guards.declaredOut.map((g) => g.hook), ['c.js']);
  assert.strictEqual(r.reporte.guards.total, 2);
  assert.match(r.out, /frenos con un caso medido: 1 de 2/);
});

test('T6 Banco_SembradoFrenaEnLinuxNoEnWindows_Rojo @story-10.25 @ac-9', (t) => {
  const dir = temporal(t);
  // frena salvo que tenga USERPROFILE: en Windows el banco lo fija siempre, así que en Windows deja pasar
  const hook = { hook: 'sembrado.js', script: gancho(dir, 'sembrado.js', { pasaSi: 'USERPROFILE' }), event: 'PreToolUse', matcher: 'Bash' };
  const caso = { id: 'frena-en-linux', type: 'must-block', stdin: { tool_name: 'Bash', tool_input: { command: 'x' } } };
  const env = { ...process.env };
  delete env.USERPROFILE;
  // el control: el caso sale verde cuando el gancho frena, así el rojo de abajo es por haber dejado pasar. Fuera de Windows
  // es el mismo gancho, sin USERPROFILE. En una Windows de verdad esa variable está siempre (la pone el banco, y Node la
  // agrega aunque el entorno no la traiga): ahí el control es un gancho igual que espera una variable que nadie pone
  const control = EN_WINDOWS ? { ...hook, script: gancho(dir, 'sin-su-variable.js') } : hook;
  assert.strictEqual(B.runCase('claude', control, caso, { platform: PLATAFORMA, env }).pass, true, 'sin su variable, frena');
  const win = B.runCase('claude', hook, caso, { platform: 'win32', env: { ...env, TYCON_GIT_BASH: '/bin/sh' }, exists: () => true });
  assert.strictEqual(win.pass, false, 'en Windows deja pasar: rojo');
  assert.match(win.failures.join(' '), /NO bloqueó/);
});

test('T7 Banco_HuecoSinMotivoOSinCierre_NoTapa @story-10.25 @ac-10', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-win-gaps-'));
  try {
    const file = path.join(dir, 'gaps.json');
    const until = '2027-01-16';
    fs.writeFileSync(file, JSON.stringify({ gaps: [
      { id: 'bench:red:g.js::sin-motivo', closes: 'W1', match: 'x', until },
      { id: 'bench:red:g.js::sin-cierre', note: 'falla en Windows', match: 'x', until },
      { id: 'bench:red:g.js::con-ficha', closes: 'T-712', note: 'falla en Windows', match: 'x', until },
      { id: 'bench:red:g.js::con-historia', closes: '10.26', note: 'falla en Windows', match: 'x', until },
      { id: 'fire:pwsh:g.js', closes: 'T-712', note: 'PowerShell no pasa el 2', until },
      { id: 'fire:pwsh:h.js', closes: 'T-712', until },
    ] }));
    const g = B.knownGaps({ platform: 'win32', now: NOW }, file);
    assert.deepStrictEqual([...g.gaps.keys()].sort(), ['g.js::con-ficha', 'g.js::con-historia']);
    assert.deepStrictEqual(g.invalid.sort(), ['g.js::sin-cierre', 'g.js::sin-motivo', 'pwsh:h.js']);
    assert.deepStrictEqual([...g.fire.keys()], ['pwsh:g.js']);
    // fuera de Windows no se mira
    assert.strictEqual(B.knownGaps({ platform: 'linux' }, file).gaps.size, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Mutación: leer `until` sólo en los huecos intermitentes (uno común sin fecha taparía su falla para siempre).
test('T28 HuecosDeWindows_SinFecha_NoTapan @story-10.25 @ac-33', (t) => {
  const dir = temporal(t);
  const file = path.join(dir, 'gaps.json');
  // las dos clases de hueco que lee el banco: un caso que falla, y un freno que no frena por una consola
  const both = (name, until) => [
    { id: `bench:red:g.js::${name}`, closes: 'T-712', note: 'falla en Windows', match: 'x', until },
    { id: `fire:pwsh:${name}.js`, closes: 'T-712', note: 'la consola pierde el código', until },
  ];
  fs.writeFileSync(file, JSON.stringify({ gaps: [
    ...both('vigente', '2027-01-16'), ...both('por-vencer', '2026-12-20'), ...both('vencido', '2026-12-16'),
    ...both('sin-fecha', undefined), ...both('lejos', '2027-03-18'), ...both('mal-escrita', 'pronto'),
    // los del laboratorio no son del banco: siguen como están
    { id: 'fire:no-portable-case:Stop:@tcg:x.js', closes: 'W1', note: 'sin caso portable' },
  ] }));
  const g = B.knownGaps({ platform: 'win32', now: NOW }, file);
  assert.deepStrictEqual([...g.gaps.keys()], ['g.js::vigente', 'g.js::por-vencer']);
  assert.deepStrictEqual([...g.fire.keys()], ['pwsh:vigente.js', 'pwsh:por-vencer.js']);
  assert.deepStrictEqual(g.expired.map((e) => [e.key, e.until, e.closes]), [['g.js::vencido', '2026-12-16', 'T-712'], ['pwsh:vencido.js', '2026-12-16', 'T-712']]);
  assert.deepStrictEqual(g.invalid, ['g.js::sin-fecha', 'pwsh:sin-fecha.js', 'g.js::lejos', 'pwsh:lejos.js', 'g.js::mal-escrita', 'pwsh:mal-escrita.js']);
  assert.deepStrictEqual([g.gaps.get('g.js::por-vencer').soon, g.fire.get('pwsh:por-vencer.js').soon], [true, true]);
  assert.strictEqual(g.gaps.get('g.js::vigente').intermittent, undefined, 'tener fecha no lo vuelve intermitente');

  // lo que ve la persona: el vencido y el que no tiene fecha se nombran, y el caso sale rojo
  const hooks = (d) => [{ hook: 'g.js', script: gancho(d, 'g.js'), event: 'PreToolUse', matcher: 'Bash',
    cases: [{ id: 'vencido', type: 'must-not-block', stdin: {} }, { id: 'sin-fecha', type: 'must-not-block', stdin: {} }] }];
  const red = (id, until) => ({ id: `bench:red:g.js::${id}`, closes: 'T-712', note: 'falla en Windows', match: '.', until });
  const r = banco(t, { hooks, platform: 'win32', gaps: [red('vencido', '2026-12-16'), red('sin-fecha')], ctx: { now: NOW, ...windowsDeJuguete(t) } });
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, /HUECO VENCIDO: g\.js::vencido valía hasta el 2026-12-16 \(lo cierra T-712\)/);
  assert.match(r.out, /1 hueco\(s\) mal declarado\(s\)[^\n]*sin su fecha[^\n]*g\.js::sin-fecha/);
  assert.strictEqual(r.reporte.failed, 2, r.out);

  // la lista real: todos los que lee el banco llevan una fecha que existe
  const real = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'tests', 'windows', 'known-gaps.json'), 'utf8')).gaps;
  const read = real.filter((x) => /^(bench:red:|fire:(pwsh|gitbash):)/.test(x.id));
  for (const x of read) {
    const [y, m, d] = String(x.until).split('-').map(Number);
    assert.strictEqual(B.intermittentState(x.until, Date.UTC(y, m - 1, d)), 'soon', `${x.id}: su fecha no existe (${x.until})`);
  }
});

test('T7b Banco_LanzarFueraDeWindows_NoMedido @story-10.25 @ac-12', (t) => {
  const r = banco(t, { hooks: siete, args: ['--launch', 'pwsh'], platform: 'linux' });
  assert.strictEqual(r.status, 2, r.out);
  assert.match(r.out, /NO MEDIDO/);
  assert.strictEqual(banco(t, { hooks: siete, args: ['--launch', 'cmd'] }).status, 2);
});

test('T14 Banco_UnCasoPorFreno_DeLaHerramientaYPorGuion @story-10.25 @ac-6 @ac-8', (t) => {
  // el primer «debe frenar» que corre con esta herramienta; dos definiciones del mismo guion son un solo freno
  const r = banco(t, {
    args: ['--one-per-guard'],
    hooks: (dir) => {
      const a = gancho(dir, 'a.js');
      return [
        { hook: 'a.js', script: a, event: 'PreToolUse', matcher: 'Bash', tools: ['codex'], asymmetry: 'sólo codex', cases: [{ id: 'codex', type: 'must-block', stdin: {} }] },
        { hook: 'a.js', script: a, event: 'PreToolUse', matcher: 'Edit', cases: [{ id: 'claude', type: 'must-block', stdin: {} }, { id: 'claude-2', type: 'must-block', stdin: {} }] },
        { hook: 'd.js', script: gancho(dir, 'd.js'), event: 'PreToolUse', matcher: 'Bash', tools: ['codex'], asymmetry: 'sólo codex', cases: [{ id: 'codex', type: 'must-block', stdin: {} }] },
      ];
    },
  });
  assert.strictEqual(r.status, 0, r.out);
  assert.deepStrictEqual(r.corrieron, ['a.js::claude']);
  assert.deepStrictEqual(r.reporte.guards.measured, ['a.js']);
  assert.deepStrictEqual(r.reporte.guards.declaredOut.map((g) => g.hook), ['d.js'], 'un freno sólo de la otra herramienta no es «sin medir»');
  assert.deepStrictEqual(r.reporte.guards.unmeasured, []);
  assert.strictEqual(r.reporte.guards.total, 2);
});

test('T15 WindowsPr_Banco_CasosSinMedir_NoEsVerde @story-10.25 @ac-12', () => {
  const W = require(path.join(ROOT, 'scripts', 'ci', 'windows-pr.js'));
  const rep = { ran: 5, nomedido: 5, failed: 0, results: {} };
  assert.strictEqual(W.benchOutcome({ code: 0, rep, out: '🟡 x', what: 'parte' }).status, 'not_measured');
  assert.strictEqual(W.benchOutcome({ code: 0, rep: { ...rep, nomedido: 1 }, out: '', what: 'parte' }).status, 'not_measured', 'uno solo sin medir ya no es verde');
  assert.strictEqual(W.benchOutcome({ code: 0, rep: { ...rep, nomedido: 0 }, out: '', what: 'parte' }).status, 'ok');
});

test('T16 Banco_HuecoDeConsola_TapaElCasoYLoMarca @story-10.25 @ac-8 @ac-10', { skip: process.platform === 'win32' ? 'usa /bin/sh como consola de juguete' : false }, (t) => {
  // una consola de juguete que, como el caso 33, corre el gancho y sale 0 igual: el freno no frena por PowerShell
  const dir = temporal(t);
  const pwsh = path.join(dir, 'pwsh-de-juguete');
  fs.writeFileSync(pwsh, '#!/bin/sh\nshift 3\n/bin/sh -c "$1" >/dev/null 2>&1\nexit 0\n', { mode: 0o755 });
  const run = (gaps) => {
    const r = banco(t, {
      args: ['--one-per-guard'], platform: 'win32', gaps, ctx: { launch: 'pwsh', pwsh, now: NOW, ...windowsDeJuguete(t) },
      hooks: (d) => [{ hook: 'h.js', script: gancho(d, 'h.js'), event: 'PreToolUse', matcher: 'Bash', cases: [{ id: 'frena', type: 'must-block', stdin: {} }] }],
    });
    return r;
  };
  // sin el hueco: rojo, y nombra el freno; con el hueco: verde, con el caso marcado
  const sin = run(null);
  const con = run([{ id: 'fire:pwsh:h.js', note: 'la consola pierde el código', closes: 'T-712', until: '2027-01-16' }]);
  const vencido = run([{ id: 'fire:pwsh:h.js', note: 'la consola pierde el código', closes: 'T-712', until: '2026-12-16' }]);
  assert.strictEqual(vencido.status, 1, 'un hueco de consola vencido no tapa');
  assert.match(vencido.out, /HUECO VENCIDO: fire:pwsh:h\.js/);
  assert.strictEqual(sin.status, 1, sin.out);
  assert.strictEqual(con.status, 0, con.out);
  const tool = con.reporte.results['h.js::frena'].tools.claude;
  assert.deepStrictEqual(tool.known_gap && tool.known_gap.closes, 'T-712', 'el caso queda marcado como hueco conocido');
  const W = require(path.join(ROOT, 'scripts', 'ci', 'windows-pr.js'));
  assert.deepStrictEqual(W.benchReds(con.reporte), [], 'y la CI no lo cuenta como rojo');
});

test('T17 Banco_HuecoNulo_NoRompe @story-10.25 @ac-10', (t) => {
  const dir = temporal(t);
  const file = path.join(dir, 'gaps.json');
  fs.writeFileSync(file, JSON.stringify({ gaps: [null, { id: 'fire:pwsh:x.js', note: 'n', closes: 'T-1', until: '2027-01-16' }] }));
  const r = B.knownGaps({ platform: 'win32', now: NOW }, file);
  assert.strictEqual(r.problem, null);
  assert.ok(r.fire.has('pwsh:x.js'));
});

test('T18 Banco_CarpetaOcupadaEnWindows_AvisaYNoEsRojo @story-10.25 @ac-12', (t) => {
  // en Windows un proceso del caso puede retener la carpeta: el caso vale por lo que dio el freno, con un aviso;
  // otro error al borrar, o cualquiera fuera de Windows, sigue siendo rojo
  const dir = temporal(t);
  const hook = { hook: 'g.js', script: gancho(dir, 'g.js'), event: 'PreToolUse', matcher: 'Bash' };
  const caso = { id: 'frena', type: 'must-block', stdin: { tool_name: 'Bash', tool_input: { command: 'x' } } };
  const win = { platform: 'win32', env: { ...process.env, TYCON_GIT_BASH: '/bin/sh' }, exists: () => true };
  const conBorrado = (code, ctx) => {
    const prev = fs.rmSync;
    fs.rmSync = () => { throw Object.assign(new Error(`${code}: la carpeta`), { code }); };
    try { return B.runCase('claude', hook, caso, ctx); } finally { fs.rmSync = prev; }
  };
  const ocupada = conBorrado('EBUSY', win);
  assert.strictEqual(ocupada.pass, true, JSON.stringify(ocupada.failures));
  assert.match(String(ocupada.leftover), /no pude borrar la carpeta del caso.*EBUSY/);
  assert.strictEqual(conBorrado('EACCES', win).pass, false, 'otro error al borrar sigue siendo rojo');
  assert.strictEqual(conBorrado('EBUSY', { platform: 'linux' }).pass, false, 'fuera de Windows, también');
});
