'use strict';
/**
 * state-dir-parity.test.js — la carpeta del estado y la de los registros sueltos, dichas en shell y en JS, son la misma.
 *
 * La regla vive en dos lenguajes: `scripts/lib/state-dir.sh` (para los hooks en shell, que no pueden pagar el arranque
 * de Node en cada comando) y `tycon-home.js` + `scripts/lib/loose-logs.js` (para los guiones en JS). Dos copias se
 * separan solas si nadie las compara: esta prueba corre los mismos casos por los dos y exige el mismo resultado, y además
 * el resultado esperado (si los dos se equivocaran igual, la paridad sola no lo vería).
 *
 * Node corre en un proceso aparte con `HOME=<laboratorio>` y pide `stateDir()` SIN argumento: así `ownRootOf` lee
 * `TYCON_HOME` como en una máquina (con un `home` distinto de `os.homedir()` la ignora).
 * 🔴 Nada toca el HOME real.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
// la misma ruta en cualquier forma: en Windows el shell la da como /tmp/… o /c/… y node como C:\…
const { samePath } = require('./lib/path-forms.js');

const ROOT = path.resolve(__dirname, '..', '..');
// la ruta le llega al shell por el ambiente, no por la línea de comando que arma
const SH = path.join(ROOT, 'scripts', 'lib', 'state-dir.sh');
const HOME_JS = path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js');
const LOOSE_JS = path.join(ROOT, 'scripts', 'lib', 'loose-logs.js');
const CLAUDE = '.' + 'claude';
const NATIVE_PATH_SH = path.join(__dirname, 'lib', 'native-path.sh');

/** Las rutas que dio el shell, en la forma que lee node: en Windows, cada una por native_path (cygpath); fuera, igual. */
function nativeLines(lines) {
  if (process.platform !== 'win32') return lines;
  const r = spawnSync('bash', ['-c', '. "$NATIVE_PATH_SH" && for p in "$@"; do native_path "$p"; done', '_', ...lines],
    { env: { ...process.env, NATIVE_PATH_SH }, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `native_path salió ${r.status}: ${r.stderr}`);
  return r.stdout.replace(/\n$/, '').split('\n');
}

/** ¿Las dos listas nombran las mismas carpetas, una por una? */
const sameLines = (a, b) => a.length === b.length && a.every((p, i) => samePath(p, b[i]));
/** ¿La ruta que imprimió el shell es `want`? */
const isPath = (printed, want) => sameLines(nativeLines([String(printed)]), [want]);

function cleanEnv(home, tyconHome) {
  const env = Object.assign({}, process.env, { HOME: home, USERPROFILE: home });
  delete env.TYCON_HOME;
  if (tyconHome !== undefined) env.TYCON_HOME = tyconHome;
  return env;
}

/** Lo que dice el shell: [carpeta del estado, carpeta de los registros sueltos]. */
function fromShell(home, tyconHome, cwd) {
  const r = spawnSync('bash', ['-c', '. "$STATE_DIR_SH" && tycon_state_dir && printf "\\n" && tycon_logs_dir'],
    { env: { ...cleanEnv(home, tyconHome), STATE_DIR_SH: SH }, cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `state-dir.sh salió ${r.status}: ${r.stderr}`);
  return nativeLines(r.stdout.split('\n'));
}

/** Lo que dice JS, en un Node aparte con el HOME del laboratorio. */
function fromNode(home, tyconHome, cwd) {
  const code = 'const TH = require(process.argv[1]); const L = require(process.argv[2]);'
    + 'process.stdout.write(TH.stateDir() + "\\n" + L.looseLogsDir());';
  const r = spawnSync(process.execPath, ['-e', code, HOME_JS, LOOSE_JS], { env: cleanEnv(home, tyconHome), cwd, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `node salió ${r.status}: ${r.stderr}`);
  return r.stdout.split('\n');
}

function lab() {
  // realpath: en Mac el temporal vive detrás de un enlace, y las rutas se comparan como texto
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'state-dir-parity-')));
}

