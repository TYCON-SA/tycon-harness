'use strict';
/**
 * pre-bash-group.test.js — los frenos de consola en un solo proceso (historia 10.27): el lanzador
 * (scripts/hooks/pre-bash.js), el despachador (scripts/lib/pre-bash-group.js) y el envoltorio de cada freno
 * (scripts/lib/pre-bash-member.js), con frenos de juguete en carpetas temporales; y lo que el instalador escribe.
 *
 * POR QUÉ. En Windows con el antivirus, once frenos en once procesos hacían esperar unos 5 s antes de cada comando. En
 * un proceso se espera una vez; pero juntar respuestas es donde un freno podía perder su voto: estas pruebas miran que
 * corran todos, que un «no» de uno gane, que ningún aviso se pierda y que un grupo roto no deje pasar nada.
 *
 * Correr:   node --test scripts/tests/pre-bash-group.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const LAUNCHER = path.join(ROOT, 'scripts', 'hooks', 'pre-bash.js');
const GROUP = path.join(ROOT, 'scripts', 'lib', 'pre-bash-group.js');
const { fakeHomeEnv } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));
const EN_WINDOWS = process.platform === 'win32';

/** Una carpeta de juguete con su casa: `{ base, home, marks, toy(name, body) }`. */
function lab(t) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'pre-bash-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  fs.mkdirSync(home, { recursive: true });
  const marks = path.join(base, 'marks.txt');
  const toy = (name, body) => {
    const file = path.join(base, name);
    fs.writeFileSync(file, name.endsWith('.sh') ? body : `'use strict';\nconst fs = require('fs');\nconst ev = fs.readFileSync(0, 'utf8');\nfs.appendFileSync(process.env.MARKS, ${JSON.stringify(name)} + '|' + ev.length + '\\n');\n${body}\n`);
    return file;
  };
  return { base, home, marks, toy };
}

const ev = (tool, command = 'ls') => JSON.stringify({ session_id: 'prueba', hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command } });
const argsOf = (members) => members.flatMap(([file, matcher]) => ['--member', file, matcher]);

function launch(L, members, input, extraEnv = {}) {
  const r = spawnSync(process.execPath, [LAUNCHER, ...argsOf(members)], {
    input, cwd: L.base, encoding: 'utf8', timeout: 60000,
    env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home), MARKS: L.marks, ...extraEnv },
  });
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '' };
}
const marksOf = (L) => (fs.existsSync(L.marks) ? fs.readFileSync(L.marks, 'utf8').split('\n').filter(Boolean).map((l) => l.split('|')[0]) : []);
/** Si el grupo frenó: 2 con el texto en la salida de error; en Windows, la negativa en JSON con 0. */
function blockText(r) {
  if (!EN_WINDOWS) return r.code === 2 ? r.stderr : null;
  try { const j = JSON.parse(r.stdout); return j.hookSpecificOutput.permissionDecision === 'deny' ? j.hookSpecificOutput.permissionDecisionReason : null; } catch { return null; }
}
// el lector del aviso de fallas del arranque: lo que el grupo anota tiene que poder contarse
const { clasificar } = require(path.join(ROOT, 'scripts', 'hooks', 'hook-failures-notice.js'));
/** Los renglones del registro, sin su sello de hora. */
const renglones = (log) => String(log).split(/\n\n/).map((b) => b.trim()).filter(Boolean).map((b) => b.replace(/^\[[^\]]+\] /, ''));
const hookErrors = (L) => {
  const dirs = [path.join(L.home, '.tycon', 'state'), path.join(L.home, '.claude', '.tycon-pipeline')];
  return dirs.map((d) => path.join(d, 'hook-errors.log')).filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, 'utf8')).join('');
};

// ── T3 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T3 PreBash_MatcherPerMember @story-10.27 @ac-3', (t) => {
  const L = lab(t);
  const a = L.toy('solo-bash.js', '');
  const b = L.toy('bash-powershell.js', '');
  const c = L.toy('con-monitor.js', '');
  const members = [[a, 'Bash'], [b, 'Bash|PowerShell'], [c, 'Bash|PowerShell|Monitor']];
  const cases = [
    ['Monitor', ['con-monitor.js']],
    ['PowerShell', ['bash-powershell.js', 'con-monitor.js']],
    ['Bash', ['solo-bash.js', 'bash-powershell.js', 'con-monitor.js']],
  ];
  for (const [tool, want] of cases) {
    fs.rmSync(L.marks, { force: true });
    const r = launch(L, members, ev(tool));
    assert.strictEqual(r.code, 0, `${tool}: ${r.stderr}`);
    assert.deepStrictEqual(marksOf(L).sort(), want.slice().sort(), `con ${tool} corren los que lo nombran`);
  }
  // un evento que no se lee: corren todos, con la entrada cruda
  fs.rmSync(L.marks, { force: true });
  const crudo = 'esto no es JSON';
  const r = launch(L, members, crudo);
  assert.strictEqual(r.code, 0, r.stderr);
  const lines = fs.readFileSync(L.marks, 'utf8').split('\n').filter(Boolean);
  assert.strictEqual(lines.length, 3, 'con un evento ilegible corren todos');
  for (const l of lines) assert.strictEqual(Number(l.split('|')[1]), crudo.length, 'cada uno recibe la entrada cruda, entera');
});

// ── T4 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T4 PreBash_AllRunWhenOneBlocks @story-10.27 @ac-4', (t) => {
  const L = lab(t);
  const a = L.toy('frena.js', "process.stderr.write('frena el primero\\n'); process.exit(2);");
  const b = L.toy('segundo.js', '');
  const c = L.toy('tercero.sh', '#!/bin/bash\nentrada="$(cat)"\necho "tercero.sh|${#entrada}" >> "$MARKS"\nexit 0\n');
  const r = launch(L, [[a, 'Bash'], [b, 'Bash'], [c, 'Bash']], ev('Bash'));
  assert.ok(blockText(r), `frena: ${r.code} ${r.stderr}`);
  assert.deepStrictEqual(marksOf(L).sort(), ['frena.js', 'segundo.js', 'tercero.sh'], 'los tres corren aunque el primero frene');
});

// ── T5 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T5 PreBash_Block_CombinesMessages @story-10.27 @ac-5', (t) => {
  const L = lab(t);
  const a = L.toy('uno.js', "process.stderr.write('MOTIVO-UNO\\n'); process.exit(2);");
  const b = L.toy('avisa.js', "process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'AVISO-TRES' } }));");
  const c = L.toy('dos.js', "require('fs').writeSync(2, 'MOTIVO-DOS\\n'); process.exit(2);");
  const r = launch(L, [[a, 'Bash'], [b, 'Bash'], [c, 'Bash']], ev('Bash'));
  const text = blockText(r);
  assert.ok(text, `frena: ${r.code} ${r.stdout} ${r.stderr}`);
  const i1 = text.indexOf('MOTIVO-UNO'); const i2 = text.indexOf('MOTIVO-DOS'); const i3 = text.indexOf('AVISO-TRES');
  assert.ok(i1 >= 0 && i2 > i1, 'los dos motivos, en el orden de la línea');
  assert.ok(i3 > i2, 'el aviso del que no frenó, debajo');
});

// ── T6 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T6 PreBash_JsonDecision_Precedence @story-10.27 @ac-6', (t) => {
  const L = lab(t);
  const dec = (name, d, why) => L.toy(name, `process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: '${d}', permissionDecisionReason: '${why}' } }));`);
  const allow = dec('permite.js', 'allow', 'R-ALLOW');
  const ask1 = dec('pregunta.js', 'ask', 'R-ASK-1');
  const ask2 = dec('pregunta2.js', 'ask', 'R-ASK-2');
  const deny = dec('niega.js', 'deny', 'R-DENY');
  const decisionOf = (r) => JSON.parse(r.stdout).hookSpecificOutput;
  let r = launch(L, [[allow, 'Bash'], [ask1, 'Bash'], [ask2, 'Bash']], ev('Bash'));
  assert.strictEqual(r.code, 0, r.stderr);
  let h = decisionOf(r);
  assert.strictEqual(h.permissionDecision, 'ask', 'ask le gana a allow');
  assert.match(h.permissionDecisionReason, /R-ASK-1[\s\S]*R-ASK-2/, 'los motivos de los dos que preguntaron, en orden');
  assert.doesNotMatch(h.permissionDecisionReason, /R-ALLOW/, 'el motivo de una decisión más débil no se mezcla');
  r = launch(L, [[ask1, 'Bash'], [deny, 'Bash'], [allow, 'Bash']], ev('Bash'));
  h = decisionOf(r);
  assert.strictEqual(h.permissionDecision, 'deny', 'deny le gana a todo');
  assert.match(h.permissionDecisionReason, /R-DENY/);
  r = launch(L, [[allow, 'Bash']], ev('Bash'));
  assert.strictEqual(decisionOf(r).permissionDecision, 'allow');
});

// ── T7 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T7 PreBash_Warnings_NoneLost_SilentWhenNone @story-10.27 @ac-7', (t) => {
  const L = lab(t);
  const ctx = L.toy('contexto.js', "process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'A-LA-SESION' } }));");
  const msg = L.toy('mensaje.js', "process.stdout.write(JSON.stringify({ systemMessage: 'A-LA-PERSONA' }));");
  const one = L.toy('uno.js', "process.stderr.write('SALE-CON-UNO\\n'); process.exit(1);");
  const quiet = L.toy('callado.js', '');
  const r = launch(L, [[ctx, 'Bash'], [msg, 'Bash'], [one, 'Bash'], [quiet, 'Bash']], ev('Bash'));
  assert.strictEqual(r.code, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.match(j.hookSpecificOutput.additionalContext, /A-LA-SESION/);
  assert.match(j.systemMessage, /A-LA-PERSONA/);
  assert.match(j.systemMessage, /SALE-CON-UNO/, 'el texto de un freno que sale con 1 llega a la persona');
  const silent = launch(L, [[quiet, 'Bash'], [quiet, 'Bash']], ev('Bash'));
  assert.strictEqual(silent.code, 0);
  assert.strictEqual(silent.stdout, '', 'todos callados: sin salida');
  assert.strictEqual(silent.stderr, '');
});

// ── T11 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T11 PreBash_MemberFails_RunsApartAndLogs @story-10.27 @ac-11', (t) => {
  const L = lab(t);
  // cada uno anda aparte y falla en su hilo, de una forma distinta
  const noCarga = L.toy('no-carga.js', "if (require('worker_threads').threadId !== 0) throw new Error('no cargo en un hilo');\nprocess.stderr.write('FRENA-NO-CARGA\\n'); process.exit(2);");
  const tira = L.toy('tira.js', "process.chdir(require('os').tmpdir());\nprocess.stderr.write('FRENA-TIRA\\n'); process.exit(2);");
  const sinResultado = L.toy('sin-resultado.js', "if (require('worker_threads').threadId !== 0) Promise.reject(new Error('sin resultado'));\nelse { process.stderr.write('FRENA-SIN-RESULTADO\\n'); process.exit(2); }");
  const r = launch(L, [[noCarga, 'Bash'], [tira, 'Bash'], [sinResultado, 'Bash']], ev('Bash'));
  const text = blockText(r);
  assert.ok(text, `frena con lo que cada uno decide aparte: ${r.code} ${r.stderr}`);
  for (const m of ['FRENA-NO-CARGA', 'FRENA-TIRA', 'FRENA-SIN-RESULTADO']) assert.match(text, new RegExp(m));
  const log = hookErrors(L);
  // el aviso de fallas del arranque los cuenta, cada uno con el nombre de su freno
  const vistos = renglones(log).map(clasificar).filter(Boolean);
  for (const n of ['no-carga', 'tira', 'sin-resultado']) assert.ok(vistos.some((v) => v.control === n && v.frena === false), `${n} anotado con su nombre y FAILED OPEN: ${log}`);
});

