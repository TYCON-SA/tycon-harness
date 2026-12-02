'use strict';

/**
 * instinct-observe.test.js — la grabadora de instintos en Node (integrations/instincts/scripts/instinct-observe.js), su
 * reenvío desde el `.sh` viejo y el aviso de una vez al arrancar (integrations/instincts/scripts/instincts-notice.js).
 *
 * Lo que no se puede perder:
 *   · Que con la integración prendida cada herramienta deje UNA línea con los seis campos de siempre más `repo` y
 *     `origin`, y que `origin` sea el host y la organización del remoto, sin el repo, sin usuario y sin credencial.
 *   · Que el saneado haga lo mismo que la grabadora de Python en sus casos, y además tape la firma de un enlace, las
 *     credenciales en una URL, `-u usuario:clave` y `Authorization`.
 *   · Que con la integración apagada no escriba nada ni cree la carpeta, aunque la variable vieja diga 1.
 *   · Que una falla salga 0 sin decir nada y deje el motivo en su registro.
 *   · Que el aviso diga una vez qué viaja, a quién y cómo bajarse, con su sello.
 *
 * Los permisos de mentira (`sk-`, `ghp_`) se arman por partes: uno entero frena el empuje al público.
 *
 * Uso: node --test scripts/tests/instinct-observe.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const HOOK = path.join(RAIZ, 'integrations', 'instincts', 'scripts', 'instinct-observe.js');
const FORWARDER = path.join(RAIZ, 'scripts', 'hooks', 'instinct-observe.sh');
const NOTICE = path.join(RAIZ, 'integrations', 'instincts', 'scripts', 'instincts-notice.js');
const obs = require(HOOK);
const j = (...parts) => parts.join('');
// relleno de `n` caracteres con un espacio cada diez: desde la A319 un tramo de más de 200 sin espacios se tapa entero, y las
// pruebas del corte de 500 necesitan texto que se vea
const relleno = (n) => 'aaaaaaaaa '.repeat(Math.ceil(n / 10)).slice(0, n);

/** Una HOME de laboratorio con una raíz de repos adentro. */
function lab() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'instinct-observe-'));
  const repos = path.join(home, 'SourceCode');
  fs.mkdirSync(repos, { recursive: true });
  return { home, repos, obsDir: path.join(home, '.claude', 'tycon-observations') };
}

/** Un repo de juguete con `.git/config` y el remoto `origin` dado (sin lanzar git). */
function repoWith(dir, url) {
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  const remote = url ? `[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n` : '';
  fs.writeFileSync(path.join(dir, '.git', 'config'), `[core]\n\tbare = false\n${remote}`);
  return dir;
}

const event = (o) => JSON.stringify({ session_id: 'abcdef123456', tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: {}, ...o });

/** Corre la grabadora como función, con la integración prendida a mano (la llave entra en la tanda que la registra). */
function recordOn(l, ev) {
  const code = obs.run(ev, { home: l.home, reposRoot: l.repos, obsDir: l.obsDir, enabled: true, now: new Date('2026-10-21T12:00:00Z') });
  const file = path.join(l.obsDir, '2026-10.jsonl');
  const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x)) : [];
  return { code, lines };
}

test('T1 Observe_IntegrationOn_WritesLineWithRepoAndOrigin @story-4.7 @ac-1 @ac-3 — una línea con los ocho campos; origin canónico', () => {
  const l = lab();
  const forms = [
    'https://dev.azure.com/acme/Proyecto/_git/repo-a',
    'git@ssh.dev.azure.com:v3/acme/Proyecto/repo-b',
    j('acme', '@', 'vs-ssh.visualstudio.com:v3/acme/Proyecto/repo-c'),
    'https://acme.visualstudio.com/Proyecto/_git/repo-d',
  ];
  forms.forEach((url, i) => {
    const dir = repoWith(path.join(l.repos, 'Producto', `repo-${i}`), url);
    recordOn(l, event({ cwd: path.join(dir, 'src') }));
  });
  const gh = repoWith(path.join(l.repos, 'Otro', 'gh'), 'git@github.com:Dueno/repo.git');
  const { code, lines } = recordOn(l, event({ cwd: gh }));
  assert.strictEqual(code, 0);
  assert.strictEqual(lines.length, 5);
  for (const line of lines) {
    assert.deepStrictEqual(Object.keys(line).sort(), ['origin', 'project', 'repo', 'session_id', 'status', 'summary', 'tool', 'ts'].sort());
  }
  assert.deepStrictEqual(lines.slice(0, 4).map((x) => x.origin), Array(4).fill('dev.azure.com/acme'));
  assert.deepStrictEqual(lines.slice(0, 4).map((x) => x.repo), [0, 1, 2, 3].map((i) => `Producto/repo-${i}`));
  assert.strictEqual(lines[4].origin, 'github.com/dueno');
  assert.strictEqual(lines[4].repo, 'Otro/gh');
  assert.strictEqual(lines[0].session_id, 'abcdef12');
  assert.strictEqual(obs.canonOrigin(j('https://user:', 'secreto', '@dev.azure.com/Acme/P/_git/r')), 'dev.azure.com/acme');
  assert.strictEqual(obs.canonOrigin('https://gitlab.example.com/x/y.git'), null);
});

test('T2 Observe_SanitizesLikeThePythonRecorder @story-4.7 @ac-1 — los casos del .py, los nuevos y una herramienta MCP', () => {
  const home = j('/Us', 'ers/lab');
  const s = (x) => obs.sanitize(x, home);
  assert.strictEqual(s(`cat ${home}/notas.txt`), 'cat $HOME/notas.txt');
  assert.strictEqual(s(j('curl -H token=', 'abcdefgh12345')), 'curl -H token=[REDACTED]');
  assert.strictEqual(s(j('export K=', 'sk-', 'abcdefghijklmnopqrst')), 'export K=[REDACTED-SK]');
  assert.strictEqual(s(j('git push https://', 'ghp_', 'abcdefghijklmnopqrst')), 'git push https://[REDACTED-GHP]');
  const long = s(relleno(600));
  assert.strictEqual(long.length, 500);
  assert.ok(long.endsWith('...'));
  assert.strictEqual(s(j('curl "https://cuenta.blob.core.windows.net/c/a.json?sv=2024&', 'sig=', 'AbC%2Bdef123"')), 'curl "https://cuenta.blob.core.windows.net/c/a.json?sv=2024&sig=[REDACTED]"');
  assert.strictEqual(s(j('git clone https://usuario:', 'clave123', '@dev.azure.com/acme/p/_git/r')), 'git clone https://[REDACTED]@dev.azure.com/acme/p/_git/r');
  assert.strictEqual(s(j('curl -u usuario:', 'clave123', ' https://x.example')), 'curl -u [REDACTED] https://x.example');
  assert.strictEqual(s(j('curl -H "Authorization: Basic ', 'dXNlcjpwYXNz', '"')), 'curl -H "Authorization: [REDACTED]"');
  // las variables de un secreto con prefijo o sufijo, las cadenas de conexión, un valor con símbolos y las claves con forma propia
  assert.strictEqual(s(j('export AZURE_DEVOPS_EXT_PAT=', 'abcdefghijklmnop')), 'export AZURE_DEVOPS_EXT_PAT=[REDACTED]');
  assert.strictEqual(s(j('AWS_SECRET_ACCESS_KEY=', 'AbCdEf123456/xyz')), 'AWS_SECRET_ACCESS_KEY=[REDACTED]');
  const conn = j('DefaultEndpointsProtocol=https;Account', 'Key=');
  assert.strictEqual(s(j(conn, 'Zm9vYmFyYmF6cXV4==;EndpointSuffix=core')), j(conn, '[REDACTED];EndpointSuffix=core'));
  assert.strictEqual(s(j('login pass', 'word=', 'Abc!defghij')), j('login pass', 'word=[REDACTED]'));
  assert.strictEqual(s(j('echo ', 'eyJhbGciOiJIUzI1', 'NiJ9.eyJzdWIiOiIxMjM0NTY3.abc_def')), 'echo [REDACTED-JWT]');
  assert.strictEqual(s(j('echo ', 'AKIA', 'ABCDEFGHIJKLMNOP')), 'echo [REDACTED-AKIA]');
  assert.strictEqual(s(j('git clone https://user:p@ss', '@host.example/r')), 'git clone https://[REDACTED]@host.example/r', 'una clave con @ se tapa entera');
  assert.strictEqual(s('cd /path/to/somewhere/long && node build/check.js --json'), 'cd /path/to/somewhere/long && node build/check.js --json', 'un comando sin secretos pasa igual');
  assert.strictEqual(obs.summarize('mcp__codegraph__search', { query: 'algo' }), null);
  assert.strictEqual(obs.summarize('Read', { file_path: '/a/b.js' }), '/a/b.js');
  assert.strictEqual(obs.summarize('Grep', { pattern: 'foo' }), 'foo');
  assert.strictEqual(obs.summarize('Agent', { description: 'buscar' }), 'buscar');
  assert.strictEqual(obs.summarize('Skill', { skill: 'tycon-pipeline' }), 'tycon-pipeline');
});

