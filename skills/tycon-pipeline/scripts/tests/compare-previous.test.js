#!/usr/bin/env node
'use strict';
// compare-previous.test.js — el humo comparado (historia 8.167): un comando que el cambio toca se corre con `main` y con
// el cambio, aislados y sin red, y se comparan su código de salida y su salida normalizada.
//
//   T1-T4   el informe: las dos corridas, igual, distinto con el detalle, nuevo
//   T5-T7   aislado de la casa y del repo, sin red, main al día
//   T8-T9   la normalización: lo declarado da igual, lo demás no se esconde
//   T10-T11 topes y limpieza
//   T19-T23 la red por capas, lo que se niega a comparar, el encierro
//   T29-T30, T32-T33  el par de clones por corrida, el tope total, lo que corta el encierro, `{raiz}`
//   P7-P11  lo que encontró el pase adversarial de la 8.243: el orden de la salida y la de error, la carpeta de estado
//           con un enlace, los segundos de un renglón que no es de resumen, el archivo que corre con `node -r`, el
//           nombre de sesión «..» y el informe que no se lee
//
// Correr: node --test skills/tycon-pipeline/scripts/tests/compare-previous.test.js < /dev/null

const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync, spawn } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const CP = path.join(SCRIPTS, 'lib', 'compare-previous.js');
const SMOKE = path.join(SCRIPTS, 'smoke-run.sh');
const cp = () => require(CP);

const tmpDirs = [];
function tmp(prefix) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tmpDirs.push(d);
  return d;
}
after(() => { for (const d of tmpDirs) { try { execFileSync('chmod', ['-R', 'u+w', d]); } catch { /* ya no está */ } fs.rmSync(d, { recursive: true, force: true }); } });

const FECHA = '2026-01-01T10:00:00';
// El repo «real»: con su origin (un repo desnudo), la herramienta en main y el cambio sin commitear.
function laboratorio({ herramienta = 'console.log("hola");\n', cambio = null, sid = 's-cp' } = {}) {
  const base = tmp('cp-lab-');
  const origen = path.join(base, 'origen.git');
  const repo = path.join(base, 'repo');
  const home = path.join(base, 'home');
  fs.mkdirSync(home);
  const g = (cwd, ...a) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA, HOME: home },
  }).trim();
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origen]);
  fs.mkdirSync(repo);
  g(repo, 'init', '-q', '-b', 'main');
  g(repo, 'config', 'user.email', 't@t');
  g(repo, 'config', 'user.name', 't');
  g(repo, 'remote', 'add', 'origin', origen);
  fs.mkdirSync(path.join(repo, 'specs'));
  fs.writeFileSync(path.join(repo, 'specs', 'story-9.7-cmp.md'), ['---', 'story: "9.7"', 'title: "cmp"', 'status: in-progress', '---', ''].join('\n'));
  fs.writeFileSync(path.join(repo, 'tool.js'), herramienta);
  // la carpeta de la corrida (donde va el informe) no viaja, como en un repo con el .gitignore canónico
  fs.writeFileSync(path.join(repo, '.gitignore'), 'ignorado.txt\n.advisors/\n');
  g(repo, 'add', '.');
  g(repo, 'commit', '-qm', 'inicio');
  g(repo, 'push', '-q', 'origin', 'main');
  g(repo, 'checkout', '-q', '-b', 'story/9.7');
  if (cambio !== null) fs.writeFileSync(path.join(repo, 'tool.js'), cambio);
  const state = path.join(home, '.claude', '.tycon-pipeline');
  const runDir = path.join(repo, '.advisors', 'pipeline-runs', '9.7-1');
  fs.mkdirSync(path.join(state, 'active'), { recursive: true });
  fs.writeFileSync(path.join(state, 'active', `${sid}.json`), JSON.stringify({ storyId: '9.7', storyPath: path.join(repo, 'specs', 'story-9.7-cmp.md'), repoPath: repo, runDir, sessionId: sid }));
  const env = (extra = {}) => {
    const e = { ...process.env, HOME: home, USERPROFILE: home, TYCON_HOME: '', CLAUDE_CODE_SESSION_ID: sid, ...extra };
    delete e.NODE_TEST_CONTEXT;
    return e;
  };
  const comparar = (argv, extra = {}, { covers = [], sidPropio = sid, programa = CP } = {}) => {
    const r = spawnSync(process.execPath, [programa, 'humo', '--run-dir', runDir, '--state-dir', state, '--sid', sidPropio,
      ...(covers.length ? ['--covers', covers.join(',')] : []), '--', ...argv], { cwd: repo, encoding: 'utf8', env: env(extra) });
    const informe = cp().leerInforme(runDir);
    return { r, e: informe[informe.length - 1], informe };
  };
  return { base, origen, repo, home, state, runDir, sid, g: (...a) => g(repo, ...a), env, comparar };
}
const node = (...a) => [process.execPath, ...a];

test('T1 Compare_CorreConMainYConElCambio @story-8.167 @ac-1 — smoke-run.sh --compare deja el informe con las dos corridas', () => {
  const L = laboratorio({ cambio: 'console.log("chau");\n' });
  const r = spawnSync('bash', [SMOKE, path.join(L.repo, '.advisors', 'dod-runtime'), path.join(L.repo, 'specs', 'story-9.7-cmp.md'), '--compare', '--', process.execPath, 'tool.js'],
    { cwd: L.repo, encoding: 'utf8', env: L.env() });
  assert.strictEqual(r.status, 0, r.stderr);
  const informe = cp().leerInforme(L.runDir);
  assert.strictEqual(informe.length, 1, r.stderr);
  assert.ok(informe[0].main && informe[0].cambio, JSON.stringify(informe[0]));
});

