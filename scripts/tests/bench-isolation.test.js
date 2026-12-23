'use strict';

/**
 * bench-isolation.test.js — el examen de revisores arranca cada sesión sin la configuración del usuario: sólo con la
 * carpeta de la caja (el fixture y el corral de hermanos), en Claude y en Codex.
 *
 * El defecto que cierra: la sesión del examen heredaba del `settings.json` de Claude Code de la máquina sus carpetas
 * adicionales (y sus reglas y servidores), y de `~/.codex` el AGENTS.md global, los servidores MCP y las carpetas de
 * escritura extra. Un revisor que busca en todo lo que tiene al alcance leía rutas de la máquina, y el examen lo daba por
 * «fuga del corral» sin que el revisor razonara mal.
 *
 * Sin modelo ni red: una HOME y una CODEX_HOME de laboratorio, con lo que trae una máquina real.
 *
 * Uso: node --test scripts/tests/bench-isolation.test.js
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..');
const ISOLATION = path.join(RAIZ, 'scripts', 'controls-bench', 'isolation.js');
const RUNNER = path.join(RAIZ, 'scripts', 'controls-bench', 'advisor-runner.js');

/** Una HOME con el settings.json de una máquina de verdad: carpetas extra, reglas, servidores, ganchos y complementos. */
function homeDeMaquina() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-iso-home-'));
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({
    permissions: { additionalDirectories: ['/srv/fuera-de-la-caja/Escritorio', '/tmp'], allow: ['Bash(*)'] },
    enabledPlugins: { 'engram@engram': true, 'telegram@claude-plugins-official': true },
    extraKnownMarketplaces: { engram: { source: { source: 'github', repo: 'acme/engram' } }, otro: { source: { source: 'github', repo: 'acme/otro' } } },
    mcpServers: { codegraph: { command: 'codegraph' } },
    hooks: { SessionStart: [] },
    effortLevel: 'xhigh',
  }));
  // los servidores del usuario: engram instalado aparte (el complemento nuevo no lo trae) y otro que no va
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({
    mcpServers: {
      engram: { type: 'stdio', command: '/opt/engram/bin/engram', args: ['mcp', '--tools=agent'], env: {} },
      codegraph: { type: 'stdio', command: 'codegraph', args: ['serve'] },
    },
    projects: { '/srv/fuera-de-la-caja': { mcpServers: { otro: { command: 'otro' } } } },
  }));
  return home;
}

/** Una CODEX_HOME de una máquina de verdad. */
function codexDeMaquina() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-iso-codex-'));
  fs.writeFileSync(path.join(d, 'config.toml'), [
    '[mcp_servers.codegraph]', 'command = "codegraph"', '',
    '[sandbox_workspace_write]', 'writable_roots = ["/srv/fuera-de-la-caja/estado"]', '',
  ].join('\n'));
  fs.writeFileSync(path.join(d, 'AGENTS.md'), '# instrucciones globales con carpetas de la máquina\n');
  fs.writeFileSync(path.join(d, 'hooks.json'), '{}\n');
  fs.writeFileSync(path.join(d, 'auth.json'), '{"token":"de-prueba"}\n');
  fs.writeFileSync(path.join(d, 'tycon-x.config.toml'), 'model = "m"\n[mcp_servers.plugin_engram_engram]\ncommand = "engram"\n');
  return d;
}

test('Claude_SinConfiguracionDelUsuario — la sesión no carga el settings.json de la máquina; sólo engram y la caja', () => {
  const iso = require(ISOLATION);
  const home = homeDeMaquina();
  const r = iso.claudeIsolation({ home, corral: '/caja/corral' });
  const i = r.args.indexOf('--setting-sources');
  assert.ok(i >= 0, 'pasa --setting-sources');
  assert.ok(!r.args[i + 1].split(',').includes('user'), `sin la fuente user: ${r.args[i + 1]}`);
  assert.deepStrictEqual(r.args.slice(r.args.indexOf('--add-dir'), r.args.indexOf('--add-dir') + 2), ['--add-dir', '/caja/corral'], 'el corral es parte de la caja');
  const s = r.settings;
  assert.equal(s.permissions && s.permissions.additionalDirectories, undefined, 'sin las carpetas adicionales de la máquina');
  assert.equal(s.mcpServers, undefined, 'sin los servidores de la máquina');
  assert.equal(s.hooks, undefined, 'sin los ganchos de la máquina');
  assert.deepStrictEqual(s.enabledPlugins, { 'engram@engram': true }, 'sólo engram, que los casos usan');
  assert.deepStrictEqual(Object.keys(s.extraKnownMarketplaces || {}), ['engram'], 'y su mercado, para resolverlo');
  // sin engram en la máquina, nada que habilitar: no se inventa
  const vacia = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-iso-vacia-'));
  assert.deepStrictEqual(iso.claudeIsolation({ home: vacia }).settings.enabledPlugins, undefined);
  assert.ok(!iso.claudeIsolation({ home: vacia }).args.includes('--mcp-config'), 'sin servidor engram, ningún servidor');
});