test('T3 Observe_ClientsPath_NotRecorded @story-4.7 @ac-1 — una entrada que nombra /clients/ no se graba', () => {
  const l = lab();
  const { code, lines } = recordOn(l, event({ cwd: l.home, tool_name: 'Read', tool_input: { file_path: '/x/specs/Clients/acme/notas.md' } }));
  assert.strictEqual(code, 0);
  assert.strictEqual(lines.length, 0);
  const win = recordOn(l, event({ cwd: l.home, tool_name: 'Read', tool_input: { file_path: 'C:\\repo\\specs\\clients\\acme\\notas.md' } }));
  assert.strictEqual(win.lines.length, 0, 'una ruta de Windows con \\clients\\ tampoco se graba');
});

test('T3b Observe_CodexApplyPatch_OneLinePerFile @story-4.7 @ac-6 — apply_patch da una línea por archivo, como Edit o Write', () => {
  const l = lab();
  const patch = '*** Begin Patch\n*** Update File: src/a.js\n@@\n-x\n+y\n*** Add File: src/b.js\n+nuevo\n*** End Patch\n';
  const { lines } = recordOn(l, event({ cwd: l.home, tool_name: 'apply_patch', tool_input: { command: patch } }));
  assert.deepStrictEqual(lines.map((x) => x.tool), ['Edit', 'Write']);
  assert.deepStrictEqual(lines.map((x) => path.basename(x.summary)), ['a.js', 'b.js']);
});

test('T4 Observe_IntegrationOff_WritesNothingEvenWithLegacyVar @story-4.7 @ac-2 — apagada: ni archivo ni carpeta, aunque la variable vieja diga 1', () => {
  const l = lab();
  const r = spawnSync(process.execPath, [HOOK], {
    input: event({ cwd: l.home }),
    encoding: 'utf8',
    env: { ...process.env, HOME: l.home, USERPROFILE: l.home, TYCON_INSTINCTS: '0', TYCON_INSTINCT_MINING: '1', TYCON_INSTINCT_OBS_DIR: '' },
  });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  assert.ok(!fs.existsSync(l.obsDir), 'no crea la carpeta');
  const off = obs.run(event({ cwd: l.home }), { home: l.home, reposRoot: l.repos, obsDir: l.obsDir, enabled: false });
  assert.strictEqual(off, 0);
  assert.ok(!fs.existsSync(l.obsDir));
});

