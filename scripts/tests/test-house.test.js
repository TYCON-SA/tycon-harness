#!/usr/bin/env node
'use strict';
// test-house.test.js — una sola casa de prueba, y toda prueba nueva la usa.
// casa-de-prueba: este archivo escribe las formas de armar la casa a mano en sus textos de laboratorio, a propósito.
//
// Por qué existe: varias pruebas pasaban en una máquina y fallaban en otra, o en la CI, porque leían la casa real, la
// carpeta de repos real o la configuración de git de quien las corría (T-532, T-540, T-703, T-780, T-957, T-961, T-964,
// T-966 y el caso de T-837). Casi siempre la prueba armaba su casa a mano: cambiaba `HOME` y se olvidaba del resto
// (`USERPROFILE` en Windows, `TYCON_HOME`, la carpeta de repos, la configuración global de git, las variables que git le
// pasa a sus ganchos). Y había dos piezas para la casa aparte, `lab-home.js` y `isolated-run.js`, con código copiado.
//
// Lo que no se puede perder:
//   · la casa es una sola pieza, `scripts/lib/lab-home.js`: `isolated-run.js` no tiene su propia copia de cómo se mira
//     una ruta, cuál es la casa de la cuenta ni qué carpetas del arnés se vigilan (CasaUnica_SinCopias);
//   · `casaDePrueba()` da una casa que no ve la máquina: HOME y USERPROFILE nuevas, fuera de la casa de la cuenta; ni
//     `TYCON_HOME`, ni `CODEX_HOME`, ni `CLAUDE_CONFIG_DIR`; una carpeta de repos vacía; una configuración global de git
//     propia y ninguna del sistema ni de las variables; ninguna variable de git del repo padre; el PATH de quien corre,
//     con el `mktemp` de la casa primero sólo en Mac (CasaDePrueba_NoVeLaMaquina);
//   · una prueba NUEVA que cambia `HOME` a mano frena antes del commit: usa la casa (`casaDePrueba`, o los ayudantes de
//     la carpeta personal: `fakeHomeEnv`, `conCarpetaPersonal`, `ponerCarpetaPersonal`, `fake_home_create`) o dice por
//     qué no con un comentario `casa-de-prueba: <motivo>`. Las que ya existían están en una lista que sólo se achica;
//   · nunca verde sin mirar: si encontró pocas pruebas, es rojo.
//
// Lo que NO ve (mira texto, no ejecuta): una prueba que no toca `HOME` y llama a un código que lee la casa real. Para
// ésas está el lanzador de las suites, que desde T-964 les da a todas una carpeta de repos vacía y una configuración de
// git propia, y a las portables una HOME vacía. La regla escrita está en guides/test-execution-discipline.md.
//
// Correr: node --test scripts/tests/test-house.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const LAB_HOME = path.join(RAIZ, 'scripts', 'lib', 'lab-home.js');
const ISOLATED_RUN = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'isolated-run.js');
// la regla vive en su módulo: la usa también el freno de antes del commit (scripts/ci/check-staged-ci-rules.js)
const REGLA = path.join(RAIZ, 'scripts', 'lib', 'test-house-rule.js');

const relativa = (f) => path.relative(RAIZ, f).split(path.sep).join('/');