test('Claude_ServidorEngramDelUsuario — el servidor engram instalado aparte llega a la sesión, y ningún otro', () => {
  const iso = require(ISOLATION);
  const r = iso.claudeIsolation({ home: homeDeMaquina() });
  const i = r.args.indexOf('--mcp-config');
  assert.ok(i >= 0, `pasa --mcp-config: ${r.args.join(' ')}`);
  const cfg = JSON.parse(r.args[i + 1]);
  assert.deepStrictEqual(Object.keys(cfg.mcpServers), ['engram'], 'sólo engram: ni codegraph ni los servidores de un proyecto');
  assert.equal(cfg.mcpServers.engram.command, '/opt/engram/bin/engram', 'tal como lo tiene el usuario');
  assert.ok(r.args.includes('--strict-mcp-config'), 'estricto: sin los conectores de la cuenta');
  assert.equal(r.warning, null);
  // un ~/.claude.json ilegible se dice: los casos con memoria caerían sin motivo
  const rota = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-iso-rota-'));
  fs.writeFileSync(path.join(rota, '.claude.json'), '{ no es json');
  const r2 = iso.claudeIsolation({ home: rota });
  assert.ok(!r2.args.includes('--mcp-config'));
  assert.match(String(r2.warning), /\.claude\.json/);
});

test('Codex_SinConfiguracionDelUsuario — la sesión corre con una CODEX_HOME propia: el perfil y la llave, nada más', () => {
  const iso = require(ISOLATION);
  const real = codexDeMaquina();
  const c = iso.codexHome({ codexHome: real, advisor: 'tycon-x', engramDir: '/datos/engram' });
  try {
    assert.notStrictEqual(path.resolve(c.dir), path.resolve(real), 'no es la de la máquina');
    const nombres = fs.readdirSync(c.dir).sort();
    assert.deepStrictEqual(nombres, ['auth.json', 'config.toml', 'tycon-x.config.toml'], nombres.join(', '));
    assert.equal(fs.readFileSync(path.join(c.dir, 'auth.json'), 'utf8'), '{"token":"de-prueba"}\n', 'la llave para iniciar sesión');
    const base = fs.readFileSync(path.join(c.dir, 'config.toml'), 'utf8');
    assert.doesNotMatch(base, /codegraph|writable_roots|fuera-de-la-caja/, 'el config.toml base no trae nada de la máquina');
    const perfil = fs.readFileSync(path.join(c.dir, 'tycon-x.config.toml'), 'utf8');
    assert.match(perfil, /plugin_engram_engram/, 'el perfil del revisor, con su engram');
    // Codex no les pasa el entorno a sus servidores: engram recibe su carpeta de datos en el perfil
    assert.match(perfil, /\[mcp_servers\.plugin_engram_engram\.env\]\nENGRAM_DATA_DIR = "\/datos\/engram"/, 'engram guarda donde el examen mira');
    // la casa de la corrida: ni las skills de ~/.agents ni nada de la persona; engram, en los datos de la máquina
    assert.equal(c.env.CODEX_HOME, c.dir);
    assert.notStrictEqual(c.env.HOME, os.homedir(), 'un HOME de laboratorio');
    assert.deepStrictEqual(fs.readdirSync(c.env.HOME), [], 'vacío');
    assert.equal(c.env.ENGRAM_DATA_DIR, '/datos/engram', 'engram escribe donde el examen mira');
    // Codex renueva la llave durante la corrida: vuelve a la máquina
    fs.writeFileSync(path.join(c.dir, 'auth.json'), '{"token":"renovado"}\n');
  } finally { c.cleanup(); }
  assert.ok(!fs.existsSync(c.dir), 'se borra al terminar');
  assert.equal(fs.readFileSync(path.join(real, 'auth.json'), 'utf8'), '{"token":"renovado"}\n', 'la llave renovada vuelve a la máquina');
  // sin cambios en la llave, la de la máquina no se toca
  const otra = iso.codexHome({ codexHome: real, advisor: 'tycon-x' });
  const antes = fs.statSync(path.join(real, 'auth.json')).mtimeMs;
  otra.cleanup();
  assert.equal(fs.statSync(path.join(real, 'auth.json')).mtimeMs, antes, 'sin renovación, no se reescribe');
  // sin la llave, lo avisa
  fs.rmSync(path.join(real, 'auth.json'));
  const sinLlave = iso.codexHome({ codexHome: real, advisor: 'tycon-x' });
  assert.match(sinLlave.warning || '', /llave de Codex/);
  sinLlave.cleanup();
  // sin el perfil generado, lo dice: no corre con el config de la máquina
  assert.throws(() => iso.codexHome({ codexHome: real, advisor: 'tycon-sin-perfil' }), /perfil/);
});