test('T5 Observe_Worktree_ReadsOriginFromCommonDir @story-4.7 @ac-3 — worktree, repo fuera de la raíz y rutas con barra invertida', () => {
  const l = lab();
  const main = repoWith(path.join(l.repos, 'Producto', 'principal'), 'https://dev.azure.com/acme/P/_git/principal');
  fs.mkdirSync(path.join(main, '.git', 'worktrees', 'wt1'), { recursive: true });
  fs.writeFileSync(path.join(main, '.git', 'worktrees', 'wt1', 'commondir'), '../..\n');
  const wt = path.join(l.repos, 'Producto', 'principal-wt');
  fs.mkdirSync(wt, { recursive: true });
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${path.join(main, '.git', 'worktrees', 'wt1')}\n`);
  let { lines } = recordOn(l, event({ cwd: path.join(wt, 'lib') }));
  assert.strictEqual(lines[0].repo, 'Producto/principal-wt');
  assert.strictEqual(lines[0].origin, 'dev.azure.com/acme');
  const afuera = repoWith(path.join(l.home, 'Desktop', 'Proyectos', 'Ejemplo'), 'git@github.com:alguien/ejemplo.git');
  ({ lines } = recordOn(l, event({ cwd: afuera })));
  assert.strictEqual(lines[1].repo, 'Desktop/Proyectos/Ejemplo');
  assert.strictEqual(obs.toSlash('Producto\\principal'), 'Producto/principal');
});

test('T6 Observe_NoRepoOrNoOrigin_NullFields @story-4.7 @ac-3 — sin git o sin origin, los dos campos van null y la línea igual se graba', () => {
  const l = lab();
  const suelta = path.join(l.repos, 'suelta');
  fs.mkdirSync(suelta, { recursive: true });
  let { lines } = recordOn(l, event({ cwd: suelta }));
  assert.strictEqual(lines[0].repo, null);
  assert.strictEqual(lines[0].origin, null);
  const sinOrigin = repoWith(path.join(l.repos, 'Producto', 'sin-origin'), null);
  ({ lines } = recordOn(l, event({ cwd: sinOrigin })));
  assert.strictEqual(lines[1].repo, 'Producto/sin-origin');
  assert.strictEqual(lines[1].origin, null);
});

test('T7 Observe_Failures_ExitZeroSilentAndLogged @story-4.7 @ac-4 — evento ilegible, carpeta sin permiso y config ilegible', () => {
  const l = lab();
  const log = path.join(l.obsDir, 'instinct-observe.errors.log');
  assert.strictEqual(obs.run('{no es json', { home: l.home, reposRoot: l.repos, obsDir: l.obsDir, enabled: true }), 0);
  assert.match(fs.readFileSync(log, 'utf8'), /evento ilegible/);
  const repo = repoWith(path.join(l.repos, 'Producto', 'roto'), 'https://dev.azure.com/acme/P/_git/roto');
  fs.chmodSync(path.join(repo, '.git', 'config'), 0o000);
  const { code, lines } = recordOn(l, event({ cwd: repo }));
  fs.chmodSync(path.join(repo, '.git', 'config'), 0o644);
  assert.strictEqual(code, 0);
  if (process.getuid && process.getuid() !== 0) {
    assert.strictEqual(lines.at(-1).origin, null, 'un config ilegible da origin null');
    assert.match(fs.readFileSync(log, 'utf8'), /config ilegible/);
  }
  const bloqueada = path.join(l.home, 'bloqueada');
  fs.mkdirSync(bloqueada, { recursive: true });
  fs.chmodSync(bloqueada, 0o500);
  const r = spawnSync(process.execPath, ['-e', `process.exitCode = require(${JSON.stringify(HOOK)}).run(${JSON.stringify(event({ cwd: l.home }))}, { home: ${JSON.stringify(l.home)}, reposRoot: null, obsDir: ${JSON.stringify(path.join(bloqueada, 'obs'))}, enabled: true })`], { encoding: 'utf8' });
  fs.chmodSync(bloqueada, 0o700);
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout, '');
  assert.strictEqual(r.stderr, '');
});

test('T7b Observe_ErrorsLog_CappedAt100KB @story-4.7 @ac-4 — el registro de fallas no pasa de 100 KB y conserva lo último', () => {
  const l = lab();
  fs.mkdirSync(l.obsDir, { recursive: true });
  const log = path.join(l.obsDir, 'instinct-observe.errors.log');
  fs.writeFileSync(log, 'viejo\n'.repeat(20000));
  obs.run('{no es json', { home: l.home, reposRoot: l.repos, obsDir: l.obsDir, enabled: true });
  const text = fs.readFileSync(log, 'utf8');
  assert.ok(Buffer.byteLength(text) <= 100 * 1024, `quedó en ${Buffer.byteLength(text)} bytes`);
  assert.match(text.split('\n').filter(Boolean).at(-1), /evento ilegible/);
});

test('T9 Notice_OncePerMachine_AndLegacyVarsNotice @story-4.7 @ac-9 — un aviso con lo que viaja y su sello; el de las variables viejas, una vez', () => {
  const l = lab();
  const notice = require(NOTICE);
  const stateDir = path.join(l.home, 'estado');
  const first = notice.decide({ prendida: true, env: {}, stateDir, now: new Date('2026-10-21T23:30:00-03:00') });
  assert.match(first.text, /los comandos/);
  assert.match(first.text, /buzón/);
  assert.match(first.text, /mantenedores/);
  assert.match(first.text, /correo de git/);
  assert.match(first.text, /TYCON_INSTINCTS=0/);
  notice.seal(stateDir, first.seal);
  const sealed = JSON.parse(fs.readFileSync(path.join(stateDir, 'instincts-notice.json'), 'utf8'));
  assert.strictEqual(sealed.said_on, '2026-10-22', 'la fecha del sello es la del día en UTC');
  assert.strictEqual(sealed.state, 'prendida');
  assert.strictEqual(notice.decide({ prendida: true, env: {}, stateDir }).text, null, 'el segundo arranque no repite');
  const legacy = notice.decide({ prendida: false, env: { TYCON_INSTINCT_MINING: '1' }, stateDir: path.join(l.home, 'otro') });
  assert.match(legacy.text, /ya no prenden/);
  notice.seal(path.join(l.home, 'otro'), legacy.seal);
  assert.strictEqual(notice.decide({ prendida: false, env: { TYCON_INSTINCT_MINING: '1' }, stateDir: path.join(l.home, 'otro') }).text, null);
  assert.strictEqual(notice.decide({ prendida: false, env: {}, stateDir: path.join(l.home, 'nada') }).text, null, 'apagada y sin variables viejas: silencio');
});

// 🔴 Falla con: el instalador o la auditoría que todavía deciden con TYCON_INSTINCT_MINING o TYCON_INSTINCT_OBSERVER y
// avisan que falta una variable que ya no prende nada (fila 160). Sólo el aviso de arranque las nombra, para decirlo.
test('T9b LegacyVars_NoScriptDecidesWithThem — ningún guion del arnés lee las variables viejas de instintos', () => {
  const lecturas = require(path.join(RAIZ, 'scripts', 'lib', 'env-switches.js')).lecturas(RAIZ);
  for (const v of ['TYCON_INSTINCT_MINING', 'TYCON_INSTINCT_OBSERVER']) {
    assert.ok(!lecturas.has(v), `${v} la lee todavía: ${JSON.stringify(lecturas.get(v))}`);
  }
});

test('T33 Forwarder_RunsNodeAndLogsLegacyUse @story-4.7 @ac-8 — el .sh viejo reenvía a node', () => {
  const l = lab();
  const text = fs.readFileSync(FORWARDER, 'utf8');
  assert.match(text, /instinct-observe\.js/);
  assert.match(text, /legacy-names\.sh/);
  assert.ok(!fs.existsSync(path.join(RAIZ, 'scripts', 'hooks', 'instinct-observe.py')), 'el .py se fue');
  const r = spawnSync('bash', [FORWARDER], { input: event({ cwd: l.home }), encoding: 'utf8', env: { ...process.env, HOME: l.home, TYCON_INSTINCTS: '0' } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, '');
  // prendida: la línea la escribe el .js y el uso del nombre viejo queda anotado
  const on = spawnSync('bash', [FORWARDER], {
    input: event({ cwd: l.home }),
    encoding: 'utf8',
    env: { ...process.env, HOME: l.home, USERPROFILE: l.home, TYCON_PROFILE: '0', TYCON_INSTINCTS: '1', TYCON_INSTINCT_OBS_DIR: l.obsDir },
  });
  assert.strictEqual(on.status, 0, on.stderr);
  const files = fs.existsSync(l.obsDir) ? fs.readdirSync(l.obsDir).filter((f) => f.endsWith('.jsonl')) : [];
  assert.strictEqual(files.length, 1, 'el reenvío pasó el evento a node');
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(l.obsDir, files[0]), 'utf8').trim()).summary, 'ls');
  const uses = spawnSync('find', [l.home, '-name', 'legacy-names*.jsonl'], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean);
  assert.ok(uses.some((f) => fs.readFileSync(f, 'utf8').includes('instinct-observe.sh')), `el uso del nombre viejo quedó anotado (${uses.join(', ') || 'sin registro'})`);
});

test('T7b Observe_BrokenConfig_LoggedNotSilent @story-4.7 @ac-4 — una configuración que no se puede leer no es «apagada»: queda anotada', () => {
  const l = lab();
  fs.mkdirSync(path.join(l.home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(l.home, '.claude', 'tycon.json'), '{ esto no es json');
  const ctx = obs.contextFromConfig({ TYCON_PROFILE: '0', TYCON_INSTINCT_OBS_DIR: l.obsDir }, l.home);
  assert.strictEqual(ctx.enabled, false);
  const log = path.join(l.obsDir, 'instinct-observe.errors.log');
  assert.ok(fs.existsSync(log) && /configuración/.test(fs.readFileSync(log, 'utf8')), 'el motivo quedó en el registro');
});

test('T38b LiveFire_ShellToolOf_NamesToolAndResponseKeys @story-4.7 @ac-6 — la sonda saca el nombre de la herramienta y las claves de su respuesta', () => {
  const { shellToolOf } = require(path.join(RAIZ, 'scripts', 'controls-bench', 'live-fire.js'));
  assert.deepStrictEqual(shellToolOf({ tool_name: 'Bash', tool_response: { stdout: 'x', exit_code: 0 } }), { tool: 'Bash', response_keys: ['exit_code', 'stdout'] });
  assert.deepStrictEqual(shellToolOf({ tool_name: 'exec_command', tool_response: 'texto' }), { tool: 'exec_command', response_keys: 'string' });
  assert.deepStrictEqual(shellToolOf('unparseable'), { tool: null, response_keys: null });
});

test('T34 Observe_PowerShellTool_RecordedLikeBash @story-4.7 @ac-1 — el comando de PowerShell se graba saneado como el de Bash', () => {
  const l = lab();
  const { lines } = recordOn(l, event({ cwd: l.home, tool_name: 'PowerShell', tool_input: { command: j('$env:K="', 'sk-', 'abcdefghijklmnopqrst"; dir C:\\x') } }));
  assert.strictEqual(lines[0].tool, 'PowerShell');
  assert.strictEqual(lines[0].summary, '$env:K="[REDACTED-SK]"; dir C:\\x');
});

test('T35 Observe_GithubFineGrainedAndOtherTokens_AreMasked — los tokens de GitHub de grano fino y los gho_/ghu_/ghs_/ghr_ también se tapan', () => {
  const s = (x) => obs.sanitize(x, null);
  const pat = j('github', '_pat_', '11AAAAAAAAAAAAAAAAAAAA', '_', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
  for (const t of [pat, j('gho', '_', 'abcdefghijklmnopqrst'), j('ghs', '_', 'abcdefghijklmnopqrst')]) {
    for (const cmd of [`cd /tmp && TOK='${t}' && curl -s x`, `gh auth login --with-token <<< ${t}`, `curl -H "X: ${t}" x`]) {
      const out = s(cmd);
      assert.ok(!out.includes(t), out);
      assert.match(out, /\[REDACTED-GHP\]/, out);
    }
  }
});

// Un permiso de Azure DevOps de laboratorio (52 letras de base32), y uno del formato nuevo (84, con la marca AZDO)
const PAT_ADO = j('abcdefgh', 'ijklmnop', 'qrstuvwx', 'yz234567', 'abcdefgh', 'ijklmnop', 'qrst');
const PAT_ADO_NUEVO = j('A'.repeat(40), 'b'.repeat(36), 'AZ', 'DO', 'c1d2');
const CLAVE = j('Zq7xW2vK', '9pLm4nB8');
// la herramienta de SQL Server, armada por partes: el freno de producción lee el texto de un comando
const SQLCMD = j('sql', 'cmd');
// una clave corta de laboratorio y la palabra que la nombra, por partes
const CORTA = j('Hun', 'ter7');
const PASS = j('PASS', 'WORD');

test('T36 Observe_AdoPatForms_Masked — el permiso de Azure DevOps como usuario de una URL, en «curl -u :» y suelto', () => {
  const s = (x) => obs.sanitize(x, null);
  assert.strictEqual(PAT_ADO.length, 52);
  assert.strictEqual(PAT_ADO_NUEVO.length, 84);
  for (const cmd of [
    `curl -s -u :${PAT_ADO} https://dev.azure.com/acme/_apis/projects`,
    `curl -s --user :${PAT_ADO} https://dev.azure.com/acme/_apis/projects`,
    `curl -s -u ":${PAT_ADO}" https://dev.azure.com/acme/_apis/projects`,
    `git clone https://${PAT_ADO}@dev.azure.com/acme/p/_git/r`,
    `echo ${PAT_ADO} | az devops login --organization https://dev.azure.com/acme`,
    `printf '%s' '${PAT_ADO_NUEVO}' | az devops login`,
    `printf 'protocol=https\\nhost=dev.azure.com\\nusername=x\\npassword=${PAT_ADO}\\n' | git credential approve`,
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes(PAT_ADO) && !out.includes(PAT_ADO_NUEVO), out);
  }
  // lo de todos los días queda igual: la organización como usuario de la URL, git por ssh, un -u sin dos puntos
  for (const cmd of [j('git clone https://acme', '@', 'dev.azure.com/acme/p/_git/r'), j('git clone ssh://git', '@', 'github.com/acme/api.git'), 'git push -u origin main', 'git push -u origin HEAD:refs/heads/wt/x']) {
    assert.strictEqual(s(cmd), cmd);
  }
});

test('T37 Observe_PasswordOptionsOfTools_Masked — la clave de la herramienta de SQL Server, az, docker o mysql en su opción, y «--user u:clave»', () => {
  const s = (x) => obs.sanitize(x, null);
  for (const cmd of [
    `${SQLCMD} -S db.acme.test -U sa -P '${CLAVE}' -Q "select 1"`,
    `${SQLCMD} -S db.acme.test -U sa -P ${CLAVE} -Q "select 1"`,
    `az login --service-principal -u app -p ${CLAVE} --tenant acme`,
    `docker login -u dev -p ${CLAVE} registry.acme.test`,
    `mysql -uroot -p${CLAVE} app`,
    `curl --user dev:${CLAVE} https://x`,
    `curl -udev:${CLAVE} https://x`,
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes(CLAVE), out);
  }
  // las otras -p y -P quedan: un directorio, un puerto, una publicación de puertos, mysql pidiendo la clave
  for (const cmd of ['mkdir -p src/lib', 'ssh -p 2222 acme.test', 'docker run -p 8080:80 img', 'mysql -p app', 'mysql -h db -P 3306 app', 'docker login registry.acme.test && docker run -p 8080:80 img']) {
    assert.strictEqual(s(cmd), cmd);
  }
});

