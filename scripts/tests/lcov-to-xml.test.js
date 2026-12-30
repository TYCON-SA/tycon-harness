'use strict';
// MEDICIÓN TEMPORAL, no va a main (T-2549): la huella del binario que trae cada comprimido oficial de Node, que nodejs.org
// no publica y scripts/production/node-official.json lleva (`node_sha256`). Se calcula en una máquina de GitHub.
// El instrumento se prueba solo: calcula también las de la versión que ya está en la lista, y tienen que dar iguales.
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const LISTA = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'production', 'node-official.json'), 'utf8'));
const NUEVA = 'v24.23.0';
const dice = (l) => console.log(`✖ MEDIDA ${l}`);
const huella = (b) => crypto.createHash('sha256').update(b).digest('hex');
const bajar = (url) => new Promise((ok, mal) => https.get(url, (r) => { const t = []; r.on('data', (d) => t.push(d)); r.on('end', () => (r.statusCode === 200 ? ok(Buffer.concat(t)) : mal(new Error(`${url}: ${r.statusCode}`)))); }).on('error', mal));

async function una(version, plataforma, sumas, base) {
  const nombre = `node-${version}-${plataforma}.tar.gz`;
  const suma = sumas.find((x) => x[1] === nombre)[0];
  const cuerpo = await bajar(`https://nodejs.org/dist/${version}/${nombre}`);
  if (huella(cuerpo) !== suma) throw new Error(`la suma de ${nombre} no coincide`);
  const dir = fs.mkdtempSync(path.join(base, 'x-'));
  fs.writeFileSync(path.join(dir, 'n.tar.gz'), cuerpo);
  const adentro = `node-${version}-${plataforma}/bin/node`;
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
  const r = spawnSync(tar, ['-xzf', 'n.tar.gz', adentro], { cwd: dir, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`tar ${nombre}: ${r.stderr || r.error}`);
  return { tar: nombre, sha256: suma, node_sha256: huella(fs.readFileSync(path.join(dir, adentro))) };
}

async function principal() {
  if (process.platform !== 'win32') { dice('sólo en la CI: baja unos 400 MB'); process.exitCode = 1; return; }
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'huellas-'));
  for (const version of [LISTA.version, NUEVA]) {
    const sumas = String(await bajar(`https://nodejs.org/dist/${version}/SHASUMS256.txt`)).split('\n').map((l) => l.split(/\s+/));
    for (const p of ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64']) {
      const h = await una(version, p, sumas, base);
      const en = version === LISTA.version ? LISTA.files[p] : null;
      dice(`${version} ${p} sha256 ${h.sha256} node_sha256 ${h.node_sha256}${en ? ` · contra la lista: ${en.sha256 === h.sha256 && en.node_sha256 === h.node_sha256 ? 'iguales' : 'DISTINTAS'}` : ''}`);
    }
    for (const exe of ['win-x64/node.exe', 'win-arm64/node.exe']) {
      const h = huella(await bajar(`https://nodejs.org/dist/${version}/${exe}`));
      dice(`${version} ${exe} sha256 ${h} · contra lo publicado: ${h === sumas.find((x) => x[1] === exe)[0] ? 'igual' : 'DISTINTA'}`);
    }
  }
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 });
  process.exitCode = 1;
}
principal().catch((e) => { dice(`se cortó: ${String(e.stack).split('\n').slice(0, 3).join(' ')}`); process.exitCode = 1; });