const CASES = [
  {
    name: '~/.tycon/state existe: la máquina vive en la casa propia',
    setup: (h) => { fs.mkdirSync(path.join(h, '.tycon', 'state'), { recursive: true }); },
    tyconHome: () => undefined,
    want: (h) => [path.join(h, '.tycon', 'state'), path.join(h, '.tycon', 'state')],
  },
  {
    name: 'sin ~/.tycon/state: el estado y los registros, donde siempre',
    setup: () => {},
    tyconHome: () => undefined,
    want: (h) => [path.join(h, CLAUDE, '.tycon-pipeline'), path.join(h, CLAUDE)],
  },
  {
    name: 'TYCON_HOME absoluta con su state',
    setup: (h) => { fs.mkdirSync(path.join(h, 'casa', 'state'), { recursive: true }); },
    tyconHome: (h) => path.join(h, 'casa'),
    want: (h) => [path.join(h, 'casa', 'state'), path.join(h, 'casa', 'state')],
  },
  {
    name: 'TYCON_HOME relativa no vale: cae a ~/.tycon, que no existe',
    setup: (h) => { fs.mkdirSync(path.join(h, 'casa', 'state'), { recursive: true }); },
    tyconHome: () => 'casa',
    want: (h) => [path.join(h, CLAUDE, '.tycon-pipeline'), path.join(h, CLAUDE)],
  },
  {
    name: 'TYCON_HOME relativa no vale: cae a ~/.tycon, que existe',
    setup: (h) => { fs.mkdirSync(path.join(h, 'casa', 'state'), { recursive: true }); fs.mkdirSync(path.join(h, '.tycon', 'state'), { recursive: true }); },
    tyconHome: () => 'casa',
    want: (h) => [path.join(h, '.tycon', 'state'), path.join(h, '.tycon', 'state')],
  },
  {
    name: 'TYCON_HOME con espacios adentro de la ruta',
    setup: (h) => { fs.mkdirSync(path.join(h, 'mi casa', 'state'), { recursive: true }); },
    tyconHome: (h) => path.join(h, 'mi casa'),
    want: (h) => [path.join(h, 'mi casa', 'state'), path.join(h, 'mi casa', 'state')],
  },
  {
    name: 'TYCON_HOME con blancos en los bordes: se recortan, como trim() en JS',
    setup: (h) => { fs.mkdirSync(path.join(h, 'casa', 'state'), { recursive: true }); },
    tyconHome: (h) => `  ${path.join(h, 'casa')}\t `,
    want: (h) => [path.join(h, 'casa', 'state'), path.join(h, 'casa', 'state')],
  },
  {
    name: 'TYCON_HOME absoluta SIN su state: no vive en la casa propia aunque ~/.tycon/state exista',
    setup: (h) => { fs.mkdirSync(path.join(h, 'casa'), { recursive: true }); fs.mkdirSync(path.join(h, '.tycon', 'state'), { recursive: true }); },
    tyconHome: (h) => path.join(h, 'casa'),
    want: (h) => [path.join(h, CLAUDE, '.tycon-pipeline'), path.join(h, CLAUDE)],
  },
  {
    name: 'TYCON_HOME con «..» que pasa por una carpeta que no existe: se resuelve por el texto, como JS',
    setup: (h) => { fs.mkdirSync(path.join(h, 'casa', 'state'), { recursive: true }); },
    tyconHome: (h) => `${h}/no-existe/../casa`,
    want: (h) => [path.join(h, 'casa', 'state'), path.join(h, 'casa', 'state')],
  },
  {
    name: 'TYCON_HOME con blancos que no son ASCII en los bordes (BOM, NBSP): se recortan, como trim() en JS',
    setup: (h) => { fs.mkdirSync(path.join(h, 'casa', 'state'), { recursive: true }); },
    tyconHome: (h) => `﻿ ${path.join(h, 'casa')} 　`,
    want: (h) => [path.join(h, 'casa', 'state'), path.join(h, 'casa', 'state')],
  },
  {
    name: 'TYCON_HOME con un salto de línea al principio: se recorta',
    setup: (h) => { fs.mkdirSync(path.join(h, 'casa', 'state'), { recursive: true }); },
    tyconHome: (h) => `\n${path.join(h, 'casa')}`,
    want: (h) => [path.join(h, 'casa', 'state'), path.join(h, 'casa', 'state')],
  },
  {
    name: 'TYCON_HOME vacía: como sin la variable',
    setup: (h) => { fs.mkdirSync(path.join(h, '.tycon', 'state'), { recursive: true }); },
    tyconHome: () => '   ',
    want: (h) => [path.join(h, '.tycon', 'state'), path.join(h, '.tycon', 'state')],
  },
];