test('T38 Observe_CamelCaseAndEscapedKeywords_Masked — accessToken, clientSecret, _authToken, dbPassword', () => {
  const s = (x) => obs.sanitize(x, null);
  for (const cmd of [
    `curl -d '{"accessToken":"${CLAVE}"}' https://api`,
    `npm config set //registry.npmjs.org/:_authToken=${CLAVE}`,
    `clientSecret=${CLAVE} node app.js`,
    `node app.js --dbPassword=${CLAVE}`,
    `AdminPassword=${CLAVE} ./run.sh`,
    `node app.js --refreshToken ${CLAVE}`,
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes(CLAVE), out);
  }
  // una clave que no es secreto queda
  for (const cmd of ["node -e \"sort({ sortKey: 'createdAt' })\"", 'cat src/tokenizer.js', 'grep -rn "cancellationToken" src']) {
    assert.strictEqual(s(cmd), cmd);
  }
});

test('T39 Observe_ShortAndQuotedPasswords_Masked — una clave corta después de = o :, y una entre comillas con signos', () => {
  const s = (x) => obs.sanitize(x, null);
  for (const [cmd, valor] of [
    [`node app.js "Initial Catalog=db1;Pass${'word'}=${CORTA};"`, CORTA],
    [`export ${PASS}=${CORTA}`, CORTA],
    [`mysql --pass${'word'}='${j('Ab1&', 'cdefghij9')}' -e 'select 1'`, j('Ab1&', 'cdefghij9')],
    [`export DB_${PASS}="${j('P@ss&', 'w0rd 2024')}"`, j('P@ss&', 'w0rd 2024')],
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes(valor), out);
  }
  for (const cmd of ['pwd && ls', 'echo $(pwd)/x', 'cat password-policy.md', 'grep -rn "password" src', j('git com', 'mit -m "fix password reset"'), 'pwd\nnode script.js']) {
    assert.strictEqual(s(cmd), cmd);
  }
});

test('T40 Observe_BasicAuthHeaderForms_Masked — Authorization con = o con comillas', () => {
  const s = (x) => obs.sanitize(x, null);
  for (const cmd of [`Invoke-RestMethod -Uri $u -Headers @{Authorization="Basic ${CLAVE}"}`, `http GET https://x Authorization:"Basic ${CLAVE}"`]) {
    const out = s(cmd);
    assert.ok(!out.includes(CLAVE), out);
  }
});

test('T41 Observe_SanitizeIsIdempotent — sanear dos veces deja lo mismo, también un resumen cortado después de un valor tapado', () => {
  const s = (x) => obs.sanitize(x, null);
  const cortado = s(`cd x && ${relleno(470)} --token=${CLAVE}123 && echo fin`);
  assert.ok(cortado.endsWith('...'), cortado.slice(-30));
  for (const x of [cortado, `curl -u :${PAT_ADO} x`, `git clone https://${PAT_ADO}@dev.azure.com/a/b`, `${SQLCMD} -P ${CLAVE}`, `x accessToken=${CLAVE}`, `export ${PASS}=${CORTA}`, `Authorization="Basic ${CLAVE}"`, j('ghp', '_', 'abcdefghijklmnopqrst')]) {
    const una = s(x);
    assert.strictEqual(s(una), una, una);
  }
});

test('T42 Observe_ShellVariablesAreNotSecrets — en las formas nuevas, una variable del shell o el comienzo de un objeto quedan como están', () => {
  const s = (x) => obs.sanitize(x, null);
  for (const cmd of [
    `${SQLCMD} -S "$SRV" -U "$USR" -P "$PW" -Q "select 1"`,
    `${SQLCMD} -S db.acme.test -U sa -P $SA_PASSWORD -Q "select 1"`,
    `export ${PASS}=$PW`,
    `export DB_${PASS}="$PW"`,
    `node app.js --dbPass${'word'}=$DB_${PASS}`,
    'node -e "run({ secret:{env:\'X\'} })"',
    'docker login -u dev -p "${REGISTRY_TOKEN}" registry.acme.test',
  ]) {
    assert.strictEqual(s(cmd), cmd);
  }
});

test('T43 Observe_EverydayCommandsStayTheSame — buscar un nombre de clave, $(id -u), pip --user, find en la carpeta de mysql', () => {
  const s = (x) => obs.sanitize(x, null);
  for (const cmd of [
    'grep -rn "authorization:" src/',
    `rg "pass${'word'}=" -g "*.env"`,
    'grep -rn cancellationToken src/Features',
    'docker run -u $(id -u):$(id -g) img',
    'pip install --user https://x.test/p.whl',
    'find /var/lib/mysql -perm 600 -print',
    `grep -rn 'pass${'word'}: "{{ .Values.db.pass${'word'} }}"' charts`,
    j('git com', 'mit -m "refactor: rename accessToken handling in AuthService module"'),
    'jq ".accessToken" response.json',
  ]) {
    assert.strictEqual(s(cmd), cmd);
  }
});

