'use strict';
// MEDICIÓN TEMPORAL, no va a main: en qué función se cae el Node fijo del arnés en Windows. Corre bajo el depurador de
// Windows un guion con muchos hilos, y si un proceso se cae imprime sólo los nombres de las funciones.
// Nunca guarda ni sube la memoria del proceso.
// stable-data: el reloj sólo mide cuánto dura la medición
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const MINUTOS = Number(process.env.MEASURE_MINUTES || 20);
const A_LA_VEZ = 6;
const VUELTA_MIN = 3;
const dice = (l) => console.log(`✖ MEDIDA ${l}`);
const entero = (nombre, t) => { const s = t.replace(/\s+/g, ' ').trim(); for (let i = 0; i < s.length && i < 2600; i += 260) dice(`${nombre} ${1 + i / 260}: ${s.slice(i, i + 260)}`); };
const bajar = (url) => new Promise((ok, mal) => https.get(url, (r) => { const t = []; r.on('data', (d) => t.push(d)); r.on('end', () => (r.statusCode === 200 ? ok(Buffer.concat(t)) : mal(new Error(`${url}: ${r.statusCode}`)))); }).on('error', mal));

async function simbolos(base) {
  const v = process.version;
  const suma = String(await bajar(`https://nodejs.org/dist/${v}/SHASUMS256.txt`)).split('\n').map((l) => l.split(/\s+/)).find((x) => x[1] === 'win-x64/node_pdb.7z')[0];
  const cuerpo = await bajar(`https://nodejs.org/dist/${v}/win-x64/node_pdb.7z`);
  if (crypto.createHash('sha256').update(cuerpo).digest('hex') !== suma) throw new Error('la suma de los símbolos no coincide');
  const z = path.join(base, 'pdb.7z');
  fs.writeFileSync(z, cuerpo);
  const siete = path.join(process.env.ProgramFiles, '7-Zip', '7z.exe');
  const r = spawnSync(siete, ['x', '-y', `-o${path.join(base, 'pdb')}`, z], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`7z: ${r.error ? r.error.code : r.status}`);
  fs.rmSync(z);
  return path.join(base, 'pdb');
}