test('CasaUnica_SinCopias — isolated-run.js toma de lab-home.js la casa de la cuenta, las rutas y las carpetas vigiladas', () => {
  const texto = fs.readFileSync(ISOLATED_RUN, 'utf8');
  const copias = [
    [/\bfunction real\s*\(/, 'su propio `real()`'],
    [/\bconst dentroDe\s*=\s*\(/, 'su propio `dentroDe`'],
    [/\bconst casaDe\s*=/, 'su propia casa de la cuenta (`casaDe`)'],
    [/\bconst fold\s*=/, 'su propio `fold`'],
    [/\bfunction vigiladas\s*\(/, 'su propia lista de carpetas vigiladas'],
    [/['"]real-home\.js['"]/, 'su propia lectura de real-home.js'],
  ].filter(([re]) => re.test(texto)).map(([, que]) => que);
  assert.deepStrictEqual(copias, [], `isolated-run.js tiene una copia de lo que vive en lab-home.js: ${copias.join(', ')}`);
  const lh = require(LAB_HOME);
  for (const f of ['real', 'adentro', 'casaDeLaCuenta', 'carpetasDelArnes', 'sinLaMaquina', 'casaDePrueba']) {
    assert.strictEqual(typeof lh[f], 'function', `lab-home.js no exporta ${f}`);
  }
});

test('CasaDePrueba_NoVeLaMaquina — HOME nueva, sin las casas mudadas, repos vacíos, git propio y sin el repo padre', () => {
  const lh = require(LAB_HOME);
  const afuera = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'casa-unica-')));
  const gitAjeno = path.join(afuera, 'gitconfig-ajeno');
  fs.writeFileSync(gitAjeno, '[user]\n\tname = La Maquina\n[core]\n\thooksPath = /ganchos/de/la/maquina\n');
  const de = {
    PATH: process.env.PATH, TMPDIR: afuera, HOME: '/casa/real', USERPROFILE: '/casa/real',
    TYCON_HOME: '/casa/real/.tycon', CODEX_HOME: '/casa/real/.codex', CLAUDE_CONFIG_DIR: '/casa/real/.claude',
    TYCON_REPOS_ROOT: '/casa/real/SourceCode', GIT_CONFIG_GLOBAL: gitAjeno, XDG_CONFIG_HOME: '/casa/real/.config',
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.email', GIT_CONFIG_VALUE_0: 'maquina@x', GIT_CONFIG_PARAMETERS: "'user.email'='p@x'",
    GIT_DIR: '/repo/real/.git', GIT_INDEX_FILE: '/repo/real/.git/index', GIT_WORK_TREE: '/repo/real',
    GIT_AUTHOR_NAME: 'La Maquina', GIT_AUTHOR_EMAIL: 'maquina@x', GIT_COMMITTER_NAME: 'La Maquina', GIT_COMMITTER_EMAIL: 'maquina@x',
  };
  // las credenciales de Claude Code de quien corre, con un valor de juguete (el mismo para todas)
  const CREDENCIALES = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK'];
  for (const k of CREDENCIALES) de[k] = 'de-la-maquina';
  const c = lh.casaDePrueba('unica', { env: de });
  try {
    const e = c.env;
    assert.ok(c.dir.startsWith(afuera + path.sep), `la casa nace en la carpeta temporal (${c.dir})`);
    assert.strictEqual(e.HOME, c.home);
    assert.strictEqual(e.USERPROFILE, c.home, 'USERPROFILE va con HOME (Windows lee ésa)');
    assert.ok(fs.statSync(c.home).isDirectory());
    for (const k of ['TYCON_HOME', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'XDG_CONFIG_HOME', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0',
      'GIT_CONFIG_VALUE_0', 'GIT_CONFIG_PARAMETERS', 'GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE',
      'GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL',
      ...CREDENCIALES]) {
      assert.ok(!(k in e), `${k} no llega a la casa de prueba (vale ${e[k]})`);
    }
    assert.strictEqual(e.TYCON_REPOS_ROOT, c.repos);
    assert.deepStrictEqual(fs.readdirSync(c.repos), [], 'la carpeta de repos está vacía');
    assert.strictEqual(e.GIT_CONFIG_GLOBAL, c.gitconfig);
    assert.strictEqual(e.GIT_CONFIG_NOSYSTEM, '1');
    assert.strictEqual(e.TYCON_TEST_RUN, '1');
    // El PATH sigue como estaba, salvo en Mac: ahí va primero la carpeta de la casa con el `mktemp` que mira TMPDIR, un
    // enlace a mac-temp-file.sh (el de Mac sin plantilla escribe en la carpeta temporal de la persona). Una sola vez.
    const deMac = path.join(c.dir, 'mac-bin');
    if (process.platform === 'darwin') {
      assert.strictEqual(e.PATH, [deMac, ...String(process.env.PATH).split(':').filter((d) => d && d !== deMac)].join(':'),
        'en Mac, la carpeta del mktemp de la casa va primera y lo demás sigue como estaba');
      assert.strictEqual(fs.realpathSync(path.join(deMac, 'mktemp')), fs.realpathSync(path.join(RAIZ, 'scripts', 'lib', 'mac-temp-file.sh')),
        'el mktemp de la casa es mac-temp-file.sh');
    } else {
      assert.strictEqual(e.PATH, process.env.PATH, 'lo demás sigue como estaba');
      assert.ok(!fs.existsSync(deMac), 'fuera de Mac la casa no lleva su propio mktemp');
    }
    // git, de verdad: no ve la identidad ni los ganchos de la máquina, y tiene una identidad fija para commitear
    const leer = (clave) => spawnSync('git', ['config', '--get', clave], { cwd: c.dir, env: e, encoding: 'utf8' }).stdout.trim();
    assert.strictEqual(leer('core.hooksPath'), '', 'sin los ganchos de la máquina');
    assert.notStrictEqual(leer('user.name'), 'La Maquina');
    assert.ok(leer('user.name') && leer('user.email'), 'con una identidad fija');
    assert.strictEqual(leer('maintenance.auto'), 'false', 'sin mantenimiento de fondo');
    // una casa nueva cada vez
    const otra = lh.casaDePrueba('unica', { env: de });
    assert.notStrictEqual(otra.dir, c.dir);
    otra.limpiar();
    assert.ok(!fs.existsSync(otra.dir), 'limpiar() la borra');
  } finally {
    c.limpiar();
    fs.rmSync(afuera, { recursive: true, force: true });
  }
});

// 🔴 mutación: no poner GIT_CONFIG_NOSYSTEM en Windows → el archivo sale de git con CRLF; ponerlo fuera de Windows → cambia
//    el ambiente de las suites de Mac y Linux.
test('EntornoDeSuite_EnWindows_SinLaConfigDeGitDelSistema — con autocrlf en el sistema, git devuelve los bytes que se escribieron', () => {
  const lh = require(LAB_HOME);
  const afuera = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'casa-git-sistema-')));
  try {
    // la configuración del sistema de Git para Windows, de juguete: GIT_CONFIG_SYSTEM la pone en cualquier máquina
    const sistema = path.join(afuera, 'sistema.cfg');
    fs.writeFileSync(sistema, '[core]\n\tautocrlf = true\n');
    const casa = path.join(afuera, 'casa');
    const global = path.join(afuera, 'global.cfg');
    fs.mkdirSync(casa);
    fs.writeFileSync(global, '');
    // el ambiente de quien corre (Windows no lanza git sin SystemRoot y compañía), sin ninguna variable de git: ni la del
    // corredor que apaga la configuración del sistema, ni las que git le pasa a sus ganchos
    const propio = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
    const de = { ...propio, HOME: casa, USERPROFILE: casa, GIT_CONFIG_SYSTEM: sistema, GIT_CONFIG_GLOBAL: global,
      GIT_AUTHOR_NAME: 'lab', GIT_AUTHOR_EMAIL: 'lab@lab', GIT_COMMITTER_NAME: 'lab', GIT_COMMITTER_EMAIL: 'lab@lab',
      GIT_AUTHOR_DATE: '2026-12-23T10:00:00Z', GIT_COMMITTER_DATE: '2026-12-23T10:00:00Z' };
    const git = (env, repo, ...a) => {
      const r = spawnSync('git', ['-C', repo, '-c', 'maintenance.auto=false', '-c', 'commit.gpgsign=false', ...a], { env, encoding: 'utf8' });
      assert.strictEqual(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
      return r.stdout.trim();
    };
    // un archivo con LF que vuelve del repo: los bytes que deja git y el autocrlf que ve
    const sacado = (env, nombre) => {
      const repo = path.join(afuera, nombre);
      fs.mkdirSync(repo);
      git(env, repo, 'init', '-q');
      fs.writeFileSync(path.join(repo, 'a.txt'), 'uno\ndos\n');
      git(env, repo, 'add', 'a.txt');
      git(env, repo, 'commit', '-q', '-m', 'a');
      fs.rmSync(path.join(repo, 'a.txt'));
      git(env, repo, 'checkout', '--', 'a.txt');
      const autocrlf = spawnSync('git', ['-C', repo, 'config', 'core.autocrlf'], { env, encoding: 'utf8' }).stdout.trim();
      return { bytes: fs.readFileSync(path.join(repo, 'a.txt'), 'utf8'), autocrlf };
    };
    // el control: sin la pieza, el sistema de juguete llega a git y el archivo vuelve con CRLF
    assert.deepStrictEqual(sacado(de, 'sin-pieza'), { bytes: 'uno\r\ndos\r\n', autocrlf: 'true' }, 'el sistema de juguete no llega a git: la prueba no mide nada');
    const tmpWin = path.join(afuera, 'tmp-win');
    fs.mkdirSync(tmpWin);
    const win = lh.entornoDeSuite(de, tmpWin, { plataforma: 'win32' });
    assert.strictEqual(win.GIT_CONFIG_NOSYSTEM, '1');
    assert.deepStrictEqual(sacado(win, 'con-pieza'), { bytes: 'uno\ndos\n', autocrlf: '' });
    // la configuración del repo sigue valiendo: una prueba que pide autocrlf a propósito lo tiene
    const local = path.join(afuera, 'local');
    fs.mkdirSync(local);
    git(win, local, 'init', '-q');
    git(win, local, 'config', 'core.autocrlf', 'true');
    assert.strictEqual(git(win, local, 'config', 'core.autocrlf'), 'true');
    for (const plataforma of ['darwin', 'linux']) {
      const dir = path.join(afuera, `tmp-${plataforma}`);
      fs.mkdirSync(dir);
      assert.ok(!('GIT_CONFIG_NOSYSTEM' in lh.entornoDeSuite(de, dir, { plataforma })), `${plataforma}: el ambiente de la suite no cambia`);
    }
  } finally {
    fs.rmSync(afuera, { recursive: true, force: true });
  }
});