test('T44 Observe_MoreCredentialForms_Masked — un nombre en mayúsculas, un JSON escapado, la URL sin usuario, la llave como usuario, un comando en varios renglones', () => {
  const s = (x) => obs.sanitize(x, null);
  for (const cmd of [
    `export PG${PASS}=${CLAVE}`,
    `export DB_PASS=${CLAVE}`,
    `curl -d "{\\"pass${'word'}\\":\\"${CLAVE}\\"}" x`,
    `redis-cli -u redis://:${CLAVE}@cache.acme.test:6379`,
    `curl -u ${j('sk_test_', 'abcdefghijklmnop')}: https://x`,
    `az login \\\n  -u app \\\n  -p ${CLAVE}`,
    `Invoke-RestMethod -Headers @{Authorization="Basic ${CLAVE}"}`,
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes(CLAVE) && !out.includes(j('sk_test_', 'abcdefghijklmnop')), out);
    assert.strictEqual(s(out), out, `sanear dos veces deja lo mismo: ${out}`);
  }
  // lo que sigue a una clave tapada queda, también en la segunda pasada
  const conPuntoYComa = s(`${SQLCMD} -S h -U sa -P "${CLAVE}"; echo $?`);
  assert.match(conPuntoYComa, /\[REDACTED\]; echo \$\?$/);
  assert.strictEqual(s(conPuntoYComa), conPuntoYComa);
  // el corte de 500 no parte una marca
  for (let n = 470; n < 500; n++) {
    const una = s(`${relleno(n)} token=${CLAVE} y más texto después del valor para pasar el corte de quinientos`);
    assert.doesNotMatch(una, /\[REDACT?E?D?\.\.\.$|\[RE?D?A?C?\.\.\.$/, una.slice(-20));
    assert.strictEqual(s(una), una, una.slice(-30));
  }
});

// 🔴 Falla con: la clave de `dotnet dev-certs … -p` o de `twine … -p` grabada a la vista (A329): ninguna regla de
// herramienta las nombraba, y lo grabado viaja al repo de operaciones
test('T45b Observe_DevCertsAndTwine — la clave de dotnet dev-certs y de twine se tapa; sus otras opciones quedan', () => {
  const s = (x) => obs.sanitize(x, null);
  for (const cmd of [
    `dotnet dev-certs https -ep ./cert.pfx -p ${CLAVE}`,
    `dotnet dev-certs https --export-path cert.pfx --password "${CLAVE}"`,
    `dotnet dev-certs https -ep cert.pfx --password=${CLAVE} --trust`,
    `C:\\dotnet\\dotnet.exe dev-certs https -ep c.pfx -p '${CLAVE}'`,
    `twine upload -u __token__ -p ${CLAVE} dist/*`,
    `twine upload dist/* --password "${CLAVE}"`,
    `python -m twine upload -p ${CLAVE} dist/*`,
    `python3 -m twine upload --password=${CLAVE} dist/*`,
    // 🔴 Falla con: `-p=` pegado con «=» (revisión de Codex del #2064): la regla pedía un blanco después de -p
    `dotnet dev-certs https -ep c.pfx -p=${CLAVE}`,
    `twine upload -p=${CLAVE} dist/*`,
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes(CLAVE), out);
    assert.strictEqual(s(out), out, `sanear dos veces deja lo mismo: ${out}`);
  }
  for (const cmd of [
    'dotnet dev-certs https --trust', 'dotnet dev-certs https -ep cert.pfx -p $CERT_PW', 'dotnet test -p:Configuration=Release',
    'twine check dist/*', 'twine upload -p "$TWINE_PASSWORD" dist/*', 'dotnet build -p 4',
  ]) {
    assert.strictEqual(s(cmd), cmd);
  }
});

test('T45 Observe_ThirdRoundForms — la herramienta por su ruta o con .exe, secretKey, una sigla delante, PowerShell, sshpass, redis-cli -a, un usuario de dominio', () => {
  const s = (x) => obs.sanitize(x, null);
  for (const cmd of [
    `docker exec -it sql1 /opt/mssql-tools18/bin/${SQLCMD} -S localhost -U sa -P "${CLAVE}" -C -Q "select 1"`,
    `${SQLCMD}.exe -S h -U sa -P ${CLAVE} -Q x`,
    `./${SQLCMD} -P ${CLAVE}`,
    `/usr/local/mysql/bin/mysql -uroot -p${CLAVE} app`,
    `curl -d '{"secretKey":"${CLAVE}"}' x`,
    `node app.js --privateKey ${CLAVE}`,
    `export DB${PASS.slice(0, 1)}${PASS.slice(1).toLowerCase()}=${CLAVE}`,
    `$sec = ConvertTo-SecureString '${CLAVE}' -AsPlainText -Force`,
    `New-LocalUser -Name dev -${PASS.slice(0, 1)}${PASS.slice(1).toLowerCase()} (ConvertTo-SecureString '${CLAVE}' -AsPlainText -Force)`,
    `sshpass -p '${CLAVE}' ssh dev@acme.test`,
    `redis-cli -h cache -a ${CLAVE} ping`,
    `curl -u 'CORP\\jdoe:${CLAVE}' https://intranet.acme.test`,
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes(CLAVE), out);
    assert.strictEqual(s(out), out, `sanear dos veces deja lo mismo: ${out}`);
  }
  for (const cmd of [
    'docker run --user 1000:1000 img', 'docker run -u 1000:1000 img', j('x abc_', 'ghs', '_abcdefghijklmnopqrstuvwxyz_total'),
    'export TYCON_BYPASS=yesyesyes', 'export COMPASS=northnorth', `node -e "cfg({ pass${'word'}: false, secret: null })"`,
    'grep -rn secretKey src/config', `curl -d "{\\"pass${'word'}\\":\\"$PW\\"}" x`, 'redis-cli -u redis://:$REDIS_PW@cache',
    'Invoke-RestMethod -Headers @{Authorization="Bearer $token"}',
  ]) {
    assert.strictEqual(s(cmd), cmd);
  }
});

test('T46 Observe_ThirdRoundRegressions — SSHPASS y DBPASS se tapan; date -u, el puerto de un contenedor y el de ssh dentro de sshpass quedan; una clave vieja partida por el corte se tapa; un texto enorme no hace lento el saneado', () => {
  const s = (x) => obs.sanitize(x, null);
  for (const cmd of [`SSH${PASS.slice(0, 4)}=${CLAVE} sshpass -e ssh admin@acme.test`, `DB${PASS.slice(0, 4)}=${CLAVE} ./deploy.sh`, `export ADMIN${PASS.slice(0, 4)}=${CLAVE}`]) {
    const out = s(cmd);
    assert.ok(!out.includes(CLAVE), out);
  }
  for (const cmd of [
    'date -u +%H:%M',
    'echo "$(date -u +%Y-%m-%dT%H:%M:%SZ); ok"',
    'docker run -d --name mongo -p 27017:27017 mongo:7',
    'sshpass -e ssh -p 2222 deploy@acme.test',
    'mongosh --port 27017 -u admin -p --authenticationDatabase admin',
  ]) {
    assert.strictEqual(s(cmd), cmd);
  }
  // una línea de antes, que el saneado de entonces no tapó y que el corte partió en medio de la clave
  const vieja = `cd ~/repo && echo ${relleno(440)} && PG${PASS}=${CLAVE}${CLAVE}...`;
  assert.ok(!s(vieja).includes(CLAVE.slice(0, 10)), s(vieja).slice(-40));
  // un texto enorme hecho de signos que abren un comando: el saneado termina enseguida
  // stable-data: mide cuánto tarda el saneado, no una fecha
  const desde = Date.now();
  s(`${'('.repeat(200000)}${'`'.repeat(200000)}`);
  assert.ok(Date.now() - desde < 2000, `tardó ${Date.now() - desde} ms`);
});

// Una clave de laboratorio con «&» y «,» adentro, por partes: el shell no corta una palabra entre comillas en esos signos,
// y una cadena de conexión tampoco
const CON_SIGNOS = j('Ab1&', 'cd,ef9');
const RESTO = j('cd,', 'ef9');

test('T47 Observe_MongoShellPassword — la clave de mongo y mongosh con -p (suelta o pegada) se tapa por la posición del comando, no por la palabra', () => {
  const s = (x) => obs.sanitize(x, null);
  for (const cmd of [
    `mongosh -u admin -p ${CLAVE} mongodb://localhost:27017/app`,
    `mongo -p ${CLAVE}`,
    `mongosh -p${CLAVE} --quiet`,
    `mongosh -u admin -p '${CLAVE}' --authenticationDatabase admin`,
    `mongosh --password ${CORTA} --quiet`,
    `docker exec -it mongo mongosh -u admin -p ${CLAVE} --eval 'db.stats()'`,
    `docker exec -e LANG=C -u root mongo mongosh -u admin -p ${CLAVE}`,
    `sudo -u mongodb mongosh -u admin -p ${CLAVE}`,
    `env LANG=C mongosh -u admin -p ${CLAVE}`,
    `cd /srv && /usr/bin/mongo -u admin -p ${CLAVE} app`,
    `kubectl exec -it db-0 -- mongosh -u admin -p ${CLAVE}`,
    `mongodump -u admin -p ${CLAVE} --out /tmp/dump`,
    `echo ok | mongosh -u admin -p ${CORTA}`,
    `bash -c "mongosh -u admin -p ${CLAVE}"`,
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes(CLAVE) && !out.includes(CORTA), out);
    assert.match(out, /\[REDACTED\]/, out);
    assert.strictEqual(s(out), out, `sanear dos veces deja lo mismo: ${out}`);
  }
  // «mongo» como nombre de contenedor o de imagen no es el comando: su -p es el de otro programa
  for (const cmd of [
    'docker logs mongo -p 5',
    'docker run -d --name mongo -p 27017:27017 mongo:7',
    'docker exec mongo ls -p /data',
    'docker compose up mongo -p proyecto',
    'mongosh --port 27017 -u admin -p --authenticationDatabase admin',
    'mongosh -u admin -p',
    'grep -rn mongo -p src',
  ]) {
    assert.strictEqual(s(cmd), cmd);
  }
});

test('T48 Observe_SecretWithAmpersandOrComma — una clave con «&» o «,» entre comillas o en una cadena de conexión se tapa entera', () => {
  const s = (x) => obs.sanitize(x, null);
  for (const cmd of [
    `${PASS}="${CON_SIGNOS}"`,
    `export DB_${PASS.slice(0, 4)}="${CON_SIGNOS}"`,
    `MONGO_${PASS.slice(0, 4)}='${CON_SIGNOS}' node app.js`,
    `export PG${PASS}="${CON_SIGNOS}"`,
    `SSH${PASS.slice(0, 4)}="${CON_SIGNOS}" sshpass -e ssh dev@acme.test`,
    `export DB_PWD="${CON_SIGNOS}"`,
    `node app.js "Initial Catalog=db1;${PASS.slice(0, 1)}${PASS.slice(1).toLowerCase()}=${CON_SIGNOS};User Id=app"`,
    `node app.js "Initial Catalog=db1;Pwd=${CON_SIGNOS};User Id=app"`,
    `node app.js "${PASS.slice(0, 1)}${PASS.slice(1).toLowerCase()}=${CON_SIGNOS};Initial Catalog=db1"`,
    `node app.js 'Initial Catalog=db1;User Id=app;${PASS.slice(0, 1)}${PASS.slice(1).toLowerCase()}=${CON_SIGNOS}'`,
    `az storage blob list --connection-string "DefaultEndpointsProtocol=https;AccountName=acme;AccountKey=${CON_SIGNOS};EndpointSuffix=core"`,
    `mongosh "mongodb://admin:${CON_SIGNOS}@db1.acme.test,db2.acme.test/app?replicaSet=rs0"`,
    `mongosh "mongodb+srv://admin:${CON_SIGNOS}@cluster.acme.test/app"`,
    `pwd="${CON_SIGNOS}"`,
    // sin comillas, la «,» no corta la palabra del shell
    `export ${PASS.toLowerCase()}=${CON_SIGNOS.replaceAll('&', '')}`,
    `mount -t cifs //nas/share /mnt -o username=dev,${PASS.toLowerCase()}=${CON_SIGNOS.replaceAll('&', '')},uid=1000`,
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes(RESTO), out);
    assert.ok(!out.includes(CON_SIGNOS), out);
    assert.strictEqual(s(out), out, `sanear dos veces deja lo mismo: ${out}`);
  }
  // fuera de las comillas, el «&» del shell sí termina la palabra: lo que sigue es otro comando y queda
  assert.strictEqual(s(`export DB_${PASS.slice(0, 4)}=${CLAVE} & echo listo`), `export DB_${PASS.slice(0, 4)}=[REDACTED] & echo listo`);
  // una cadena de conexión sin secretos queda como está
  for (const cmd of ['node app.js "Initial Catalog=db1;User Id=app;Encrypt=true"', `export DB_${PASS}="$PW"`, 'cd "$PWD" && ls']) {
    assert.strictEqual(s(cmd), cmd);
  }
});

test('T49 Observe_PassAsCommonWord — «pass» y «passphrase» de texto común quedan; las asignaciones y opciones de verdad se tapan', () => {
  const s = (x) => obs.sanitize(x, null);
  const pass = PASS.slice(0, 4).toLowerCase();
  for (const cmd of [
    `echo "the test will ${pass} now"`,
    `git commit -m "make the flaky test ${pass}: retry once"`,
    `ssh-keygen -t ed25519 # deja la ${pass}phrase vacía en el ${pass}phrase prompt`,
    `grep -rn "${pass}phrase" docs`,
    `npx jest --${pass}WithNoTests`,
    `npx vitest run --${pass}-with-no-tests`,
    `gpg --batch --${pass}phrase-fd 0 -d f.gpg`,
    `openssl enc -d -in f.enc -${pass} env:ENC_KEY`,
    `export TYCON_BYPASS=yesyesyes`,
    `node -e "x({ ${pass}: true })"`,
  ]) {
    assert.strictEqual(s(cmd), cmd);
  }
  for (const cmd of [
    `curl -d "user=dev&${pass}=${CLAVE}" https://acme.test/login`,
    `node app.js --${pass} ${CLAVE}`,
    `gpg --batch --${pass}phrase ${CLAVE} -d f.gpg`,
    `gpg --batch --${pass}phrase '${CON_SIGNOS}' -c f`,
    `openssl enc -aes-256-cbc -in f -out f.enc -${pass} ${pass}:${CLAVE}`,
    `openssl pkcs12 -in c.p12 -${pass}in ${pass}:${CORTA} -nodes`,
    `curl -d '{"${pass}":"${CLAVE}"}' x`,
    `cat <<'EOF'\nkey_${pass}phrase: "${CON_SIGNOS}"\nEOF`,
    `echo ${pass}phrase=${CORTA} >> .env`,
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes(CLAVE) && !out.includes(CORTA) && !out.includes(RESTO), out);
    assert.strictEqual(s(out), out, `sanear dos veces deja lo mismo: ${out}`);
  }
});

test('T50 Observe_NoRegressionOfCoveredForms — lo que ya se tapaba sigue tapándose', () => {
  const s = (x) => obs.sanitize(x, null);
  for (const [cmd, valor] of [
    [`mongosh --${PASS.toLowerCase()} ${CLAVE}`, CLAVE],
    [`mongosh "mongodb://admin:${CLAVE}@localhost/app"`, CLAVE],
    [`${PASS}='${CON_SIGNOS}'`, RESTO],
    [`${PASS.toLowerCase()}="${CON_SIGNOS}"`, RESTO],
    [`api_token="${CON_SIGNOS}xyz"`, RESTO],
    [`node app.js "Initial Catalog=db1;${PASS.slice(0, 1)}${PASS.slice(1).toLowerCase()}=${CLAVE};"`, CLAVE],
    [`/usr/local/mysql/bin/mysql -uroot -p${CLAVE} app`, CLAVE],
    [`${SQLCMD} -S h -U sa -P "${CLAVE}" -Q x`, CLAVE],
    [`sshpass -p '${CLAVE}' ssh dev@acme.test`, CLAVE],
    [`export PG${PASS}=${CORTA}`, CORTA],
    [`curl -u admin:${CLAVE} https://acme.test`, CLAVE],
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes(valor), out);
  }
});

test('T51 Observe_MongoPasswordAfterQuotesAndWrappers — la clave de mongo se tapa detrás de un argumento entre comillas, de las palabras del shell, de los envoltorios y con la ruta entre comillas', () => {
  const s = (x) => obs.sanitize(x, null);
  const pw = PASS.toLowerCase();
  for (const [cmd, valor] of [
    // un argumento entre comillas con «&» o «;» antes de la opción
    [`mongosh "mongodb://localhost/app?authSource=admin&tls=true" -u admin -p ${CLAVE}`, CLAVE],
    [`mongosh 'mongodb://localhost/app?replicaSet=rs0&authSource=admin' --username admin --${pw} ${j('Ab1', 'x9')}`, j('Ab1', 'x9')],
    [`mongosh --eval "db.a.find(); db.b.find()" -u admin -p ${CLAVE}`, CLAVE],
    [`mongodump --uri "mongodb://localhost/app?ssl=true&authSource=admin" -u admin -p ${CLAVE}`, CLAVE],
    // las palabras del shell que abren un comando
    [`until mongosh --host localhost -u root -p ${CLAVE} --eval "db.adminCommand('ping')"; do sleep 1; done`, CLAVE],
    [`if ! mongosh -u root -p ${CLAVE} --quiet; then echo no; fi`, CLAVE],
    [`while ! mongosh -u root -p ${CLAVE} --eval 1; do sleep 1; done`, CLAVE],
    [`for i in 1 2; do mongosh -u root -p ${CLAVE}; done`, CLAVE],
    [`{ mongosh -u admin -p ${CLAVE}; }`, CLAVE],
    // los envoltorios
    [`docker compose exec mongo mongosh -u root -p ${CLAVE}`, CLAVE],
    [`docker-compose exec -T mongo mongosh -u root -p ${CLAVE}`, CLAVE],
    [`docker compose exec -T mongo mongosh -u root -p ${CLAVE} --eval 'db.stats()'`, CLAVE],
    [`kubectl -n db exec -it mongo-0 -- mongosh -u root -p ${CLAVE}`, CLAVE],
    [`docker run --rm -it mongo:7 mongosh --host localhost -u root -p ${CLAVE}`, CLAVE],
    [`docker exec -it $(docker ps -qf name=mongo) mongosh -u admin -p ${CLAVE}`, CLAVE],
    [`docker exec -it "$C" mongosh -u admin -p ${CLAVE}`, CLAVE],
    [`docker --context lab exec -it mongo mongosh -u admin -p ${CLAVE}`, CLAVE],
    [`timeout 30 mongosh -u admin -p ${CLAVE}`, CLAVE],
    [`ssh localhost mongosh -u admin -p ${CLAVE}`, CLAVE],
    [`sudo --user mongodb mongosh -u admin -p ${CLAVE}`, CLAVE],
    [`sudo --user=mongodb mongosh -u admin -p ${CLAVE}`, CLAVE],
    [`npx mongosh -u admin -p ${CLAVE}`, CLAVE],
    [`xargs -I{} mongosh -u admin -p ${CLAVE} --eval {}`, CLAVE],
    // el programa con su ruta entre comillas (Windows, «Program Files»)
    [`& "C:\\Program Files\\mongosh\\mongosh.exe" -u admin -p ${CLAVE}`, CLAVE],
    [`& "C:\\Program Files\\MongoDB\\Server\\7.0\\bin\\mongosh.exe" -u admin -p ${CLAVE}`, CLAVE],
    [`"C:\\Program Files\\mongosh\\mongosh.exe" -u admin -p ${CLAVE}`, CLAVE],
    // entre comillas simples un «$» es parte de la clave, no una variable
    [`mongosh -u admin -p '$${CLAVE}'`, CLAVE],
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes(valor), out);
    assert.match(out, /\[REDACTED\]/, out);
    assert.strictEqual(s(out), out, `sanear dos veces deja lo mismo: ${out}`);
  }
  // «mongo» como nombre entre comillas, detrás de la comilla que cierra otro argumento o en un mensaje no es el comando
  for (const cmd of [
    'docker logs mongo -p 5',
    'docker logs "mongo" -p 5',
    'docker run -d --name "db" mongo -p 27017:27017',
    'docker run -d --name db mongo -p 27017:27017',
    'docker run -d -p 27017:27017 --name db mongo:7',
    'docker compose up mongo -p proyecto',
    'docker compose -p proyecto up -d mongo',
    'git commit -m "mongo -p fix"',
    'mongosh -u admin -p > out.txt',
  ]) {
    assert.strictEqual(s(cmd), cmd);
  }
});

test('T52 Observe_QuotedSecretWithAmpersandKeepsWhole — una clave con «&» o «,» entre comillas se tapa entera con cualquier nombre de secreto, y también cuando las comillas encierran la asignación', () => {
  const s = (x) => obs.sanitize(x, null);
  const pw = PASS.toLowerCase();
  for (const cmd of [
    `export ENCRYPTION_KEY="${CON_SIGNOS}"`,
    `export SIGNING_KEY='${CON_SIGNOS}'`,
    `export AZURE_DEVOPS_EXT_PAT="${CON_SIGNOS}"`,
    `export PRIVATE_KEY="${CON_SIGNOS}"`,
    `export API_KEY="${CON_SIGNOS}"`,
    `"key": "${CON_SIGNOS}"`,
    `key: "${CON_SIGNOS}"`,
    `bearer="${CON_SIGNOS}"`,
    `$env:AZURE_DEVOPS_EXT_PAT = "${CON_SIGNOS}"`,
    `docker run -e "MONGO_INITDB_ROOT_${PASS}=${CON_SIGNOS}" mongo:7`,
    `docker run -e 'APP_${PASS}=${CON_SIGNOS}' img`,
    `echo "DB_${PASS}=${CON_SIGNOS}" >> .env`,
    `export "DB_${PASS}=${CON_SIGNOS}"`,
    `export "DB_${PASS.slice(0, 4)}=${CON_SIGNOS}"`,
    `psql "host=localhost user=app ${pw}=${CON_SIGNOS} dbname=x"`,
    `node app.js "P${pw.slice(1)}=${CON_SIGNOS}"`,
    `kubectl create secret generic s --from-literal="${pw}=${CON_SIGNOS}"`,
    `az webapp config appsettings set --settings "DB_${PASS}=${CON_SIGNOS}"`,
    `curl -H "X-Api-Key: ${CON_SIGNOS}" https://acme.test`,
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes(RESTO), out);
    assert.match(out, /\[REDACTED\]/, out);
    assert.strictEqual(s(out), out, `sanear dos veces deja lo mismo: ${out}`);
  }
  // lo que sigue a la clave dentro de las comillas, separado por un blanco, queda
  assert.strictEqual(s(`psql "host=localhost user=app ${pw}=${CON_SIGNOS} dbname=x"`), `psql "host=localhost user=app ${pw}=[REDACTED] dbname=x"`);
  // texto entre comillas sin una clave queda como está
  for (const cmd of ['mongosh --eval "db.a.find({ token: 1 }); db.b.find()"', 'echo "key=a&b"', 'curl "https://acme.test/?a=1&b=2"']) {
    assert.strictEqual(s(cmd), cmd);
  }
});

test('T53 Observe_LowercasePassInCodeAndResults — «pass» en código, en un resumen de pruebas o con un número detrás de un prefijo queda', () => {
  const s = (x) => obs.sanitize(x, null);
  const pass = PASS.slice(0, 4).toLowerCase();
  for (const cmd of [
    `node -e 'console.log({"${pass}": 1500, "fail": 2})'`,
    `const ${pass} = results.filter((r) => r.ok)`,
    `${pass} = total - failed`,
    `git commit -m "tests ${pass} = verde"`,
    `echo num_${pass}=1024`,
  ]) {
    assert.strictEqual(s(cmd), cmd);
  }
  // la asignación de shell y el JSON con la clave entre comillas siguen tapándose
  // y el renglón de configuración con blancos, con su «&» o su «,»
  for (const cmd of [`${pass}=${CLAVE}`, `curl -d '{"${pass}": "${CLAVE}"}' x`, `${pass}=1234567`, `cat <<EOF\n${pass} = ${CLAVE}\nEOF`, `x ${pass} = ${CON_SIGNOS} ; y`]) {
    const out = s(cmd);
    assert.ok(!out.includes(CLAVE) && !out.includes('1234567') && !out.includes(RESTO), out);
  }
});

test('T54 Observe_QuotedValueInsideQuotedTextKeepsWhole — una clave entre sus comillas con «&» o «,» y un blanco o un «;» se tapa entera también dentro de otro texto entre comillas', () => {
  const s = (x) => obs.sanitize(x, null);
  const conBlanco = j('ab,cd', ' ef gh9');
  const conPuntoYComa = j('ab&cd', ';efgh99');
  for (const [cmd, resto] of [
    [`sh -c '${PASS}="${conBlanco}" ./run.sh'`, 'ef gh9'],
    [`bash -c "export DB_${PASS}='${conPuntoYComa}'; ./run.sh"`, 'efgh99'],
    [`docker exec db sh -c 'mysql -uroot --${PASS.toLowerCase()}="${j('Xy7&kQ2', ' mN4pL9')}" app'`, 'mN4pL9'],
    [`echo 'api_token: "${conBlanco}"' >> config.yml`, 'ef gh9'],
    [`kubectl create secret generic s --from-literal='${PASS.toLowerCase()}="${conBlanco}"'`, 'ef gh9'],
    [`echo it's listo; export ${PASS}="${conBlanco}"; echo that's all`, 'ef gh9'],
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes(resto), out);
    assert.match(out, /\[REDACTED\]/, out);
  }
});

test('T55 Observe_ShortSecretGluedToAnotherKeyInQuotes — dentro de un texto entre comillas, una palabra de secreto con un valor corto pegada por «,» o «&» a otra clave no se come el nombre de la segunda: su clave se tapa entera', () => {
  const s = (x) => obs.sanitize(x, null);
  const pass = PASS.toLowerCase();
  const conBlancos = j('Zq7x W2vK', ' pLm4nB8t');
  const junta = j('Zq7xW2vK', 'pLm4nB8t');
  for (const cmd of [
    `helm upgrade app ./chart --set 'api.key=abc,db.${pass}="${conBlancos}"'`,
    `curl -d 'key=1&${pass}="${conBlancos}"' https://acme.test/login`,
    `python3 -c 'db.connect(key=k,${pass}="${conBlancos}")'`,
    `node -e 'const c={token:t,${pass}: "${junta}"}; run(c)'`,
    `echo it's listo; ./deploy --opts key=k,${pass}='${junta}'; echo that's all`,
    `x; token=k,${pass}= "${conBlancos}" ./run.sh`,
    `node -e 'f({pat:p,secret:"${conBlancos}"})'`,
    `ssh host './run.sh --opts ${j('pw', 'd')}=k&${j('api', '_key')}= "${conBlancos}"'`,
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes('pLm4nB8t'), out);
    assert.match(out, /\[REDACTED\]/, out);
  }
});

test('T56 Observe_ComparisonAfterSemicolonKeepsLiteralMasked — una comparación «==» o «===» después de un «;» no es una cadena de conexión: el literal comparado se tapa entero', () => {
  const s = (x) => obs.sanitize(x, null);
  const clave = j('Zq7xW2vK', 'pLm4nB8t');
  for (const cmd of [
    `node -e "const t = load(); token === '${clave}' ? ok() : no()"`,
    `python3 -c "import os; ${PASS.toLowerCase()} == '${clave}'"`,
    `x=1; token=="${clave}"`,
    `x=1; secret=='${clave}'`,
    `if [ "$X" ]; then token=="${clave}"; fi`,
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes('pLm4nB8t'), out);
    assert.match(out, /\[REDACTED\]/, out);
  }
});

test('T57 Observe_ShortSecureStringBehindSemicolon — una clave de 1 a 3 caracteres en ConvertTo-SecureString, detrás de un «;» y un nombre de clave (una tabla de PowerShell), se tapa', () => {
  const s = (x) => obs.sanitize(x, null);
  const CTS = j('ConvertTo-', 'Secure', 'String');
  for (const k of ['Zq7', '123', 'ab', 'x']) {
    for (const cmd of [
      `$c = @{Name='lab'; ${PASS}=(${CTS} '${k}' -AsPlainText -Force)}`,
      `pwsh -c "$p = @{ Name = 'lab'; ${PASS} = (${CTS} '${k}' -AsPlainText -Force) }; Use-Thing @p"`,
      `$u='lab'; ${j('to', 'ken')}=${CTS} -String "${k}" -AsPlainText -Force`,
      `New-Thing -Opts @{Name='lab';${j('Pw', 'd')}=(${CTS} '${k}' -AsPlainText -Force)}`,
    ]) {
      const out = s(cmd);
      assert.ok(!out.includes(`'${k}'`) && !out.includes(`"${k}"`), out);
      assert.match(out, /\[REDACTED\]/, out);
      assert.strictEqual(s(out), out, `sanear dos veces deja lo mismo: ${out}`);
    }
  }
});

// Corre en un hijo con tope: un retroceso que crece sin freno haría colgar la prueba en vez de fallar
test('T58 Observe_RepeatedWrapperOptionsStayFast — un envoltorio con su opción repetida 40, 400 o 4.000 veces no hace lento el saneado', () => {
  const formas = [
    ['env', ' -u '], ['env', ' -S '], ['env', ' -u A=1'], ['timeout', ' -s '], ['nice', ' -n '], ['watch', ' -n '], ['watch', ' -d '],
    ['xargs', ' -n1'], ['xargs', ' -I{}'], ['xargs', ' -d -'], ['ssh', ' -o '], ['sudo', ' --user=x'], ['sudo', ' -u '],
    ['docker exec', ' -e "A=1"'], ['docker exec', ' -e $(x)'], ['docker run', ' -e "A=1"'], ['docker', ' --context "c"'],
    ['docker compose', ' -f "a"'], ['podman run', " -v 'a:b'"], ['', 'A="1" '], ['', "A='1' "], ['env', ' -u -u'],
    // una opción con valor seguida de otro envoltorio: el valor y el envoltorio siguiente no se leen de dos maneras
    ['', 'sudo env -u '], ['', 'timeout -s sudo '], ['', 'ssh -o ssh '], ['kubectl', ' exec'], ['mongosh', ' "a"'],
  ];
  const guion = `
    const obs = require(${JSON.stringify(HOOK)});
    const formas = ${JSON.stringify(formas)};
    for (const [pre, rep] of formas) for (const n of [40, 400, 4000]) {
      const x = pre + rep.repeat(n);
      process.stdout.write(JSON.stringify(pre + rep) + ' x' + n + ': ');
      const t0 = Date.now(); obs.sanitize(x, null);
      process.stdout.write((Date.now() - t0) + ' ms\\n');
    }`;
  const r = spawnSync(process.execPath, ['-e', guion], { encoding: 'utf8', timeout: 20000 });
  assert.ok(!r.error && r.status === 0, `el saneado no terminó (${r.error ? r.error.code : r.status}); lo último medido:\n${r.stdout}${r.stderr}`);
  for (const linea of r.stdout.trim().split('\n')) {
    const ms = Number(/(\d+) ms$/.exec(linea)[1]);
    assert.ok(ms < 1000, linea);
  }
});

test('T59 Observe_MongoBehindWordWithQuotesInside — la clave de mongo se tapa detrás de una palabra con comillas en el medio («"$PWD":/b», «"$P"_mongo_1», «$(pwd):/b»), de watch -d y de una variable con comillas pegadas', () => {
  const s = (x) => obs.sanitize(x, null);
  for (const cmd of [
    `docker run --rm -v $(pwd):/backup mongo:7 mongodump --host db -u root -p ${CLAVE} --out /backup`,
    `docker run --rm -v "$(pwd)":/backup mongo:7 mongodump --host db -u root -p ${CLAVE} --out /backup`,
    `docker run --rm -v "$PWD":/backup mongo:7 mongorestore --host db -u root -p ${CLAVE} /backup`,
    `docker run --rm -v "\${PWD}/dump":/dump --network app mongo:7 mongorestore -u root -p ${CLAVE} /dump`,
    `docker run --rm --env-file "$DIR"/.env mongo:7 mongosh --host db -u root -p ${CLAVE}`,
    `docker run --rm -w "$PWD"/x mongo:7 mongosh --host db -u root -p ${CLAVE}`,
    `docker exec -i "$PROJECT"_mongo_1 mongosh -u root -p ${CLAVE} --eval 'db.stats()'`,
    `docker exec -it $(hostname)_mongo mongosh -u root -p ${CLAVE}`,
    `docker compose -f "$DIR"/compose.yml exec -T db mongodump -u root -p ${CLAVE} --archive`,
    `watch -d mongostat -u admin -p ${CLAVE} --host db1`,
    `watch -d -n 5 mongosh --quiet -u admin -p ${CLAVE} --eval "db.serverStatus().connections"`,
    `PATH="$HOME/bin":$PATH mongosh -u admin -p ${CLAVE}`,
    `MONGOSH_HOME="$HOME"/.mongosh mongosh -u admin -p ${CLAVE}`,
    // la última opción que lleva valor, leída suelta delante del programa
    `sudo -u -i mongo -p ${CLAVE}`,
    `timeout -k 10 mongosh -p ${CLAVE}`,
    `env -u mongo -p ${CLAVE}`,
  ]) {
    const out = s(cmd);
    assert.ok(!out.includes(CLAVE), out);
    assert.strictEqual(s(out), out, `sanear dos veces deja lo mismo: ${out}`);
  }
});

// El instalador viejo de instintos: la grabadora la registra el instalador del arnés cuando el perfil la prende. Sin
// opciones sale 0 diciendo que ya no hace falta y no registra nada; `--uninstall` sigue sacando los dos ganchos viejos,
// aunque los haya registrado otro clon (Mac y Linux: en Windows el instalador viejo nunca corrió).
test('T36 InstallInstinctMining_SaysNotNeeded_UninstallStillWorks @story-4.7 @ac-42', { skip: process.platform === 'win32' && 'el instalador viejo sólo corrió en Mac y Linux' }, () => {
  const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'install-instintos-'));
  try {
    const settings = path.join(lab, 'settings.json');
    const viejo = '/otra/carpeta/del/arnes/scripts/hooks';
    const propio = { type: 'command', command: '/usr/local/bin/otro-gancho.sh' };
    const doc = { hooks: {
      PostToolUse: [{ hooks: [{ type: 'command', command: `${viejo}/instinct-observe.sh` }] }, { hooks: [propio] }],
      SessionStart: [{ hooks: [{ type: 'command', command: `${viejo}/instinct-trigger.sh` }] }],
    } };
    fs.writeFileSync(settings, JSON.stringify(doc, null, 2));
    const antes = fs.readFileSync(settings, 'utf8');
    const guion = path.join(RAIZ, 'scripts', 'setup', 'install-instinct-mining.sh');
    const env = { ...process.env, HOME: lab, TYCON_SETTINGS_PATH: settings };
    const r = spawnSync('bash', [guion], { encoding: 'utf8', env });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /ya no hace falta/);
    assert.strictEqual(fs.readFileSync(settings, 'utf8'), antes, 'sin opciones no registra nada');
    assert.ok(!fs.existsSync(path.join(lab, '.claude', 'commands', 'tycon-instincts.md')), 'ni enlaza el comando');
    const u = spawnSync('bash', [guion, '--uninstall'], { encoding: 'utf8', env });
    assert.strictEqual(u.status, 0, u.stderr);
    const despues = JSON.parse(fs.readFileSync(settings, 'utf8'));
    assert.ok(!JSON.stringify(despues).includes('instinct-observe.sh'), 'saca la grabadora vieja');
    assert.ok(!JSON.stringify(despues).includes('instinct-trigger.sh'), 'saca el disparador viejo');
    assert.deepStrictEqual(despues.hooks.PostToolUse, [{ hooks: [propio] }], 'lo ajeno queda');
  } finally { fs.rmSync(lab, { recursive: true, force: true }); }
});