test('T1 Paridad_ShellYTyconHome @story-8.150 @ac-1 — state-dir.sh y tycon-home.js/loose-logs.js dan las mismas carpetas', () => {
  for (const c of CASES) {
    const h = lab();
    try {
      c.setup(h);
      const th = c.tyconHome(h);
      const sh = fromShell(h, th, h);
      const js = fromNode(h, th, h);
      assert.ok(sameLines(sh, js), `${c.name}: shell ${JSON.stringify(sh)} · JS ${JSON.stringify(js)}`);
      assert.ok(sameLines(sh, c.want(h)), `${c.name}: esperaba ${JSON.stringify(c.want(h))}, dieron ${JSON.stringify(sh)}`);
    } finally {
      fs.rmSync(h, { recursive: true, force: true });
    }
  }
});

test('T3 Paridad_CarpetaDeClaudeYSkills @story-8.24 — state-dir.sh y tycon-home.js dan la misma carpeta de Claude Code y las mismas skills instaladas', () => {
  for (const conCasaPropia of [false, true]) {
    const h = lab();
    try {
      if (conCasaPropia) fs.mkdirSync(path.join(h, '.tycon', 'state'), { recursive: true });
      const r = spawnSync('bash', ['-c', '. "$STATE_DIR_SH" && tycon_claude_dir && printf "\\n" && tycon_skills_dir'],
        { env: { ...cleanEnv(h), STATE_DIR_SH: SH }, cwd: h, encoding: 'utf8' });
      assert.strictEqual(r.status, 0, `state-dir.sh salió ${r.status}: ${r.stderr}`);
      const code = 'const TH = require(process.argv[1]); process.stdout.write(TH.claudeDir() + "\\n" + TH.installedSkillsDir());';
      const n = spawnSync(process.execPath, ['-e', code, HOME_JS], { env: cleanEnv(h), cwd: h, encoding: 'utf8' });
      assert.strictEqual(n.status, 0, `node salió ${n.status}: ${n.stderr}`);
      const fromSh = nativeLines(r.stdout.split('\n'));
      assert.ok(sameLines(fromSh, n.stdout.split('\n')), `casa propia=${conCasaPropia}: shell ${JSON.stringify(fromSh)} · JS ${JSON.stringify(n.stdout)}`);
      assert.ok(sameLines(fromSh, [path.join(h, CLAUDE), path.join(h, CLAUDE, 'agent-skills')]), `casa propia=${conCasaPropia}: shell ${JSON.stringify(fromSh)}`);
    } finally {
      fs.rmSync(h, { recursive: true, force: true });
    }
  }
});