test('CasaDePrueba_NoNaceEnLaCasaDeLaCuenta — con la carpeta temporal adentro de la casa real, no se crea', () => {
  const lh = require(LAB_HOME);
  const casa = lh.casaDeLaCuenta();
  assert.throws(() => lh.casaDePrueba('x', { env: { TMPDIR: path.join(casa, 'tmp-de-mentira') } }), /adentro de la casa de la cuenta/);
});

test('SinLaMaquina_IsolatedRunYLaCasaDePruebaArrancanIgual — la base de las dos es la misma', () => {
  const lh = require(LAB_HOME);
  const e = lh.sinLaMaquina({ HOME: '/real', TYCON_HOME: '/t', CODEX_HOME: '/c', CLAUDE_CONFIG_DIR: '/cl', OTRA: 'x' }, '/casa');
  assert.deepStrictEqual(e, { HOME: '/casa', USERPROFILE: '/casa', TYCON_TEST_RUN: '1', OTRA: 'x' });
  assert.match(fs.readFileSync(ISOLATED_RUN, 'utf8'), /\bsinLaMaquina\(/, 'isolated-run.js arma su ambiente desde sinLaMaquina');
});

// ── La regla del commit ─────────────────────────────────────────────────────────────────────────────────────────────

test('ReglaCasa_Detector_VeLaCasaAManoYNoLoDemas', () => {
  const regla = require(REGLA);
  for (const [si, ruta] of [
    ['spawnSync(node, [g], { env: { ...process.env, HOME: tmp } });', 'lab.js'],
    ["const env = { ...process.env, 'HOME': casa };", 'lab.js'],
    ['env.HOME = dir;', 'lab.js'],
    ['process.env.HOME = dir;', 'lab.js'],
    ['execSync(`HOME=${tmp} node x.js`);', 'lab.js'],
    ['HOME="$TMP/casa" node guion.js', 'lab.sh'],
    ['export HOME="$T"', 'lab.sh'],
    ['env -i HOME="$T" PATH="$PATH" bash x.sh', 'lab.sh'],
    ['( HOME=$T; corre )', 'lab.sh'],
    ['const env = { ...process.env, HOME };', 'lab.js'],
    ['spawnSync(node, [g], { env: { HOME, PATH } });', 'lab.js'],
    ["env['HOME'] = dir;", 'lab.js'],
    ["printf '%s' \"$ev\" | HOME=\"$CASA\" node \"$HOOK\"", 'lab.sh'],
  ]) {
    const f = regla.faltas(si, ruta);
    assert.ok(f.casa, `no vio: ${si}`);
    assert.strictEqual(f.casaLine, 1);
  }
  for (const [no, ruta] of [
    ['spawnSync(node, [g], { env: { ...process.env, ...fakeHomeEnv(casa) } });', 'lab.js'],
    ['const c = casaDePrueba("x"); spawnSync(node, [g], { env: c.env });', 'lab.js'],
    ['const env = { TYCON_HOME: t, CODEX_HOME: c, FAKE_HOME: f };', 'lab.js'],
    ['const h = process.env.HOME;', 'lab.js'],
    ['assert.strictEqual(e.HOME, casa);', 'lab.js'],
    ['delete env.HOME;', 'lab.js'],
    ['// antes hacía env.HOME = dir', 'lab.js'],
    ['/* HOME: tmp\n * HOME="$x"\n */', 'lab.js'],
    ['# HOME="$T" en un comentario', 'lab.sh'],
    ['fake_home_create "$TMP/casa"', 'lab.sh'],
    ['TYCON_HOME="$T" CODEX_HOME="$C" node x.js', 'lab.sh'],
    ['echo "$HOME"', 'lab.sh'],
    ['[ "$HOME" = "$T" ] || fail', 'lab.sh'],
    ["switch (k) { case 'HOME': return 1; }", 'lab.js'],
    ['const h = cond ? HOME : otra;', 'lab.js'],
    ["assert.match(salida, /HOME=\\/casa/);", 'lab.js'],
    ['echo "HOME=$T queda así"', 'lab.sh'],
    ["printf 'HOME=%s\\n' \"$T\"", 'lab.sh'],
    ["env['HOME'] === dir", 'lab.js'],
  ]) {
    assert.strictEqual(regla.faltas(no, ruta).casa, false, `vio de más: ${no}`);
  }
});

test('ReglaCasa_Declarada — la declaración vale en un comentario y con motivo', () => {
  const regla = require(REGLA);
  assert.strictEqual(regla.faltas('// casa-de-prueba: prueba qué pasa sin HOME\nconst env = { HOME: "" };', 'lab.js').casa, false);
  assert.strictEqual(regla.faltas('# casa-de-prueba: la pieza misma\nexport HOME="$1"', 'lab.sh').casa, false);
  assert.strictEqual(regla.faltas('# casa-de-prueba:\nexport HOME="$1"', 'lab.sh').casa, true, 'sin motivo no vale');
  assert.strictEqual(regla.faltas("const n = 'casa-de-prueba: no';\nconst env = { HOME: t };", 'lab.js').casa, true, 'en un texto del código no vale');
});

/** Las pruebas: los .js y .sh bajo una carpeta `tests`, en `scripts/` y `skills/`. */
function pruebas(dir, esPrueba, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) pruebas(p, esPrueba, out);
    else if (esPrueba(relativa(p))) out.push(p);
  }
  return out;
}