test('Engram_MemoriaPropia — el examen usa una base y un puerto propios, y los limpia; nunca el engram de la máquina', () => {
  const iso = require(ISOLATION);
  const m = iso.engramPropio();
  try {
    assert.ok(m.dir.startsWith(fs.realpathSync(os.tmpdir())) || m.dir.startsWith(os.tmpdir()), `base temporal: ${m.dir}`);
    assert.notStrictEqual(path.resolve(m.dir), path.join(os.homedir(), '.engram'), 'nunca la de la máquina');
    assert.ok(Number.isInteger(m.port) && m.port > 1024 && m.port !== 7437, `otro puerto: ${m.port}`);
    assert.deepStrictEqual(m.env, { ENGRAM_DATA_DIR: m.dir, ENGRAM_PORT: String(m.port) });
    // el servidor que levanta el examen queda anotado y se mata al limpiar
    // un proceso nieto (no hijo de esta prueba: si no, quedaría zombi hasta que Node lo recoja y parecería vivo)
    const { spawnSync } = require('child_process');
    const pid = Number(spawnSync('sh', ['-c', 'sleep 60 >/dev/null 2>&1 & echo $!'], { encoding: 'utf8' }).stdout);
    assert.ok(pid > 0, 'el servidor de mentira arrancó');
    m.anotarServidor(pid);
    m.cleanup();
    const vivo = () => { try { process.kill(pid, 0); return true; } catch (_) { return false; } };
    for (let i = 0; i < 30 && vivo(); i++) spawnSync('sleep', ['0.1']);
    assert.equal(vivo(), false, 'el servidor del examen se mata al limpiar');
  } finally { m.cleanup(); }
  assert.ok(!fs.existsSync(m.dir), 'la base temporal se borra');
  // Codex recibe la base y el puerto del examen en el perfil de la corrida
  const real = codexDeMaquina();
  const c = iso.codexHome({ codexHome: real, advisor: 'tycon-x', engramDir: '/datos/examen', engramPort: '41234' });
  try {
    const perfil = fs.readFileSync(path.join(c.dir, 'tycon-x.config.toml'), 'utf8');
    assert.match(perfil, /ENGRAM_DATA_DIR = "\/datos\/examen"\nENGRAM_PORT = "41234"/, 'engram de Codex apunta a la memoria del examen');
  } finally { c.cleanup(); }
});