// ── T12 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T12 PreBash_GroupBroken_LauncherRunsEachApart @story-10.27 @ac-12', async (t) => {
  const L = lab(t);
  const { main } = require(LAUNCHER);
  const cuenta = L.toy('cuenta.js', '');
  const sano = L.toy('sano.js', '');
  const safety = path.join(ROOT, 'scripts', 'hooks', 'safety-guard-pre.sh');
  const members = [[cuenta, 'Bash'], [sano, 'Bash'], [safety, 'Bash']];
  const input = ev('Bash', 'rm -rf /');
  const env = { PATH: process.env.PATH, ...fakeHomeEnv(L.home), MARKS: L.marks };
  // (a) el grupo con un error de sintaxis
  const roto = path.join(L.base, 'grupo-roto.js');
  fs.writeFileSync(roto, 'module.exports = {{;\n');
  let r = await main({ argv: argsOf(members), env, cwd: L.base, home: L.home, groupPath: roto, readInput: () => input });
  assert.ok(EN_WINDOWS ? /deny/.test(r.stdout) : r.code === 2, `el comando se frena igual: ${JSON.stringify(r)}`);
  assert.deepStrictEqual(marksOf(L).sort(), ['cuenta.js', 'sano.js'], 'cada freno corre aparte, una vez');
  assert.match(hookErrors(L), /pre-bash FAILED OPEN: el grupo no cargó/);
  assert.deepStrictEqual(clasificar(renglones(hookErrors(L))[0]), { control: 'pre-bash', frena: false }, 'el aviso de fallas lo cuenta');
  // (b) el grupo que se cae después del segundo freno: el que ya dejó su resultado no corre dos veces
  fs.rmSync(L.marks, { force: true });
  const aMedias = path.join(L.base, 'grupo-a-medias.js');
  fs.writeFileSync(aMedias, `'use strict';
const real = require(${JSON.stringify(GROUP)});
module.exports = Object.assign({}, real, {
  async run(o) {
    await real.run(Object.assign({}, o, { members: o.members.slice(0, 2).concat(o.members.slice(2).map((m) => Object.assign({}, m, { matcher: 'NadieLoNombra' }))) }));
    throw new Error('el grupo se cayó a mitad');
  },
});
`);
  r = await main({ argv: argsOf(members), env, cwd: L.base, home: L.home, groupPath: aMedias, readInput: () => input });
  assert.ok(EN_WINDOWS ? /deny/.test(r.stdout) : r.code === 2, `el comando se frena: ${JSON.stringify(r)}`);
  assert.deepStrictEqual(marksOf(L).sort(), ['cuenta.js', 'sano.js'], 'los que ya corrieron no corren dos veces');
  assert.match(hookErrors(L), /se cayó a mitad/);
  // (c) en Windows el grupo corre como hijo. Una falla de Node mismo (3221225477) lo mata: el padre corre aparte los
  // frenos que no dejaron su resultado, y la respuesta es la de ellos, con su motivo (la de la CI de Windows del 16/12:
  // un «no» del lanzador tapaba el del freno del árbol instalado)
  const { asChild, DIR_FLAG } = require(LAUNCHER);
  const yaDecidio = L.toy('ya-decidio.js', '');
  const frenaAparte = L.toy('frena-aparte.js', "process.stderr.write('FRENA-APARTE\\n'); process.exit(2);");
  const pasaAparte = L.toy('pasa-aparte.js', '');
  const hijo = [[yaDecidio, 'Bash'], [frenaAparte, 'Bash'], [pasaAparte, 'Bash']];
  const argvHijo = ['node', LAUNCHER, ...argsOf(hijo)];
  const vistos = [];
  // el hijo que alcanza a dejar el resultado del primero y se cae: el padre le pasó la carpeta del evento y la entrada
  const seCae = (status) => (prog, args, opts) => {
    vistos.push({ args, input: opts.input });
    const dir = args[args.indexOf(DIR_FLAG) + 1];
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '0.json'), JSON.stringify({ file: yaDecidio, code: 2, stdout: '', stderr: 'FRENA-EN-EL-HIJO\n', how: 'hilo' }));
    return { status, signal: null };
  };
  fs.rmSync(L.marks, { force: true });
  const falla = await asChild({ argv: argvHijo, platform: 'win32', home: L.home, env, cwd: L.base, readInput: () => input, spawn: seCae(3221225477) });
  assert.strictEqual(vistos[0].input, input, 'el padre le da la entrada al hijo');
  assert.ok(vistos[0].args.indexOf(DIR_FLAG) < vistos[0].args.indexOf('--member'), 'la carpeta va antes de los frenos: ningún matcher se la lleva');
  assert.strictEqual(falla.code, 0);
  const negativa = JSON.parse(falla.stdout).hookSpecificOutput;
  assert.strictEqual(negativa.permissionDecision, 'deny', 'lo que frena un freno se frena igual');
  assert.match(negativa.permissionDecisionReason, /FRENA-EN-EL-HIJO/, 'el resultado que el hijo dejó vale');
  assert.match(negativa.permissionDecisionReason, /FRENA-APARTE/, 'el motivo de cada freno, no el del lanzador');
  assert.doesNotMatch(negativa.permissionDecisionReason, /los frenos de consola se cayeron/);
  assert.deepStrictEqual(marksOf(L).sort(), ['frena-aparte.js', 'pasa-aparte.js'], 'el que ya decidió no corre dos veces');
  const caida = renglones(hookErrors(L)).find((l) => /3221225477/.test(l));
  assert.deepStrictEqual(clasificar(caida), { control: 'pre-bash', frena: false }, 'la caída con respaldo se cuenta como FAILED OPEN');
  // si lo que corre aparte deja pasar, el comando pasa: la caída del hijo no frena por sí sola
  const sinFreno = await asChild({ argv: ['node', LAUNCHER, ...argsOf([[yaDecidio, 'Bash'], [pasaAparte, 'Bash']])], platform: 'win32', home: L.home, env, cwd: L.base, readInput: () => input, spawn: (p, a) => { fs.mkdirSync(a[a.indexOf(DIR_FLAG) + 1], { recursive: true }); return { status: 1, signal: null }; } });
  assert.strictEqual(sinFreno.code, 0);
  assert.doesNotMatch(String(sinFreno.stdout), /deny/, `pasa como pasarían los frenos sueltos: ${sinFreno.stdout}`);
  // si tampoco el respaldo corre, frena, y se cuenta como FRENÓ POR FALLA
  const respaldoRoto = path.join(L.base, 'respaldo-roto.js');
  fs.writeFileSync(respaldoRoto, "module.exports = { runApart() { throw new Error('respaldo roto'); } };\n");
  const sinRespaldo = await asChild({ argv: argvHijo, platform: 'win32', home: L.home, env, cwd: L.base, readInput: () => input, groupPath: respaldoRoto, spawn: () => ({ status: 3221225477, signal: null }) });
  assert.strictEqual(JSON.parse(sinRespaldo.stdout).hookSpecificOutput.permissionDecision, 'deny', 'sin respaldo, frena');
  const sinRespaldoLog = renglones(hookErrors(L)).find((l) => /respaldo roto/.test(l));
  assert.deepStrictEqual(clasificar(sinRespaldoLog), { control: 'pre-bash', frena: true }, 'sin respaldo, FRENÓ POR FALLA');
  // aparte, un freno que muere y cuya regla es frenar al vencer frena, como en el grupo
  const muereAparte = path.join(L.base, 'muere-aparte.js');
  fs.writeFileSync(muereAparte, `module.exports = { plazos: () => new Map([['frena-aparte.js', { ms: 1000, frenaAlVencer: true, reloj: false }]]), async runApart(m) { return { file: m.file, code: null, stdout: '', stderr: '', error: 'señal SIGKILL' }; } };\n`);
  const muere = await asChild({ argv: argvHijo, platform: 'win32', home: L.home, env, cwd: L.base, readInput: () => input, groupPath: muereAparte, spawn: () => ({ status: 3221225477, signal: null }) });
  assert.match(JSON.parse(muere.stdout).hookSpecificOutput.permissionDecisionReason, /frena-aparte\.js no pudo correr y su regla es frenar/, 'la regla de vencer del freno vale también aparte');
  // el hijo con la carpeta del padre no la borra: si se cae al salir, el padre lee ahí lo que ya se decidió
  const carpetaDelPadre = path.join(L.base, 'evento-del-padre');
  await main({ argv: [DIR_FLAG, carpetaDelPadre, ...argsOf([[pasaAparte, 'Bash']])], env, cwd: L.base, home: L.home, readInput: () => input });
  assert.ok(fs.existsSync(path.join(carpetaDelPadre, '0.json')), 'el resultado queda para el padre');
  const hijoQueFrena = await asChild({ argv: ['node', LAUNCHER], platform: 'win32', home: L.home, readInput: () => input, spawn: () => ({ status: 2, signal: null, stdout: Buffer.from(''), stderr: Buffer.from('NO\n') }) });
  assert.strictEqual(hijoQueFrena.code, 2, 'un 2 del hijo es su respuesta');
  assert.strictEqual(String(hijoQueFrena.stderr), 'NO\n', 'con su texto, tal cual');
  assert.strictEqual(await asChild({ argv: ['node', LAUNCHER], platform: 'darwin' }), null, 'fuera de Windows, en el mismo proceso');
});

// ── T13 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T13 PreBash_MemberTimeout_DoesNotHoldOthers @story-10.27 @ac-13', async (t) => {
  const L = lab(t);
  const group = require(GROUP);
  const cuelga = L.toy('cuelga.js', 'setInterval(() => {}, 1000);');
  const frena = L.toy('frena.js', "process.stderr.write('FRENA-A-TIEMPO\\n'); process.exit(2);");
  const policy = new Map([['cuelga.js', { ms: 2000, frenaAlVencer: false }], ['frena.js', { ms: 2000, frenaAlVencer: false }]]);
  const stateDir = path.join(L.home, 'estado');
  // stable-data: el reloj sólo mide cuánto tardó el grupo (que el plazo cortó al colgado), no una fecha
  const t0 = Date.now();
  const results = await group.run({ input: ev('Bash'), members: [{ file: cuelga, matcher: 'Bash' }, { file: frena, matcher: 'Bash' }], dir: path.join(L.base, 'evento'), stateDir, env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home), MARKS: L.marks }, policy });
  const took = Date.now() - t0;
  assert.ok(took < 15000, `a tiempo: ${took} ms`);
  const { combine } = require(LAUNCHER);
  const r = combine(results, { platform: process.platform });
  assert.ok(EN_WINDOWS ? /FRENA-A-TIEMPO/.test(r.stdout) : (r.code === 2 && /FRENA-A-TIEMPO/.test(r.stderr)), 'frena por el otro');
  const vencido = results.find((x) => x.file === cuelga);
  assert.ok(vencido.timedOut, 'el colgado venció');
  const log13 = fs.readFileSync(path.join(stateDir, 'hook-errors.log'), 'utf8');
  assert.match(log13, /cuelga\.js FAILED OPEN: en el grupo de los frenos de consola \(pre-bash\), no decidió/);
  assert.deepStrictEqual(clasificar(renglones(log13)[0]), { control: 'cuelga', frena: false }, 'el aviso de fallas lo cuenta con su nombre');
  // sin política de frenar al vencer, el vencido solo pasa (con su aviso)
  const solo = combine([vencido], { platform: 'darwin' });
  assert.strictEqual(solo.code, 0);
  assert.match(JSON.parse(solo.stdout).systemMessage, /cuelga\.js no decidió a tiempo/);
  // con la política de frenar al vencer, frena
  const frenaAlVencer = combine([Object.assign({}, vencido, { frenaAlVencer: true })], { platform: 'darwin' });
  assert.strictEqual(frenaAlVencer.code, 2);
  // un freno que muere sin código (una señal, o no arrancó) no pasa callado: deja su renglón y avisa, y con la política
  // de frenar, frena, como uno vencido
  if (!EN_WINDOWS) {
    const muere = path.join(L.base, 'muere.sh');
    fs.writeFileSync(muere, 'kill -9 $$\n');
    const pol2 = new Map([['muere.sh', { ms: 5000, frenaAlVencer: false }]]);
    const [muerto] = await group.run({ input: ev('Bash'), members: [{ file: muere, matcher: 'Bash' }], dir: path.join(L.base, 'evento2'), stateDir, env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home), MARKS: L.marks }, policy: pol2 });
    assert.strictEqual(muerto.code, null, JSON.stringify(muerto));
    assert.ok(!muerto.timedOut, 'no venció: murió');
    assert.match(fs.readFileSync(path.join(stateDir, 'hook-errors.log'), 'utf8'), /muere\.sh FAILED OPEN: en el grupo de los frenos de consola \(pre-bash\), no pudo correr/);
    const pasa = combine([muerto], { platform: 'darwin' });
    assert.strictEqual(pasa.code, 0);
    assert.match(JSON.parse(pasa.stdout).systemMessage, /muere\.sh no pudo correr/);
    assert.strictEqual(combine([Object.assign({}, muerto, { frenaAlVencer: true })], { platform: 'darwin' }).code, 2, 'con la política de frenar, frena');
  }
});

// ── T14 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T14 PreBash_NoNode_DecidesAsToday @story-10.27 @ac-14', { skip: EN_WINDOWS ? 'el lanzador sin Node no se registra en Windows' : false }, (t) => {
  const L = lab(t);
  const hooks = path.join(ROOT, 'scripts', 'hooks');
  const line = ['/no/existe/node', path.join(hooks, 'pre-bash.js'),
    '--member', path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js'), 'Bash|PowerShell|Monitor',
    '--member', path.join(hooks, 'safety-guard-pre.sh'), 'Bash|PowerShell|Monitor',
    '--member', path.join(hooks, 'test-scope-guard-pre.sh'), 'Bash|PowerShell',
    '--member', path.join(hooks, 'public-push-guard.js'), 'Bash|PowerShell'];
  const lanzar = (command) => spawnSync('bash', [path.join(hooks, 'node-missing-launcher.sh'), ...line], {
    input: JSON.stringify({ session_id: 'prueba', cwd: L.base, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } }), cwd: L.base, encoding: 'utf8', timeout: 60000,
    env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home) },
  });
  for (const [command, why] of [['rm -rf /', 'el freno de seguridad'], ['npm test', 'pruebas sin alcance'], ['gh pr create --title x --body y', 'falta Node en el terreno de publicación']]) {
    const r = lanzar(command);
    assert.strictEqual(r.status, 2, `${command}: frena (${why}): ${r.stderr}`);
  }
  const ls = lanzar('ls');
  assert.strictEqual(ls.status, 0, ls.stderr);
  assert.match(ls.stderr, /no encuentro/, 'pasa y lo dice');
});

// ── T22 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T22 PreBash_Windows_ShMembers_NoExtraNode @story-10.27 @ac-1', { skip: EN_WINDOWS ? 'el bash de juguete es un guion de sh' : false }, async (t) => {
  const L = lab(t);
  const group = require(GROUP);
  const llamado = path.join(L.base, 'llamado.txt');
  const bashDeJuguete = path.join(L.base, 'bash-de-git');
  fs.writeFileSync(bashDeJuguete, `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(llamado)}\ncat > /dev/null\nexit 0\n`);
  fs.chmodSync(bashDeJuguete, 0o755);
  const sh = L.toy('freno.sh', '#!/bin/bash\nexit 0\n');
  const results = await group.run({ input: ev('Bash'), members: [{ file: sh, matcher: 'Bash' }], dir: path.join(L.base, 'evento'), stateDir: path.join(L.home, 'estado'), env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home) }, platform: 'win32', findBash: () => ({ path: bashDeJuguete }) });
  assert.strictEqual(results[0].code, 0);
  assert.deepStrictEqual(fs.readFileSync(llamado, 'utf8').split('\n').filter(Boolean), [sh], 'el bash de Git recibe el freno directo, sin run-sh-hook.js');
  // sin bash de Git, frena y lo dice (como hoy run-sh-hook.js)
  const sinBash = await group.run({ input: ev('Bash'), members: [{ file: sh, matcher: 'Bash' }], dir: path.join(L.base, 'evento2'), stateDir: path.join(L.home, 'estado'), env: {}, platform: 'win32', findBash: () => ({ path: null, reason: 'no hay Git' }) });
  assert.strictEqual(sinBash[0].code, 2);
  assert.match(sinBash[0].stderr, /no hay Git/);
});

// ── El instalador: la entrada del grupo en settings.json ────────────────────────────────────────────────────────────
const APPLY = path.join(ROOT, 'scripts', 'setup', 'apply-hooks.js');
const LIST = path.join(ROOT, 'scripts', 'setup', 'hooks-list.json');
const EFFECTS = path.join(ROOT, 'scripts', 'setup', 'install-effects.json');
const ah = require(APPLY);
// la versión de antes de la historia (la base de su rama): su aplicador y su lista, sacados de git
const BASE = '8f34dbc84c647df2c12a01e1d4161328f36a8e9b';