function leerListas(regla) {
  const publica = path.join(RAIZ, regla.BASELINES[0]);
  assert.ok(fs.existsSync(publica), `falta ${regla.BASELINES[0]}`);
  return regla.readBaselinesFromDisk(RAIZ);
}

test('ReglaCasa_Lista_SoloSeAchica — la lista de las que ya existían sólo puede achicarse', () => {
  const regla = require(REGLA);
  for (const lista of leerListas(regla)) {
    const sobran = [];
    for (const r of lista.casa) {
      const abs = path.join(RAIZ, r);
      if (!fs.existsSync(abs)) { sobran.push(`${r}: ya no existe`); continue; }
      if (!regla.faltas(fs.readFileSync(abs, 'utf8'), r).casa) sobran.push(`${r}: ya cumple`);
    }
    assert.deepStrictEqual(lista.casa, [...new Set(lista.casa)].sort(), `${lista.file}: la lista va ordenada y sin repetidos`);
    assert.deepStrictEqual(sobran, [], `sacalas de ${lista.file}: la lista sólo guarda las que todavía no cumplen\n  ${sobran.join('\n  ')}`);
  }
});

test('ReglaCasa_RepoReal_Limpio — ninguna prueba nueva arma su casa a mano', () => {
  const regla = require(REGLA);
  const todas = ['scripts', 'skills'].filter((c) => fs.existsSync(path.join(RAIZ, c))).flatMap((c) => pruebas(path.join(RAIZ, c), regla.isTestFile));
  assert.ok(todas.length > 100, `pocas pruebas (${todas.length}): no miré lo que debía`);
  const enLista = new Set(leerListas(regla).flatMap((l) => l.casa));
  const nuevas = [];
  for (const f of todas) {
    const r = relativa(f);
    const falta = regla.faltas(fs.readFileSync(f, 'utf8'), r);
    if (falta.casa && !enLista.has(r)) nuevas.push(`${r}:${falta.casaLine}: arma su casa a mano`);
  }
  assert.deepStrictEqual(nuevas, [], `${regla.FIX}:\n  ${nuevas.join('\n  ')}`);
});