test('Compare_InputFromFile_BothSidesReadIt — la entrada que recibe el humo desde un archivo la reciben los dos lados', () => {
  // un gancho lee su evento por la entrada: main la imprime tal cual, el cambio en mayúsculas
  const L = laboratorio({
    herramienta: 'process.stdout.write(require("fs").readFileSync(0, "utf8"));\n',
    cambio: 'process.stdout.write(require("fs").readFileSync(0, "utf8").toUpperCase());\n',
  });
  const evento = path.join(L.base, 'evento.txt');
  fs.writeFileSync(evento, 'evento-de-prueba\n');
  const fd = fs.openSync(evento, 'r');
  let r;
  try {
    r = spawnSync('bash', [SMOKE, path.join(L.repo, '.advisors', 'dod-runtime'), path.join(L.repo, 'specs', 'story-9.7-cmp.md'), '--compare', '--', process.execPath, 'tool.js'],
      { cwd: L.repo, encoding: 'utf8', env: L.env(), stdio: [fd, 'pipe', 'pipe'] });
  } finally { fs.closeSync(fd); }
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(`${r.stdout}${r.stderr}`, /EVENTO-DE-PRUEBA/, 'el humo de siempre (el código del cambio) recibe la entrada');
  const informe = cp().leerInforme(L.runDir);
  const e = informe[informe.length - 1];
  assert.strictEqual(e.resultado, 'distinto', `sin la entrada, los dos lados darían igual: ${JSON.stringify(e)}`);
  assert.deepStrictEqual(e.diff[0], { linea: 1, main: 'evento-de-prueba', cambio: 'EVENTO-DE-PRUEBA' });
  // pase adversarial: la entrada por una tubería o un socket (`input:` de Node) no se lee, y se avisa
  const s = spawnSync('bash', [SMOKE, path.join(L.repo, '.advisors', 'dod-runtime'), path.join(L.repo, 'specs', 'story-9.7-cmp.md'), '--compare', '--', process.execPath, 'tool.js'],
    { cwd: L.repo, encoding: 'utf8', env: L.env(), input: 'evento-de-prueba\n' });
  assert.strictEqual(s.status, 0, s.stderr);
  assert.match(s.stderr, /la comparación corre sin ella/, `una entrada que no se copia se dice: ${s.stderr}`);
});

test('T2 Compare_Igual @story-8.167 @ac-2 — mismo código y misma salida: igual', () => {
  const L = laboratorio({ cambio: 'console.log("hola");\n// un comentario\n' });
  const { e } = L.comparar(node('tool.js'));
  assert.strictEqual(e.resultado, 'igual', JSON.stringify(e));
  // con la cobertura del portón puesta: no entra a las corridas (su aviso lleva el número de proceso y daría distinto)
  const conCobertura = L.comparar(node('tool.js'), { NODE_V8_COVERAGE: tmp('cp-cov-') });
  assert.strictEqual(conCobertura.e.resultado, 'igual', JSON.stringify(conCobertura.e));
});

test('T3 Compare_Distinto_TraeElDetalle @story-8.167 @ac-3 — salida 0 contra 1 y una línea distinta', () => {
  const L = laboratorio({ cambio: 'console.log("chau"); process.exitCode = 1;\n' });
  const { e } = L.comparar(node('tool.js'));
  assert.strictEqual(e.resultado, 'distinto');
  assert.deepStrictEqual([e.main.exit, e.cambio.exit], [0, 1]);
  assert.deepStrictEqual(e.diff[0], { linea: 1, main: 'hola', cambio: 'chau' });
});

test('T4 Compare_ComandoNuevo_NoSeCompara @story-8.167 @ac-4 — el guion no está en main', () => {
  const L = laboratorio();
  fs.writeFileSync(path.join(L.repo, 'nuevo.js'), 'console.log(1);\n');
  const { e } = L.comparar(node('nuevo.js'));
  assert.strictEqual(e.resultado, 'nuevo');
  assert.match(e.motivo, /nuevo, no se compara/);
});

test('T5 Compare_Aislado_NoTocaLoReal @story-8.167 @ac-5 — la casa, el árbol, las refs, el stash y la configuración del repo real quedan igual', () => {
  const ensucia = [
    'const fs = require("fs"); const os = require("os"); const path = require("path"); const { execSync } = require("child_process");',
    'console.log("ve-sin-commitear:", fs.existsSync("sin-commitear.txt"));',
    'fs.mkdirSync(path.join(os.homedir(), ".claude"), { recursive: true }); fs.writeFileSync(path.join(os.homedir(), ".claude", "x"), "x");',
    'fs.writeFileSync("arbol.txt", "y"); fs.appendFileSync("sin-commitear.txt", "z");',
    'for (const c of ["git branch -f otra HEAD", "git tag t1", "git update-ref refs/x HEAD", "git -c user.email=a@a -c user.name=a stash -u", "git config user.foo bar"]) { try { execSync(c, { stdio: "ignore" }); } catch (_) {} }',
  ].join('\n');
  const L = laboratorio({ herramienta: ensucia, cambio: `${ensucia}\n` });
  fs.writeFileSync(path.join(L.repo, 'sin-commitear.txt'), 'original\n');
  const foto = () => ({
    refs: L.g('for-each-ref', '--format=%(refname) %(objectname)'), stash: L.g('stash', 'list'), config: fs.readFileSync(path.join(L.repo, '.git', 'config'), 'utf8'),
    status: L.g('status', '--porcelain'), sinCommitear: fs.readFileSync(path.join(L.repo, 'sin-commitear.txt'), 'utf8'),
    casa: fs.readdirSync(L.home).sort().join(','), claude: fs.readdirSync(path.join(L.home, '.claude')).sort().join(','), worktrees: L.g('worktree', 'list'),
  });
  const antes = foto();
  const { e } = L.comparar(node('tool.js'));
  assert.deepStrictEqual(foto(), antes);
  assert.ok(!fs.existsSync(path.join(L.repo, 'arbol.txt')));
  // main no ve el archivo sin commitear; el cambio sí
  assert.strictEqual(e.resultado, 'distinto', JSON.stringify(e));
  assert.ok(e.diff.some((d) => /ve-sin-commitear: false/.test(d.main) && /ve-sin-commitear: true/.test(d.cambio)), JSON.stringify(e.diff));
});

test('T6 Compare_SinRed @story-8.167 @ac-6 — git push y curl dan «usa la red»', () => {
  const L = laboratorio();
  const antes = execFileSync('git', ['-C', L.origen, 'for-each-ref']).toString();
  for (const cmd of ['git push origin HEAD:main', 'curl -s http://example.com']) {
    const { e } = L.comparar(['bash', '-c', cmd]);
    assert.strictEqual(e.resultado, 'no-comparado', JSON.stringify(e));
    assert.match(e.motivo, /usa la red/);
  }
  assert.strictEqual(execFileSync('git', ['-C', L.origen, 'for-each-ref']).toString(), antes, 'el origen no recibió nada');
});

test('T7 Compare_FetchFalla_NoCompara @story-8.167 @ac-7 — sin el fetch de main, no se compara', () => {
  const L = laboratorio();
  L.g('remote', 'set-url', 'origin', path.join(L.base, 'no-existe.git'));
  const { e } = L.comparar(node('tool.js'));
  assert.strictEqual(e.resultado, 'no-comparado');
  assert.match(e.motivo, /sin main al día/);
});