/** Una casa de juguete para el instalador, con la lista de hoy sin agrupar al lado. */
function casa(t) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'pre-bash-inst-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  const settings = path.join(home, '.claude', 'settings.json');
  const list = JSON.parse(fs.readFileSync(LIST, 'utf8'));
  // los mismos registros, sueltos: así los escribe el instalador de antes de la historia
  const suelta = path.join(base, 'lista-suelta.json');
  fs.writeFileSync(suelta, JSON.stringify(Object.assign({}, list, { hooks: list.hooks.map(({ group, ...h }) => h) })));
  return { base, home, settings, list, suelta };
}
/** Corre un aplicador como lo corren los instaladores, con la casa de juguete. */
function aplicar(C, { applier = APPLY, list = LIST, args = [], env = {}, skills = path.join(ROOT, 'skills') } = {}) {
  const r = spawnSync(process.execPath, [applier, '--settings', C.settings, '--hooks-dir', path.join(ROOT, 'scripts', 'hooks'), '--skills', skills,
    '--list', list, '--effects', EFFECTS, '--report-out', path.join(C.base, 'r.txt'), '--json-out', path.join(C.base, 'r.json'), ...args], {
    encoding: 'utf8', timeout: 120000,
    env: { PATH: process.env.PATH, ...fakeHomeEnv(C.home), TYCON_PROFILE: '0', TYCON_NO_NIGHTLY_EXAM: '1', ...env },
  });
  assert.strictEqual(r.status, 0, `el aplicador: ${r.stderr}`);
  return r;
}
const leer = (C) => JSON.parse(fs.readFileSync(C.settings, 'utf8'));
/** Los comandos de PreToolUse con su matcher. */
const antes = (s) => ((s.hooks && s.hooks.PreToolUse) || []).flatMap((b) => (b.hooks || []).map((h) => ({ matcher: b.matcher || '', command: h.command })));
const alcanzaConsola = (m) => !m || m === '*' || m.split('|').some((x) => ['Bash', 'PowerShell', 'Monitor'].includes(x));
/** Cuántas veces corre cada guion antes de un comando de consola: dentro del grupo y suelto. */
function vecesPorGuion(s) {
  const n = new Map();
  const sumar = (f) => n.set(f, (n.get(f) || 0) + 1);
  for (const x of antes(s)) {
    const miembros = [...x.command.matchAll(/--member\s+"([^"]*)"/g)].map((m) => path.basename(m[1]));
    if (miembros.length) { miembros.forEach(sumar); continue; }
    if (!alcanzaConsola(x.matcher)) continue;
    const q = [...x.command.matchAll(/"([^"]+\.(?:js|sh))"/g)].map((m) => path.basename(m[1])).filter((f) => !/^(node-floor|run-sh-hook)\.js$|^node-missing-launcher\.sh$/.test(f));
    if (q.length) sumar(q[q.length - 1]);
  }
  return n;
}
const MANO = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo "gancho escrito a mano"' }] };

// ── T1 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T1 PreBash_OneEntry_ReplacesLooseOnes @story-10.27 @ac-1 @ac-15', (t) => {
  const C = casa(t);
  fs.writeFileSync(C.settings, `${JSON.stringify({ hooks: { PreToolUse: [MANO] } }, null, 2)}\n`);
  aplicar(C, { list: C.suelta });
  const hoy = vecesPorGuion(leer(C));
  assert.ok(hoy.size >= 8, `la configuración de hoy registra los frenos sueltos (${hoy.size})`);
  aplicar(C);
  const s = leer(C);
  const grupo = antes(s).filter((x) => ah.isPreBashCmd(x.command));
  assert.strictEqual(grupo.length, 1, 'una sola entrada del grupo');
  assert.strictEqual(grupo[0].matcher, 'Bash|PowerShell|Monitor');
  const veces = vecesPorGuion(s);
  for (const [f, n] of veces) assert.strictEqual(n, 1, `${f} corre ${n} veces antes de un comando`);
  assert.deepStrictEqual([...veces.keys()].sort(), [...hoy.keys()].sort(), 'los mismos frenos que hoy');
  // el gancho escrito a mano, intacto
  assert.ok(s.hooks.PreToolUse.some((b) => JSON.stringify(b) === JSON.stringify(MANO)), 'el gancho a mano queda como estaba');
  // otra vez: no cambia nada
  const bytes = fs.readFileSync(C.settings, 'utf8');
  aplicar(C);
  assert.strictEqual(fs.readFileSync(C.settings, 'utf8'), bytes, 'aplicar dos veces da lo mismo');
});

// ── T2 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T2 PreBash_Members_SameAsInstallerToday @story-10.27 @ac-2', () => {
  const list = JSON.parse(fs.readFileSync(LIST, 'utf8'));
  const miembros = list.hooks.filter((h) => h.group === 'pre-bash');
  let combinaciones = 0;
  for (const value of ['full', 'minimal']) {
    for (const platform of ['windows', 'posix']) {
      for (const llaves of [{}, { TYCON_SAFETY_GUARD: '0' }, { TYCON_TEST_SCOPE_GUARD: '1', TYCON_SESSION_COLLISION_GUARD: '1' }]) {
        for (const values of [{}, { engram: '1' }]) {
          const ctx = { env: llaves, integ: { state: 'ok', values }, profile: { state: 'ok', value }, minimalIds: new Set(['PreToolUse:@tcg:safety-guard-pre.sh', 'PreToolUse:tycon-pipeline/scripts/on-bash-write-gate.js']), platform, has: () => false };
          const hoy = ah.decide(list, ctx);
          const sueltos = hoy.active.filter((h) => miembros.includes(h)).map((h) => h.spec);
          const { decision } = ah.withPreBashGroup(hoy, { list });
          const entrada = decision.active.find((h) => h.spec === ah.PRE_BASH_SPEC);
          const deLaEntrada = entrada ? entrada.members.map((m) => m.spec) : [];
          assert.deepStrictEqual(deLaEntrada, sueltos, `${value} · ${platform} · ${JSON.stringify(llaves)} · ${JSON.stringify(values)}`);
          assert.ok(!decision.active.some((h) => miembros.includes(h)), 'ningún freno del grupo queda suelto');
          combinaciones += 1;
        }
      }
    }
  }
  assert.strictEqual(combinaciones, 24);
});

// ── T13 (la entrada que escribe el instalador) ─────────────────────────────────────────────────────────────────────
test('T13 PreBash_EntryTimeout_OnlyWithNumbers @story-10.27 @ac-13', () => {
  const H = (spec, extra = {}) => ({ event: 'PreToolUse', matcher: 'Bash', spec, group: 'pre-bash', when: 'always', platforms: { windows: true }, steps: ['all'], effect: 'blocks', label: spec, ...extra });
  const decision = (hooks) => ({ active: hooks, known: hooks.map((h) => h.spec), leaveKeys: new Set() });
  const sinNumero = [H('@tcg:a.js'), H('@tcg:b.js')];
  let e = ah.withPreBashGroup(decision(sinNumero), { list: { hooks: sinNumero } }).decision.active.find((h) => h.spec === ah.PRE_BASH_SPEC);
  assert.ok(!('timeout' in e), 'sin un freno con número, la entrada no escribe timeout');
  const conNumero = [H('@tcg:a.js', { timeout: 30 }), H('@tcg:b.js'), H('@tcg:c.js', { timeout: 90 })];
  e = ah.withPreBashGroup(decision(conNumero), { list: { hooks: conNumero } }).decision.active.find((h) => h.spec === ah.PRE_BASH_SPEC);
  assert.strictEqual(e.timeout, 90, 'escribe el mayor de los que tienen número');
});

