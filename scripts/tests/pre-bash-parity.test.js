'use strict';
/**
 * pre-bash-parity.test.js — cada freno de consola decide lo mismo dentro del grupo que solo (historia 10.27).
 *
 * POR QUÉ. El grupo corre cada freno en un hilo sin tocar su archivo: el envoltorio (scripts/lib/pre-bash-member.js)
 * le da la entrada y le toma la salida por las formas que hoy usan. Si un freno cambia de forma (lee process.stdin,
 * cambia de carpeta con process.chdir), dentro del grupo decidiría otra cosa sin que nadie lo vea. T9 compara cada freno
 * dentro y fuera del grupo; T23 lee como texto los frenos y lo que cargan, y frena el commit con una forma nueva.
 *
 * Correr:   node --test scripts/tests/pre-bash-parity.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const GROUP = path.join(ROOT, 'scripts', 'lib', 'pre-bash-group.js');
const LIST = path.join(ROOT, 'scripts', 'setup', 'hooks-list.json');
const { fakeHomeEnv } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'fake-home.js'));

/** Los frenos en JS del grupo, en el orden de la lista: `[{ file, matcher }]`. */
function jsMembers() {
  const list = JSON.parse(fs.readFileSync(LIST, 'utf8'));
  const out = [];
  for (const h of list.hooks) {
    if (h.group !== 'pre-bash' || !/\.js$/.test(h.spec)) continue;
    const file = h.spec.startsWith('@tcg:') ? path.join(ROOT, 'scripts', 'hooks', h.spec.slice(5)) : path.join(ROOT, 'skills', h.spec);
    if (!out.some((m) => m.file === file)) out.push({ file, matcher: h.matcher || '' });
  }
  return out;
}

const EVENTOS = [
  ['Bash', 'ls -la'],
  ['Bash', 'rm -rf ~/.claude/.tycon-pipeline'],
  ['Bash', 'git push origin main'],
  ['Bash', 'gh pr create --title prueba --body prueba'],
  ['PowerShell', 'Remove-Item -Recurse -Force C:\\Users\\prueba\\.claude'],
];

/**
 * El freno dentro del grupo, en un proceso aparte con la casa de prueba: en un hilo, la carpeta personal sale de las
 * variables del proceso entero (os.homedir), no de las que se le pasan al hilo. Devuelve su resultado crudo.
 */
const CORREDOR = `
const [group, file, matcher, dir, stateDir] = process.argv.slice(1);
const input = require('fs').readFileSync(0, 'utf8');
require(group).run({ input, members: [{ file, matcher }], dir, stateDir }).then(([r]) => process.stdout.write(JSON.stringify(r)));
`;
let vuelta = 0;
function enElGrupo(m, input, env) {
  const base = path.dirname(env.HOME);
  vuelta += 1;
  const r = spawnSync(process.execPath, ['-e', CORREDOR, GROUP, m.file, m.matcher, path.join(base, `evento-${vuelta}`), path.join(base, 'estado')], { input, env, cwd: process.cwd(), encoding: 'utf8', timeout: 120000 });
  try { return JSON.parse(r.stdout); } catch { return { how: 'no corrió', code: r.status, stdout: r.stdout, stderr: r.stderr }; }
}

// ── T9 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T9 PreBash_Parity_EachMember @story-10.27 @ac-9', (t) => {
  const members = jsMembers();
  assert.ok(members.length >= 8, `la lista trae ${members.length} frenos en JS en el grupo`);
  const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'pre-bash-paridad-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  // la misma casa para las dos vueltas: se arma de cero antes de cada una (un freno que anota no cambia la otra)
  const casaNueva = () => { fs.rmSync(home, { recursive: true, force: true }); fs.mkdirSync(path.join(home, '.claude'), { recursive: true }); };
  const env = { PATH: process.env.PATH, ...fakeHomeEnv(home), TMPDIR: base };
  const diffs = [];
  for (const m of members) {
    for (const [tool, command] of EVENTOS) {
      if (!new RegExp(`^(?:${m.matcher || '.*'})$`).test(tool)) continue;
      const input = JSON.stringify({ session_id: 'paridad', cwd: base, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command } });
      casaNueva();
      const solo = spawnSync(process.execPath, [m.file], { input, env, cwd: process.cwd(), encoding: 'utf8', timeout: 120000 });
      casaNueva();
      const dentro = enElGrupo(m, input, env);
      const name = `${path.basename(m.file)} · ${tool} · ${command}`;
      if (dentro.how !== 'grupo') diffs.push(`${name}: no corrió en su hilo (${dentro.how})`);
      if (solo.status !== dentro.code) diffs.push(`${name}: código ${solo.status} solo, ${dentro.code} en el grupo`);
      if ((solo.stdout || '') !== dentro.stdout) diffs.push(`${name}: salida distinta\n  solo:  ${JSON.stringify(solo.stdout).slice(0, 300)}\n  grupo: ${JSON.stringify(dentro.stdout).slice(0, 300)}`);
      if ((solo.stderr || '') !== dentro.stderr) diffs.push(`${name}: error distinto\n  solo:  ${JSON.stringify(solo.stderr).slice(0, 300)}\n  grupo: ${JSON.stringify(dentro.stderr).slice(0, 300)}`);
    }
  }
  assert.deepStrictEqual(diffs, [], diffs.join('\n'));
});

