'use strict';
// MEDICIÓN TEMPORAL, no va a main: qué ve un dev el día que el arnés cambia su Node, en una casa de prueba, con las
// bajadas de verdad de nodejs.org.
// stable-data: el reloj sólo mide cuánto tarda
// casa-de-prueba: la carpeta personal es una de mkdtemp
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const tls = require('tls');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const RAIZ = path.resolve(__dirname, '..', '..');
const NUEVA = 'v24.23.0';
const WIN = process.platform === 'win32';
const CLAVE = WIN ? 'win-x64' : `${process.platform}-${process.arch}`;
const dice = (l) => console.log(`✖ MEDIDA ${l}`);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const bajar = (url) => new Promise((ok, mal) => https.get(url, (r) => { const t = []; r.on('data', (d) => t.push(d)); r.on('end', () => (r.statusCode === 200 ? ok(Buffer.concat(t)) : mal(new Error(`${url}: ${r.statusCode}`)))); }).on('error', mal));

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ensayo-node-')));
const casa = path.join(base, 'casa');
const BASE_ENV = {};
for (const [k, v] of Object.entries(process.env)) if (!/^(TYCON_|HTTPS?_PROXY$|NO_PROXY$|CLAUDE|HOME$|USERPROFILE$)/i.test(k)) BASE_ENV[k] = v;
Object.assign(BASE_ENV, { HOME: casa, USERPROFILE: casa });