// ── T15 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** El aplicador y la lista de antes de la historia, en una carpeta que ve las bibliotecas de hoy; null sin git. */
function versionDeAntes(C, commit = BASE) {
  const show = (rel) => spawnSync('git', ['-C', ROOT, 'show', `${commit}:${rel}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const ap = show('scripts/setup/apply-hooks.js');
  const li = show('scripts/setup/hooks-list.json');
  if (ap.status !== 0 || li.status !== 0) return null;
  const setup = path.join(C.base, 'antes', 'scripts', 'setup');
  fs.mkdirSync(setup, { recursive: true });
  fs.writeFileSync(path.join(setup, 'apply-hooks.js'), ap.stdout);
  fs.writeFileSync(path.join(setup, 'hooks-list.json'), li.stdout);
  const enlace = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(path.join(ROOT, 'scripts', 'setup', 'harness'), path.join(setup, 'harness'), enlace);
  fs.symlinkSync(path.join(ROOT, 'scripts', 'lib'), path.join(C.base, 'antes', 'scripts', 'lib'), enlace);
  return { applier: path.join(setup, 'apply-hooks.js'), list: path.join(setup, 'hooks-list.json'), tree: path.join(C.base, 'antes') };
}

test('T15 PreBash_Upgrade_NoDuplicates_Rollback @story-10.27 @ac-15', (t) => {
  const C = casa(t);
  const vieja = versionDeAntes(C);
  if (!vieja) { t.skip(`sin el commit ${BASE.slice(0, 9)} en este clon: no hay versión de antes`); return; }
  fs.writeFileSync(C.settings, `${JSON.stringify({ hooks: { PreToolUse: [MANO] } }, null, 2)}\n`);
  // la versión de hoy
  aplicar(C, { applier: vieja.applier, list: vieja.list });
  const deHoy = leer(C).hooks.PreToolUse;
  // actualizar: ningún freno dos veces
  aplicar(C);
  for (const [f, n] of vecesPorGuion(leer(C))) assert.strictEqual(n, 1, `al actualizar, ${f} corre ${n} veces`);
  // volver atrás: la vuelta saca la entrada única antes del aplicador de antes, que registra cada freno suelto
  const dichos = [];
  require(path.join(ROOT, 'scripts', 'setup', 'harness', 'rollback.js')).dropPreBashEntry(C.home, vieja.tree, (l) => dichos.push(l));
  assert.match(dichos.join('\n'), /saqué la entrada única/);
  aplicar(C, { applier: vieja.applier, list: vieja.list });
  assert.deepStrictEqual(leer(C).hooks.PreToolUse, deHoy, 'al volver, las entradas sueltas como estaban');
  // con la versión nueva como destino, no se saca nada
  aplicar(C);
  const conGrupo = fs.readFileSync(C.settings, 'utf8');
  require(path.join(ROOT, 'scripts', 'setup', 'harness', 'rollback.js')).dropPreBashEntry(C.home, ROOT, () => {});
  assert.strictEqual(fs.readFileSync(C.settings, 'utf8'), conGrupo, 'una versión que trae el grupo lo deja');
});

// La vuelta atrás a una versión que registra un gancho con un filtro más angosto (un pedido le sumó una herramienta): el
// aplicador de esa versión no lo angosta, y el gancho quedaba registrado con los dos filtros, corriendo dos veces.
// 🔴 Falla con: no tocar nada (el gancho queda dos veces), o tocar ganchos de la persona, filtros que no son más amplios, o
//    la configuración cuando la lista de destino no se puede leer.
test('T15 Rollback_NarrowsWidenedMatcher_OnlyHarnessHooks', (t) => {
  const RB = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'rollback.js'));
  const C = casa(t);
  const target = path.join(C.base, 'destino');
  fs.mkdirSync(path.join(target, 'scripts', 'setup'), { recursive: true });
  fs.mkdirSync(path.join(target, 'scripts', 'hooks'), { recursive: true });
  const NARROW = 'AskUserQuestion|SendMessage';
  fs.writeFileSync(path.join(target, 'scripts', 'setup', 'hooks-list.json'), JSON.stringify({ hooks: [
    { event: 'PreToolUse', matcher: NARROW, spec: '@tcg:background-question-guard.js' },
    { event: 'PreToolUse', matcher: 'Edit|Write', spec: '@tcg:background-question-guard.js' },
  ] }));
  for (const f of ['background-question-guard.js', 'otro.js']) fs.writeFileSync(path.join(target, 'scripts', 'hooks', f), '');
  const ownDir = path.join(C.base, 'mios', 'scripts', 'hooks');
  fs.mkdirSync(ownDir, { recursive: true });
  fs.writeFileSync(path.join(ownDir, 'background-question-guard.js'), '');
  const guard = `node "${path.join(target, 'scripts', 'hooks', 'background-question-guard.js')}"`;
  const personal = `node "${path.join(ownDir, 'background-question-guard.js')}"`;
  const notInList = `node "${path.join(target, 'scripts', 'hooks', 'otro.js')}"`;
  const WIDE = 'AskUserQuestion|mcp__ccd_turn__wrap_up|SendMessage';
  const settingsBefore = { hooks: { PreToolUse: [
    { matcher: WIDE, hooks: [{ type: 'command', command: guard }, { type: 'command', command: personal }, { type: 'command', command: notInList }] },
    { matcher: 'Edit|Write|MultiEdit', hooks: [{ type: 'command', command: guard }] },
    { matcher: 'Bash', hooks: [{ type: 'command', command: guard }] },
  ] } };
  fs.writeFileSync(C.settings, JSON.stringify(settingsBefore));
  const said = [];
  RB.narrowWidenedMatchers(C.home, target, (l) => said.push(l));
  const after = leer(C).hooks.PreToolUse;
  assert.deepStrictEqual(after, [
    { matcher: WIDE, hooks: [{ type: 'command', command: personal }, { type: 'command', command: notInList }] },
    { matcher: NARROW, hooks: [{ type: 'command', command: guard }] },
    { matcher: 'Edit|Write', hooks: [{ type: 'command', command: guard }] },
    { matcher: 'Bash', hooks: [{ type: 'command', command: guard }] },
  ], 'el gancho del arnés pasa, tal cual, al filtro de destino, en el lugar del de hoy; el de la persona (otra carpeta), uno '
    + 'que la lista de destino no nombra y un filtro que no contiene entero el de destino quedan');
  // sin el aplicador de destino el freno sigue registrado: se movió, no se sacó. Si ya hay un renglón con ese filtro, va ahí
  fs.writeFileSync(C.settings, JSON.stringify({ hooks: { PreToolUse: [
    { matcher: WIDE, hooks: [{ type: 'command', command: guard }] },
    { matcher: 'SendMessage|AskUserQuestion', hooks: [{ type: 'command', command: 'echo "otro"' }] },
  ] } }));
  RB.narrowWidenedMatchers(C.home, target, () => {});
  assert.deepStrictEqual(leer(C).hooks.PreToolUse, [{ matcher: 'SendMessage|AskUserQuestion', hooks: [{ type: 'command', command: 'echo "otro"' }, { type: 'command', command: guard }] }]);
  assert.match(said.join('\n'), /background-question-guard\.js/);
  // un filtro de hoy que contiene dos de destino del mismo guion: el gancho va a los dos, cada herramienta con su freno
  fs.writeFileSync(C.settings, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'AskUserQuestion|SendMessage|Edit|Write', hooks: [{ type: 'command', command: guard }] }] } }));
  RB.narrowWidenedMatchers(C.home, target, () => {});
  const both = leer(C).hooks.PreToolUse;
  assert.deepStrictEqual(both.map((e) => e.matcher).sort(), ['Edit|Write', NARROW].sort(), JSON.stringify(both));
  for (const e of both) assert.deepStrictEqual(e.hooks, [{ type: 'command', command: guard }], e.matcher);
  // con el filtro que el destino ya usa, nada cambia
  fs.writeFileSync(C.settings, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'SendMessage|AskUserQuestion', hooks: [{ type: 'command', command: guard }] }] } }));
  const same = fs.readFileSync(C.settings, 'utf8');
  RB.narrowWidenedMatchers(C.home, target, () => {});
  assert.strictEqual(fs.readFileSync(C.settings, 'utf8'), same, 'el mismo filtro, en otro orden: queda');
  // sin poder leer la lista de destino, la configuración queda como estaba
  fs.writeFileSync(C.settings, JSON.stringify(settingsBefore));
  const before = fs.readFileSync(C.settings, 'utf8');
  fs.writeFileSync(path.join(target, 'scripts', 'setup', 'hooks-list.json'), '{ rota');
  RB.narrowWidenedMatchers(C.home, target, () => {});
  assert.strictEqual(fs.readFileSync(C.settings, 'utf8'), before, 'lista ilegible: no cambia nada');
  RB.narrowWidenedMatchers(C.home, path.join(C.base, 'no-existe'), () => {});
  assert.strictEqual(fs.readFileSync(C.settings, 'utf8'), before, 'sin árbol de destino: no cambia nada');
});

// La vuelta atrás de una versión bajada (release.js) a una versión sin pre-bash.js: si la entrada única queda, cada
// comando de consola llama a un archivo que no está, y la salud de la vuelta sale roja. En Windows el aplicador de antes
// no la reconoce y la deja; acá el aplicador es de juguete y no toca nada, así que la entrada sólo se va si la saca la vuelta.
test('T15 PreBash_ReleaseRollback_DropsEntryBeforeOldApplier @story-10.27 @ac-15', { skip: EN_WINDOWS ? 'en Windows la vuelta usa enlaces; la mide el ensayo de la máquina virtual' : false }, (t) => {
  const TH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const REL = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'release.js'));
  const RB = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'rollback.js'));
  const run = (withPreBash) => {
    const C = casa(t);
    aplicar(C);
    assert.ok(antes(leer(C)).some((x) => ah.isPreBashCmd(x.command)), 'la versión de hoy escribe la entrada única');
    const ctx = { home: C.home, env: { TYCON_HOME: path.join(C.home, TH.OWN_DIR_NAME) }, platform: process.platform, opts: {} };
    const own = TH.ownPathsOf(ctx);
    const tree = (dir, version, preBash) => {
      fs.mkdirSync(path.join(dir, 'scripts', 'hooks'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.tycon-release.json'), JSON.stringify({ version, commit: 'a'.repeat(40), files: [] }));
      if (preBash) fs.writeFileSync(path.join(dir, 'scripts', 'hooks', 'pre-bash.js'), '');
    };
    tree(own.harness, '2026.12.26.5', true);
    tree(own.previous, '2026.12.08.40', withPreBash);
    const state = { version: { number: '2026.12.26.5' }, sources: [{ kind: 'release', name: 'harness', version: '2026.12.26.5', commit: 'a'.repeat(40) }], tree: own.harness, managed: [] };
    const hasEntry = () => antes(leer(C)).some((x) => ah.isPreBashCmd(x.command));
    let atApplier = null;
    const fakeHarness = {
      preloadRecovery: () => ({ rollback: RB }), takeSnapshot: () => null, finishSnapshot: () => {},
      runApplier: () => { atApplier = hasEntry(); return { ok: true, report: [], shared: [], out: '' }; }, applierReportEnv: () => ({}),
      recordPieces: () => {}, runHealth: () => ({ ok: true, failures: [] }),
    };
    const said = [];
    const out = REL.rollback(ctx, state, fakeHarness, { log: (l) => said.push(l) });
    assert.strictEqual(out.ok, true, out.lines.join(' | '));
    return { left: hasEntry(), atApplier, said: said.join('\n') };
  };
  const old = run(false);
  assert.strictEqual(old.left, false, 'la vuelta a una versión sin pre-bash.js deja la entrada única registrada');
  assert.strictEqual(old.atApplier, false, 'el aplicador de la versión que vuelve ve todavía la entrada única');
  assert.match(old.said, /saqué la entrada única/);
  assert.strictEqual(run(true).left, true, 'una versión que trae pre-bash.js conserva la entrada');
  // La vuelta sola por una salud roja (fail() en update) no la llama: vuelve a la versión que la corre, y una versión con
  // esta vuelta trae pre-bash.js.
});

// ── T16 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T16 Health_GroupRecognized_MissingOrLooseWarned @story-10.27 @ac-16', (t) => {
  const M = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'managed.js'));
  const C = casa(t);
  aplicar(C);
  const sano = leer(C);
  const gate = { event: 'PreToolUse', relpath: 'tycon-pipeline/scripts/on-bash-write-gate.js', matcher: 'Bash|PowerShell|Monitor' };
  // con el grupo completo: cada freno registrado, con su matcher, y ninguno dos veces
  assert.deepStrictEqual(M.controlState(gate, sano), { ok: true, why: null });
  assert.deepStrictEqual(M.preBashDoubles(sano), []);
  // le falta un freno: no está registrado, con su nombre
  const falta = JSON.parse(JSON.stringify(sano));
  for (const b of falta.hooks.PreToolUse) for (const h of b.hooks) h.command = h.command.replace(/\s+--member\s+"[^"]*on-bash-write-gate\.js"\s+"[^"]*"/, '');
  assert.strictEqual(M.controlState(gate, falta).ok, false, 'el freno que falta no cuenta como registrado');
  // un freno del grupo además suelto: el aviso lo nombra
  const doble = JSON.parse(JSON.stringify(sano));
  const grupo = antes(sano).find((x) => ah.isPreBashCmd(x.command));
  const suelto = `node "${grupo.command.match(/--member\s+"([^"]*on-bash-write-gate\.js)"/)[1]}"`;
  doble.hooks.PreToolUse.push({ matcher: 'Bash', hooks: [{ type: 'command', command: suelto }] });
  assert.deepStrictEqual(M.preBashDoubles(doble), ['on-bash-write-gate.js']);
  // el control de salud lo dice
  fs.writeFileSync(C.settings, `${JSON.stringify(doble, null, 2)}\n`);
  const c = M.expectedControls({ platform: process.platform, tree: ROOT, home: C.home, env: fakeHomeEnv(C.home), profile: 'full' });
  assert.ok(c.problems.some((p) => /on-bash-write-gate\.js está en la entrada única/.test(p)), c.problems.join('\n'));
});

// ── T26 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T26 PreBash_Readers_SeeTheEntry @story-10.27 @ac-15 @ac-16', (t) => {
  const C = casa(t);
  const piezas = path.join(C.base, 'piezas.tsv');
  aplicar(C, { env: { TYCON_REPORT_PIECES: piezas } });
  const s = leer(C);
  const G = antes(s).find((x) => ah.isPreBashCmd(x.command)).command;
  const fwd = (p) => p.replace(/\\/g, '/');
  // el reporte de Windows nombra a la entrada por su guion, no por su último freno
  assert.strictEqual(require(path.join(ROOT, 'scripts', 'ci', 'windows-pr.js')).hookName(G), 'pre-bash.js');
  // la comparación de dos settings.json, lo mismo
  const pe = require(path.join(ROOT, 'scripts', 'tests', 'lib', 'settings-hooks-diff.js')).harnessHooks(s);
  const nombres = Object.values(pe.hooks).filter((h) => h.event === 'PreToolUse' && h.command === G).map((h) => h.name);
  assert.deepStrictEqual(nombres, ['hooks/pre-bash.js']);
  // el doctor cuenta la entrada entre los ganchos del arnés
  const HN = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'harness-node.js'));
  const soloGrupo = path.join(C.base, 'solo-grupo.json');
  fs.writeFileSync(soloGrupo, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell|Monitor', hooks: [{ type: 'command', command: G }] }] } }));
  assert.strictEqual(HN.countHooks(soloGrupo, null, HN.listedHookPaths(ROOT)).total, 1, 'la entrada cuenta como un gancho del arnés');
  // los repetidos: otro gancho con el lanzador delante, en el mismo evento y matcher, no es la misma entrada
  const R = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'report.js'));
  const hooks = path.join(ROOT, 'scripts', 'hooks');
  const otro = `bash "${fwd(path.join(hooks, 'node-missing-launcher.sh'))}" node "${fwd(path.join(hooks, 'prod-access-guard.js'))}"`;
  const conOtro = { hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell|Monitor', hooks: [{ type: 'command', command: G }, { type: 'command', command: otro }] }] } };
  if (/node-missing-launcher\.sh/.test(G)) assert.deepStrictEqual(R.repeatedHooks(conOtro, [ROOT]), [], 'dos ganchos con el mismo lanzador no son repetidos');
  // desinstalar saca la entrada entera; con texto agregado detrás, es de la persona y queda
  const RM = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'remove.js'));
  // las raíces, con `/`: quien desinstala se las pasa así también en Windows (hookRoots)
  const raices = [fwd(ROOT)];
  assert.ok(RM.isHarnessCommand(G, '@tcg:pre-bash.js', raices, C.home), 'la entrada con sus frenos es del arnés');
  assert.ok(!RM.isHarnessCommand(`${G} # mío`, '@tcg:pre-bash.js', raices, C.home), 'con texto agregado, no');
  assert.ok(!RM.isHarnessCommand(`node "${fwd(path.join(hooks, 'session-cap-guard.js'))}" --member "x" "Bash"`, '@tcg:session-cap-guard.js', raices, C.home), 'los pares de frenos sólo detrás de pre-bash.js');
  // el informe de piezas nombra la entrada y, aparte, cada freno que lleva: el estado del arnés los ve como antes
  const hookIds = fs.readFileSync(piezas, 'utf8').split('\n').filter((l) => l.startsWith('hook\t')).map((l) => l.split('\t')[2]);
  const enLaEntrada = [...G.matchAll(/--member\s+"([^"]*)"/g)].map((m) => path.basename(m[1]));
  // la entrada no es una pieza más (no suma a la cuenta de los controles): el informe trae sus frenos
  assert.ok(!hookIds.includes('PreToolUse:@tcg:pre-bash.js'), hookIds.join('\n'));
  for (const f of enLaEntrada) assert.ok(hookIds.some((id) => id.startsWith('PreToolUse:') && id.endsWith(`/${f}`) || id === `PreToolUse:@tcg:${f}`), `el informe nombra ${f}`);
  assert.strictEqual(new Set(hookIds).size, hookIds.length, 'sin repetidos');
  const M = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'managed.js'));
  const pieces = hookIds.map((id) => ({ kind: 'hook', where: C.settings, id }));
  assert.deepStrictEqual(pieces.filter((p) => !M.present(p)).map((p) => p.id), [], 'cada freno de la entrada cuenta como presente');
  // desinstalar con las piezas del informe saca cada freno de la entrada, y la entrada se va con el último (en los dos
  // órdenes): ninguno queda como «ya no estaba» ni como «lo cambiaste»
  const opts = { home: C.home, env: fakeHomeEnv(C.home), tree: ROOT };
  const grupo = (r) => r.filter((p) => p.id.startsWith('PreToolUse:') && (/pre-bash\.js$/.test(p.id) || enLaEntrada.some((f) => p.id.endsWith(`/${f}`) || p.id.endsWith(`:${f}`))));
  const alReves = RM.removePieces(pieces.slice().reverse(), Object.assign({ dryRun: true }, opts));
  assert.deepStrictEqual([grupo(alReves.absent).length, alReves.review.length], [0, 0], JSON.stringify({ absent: alReves.absent, review: alReves.review }));
  // sacar un solo freno deja la entrada con los demás
  const uno = grupo(pieces)[0];
  const solo = RM.removePieces([uno], opts);
  assert.deepStrictEqual(solo.removed.map((p) => p.id), [uno.id], JSON.stringify(solo));
  const sigue = antes(leer(C)).filter((x) => /pre-bash\.js"/.test(x.command));
  assert.strictEqual(sigue.length, 1, 'la entrada sigue');
  const restantes = [...sigue[0].command.matchAll(/--member\s+"([^"]*)"/g)].map((m) => path.basename(m[1]));
  assert.strictEqual(restantes.length, enLaEntrada.length - 1, restantes.join(', '));
  assert.ok(!restantes.includes(uno.id.split(/[:/]/).pop()), `${uno.id} ya no está en la entrada`);
  const res = RM.removePieces(pieces.filter((p) => p !== uno), opts);
  assert.deepStrictEqual([grupo(res.absent).length, res.review.length], [0, 0], JSON.stringify({ absent: res.absent, review: res.review }));
  assert.strictEqual(grupo(res.removed).length, enLaEntrada.length - 1, JSON.stringify(res.removed));
  assert.deepStrictEqual(antes(leer(C)).filter((x) => /pre-bash\.js"/.test(x.command)).map((x) => x.command), [], 'no queda la entrada');
  // mudar la casa: la entrada del árbol viejo se apunta al nuevo, aunque otro gancho del árbol nuevo lleve el mismo lanzador
  const viejo = path.join(C.base, 'viejo');
  const nuevo = path.join(C.base, 'nuevo');
  for (const d of [viejo, nuevo]) {
    fs.mkdirSync(path.join(d, 'scripts', 'hooks'), { recursive: true });
    for (const f of ['pre-bash.js', 'node-missing-launcher.sh', 'a.js', 'b.js']) fs.writeFileSync(path.join(d, 'scripts', 'hooks', f), '');
  }
  const h = (d, f) => fwd(path.join(d, 'scripts', 'hooks', f));
  const enViejo = `bash "${h(viejo, 'node-missing-launcher.sh')}" node "${h(viejo, 'pre-bash.js')}" --member "${h(viejo, 'a.js')}" "Bash"`;
  const sueltoNuevo = `bash "${h(nuevo, 'node-missing-launcher.sh')}" node "${h(nuevo, 'b.js')}"`;
  const mudanza = path.join(C.base, 'mudanza.json');
  fs.writeFileSync(mudanza, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: enViejo }, { type: 'command', command: sueltoNuevo }] }] } }));
  const MH = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'move-home.js'));
  const m = MH.dropOldHooks(mudanza, fs.realpathSync(viejo), { newTree: nuevo });
  assert.strictEqual(m.repointed, 1, `la entrada se apunta al árbol nuevo: ${JSON.stringify(m)}`);
  const quedan = JSON.parse(fs.readFileSync(mudanza, 'utf8')).hooks.PreToolUse[0].hooks.map((x) => x.command);
  assert.ok(quedan.some((c) => c.includes(h(nuevo, 'pre-bash.js')) && c.includes(h(nuevo, 'a.js'))), quedan.join('\n'));
});