/** Corre `args` con el depurador. Una caída sin dueño imprime la excepción y las pilas; lo demás sigue como sin él. */
function bajoDepurador(cdb, pdb, args, env, antes = '') {
  const alCaer = '.echo CAIDA-DESDE; .exr -1; kc 45; .echo CAIDA-HASTA; .echo HILOS-DESDE; ~*kc 9; .echo HILOS-HASTA; q';
  // por archivo: el comando lleva comillas, y el depurador lee la línea de comando a su modo
  const orden = path.join(pdb, `orden-${antes ? 'probe' : 'run'}.txt`);
  // cada tipo de caída, no sólo el acceso inválido: la memoria rota y el corte de emergencia son otras excepciones
  if (!fs.existsSync(orden)) fs.writeFileSync(orden, `${antes}${['av', 'sbo', 'ii', 'dz', 'sov', 'c0000374', 'c0000409', '*'].map((x) => `sxd -c2 "${alCaer}" ${x}\r\n`).join('')}g\r\n`);
  return new Promise((ok) => {
    const h = spawn(cdb, ['-G', '-y', pdb, '-cf', orden, process.execPath, ...args], { env: { ...process.env, ...env, _NO_DEBUG_HEAP: '1', _NT_SYMBOL_PATH: '' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, windowsVerbatimArguments: false });
    let t = '';
    h.stdout.on('data', (d) => { t += d; if (t.length > 4e6 && !t.includes('CAIDA-DESDE\r')) t = t.slice(-2e6); });
    h.stderr.on('data', (d) => { t += d; });
    h.on('error', (e) => ok({ c: e.code, t }));
    h.on('close', (c) => ok({ c, t }));
  });
}
const tramo = (t, a, b) => { const m = new RegExp(`^${a}\\s*$([\\s\\S]*?)^${b}\\s*$`, 'm').exec(t.replace(/\r/g, '')); return m ? m[1] : null; };

async function principal() {
  if (process.platform !== 'win32') { dice('sólo en Windows'); process.exitCode = 1; return; }
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'medir-volcado-')));
  const cdb = ['Program Files (x86)', 'Program Files'].map((p) => path.join('C:\\', p, 'Windows Kits', '10', 'Debuggers', 'x64', 'cdb.exe')).find((f) => fs.existsSync(f));
  if (!cdb) { dice('la máquina no trae cdb.exe'); process.exitCode = 1; return; }
  const pdb = await simbolos(base);
  // la prueba del instrumento: un proceso al que se le rompe la ejecución a propósito tiene que dar su pila
  const p = await bajoDepurador(cdb, pdb, ['-e', '1'], {}, 'r rip=0\r\n');
  dice(`el depurador ve una caída a propósito: ${tramo(p.t, 'CAIDA-DESDE', 'CAIDA-HASTA') ? 'sí' : `NO, salida ${p.c}`}`);
  if (!tramo(p.t, 'CAIDA-DESDE', 'CAIDA-HASTA')) entero('salida del depurador', p.t.slice(-1500));
  const guion = path.join(__dirname, `measure-loop-${process.pid}.js`);
  fs.writeFileSync(guion, spawnSync('git', ['show', '309ec533a:scripts/tests/pre-bash-group.test.js'], { cwd: ROOT, encoding: 'utf8', windowsHide: true }).stdout);
  const hasta = Date.now() + MINUTOS * 60000;
  const salidas = {};
  const vueltas = { n: 0 };
  let caidas = 0;
  const sueltas = { salidas: {}, n: 0 };
  let raras = 0;
  await Promise.all(Array.from({ length: A_LA_VEZ }, async (_, k) => {
    while (Date.now() < hasta) {
      // la mitad sin depurador: si se cae sólo ahí, el depurador cambia los tiempos y la tapa
      if (k % 2) {
        const s = await new Promise((ok) => { const h = spawn(process.execPath, [guion, 'loop'], { env: { ...process.env, MEASURE_MINUTES: String(VUELTA_MIN) }, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }); let t = ''; h.stdout.on('data', (d) => { t += d; }); h.on('close', (c) => ok({ c, t })); });
        sueltas.salidas[s.c] = (sueltas.salidas[s.c] || 0) + 1;
        sueltas.n += (s.t.match(/"modo":"/g) || []).length;
        continue;
      }
      const r = await bajoDepurador(cdb, pdb, [guion, 'loop'], { MEASURE_MINUTES: String(VUELTA_MIN) });
      salidas[r.c] = (salidas[r.c] || 0) + 1;
      if (r.c !== 0 && !r.t.includes('CAIDA-DESDE') && (raras += 1) <= 2) entero(`salida ${r.c} sin caída`, r.t.replace(/^ModLoad:.*$/gm, '').slice(-900));
      vueltas.n += (r.t.match(/"modo":"/g) || []).length;
      const pila = tramo(r.t, 'CAIDA-DESDE', 'CAIDA-HASTA');
      if (pila) { caidas++; if (caidas <= 3) { entero(`caída ${caidas}`, pila); entero(`caída ${caidas}, los demás hilos`, (tramo(r.t, 'HILOS-DESDE', 'HILOS-HASTA') || '').slice(0, 2600)); } }
    }
  }));
  fs.rmSync(guion, { force: true });
  dice(`Node ${process.version}: ${caidas} caídas en ${vueltas.n} vueltas, ${A_LA_VEZ} a la vez; salidas del depurador ${JSON.stringify(salidas)}`);
  dice(`Node ${process.version} sin depurador: ${sueltas.n} vueltas; salidas ${JSON.stringify(sueltas.salidas)}`);
  try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }); } catch { /* lo borra la máquina */ }
  process.exitCode = 1;
}
principal().catch((e) => { dice(`se cortó: ${String(e.stack).split('\n').slice(0, 3).join(' ')}`); process.exitCode = 1; });