function arbol(nombre) {
  const d = path.join(base, nombre);
  fs.mkdirSync(d, { recursive: true });
  const tar = path.join(base, `${nombre}.tar`);
  let r = spawnSync('git', ['archive', '--format=tar', '-o', tar, 'HEAD'], { cwd: RAIZ, encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`git archive: ${r.stderr}`);
  r = spawnSync(WIN ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar', ['-xf', tar, '-C', d], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`tar: ${r.stderr}`);
  fs.rmSync(tar);
  return d;
}

async function listaNueva(dir) {
  const f = path.join(dir, 'scripts', 'production', 'node-official.json');
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  const e = j.files[CLAVE];
  const archivo = (e.tar || e.exe).replace(j.version, NUEVA);
  const suma = String(await bajar(`https://nodejs.org/dist/${NUEVA}/SHASUMS256.txt`)).split('\n').map((l) => l.split(/\s+/)).find((x) => x[1] === archivo)[0];
  const cuerpo = await bajar(`https://nodejs.org/dist/${NUEVA}/${archivo}`);
  if (sha(cuerpo) !== suma) throw new Error('la suma no coincide');
  e.sha256 = suma;
  if (e.tar) {
    e.tar = archivo;
    const t = path.join(base, 'n.tgz');
    fs.writeFileSync(t, cuerpo);
    e.node_sha256 = sha(spawnSync('tar', ['-xzf', t, '-O', `${archivo.replace('.tar.gz', '')}/bin/node`], { maxBuffer: 1 << 28 }).stdout);
    fs.rmSync(t);
  }
  j.version = NUEVA;
  fs.writeFileSync(f, JSON.stringify(j, null, 2));
}

/** En un proceso aparte, como lo corre el arnés: la bajada (`ensure`), el aplicador de ganchos, y con qué queda cada uno. */
function pasar(tree, mode, extra = {}) {
  const env = { ...BASE_ENV, ...extra };
  const t0 = Date.now();
  const codigo = `const H=require(${JSON.stringify(path.join(tree, 'scripts', 'setup', 'harness', 'harness-node.js'))});process.stdout.write(JSON.stringify(H.ensure({tree:${JSON.stringify(tree)},mode:${JSON.stringify(mode)}})));`;
  return new Promise((ok) => {
    const h = spawn(process.execPath, ['-e', codigo], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let o = '';
    let e = '';
    h.stdout.on('data', (d) => { o += d; });
    h.stderr.on('data', (d) => { e += d; });
    h.on('close', () => {
      let r = {};
      try { r = JSON.parse(o); } catch { r = { status: `no contestó: ${o.slice(0, 60)}` }; }
      const s = path.join(tree, 'scripts');
      const ajustes = path.join(casa, '.claude', 'settings.json');
      // una casa sin ganchos anotados: el árbol nuevo vive acá en otra carpeta, y se sumarían a los del viejo
      fs.writeFileSync(ajustes, '{}\n');
      const a = spawnSync(process.execPath, [path.join(s, 'setup', 'apply-hooks.js'), '--settings', ajustes, '--hooks-dir', path.join(s, 'hooks'), '--skills', path.join(tree, 'skills'),
        '--list', path.join(s, 'setup', 'hooks-list.json'), '--effects', path.join(s, 'setup', 'install-effects.json')], { env: { ...env, TYCON_PROFILE: '0', TYCON_HARNESS_SHARED_DONE: '1' }, encoding: 'utf8', input: '', windowsHide: true });
      const cmds = Object.values((JSON.parse(fs.readFileSync(ajustes, 'utf8')).hooks) || {}).flat().flatMap((x) => x.hooks || []).map((x) => x.command).filter((c) => /\.js"/.test(c));
      const con = {};
      for (const c of cmds) { const p = c.split(' "')[0].replace(/"/g, ''); con[p] = (con[p] || 0) + 1; }
      const conQue = Object.keys(con).filter((p) => p !== 'bash').map((p) => { const v = spawnSync(p, ['--version'], { env, encoding: 'utf8', windowsHide: true }); return `${con[p]} ganchos con ${path.normalize(p).startsWith(casa) ? 'el del arnés' : `«${p}» del PATH`} (${String(v.stdout || v.error).split('\n')[0].trim()})`; });
      ok({ ms: Date.now() - t0, estado: r.status, motivo: r.reason, aviso: r.notice, conQue: conQue.join(' y ') || `sin ganchos: ${(a.stderr || a.stdout).slice(-120)}`, ruido: e.trim().slice(0, 80) });
    });
  });
}

/** Todo lo que es del dev: su Node, su npm, su PATH, sus archivos de arranque y su proyecto. */
function delDev() {
  const q = (c, a, cwd) => String(spawnSync(c, a, { env: BASE_ENV, cwd, encoding: 'utf8', shell: WIN, windowsHide: true }).stdout || '').trim();
  const o = { node: q('node', ['--version']), donde: q(WIN ? 'where' : 'which', ['node']), npm: q('npm', ['--version']), global: q('npm', ['prefix', '-g']) };
  if (WIN) for (const k of ['HKCU\\Environment', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment']) { const t = q('reg', ['query', `"${k}"`]); if (!t) throw new Error(`no pude leer ${k}`); o[k] = sha(Buffer.from(t)); }
  const huella = (d) => fs.readdirSync(d, { withFileTypes: true }).sort((x, y) => (x.name < y.name ? -1 : 1)).map((x) => { const f = path.join(d, x.name); return x.isDirectory() ? huella(f) : `${f}:${sha(fs.readFileSync(f))}`; }).join('\n');
  o.proyecto = sha(Buffer.from(huella(path.join(casa, 'proyecto'))));
  o.perfiles = ['.zshrc', '.bashrc', '.profile', '.npmrc'].map((f) => (fs.existsSync(path.join(casa, f)) ? sha(fs.readFileSync(path.join(casa, f))) : 'no está')).join(',');
  o.enElProyecto = q('node', ['--version'], path.join(casa, 'proyecto'));
  return o;
}

/** Un proxy de empresa de mentira: el que pasa, el que pide usuario y el que abre el cifrado con su propio certificado. */
function proxy(modo, cert) {
  let veces = 0;
  const s = http.createServer((q, r) => { r.writeHead(407); r.end(); });
  s.on('connect', (q, c) => {
    veces++;
    c.on('error', () => {});
    if (modo === 'auth') { c.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="empresa"\r\n\r\n'); return; }
    if (modo === 'inspect') { c.write('HTTP/1.1 200 OK\r\n\r\n'); new tls.TLSSocket(c, { isServer: true, key: cert.key, cert: cert.cert }).on('error', () => {}); return; }
    const [host, port] = q.url.split(':');
    const d = net.connect(Number(port), host, () => { c.write('HTTP/1.1 200 OK\r\n\r\n'); d.pipe(c); c.pipe(d); });
    d.on('error', () => c.destroy());
  });
  return new Promise((ok) => s.listen(0, '127.0.0.1', () => { const url = `http://127.0.0.1:${s.address().port}`; ok({ env: { HTTPS_PROXY: url, https_proxy: url }, veces: () => veces, cerrar: () => { s.closeAllConnections(); s.close(); } }); }));
}
function certificado() {
  const k = path.join(base, 'k.pem');
  const c = path.join(base, 'c.pem');
  const r = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', k, '-out', c, '-days', '2', '-subj', '/CN=nodejs.org'], { encoding: 'utf8', windowsHide: true, env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
  return r.status === 0 ? { key: fs.readFileSync(k), cert: fs.readFileSync(c) } : null;
}

async function principal() {
  fs.mkdirSync(path.join(casa, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(casa, 'proyecto', 'node_modules', 'algo'), { recursive: true });
  fs.writeFileSync(path.join(casa, 'proyecto', 'package.json'), '{"name":"p","version":"1.0.0"}\n');
  fs.writeFileSync(path.join(casa, 'proyecto', '.nvmrc'), '20\n');
  fs.writeFileSync(path.join(casa, 'proyecto', 'node_modules', 'algo', 'index.js'), 'module.exports = 1;\n');
  for (const f of ['.zshrc', '.bashrc', '.profile']) fs.writeFileSync(path.join(casa, f), `# ${f} del dev\n`);
  const antes = delDev();
  const viejo = arbol('viejo');
  const nuevo = arbol('nuevo');
  await listaNueva(nuevo);
  const cuenta = (r) => `${r.estado}${r.motivo ? ` (${r.motivo.slice(0, 80)})` : ''}; ${r.conQue}; ${Math.round(r.ms / 100) / 10} s${r.ruido ? `; escribió: ${r.ruido}` : ''}`;
  const comparar = (que) => { const d = delDev(); const dif = Object.keys(antes).filter((k) => antes[k] !== d[k]); dice(`lo del dev ${que}: ${dif.length ? `CAMBIÓ ${dif.map((k) => `${k}: ${antes[k]} → ${d[k]}`).join('; ').slice(0, 160)}` : `igual (node ${d.node}, npm ${d.npm}, PATH, perfiles y proyecto)`}`); };
  const deCero = async () => { fs.rmSync(path.join(casa, '.tycon'), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); return pasar(viejo, 'manual'); };

  dice(`hoy: ${cuenta(await deCero())}`);
  comparar('con el Node de hoy');
  const muerto = { HTTPS_PROXY: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9' };
  for (const [nombre, armar] of [
    ['sin red', async () => ({ env: muerto })],
    ['proxy que pide usuario', () => proxy('auth')],
    ['proxy que abre el cifrado', async () => { const c = certificado(); return c ? proxy('inspect', c) : null; }],
    ['proxy que deja pasar', () => proxy('open')],
    ['red directa', async () => ({ env: {} })]]) {
    const x = await armar();
    if (!x) { dice(`${nombre}: no ensayado, falta openssl`); continue; }
    if (nombre !== 'sin red') await deCero();
    const r = await pasar(nuevo, 'startup', x.env);
    dice(`cambio, ${nombre}: ${cuenta(r)}${x.veces ? `; por el proxy ${x.veces()} vez` : ''}`);
    if (nombre === 'sin red') {
      dice(`sin red, el aviso: ${r.aviso}`);
      dice(`arranque siguiente, con red: ${cuenta(await pasar(nuevo, 'startup'))}`);
      dice(`a mano, con red: ${cuenta(await pasar(nuevo, 'manual'))}`);
    }
    comparar(`tras «${nombre}»`);
    if (x.cerrar) x.cerrar();
  }
  fs.rmSync(path.join(casa, '.tycon'), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  dice(`máquina nueva, sin Node del arnés y sin red: ${cuenta(await pasar(nuevo, 'manual', muerto))}`);
  try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (e) { dice(`no pude borrar la casa de prueba: ${e.code}`); }
  process.exitCode = 1;
}
principal().catch((e) => { dice(`se cortó: ${String(e.stack).split('\n').slice(0, 3).join(' ')}`); process.exitCode = 1; });