test('T2 PreCommit_OwnHome_TrimsLikeJs — la casa propia del pre-commit recorta TYCON_HOME como trim() de JS', () => {
  // stable-data: lee el texto del gancho para sacar una función; no crea ningún commit
  const hook = fs.readFileSync(path.join(ROOT, 'scripts', 'hooks', 'git-pre-commit-global.sh'), 'utf8');
  const fn = (hook.match(/^harness_own_home\(\) \{[\s\S]*?^\}$/m) || [])[0];
  assert.ok(fn, 'el pre-commit tiene harness_own_home');
  const h = lab();
  try {
    fs.mkdirSync(path.join(h, 'casa', 'harness', 'scripts'), { recursive: true });
    for (const v of [`\n${path.join(h, 'casa')}`, `  ${path.join(h, 'casa')}\n`, `﻿${path.join(h, 'casa')} `]) {
      const r = spawnSync('bash', ['-c', 'eval "$FN"; harness_own_home'], { env: { ...cleanEnv(h, v), FN: fn }, encoding: 'utf8' });
      assert.ok(isPath(r.stdout, path.join(h, 'casa', 'harness')), `TYCON_HOME=${JSON.stringify(v)}: ${JSON.stringify(r.stdout)} ${r.stderr}`);
    }
  } finally {
    fs.rmSync(h, { recursive: true, force: true });
  }
});

// 🔴 Falla con (T-1961): el pre-commit tomaba como absoluta sólo una TYCON_HOME que empieza con `/`. Una de Windows
// (`C:\…`, `C:/…`) caía a ~/.tycon, y state-dir.sh sí la toma (con cygpath, en Git Bash). Un cygpath de juguete al frente
// del PATH la lleva a la casa del laboratorio: así se mide en cualquier sistema, y los dos tienen que dar la misma casa
test('T2c PreCommit_OwnHome_WindowsDriveLikeStateDir — la casa C:/… del pre-commit es la de state-dir.sh', () => {
  // stable-data: lee el texto del gancho para sacar una función; no crea ningún commit
  const hook = fs.readFileSync(path.join(ROOT, 'scripts', 'hooks', 'git-pre-commit-global.sh'), 'utf8');
  const fn = (hook.match(/^harness_own_home\(\) \{[\s\S]*?^\}$/m) || [])[0];
  assert.ok(fn, 'el pre-commit tiene harness_own_home');
  const h = lab();
  try {
    const casa = path.join(h, 'casa');
    fs.mkdirSync(path.join(casa, 'harness', 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(h, 'bin'));
    fs.writeFileSync(path.join(h, 'bin', 'cygpath'), '#!/bin/sh\n[ "$1" = -u ] && printf \'%s\' "$FAKE_CYGPATH_OUT"\n', { mode: 0o755 });
    for (const v of ['C:\\casa-de-prueba', 'C:/casa-de-prueba', ' d:\\casa-de-prueba\n']) {
      const env = { ...cleanEnv(h, v), FN: fn, STATE_DIR_SH: SH, FAKE_CYGPATH_OUT: casa, PATH: `${path.join(h, 'bin')}${path.delimiter}${process.env.PATH}` };
      const r = spawnSync('bash', ['-c', 'eval "$FN"; harness_own_home'], { env, encoding: 'utf8' });
      assert.ok(isPath(r.stdout, path.join(casa, 'harness')), `pre-commit, TYCON_HOME=${JSON.stringify(v)}: ${JSON.stringify(r.stdout)} ${r.stderr}`);
      const s = spawnSync('bash', ['-c', '. "$STATE_DIR_SH"; _tycon_home_root'], { env, encoding: 'utf8' });
      assert.ok(isPath(s.stdout, casa), `state-dir.sh, TYCON_HOME=${JSON.stringify(v)}: ${JSON.stringify(s.stdout)} ${s.stderr}`);
    }
  } finally {
    fs.rmSync(h, { recursive: true, force: true });
  }
});

test('T1b StateDirSh_CargadoNoCambiaNada @story-8.150 @ac-1 — cargarlo con «.» no exporta ni cambia el PATH', () => {
  const h = lab();
  try {
    const r = spawnSync('bash', ['-c', 'before="$(env | sort)"; . "$STATE_DIR_SH"; after="$(env | sort)"; [ "$before" = "$after" ] && echo igual'],
      { env: { ...cleanEnv(h), STATE_DIR_SH: SH }, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout.trim(), 'igual', 'cargar state-dir.sh cambió el ambiente');
  } finally {
    fs.rmSync(h, { recursive: true, force: true });
  }
});