test('T8 Compare_Normaliza_LoDeclarado @story-8.167 @ac-8 — horas ISO, duraciones del arnés, raíces, casas, HEAD, rama y pid', () => {
  const h1 = 'a'.repeat(40);
  const h2 = 'b'.repeat(40);
  const ctx = { raices: ['/c/main', '/c/cambio'], casas: ['/c/casa-main', '/c/casa-cambio'], heads: [h1, h2], ramas: ['compare-main', 'story/9.7'] };
  const a = ['2026-01-01T10:00:00.123Z ok (12ms)', 'duration_ms 33', 'ℹ tests 4 2.5s', '/c/main/x · /c/casa-main/.claude', `${h1.slice(0, 7)} compare-main`, 'pid 123'].join('\n');
  const b = ['2026-11-08T22:01:59Z ok (9.5ms)', 'duration_ms 41.2', 'ℹ tests 4 3s', '/c/cambio/x · /c/casa-cambio/.claude', `${h2.slice(0, 12)} story/9.7`, 'pid 98765'].join('\n');
  assert.strictEqual(cp().normalizar(a, ctx), cp().normalizar(b, ctx));
  assert.strictEqual(cp().comparar({ exit: 0, salida: cp().normalizar(a, ctx) }, { exit: 0, salida: cp().normalizar(b, ctx) }).igual, true);
});

test('T9 Compare_Normaliza_NoEscondeLoReal @story-8.167 @ac-8 — una palabra, una fecha suelta o una duración en otro formato no se esconden', () => {
  const n = (t) => cp().normalizar(t, {});
  assert.notStrictEqual(n('el total es uno'), n('el total es dos'));
  assert.notStrictEqual(n('vence el 2026-01-01'), n('vence el 2026-02-01'));
  assert.notStrictEqual(n('tardó 1m30'), n('tardó 2m10'));
});

test('T10 Compare_Topes_PorVariable @story-8.167 @ac-9 — TYCON_COMPARE_MAX y TYCON_COMPARE_TIMEOUT_MS', () => {
  const L = laboratorio();
  assert.strictEqual(L.comparar(node('tool.js'), { TYCON_COMPARE_MAX: '1' }).e.resultado, 'igual');
  const segundo = L.comparar(node('tool.js'), { TYCON_COMPARE_MAX: '1' }).e;
  assert.strictEqual(segundo.resultado, 'no-comparado');
  assert.match(segundo.motivo, /tope/);
  const L2 = laboratorio({ herramienta: 'setTimeout(() => console.log("tarde"), 2000);\n' });
  const lento = L2.comparar(node('tool.js'), { TYCON_COMPARE_TIMEOUT_MS: '500' }).e;
  assert.strictEqual(lento.resultado, 'no-comparado');
  assert.match(lento.motivo, /tope/);
});

test('T10b Compare_Tope_CuentaSoloLasDelCodigoDeAhora — un «no comparado» y un humo de código viejo no gastan el tope; el tiempo total sí', () => {
  // 🔴 mutación: contar todas las previas (lo de antes) → el humo después del cambio da «tope»; no contar las del código
  //    de ahora → el tercero compara; sacar las vencidas también del tiempo → TYCON_COMPARE_TOTAL_MS deja de frenar.
  const L = laboratorio({ cambio: 'console.log("hola");\n// uno\n' });
  const max = { TYCON_COMPARE_MAX: '1' };
  assert.strictEqual(L.comparar(['sudo', 'true'], max).e.resultado, 'no-comparado', 'se niega sin correrlo');
  assert.strictEqual(L.comparar(node('tool.js'), max).e.resultado, 'igual', 'el «no comparado» no gastó el tope');
  const lleno = L.comparar(node('tool.js'), max).e;
  assert.strictEqual(lleno.resultado, 'no-comparado');
  assert.match(lleno.motivo, /tope: ya hubo 1 humo\(s\) comparado\(s\) con el código de ahora/);
  fs.writeFileSync(path.join(L.repo, 'tool.js'), 'console.log("hola");\n// dos\n');
  assert.strictEqual(L.comparar(node('tool.js'), max).e.resultado, 'igual', 'el humo del código viejo ya no vale: vuelve a correr');
  assert.match(L.comparar(node('tool.js'), max).e.motivo, /tope: ya hubo 1 humo/);
  // el tiempo de todos sigue contando
  const total = L.comparar(node('tool.js'), { TYCON_COMPARE_MAX: '10', TYCON_COMPARE_TOTAL_MS: '1' }).e;
  assert.strictEqual(total.resultado, 'no-comparado');
  assert.match(total.motivo, /TYCON_COMPARE_TOTAL_MS=1/);
});

