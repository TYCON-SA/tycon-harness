'use strict';
// MEDICIÓN TEMPORAL, no va a main: con el disco cargado, qué contesta Windows en cada paso del registro de tiempos: al
// tomar el candado, al mirarlo, al soltarlo y al cambiar el archivo por el nuevo.
// stable-data: el reloj sólo mide cuánto dura cada parte
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const LIB = path.resolve(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'suite-times.js');
const MIN = Number(process.env.MEASURE_MINUTES || 5) * 60000;
const suma = (a, k) => { a[k] = (a[k] || 0) + 1; };

const PARTES = {
  // lo mismo que lanza la prueba, con el motivo a la vista
  append([g, quien]) {
    const st = require(LIB);
    const out = {};
    for (let i = 0; i < 50; i++) { const r = st.append(st.entryOf({ origen: 'gate', repo: quien, workers: 1, nucleos: 1, carga: 0, wallMs: i, suites: [{ s: 'x'.repeat(2000), ms: i, exit: 0 }] }), g, { max: 60 }); suma(out, r.ok ? 'ok' : r.reason.replace(/\S*[\\/]\S*/g, '<ruta>')); }
    return out;
  },
  // sólo el candado: tomarlo, mirarlo y soltarlo sin parar
  lock([f]) {
    const out = {};
    for (const hasta = Date.now() + MIN; Date.now() < hasta;) {
      let mio = false;
      try { fs.closeSync(fs.openSync(f, 'wx')); mio = true; suma(out, 'tomar ok'); } catch (e) { suma(out, `tomar ${e.code}`); }
      if (mio) { try { fs.rmSync(f, { force: true }); suma(out, 'soltar ok'); } catch (e) { suma(out, `soltar ${e.code}`); } } else { try { fs.statSync(f); suma(out, 'mirar ok'); } catch (e) { suma(out, `mirar ${e.code}`); } }
    }
    return out;
  },
  // sólo el cambio del archivo, con otro que lo lee
  swap([f]) {
    const out = {};
    for (const hasta = Date.now() + MIN; Date.now() < hasta;) { const t = `${f}.${process.pid}.tmp`; try { fs.writeFileSync(t, 'x'.repeat(120000)); } catch (e) { suma(out, `escribir ${e.code}`); continue; } try { fs.renameSync(t, f); suma(out, 'cambiar ok'); } catch (e) { suma(out, `cambiar ${e.code}`); } }
    return out;
  },
  read([f]) {
    const out = {};
    for (const hasta = Date.now() + MIN; Date.now() < hasta;) { try { fs.readFileSync(f); suma(out, 'leer ok'); } catch (e) { suma(out, `leer ${e.code}`); } }
    return out;
  },
  // carga de disco como la de otras pruebas a la vez
  noise([d, ms]) {
    const out = {};
    let i = 0;
    for (const hasta = Date.now() + Number(ms); Date.now() < hasta;) { const c = path.join(d, `${process.pid}-${i++}`); fs.mkdirSync(c); for (let k = 0; k < 20; k++) fs.writeFileSync(path.join(c, `f${k}.js`), 'x'.repeat(4000)); fs.rmSync(c, { recursive: true, force: true, maxRetries: 5 }); }
    return out;
  },
};
const lanzar = (parte, args) => new Promise((ok) => {
  const h = spawn(process.execPath, [__filename, parte, ...args.map(String)], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  let t = '';
  h.stdout.on('data', (d) => { t += d; });
  h.on('close', (c) => { let r = {}; try { r = JSON.parse(t); } catch { /* se cayó */ } if (c !== 0) suma(r, `salida ${c}`); ok(r); });
});
const juntar = (rs) => { const o = {}; for (const r of rs) for (const [k, v] of Object.entries(r)) o[k] = (o[k] || 0) + v; return JSON.stringify(o); };

async function principal() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'medir-registro-')));
  const ruido = Array.from({ length: 3 }, () => lanzar('noise', [base, MIN * 3.2]));
  const hasta = Date.now() + MIN * 2;
  const todo = [];
  let pares = 0;
  let mal = 0;
  await Promise.all([0, 1, 2].map(async (k) => {
    for (let n = 0; Date.now() < hasta; n++) { const g = path.join(base, `reg-${k}-${n}.jsonl`); const r = await Promise.all(['A', 'B'].map((q) => lanzar('append', [g, q]))); pares++; if (r.some((x) => Object.keys(x).some((m) => m !== 'ok'))) mal++; todo.push(...r); }
  }));
  console.log(`✖ MEDIDA como la prueba, con el disco cargado: ${mal} de ${pares} pares con falla; ${juntar(todo)}`);
  const f = path.join(base, 'archivo');
  fs.writeFileSync(f, 'x');
  const [l, s, r] = await Promise.all([Promise.all([1, 2, 3].map(() => lanzar('lock', [path.join(base, 'candado')]))), lanzar('swap', [f]), lanzar('read', [f])]);
  console.log(`✖ MEDIDA sólo el candado, tres procesos: ${juntar(l)}`);
  console.log(`✖ MEDIDA sólo el cambio del archivo, con uno que lo lee: ${juntar([s, r])}`);
  await Promise.all(ruido);
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 });
  process.exitCode = 1;
}

if (process.argv[2]) process.stdout.write(JSON.stringify(PARTES[process.argv[2]](process.argv.slice(3)))); else principal();
