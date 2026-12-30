'use strict';
// MEDICIÓN TEMPORAL, no va a main: cuántas veces se cae Node al terminar un hilo (salida 3221225477) con el Node fijo
// del arnés y con la última 24, y si al freno de escrituras le pasa con el mismo comando de T10f.
// stable-data: el reloj sólo mide cuánto dura la medición
// casa-de-prueba: la carpeta personal del freno es una de mkdtemp, igual que en hostile-command-text.test.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const GATE = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js');
const MINUTOS = Number(process.env.MEASURE_MINUTES || 7);
const A_LA_VEZ = Number(process.env.MEASURE_PARALLEL || 4);
const NUEVO = 'v24.24.0';
const dice = (l) => console.log(`✖ MEDIDA ${l}`);

const bajar = (url) => new Promise((ok, mal) => https.get(url, (r) => {
  if (r.statusCode !== 200) { mal(new Error(`${url}: ${r.statusCode}`)); r.resume(); return; }
  const t = [];
  r.on('data', (d) => t.push(d));
  r.on('end', () => ok(Buffer.concat(t)));
}).on('error', mal));

async function nodeNuevo(base) {
  if (process.platform !== 'win32') return null;
  const sumas = String(await bajar(`https://nodejs.org/dist/${NUEVO}/SHASUMS256.txt`));
  const suma = sumas.split('\n').map((l) => l.split(/\s+/)).find((x) => x[1] === 'win-x64/node.exe')[0];
  const exe = await bajar(`https://nodejs.org/dist/${NUEVO}/win-x64/node.exe`);
  if (crypto.createHash('sha256').update(exe).digest('hex') !== suma) throw new Error('la suma no coincide');
  const f = path.join(base, 'node.exe');
  fs.writeFileSync(f, exe);
  spawnSync(f, ['--version'], { windowsHide: true });
  return f;
}

// un hilo que compila guiones, junta basura y sale con `process.exit`, como el análisis de un freno
const hilo = (cuerpo) => `const { Worker, isMainThread } = require('worker_threads');
if (isMainThread) { new Worker(__filename).on('exit', (c) => { process.exitCode = c; }); }
else { const vm = require('vm');
const compilar = (n) => { for (let i = 0; i < n; i++) new vm.Script('(function f' + i + '(){return ' + i + '})'); };
const basura = (n) => { const a = []; for (let i = 0; i < n; i++) a.push({ i, s: 'x' + i }); return a.length; };
${cuerpo}
process.exit(0); }`;
const FORMAS = {
  basura: hilo('for (let r = 0; r < 4; r++) { compilar(300); basura(150000); }'),
  'gc entero': hilo("require('v8').setFlagsFromString('--expose-gc'); const gc = vm.runInNewContext('gc'); compilar(800); gc();"),
  'gc de a poco': hilo("require('v8').setFlagsFromString('--expose-gc'); const gc = vm.runInNewContext('gc'); compilar(800); gc({ type: 'major', execution: 'async' }); basura(20000);"),
};

function correr(bin, args, o = {}) {
  return new Promise((ok) => {
    const fd = o.entrada ? fs.openSync(o.entrada, 'r') : null;
    const h = spawn(bin, args, { cwd: o.cwd, env: o.env || process.env, stdio: [fd === null ? 'ignore' : fd, 'ignore', 'pipe'], windowsHide: true });
    if (fd !== null) fs.closeSync(fd);
    let e = '';
    h.stderr.on('data', (d) => { e += d; });
    h.on('error', (x) => ok({ c: x.code, e }));
    h.on('close', (c, s) => ok({ c: c === null ? s : c, e }));
  });
}

/** Los casos por turno, `A_LA_VEZ` a la vez, durante `min` minutos: así cada uno corre con la misma carga. */
async function rondas(casos, min) {
  const hasta = Date.now() + min * 60000;
  let n = 0;
  await Promise.all(Array.from({ length: A_LA_VEZ }, async () => {
    while (Date.now() < hasta) {
      const c = casos[n++ % casos.length];
      const r = await c.correr();
      c.salidas = c.salidas || {};
      c.salidas[r.c] = (c.salidas[r.c] || 0) + 1;
      if (r.c !== 0 && !c.texto) c.texto = r.e.replace(/\s+/g, ' ').slice(0, 220);
    }
  }));
  for (const c of casos) dice(`${c.nombre}: salidas ${JSON.stringify(c.salidas || {})}${c.texto ? ` · dijo: ${c.texto}` : ''}`);
}

async function principal() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'medir-caida-')));
  let nuevo = null;
  try { nuevo = await nodeNuevo(base); } catch (e) { dice(`no pude bajar ${NUEVO}: ${e.message}`); }
  const nodos = [[process.version, process.execPath], ...(nuevo ? [[NUEVO, nuevo]] : [])];
  const casos = [];
  for (const [forma, codigo] of Object.entries(FORMAS)) {
    const f = path.join(base, `${forma.replace(/\s/g, '-')}.js`);
    fs.writeFileSync(f, codigo);
    for (const [v, bin] of nodos) casos.push({ nombre: `hilo que sale, ${forma}, ${v}`, correr: () => correr(bin, [f]) });
  }
  await rondas(casos, MINUTOS);

  const casa = path.join(base, 'casa');
  const repo = path.join(casa, 'repo');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'specs', 'story-1.1.md'), '---\nepic: 1\nstory: "1.1"\ntitle: "x"\nstatus: in-progress\n---\n# x\n');
  spawnSync('git', ['init', '-q'], { cwd: repo, windowsHide: true });
  const env = { TYCON_NO_RUN_CHANGE: '1', TYCON_BASH_GATE_TIMEOUT_S: '50' };
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('TYCON_') && k !== 'CLAUDE_CODE_SESSION_ID') env[k] = v;
  Object.assign(env, { HOME: casa, USERPROFILE: casa });
  const command = `grep "sed -i s/a/b/ specs/story-1.1.md" README.md${' | cat'.repeat(10)}`;
  const entrada = path.join(base, 'entrada.json');
  fs.writeFileSync(entrada, JSON.stringify({ tool_name: 'Bash', session_id: 's-hostil', cwd: repo, tool_input: { command } }));
  const freno = [];
  for (const [v, bin] of nodos) {
    freno.push({ nombre: `el freno de T10f, ${v}`, correr: () => correr(bin, [GATE], { cwd: repo, env, entrada }) });
    freno.push({ nombre: `el freno de T10f con más limpiezas de memoria, ${v}`, correr: () => correr(bin, ['--gc-interval=20000', GATE], { cwd: repo, env, entrada }) });
  }
  await rondas(freno, MINUTOS * 2);
  process.exitCode = 1;
}
principal();
