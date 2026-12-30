'use strict';
// MEDICIÓN TEMPORAL, no va a main: dos procesos que anotan a la vez en el registro de tiempos. Cuántos renglones no se
// anotan y por qué, si alguno se pierde sin aviso, y si alcanza con esperar cuando Windows todavía no soltó el candado.
// stable-data: el reloj sólo sincroniza a los dos y mide cuánto tardan
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const LIB = path.resolve(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'suite-times.js');
const MINUTOS = Number(process.env.MEASURE_MINUTES || 12);
const PARES = Number(process.env.MEASURE_PARALLEL || 2);

function anotador([lib, archivo, quien, cuantos, cada, desde, largo]) {
  const st = require(lib);
  const out = [];
  for (let i = 0; i < Number(cuantos); i++) {
    while (Date.now() < Number(desde) + i * Number(cada)) { /* los dos, en el mismo instante */ }
    const t0 = Date.now();
    const r = st.append(st.entryOf({ origen: 'gate', repo: `${quien}-${i}`, workers: 1, nucleos: 1, carga: 0, wallMs: i, suites: [{ s: 'x'.repeat(Number(largo)), ms: i, exit: 0 }] }), archivo, { max: 100000 });
    out.push({ i, ok: r.ok, motivo: r.ok ? null : r.reason.replace(/\S*[\\/]\S*/g, '<ruta>'), ms: Date.now() - t0 });
  }
  process.stdout.write(JSON.stringify(out));
}

const cambiar = (t, a, b) => { if (!t.includes(a)) throw new Error(`no está: ${a}`); return t.replace(a, b); };
function copias() {
  const hoy = fs.readFileSync(LIB, 'utf8');
  const espera = cambiar(cambiar(hoy, "if (e.code !== 'EEXIST') throw e;", "if (!['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;"),
    '} catch (_) { continue; }', '} catch (_) { /* a medio soltar */ }');
  const todo = cambiar(espera, 'fs.renameSync(tmp, file);', "for (let k = 0; ; k++) { try { fs.renameSync(tmp, file); break; } catch (e) { if (k >= 40 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; sleep(25); } }");
  return Object.entries({ 'como está en main': hoy, 'espera el candado a medio soltar': espera, 'espera el candado y el cambio de nombre': todo }).map(([nombre, texto], k) => {
    const f = path.join(path.dirname(LIB), `measure-suite-times-${k}.js`);
    fs.writeFileSync(f, texto);
    return { nombre, f };
  });
}

const FORMAS = {
  'dos por 50 seguidos': { cuantos: 50, cada: 0, largo: 2000, antes: 0 },
  'dos a la vez cada tanto, registro real': { cuantos: 30, cada: 250, largo: 20000, antes: 150 },
};

async function par(lib, forma, base, k) {
  const g = path.join(base, `reg-${k}.jsonl`);
  if (forma.antes) fs.writeFileSync(g, `${Array.from({ length: forma.antes }, (_, i) => JSON.stringify({ v: 1, repo: `viejo-${i}`, suites: [{ s: 'x'.repeat(forma.largo), ms: 1, exit: 0 }] })).join('\n')}\n`);
  const desde = Date.now() + 700;
  const lanzar = (quien) => new Promise((ok) => {
    const h = spawn(process.execPath, [__filename, lib, g, quien, forma.cuantos, forma.cada, desde, forma.largo], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    let t = '';
    h.stdout.on('data', (d) => { t += d; });
    h.on('close', (c) => { let r = null; try { r = JSON.parse(t); } catch { /* se cayó antes de contarlo */ } ok({ quien, c, r }); });
  });
  const dos = await Promise.all(['A', 'B'].map(lanzar));
  const hay = new Set(fs.readFileSync(g, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).repo));
  const viejos = Array.from({ length: forma.antes }, (_, i) => `viejo-${i}`).filter((x) => !hay.has(x)).length;
  fs.rmSync(g, { force: true });
  fs.rmSync(`${g}.lock`, { force: true });
  return { dos, hay, viejos };
}

async function principal() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'medir-registro-')));
  const libs = copias();
  const casos = Object.entries(FORMAS).flatMap(([n, forma]) => libs.map((l) => ({ nombre: `${n} · ${l.nombre}`, forma, lib: l.f, pares: 0, conFalla: 0, pedidos: 0, motivos: {}, sinAviso: 0, salidas: {}, peor: 0 })));
  const hasta = Date.now() + MINUTOS * 60000;
  let n = 0;
  await Promise.all(Array.from({ length: PARES }, async () => {
    while (Date.now() < hasta) {
      const k = n++;
      const c = casos[k % casos.length];
      const { dos, hay, viejos } = await par(c.lib, c.forma, base, k);
      let falla = viejos > 0;
      c.sinAviso += viejos;
      for (const p of dos) {
        c.salidas[p.c] = (c.salidas[p.c] || 0) + 1;
        for (const x of p.r || []) {
          c.pedidos++;
          c.peor = Math.max(c.peor, x.ms);
          if (!x.ok) { falla = true; c.motivos[x.motivo] = (c.motivos[x.motivo] || 0) + 1; } else if (!hay.has(`${p.quien}-${x.i}`)) { falla = true; c.sinAviso++; }
        }
      }
      c.pares++;
      if (falla) c.conFalla++;
    }
  }));
  for (const l of libs) fs.rmSync(l.f, { force: true });
  fs.rmSync(base, { recursive: true, force: true });
  for (const c of casos) console.log(`✖ MEDIDA ${c.nombre}: ${c.conFalla} de ${c.pares} pares con falla; ${c.pedidos} renglones, no anotados ${JSON.stringify(c.motivos)}, perdidos sin aviso ${c.sinAviso}; salidas ${JSON.stringify(c.salidas)}; peor ${c.peor} ms`);
  process.exitCode = 1;
}

if (process.argv[2]) anotador(process.argv.slice(2)); else principal();