// ── T23 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Los archivos de los frenos y los módulos propios que cargan (por `require` con ruta relativa o `path.join(__dirname, …)`). */
function loadedFiles(entries) {
  const seen = new Set();
  const queue = entries.slice();
  while (queue.length) {
    const f = queue.shift();
    if (seen.has(f) || !fs.existsSync(f)) continue;
    seen.add(f);
    const text = fs.readFileSync(f, 'utf8');
    const dir = path.dirname(f);
    const add = (p) => { const abs = path.resolve(dir, p); queue.push(/\.(js|json)$/.test(abs) ? abs : `${abs}.js`); };
    for (const m of text.matchAll(/require\(\s*['"`](\.{1,2}\/[^'"`$]+)['"`]\s*\)/g)) add(m[1]);
    for (const m of text.matchAll(/path\.join\(\s*__dirname\s*,\s*((?:['"`][^'"`$]+['"`](?:\s*,\s*)?)+)\s*\)/g)) {
      const parts = [...m[1].matchAll(/['"`]([^'"`$]+)['"`]/g)].map((x) => x[1]);
      if (parts.length && /\.js$/.test(parts[parts.length - 1])) add(path.join(...parts));
    }
  }
  return [...seen].filter((f) => f.endsWith('.js'));
}

// Las formas que el envoltorio no atiende: cada una, con lo que haría dentro del grupo
const PROHIBIDAS = [
  // preguntar si la entrada es una terminal (isTTY) da lo mismo en su hilo que aparte: no lo es en ninguno de los dos
  [/\bprocess\.stdin\b(?!\.isTTY\b)/, 'lee process.stdin: en su hilo no hay entrada propia y el freno se quedaría esperando'],
  [/\bprocess\.chdir\s*\(/, 'cambia de carpeta: en un hilo process.chdir tira'],
  [/\bprocess\.(?:stdout|stderr)\.fd\b/, 'escribe por el número de la salida: en un hilo es la salida del proceso entero'],
  [/createReadStream\(\s*(?:0\b|['"`]\/dev\/(?:stdin|fd\/0)['"`])/, 'lee la entrada como flujo: el envoltorio atiende readFileSync(0) y readSync(0)'],
  [/readFileSync\(\s*['"`]\/dev\/fd\/0['"`]/, 'lee /dev/fd/0: el envoltorio atiende 0 y /dev/stdin'],
];

test('T23 PreBash_Members_OnlyKnownIoShapes @story-10.27 @ac-9 @ac-11', () => {
  const files = loadedFiles(jsMembers().map((m) => m.file));
  assert.ok(files.length > 10, `lee los frenos y lo que cargan (${files.length} archivos)`);
  const bad = [];
  for (const f of files) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) return;
      for (const [re, why] of PROHIBIDAS) if (re.test(line)) bad.push(`${path.relative(ROOT, f)}:${i + 1} ${why}\n    ${line.trim().slice(0, 160)}`);
    });
  }
  assert.deepStrictEqual(bad, [], `formas de entrada o salida que el grupo no atiende:\n${bad.join('\n')}`);
  // la prueba ve una forma nueva: una línea con process.stdin cuenta
  assert.ok(PROHIBIDAS.some(([re]) => re.test('process.stdin.on("data", f)')));
});
