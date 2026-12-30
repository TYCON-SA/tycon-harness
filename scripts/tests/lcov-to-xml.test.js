'use strict';
// MEDICIÓN TEMPORAL, no va a main (T-2549): ¿la caída de Node en los frenos de Windows es el error que Node arregló en la
// v24.22.0 (nodejs/node#65778: un guion de vm que se destruye después de que su hilo soltó la memoria)?
// Con «page heap» de Windows, escribir o leer memoria ya soltada corta en el acto: deja de ser azar. Corre lo mismo con el
// Node fijo del arnés y con el nuevo, y si uno se cae imprime los nombres de las funciones y quién había soltado esa memoria.
// Nunca guarda ni sube la memoria del proceso.
// stable-data: el reloj sólo mide cuánto dura la medición
// casa-de-prueba: la carpeta personal del freno es una de mkdtemp
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const GATE = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js');
const EDIT = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'hook-pre-edit.js');
const NUEVO = 'v24.23.0';
const A_LA_VEZ = 3;
const MIN_CON_CONTROL = 7;
const MIN_SIN_CONTROL = 5;
const dice = (l) => console.log(`✖ MEDIDA ${l}`);
const entero = (nombre, t) => { const s = String(t).replace(/\s+/g, ' ').trim(); for (let i = 0; i < s.length && i < 2600; i += 260) dice(`${nombre} ${1 + i / 260}: ${s.slice(i, i + 260)}`); };
const bajar = (url) => new Promise((ok, mal) => https.get(url, (r) => { const t = []; r.on('data', (d) => t.push(d)); r.on('end', () => (r.statusCode === 200 ? ok(Buffer.concat(t)) : mal(new Error(`${url}: ${r.statusCode}`)))); }).on('error', mal));

async function bajarDeNode(version, archivo) {
  const suma = String(await bajar(`https://nodejs.org/dist/${version}/SHASUMS256.txt`)).split('\n').map((l) => l.split(/\s+/)).find((x) => x[1] === archivo)[0];
  const cuerpo = await bajar(`https://nodejs.org/dist/${version}/${archivo}`);
  if (crypto.createHash('sha256').update(cuerpo).digest('hex') !== suma) throw new Error(`la suma de ${archivo} no coincide`);
  return cuerpo;
}

async function simbolos(base, version) {
  const z = path.join(base, 'pdb.7z');
  fs.writeFileSync(z, await bajarDeNode(version, 'win-x64/node_pdb.7z'));
  const a = path.join(base, `pdb-${version}`);
  const r = spawnSync(path.join(process.env.ProgramFiles, '7-Zip', '7z.exe'), ['x', '-y', `-o${a}`, z], { encoding: 'utf8', windowsHide: true });
  fs.rmSync(z);
  if (r.status !== 0) throw new Error(`7z: ${r.error ? r.error.code : r.status}`);
  return a;
}