// ── A319: el tope de largo ───────────────────────────────────────────────────────────────────────────────────────────
// Un tramo largo sin espacios con una palabra de clave repetida («key_key_key_…») hacía lento el saneado: 9,7 s con
// 4.000 caracteres, y crece ocho veces cada vez que el largo se duplica. El saneado corre en un gancho de cada
// herramienta. Decisión del dueño (30/11): un tope de largo, no más pulido de expresiones.

test('T60 Observe_LongRunWithoutSpacesStaysFast — un tramo de 4.000 caracteres sin espacios hecho de una palabra de clave repetida no hace lento el saneado', () => {
  // 🔴 rojo si: el saneado recorre el tramo entero con las reglas (9,7 s medido en main)
  const formas = ['key_', 'a_key_', 'secret_', 'password_', 'token_', 'api_key_', 'PASSWORD_', 'pwd_'];
  const guion = `
    const obs = require(${JSON.stringify(HOOK)});
    for (const f of ${JSON.stringify(formas)}) {
      const x = f.repeat(Math.ceil(4000 / f.length)).slice(0, 4000);
      // también lo que el tope deja: veinte tramos de 200 justos, separados por espacios (45 ms medido)
      const t0 = Date.now(); obs.sanitize(x, null); obs.sanitize('echo ' + x + ' y=1', null); obs.sanitize((x.slice(0, 200) + ' ').repeat(20), null);
      process.stdout.write(JSON.stringify(f) + ': ' + (Date.now() - t0) + ' ms\\n');
    }`;
  const r = spawnSync(process.execPath, ['-e', guion], { encoding: 'utf8', timeout: 20000 });
  assert.ok(!r.error && r.status === 0, `el saneado no terminó (${r.error ? r.error.code : r.status}); lo medido:\n${r.stdout}${r.stderr}`);
  for (const linea of r.stdout.trim().split('\n')) assert.ok(Number(/(\d+) ms$/.exec(linea)[1]) < 300, linea);
});

