'use strict';
// MEDICIÓN TEMPORAL, no va a main: el caso T3 de verdad del registro de tiempos, con la biblioteca de main y con la
// arreglada, por turno, mientras el corredor corre otras pruebas pesadas al lado.
// stable-data: el reloj sólo mide cuánto dura la medición
// reloj: la medición dura un tiempo fijo, no espera una condición
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const LIBS = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');
const MINUTOS = Number(process.env.MEASURE_MINUTES || 22);
const A_LA_VEZ = Number(process.env.MEASURE_PARALLEL || 2);

function correr(archivo) {
  return new Promise((ok) => {
    const h = spawn(process.execPath, ['--test-name-pattern=^T3 ', archivo], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let t = '';
    h.stdout.on('data', (d) => { t += d; });
    h.stderr.on('data', (d) => { t += d; });
    h.on('close', (c) => ok({ c, t }));
  });
}

async function principal() {
  const prueba = fs.readFileSync(path.join(__dirname, 'suite-times.test.js'), 'utf8');
  const casos = [['con la biblioteca de main', '75702850c'], ['con la arreglada', '743e9db04']].map(([nombre, commit], i) => {
    const r = spawnSync('git', ['show', `${commit}:skills/tycon-pipeline/scripts/lib/suite-times.js`], { cwd: ROOT, encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`git show ${commit}: ${r.stderr}`);
    const lib = path.join(LIBS, `measure-suite-times-${process.pid}-${i}.js`);
    fs.writeFileSync(lib, r.stdout);
    const archivo = path.join(__dirname, `measure-suite-times-${process.pid}-${i}.js`);
    fs.writeFileSync(archivo, prueba.replace(/^const LIB = .*$/m, `const LIB = ${JSON.stringify(lib)};`));
    return { nombre, lib, archivo, salidas: {}, motivos: {}, sinCorrer: 0 };
  });
  const hasta = Date.now() + MINUTOS * 60000;
  let n = 0;
  await Promise.all(Array.from({ length: A_LA_VEZ }, async () => {
    while (Date.now() < hasta) {
      const c = casos[n++ % casos.length];
      const r = await correr(c.archivo);
      c.salidas[r.c] = (c.salidas[r.c] || 0) + 1;
      if (!/T3 Registro_Tope200/.test(r.t)) c.sinCorrer++;
      if (r.c !== 0) { const m = ((/AssertionError[^\n]*/.exec(r.t) || [r.t])[0]).replace(/\S*[\\/]\S*/g, '<ruta>').slice(0, 150); c.motivos[m] = (c.motivos[m] || 0) + 1; }
    }
  }));
  for (const c of casos) {
    fs.rmSync(c.archivo, { force: true });
    fs.rmSync(c.lib, { force: true });
    console.log(`✖ MEDIDA T3 ${c.nombre}: salidas ${JSON.stringify(c.salidas)}, sin correr ${c.sinCorrer}; ${JSON.stringify(c.motivos).slice(0, 230)}`);
  }
  process.exitCode = 1;
}
principal().catch((e) => { console.log(`✖ MEDIDA se cortó: ${e.message}`); process.exitCode = 1; });