/** El control de memoria de Windows, entero y con la pila de quién pidió y quién soltó, para ese programa por su nombre. */
function controlDeMemoria(exe) {
  const clave = `HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\${path.basename(exe)}`;
  for (const [n, v] of [['GlobalFlag', '0x02001000'], ['PageHeapFlags', '0x3']]) {
    const r = spawnSync('reg', ['add', clave, '/v', n, '/t', 'REG_DWORD', '/d', v, '/f'], { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`reg ${n}: ${r.stderr || r.error}`);
  }
}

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
async function rondas(titulo, casos, min) {
  // reloj: cuántos minutos se repite la vuelta; no decide si algo está bien
  const hasta = Date.now() + min * 60000;
  let n = 0;
  await Promise.all(Array.from({ length: A_LA_VEZ }, async () => {
    while (Date.now() < hasta) {
      const c = casos[n++ % casos.length];
      const r = await correr(c.bin, c.args, c.o);
      c.salidas = c.salidas || {};
      const que = /salida 3221225477/.test(r.e) ? `${r.c} porque el hijo se cayó (3221225477)` : r.c;
      c.salidas[que] = (c.salidas[que] || 0) + 1;
      if (r.c !== 0 && !c.texto) c.texto = r.e.replace(/\s+/g, ' ').slice(0, 200);
    }
  }));
  for (const c of casos) { const veces = Object.values(c.salidas || {}).reduce((a, b) => a + b, 0); dice(`${titulo} · ${c.nombre}: ${veces} veces, salidas ${JSON.stringify(c.salidas || {})}${c.texto ? ` · dijo: ${c.texto}` : ''}`); }
}

const tramo = (t, a, b) => { const m = new RegExp(`^${a}\\s*$([\\s\\S]*?)^${b}\\s*$`, 'm').exec(t.replace(/\r/g, '')); return m ? m[1] : null; };
/** Corre el caso con el depurador, con los programas que lance, hasta que uno se caiga. */
function bajoDepurador(cdb, pdb, base, caso) {
  const alCaer = '.echo CAIDA-DESDE; .exr -1; kc 40; .echo CAIDA-HASTA; .echo LIBRE-DESDE; !heap -p -a @$exr_param1; .echo LIBRE-HASTA; q';
  const orden = path.join(base, 'orden.txt');
  fs.writeFileSync(orden, `sxi ibp\r\n${['av', 'c0000374', 'c0000409'].map((x) => `sxe -c "${alCaer}" ${x}\r\n`).join('')}g\r\n`);
  return new Promise((ok) => {
    const fd = caso.o && caso.o.entrada ? fs.openSync(caso.o.entrada, 'r') : null;
    const env = { ...((caso.o && caso.o.env) || process.env), _NT_SYMBOL_PATH: '' };
    // la entrada del caso va por un archivo: el depurador leería sus órdenes de la suya
    const h = spawn(cdb, ['-o', '-G', '-y', pdb, '-cf', orden, caso.bin, ...caso.args], { cwd: caso.o && caso.o.cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    if (fd !== null) fs.closeSync(fd);
    let t = '';
    const reloj = setTimeout(() => spawnSync('taskkill', ['/T', '/F', '/PID', String(h.pid)], { stdio: 'ignore', windowsHide: true }), 120000);
    h.stdout.on('data', (d) => { t += d; });
    h.stderr.on('data', (d) => { t += d; });
    h.on('error', (e) => { clearTimeout(reloj); ok({ c: e.code, t }); });
    h.on('close', (c) => { clearTimeout(reloj); ok({ c, t }); });
  });
}

// lo que describe el arreglo de Node: un hilo que compila unos guiones, junta basura y sale con `process.exit`
const HILO = `const { Worker, isMainThread } = require('worker_threads');
if (isMainThread) { new Worker(__filename).on('exit', (c) => { process.exitCode = c; }); }
else { const vm = require('vm');
for (let r = 0; r < 4; r++) { for (let i = 0; i < 300; i++) new vm.Script('(function f' + i + '(){return ' + i + '})'); const a = []; for (let i = 0; i < 150000; i++) a.push({ i, s: 'x' + i }); }
process.exit(0); }`;

async function principal() {
  if (process.platform !== 'win32') { dice('sólo en Windows'); process.exitCode = 1; return; }
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'medir-caida-')));
  const viejo = process.version;
  const cuerpos = { [viejo]: fs.readFileSync(process.execPath), [NUEVO]: await bajarDeNode(NUEVO, 'win-x64/node.exe') };
  const bins = {};
  for (const [v, cuerpo] of Object.entries(cuerpos)) {
    bins[v] = { con: path.join(base, `node-con-${v.replace(/\D/g, '')}.exe`), sin: path.join(base, `node-sin-${v.replace(/\D/g, '')}.exe`) };
    for (const f of Object.values(bins[v])) fs.writeFileSync(f, cuerpo);
    controlDeMemoria(bins[v].con);
  }
  const casa = path.join(base, 'casa');
  const repo = path.join(casa, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'module.exports = 1;\n');
  spawnSync('git', ['init', '-q'], { cwd: repo, windowsHide: true });
  const env = { TYCON_NO_RUN_CHANGE: '1', TYCON_BASH_GATE_TIMEOUT_S: '50', TYCON_PRE_EDIT_TIMEOUT_S: '50' };
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('TYCON_') && k !== 'CLAUDE_CODE_SESSION_ID') env[k] = v;
  Object.assign(env, { HOME: casa, USERPROFILE: casa });
  const pedido = (nombre, e) => { const f = path.join(base, `${nombre}.json`); fs.writeFileSync(f, JSON.stringify({ session_id: 's-medir', cwd: repo, ...e })); return f; };
  const consola = pedido('consola', { tool_name: 'Bash', tool_input: { command: 'ls src' } });
  const editar = pedido('editar', { tool_name: 'Edit', tool_input: { file_path: path.join(repo, 'src', 'a.js'), old_string: '1', new_string: '2' } });
  const hilo = path.join(base, 'hilo.js');
  fs.writeFileSync(hilo, HILO);
  const casos = (cual) => Object.entries(bins).flatMap(([v, b]) => [
    { nombre: `hilo con guiones de vm, ${v}`, bin: b[cual], args: [hilo], v },
    { nombre: `el freno de escrituras con «ls src», ${v}`, bin: b[cual], args: [GATE], o: { cwd: repo, env, entrada: consola }, v },
    { nombre: `el freno de antes de editar, ${v}`, bin: b[cual], args: [EDIT], o: { cwd: repo, env, entrada: editar }, v },
  ]);
  const con = casos('con');
  await rondas('con el control de memoria', con, MIN_CON_CONTROL);
  const cdb = ['Program Files (x86)', 'Program Files'].map((p) => path.join('C:\\', p, 'Windows Kits', '10', 'Debuggers', 'x64', 'cdb.exe')).find((f) => fs.existsSync(f));
  const cayeron = con.filter((c) => Object.keys(c.salidas || {}).some((k) => /3221225477/.test(k)));
  if (!cdb) dice('la máquina no trae cdb.exe: sin pilas');
  else {
    const pdbs = {};
    for (const c of cayeron) {
      pdbs[c.v] = pdbs[c.v] || await simbolos(base, c.v);
      // el freno se corre directo como hijo, sin su padre, con el pedido por un archivo que lee `--entrada`
      let visto = null;
      const lanzador = path.join(base, 'lanzador.js');
      if (c.o && c.o.entrada) fs.writeFileSync(lanzador, `const r = require('child_process').spawnSync(process.execPath, [${JSON.stringify(c.args[0])}], { input: require('fs').readFileSync(${JSON.stringify(c.o.entrada)}), windowsHide: true });\nprocess.exit(r.status === null ? 1 : r.status);\n`);
      const directo = c.o && c.o.entrada ? { ...c, args: [lanzador] } : c;
      for (let i = 0; i < 12 && !visto; i++) {
        const r = await bajoDepurador(cdb, pdbs[c.v], base, directo);
        const pila = tramo(r.t, 'CAIDA-DESDE', 'CAIDA-HASTA');
        if (pila) { visto = true; entero(`pila · ${c.nombre}`, pila); entero(`quién la soltó · ${c.nombre}`, tramo(r.t, 'LIBRE-DESDE', 'LIBRE-HASTA') || 'sin dato'); }
        else if (i === 0) entero(`sin caída bajo el depurador (salida ${r.c}) · ${c.nombre}`, r.t.replace(/^ModLoad:.*$/gm, '').slice(-500));
      }
      if (!visto) dice(`sin pila en 12 vueltas · ${c.nombre}`);
    }
  }
  await rondas('sin el control de memoria', casos('sin'), MIN_SIN_CONTROL);
  try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }); } catch { /* lo borra la máquina */ }
  process.exitCode = 1;
}
principal().catch((e) => { dice(`se cortó: ${String(e.stack).split('\n').slice(0, 3).join(' ')}`); process.exitCode = 1; });
