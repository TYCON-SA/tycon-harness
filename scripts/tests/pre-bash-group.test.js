'use strict';
// MEDICIÓN TEMPORAL, no va a main: el caso T33 de verdad, como está en main y con su arreglo, de a cuatro a la vez.
// stable-data: el reloj sólo mide cuánto tarda cada vuelta
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const MINUTOS = Number(process.env.MEASURE_MINUTES || 24);
const A_LA_VEZ = Number(process.env.MEASURE_PARALLEL || 4);
const VERSIONES = [['como está en main', '75702850c'], ['con el arreglo', 'b7a137337']];

function correr(archivo) {
  return new Promise((ok) => {
    const t0 = Date.now();
    const h = spawn(process.execPath, ['--test-name-pattern=T33 ', archivo], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let t = '';
    h.stdout.on('data', (d) => { t += d; });
    h.stderr.on('data', (d) => { t += d; });
    h.on('close', (c) => ok({ c, ms: Date.now() - t0, corrio: /T33 CapLaunches/.test(t), t }));
  });
}

async function principal() {
  const casos = VERSIONES.map(([nombre, commit], i) => {
    const r = spawnSync('git', ['show', `${commit}:scripts/tests/pre-bash-group.test.js`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 24, windowsHide: true });
    if (r.status !== 0) throw new Error(`git show ${commit}: ${r.stderr}`);
    const archivo = path.join(__dirname, `measure-t33-${i}.js`);
    fs.writeFileSync(archivo, r.stdout);
    return { nombre, archivo, salidas: {}, ms: [], sinCorrer: 0, motivo: '' };
  });
  const hasta = Date.now() + MINUTOS * 60000;
  let n = 0;
  await Promise.all(Array.from({ length: A_LA_VEZ }, async () => {
    while (Date.now() < hasta) {
      const c = casos[n++ % casos.length];
      const r = await correr(c.archivo);
      c.salidas[r.c] = (c.salidas[r.c] || 0) + 1;
      c.ms.push(r.ms);
      if (!r.corrio) c.sinCorrer++;
      if (r.c !== 0 && !c.motivo) c.motivo = ((/AssertionError.*|Error:.*/.exec(r.t) || [r.t])[0]).slice(0, 120);
    }
  }));
  for (const c of casos) {
    fs.rmSync(c.archivo, { force: true });
    c.ms.sort((a, b) => a - b);
    console.log(`✖ MEDIDA T33 ${c.nombre}: salidas ${JSON.stringify(c.salidas)} de ${c.ms.length}, sin correr ${c.sinCorrer}; mediana ${c.ms[c.ms.length >> 1]} ms, peor ${c.ms.at(-1)} ms; ${c.motivo}`);
  }
  process.exitCode = 1;
}
principal();