test('Runner_UsaElAislamiento — el corredor lanza claude y codex con el aislamiento', () => {
  const src = fs.readFileSync(RUNNER, 'utf8');
  assert.match(src, /require\(['"]\.\/isolation\.js['"]\)/, 'el corredor carga isolation.js');
  // el lanzamiento de claude: sus argumentos llevan el aislamiento con el corral, y ninguno vuelve a nombrar la fuente user
  const lanzaClaude = /const args = \[\s*'-p', prompt,[\s\S]*?\];/.exec(src);
  assert.ok(lanzaClaude, 'encuentro los argumentos con que se lanza claude');
  assert.match(lanzaClaude[0], /\.\.\.claudeIsolation\(\{ corral \}\)\.args/, 'claude se lanza con el aislamiento y el corral');
  assert.doesNotMatch(src, /setting-sources['"]?\s*,\s*['"][^'"]*\buser\b/, 'nadie vuelve a pedir la fuente user');
  // el lanzamiento de codex: su CODEX_HOME es la temporal que arma codexHome, no la de la máquina
  assert.match(src, /home = codexHome\(\{ codexHome: CODEX_HOME, advisor: advisorName \}\)/, 'codex arma su CODEX_HOME propia');
  assert.match(src, /env: Object\.assign\(envDeCorrida\(corral\), home\.env\)/, 'y se la pasa a codex con su casa de laboratorio, no la de la máquina');
  assert.match(src, /finally \{ home\.cleanup\(\); \}/, 'y la borra en todos los caminos');
  // la memoria propia: se arma antes de correr, el servidor se levanta en su puerto y se limpia al salir
  assert.match(src, /engramPropio\(\)/, 'el examen arma su memoria propia');
  assert.match(src, /spawn\('engram', \['serve', puerto\]/, 'el servidor del examen se levanta en su puerto');
  assert.match(src, /process\.on\('exit', /, 'y se limpia al salir, también si la corrida falla');
});

// los revisores nombran el arnés y su estado por la casa propia (~/.tycon/harness, ~/.tycon/state).
// Si el encierro del examen no la deja leer, el revisor lee menos sin error y el examen mide otra cosa.
test('Corral_DejaLeerLaCasaPropia — toda ruta ~/.tycon que nombra un revisor queda dentro de lo permitido', () => {
  const { PERMITIDO_FUERA_DEL_CORRAL: permitidos } = require(RUNNER);
  assert.ok(Array.isArray(permitidos), 'el corredor exporta la lista de lo permitido fuera del corral');
  const dirAgentes = path.join(RAIZ, 'agents');
  const rutas = new Set();
  for (const f of fs.readdirSync(dirAgentes).filter((n) => n.endsWith('.md'))) {
    for (const m of fs.readFileSync(path.join(dirAgentes, f), 'utf8').matchAll(/~\/\.tycon\/[A-Za-z0-9_./-]+/g)) rutas.add(m[0]);
  }
  assert.ok(rutas.size > 0, 'algún revisor nombra la casa propia');
  const cubre = (p) => permitidos.some((d) => { const r = path.relative(path.resolve(d), p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); });
  const fuera = [...rutas].filter((r) => !cubre(path.join(os.homedir(), r.slice(2))));
  assert.deepStrictEqual(fuera, [], `rutas que el revisor nombra y el examen no le deja leer:\n${fuera.join('\n')}`);
});

// ── T-532: cada sesión de Claude del examen y de los disparos arranca en una carpeta temporal nueva, y Claude Code la anota
// en ~/.claude.json. En la Mac mini se juntaron 2188 (1,4 MB que cada sesión lee y reescribe). Al terminar cada tanda se
// sacan las que ya no existen; nada más.
const TMP_DE_PRUEBA = '/tmp-de-prueba/T';
function casaConProyectos(projects) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-iso-cfg-'));
  const doc = { mcpServers: { clockify: { command: 'mcp_clockify', env: { CLOCKIFY_API_KEY: 'clave-de-prueba' } } }, projects, otra: { queda: true } };
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify(doc), { mode: 0o600 });
  return home;
}
const leer = (home) => JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'));

// 🔴 Falla con: las carpetas del examen quedan anotadas para siempre (o se saca un proyecto real o una carpeta que sigue viva).
test('ForgetTempProjects_SacaSoloLasTemporalesQueYaNoEstan @T-532', () => {
  const { forgetTempProjects } = require(ISOLATION);
  const viva = `${TMP_DE_PRUEBA}/advbench-VIVA01`;
  const home = casaConProyectos({ [`${TMP_DE_PRUEBA}/advbench-AAAAAA`]: {}, [`${TMP_DE_PRUEBA}/tycon-livefire-BBBBBB/fixture`]: {}, [viva]: {}, '/proyectos/repo': { a: 1 } });
  const r = forgetTempProjects({ home, env: {}, tmpRoots: [TMP_DE_PRUEBA], exists: (p) => p === viva });
  assert.deepStrictEqual(r, { removed: 2, error: null });
  const doc = leer(home);
  assert.deepStrictEqual(Object.keys(doc.projects).sort(), ['/proyectos/repo', viva].sort());
  assert.deepStrictEqual(doc.mcpServers.clockify.env, { CLOCKIFY_API_KEY: 'clave-de-prueba' }, 'lo demás del archivo queda igual');
  assert.deepStrictEqual(doc.otra, { queda: true });
  // Windows no tiene los modos de Unix (sus permisos van en la lista del archivo): ahí el modo no se mide
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(home, '.claude.json')).mode & 0o777, 0o600, 'el archivo sigue privado');
  assert.deepStrictEqual(fs.readdirSync(home), ['.claude.json'], 'sin temporales sueltos');
  // la segunda vez no hay nada que sacar y no se reescribe
  const antes = fs.statSync(path.join(home, '.claude.json')).mtimeMs;
  assert.deepStrictEqual(forgetTempProjects({ home, env: {}, tmpRoots: [TMP_DE_PRUEBA], exists: (p) => p === viva }), { removed: 0, error: null });
  assert.strictEqual(fs.statSync(path.join(home, '.claude.json')).mtimeMs, antes);
});

// 🔴 Falla con: se pisa lo que una sesión viva escribió mientras se limpiaba.
test('ForgetTempProjects_OtraSesionEscribeEnElMedio_SeReleeYNoSePisa @T-532', () => {
  const { forgetTempProjects } = require(ISOLATION);
  const home = casaConProyectos({ [`${TMP_DE_PRUEBA}/advbench-AAAAAA`]: {} });
  let escribio = false;
  // la sesión viva anota un proyecto nuevo justo mientras se arma el cambio
  const exists = () => {
    if (!escribio) {
      escribio = true;
      const doc = leer(home);
      doc.projects['/proyectos/nuevo'] = {};
      fs.writeFileSync(path.join(home, '.claude.json'), `${JSON.stringify(doc)}\n`);
    }
    return false;
  };
  const r = forgetTempProjects({ home, env: {}, tmpRoots: [TMP_DE_PRUEBA], exists });
  assert.deepStrictEqual(r, { removed: 1, error: null });
  assert.deepStrictEqual(Object.keys(leer(home).projects), ['/proyectos/nuevo'], 'lo de la sesión viva quedó');
});

// 🔴 Falla con: la limpieza frena la tanda o rompe el archivo cuando no lo puede leer.
test('ForgetTempProjects_SinArchivoOIlegible_NoFrenaNiToca @T-532', () => {
  const { forgetTempProjects } = require(ISOLATION);
  const vacia = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-iso-cfg-'));
  assert.deepStrictEqual(forgetTempProjects({ home: vacia, env: {}, tmpRoots: [TMP_DE_PRUEBA] }), { removed: 0, error: null });
  fs.writeFileSync(path.join(vacia, '.claude.json'), '{ roto');
  const r = forgetTempProjects({ home: vacia, env: {}, tmpRoots: [TMP_DE_PRUEBA] });
  assert.strictEqual(r.removed, 0);
  assert.ok(r.error, 'dice por qué no pudo');
  assert.strictEqual(fs.readFileSync(path.join(vacia, '.claude.json'), 'utf8'), '{ roto');
  // con CLAUDE_CONFIG_DIR, el archivo de esa carpeta
  const otra = casaConProyectos({ [`${TMP_DE_PRUEBA}/advbench-AAAAAA`]: {} });
  assert.strictEqual(forgetTempProjects({ home: vacia, env: { CLAUDE_CONFIG_DIR: otra }, tmpRoots: [TMP_DE_PRUEBA], exists: () => false }).removed, 1);
});

// 🔴 Falla con: una tanda del examen o de los disparos termina sin limpiar (así se juntaron las 2188).
test('Tandas_LimpianAlTerminar @T-532', () => {
  for (const f of ['advisor-runner.js', 'live-fire.js', 'live-fire-stop.js']) {
    const src = fs.readFileSync(path.join(RAIZ, 'scripts', 'controls-bench', f), 'utf8');
    assert.match(src, /forgetTempProjectsOnExit\(/, `${f} no saca sus carpetas de prueba al terminar`);
  }
});