// ── T17 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T17 PreBash_ProductionAndMemoryUntouched @story-10.27 @ac-17', (t) => {
  const C = casa(t);
  // el freno de producción vive en la configuración administrada, que el instalador no toca; el de memoria, suelto
  const administrada = path.join(C.base, 'managed-settings.json');
  const prod = `${JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: `node "${path.join(ROOT, 'scripts', 'hooks', 'prod-access-guard.js')}"` }] }] } }, null, 2)}\n`;
  fs.writeFileSync(administrada, prod);
  const memoria = { matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command: `bash "${path.join(ROOT, 'scripts', 'hooks', 'engram-pre-commit.sh')}"` }] };
  fs.writeFileSync(C.settings, `${JSON.stringify({ hooks: { PreToolUse: [memoria] } }, null, 2)}\n`);
  aplicar(C, { env: { TYCON_ENGRAM_HOOK: '1' } });
  assert.strictEqual(fs.readFileSync(administrada, 'utf8'), prod, 'la configuración administrada, igual byte a byte');
  const s = leer(C);
  const grupo = antes(s).find((x) => ah.isPreBashCmd(x.command));
  assert.ok(grupo, 'la entrada del grupo está');
  assert.doesNotMatch(grupo.command, /engram-pre-commit|prod-access-guard/, 'ninguno de los dos entra al grupo');
  assert.ok(antes(s).some((x) => x.command === memoria.hooks[0].command && x.matcher === memoria.matcher), 'la entrada de memoria, igual');
  // ninguno de los dos tiene el campo del grupo en la lista
  const list = JSON.parse(fs.readFileSync(LIST, 'utf8'));
  assert.ok(!list.hooks.some((h) => h.group && /engram-pre-commit|prod-access-guard/.test(h.spec)));
});

// ── Lo que encontró el pase adversarial ─────────────────────────────────────────────────────────────────────────────
// 🔴 Falla con: que, si uno sale 2, se pierda el motivo de otro que negó en JSON con salida 0 (como
// background-question-guard.js), o el motivo de uno que pidió parar.
test('T5 PreBash_Block_KeepsJsonDenyReason @story-10.27 @ac-5', (t) => {
  const L = lab(t);
  const sale2 = L.toy('sale-dos.js', "process.stderr.write('MOTIVO-SALIDA-DOS\\n'); process.exit(2);");
  const niega = L.toy('niega-json.js', "process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'MOTIVO-JSON' } }));");
  const para = L.toy('para.js', "process.stdout.write(JSON.stringify({ continue: false, stopReason: 'MOTIVO-PARAR' }));");
  const text = blockText(launch(L, [[sale2, 'Bash'], [niega, 'Bash'], [para, 'Bash']], ev('Bash')));
  assert.ok(text, 'frena');
  for (const m of ['MOTIVO-SALIDA-DOS', 'MOTIVO-JSON', 'MOTIVO-PARAR']) assert.ok(text.includes(m), `${m} en: ${text}`);
});

// 🔴 Falla con: que la salida de un freno con letras de varios bytes llegue rota cuando pasa de un pedazo de la tubería
// (unos 64 KB): el camino de los dos frenos en bash y el de respaldo.
test('T5 PreBash_LongOutput_AccentsIntact @story-10.27 @ac-5', async (t) => {
  const L = lab(t);
  const group = require(GROUP);
  // el juguete escribe entero antes de salir (con process.stderr.write y salir en el acto, la tubería se corta sola)
  const eco = L.toy('eco.js', "const b = Buffer.from(ev); for (let i = 0; i < b.length;) { try { i += fs.writeSync(2, b, i); } catch (e) { if (e.code !== 'EAGAIN') throw e; } } process.exit(2);");
  for (let k = 0; k < 6; k++) {
    const input = 'a'.repeat(k) + 'ñandú 中文 😀 €'.repeat(5000);
    const r = await group.runApart({ file: eco }, input, { env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home), MARKS: L.marks }, cwd: L.base, ms: 30000 });
    assert.strictEqual(r.code, 2);
    assert.ok(r.stderr === input, `corrimiento ${k}: ${r.stderr.length} letras contra ${input.length}`);
  }
});

// 🔴 Falla con: que un freno con reloj propio, que en su hilo no lo arranca, quede cortado por el plazo del grupo
// antes de que su reloj decida (y el comando pase), o que un hilo trabado en una llamada que no vuelve trabe al grupo.
test('T13 PreBash_OwnClock_DecidesApart_HungThreadDoesNotHold @story-10.27 @ac-13', async (t) => {
  const L = lab(t);
  const group = require(GROUP);
  const conReloj = L.toy('con-reloj.js', "if (!require('worker_threads').isMainThread) setInterval(() => {}, 1000); else setTimeout(() => { process.stderr.write('DECIDIO-SU-RELOJ\\n'); process.exit(2); }, 1500);");
  const policy = new Map([['con-reloj.js', { ms: 1000, frenaAlVencer: false, reloj: true }]]);
  const stateDir = path.join(L.home, 'estado');
  const env = { PATH: process.env.PATH, ...fakeHomeEnv(L.home), MARKS: L.marks };
  const [r] = await group.run({ input: ev('Bash'), members: [{ file: conReloj, matcher: 'Bash' }], dir: path.join(L.base, 'e1'), stateDir, env, policy, relojMs: 7000 });
  assert.strictEqual(r.code, 2, JSON.stringify(r));
  assert.match(r.stderr, /DECIDIO-SU-RELOJ/);
  assert.strictEqual(r.how, 'aparte');
  // sin reloj propio, el plazo de aparte es el mismo de su hilo: vence y pasa con aviso, como un gancho vencido
  const sinReloj = await group.run({ input: ev('Bash'), members: [{ file: conReloj, matcher: 'Bash' }], dir: path.join(L.base, 'e2'), stateDir, env, policy: new Map([['con-reloj.js', { ms: 1000, frenaAlVencer: false, reloj: false }]]), relojMs: 10000 });
  assert.ok(sinReloj[0].timedOut, JSON.stringify(sinReloj[0]));
  // un hilo trabado en una llamada que no vuelve: el grupo contesta al vencer, sin esperarlo
  const trabado = L.toy('trabado.js', "if (!require('worker_threads').isMainThread) require('child_process').execFileSync('sleep', ['6']); else process.exit(0);");
  // stable-data: el reloj sólo mide cuánto tardó el grupo con un hilo trabado, no una fecha
  const t0 = Date.now();
  const [tr] = await group.run({ input: ev('Bash'), members: [{ file: trabado, matcher: 'Bash' }], dir: path.join(L.base, 'e3'), stateDir, env, policy: new Map([['trabado.js', { ms: 1000, frenaAlVencer: false, reloj: false }]]), relojMs: 10000 });
  assert.ok(Date.now() - t0 < 5000, `no esperó al hilo trabado: ${Date.now() - t0} ms`);
  assert.strictEqual(tr.code, 0, JSON.stringify(tr));
  assert.strictEqual(tr.how, 'aparte');
});

// 🔴 Falla con: un freno que frena al vencer su propio reloj y que, cortado por el grupo, deja pasar el comando sin mirarlo
// (T-1696: con carga 140 el freno de escrituras anotó FRENÓ, tardó 8 s en salir, el grupo lo cortó y el comando corrió).
// La tabla es la de verdad; los frenos, de juguete con su nombre.
const FRENAN_AL_VENCER = ['on-bash-write-gate.js', 'on-pre-commit.js', 'pr-auto-complete-guard.js',
  'session-cap-guard.js', 'background-question-guard.js'];
const textoDe = (r) => blockText({ code: r.code, stdout: r.stdout, stderr: r.stderr });
for (const [caso, cuerpo] of [
  ['Colgado', 'setInterval(() => {}, 1000);'],
  // se cae en su hilo, y aparte escribe que frena pero no alcanza a salir
  ['ContestaTardeAparte', "if (require('worker_threads').threadId !== 0) throw new Error('en su hilo no'); process.stderr.write('FRENO-TARDE\\n'); setTimeout(() => process.exit(2), 20000);"],
]) {
  test(`T28 PreBash_CortadoPorElGrupo_${caso}_Frena @fix-T-1696`, async (t) => {
    const L = lab(t);
    const group = require(GROUP);
    const { combine } = require(LAUNCHER);
    const stateDir = path.join(L.home, 'estado');
    // de a cuatro, cada uno en su hilo
    for (let i = 0; i < FRENAN_AL_VENCER.length; i += 4) {
      const members = FRENAN_AL_VENCER.slice(i, i + 4).map((n) => ({ file: L.toy(n, cuerpo), matcher: 'Bash' }));
      const results = await group.run({ input: ev('Bash', 'touch x'), members, dir: path.join(L.base, `e${i}`), stateDir, env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home), MARKS: L.marks }, plazoMs: 600, relojMs: 1500 });
      for (const r of results) {
        const nombre = path.basename(r.file);
        assert.deepStrictEqual([r.timedOut, r.how], [true, caso === 'Colgado' ? 'grupo' : 'aparte'], `${nombre}: lo cortó el grupo`);
        const texto = textoDe(combine([r], { platform: process.platform }));
        assert.ok(texto, `${nombre}: cortado por tiempo, frena`);
        assert.ok(texto.includes(`${nombre} no decidió a tiempo`), 'dice cuál');
        assert.match(texto, /por tiempo, no por lo que hace el comando/, 'dice que fue por tiempo');
        assert.match(texto, /Repetí el comando/, 'dice qué hacer');
      }
    }
    const vistos = renglones(fs.readFileSync(path.join(stateDir, 'hook-errors.log'), 'utf8')).map(clasificar).filter(Boolean);
    for (const n of FRENAN_AL_VENCER) assert.ok(vistos.some((v) => v.control === n.replace(/\.js$/, '') && v.frena === true), `${n}: anotado como FRENÓ POR FALLA`);
  });
}

// 🔴 Falla con: correr otra vez, entero, al freno con reloj propio que venció en su hilo. La persona espera 60 s y hasta 50
// más, y casi siempre la segunda vuelta también vence (medido en una máquina: 41 de 52).
test('T28 PreBash_VenceEnSuHilo_FrenaAhi_NoCorreOtraVez @fix-T-2140', async (t) => {
  const L = lab(t);
  const group = require(GROUP);
  const { combine } = require(LAUNCHER);
  // aparte dejaría pasar: si corriera otra vez, el comando pasaría
  const lento = L.toy('on-bash-write-gate.js', "if (require('worker_threads').threadId !== 0) setInterval(() => {}, 1000); else process.exit(0);");
  const stateDir = path.join(L.home, 'estado');
  const correr = (dir, extra) => group.run({ input: ev('Bash', 'touch x'), members: [{ file: lento, matcher: 'Bash' }], dir: path.join(L.base, dir), stateDir, env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home), MARKS: L.marks }, ...extra });
  const [r] = await correr('e1', { plazoMs: 600, relojMs: 1500 });
  assert.deepStrictEqual([r.code, r.timedOut, r.how], [null, true, 'grupo'], JSON.stringify(r));
  assert.deepStrictEqual(marksOf(L), ['on-bash-write-gate.js'], 'corrió una sola vez');
  assert.match(String(textoDe(combine([r], { platform: process.platform }))), /no decidió a tiempo: el comando no corrió/);
  // su única vuelta llega al tope de los relojes: la variable de un freno lo puede alargar más que su plazo de la tabla
  assert.match(fs.readFileSync(path.join(stateDir, 'hook-errors.log'), 'utf8'), /on-bash-write-gate\.js FRENÓ POR FALLA: .*no decidió en 2 s y frena, como al vencer su reloj/);
  // el que se cae en su hilo no venció: corre aparte y vale lo que decide ahí, como antes
  const seCae = L.toy('session-cap-guard.js', "if (require('worker_threads').threadId !== 0) throw new Error('en su hilo no'); process.exit(0);");
  const [c] = await group.run({ input: ev('Bash', 'touch x'), members: [{ file: seCae, matcher: 'Bash' }], dir: path.join(L.base, 'e2'), stateDir, env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home), MARKS: L.marks } });
  assert.deepStrictEqual([c.code, c.how], [0, 'aparte'], JSON.stringify(c));
});

// El cartel del vencido le pide a quien corre el comando que lo repita una vez. Si el mismo comando vuelve a vencer, dice
// otra cosa: que la máquina está cargada y que no lo repita.
// 🔴 mutación: no anotar el vencido → la segunda vez pide repetir otra vez, y la sesión queda en círculo.
test('T29 PreBash_Vencido_PrimeroPideRepetir_ALaSegundaDiceQueNo @fix-T-2140', (t) => {
  const L = lab(t);
  const { responder } = require(LAUNCHER);
  const vencido = { file: '/h/on-bash-write-gate.js', code: null, timedOut: true, frenaAlVencer: true, stdout: '', stderr: '' };
  // stable-data: la hora se le pasa a cada pedido
  const T0 = Date.parse('2026-12-28T12:00:00.000Z');
  const cartel = (command, now, o = {}) => textoDe(responder([{ ...vencido, ...o.r }], { input: ev('Bash', command), env: {}, platform: process.platform, home: o.home || L.home, now }));
  const repetir = /tardé de más, el freno on-bash-write-gate\.js no decidió a tiempo: el comando no corrió\. Fue por tiempo, no por lo que hace el comando\. Repetí el comando vos, tal cual y una sola vez\.$/;
  const noRepetir = /otra vez tardé de más, el freno on-bash-write-gate\.js no decidió a tiempo: el comando no corrió\. La máquina está muy cargada: no lo repitas ahora\. Seguí con algo que no use la consola, o esperá a que terminen las pruebas y las otras sesiones\. Si lo necesitás ya, decíselo a la persona\.$/;
  const primero = String(cartel('git status', T0)).trim();
  assert.match(primero, repetir);
  assert.strictEqual(primero.split('\n').length, 1, 'en un renglón');
  // dos agentes de la misma sesión con el mismo comando a la vez: ninguno lo repitió todavía
  assert.match(String(cartel('git status', T0 + 5000)).trim(), repetir);
  assert.match(String(cartel('git status', T0 + 90000)).trim(), noRepetir);
  // la misma vez contestada de nuevo (en Windows, el padre de un grupo que se cortó al salir) dice lo mismo
  assert.match(String(cartel('git status', T0 + 90050)).trim(), noRepetir);
  assert.match(String(cartel('git status', T0 + 180000)).trim(), noRepetir, 'y la tercera también');
  // otro comando es otra cuenta, y media hora después el mismo empieza de nuevo
  assert.match(String(cartel('git log', T0 + 180000)).trim(), repetir);
  assert.match(String(cartel('git status', T0 + 180000 + 29 * 60000)).trim(), noRepetir);
  assert.match(String(cartel('git status', T0 + 180000 + 60 * 60000)).trim(), repetir);
  // el que vence y pasa no lleva cartel de repetir ni cuenta
  assert.strictEqual(cartel('otro', T0, { r: { frenaAlVencer: false } }), null);
  assert.match(String(cartel('otro', T0 + 90000)).trim(), repetir);
  // sin dónde anotarlo, frena igual y pide repetir una sola vez
  const sinCarpeta = path.join(L.base, 'casa-archivo');
  fs.writeFileSync(sinCarpeta, '');
  for (const now of [T0, T0 + 90000]) assert.match(String(cartel('git status', now, { home: sinCarpeta })).trim(), repetir);
});

/**
 * La entrada de verdad con un freno, y los plazos del grupo acortados por una precarga. La salida es la que recibe la
 * herramienta: un proceso que no sale se corta a los 25 s. `stuck`: los hilos vencidos cuentan como que no terminaron.
 */