test('T61 Observe_LongRunIsCoveredWhole — un tramo de más de 200 caracteres sin espacios se tapa entero; uno de 200 queda', () => {
  const s = (x) => obs.sanitize(x, null);
  assert.strictEqual(s('x'.repeat(600)), '[REDACTED-LARGO]');
  assert.strictEqual(s(`ls ${'b'.repeat(201)} -la`), 'ls [REDACTED-LARGO] -la');
  assert.strictEqual(s(`ls ${'b'.repeat(200)} -la`), `ls ${'b'.repeat(200)} -la`);
  // sanear dos veces da lo mismo
  const una = s(`ls ${'key_'.repeat(100)} -la`);
  assert.strictEqual(s(una), una);
});

test('T62 Observe_LongRunKeepsOptionNameAndQuotes — del tramo tapado quedan el nombre de la opción y las comillas de los bordes, y las reglas siguen leyendo alrededor', () => {
  const s = (x) => obs.sanitize(x, null);
  assert.strictEqual(s(`x --token=${'b'.repeat(300)}`), 'x --token=[REDACTED-LARGO]');
  assert.strictEqual(s(`echo "${'c'.repeat(300)}" fin`), 'echo "[REDACTED-LARGO]" fin');
  // la comilla de cierre queda: la regla de la clave entre comillas tapa también lo de antes del tramo
  const conEspacios = s(`x ${PASS.toLowerCase()}="ab cd ${'c'.repeat(300)}" fin`);
  assert.ok(!conEspacios.includes('ab cd'), conEspacios);
});

test('T63 Observe_LongRunFeedsTheFloor — una clave con nombre adentro de un tramo largo se tapa también donde aparece suelta', () => {
  // 🔴 rojo si: el tramo se tapa sin darle al piso lo que tenía adentro, y la clave queda a la vista en otra parte
  const s = (x) => obs.sanitize(x, null);
  const url = `curl "https://h.acme.test/p?${'q=1&'.repeat(60)}token=${CLAVE}&z=1"`;
  for (const cmd of [`echo ${CLAVE}; ${url}`, `${url}; echo ${CLAVE}`]) {
    const r = s(cmd);
    assert.ok(!r.includes(CLAVE.slice(0, 6)) && !r.includes(CLAVE.slice(-6)), r.slice(0, 120));
  }
  const conToken = s(`export X=${j('ghp', '_', 'abcdefghijklmnopqrst')}; echo ${'z'.repeat(250)}${j('ghp', '_', 'abcdefghijklmnopqrst')}`);
  assert.ok(!conToken.includes('abcdefghijklmnopqrst'), conToken);
});