// En Windows, cortar sólo el proceso de la comparación deja vivos a sus hijos con la carpeta del clon abierta, y Windows
// no la deja borrar hasta que terminan. Ahí lo que la corta es el reloj del freno, que corta el árbol entero
const SIN_HIJOS_VIVOS = process.platform === 'win32' && 'en Windows los hijos de un proceso cortado siguen vivos con la carpeta del clon abierta';
test('T11 Compare_Limpieza_TambienDespuesDeMatarlo @story-8.167 @ac-9 — no queda ningún clon y git worktree list no cambia', { skip: SIN_HIJOS_VIVOS }, async () => {
  const L = laboratorio({ sid: 's-cp11' });
  // las carpetas de los worktrees (el HEAD cambia con el commit de la prueba)
  const carpetas = () => L.g('worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).join('\n');
  const worktrees = carpetas();
  L.comparar(node('tool.js'));
  assert.ok(fs.existsSync(path.join(L.state, 'compare-previous', 's-cp11')), 'el par de clones de la corrida');
  // al cerrar la corrida se borran
  cp().limpiar(L.state, 's-cp11');
  assert.ok(!fs.existsSync(path.join(L.state, 'compare-previous', 's-cp11')));
  // una comparación de una sesión sin corrida abierta, cortada a mitad: la próxima la barre
  fs.writeFileSync(path.join(L.repo, 'lento.js'), 'setTimeout(() => {}, 30000);\n');
  L.g('add', 'lento.js');
  L.g('commit', '-qm', 'lento');
  L.g('push', '-q', 'origin', 'HEAD:main');
  const h = spawn(process.execPath, [CP, 'humo', '--run-dir', L.runDir, '--state-dir', L.state, '--sid', 's-cortada', '--', process.execPath, 'lento.js'], { cwd: L.repo, env: L.env(), stdio: 'ignore' });
  for (let i = 0; i < 100 && !fs.existsSync(path.join(L.state, 'compare-previous', 's-cortada', 'repo-' + '')); i++) {
    if (fs.existsSync(path.join(L.state, 'compare-previous', 's-cortada'))) break;
    await new Promise((res) => setTimeout(res, 100));
  }
  await new Promise((res) => setTimeout(res, 1500));
  h.kill('SIGKILL');
  await new Promise((res) => h.on('close', res));
  L.comparar(node('tool.js'));
  assert.ok(!fs.existsSync(path.join(L.state, 'compare-previous', 's-cortada')), 'la corrida cortada se barrió');
  cp().limpiar(L.state, 's-cp11');
  assert.deepStrictEqual(fs.existsSync(path.join(L.state, 'compare-previous')) ? fs.readdirSync(path.join(L.state, 'compare-previous')) : [], []);
  assert.strictEqual(carpetas(), worktrees);
});

test('T19 Compare_ReemplazoDeGit_CortaLosSubcomandosDeRed @story-8.167 @ac-17 — fetch, pull, clone, ls-remote, remote y submodule salen 97', () => {
  const marcas = path.join(tmp('cp-marcas-'), 'm.txt');
  for (const sub of ['fetch', 'pull', 'clone', 'ls-remote', 'remote', 'submodule']) {
    // en Windows Node no lanza un guion sin extensión; la corrida comparada lo encuentra desde bash, y así se lanza acá
    const shim = path.join(SCRIPTS, 'lib', 'compare-shims', 'git');
    const [prog, args] = process.platform === 'win32' ? ['bash', [shim, '-C', '.', sub]] : [shim, ['-C', '.', sub]];
    const r = spawnSync(prog, args, { encoding: 'utf8', env: { ...process.env, TYCON_COMPARE_MARKS: marcas } });
    assert.strictEqual(r.status, 97, `${sub}: ${r.stderr}`);
    assert.match(r.stderr, /compare: sin red/);
  }
  assert.strictEqual(fs.readFileSync(marcas, 'utf8').trim().split('\n').length, 6);
  const L = laboratorio();
  const { e } = L.comparar(['bash', '-c', 'git ls-remote origin; echo listo']);
  assert.strictEqual(e.resultado, 'no-comparado');
  assert.match(e.motivo, /usa la red/);
});

test('T20 Compare_GitPorRutaAbsoluta_NoEmpuja @story-8.167 @ac-17 — un git push por ruta absoluta no empuja ni deja marca', () => {
  const L = laboratorio();
  const gitAbs = execFileSync('bash', ['-c', 'command -v git']).toString().trim();
  const antes = execFileSync('git', ['-C', L.origen, 'for-each-ref']).toString();
  const { e } = L.comparar(['bash', '-c', `${gitAbs} push origin HEAD:main; echo salio $?`]);
  assert.notStrictEqual(e.resultado, 'no-comparado', JSON.stringify(e));
  assert.ok(!e.main.marcas && !e.cambio.marcas, JSON.stringify(e));
  assert.strictEqual(execFileSync('git', ['-C', L.origen, 'for-each-ref']).toString(), antes, 'el origen no recibió nada');
});

test('T21 Compare_NodeSinRed @story-8.167 @ac-17 — fetch, http.get y dns.lookup de Node fallan y dan «usa la red»', () => {
  const L = laboratorio();
  const codigos = [
    'fetch("http://example.com").then(() => console.log("salió"), (e) => console.log("cortado", e.message))',
    'require("http").get("http://example.com", () => console.log("salió"))',
    'require("dns").lookup("example.com", (e) => console.log(e ? "cortado" : "salió"))',
  ];
  for (const c of codigos) {
    const { e } = L.comparar([process.execPath, '-e', `try { ${c} } catch (e) { console.log("cortado", e.message) }`]);
    assert.strictEqual(e.resultado, 'no-comparado', `${c}: ${JSON.stringify(e)}`);
    assert.match(e.motivo, /usa la red/);
  }
});

test('T22 Compare_SeNiegaATocarLoReal @story-8.167 @ac-18 — la raíz real, la casa real o sudo: no se corre', () => {
  const L = laboratorio();
  const testigo = path.join(L.base, 'corrio.txt');
  for (const argv of [['bash', '-c', `touch ${testigo}; ls ${L.repo}`], ['bash', '-c', `touch ${testigo}; ls ${L.home}`], ['sudo', 'touch', testigo]]) {
    const { e } = L.comparar(argv);
    assert.strictEqual(e.resultado, 'no-comparado', JSON.stringify(e));
    assert.match(e.motivo, /toca lo real/);
  }
  assert.ok(!fs.existsSync(testigo), 'no se corrió');
});

test('T23 Compare_InformeDiceElEncierro @story-8.167 @ac-19 — el informe dice el encierro; sin él, «ninguno»', () => {
  const L = laboratorio();
  const con = L.comparar(node('tool.js')).e;
  const esperado = process.platform === 'darwin' ? 'sandbox-exec' : null;
  if (esperado) assert.strictEqual(con.encierro.nombre, esperado);
  assert.ok(con.encierro.corta, JSON.stringify(con.encierro));
  const sin = L.comparar(node('tool.js'), { TYCON_COMPARE_SANDBOX: 'off' }).e;
  assert.strictEqual(sin.encierro.nombre, 'ninguno');
  assert.strictEqual(sin.resultado, 'igual');
});

test('T29 Compare_UnClonPorCorrida_SeRehaceSiCambia @story-8.167 @ac-23 — dos humos reusan los clones; un cambio sin commitear rehace el del cambio', () => {
  const L = laboratorio();
  assert.deepStrictEqual(L.comparar(node('tool.js')).e.clones, { main: 'nuevo', cambio: 'nuevo' });
  assert.deepStrictEqual(L.comparar(node('tool.js')).e.clones, { main: 'reusado', cambio: 'reusado' });
  fs.writeFileSync(path.join(L.repo, 'tool.js'), 'console.log("otra");\n');
  assert.deepStrictEqual(L.comparar(node('tool.js')).e.clones, { main: 'reusado', cambio: 'nuevo' });
});

test('T30 Compare_TopeTotalYTiempoDelCambio @story-8.167 @ac-9 — TYCON_COMPARE_TOTAL_MS chico y la corrida del cambio lenta', () => {
  const L = laboratorio({ cambio: 'setTimeout(() => console.log("tarde"), 20000);\n' });
  const { e } = L.comparar(node('tool.js'), { TYCON_COMPARE_TOTAL_MS: '6000' });
  assert.strictEqual(e.resultado, 'no-comparado', JSON.stringify(e));
  assert.match(e.motivo, /tope: la corrida de cambio/);
});

test('T32 Compare_EncierroCortaLoQueDice @story-8.167 @ac-19b — escribir en la casa real por ruta absoluta', { skip: !['darwin', 'linux'].includes(process.platform) }, () => {
  const L = laboratorio();
  const objetivo = path.join(L.home, 'escrito-por-la-corrida.txt');
  const { e } = L.comparar(['bash', '-c', 'echo x > "$OBJETIVO" && echo escribio || echo no-pudo'], { OBJETIVO: objetivo });
  if (e.encierro.nombre === 'sandbox-exec') {
    assert.strictEqual(e.encierro.corta, 'red y escritura');
    assert.ok(!fs.existsSync(objetivo), 'el encierro cortó la escritura');
  } else if (e.encierro.nombre === 'unshare') {
    assert.match(e.encierro.corta, /escritura sin cortar/);
  }
});

// En una Mac con Xcode, cada /usr/bin/git con una casa nueva pregunta por la licencia con `xcodebuild`, y el encierro no
// deja guardar la respuesta. Se cuenta con un Xcode de mentira, sin medir tiempo: el comando sale 9 si hubo una llamada.
test('Compare_GitEnMacConXcode_NoLanzaXcodebuild @T-1759 — los dos lados usan el git del Xcode activo sin el lanzador de Apple', { skip: process.platform !== 'darwin' || !fs.existsSync('/usr/bin/xcode-select') }, () => {
  const herramienta = [
    "const fs = require('fs'); const { spawnSync } = require('child_process');",
    "const antes = process.argv[2] === 'lanzador' ? '/usr/bin/git' : 'git';",
    "for (let i = 0; i < 2; i++) console.log(spawnSync(antes, ['status'], { encoding: 'utf8' }).stdout.trim());",
    "process.exitCode = fs.existsSync('llamadas.txt') ? 9 : 0;",
    "fs.rmSync('llamadas.txt', { force: true });",
    '',
  ].join('\n');
  const L = laboratorio({ herramienta, cambio: `${herramienta}// el cambio\n` });
  const dev = path.join(L.base, 'Mentira.app', 'Contents', 'Developer');
  const bin = path.join(dev, 'usr', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  const programa = (n, texto) => fs.writeFileSync(path.join(bin, n), `#!/bin/bash\n${texto}\n`, { mode: 0o755 });
  // anota en la carpeta actual, la del clon: el encierro no deja escribir en otra
  programa('xcodebuild', 'echo "xcodebuild $*" >> llamadas.txt');
  // el git de mentira contesta sólo al comando comparado; lo que pide el comparador antes va al git de verdad
  const deVerdad = execFileSync('/usr/bin/xcrun', ['--find', 'git'], { encoding: 'utf8' }).trim();
  programa('git', `if [ "$1" = status ] && [ $# = 1 ]; then echo git-del-xcode; else exec "${deVerdad}" "$@"; fi`);
  programa('xcrun', `t="$1"; shift\n[ "$1" = status ] && [ $# = 1 ] && "${bin}/xcodebuild" -license check\nexec "${bin}/$t" "$@"`);
  const extra = { DEVELOPER_DIR: dev, PATH: ['/usr/bin', '/bin', path.dirname(process.execPath)].join(path.delimiter) };
  const { r, e } = L.comparar(node('tool.js'), extra);
  assert.strictEqual(e.resultado, 'igual', `${r.stderr}\n${JSON.stringify(e)}`);
  assert.deepStrictEqual([e.main.exit, e.cambio.exit], [0, 0], `ningún lado lanzó xcodebuild: ${JSON.stringify(e)}`);
  // control: por el lanzador, el Xcode de mentira cuenta
  const control = L.comparar(node('tool.js', 'lanzador'), extra).e;
  assert.deepStrictEqual([control.main.exit, control.cambio.exit], [9, 9], JSON.stringify(control));
});

test('T33 Compare_Raiz_SeReemplazaPorCadaClon @story-8.167 @ac-18 — {raiz} es la raíz de cada clon; con la raíz real escrita, no se corre', () => {
  const L = laboratorio({ herramienta: 'console.log("raíz:", process.argv[2]);\n' });
  const { e } = L.comparar(node('{raiz}/tool.js', '{raiz}'));
  assert.strictEqual(e.resultado, 'igual', JSON.stringify(e));
  // el humo de siempre recibe la raíz real, y el registro guarda {raiz} literal
  const dod = path.join(L.repo, '.advisors', 'dod-runtime');
  // the Git bash on Windows expands the bare arguments a native program hands it, braces too: `{raiz}` arrived as
  // `raiz`. A session runs the command inside one `bash -c` text, which it does not expand: the same here
  const quote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;
  const line = [SMOKE, dod, path.join(L.repo, 'specs', 'story-9.7-cmp.md'), '--compare', '--', process.execPath, '{raiz}/tool.js', '{raiz}'].map(quote).join(' ');
  const r = spawnSync('bash', ['-c', `bash ${line}`], { cwd: L.repo, encoding: 'utf8', env: L.env() });
  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.ok(r.stdout.includes(`raíz: ${L.repo}`) || r.stderr.includes(`raíz: ${L.repo}`), r.stdout + r.stderr);
  const renglon = JSON.parse(fs.readFileSync(path.join(dod, '9.7-smoke-ledger.jsonl'), 'utf8').trim().split('\n').pop());
  assert.match(renglon.cmd, /\{raiz\}\/tool\.js/);
  const escrita = L.comparar(node(`${L.repo}/tool.js`, L.repo)).e;
  assert.strictEqual(escrita.resultado, 'no-comparado');
  assert.match(escrita.motivo, /toca lo real/);
});

// ── Lo que encontró el pase adversarial de la 8.243 ───────────────────────────────────────────────────────────────────
test('P7 Compare_SalidaYErrorEnSuOrden @story-8.167 @ac-2 — la salida y la de error mezcladas en el orden en que se escriben: el mismo código da igual siempre', () => {
  const herramienta = ['for (let i = 0; i < 60; i++) { console.error(`aviso ${i}`); console.log(`resultado ${i}`); }', ''].join('\n');
  const L = laboratorio({ herramienta, cambio: `${herramienta}// un comentario\n` });
  for (let k = 0; k < 3; k++) {
    const { e } = L.comparar(node('tool.js'));
    assert.strictEqual(e.resultado, 'igual', JSON.stringify(e.diff));
  }
});

test('P8 Compare_EstadoConEnlace @story-8.167 @ac-8 — con un enlace en la carpeta de estado, la ruta real de cada clon también se tapa', () => {
  const herramienta = 'console.log(__dirname); console.log(process.cwd());\n';
  const L = laboratorio({ herramienta, cambio: `${herramienta}// otro\n` });
  const enlace = path.join(L.base, 'estado-enlace');
  fs.symlinkSync(L.state, enlace);
  const r = spawnSync(process.execPath, [CP, 'humo', '--run-dir', L.runDir, '--state-dir', enlace, '--sid', L.sid, '--', process.execPath, 'tool.js'], { cwd: L.repo, encoding: 'utf8', env: L.env() });
  const e = cp().leerInforme(L.runDir).at(-1);
  assert.strictEqual(e.resultado, 'igual', `${r.stderr}\n${JSON.stringify(e.diff)}`);
});

test('P9 Compare_SegundosSoloEnElResumen @story-8.167 @ac-8 — «timeout: 30s» contra «timeout: 600s» es un cambio; en un renglón de resumen, no', () => {
  const n = (t) => cp().normalizar(t, {});
  assert.notStrictEqual(n('timeout de la espera: 30s'), n('timeout de la espera: 600s'));
  assert.strictEqual(n('ℹ tests 4 2.5s'), n('ℹ tests 4 3s'));
  assert.strictEqual(n('[suites] 616 corridas · 444s'), n('[suites] 616 corridas · 12s'));
});

test('P10 Compare_ArchivoQueCorre_ConOpcionDeValor @story-8.167 @ac-22 — `node -r ./setup.js tool.js` corre tool.js', () => {
  const L = laboratorio();
  fs.writeFileSync(path.join(L.repo, 'setup.js'), '\n');
  assert.strictEqual(cp().archivoQueCorre(['node', '-r', './setup.js', 'tool.js', 'show'], { cwd: L.repo, raiz: L.repo }), fs.realpathSync(path.join(L.repo, 'tool.js')));
  assert.strictEqual(cp().archivoQueCorre(['node', '--require=./setup.js', 'tool.js'], { cwd: L.repo, raiz: L.repo }), fs.realpathSync(path.join(L.repo, 'tool.js')));
  // los bordes negativos: sin archivo, un archivo que no existe, una opción que pide valor y no lo trae, o una opción
  // desconocida que se come el nombre (se toma su valor como archivo, que no existe): nada corre, null
  for (const argv of [['node'], ['node', 'nope.js'], ['node', '-r'], ['node', '--unknown-flag', 'valor', 'tool.js'], ['herramienta-que-no-existe']]) {
    assert.strictEqual(cp().archivoQueCorre(argv, { cwd: L.repo, raiz: L.repo }), null, argv.join(' '));
  }
});

test('P12 Compare_SalidaDeMasDeUnMega_NoDaIgual @story-8.167 @ac-2 — la diferencia después del corte no se esconde como «igual»', () => {
  // las dos versiones escriben lo mismo el primer mega y difieren al final
  const grande = (fin) => `process.stdout.write('x'.repeat(1100000) + '\\n${fin}\\n');\n`;
  const L = laboratorio({ herramienta: grande('fin A'), cambio: grande('fin B') });
  const { e } = L.comparar(node('tool.js'));
  assert.strictEqual(e.resultado, 'no-comparado', JSON.stringify(e));
  assert.match(e.motivo, /más de 1 MB/);
  // con la diferencia antes del corte, «distinto» sí vale
  const L2 = laboratorio({ herramienta: "process.stdout.write('a\\n' + 'x'.repeat(1100000));\n", cambio: "process.stdout.write('b\\n' + 'x'.repeat(1100000));\n" });
  assert.strictEqual(L2.comparar(node('tool.js')).e.resultado, 'distinto');
});

test('P11 Compare_SesionPuntoPunto_YInformeIlegible @story-8.167 @ac-9 — «..» no borra la carpeta de estado; un informe que no se lee lo dice', () => {
  const L = laboratorio();
  fs.writeFileSync(path.join(L.state, 'gates.log'), 'no se borra\n');
  cp().limpiar(L.state, '..');
  cp().limpiar(L.state, '.');
  spawnSync(process.execPath, [CP, 'limpiar', '..', '--state-dir', L.state], { encoding: 'utf8', env: L.env() });
  assert.ok(fs.existsSync(path.join(L.state, 'gates.log')), 'la carpeta de estado sigue entera');
  assert.ok(fs.existsSync(path.join(L.state, 'active')), 'y su marcador también');
  // un informe roto no es «no hubo comparaciones»: el error lo dice, y al anotar queda aparte en vez de pisarse
  fs.mkdirSync(L.runDir, { recursive: true });
  fs.writeFileSync(path.join(L.runDir, cp().INFORME), '{ roto');
  const v = cp().informeVerificado(L.runDir, L.state);
  assert.match(String(v.error), /no es JSON/);
  cp().anotarEntrada(L.runDir, L.state, { sid: L.sid, cmd: 'x', resultado: 'igual' });
  assert.ok(fs.readdirSync(L.runDir).some((f) => f.startsWith(`${cp().INFORME}.ilegible-`)), 'el roto quedó aparte');
  assert.strictEqual(cp().leerInforme(L.runDir).length, 1);
});

test('ComparePrevious_MeasureValuesNormalized @story-8.260 @ac-18', () => {
  // el valor de una medida que imprime el comando varía entre corridas: no es una diferencia; el nombre sí cuenta
  const n = (t) => cp().normalizar(t, {});
  const a = 'listo\nTYCON_MEASURE p95=180ms\n';
  const b = 'listo\nTYCON_MEASURE p95=210ms\n';
  assert.strictEqual(n(a), n(b));
  assert.match(n(a), /TYCON_MEASURE p95=<N>/);
  assert.strictEqual(cp().comparar({ exit: 0, salida: n(a) }, { exit: 0, salida: n(b) }).igual, true);
  assert.notStrictEqual(n('TYCON_MEASURE p95=180ms\n'), n('TYCON_MEASURE p99=180ms\n'));
  assert.strictEqual(n('TYCON_MEASURE p95=175 ms\n'), n('TYCON_MEASURE p95=180ms\n'));
});

test('ComparePrevious_MeasureAnySpacing @story-8.260 @ac-18', () => {
  const n = (t) => cp().normalizar(t, {});
  for (const sep of ['  ', '\t']) {
    assert.strictEqual(n(`TYCON_MEASURE${sep}p95=180ms\n`), n(`TYCON_MEASURE${sep}p95=210ms\n`), JSON.stringify(sep));
  }
});

// 🔴 Falla con: `{raiz}` resuelto siempre con el repo de la carpeta desde donde corre el humo. Corrido desde el repo de
// las historias, el humo de siempre y los dos clones buscaban el guion del repo del código en el de las historias: no
// lo encontraban, los dos lados salían con el mismo error y la comparación daba «igual» sin haber corrido nada (T-483)
test('T-483 Compare_RaizDesdeElRepoDeLasHistorias_UsaElRepoDelCodigo @story-8.167 @ac-18 — `{raiz}` es el repo de la corrida que tiene el archivo, aunque el humo corra desde otro', () => {
  const L = laboratorio({ herramienta: 'console.log("raíz:", process.argv[2]);\n', cambio: 'console.log("raíz cambiada:", process.argv[2]);\n' });
  // el repo de las historias: otro repo de git, sin el guion; la historia vive ahí y el código en el del laboratorio
  const historias = path.join(L.base, 'historias');
  fs.mkdirSync(path.join(historias, 'specs'), { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', historias]);
  const story = path.join(historias, 'specs', 'story-9.7-cmp.md');
  fs.writeFileSync(story, fs.readFileSync(path.join(L.repo, 'specs', 'story-9.7-cmp.md')));
  fs.writeFileSync(path.join(L.state, 'active', `${L.sid}.json`), JSON.stringify({ storyId: '9.7', storyPath: story, repoPath: L.repo, runDir: L.runDir, sessionId: L.sid }));
  const desdeHistorias = (args) => spawnSync(process.execPath, [CP, ...args], { cwd: historias, encoding: 'utf8', env: L.env() });
  // la raíz que recibe el humo de siempre
  const raiz = desdeHistorias(['raiz', '--state-dir', L.state, '--sid', L.sid, '--', process.execPath, '{raiz}/tool.js']);
  assert.strictEqual(raiz.stdout, L.repo, `la raíz es la del repo del código, no la de las historias: ${raiz.stdout} ${raiz.stderr}`);
  // la comparación: corre el guion del repo del código en cada clon y ve la diferencia del cambio
  const h = desdeHistorias(['humo', '--run-dir', L.runDir, '--state-dir', L.state, '--sid', L.sid, '--', process.execPath, '{raiz}/tool.js', 'x']);
  const informe = cp().leerInforme(L.runDir);
  const e = informe[informe.length - 1];
  assert.ok(e, h.stderr);
  assert.strictEqual(e.repo, L.repo, JSON.stringify(e));
  assert.strictEqual(e.archivo, 'tool.js', JSON.stringify(e));
  assert.strictEqual(e.resultado, 'distinto', `los dos lados corrieron el guion: ${JSON.stringify(e)}`);
  assert.deepStrictEqual([e.main.exit, e.cambio.exit], [0, 0], JSON.stringify(e));
  // un camino relativo sin `{raiz}` no se busca en otro repo: el humo de siempre corre desde la carpeta en que está y no
  // lo encontraría, así que la comparación tampoco corre otra cosa que la que corre el humo
  assert.strictEqual(desdeHistorias(['raiz', '--state-dir', L.state, '--sid', L.sid, '--', process.execPath, 'tool.js']).stdout, fs.realpathSync(historias));
});

// T-557: un humo comparado que corre dentro de una casa de prueba (`env HOME=<temporal> TYCON_CHROME=0 node …`) perdía qué
// archivo cubre, y el cierre lo daba «sin humo». Además el comparador y la corrida única tienen que llevar TYCON_CHROME=0:
// con eso envolver el humo deja de hacer falta.
test('T-557a Compare_ConEnvDelante_SabeQueArchivoCorre @T-557 — `env HOME=… TYCON_CHROME=0 node tool.js` corre tool.js', () => {
  const L = laboratorio();
  const tool = fs.realpathSync(path.join(L.repo, 'tool.js'));
  for (const argv of [['env', 'HOME=/tmp/casa-de-prueba', 'TYCON_CHROME=0', 'node', 'tool.js', 'show'],
    ['env', '-u', 'FOO', 'HOME=/tmp/casa-de-prueba', 'node', '{raiz}/tool.js'],
    ['timeout', '30', 'env', 'TYCON_CHROME=0', 'node', 'tool.js']]) {
    assert.strictEqual(cp().archivoQueCorre(argv, { cwd: L.repo, raiz: L.repo }), tool, argv.join(' '));
  }
  // el humo comparado entero: la entrada del informe nombra el archivo, y así cubre sin --covers
  const casa = tmp('casa-de-prueba-');
  const { e } = L.comparar(['env', `HOME=${casa}`, 'TYCON_CHROME=0', process.execPath, 'tool.js']);
  assert.strictEqual(e.archivo, 'tool.js', JSON.stringify(e));
  assert.strictEqual(e.resultado, 'igual', `cuenta para el cierre: ${JSON.stringify(e)}`);
});

test('T-557b Compare_LasCorridasLlevanElNavegadorApagado @T-557 — los dos lados del comparador y la corrida única corren con TYCON_CHROME=0', () => {
  // sale 3 si el navegador no está apagado: así el código de salida dice con qué corrió cada lado
  const L = laboratorio({ herramienta: 'process.exit(process.env.TYCON_CHROME === "0" ? 0 : 3);\n' });
  const { e } = L.comparar(node('tool.js'), { TYCON_CHROME: '1' });
  assert.deepStrictEqual([e.main.exit, e.cambio.exit], [0, 0], JSON.stringify(e));
  const r = spawnSync('bash', [SMOKE, path.join(L.repo, '.advisors', 'dod-runtime'), path.join(L.repo, 'specs', 'story-9.7-cmp.md'), '--compare', '--', process.execPath, 'tool.js'],
    { cwd: L.repo, encoding: 'utf8', env: L.env({ TYCON_CHROME: '1' }) });
  assert.strictEqual(r.status, 0, `la corrida única también: ${r.stderr}`);
});

test('T780 Compare_LaCasaVaAlTemporalDelSistema @t-780 — la casa de cada lado vive fuera de la casa real y se borra al terminar', () => {
  // 🔴 mutación: la casa vuelve a la carpeta de estado (dentro de la casa real, donde los guiones de laboratorio se
  // niegan a correr), o queda en el temporal del sistema después de comparar
  const check = 'const os = require("os"); process.exitCode = /compare-casa-(main|cambio)-/.test(os.homedir()) ? 0 : 3; console.log("ok");\n';
  const L = laboratorio({ herramienta: check, cambio: `${check}// el cambio\n` });
  // una carpeta temporal propia: en la del sistema, otra comparación en paralelo dejaría casas que no son de ésta
  const systemTmp = tmp('cp-sistema-');
  const leftovers = () => fs.readdirSync(systemTmp).filter((n) => /^compare-casa-/.test(n)).sort();
  const before = leftovers();
  const { e } = L.comparar(node('tool.js'), { TMPDIR: systemTmp, TMP: systemTmp, TEMP: systemTmp });
  assert.strictEqual(e.resultado, 'igual', JSON.stringify(e));
  assert.deepStrictEqual([e.main.exit, e.cambio.exit], [0, 0], 'cada lado corre con su casa en el temporal del sistema');
  const session = path.join(L.state, 'compare-previous', L.sid);
  assert.deepStrictEqual(fs.existsSync(session) ? fs.readdirSync(session).filter((n) => /^casa-/.test(n)) : [], [], 'en la carpeta de estado no hay casas');
  assert.deepStrictEqual(leftovers().filter((n) => !before.includes(n)), [], 'las casas se borraron al terminar');
});

// en Windows el temporal vive siempre en el perfil del usuario, y la comparación no lo mira a propósito
const TEMPORAL_EN_EL_PERFIL = process.platform === 'win32' && 'en Windows el temporal vive en el perfil y la comparación no lo mira';
test('T780b Compare_TemporalDentroDeLaCasaReal_NoCompara @t-780 @t-727 — con TMPDIR dentro de la casa real, no se corre y se dice', { skip: TEMPORAL_EN_EL_PERFIL }, () => {
  // 🔴 mutación: con el temporal del sistema dentro de la casa real, las casas se arman ahí, los guiones de laboratorio se
  // niegan en los dos lados y la comparación da «igual» sin haber corrido nada
  const L = laboratorio({ cambio: 'console.log("chau");\n' });
  const inside = path.join(L.home, 'tmp');
  fs.mkdirSync(inside, { recursive: true });
  const { e } = L.comparar(node('tool.js'), { TMPDIR: inside, TMP: inside, TEMP: inside });
  assert.strictEqual(e.resultado, 'no-comparado', JSON.stringify(e));
  assert.match(e.motivo, /la carpeta temporal del sistema .* queda dentro de la casa real/);
  assert.deepStrictEqual(fs.readdirSync(inside).filter((n) => /^compare-casa-/.test(n)), [], 'no armó casas ahí');
});

test('T2125 Compare_HarnessPathWithSpaces_BothSidesRun @ficha-T-2125 — con el arnés en una carpeta con espacios, los dos lados corren y con la red cortada', () => {
  // 🔴 mutación: la ruta de no-network.js va sin comillas en NODE_OPTIONS (Node la corta en el espacio): ningún Node
  // arranca, y como fallan los dos lados el informe da «igual». En Windows, también: con la barra invertida en la ruta
  const arnes = path.join(tmp('cp-arnes-'), 'arnes con espacio');
  for (const rel of ['skills/tycon-pipeline/scripts', 'scripts/lib']) {
    fs.cpSync(path.join(SCRIPTS, '..', '..', '..', rel), path.join(arnes, rel), { recursive: true, filter: (f) => path.basename(f) !== 'tests' });
  }
  // sale 0 sólo si cargó la pieza que corta la red, sigue lo que NODE_OPTIONS ya traía y la ruta va con «/»
  const L = laboratorio({ herramienta: 'const cargada = Object.keys(require.cache).some((f) => f.endsWith("no-network.js"));\n'
    + 'process.exitCode = cargada && /--no-warnings --require "[^"\\\\]*\\/no-network\\.js"$/.test(process.env.NODE_OPTIONS) ? 0 : 3;\n' });
  const { r, e } = L.comparar(node('tool.js'), { NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --no-warnings`.trim() },
    { programa: path.join(arnes, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'compare-previous.js') });
  assert.ok(e, r.stderr);
  assert.deepStrictEqual([e.resultado, e.main.exit, e.cambio.exit], ['igual', 0, 0], JSON.stringify(e));
});

test('T2160 Compare_NodeDoesNotStart_NotCompared @ficha-T-2160 — si el entorno no deja arrancar a Node en un lado, no se compara; un código de error a propósito, sí', () => {
  // 🔴 mutación: sin el arranque de prueba, los dos lados mueren con el mismo error y el informe da «igual»
  const arnes = path.join(tmp('cp-arnes-'), 'arnes');
  for (const rel of ['skills/tycon-pipeline/scripts', 'scripts/lib']) {
    fs.cpSync(path.join(SCRIPTS, '..', '..', '..', rel), path.join(arnes, rel), { recursive: true, filter: (f) => path.basename(f) !== 'tests' });
  }
  const lib = path.join(arnes, 'skills', 'tycon-pipeline', 'scripts', 'lib');
  // un freno: sale 2 a propósito en los dos lados
  const L = laboratorio({ herramienta: 'console.error("freno"); process.exitCode = 2;\n', cambio: 'console.error("freno"); process.exitCode = 2;\n// x\n' });
  const correrCon = (pieza) => {
    fs.writeFileSync(path.join(lib, 'compare-shims', 'no-network.js'), pieza);
    return L.comparar(node('tool.js'), {}, { programa: path.join(lib, 'compare-previous.js') }).e;
  };
  for (const [pieza, lado] of [['throw new Error("entorno roto");\n', 'main'], ['if (/compare-casa-cambio-/.test(process.env.HOME)) throw new Error("entorno roto");\n', 'cambio']]) {
    const e = correrCon(pieza);
    assert.strictEqual(e.resultado, 'no-comparado', JSON.stringify(e));
    assert.match(e.motivo, new RegExp(`Node no arranca en el entorno de ${lado}: Error: entorno roto`));
  }
  const sano = correrCon('');
  assert.deepStrictEqual([sano.resultado, sano.main && sano.main.exit, sano.cambio && sano.cambio.exit], ['igual', 2, 2], JSON.stringify(sano));
});