function launchShort(L, file, plazoMs, { stuck = false } = {}) {
  const corto = path.join(L.base, 'plazos-cortos.js');
  fs.writeFileSync(corto, `const M = require('module');
const cargar = M._load;
M._load = function (p, ...r) {
  const m = cargar.call(this, p, ...r);
  if (!/pre-bash-group\\.js$/.test(String(p)) || m.corto) return m;
  const run = m.run;
  return Object.assign(m, { corto: true, run: (o) => run({ ...o, plazoMs: ${plazoMs}, relojMs: ${plazoMs} })${stuck ? ', lateThreadsEnded: async () => false' : ''} });
};
`);
  // stable-data: el reloj sólo mide cuánto tardó en salir
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [LAUNCHER, ...argsOf([[file, 'Bash']])], { input: ev('Bash', 'touch x'), cwd: L.base, encoding: 'utf8', timeout: 25000, killSignal: 'SIGKILL', windowsHide: true,
    env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home), MARKS: L.marks, NODE_OPTIONS: `--require "${corto.split(path.sep).join('/')}"` } });
  const ms = Date.now() - t0;
  assert.ok(!r.error && ms < 20000, `el gancho no salió: ${ms} ms (${r.error ? r.error.code : r.status})`);
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}
const NEGATIVA_ENTERA = /on-bash-write-gate\.js no decidió a tiempo: el comando no corrió\..* una sola vez\.$/;

// Un freno que espera un programa que no termina nunca vence y el grupo contesta, pero el proceso no puede salir mientras
// su hilo siga en esa llamada: a los 600 s la herramienta corta el gancho y el comando corre sin mirar.
// 🔴 mutación: sin el tope de lo que lanza el hilo (pre-bash-member.js) → el programa queda vivo.
for (const [caso, nombre] of [['Frena', 'on-bash-write-gate.js'], ['Pasa', 'freno-sin-reloj.js']]) {
  test(`T31 PreBash_ProgramaQueNoTermina_${caso}_ElGanchoSaleIgual @fix-T-2441`, (t) => {
    const L = lab(t);
    const pids = path.join(L.base, 'pids');
    const lanzados = () => (fs.existsSync(pids) ? fs.readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number) : []);
    t.after(() => { for (const p of lanzados()) try { process.kill(p, 'SIGKILL'); } catch { /* ya no está */ } });
    // en su hilo lanza el programa y lo espera; aparte (el que al vencer pasa) contesta enseguida
    const colgado = L.toy(nombre, `if (require('worker_threads').threadId === 0) process.exit(0);
require('child_process').spawnSync(process.execPath, ['-e', ${JSON.stringify(`require('fs').appendFileSync(${JSON.stringify(pids)}, process.pid + '\\n'); setInterval(() => {}, 1000)`)}]);
process.stderr.write('SIGUIO-DESPUES-DEL-CORTE\\n'); process.exit(0);`);
    // 8 s: con la máquina cargada, arrancar el programa y anotar su número lleva varios
    const r = launchShort(L, colgado, 8000);
    assert.ok(lanzados().length > 0, `el freno lanzó el programa (sin esto, no hay nada que esperar): ${r.stderr}`);
    if (caso === 'Frena') assert.match(String(blockText(r)).trim(), NEGATIVA_ENTERA, 'la negativa, entera');
    else assert.deepStrictEqual([r.code, blockText(r)], [0, null], `lo que pasaba sigue pasando: ${r.stderr}`);
    assert.doesNotMatch(r.stdout + r.stderr, /SIGUIO-DESPUES-DEL-CORTE/, 'cortado el programa, el hilo no sigue');
    const vivo = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
    assert.deepStrictEqual(lanzados().filter(vivo), [], 'el programa que lanzó el freno no queda vivo');
  });
}

// El tope de lo que un hilo lanza y espera, en sus tres formas: lo que no vence pasa igual, el plazo propio más corto manda,
// y lo cortado por el tope no contesta nada.
// 🔴 mutación: tapar una sola de las tres → «siguió» con las otras dos.
test('T33 CapLaunches_LasTresFormas_RespetanLoSuyoYNoSiguen @fix-T-2441', async (t) => {
  const { Worker } = require('worker_threads');
  // en Windows, cortar un `execSync` corta su cmd.exe y no el programa que ese cmd.exe lanzó: ése se corta por su número,
  // antes de que `lab` borre la carpeta donde lo anotó
  let pids = null;
  t.after(() => { for (const p of fs.existsSync(pids) ? fs.readFileSync(pids, 'utf8').split(' ').filter(Boolean) : []) try { process.kill(Number(p), 'SIGKILL'); } catch { /* ya no está */ } });
  pids = path.join(lab(t).base, 'pids');
  // se para al hilo a los `esperaMs`, o apenas contesta si es lo único que se espera de él (`alContestar`)
  const correr = (deadlineMs, cuerpo, esperaMs, alContestar = false) => new Promise((ok) => {
    const hilo = new Worker(`const { parentPort } = require('worker_threads');
const cp = require('child_process');
require(${JSON.stringify(GROUP)}).capLaunches(Date.now() + ${deadlineMs});
const node = process.execPath;
${cuerpo}`, { eval: true, env: { ...process.env, SURVIVORS: pids } });
    const dijo = [];
    const parar = () => { clearTimeout(reloj); hilo.terminate().then(() => ok(dijo)); };
    const reloj = setTimeout(parar, esperaMs);
    hilo.on('message', (m) => { dijo.push(m); if (alContestar) parar(); });
    hilo.on('error', (e) => dijo.push(`error: ${e.message}`));
  });
  const dormir = "'setInterval(() => {}, 1000)'";
  // Primero y solo. En Windows, un programa que lanza un hilo hereda también las tuberías que otro hilo tenga abiertas en
  // ese instante: el que sobrevive al corte del `execSync` se quedaba con la salida del eco, y este hilo la esperaba hasta
  // su tope de 60 s
  const normal = await correr(60000, `const o = { encoding: 'utf8', input: 'hola', windowsHide: true };
const eco = ['-e', 'process.stdin.pipe(process.stdout)'];
parentPort.postMessage([cp.spawnSync(node, eco, o).stdout, cp.execFileSync(node, eco, o), cp.execSync('echo hola', { encoding: 'utf8', windowsHide: true }).trim(), String(cp.execSync('echo hola')).trim(), cp.spawnSync(node, ['--version'], undefined).status]);`, 9000, true);
  const [propio, ...cortados] = await Promise.all([
    correr(60000, `const r = cp.spawnSync(node, ['-e', ${dormir}], { timeout: 200, windowsHide: true });
let tiro = null; try { cp.execFileSync(node, ['-e', ${dormir}], { timeout: 200, windowsHide: true }); } catch (e) { tiro = e.code; }
parentPort.postMessage([r.error.code, tiro]);`, 9000),
    ...['cp.spawnSync(node, X)', 'cp.execFileSync(node, X)', `cp.execSync(${JSON.stringify(`"${process.execPath}" -e "require('fs').appendFileSync(process.env.SURVIVORS, process.pid + ' '); setInterval(() => {}, 1000)"`)})`].map((llamada) =>
      correr(500, `const X = ['-e', ${dormir}]; parentPort.postMessage('antes'); try { ${llamada}; } catch { /* sigue */ } parentPort.postMessage('siguió');`, 5000)),
  ]);
  assert.deepStrictEqual(normal, [['hola', 'hola', 'hola', 'hola', 0]], 'lo que no vence, igual que sin el tope');
  assert.deepStrictEqual(propio, [['ETIMEDOUT', 'ETIMEDOUT']], 'el plazo propio más corto corta y el freno sigue');
  assert.deepStrictEqual(cortados, [['antes'], ['antes'], ['antes']], 'cortado por el tope, el hilo no sigue');
});

// Una llamada que no vuelve y que no es un programa (acá, abrir una tubería sin nadie del otro lado) no se puede cortar:
// el gancho sale igual, con la negativa entera y su código.
// 🔴 mutación: salir sólo con `process.exit` → espera al hilo para siempre.
test('T32 PreBash_LlamadaQueNoSeCorta_ElGanchoSaleIgual @fix-T-2441', { skip: (EN_WINDOWS || typeof process.execve !== 'function') && 'la tubería con nombre y el reemplazo del proceso son de Unix con un Node que lo trae' }, (t) => {
  const L = lab(t);
  const tuberia = path.join(L.base, 'tuberia');
  assert.strictEqual(spawnSync('mkfifo', [tuberia]).status, 0);
  const trabado = L.toy('on-bash-write-gate.js', `fs.openSync(${JSON.stringify(tuberia)}, 'r'); process.exit(0);`);
  const r = launchShort(L, trabado, 1500);
  assert.strictEqual(r.code, 2, r.stderr);
  assert.match(String(blockText(r)).trim(), NEGATIVA_ENTERA, 'la negativa, entera');
});

// El hilo que no termina, sin esperar a uno de verdad: en cada sistema corre su salida de verdad (en Windows, el proceso
// cortado y el padre que junta lo decidido).
test('T32 PreBash_HiloQueNoTermina_LaNegativaLlegaEntera @fix-T-2441', (t) => {
  const L = lab(t);
  const r = launchShort(L, L.toy('on-bash-write-gate.js', 'setInterval(() => {}, 1000);'), 1500, { stuck: true });
  assert.match(String(blockText(r)).trim(), NEGATIVA_ENTERA);
  assert.deepStrictEqual(marksOf(L), ['on-bash-write-gate.js'], 'el freno no corre otra vez');
});

test('T32 PreBash_Salir_EnWindowsSeCortaSoloYElPadreLeeLoDecidido @fix-T-2441', async (t) => {
  const L = lab(t);
  const { leave, asChild } = require(LAUNCHER);
  const pedidos = [];
  const proc = { pid: 77, kill: (...a) => { pedidos.push(['kill', ...a]); }, execve: () => { pedidos.push(['execve']); }, exit: (c) => { pedidos.push(['exit', c]); } };
  const salir = (ended, platform, con = proc) => leave(2, { groupPath: grupoDeJuguete(L, `hilos-${ended}`, { lateThreadsEnded: async () => ended }), platform, proc: con, home: L.home });
  await salir(true, 'win32');
  assert.deepStrictEqual([pedidos.splice(0), hookErrors(L)], [[['exit', 2]], ''], 'sin hilos trabados sale y no anota nada');
  await salir(false, 'win32');
  assert.deepStrictEqual(pedidos.splice(0), [['kill', 77, 'SIGKILL'], ['exit', 2]]);
  assert.match(hookErrors(L), /pre-bash FRENÓ POR FALLA: un freno vencido sigue trabado en una llamada que no vuelve/, 'queda anotado');
  // un Node que no puede reemplazar el proceso, o un reemplazo que falla: la salida de siempre
  for (const execve of [undefined, () => { throw new Error('no'); }]) await salir(false, 'linux', { ...proc, execve });
  assert.deepStrictEqual(pedidos.splice(0), [['exit', 2], ['exit', 2]]);
  // el padre ve al hijo cortado y junta lo que ya se decidió, sin correr ningún freno otra vez
  const freno = path.join(L.base, 'on-bash-write-gate.js');
  const spawn = (node, args) => {
    const dir = args[args.indexOf('--pre-bash-dir') + 1];
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '0.json'), JSON.stringify({ file: freno, code: null, stdout: '', stderr: '', how: 'grupo', timedOut: true, frenaAlVencer: true }));
    return { status: 1, signal: null, stdout: '', stderr: '' };
  };
  const r = await asChild({ argv: ['node', LAUNCHER, ...argsOf([[freno, 'Bash']])], platform: 'win32', home: L.home, env: {}, cwd: L.base, readInput: () => ev('Bash', 'touch x'), spawn });
  const h = JSON.parse(r.stdout).hookSpecificOutput;
  assert.strictEqual(h.permissionDecision, 'deny');
  assert.match(h.permissionDecisionReason, NEGATIVA_ENTERA);
});

/** La ruta de un grupo de juguete: el de verdad con `cambios`, para el respaldo, que lo carga en este proceso con `require`. */
function grupoDeJuguete(L, nombre, cambios) {
  const archivo = path.join(L.base, `${nombre}.js`);
  fs.writeFileSync(archivo, 'module.exports = {};\n');
  Object.assign(require(archivo), require(GROUP), cambios);
  return archivo;
}

// 🔴 Falla con: el freno de publicación, que al vencer su reloj frena sólo lo que puede publicar, cortado por el grupo
// dejando pasar un `gh pr create`, o frenando un `ls`.
test('T28 PreBash_PublicacionCortada_FrenaSoloEnSuTerreno @fix-T-1696', async (t) => {
  const L = lab(t);
  const group = require(GROUP);
  const { combine, asChild } = require(LAUNCHER);
  const guion = path.join(ROOT, 'scripts', 'hooks', 'public-push-guard.js');
  const correr = async (command, n, how) => {
    const [r] = await group.run({ input: ev('Bash', command), members: [{ file: guion, matcher: 'Bash' }], dir: path.join(L.base, n), stateDir: path.join(L.home, 'estado'), env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home) }, plazoMs: 1, relojMs: 1 });
    // lo que al vencer frena, frena ahí; lo que al vencer pasa corre aparte antes, por si ahí lo frena
    assert.deepStrictEqual([r.timedOut, r.how], [true, how], JSON.stringify(r));
    return combine([r], { platform: process.platform });
  };
  assert.match(String(textoDe(await correr('gh pr create --title t --body b', 'p1', 'grupo'))), /no decidió a tiempo/);
  const fuera = await correr('ls -la', 'p2', 'aparte');
  assert.strictEqual(textoDe(fuera), null, 'lo que no publica pasa');
  assert.match(JSON.parse(fuera.stdout).systemMessage, /no decidió a tiempo y pasa/, 'y lo dice');
  // con un texto muy largo no se pregunta por el terreno (tardaría más que el plazo): frena
  assert.match(String(textoDe(await correr(`echo ${'a '.repeat(20000)}`, 'p3', 'grupo'))), /no decidió a tiempo/);
  // aparte, sin el grupo, la misma regla
  const vence = grupoDeJuguete(L, 'vence', { runApart: async () => ({ code: null, stdout: '', stderr: '', timedOut: true }) });
  const aparte = (command) => asChild({ argv: ['node', LAUNCHER, ...argsOf([[guion, 'Bash']])], platform: 'win32', home: L.home, env: {}, cwd: L.base, readInput: () => ev('Bash', command), groupPath: vence, spawn: () => ({ status: 1, signal: null }) });
  assert.match((await aparte('git push origin x')).stdout, /"permissionDecision":"deny"/);
  assert.doesNotMatch((await aparte('ls')).stdout, /"deny"/);
  // si no se le puede preguntar por su terreno, frena
  assert.strictEqual(group.frenaVencido({ frenaAlVencer: 'en-su-terreno' }, { file: path.join(L.base, 'no-esta.js') }, ev('Bash', 'ls')), true);
});

// 🔴 Falla con: el respaldo sin tabla que deja pasar al vencido, o que corta a un freno con reloj propio antes de los 60 s.
test('T28 PreBash_Respaldo_SinTablaFrenaYDaElPlazoDeLosRelojes @fix-T-1696', async (t) => {
  const L = lab(t);
  const { asChild } = require(LAUNCHER);
  const guion = path.join(ROOT, 'scripts', 'hooks', 'pr-auto-complete-guard.js');
  let visto = null;
  const aparte = async (nombre, tabla, timedOut = true) => {
    visto = null;
    const grupo = grupoDeJuguete(L, nombre, { plazos: () => tabla, runApart: async (m, e, o) => { visto = o.ms; return { code: null, stdout: '', stderr: '', timedOut }; } });
    return (await asChild({ argv: ['node', LAUNCHER, ...argsOf([[guion, 'Bash']])], platform: 'win32', home: L.home, env: {}, cwd: L.base, readInput: () => ev('Bash', 'ls'), groupPath: grupo, spawn: () => ({ status: 1, signal: null }) })).stdout;
  };
  assert.match(await aparte('sin-tabla', null), /"permissionDecision":"deny"/);
  assert.strictEqual(visto, 60000, 'con el plazo de la herramienta, ella lo cortaría antes');
  // el que muere por una señal pasa y se dice, como en el grupo
  assert.doesNotMatch(await aparte('sin-tabla-muere', null, false), /"deny"/);
  assert.match(await aparte('reloj-corto', new Map([['pr-auto-complete-guard.js', { ms: 15000, reloj: true, frenaAlVencer: true, frenaAlMorir: false }]])), /"permissionDecision":"deny"/);
  assert.strictEqual(visto, 60000);
});

// 🔴 Falla con: la tabla de los frenos rota o ausente leída como «ninguno frena al vencer»: el freno cortado dejaba pasar callado.
test('T28 PreBash_TablaIlegible_ElVencidoFrena @fix-T-1696', async (t) => {
  const L = lab(t);
  const group = require(GROUP);
  const { combine } = require(LAUNCHER);
  const colgado = L.toy('on-bash-write-gate.js', 'setInterval(() => {}, 1000);');
  const rota = path.join(L.base, 'rota.json');
  fs.writeFileSync(rota, '{');
  const vacia = path.join(L.base, 'vacia.json');
  fs.writeFileSync(vacia, '{"frenos":[]}');
  for (const [n, policyFile] of [['rota', rota], ['vacia', vacia], ['falta', path.join(L.base, 'no-esta.json')]]) {
    assert.strictEqual(group.plazos(policyFile), null, n);
    const stateDir = path.join(L.home, `estado-${n}`);
    const [r] = await group.run({ input: ev('Bash', 'touch x'), members: [{ file: colgado, matcher: 'Bash' }], dir: path.join(L.base, `e-${n}`), stateDir, env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home), MARKS: L.marks }, policyFile, plazoMs: 600, relojMs: 600 });
    assert.match(String(textoDe(combine([r], { platform: process.platform }))), /no decidió a tiempo/, n);
    assert.match(fs.readFileSync(path.join(stateDir, 'hook-errors.log'), 'utf8'), /on-bash-write-gate\.js FRENÓ POR FALLA: .* y frena, como al vencer su reloj \(no pude leer la tabla de los frenos/, n);
  }
});

// 🔴 Falla con: que frenar al vencer cambie lo que hace un freno de calidad que se cae (lo mata una señal): eso pasa y se
// dice, como un gancho suelto que no corre.
test('T28 PreBash_MuertoNoEsVencido_ElDeCalidadPasa @fix-T-1696', { skip: EN_WINDOWS ? 'sin señales' : false }, async (t) => {
  const L = lab(t);
  const group = require(GROUP);
  const { combine } = require(LAUNCHER);
  const muere = L.toy('on-pre-commit.js', "if (require('worker_threads').threadId !== 0) throw new Error('en su hilo no'); process.kill(process.pid, 'SIGKILL');");
  const [r] = await group.run({ input: ev('Bash'), members: [{ file: muere, matcher: 'Bash' }], dir: path.join(L.base, 'e'), stateDir: path.join(L.home, 'estado'), env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home), MARKS: L.marks } });
  assert.strictEqual(r.code, null);
  assert.ok(!r.timedOut);
  const c = combine([r], { platform: 'darwin' });
  assert.strictEqual(c.code, 0, c.stderr);
  assert.match(JSON.parse(c.stdout).systemMessage, /no pudo correr/);
});

// 🔴 Falla con: que, sin Node, el lanzador corra un freno en bash para una herramienta que su matcher no nombra, o
// aplique la regla de publicación a una herramienta que no es del freno de publicación.
test('T14 PreBash_NoNode_RespectsEachMatcher @story-10.27 @ac-3 @ac-14', { skip: EN_WINDOWS ? 'el lanzador sin Node no se registra en Windows' : false }, (t) => {
  const L = lab(t);
  const hooks = path.join(ROOT, 'scripts', 'hooks');
  const line = ['/no/existe/node', path.join(hooks, 'pre-bash.js'),
    '--member', path.join(hooks, 'safety-guard-pre.sh'), 'Bash|PowerShell|Monitor',
    '--member', path.join(hooks, 'test-scope-guard-pre.sh'), 'Bash|PowerShell',
    '--member', path.join(hooks, 'public-push-guard.js'), 'Bash|PowerShell'];
  const lanzar = (evento) => spawnSync('bash', [path.join(hooks, 'node-missing-launcher.sh'), ...line], {
    input: JSON.stringify(evento), cwd: L.base, encoding: 'utf8', timeout: 60000, env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home) },
  });
  const de = (tool, command) => ({ session_id: 'prueba', cwd: L.base, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command } });
  assert.strictEqual(lanzar(de('Monitor', 'npm test')).status, 0, 'el de pruebas no es de Monitor');
  assert.strictEqual(lanzar(de('Monitor', 'git push origin x')).status, 0, 'el de publicación no es de Monitor');
  assert.strictEqual(lanzar(de('Monitor', 'rm -rf /')).status, 2, 'el de seguridad sí es de Monitor');
  assert.strictEqual(lanzar(de('Bash', 'npm test')).status, 2, 'con Bash, como antes');
  assert.strictEqual(lanzar(de('Bash', 'git push origin x')).status, 2, 'con Bash, como antes');
  // sin herramienta en el evento, corren todos, como en el grupo
  assert.strictEqual(lanzar({ tool_input: { command: 'npm test' } }).status, 2);
});

// 🔴 Falla con: que en Windows un freno en bash que falta o termina con otra cosa que 0, 1 o 2 deje pasar el comando
// (el lanzador de los .sh en modo freno lo frenaba).
test('T22 PreBash_Windows_ShMember_OddExitBlocks @story-10.27 @ac-9', { skip: EN_WINDOWS ? 'el bash de juguete es /bin/bash' : false }, async (t) => {
  const L = lab(t);
  const group = require(GROUP);
  const correr = (file, n) => group.run({ input: ev('Bash', 'rm -rf /'), members: [{ file, matcher: 'Bash' }], dir: path.join(L.base, `w${n}`), stateDir: path.join(L.home, 'estado'), env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home) }, platform: 'win32', findBash: () => ({ path: 'bash' }) });
  const raro = L.toy('raro.sh', '#!/bin/bash\ncat > /dev/null\nexit 127\n');
  const [r1] = await correr(raro, 1);
  assert.strictEqual(r1.code, 2, JSON.stringify(r1));
  assert.match(r1.stderr, /terminó con el código 127/);
  const [r2] = await correr(path.join(L.base, 'no-esta.sh'), 2);
  assert.strictEqual(r2.code, 2);
  assert.match(r2.stderr, /no está en el disco/);
  const uno = L.toy('uno.sh', '#!/bin/bash\ncat > /dev/null\necho aviso >&2\nexit 1\n');
  const [r3] = await correr(uno, 3);
  assert.strictEqual(r3.code, 1, '1 sigue siendo un aviso');
  // fuera de Windows, como hoy: un código raro no frena
  const [r4] = await group.run({ input: ev('Bash'), members: [{ file: raro, matcher: 'Bash' }], dir: path.join(L.base, 'w4'), stateDir: path.join(L.home, 'estado'), env: { PATH: process.env.PATH, ...fakeHomeEnv(L.home) }, platform: 'darwin' });
  assert.strictEqual(r4.code, 127);
});

// 🔴 Falla con: que el informe de piezas anote un freno que la línea de la entrada no lleva (porque falta en el disco):
// el estado del arnés lo daría por instalado.
test('T26 PreBash_Report_OnlyWrittenMembers @story-10.27 @ac-15 @ac-16', (t) => {
  const C = casa(t);
  const hooksDir = path.join(C.base, 'copia', 'scripts', 'hooks');
  fs.cpSync(path.join(ROOT, 'scripts', 'hooks'), hooksDir, { recursive: true });
  fs.rmSync(path.join(hooksDir, 'session-cap-guard.js'));
  const piezas = path.join(C.base, 'piezas.tsv');
  const r = spawnSync(process.execPath, [APPLY, '--settings', C.settings, '--hooks-dir', hooksDir, '--skills', path.join(ROOT, 'skills'),
    '--list', LIST, '--effects', EFFECTS, '--report-out', path.join(C.base, 'r.txt'), '--json-out', path.join(C.base, 'r.json')], {
    encoding: 'utf8', timeout: 120000, env: { PATH: process.env.PATH, ...fakeHomeEnv(C.home), TYCON_PROFILE: '0', TYCON_NO_NIGHTLY_EXAM: '1', TYCON_REPORT_PIECES: piezas },
  });
  assert.strictEqual(r.status, 0, r.stderr);
  const G = antes(leer(C)).find((x) => ah.isPreBashCmd(x.command)).command;
  assert.ok(!/session-cap-guard\.js/.test(G), 'la línea no lo lleva');
  const ids = fs.readFileSync(piezas, 'utf8').split('\n').filter((l) => l.startsWith('hook\t')).map((l) => l.split('\t')[2]);
  assert.ok(!ids.some((id) => /session-cap-guard/.test(id)), `el informe tampoco: ${ids.join(', ')}`);
  assert.ok(ids.some((id) => /safety-guard-pre\.sh/.test(id)), 'los que sí van, en el informe');
});

/** La línea de la entrada única en settings.json, o null. */
const entradaDe = (C) => { const e = antes(leer(C)).find((x) => ah.isPreBashCmd(x.command)); return e ? e.command : null; };
/** Corre el aplicador de Windows con otra carpeta de frenos (la de un enlace, una versión o una ruta con `$`). */
function aplicarWindows(C, hooksDir, salida = 0) {
  const r = spawnSync(process.execPath, [APPLY, '--settings', C.settings, '--hooks-dir', hooksDir, '--skills', path.join(ROOT, 'skills'), '--platform', 'windows',
    '--list', LIST, '--effects', EFFECTS, '--report-out', path.join(C.base, 'r.txt'), '--json-out', path.join(C.base, 'r.json')], {
    encoding: 'utf8', timeout: 120000, env: { PATH: process.env.PATH, ...fakeHomeEnv(C.home), TYCON_PROFILE: '0', TYCON_NO_NIGHTLY_EXAM: '1' },
  });
  assert.strictEqual(r.status, salida, `el aplicador: ${r.stderr}`);
  return r;
}

test('T27 PreBash_Windows_ByLink_LineUnchanged @story-10.27 @ac-15', { skip: EN_WINDOWS ? 'el enlace de juguete es un symlink' : false }, (t) => {
  const C = casa(t);
  aplicarWindows(C, path.join(ROOT, 'scripts', 'hooks'));
  const antesDelEnlace = fs.readFileSync(C.settings, 'utf8');
  fs.symlinkSync(ROOT, path.join(C.base, 'enlace'));
  aplicarWindows(C, path.join(C.base, 'enlace', 'scripts', 'hooks'));
  assert.strictEqual(fs.readFileSync(C.settings, 'utf8'), antesDelEnlace, 'por el enlace, la línea queda como estaba');
});

test('T27 PreBash_Windows_VersionFolderMembers_Rerooted @story-10.27 @ac-15', (t) => {
  const C = casa(t);
  const viejo = path.join(C.base, 'h', 'versions', '1', 'scripts', 'hooks');
  const nuevo = path.join(C.base, 'h', 'harness', 'scripts', 'hooks');
  for (const d of [viejo, nuevo]) fs.cpSync(path.join(ROOT, 'scripts', 'hooks'), d, { recursive: true });
  aplicarWindows(C, viejo);
  assert.match(entradaDe(C), /\/versions\/1\/scripts\/hooks\/safety-guard-pre\.sh"/, 'la máquina de antes corre los frenos de la versión');
  aplicarWindows(C, nuevo);
  assert.doesNotMatch(entradaDe(C), /\/versions\//, 'ningún freno se queda en la carpeta de la versión de antes');
  assert.match(entradaDe(C), /\/harness\/scripts\/hooks\/safety-guard-pre\.sh"/);
});

test('T27 PreBash_Windows_UnsafeTree_OldEntryOut_NoDoubleRun @story-10.27 @ac-15', (t) => {
  const C = casa(t);
  aplicarWindows(C, path.join(ROOT, 'scripts', 'hooks'));
  assert.ok(entradaDe(C), 'la entrada quedó registrada por la ruta sana');
  const insegura = path.join(C.base, 'lab$x', 'scripts', 'hooks');
  fs.cpSync(path.join(ROOT, 'scripts', 'hooks'), insegura, { recursive: true });
  const antesDeLaInsegura = fs.readFileSync(C.settings, 'utf8');
  // en Windows un freno JS con la ruta insegura no puede ir por el lanzador: no se escribe nada y se nombra cada uno
  const r = aplicarWindows(C, insegura, 1);
  assert.match(r.stderr, /no escribo nada/);
  assert.match(r.stderr, /background-question-guard\.js: su ruta trae «\$»/);
  assert.strictEqual((r.stderr.match(/· background-question-guard\.js:/g) || []).length, 1, 'cada freno se nombra una vez');
  assert.strictEqual(fs.readFileSync(C.settings, 'utf8'), antesDeLaInsegura, 'la configuración queda como estaba');
  assert.ok(entradaDe(C), 'la entrada de la ruta sana sigue');
  const veces = antes(leer(C)).filter((x) => alcanzaConsola(x.matcher) && /on-bash-write-gate\.js"/.test(x.command)).length;
  assert.strictEqual(veces, 1, 'el freno de las skills corre una vez antes de cada comando');
  assert.ok(!antes(leer(C)).some((x) => /\$/.test(x.command)), 'ningún comando con la ruta insegura');
});

// ── el freno de escrituras de después, retirado ─────────────────────────────────────────────────────────────────────
// El último main que todavía lo registraba: su aplicador y su lista son los de una máquina instalada hoy.
const CON_EL_DE_DESPUES = '6acd8ba2286acb15256087d3173ca268bb32a9c7';
const DE_DESPUES = path.join('tycon-pipeline', 'scripts', 'on-bash-write-after.js');
const LANZADOR_WIN = path.join(ROOT, 'scripts', 'lib', 'run-sh-hook.js');
const EDICION = JSON.stringify({ session_id: 'prueba', hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: 'a.txt', old_string: 'a', new_string: 'b' } });
/** Los archivos que nombra el comando de un gancho, entre comillas. */
const archivosDe = (cmd) => [...String(cmd).matchAll(/"([^"$%]+\.(?:js|sh|ps1))"/g)].map((m) => m[1]);
/** Las skills de la máquina de antes: las de hoy, sin sus pruebas, con el freno de después de ese commit. */
function skillsDeAntes(C) {
  const r = spawnSync('git', ['-C', ROOT, 'show', `${CON_EL_DE_DESPUES}:skills/${DE_DESPUES.split(path.sep).join('/')}`], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) return null;
  const dir = path.join(C.base, 'skills');
  fs.cpSync(path.join(ROOT, 'skills'), dir, { recursive: true, filter: (p) => !p.split(path.sep).some((x) => x === 'tests' || x === 'node_modules') });
  fs.writeFileSync(path.join(dir, DE_DESPUES), r.stdout);
  return dir;
}
/** Una máquina instalada con la versión de antes: sus skills y su registro de ganchos. */
function maquinaDeAntes(t, plataforma) {
  const C = casa(t);
  const vieja = versionDeAntes(C, CON_EL_DE_DESPUES);
  const skills = vieja && skillsDeAntes(C);
  if (!skills) return null;
  aplicar(C, { applier: vieja.applier, list: vieja.list, args: ['--platform', plataforma], skills });
  return { C, skills };
}
/** Los comandos del registro que nombran al freno retirado. */
const comandosDelRetirado = (s) => Object.values(s.hooks || {}).flatMap((bs) => bs.flatMap((b) => (b.hooks || []).map((h) => h.command)))
  .filter((c) => /on-bash-write-after\.js"/.test(c));
/** Corre con el lanzador de Windows cada registro viejo del freno retirado, como lo haría una sesión con ese registro. */
function correrRegistrosViejos(comandos, archivo) {
  return comandos.map((c) => {
    const gate = /run-sh-hook\.js" --gate /.test(c);
    const r = spawnSync(process.execPath, [LANZADOR_WIN, ...(gate ? ['--gate'] : []), archivo], { input: EDICION, encoding: 'utf8', timeout: 30000, windowsHide: true });
    return { gate, code: r.status, niega: /"permissionDecision":"deny"/.test(r.stdout || '') };
  });
}

// 🔴 Falla con: una máquina que actualiza desde la versión que todavía lo registraba queda con un registro suyo, o pierde
//    el freno de antes en la entrada de los frenos de consola; en Mac y Linux, y con el aplicador de Windows.
test('PreBash_Upgrade_WriteAfterRetired_NoHookToMissingFile_WriteGateStays', (t) => {
  for (const plataforma of ['posix', 'windows']) {
    const m = maquinaDeAntes(t, plataforma);
    if (!m) { t.skip(`sin el commit ${CON_EL_DE_DESPUES.slice(0, 9)} en este clon: no hay versión de antes`); return; }
    const { C, skills } = m;
    assert.ok(comandosDelRetirado(leer(C)).length > 0, `${plataforma}: la versión de antes lo registra`);
    // la versión nueva no trae el archivo
    fs.rmSync(path.join(skills, DE_DESPUES));
    aplicar(C, { args: ['--platform', plataforma], skills });
    const s = leer(C);
    assert.deepStrictEqual(comandosDelRetirado(s), [], `${plataforma}: al actualizar no queda ningún registro suyo`);
    assert.ok(antes(s).some((x) => ah.isPreBashCmd(x.command) && /on-bash-write-gate\.js"/.test(x.command)),
      `${plataforma}: el freno de antes sigue en la entrada de los frenos de consola`);
    if (plataforma === 'posix' && !EN_WINDOWS) {
      for (const ev of Object.keys(s.hooks)) {
        for (const b of s.hooks[ev]) for (const h of b.hooks || []) {
          for (const f of archivosDe(h.command).filter((x) => path.isAbsolute(x))) assert.ok(fs.existsSync(f), `${ev}: ${f} no existe`);
        }
      }
    }
  }
});

// 🔴 Falla con: en Windows, un registro viejo del freno retirado niega toda edición, en los dos momentos en que todavía
//    existe: mientras la máquina se actualiza (los archivos ya cambiaron y los registros no), y en una sesión abierta
//    desde antes, que sigue con los registros que leyó al abrir aunque la máquina ya los reescribió.
test('PreBash_Windows_OldRegistrationOfRetiredBrake_DoesNotDenyEdits', (t) => {
  const m = maquinaDeAntes(t, 'windows');
  if (!m) { t.skip(`sin el commit ${CON_EL_DE_DESPUES.slice(0, 9)} en este clon: no hay versión de antes`); return; }
  const { C, skills } = m;
  const viejos = comandosDelRetirado(leer(C));
  assert.ok(viejos.some((c) => /run-sh-hook\.js" --gate /.test(c)), 'la versión de antes lo registra en Windows como un freno, con el lanzador');
  const archivo = path.join(skills, DE_DESPUES);
  // la prueba puede fallar: el mismo registro, con un archivo que falta y que nadie declaró reemplazado, niega
  assert.ok(correrRegistrosViejos(viejos, path.join(skills, 'sin-declarar.js')).some((r) => r.niega), 'un freno que falta sin estar declarado niega la edición');
  // durante la actualización: el archivo ya no está, el registro todavía es el viejo
  fs.rmSync(archivo);
  for (const r of correrRegistrosViejos(viejos, archivo)) {
    assert.deepStrictEqual([r.niega, r.code], [false, 0], `durante la actualización (${r.gate ? 'freno' : 'aviso'}): no niega`);
  }
  // la sesión abierta desde antes: la máquina ya reescribió sus registros, la sesión sigue con los viejos
  aplicar(C, { args: ['--platform', 'windows'], skills });
  assert.deepStrictEqual(comandosDelRetirado(leer(C)), [], 'la máquina ya no lo registra');
  for (const r of correrRegistrosViejos(viejos, archivo)) {
    assert.deepStrictEqual([r.niega, r.code], [false, 0], `sesión abierta con el registro viejo (${r.gate ? 'freno' : 'aviso'}): no niega`);
  }
});

// 🔴 Falla con: cuando el archivo de un freno retirado ya no está, la entrada de los frenos de consola que todavía lo
//    nombra deja de frenar lo que frena otro, o frena todo lo que antes pasaba.
test('PreBash_MemberFileGone_TheOthersDecideAsBefore', (t) => {
  const L = lab(t);
  const falta = path.join(L.base, 'on-bash-write-after.js');
  const frena = L.toy('frena.js', "process.stderr.write('FRENA-EL-DE-ANTES\\n'); process.exit(2);");
  const r = launch(L, [[frena, 'Bash|PowerShell|Monitor'], [falta, 'Bash|PowerShell|Monitor']], ev('Bash', 'echo x > a.txt'));
  assert.match(blockText(r) || '', /FRENA-EL-DE-ANTES/, `frena aunque falte el archivo de otro freno: ${r.code} ${r.stderr}`);
  const pasa = L.toy('pasa.js', 'process.exit(0);');
  const p = launch(L, [[pasa, 'Bash|PowerShell|Monitor'], [falta, 'Bash|PowerShell|Monitor']], ev('Bash', 'ls'));
  assert.strictEqual(blockText(p), null, `lo que pasaba sigue pasando: ${p.code} ${p.stdout} ${p.stderr}`);
});

// En Windows, la negativa del freno de seguridad con el cuadro de una firma se cambia por el pedido de ese cuadro: el
// comando pasa a ser su `show`, con «allow» y el comando cambiado. Sólo con esa única negativa y todos los frenos corridos;
// con cualquier otra cosa, o si algo se cae, la negativa de siempre. Lo que decide si el comando se puede cambiar (el
// cuadro, la versión, el comando solo) lo prueba windows-signature-routes.test.js (T22); acá, el juntar de los frenos.
// 🔴 mutación: cambiar con dos negativas → la otra regla queda tapada por un pedido de cuadro
// 🔴 mutación: no atrapar la caída de `cambiar` → un error deja pasar el comando de la firma
test('PreBash_Windows_LaNegativaConCuadro_SeCambiaPorSuPedido_ConCualquierDudaNiega', (t) => {
  const { responder } = require(LAUNCHER);
  const home = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'pre-bash-cuadro-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const input = JSON.stringify({ session_id: 'ses-a', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'node /h/marker.js adhoc set x', description: 'abrir el camino' } });
  const SG = '/h/scripts/hooks/safety-guard-pre.sh';
  const negativa = { file: SG, code: 2, stdout: '', stderr: '🛑 TYCON safety-guard BLOCK [ESC-C3] … mostrale AskUserQuestion …' };
  const pasa = (file, stdout = '') => ({ file, code: 0, stdout, stderr: '' });
  const vistos = [];
  const cambiar = (o) => { vistos.push(o); return { comando: 'node "/h/owner-decisions.js" show -- adhoc set x' }; };
  const o = (extra = {}) => ({ input, env: {}, platform: 'win32', home, cambiar, ...extra });
  const negoComoHoy = (r) => r.code === 0 && JSON.parse(r.stdout).hookSpecificOutput.permissionDecision === 'deny';

  const r = responder([pasa('/h/a.js'), negativa, pasa('/h/b.js', JSON.stringify({ systemMessage: 'aviso de b' }))], o());
  const h = JSON.parse(r.stdout).hookSpecificOutput;
  assert.strictEqual(h.permissionDecision, 'allow');
  assert.deepStrictEqual(h.updatedInput, { command: 'node "/h/owner-decisions.js" show -- adhoc set x', description: 'abrir el camino' }, 'el resto del pedido queda igual');
  assert.match(h.permissionDecisionReason, /no ejecuta la firma ni deja un permiso/);
  assert.strictEqual(JSON.parse(r.stdout).systemMessage, 'aviso de b', 'los avisos de los demás frenos siguen');
  const conContexto = responder([negativa, pasa('/h/e.js', JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: 'contexto de e' } }))], o());
  assert.strictEqual(JSON.parse(conContexto.stdout).hookSpecificOutput.additionalContext, 'contexto de e', 'el contexto de los demás frenos sigue');
  assert.strictEqual(vistos[0].texto, negativa.stderr, 'decide con el texto de la negativa');
  assert.strictEqual(vistos[0].plataforma, 'win32');
  // la negativa en JSON (la forma de Windows) también
  const enJson = { file: SG, code: 0, stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: negativa.stderr } }), stderr: '' };
  assert.strictEqual(JSON.parse(responder([enJson], o()).stdout).hookSpecificOutput.permissionDecision, 'allow');

  const casos = {
    'fuera de Windows': responder([negativa], o({ platform: 'darwin' })),
    'dos negativas': responder([negativa, { file: '/h/otro.js', code: 2, stdout: '', stderr: 'otra regla' }], o()),
    'la negativa es de otro freno': responder([{ ...negativa, file: '/h/background-question-guard.js' }], o()),
    'un freno vencido': responder([negativa, { file: '/h/lento.js', code: null, timedOut: true, stdout: '', stderr: '' }], o()),
    'un freno que pide la ventana': responder([negativa, pasa('/h/c.js', JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'x' } }))], o()),
    'la consulta dice que no': responder([negativa], o({ cambiar: () => null })),
    'la consulta se cae': responder([negativa], o({ cambiar: () => { throw new Error('se cayó'); } })),
    'un evento que no se lee': responder([negativa], o({ input: '{roto' })),
    'un freno que corta la sesión': responder([negativa, pasa('/h/d.js', JSON.stringify({ continue: false, stopReason: 'paro' }))], o()),
  };
  for (const [caso, x] of Object.entries(casos)) {
    if (caso === 'fuera de Windows') assert.strictEqual(x.code, 2, caso);
    else assert.ok(negoComoHoy(x), `${caso}: la negativa de siempre (${x.stdout})`);
  }
  const estadoDir = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(home);
  assert.match(fs.readFileSync(path.join(estadoDir, 'hook-errors.log'), 'utf8'), /pre-bash FRENÓ POR FALLA: el pedido del cuadro en lugar de la negativa se cayó \(se cayó\): queda la negativa/);
  // lo que no se niega no pasa por la consulta
  vistos.length = 0;
  assert.deepStrictEqual(responder([pasa('/h/a.js')], o()), { code: 0, stdout: '', stderr: '' });
  assert.strictEqual(vistos.length, 0);
});

// Con la máquina cargada, cambiar la negativa por el pedido del cuadro hace la misma consulta del freno dos veces más: una
// en el gancho y otra en el pedido. Si los frenos ya tardaron más de 15 s, queda la negativa, que ya trae el cuadro.
// 🔴 mutación: no mirar cuánto tardaron → el gancho pregunta otra vez y la persona espera el doble.
test('T30 PreBash_Windows_SiLosFrenosYaTardaron_NoPreguntaDeNuevo @fix-T-2140', async (t) => {
  const L = lab(t);
  const { main } = require(LAUNCHER);
  const decisions = require(path.join(ROOT, 'scripts', 'lib', 'owner-decisions.js'));
  const negativa = { file: '/h/scripts/hooks/safety-guard-pre.sh', code: 2, stdout: '', stderr: '🛑 BLOCK [ESC-C3] … mostrale AskUserQuestion …' };
  const grupo = grupoDeJuguete(L, 'niega', { run: async () => [negativa] });
  const original = decisions.enVezDeNegar;
  t.after(() => { decisions.enVezDeNegar = original; });
  let preguntas = 0;
  decisions.enVezDeNegar = () => { preguntas += 1; return { comando: 'node "/h/owner-decisions.js" show -- adhoc set x' }; };
  // stable-data: el reloj es de mentira: la primera lectura es el arranque, y la segunda, cuando los frenos terminaron
  const correr = async (tardaron) => {
    const horas = [1000, 1000 + tardaron];
    const r = await main({ argv: [], env: {}, cwd: L.base, platform: 'win32', home: L.home, groupPath: grupo, readInput: () => ev('Bash', 'node /h/marker.js adhoc set x'), now: () => horas.shift() });
    return JSON.parse(r.stdout).hookSpecificOutput;
  };
  for (const tardaron of [0, 3000, 15000]) assert.strictEqual((await correr(tardaron)).permissionDecision, 'allow', `${tardaron} ms: como siempre`);
  assert.strictEqual(preguntas, 3);
  const tarde = await correr(15001);
  assert.deepStrictEqual([tarde.permissionDecision, tarde.permissionDecisionReason], ['deny', negativa.stderr], 'la negativa con su cuadro');
  assert.strictEqual(preguntas, 3, 'sin preguntar otra vez');
});
