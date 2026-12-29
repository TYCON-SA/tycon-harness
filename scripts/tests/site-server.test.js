'use strict';
/*
 * site-server.test.js — el arranque, la tabla de rutas, la vida y la imagen del sitio de la organización.
 *
 * T1  Arranque_FaltaUnaVariable_NoArranca          T19 Rutas_SinDeclaracion_NoArranca
 * T2  Arranque_RegistroSinSecretos                 T33 PrimerMantenedor_SoloSinLista
 * T6  Imagen_DockerfileSinPrivilegiosNiPruebas     T39a Nucleo_SinNube_Texto
 * T7  Codigo_SinValoresDeUnaOrganizacion           T42 Vida_NoDependeDelFreno
 *
 * T20 Salir_UnaPuerta_NoVuelveAEntrar            T21 Salir_DetrasDelCandado_PasaPorAuthLogout
 * T22 Saliste_SinSesion_SinRedireccion_EnElIdioma
 *
 * Y T29 2.28-Healthz_FrenadoSinUltimoBueno, y T39b Nucleo_SinNube_ArrancaSinVariablesDeNube.
 * T6b Imagen_TodoLoQueCargaElSitioEstaAdentro: lo que el sitio carga (sus módulos y los lectores de Configuración) está
 *     en lo que copia la imagen (si un lector queda afuera de la imagen, la sección dice «no sabe leer»). Las cuatro
 *     cargas que no usa van anotadas una por una en `UNUSED_LOADS`: T6c prueba que ninguna otra pasa, y T6d que el
 *     registro del modo se escribe con sólo los archivos de la imagen.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { arrancarEmisor } = require('./lib/fake-oidc.js');
const { arrancarRepoHttp, repoConArchivos, hayHttpBackend } = require('./lib/git-http-server.js');
const H = require('./lib/site-harness.js');

const SITE = H.SITE;
const ROOT = path.resolve(SITE, '..', '..');
const SERVER = path.join(SITE, 'server.js');
const { validarConfiguracion, crearSitio } = require(SERVER);
const access = require(path.join(SITE, 'access.js'));

/** El arranque real, con un ambiente limpio: { status, salida }. */
function arrancarProceso(env, timeout = 20000) {
  const r = spawnSync(process.execPath, [SERVER], { env: { PATH: process.env.PATH, HOME: os.tmpdir(), ...env }, encoding: 'utf8', timeout });
  return { status: r.status, salida: `${r.stdout}${r.stderr}` };
}
const puertoLibre = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

/** Arranca el proceso de verdad y espera a que diga que escucha; devuelve { hijo, salida(), puerto }. */
async function procesoVivo(env) {
  const puerto = await puertoLibre();
  const hijo = spawn(process.execPath, [SERVER], { env: { PATH: process.env.PATH, HOME: os.tmpdir(), PORT: String(puerto), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let salida = '';
  hijo.stdout.on('data', (c) => { salida += c; });
  hijo.stderr.on('data', (c) => { salida += c; });
  // stable-data: el reloj sólo pone el plazo de espera del arranque del proceso hijo; no entra en lo que se compara.
  const hasta = Date.now() + 20000;
  while (!/escuchando en el puerto/.test(salida)) {
    if (Date.now() > hasta || hijo.exitCode !== null) throw new Error(`el sitio no arrancó: ${salida}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  return { hijo, puerto, salida: () => salida, base: `http://127.0.0.1:${puerto}`, cerrar: () => new Promise((r) => { hijo.once('exit', r); hijo.kill('SIGTERM'); }) };
}

test('T1 Arranque_FaltaUnaVariable_NoArranca', () => {
  const secreto = H.llave();
  const casos = [
    ['sin SITE_SESSION_KEY', { SITE_SESSION_KEY: undefined }, 'SITE_SESSION_KEY'],
    ['llave de 16 bytes', { SITE_SESSION_KEY: 'x'.repeat(16) }, 'SITE_SESSION_KEY'],
    ['http a otro host', { SITE_PUBLIC_URL: 'http://site.acme.example' }, 'SITE_PUBLIC_URL'],
    ['sin credencial del repo', { SITE_OPERATIONS_TOKEN: undefined }, 'SITE_OPERATIONS_TOKEN'],
    ['proveedor desconocido', { SITE_AUTH_PROVIDER: 'saml' }, 'SITE_AUTH_PROVIDER'],
    ['repo con credencial en la dirección', { SITE_OPERATIONS_REPO: 'https://u:p@git.acme.example/ops.git' }, 'SITE_OPERATIONS_REPO'],
  ];
  for (const [caso, cambio, variable] of casos) {
    const env = { ...H.envBase({ SITE_OIDC_CLIENT_SECRET: secreto, SITE_OPERATIONS_TOKEN: `tok-${secreto.slice(0, 8)}` }), ...cambio };
    for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
    const r = arrancarProceso(env);
    assert.strictEqual(r.status, 1, caso);
    assert.match(r.salida, new RegExp(`${variable}: `), `${caso}: nombra la variable`);
    for (const v of [secreto, env.SITE_SESSION_KEY, env.SITE_OPERATIONS_TOKEN].filter((x) => x && x.length >= 8)) assert.ok(!r.salida.includes(v), `${caso}: ningún valor en la salida`);
  }
});

test('T2 Arranque_RegistroSinSecretos', async () => {
  const env = H.envBase({ SITE_SESSION_KEY: H.llave(), SITE_OIDC_CLIENT_SECRET: `sec-${H.llave()}`, SITE_OPERATIONS_TOKEN: `tok-${H.llave()}`, SITE_MAILBOX_SAS: H.sas(), SITE_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'site-t2-')) });
  const p = await procesoVivo(env);
  try {
    await new Promise((r) => setTimeout(r, 300));
    const s = p.salida();
    for (const v of ['SITE_SESSION_KEY', 'SITE_OIDC_CLIENT_SECRET', 'SITE_OPERATIONS_TOKEN', 'SITE_MAILBOX_SAS']) assert.match(s, new RegExp(`${v}: presente`), v);
    for (const v of [env.SITE_SESSION_KEY, env.SITE_OIDC_CLIENT_SECRET, env.SITE_OPERATIONS_TOKEN, env.SITE_MAILBOX_SAS, new URLSearchParams(env.SITE_MAILBOX_SAS).get('sig')]) assert.ok(!s.includes(v), 'ningún secreto en el registro');
    // el `git clone` que el sitio lanzó puede seguir escribiendo un instante después de cerrarlo: el borrado reintenta
    // (sin eso, el borrado falla al azar con ENOTEMPTY en operaciones/.git)
  } finally { await p.cerrar(); fs.rmSync(env.SITE_DATA_DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('T6 Imagen_DockerfileSinPrivilegiosNiPruebas', () => {
  const df = fs.readFileSync(path.join(SITE, 'Dockerfile'), 'utf8');
  const ign = fs.readFileSync(path.join(SITE, 'Dockerfile.dockerignore'), 'utf8');
  const from = df.match(/^FROM\s+(\S+)/m);
  assert.ok(from, 'FROM');
  assert.match(from[1], /^public\.ecr\.aws\/docker\/library\/node:\d+(\.\d+){1,2}-alpine\d*(\.\d+)?(@sha256:[0-9a-f]{64})?$/, `Node LTS sobre Alpine con la versión fijada (es ${from[1]})`);
  assert.doesNotMatch(df, /node:latest|node:lts\b/);
  const user = df.match(/^USER\s+(\S+)/m);
  assert.ok(user && !/^(root|0)(:|$)/.test(user[1]), 'un usuario sin privilegios');
  assert.match(df, /^EXPOSE\s+8080\b/m);
  assert.match(df, /^HEALTHCHECK\b[\s\S]*\/livez/m, 'HEALTHCHECK contra /livez');
  assert.doesNotMatch(df.split('\n').filter((l) => /HEALTHCHECK|CMD .*wget|CMD .*node/.test(l)).join('\n'), /\/healthz/, 'nunca contra /healthz');
  assert.match(df, /apk add[^\n]*\bgit\b/, 'git adentro');
  assert.match(df, /^COPY skills\/tycon-pipeline\/steps\/ skills\/tycon-pipeline\/steps\/$/m, 'los pasos adentro (sus títulos y lo que lee Cómo trabaja)');
  assert.match(df, /ENV\s+[^\n]*TYCON_SKILLS_DIR=/, 'TYCON_SKILLS_DIR apuntando a ellos');
  assert.match(df, /CMD\s+\["node",\s*"scripts\/site\/server\.js"\]/, 'la misma orden que con Node solo');
  for (const p of ['scripts/tests', '.git', '**/*.pem', '**/*.key', '**/.env']) assert.ok(ign.split('\n').map((l) => l.trim()).includes(p), `${p} fuera de la imagen`);
  assert.doesNotMatch(df, /ARG\s+\S*(TOKEN|SECRET|KEY|SAS)|ENV\s+\S*(TOKEN|SECRET|SAS)/i, 'ningún secreto en la imagen');
  // /data nace del usuario del sitio ANTES de pasar a él, y es un VOLUME: un volumen con nombre nuevo hereda ese dueño
  // (sin eso, con `-v sitio-datos:/data` el volumen nace de root y el sitio no puede clonar ni guardar: se frena)
  const iUser = df.search(/^USER\s+node\b/m);
  const iData = df.search(/^RUN\s+mkdir -p \/data && chown node:node \/data\b/m);
  assert.ok(iData >= 0 && iData < iUser, '/data con dueño node, antes del USER');
  assert.match(df, /^VOLUME\s+\/data\b/m, 'VOLUME /data');
  assert.match(df, /-v sitio-datos:\/data -e SITE_DATA_DIR=\/data/, 'la cabecera dice cómo montarlo');
});

/**
 * Las cargas que el sitio no usa, de dos archivos que sí usa: con ellos escribe el registro del modo de trabajo de un
 * pedido. El recorrido no las sigue. Cada una es UNA carga: otra en esos archivos, o la misma pedida desde un segundo
 * lugar, se sigue como cualquiera, y una que ya no está en su archivo da rojo. Que el registro se escribe sin ellas lo
 * prueba T6d con sólo los archivos de la imagen.
 */
const UNUSED_LOADS = [
  { from: 'scripts/lib/work-mode-choice.js', to: 'scripts/lib/owner-approvals.js', fn: 'oa', why: 'busca y gasta el click de una persona: el sitio registra el modo sin una persona, y su clon no tiene en el disco ningún registro que mirar' },
  { from: 'scripts/lib/work-mode-choice.js', to: 'scripts/lib/owner-away.js', fn: 'ausente', why: 'mira si la persona está ausente, y el sitio ya dice que el pedido lo abre un proceso' },
  { from: 'scripts/lib/work-mode-choice.js', to: 'scripts/lib/harness-sign.js', fn: 'marcaVale', why: 'comprueba la firma que una persona dio en su terminal, y en el sitio no hay ninguna' },
  { from: 'scripts/lib/work-priority.js', to: 'scripts/tools/coordination.js', fn: 'sesionViva', why: 'mira si una sesión de Codex sigue viva, y el sitio sólo anota la prioridad del cambio' },
];

/**
 * Todo lo que el sitio puede cargar, recorrido desde sus módulos y los lectores de Configuración: cada `require('./…')`
 * y cada `path.join(__dirname, '…')` que nombra un .js (también los que se cargan tarde, adentro de una función), salvo
 * las de `UNUSED_LOADS`. `{ files, stale }`: `stale` son las excepciones que el recorrido no encontró. `read` lee un
 * archivo: los casos le cambian el texto.
 */
function cargaDelSitio({ read = (f) => fs.readFileSync(f, 'utf8') } = {}) {
  const skipped = new Set();
  const ORG = require(path.join(ROOT, 'scripts', 'lib', 'org-config.js'));
  const raices = [];
  const recorrerDir = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) recorrerDir(p); else if (e.name.endsWith('.js')) raices.push(p); } };
  recorrerDir(SITE);
  // los lectores los busca loadReader por nombre: se piden de verdad y se toma el archivo que cargó
  for (const nombre of [...new Set([...ORG.SECCIONES.map((s) => s.lector), 'check-product-parity.js'])]) {
    const mod = ORG.loadReader(ROOT, nombre, {});
    if (nombre === 'thresholds') continue;
    assert.ok(mod, `el lector ${nombre} se encuentra en este árbol`);
    const f = Object.keys(require.cache).find((k) => require.cache[k].exports === mod);
    assert.ok(f, `el archivo del lector ${nombre}`);
    raices.push(f);
  }
  const vistos = new Set();
  const pila = [...raices];
  while (pila.length) {
    const f = pila.pop();
    if (vistos.has(f)) continue;
    vistos.add(f);
    const t = read(f);
    const dir = path.dirname(f);
    const destinos = [];
    for (const m of t.matchAll(/require\(\s*'(\.{1,2}\/[^']+)'\s*\)/g)) destinos.push(path.resolve(dir, m[1]));
    for (const m of t.matchAll(/path\.join\(\s*__dirname\s*((?:,\s*'[^']*'\s*)+)\)/g)) destinos.push(path.resolve(dir, ...[...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1])));
    for (const d of destinos) {
      const js = fs.existsSync(d) && fs.statSync(d).isFile() ? d : (fs.existsSync(`${d}.js`) ? `${d}.js` : null);
      if (!js || !js.endsWith('.js') || !js.startsWith(ROOT + path.sep) || js.includes(`${path.sep}tests${path.sep}`)) continue;
      const unused = UNUSED_LOADS.find((x) => x.from === fromRoot(f) && x.to === fromRoot(js));
      if (unused && !skipped.has(unused)) skipped.add(unused);
      else pila.push(js);
    }
  }
  return { files: [...vistos].map(fromRoot).sort(), stale: UNUSED_LOADS.filter((x) => !skipped.has(x)) };
}
const fromRoot = (f) => path.relative(ROOT, f).split(path.sep).join('/');

/** De `files`, los que el Dockerfile no copia (`notCopied`) y los que su lista no deja entrar (`notAllowed`). */
function outsideTheImage(files) {
  const df = fs.readFileSync(path.join(SITE, 'Dockerfile'), 'utf8');
  const ign = fs.readFileSync(path.join(SITE, 'Dockerfile.dockerignore'), 'utf8');
  const aRegex = (pat) => new RegExp(`^${pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*')}${pat.endsWith('/') ? '' : '$'}`);
  const copias = df.split('\n').filter((l) => /^COPY\s/.test(l)).flatMap((l) => l.trim().split(/\s+/).slice(1, -1)).filter((x) => !x.startsWith('--')).map(aRegex);
  const pasan = ign.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('!')).map((l) => aRegex(l.slice(1)));
  return { notCopied: files.filter((f) => !copias.some((r) => r.test(f))), notAllowed: files.filter((f) => !pasan.some((r) => r.test(f))) };
}

test('T6b Imagen_TodoLoQueCargaElSitioEstaAdentro — cada archivo que el sitio carga lo copia el Dockerfile y lo deja pasar su lista', () => {
  const { files, stale } = cargaDelSitio();
  assert.ok(files.includes('scripts/site/server.js') && files.includes('scripts/ci/check-product-parity.js'), `el recorrido encuentra el servidor y el lector de la paridad: ${files.join(', ')}`);
  const { notCopied, notAllowed } = outsideTheImage(files);
  // el mensaje nombra cada archivo: el control previo al empuje (pre-push-repo-rules.js) lo cita tal cual
  assert.deepStrictEqual(notCopied, [], `el sitio carga estos archivos y el Dockerfile no los copia: ${notCopied.join(', ')}`);
  assert.deepStrictEqual(notAllowed, [], `el sitio carga estos archivos y Dockerfile.dockerignore no los deja entrar: ${notAllowed.join(', ')}`);
  assert.deepStrictEqual(stale, [], `UNUSED_LOADS nombra cargas que ya no están en su archivo: sacalas (${stale.map((x) => `${x.from} → ${x.to}`).join(', ')})`);
});

test('T6c Imagen_LasExcepcionesSonUnaPorUna — una carga nueva, la misma desde un segundo lugar y una que ya no está dan rojo', () => {
  const choice = path.join(ROOT, 'scripts', 'lib', 'work-mode-choice.js');
  const changed = (change) => cargaDelSitio({ read: (f) => { const t = fs.readFileSync(f, 'utf8'); if (f !== choice) return t; const out = change(t); assert.notStrictEqual(out, t, 'el caso cambia el archivo'); return out; } });
  // cada excepción nombra la función que hace la carga: una sola vez en su archivo, y en esa función
  for (const x of UNUSED_LOADS) {
    const t = fs.readFileSync(path.join(ROOT, x.from), 'utf8');
    const at = t.split('\n').findIndex((l) => l.includes(`${path.basename(x.to)}')`));
    const start = t.split('\n').slice(0, at + 1).findLast((l) => /^(async )?function |^const \w+ = \(/.test(l)) || '';
    assert.match(start, new RegExp(`^(async )?(function|const) ${x.fn}\\b`), `${x.from}: la carga de ${x.to} la hace «${x.fn}»`);
  }
  // una carga nueva, sin anotar
  assert.ok(outsideTheImage(changed((t) => `${t}\nconst extra = () => require('../tools/pending.js');\n`).files).notCopied.includes('scripts/tools/pending.js'));
  // una anotada, pedida además desde otra función: la segunda se sigue
  assert.ok(outsideTheImage(changed((t) => `${t}\nconst extra = () => require('./owner-away.js');\n`).files).notCopied.length > 0);
  // una anotada que ya no está
  const gone = changed((t) => t.replace("require('./owner-away.js')", 'null'));
  assert.deepStrictEqual(gone.stale.map((x) => x.to), ['scripts/lib/owner-away.js']);
});

test('T6d Imagen_ElRegistroDelModoSeEscribeConLoDeLaImagen — con una carpeta que sólo trae los archivos de la imagen, el sitio escribe el registro de un pedido', () => {
  const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
  const { imageFiles } = require('./lib/image-files.js');
  const house = casaDePrueba('site-image-record');
  // con el ambiente de la casa, que no trae el repo de un gancho: el clon de juguete nunca es el repo de verdad
  const git = (...a) => { const r = spawnSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true, env: house.env }); assert.strictEqual(r.status, 0, r.stderr); return r.stdout; };
  try {
    const inTheImage = imageFiles(ROOT, git('-C', ROOT, 'ls-files', '-z').split('\0').filter(Boolean)).entran.filter((f) => /\.(js|json|cjs)$/.test(f));
    for (const x of UNUSED_LOADS.filter((u) => u.to.startsWith('scripts/tools/'))) assert.ok(!inTheImage.includes(x.to), `${x.to} no está en la imagen`);
    const app = path.join(house.dir, 'app');
    for (const f of inTheImage) { fs.mkdirSync(path.dirname(path.join(app, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(app, f)); }
    const clon = path.join(house.dir, 'clon');
    git('init', '-q', clon);
    git('-C', clon, 'remote', 'add', 'origin', 'https://github.com/acme/app.git');
    const before = fs.readdirSync(house.home, { recursive: true });
    const code = 'const [app, clon] = process.argv.slice(1); const lib = (f) => require(require("path").join(app, "scripts", "lib", f));'
      + 'lib("modes-launch.js").MODES_FROM_PRODUCTS = "2026-10-01";'
      + 'process.stdout.write(JSON.stringify(lib("repo-proposal.js").workModeRecord({ clon, rama: "team-config/x", date: new Date("2026-10-16T10:20:30Z") })));';
    const r = spawnSync(process.execPath, ['-e', code, app, clon], { cwd: house.dir, encoding: 'utf8', windowsHide: true, env: { ...house.env, TYCON_SKILLS_DIR: path.join(app, 'skills'), TYCON_GUIDES_DIR: app } });
    assert.strictEqual(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.strictEqual(out.problem, undefined, out.problem);
    assert.match(out.file.archivo, /^\.tycon\/work-mode-choices\/[0-9a-f]{64}\.json$/);
    assert.strictEqual(JSON.parse(out.file.contenido).cambio, 'team-config/x');
    assert.match(out.line, /^Modo de trabajo: /);
    assert.deepStrictEqual(fs.readdirSync(house.home, { recursive: true }), before, 'nada queda en la carpeta personal');
    assert.deepStrictEqual(fs.readdirSync(clon), ['.git'], 'ni en el clon');
  } finally { house.limpiar(); }
});

test('T7 Codigo_SinValoresDeUnaOrganizacion', () => {
  const archivos = [];
  const recorrer = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) recorrer(p); else archivos.push(p); } };
  recorrer(SITE);
  recorrer(path.join(ROOT, 'scripts', 'nightly', 'assigned'));
  // los únicos GUID admitidos son ids PÚBLICOS de Microsoft, los mismos para todas las organizaciones: la aplicación de
  // Azure DevOps en Entra, el inquilino de las cuentas personales (el emisor de `consumers`) y la aplicación de
  // Microsoft Graph (la invitación desde Personas)
  const GUID_PUBLICO = new Set(['499b84ac-1321-427f-aa17-267ca6975798', '9188040d-6c67-4c5b-b112-36a304b66dad', '00000003-0000-0000-c000-000000000000']);
  const terminos = (() => {
    const deny = path.join(ROOT, 'scripts', 'publishing', 'denylist.json');
    if (!fs.existsSync(deny)) return [];
    try { const d = JSON.parse(fs.readFileSync(deny, 'utf8')); return (Array.isArray(d.terms) ? d.terms : []).map((t) => (typeof t === 'string' ? t : t && t.term)).filter((t) => typeof t === 'string' && t.length >= 4); } catch { return []; }
  })();
  const malos = [];
  // la licencia de una fuente de terceros viaja tal cual la escribió su autor (la OFL lo exige), con su correo: no es un
  // valor de una organización. Sólo esos textos, en la carpeta de las fuentes; las fuentes en sí se miran igual
  const licenciaDeTerceros = (rel) => /^scripts\/site\/static\/fonts\/[A-Za-z0-9_-]+\.txt$/.test(rel.split(path.sep).join('/'));
  for (const f of archivos) {
    const t = fs.readFileSync(f, 'utf8');
    const rel = path.relative(ROOT, f);
    if (licenciaDeTerceros(rel)) continue;
    for (const m of t.matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g)) if (!/\.example$/i.test(m[0]) && !/@sha256/.test(m[0])) malos.push(`${rel}: correo ${m[0]}`);
    for (const m of t.matchAll(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi)) if (!GUID_PUBLICO.has(m[0].toLowerCase())) malos.push(`${rel}: GUID ${m[0]}`);
    for (const m of t.matchAll(/\b([a-z0-9]{3,24})\.blob\.core\.windows\.net/gi)) malos.push(`${rel}: cuenta de almacenamiento ${m[1]}`);
    for (const m of t.matchAll(/dev\.azure\.com\/([A-Za-z0-9_.-]+)/g)) malos.push(`${rel}: organización de Azure DevOps ${m[1]}`);
    for (const m of t.matchAll(/github\.com\/([A-Za-z0-9-]+)\//g)) malos.push(`${rel}: organización de GitHub ${m[1]}`);
    for (const term of terminos) if (t.toLowerCase().includes(term.toLowerCase())) malos.push(`${rel}: un nombre de la lista privada`);
  }
  assert.deepStrictEqual(malos, [], 'ningún valor de una organización en el código del sitio');
  if (!terminos.length) console.log('# T7: la lista privada de nombres no está en esta copia (público): se miden sólo las formas');
});

test('T19 Rutas_SinDeclaracion_NoArranca', () => {
  const fuentes = H.fuentesFijas();
  assert.throws(() => crearSitio({ env: H.envBase(), fuentes, log: () => {}, rutasExtra: [{ method: 'GET', path: '/abierta', handler: () => ({ status: 200, cuerpo: 'x' }) }] }), /\/abierta.*needs/);
  assert.throws(() => crearSitio({ env: H.envBase(), fuentes, log: () => {}, rutasExtra: [{ method: 'GET', path: '/rara', needs: ['todos'], handler: () => ({}) }] }), /\/rara/);
  const ok = crearSitio({ env: H.envBase(), fuentes, log: () => {}, rutasExtra: [{ method: 'GET', path: '/nueva', needs: ['maintainer'], handler: () => ({ status: 200, cuerpo: '' }) }] });
  assert.ok(ok.rutas.some((r) => r.path === '/nueva'), 'con su declaración, entra a la tabla');
});

test('T33 PrimerMantenedor_SoloSinLista', async () => {
  const A = 'a@acme.example';
  const Bm = 'b@acme.example';
  const sinLista = { version: 1, owners: { default: 'x@acme.example' } };
  const conLista = { ...sinLista, site: { maintainers: [Bm] } };
  // (a) sin lista y con la variable: a es mantenedor, nadie más
  assert.strictEqual(access.quienPide({ email: A, sub: 's' }, { config: sinLista, firstMaintainer: A }).rol, 'maintainer');
  assert.strictEqual(access.quienPide({ email: Bm, sub: 's' }, { config: sinLista, firstMaintainer: A }).rol, 'none');
  assert.strictEqual(access.quienPide({ email: A, sub: 's' }, { config: { ...sinLista, site: { maintainers: [] } }, firstMaintainer: A }).rol, 'maintainer', 'lista vacía = sin lista');
  // (b) con lista: la variable no cuenta, y quien mantiene ve el aviso
  assert.strictEqual(access.quienPide({ email: A, sub: 's' }, { config: conLista, firstMaintainer: A }).rol, 'none');
  const b = access.quienPide({ email: Bm, sub: 's' }, { config: conLista, firstMaintainer: A });
  assert.deepStrictEqual([b.rol, b.variableSobrante], ['maintainer', true]);
  // (d) la variable con dos correos, vacía o con espacios: no arranca
  for (const v of ['a@acme.example,b@acme.example', '', 'a@acme.example b@acme.example', ' ']) {
    const r = validarConfiguracion(H.envBase({ SITE_FIRST_MAINTAINER: v }));
    assert.ok(r.problemas.some((p) => p.variable === 'SITE_FIRST_MAINTAINER'), JSON.stringify(v));
  }
  // por el servidor: el aviso en Inicio de b, y (c) la página «sin mantenedores» sin datos
  const emisor = await arrancarEmisor();
  const entrar = async (h, email) => (await H.ingresar(h, emisor, { sub: `s-${email}`, email, email_verified: true })).sesion;
  try {
    const h1 = await H.arrancarSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer, SITE_FIRST_MAINTAINER: A }), fuentes: H.fuentesFijas({ config: conLista }) });
    try {
      assert.match((await h1.pedir('/', { cookie: await entrar(h1, Bm) })).texto, /la variable de arranque sigue puesta: sacala de la configuración de la instalación/);
      const a = await h1.pedir('/', { cookie: await entrar(h1, A) });
      assert.doesNotMatch(a.texto, /Qué decidir hoy/, 'a ya no es mantenedor');
    } finally { await h1.cerrar(); }
    const h2 = await H.arrancarSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer }), fuentes: H.fuentesFijas({ config: sinLista, modelo: { dependencias: { estado: 'medido', fecha: '2026-10-15', rubros: { nuevos: 9 } } } }) });
    try {
      const c = await h2.pedir('/', { cookie: await entrar(h2, A) });
      assert.strictEqual(c.status, 200);
      assert.match(c.texto, /este sitio todavía no tiene mantenedores: quien lo instaló tiene que poner SITE_FIRST_MAINTAINER/);
      assert.doesNotMatch(c.texto, /Dependencias|href="\/proyectos"/, 'sin datos');
    } finally { await h2.cerrar(); }
  } finally { await emisor.cerrar(); }
});

// El texto y el arranque van en dos casos: el del texto recorre el árbol sin nada de la máquina, así corre también donde
// no hay git http-backend y lo corre el control previo al empuje (pre-push-repo-rules.js). Su nombre es nuevo a
// propósito: un commit con el T39 de antes, entero y con el arranque adentro, no tiene «T39a» y el empuje no lo corre
test('T39a Nucleo_SinNube_Texto', () => {
  // el texto: lo de una nube vive sólo en cloud/, lo de un proveedor sólo en auth-providers/, y las recetas de
  // instalación, una por plataforma, en deploy/ (cada una nombra la suya; el servidor no carga ninguna)
  const malos = [];
  const recorrer = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (!['cloud', 'auth-providers', 'deploy'].includes(e.name)) recorrer(p); } else if (!/^Dockerfile/.test(e.name)) { const t = fs.readFileSync(p, 'utf8'); for (const w of ['azure', 'microsoft', 'windows.net', 'IDENTITY_ENDPOINT', 'X-MS-']) if (t.toLowerCase().includes(w.toLowerCase())) malos.push(`${path.relative(SITE, p)}: ${w}`); } } };
  recorrer(SITE);
  assert.deepStrictEqual(malos, []);
});

test('T39b Nucleo_SinNube_ArrancaSinVariablesDeNube', { skip: !hayHttpBackend() && !process.env.CI && 'git http-backend no está en esta máquina (en CI no se saltea)' }, async () => {
  // el arranque real sin ninguna variable de una nube: oidc, el repo con token y el buzón con SAS
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'site-t39-'));
  const token = `tok-${require('crypto').randomBytes(6).toString('hex')}`;
  repoConArchivos(raiz, 'ops.git', H.archivosDeOperaciones({ config: { version: 1, owners: { default: 'lead@acme.example' }, site: { maintainers: ['lead@acme.example'] } } }), path.join(raiz, 'trabajo'));
  const git = await arrancarRepoHttp({ raiz, cabecera: `Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}` });
  const emisor = await arrancarEmisor();
  let p = null;
  try {
    p = await procesoVivo(H.envBase({ SITE_OIDC_ISSUER: emisor.issuer, SITE_OPERATIONS_REPO: git.url('ops.git'), SITE_OPERATIONS_TOKEN: token, SITE_MAILBOX_SAS: H.sas(), SITE_DATA_DIR: path.join(raiz, 'data') }));
    let listo = 0;
    for (let i = 0; i < 200 && listo !== 200; i++) { listo = (await H.pedirA(p.base, '/readyz')).status; if (listo !== 200) await new Promise((r) => setTimeout(r, 100)); }
    assert.strictEqual(listo, 200, `leyó las fuentes: ${p.salida()}`);
    assert.ok(git.pedidos.some((x) => x.conCabecera), 'leyó el repo de operaciones con su credencial');
    assert.strictEqual((await H.pedirA(p.base, '/healthz')).status, 200);
    assert.strictEqual((await H.pedirA(p.base, '/')).status, 302, 'sin sesión, al emisor');
  } finally { if (p) await p.cerrar(); await git.cerrar(); await emisor.cerrar(); fs.rmSync(raiz, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('T42 Vida_NoDependeDelFreno', async () => {
  const frenado = H.fuentesFijas({ frenado: { desde: Date.parse('2026-10-15T00:00:00Z') } });
  const cargando = H.fuentesFijas({ cargado: false });
  for (const [caso, fuentes, esperado] of [['frenado', frenado, { healthz: 503, readyz: 200 }], ['cargando', cargando, { healthz: 200, readyz: 503 }]]) {
    const h = await H.arrancarSitio({ env: H.envBase(), fuentes });
    try {
      const vida = await h.pedir('/livez');
      assert.deepStrictEqual([vida.status, vida.json], [200, { ok: true, demo: false }], `${caso}: /livez`);
      const hz = await h.pedir('/healthz');
      assert.strictEqual(hz.status, esperado.healthz, `${caso}: /healthz`);
      if (caso === 'frenado') assert.match(hz.json.motivo, /^la configuración de la organización no valida desde /);
      // /health, el mismo control con otro nombre (Google Cloud Run se reserva /healthz): contesta exactamente lo mismo
      const he = await h.pedir('/health');
      assert.deepStrictEqual([he.status, he.json], [hz.status, hz.json], `${caso}: /health igual que /healthz`);
      assert.strictEqual((await h.pedir('/readyz')).status, esperado.readyz, `${caso}: /readyz`);
    } finally { await h.cerrar(); }
  }
});

// La espera POR FUENTE: con el repo de operaciones leído y el buzón todavía bajando, las
// pestañas que no lo necesitan se ven (Inicio, Proyectos, Arnés, Configuración); /readyz sigue esperando todo. Y la página
// de carga se recarga sola (meta refresh: la política del sitio no deja scripts en línea).
// 🔴 rojo: «Cargando» en todas las pestañas hasta tener todas las fuentes, y sin recargarse
test('T43 Carga_PorFuente_YLaPaginaDeCargaSeRecarga', async () => {
  const emisor = await arrancarEmisor();
  const lead = 'lead@acme.example';
  const config = { version: 1, owners: { default: lead }, site: { maintainers: [lead] } };
  try {
    // nada leído todavía: la página de carga, que se recarga sola
    const nada = H.fuentesFijas({ config, cargado: false, navegable: false });
    let h = await H.arrancarSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer }), fuentes: nada });
    try {
      nada.st.cargado = true;
      const s = (await H.ingresar(h, emisor, { sub: 's-lead', email: lead, email_verified: true })).sesion;
      nada.st.cargado = false;
      const p = await h.pedir('/', { cookie: s });
      assert.strictEqual(p.status, 503);
      assert.match(p.texto, /<meta http-equiv="refresh" content="5">/, 'se recarga sola');
      assert.doesNotMatch(p.texto, /<script(?![^>]*\bsrc=)[^>]*>/, 'sin script en línea');
    } finally { await h.cerrar(); }
    // el repo leído y el buzón todavía no: Inicio se ve; /readyz espera
    const repo = H.fuentesFijas({ config, cargado: false, navegable: true, modelo: { corridas: { estado: 'no_medido', codigo: 'cargando', motivo: null, lista: [] } } });
    h = await H.arrancarSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer }), fuentes: repo });
    try {
      const s = (await H.ingresar(h, emisor, { sub: 's-lead', email: lead, email_verified: true })).sesion;
      const p = await h.pedir('/', { cookie: s });
      assert.strictEqual(p.status, 200, 'Inicio, sin esperar el buzón');
      assert.match(p.texto, /cargando las ejecuciones/, 'lo de las ejecuciones dice que está cargando, no «0»');
      assert.strictEqual((await h.pedir('/readyz')).status, 503, '/readyz sigue esperando todo');
    } finally { await h.cerrar(); }
  } finally { await emisor.cerrar(); }
});

// El sitio que arranca con operations.json roto y sin último bueno se frena enseguida, para todos
test('T29 2.28-Healthz_FrenadoSinUltimoBueno', { skip: !hayHttpBackend() && !process.env.CI && 'git http-backend no está en esta máquina (en CI no se saltea)' }, async () => {
  const sources = require(path.join(SITE, 'sources.js'));
  const LEAD = 'lead@acme.example';
  // roto en `people`: una máquina sin forma de carpeta y sin `person`
  const roto = { version: 1, owners: { default: LEAD }, site: { maintainers: [LEAD] }, people: { machines: { 'MAQ ROTA': { confirmed_by: LEAD } } } };
  for (const primero of [null, 'first@acme.example']) {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'site-t29-'));
    const token = `tok-${require('crypto').randomBytes(6).toString('hex')}`;
    repoConArchivos(raiz, 'ops.git', H.archivosDeOperaciones({ config: roto }), path.join(raiz, 'trabajo'));
    const git = await arrancarRepoHttp({ raiz, cabecera: `Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}` });
    const emisor = await arrancarEmisor();
    const env = H.envBase({ SITE_OIDC_ISSUER: emisor.issuer, SITE_OPERATIONS_REPO: git.url('ops.git'), SITE_OPERATIONS_TOKEN: token, ...(primero ? { SITE_FIRST_MAINTAINER: primero } : {}) });
    const registro = [];
    const fuentes = sources.crearFuentes({ cfg: validarConfiguracion(env).cfg, dataDir: path.join(raiz, 'data'), log: (l) => registro.push(l) });
    let h = null;
    try {
      await fuentes.refrescar();
      const e = fuentes.estado();
      assert.ok(e.frenado, `sin último bueno: freno inmediato (${primero || 'sin primer mantenedor'})`);
      h = await H.arrancarSitio({ env, fuentes });
      const hz = await h.pedir('/healthz');
      assert.strictEqual(hz.status, 503);
      assert.match(hz.json.motivo, /^la configuración de la organización no valida desde \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/, 'sólo desde cuándo: sin rutas ni nombres del archivo');
      // la sesión de quien mantendría (el primer mantenedor, o el de la lista rota): ninguna ruta trae datos
      const s = (await H.ingresar(h, emisor, { sub: 's', email: primero || LEAD, email_verified: true })).sesion;
      for (const r of h.sitio.rutas) {
        const res = await h.pedir(r.path, { cookie: s, method: r.method });
        assert.strictEqual(res.status, 503, `${r.path} frenada`);
        assert.doesNotMatch(res.texto, /MAQ ROTA|people\.machines|operations\.json|Producto X/, `${r.path}: sin datos, rutas ni nombres del archivo`);
      }
      assert.match((await h.pedir('/', { cookie: s })).texto, /el sitio está frenado desde .*: la configuración de la organización no valida; se destraba cuando un refresco la lee bien/);
      assert.match(registro.join('\n'), /people\.machines/, 'el registro del servidor trae la ruta de cada problema');
    } finally { if (h) await h.cerrar(); fuentes.detener(); await git.cerrar(); await emisor.cerrar(); fs.rmSync(raiz, { recursive: true, force: true }); }
  }
});

// Lo que viaja en cada clic: comprimido para quien lo acepta, y los estilos y el código
// de pantalla guardados en el navegador, que sólo pregunta si cambiaron. Las páginas con datos siguen sin guardarse.
// Sin esto, todo viaja sin comprimir y sin guardarse: Corridas baja unos 3,5 MB por visita.
test('T44 Respuestas_ComprimidasYEstaticosConEtiqueta', async () => {
  const zlib = require('zlib');
  const http = require('http');
  const crudo = (base, ruta, headers = {}) => new Promise((resolve, reject) => {
    http.get(new URL(ruta, base), { headers }, (res) => { const partes = []; res.on('data', (c) => partes.push(c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, cuerpo: Buffer.concat(partes) })); }).on('error', reject);
  });
  const h = await H.arrancarSitio({ env: H.envBase(), fuentes: H.fuentesFijas() });
  try {
    const plano = await crudo(h.base, '/static/site.css');
    assert.strictEqual(plano.status, 200);
    assert.strictEqual(plano.headers['content-encoding'], undefined, 'sin pedir compresión, va plano');
    const comp = await crudo(h.base, '/static/site.css', { 'accept-encoding': 'gzip, deflate, br' });
    assert.strictEqual(comp.headers['content-encoding'], 'gzip');
    assert.match(comp.headers.vary || '', /Accept-Encoding/);
    assert.ok(comp.cuerpo.length < plano.cuerpo.length / 2, `comprimido: ${comp.cuerpo.length} de ${plano.cuerpo.length} bytes`);
    assert.strictEqual(zlib.gunzipSync(comp.cuerpo).toString('utf8'), plano.cuerpo.toString('utf8'), 'y es lo mismo');
    // el navegador lo guarda y pregunta: sin cambios, 304 sin cuerpo
    assert.strictEqual(plano.headers['cache-control'], 'no-cache');
    const etiqueta = plano.headers.etag;
    assert.match(etiqueta || '', /^"[A-Za-z0-9_-]{27}"$/);
    const otra = await crudo(h.base, '/static/site.css', { 'if-none-match': etiqueta });
    assert.deepStrictEqual([otra.status, otra.cuerpo.length], [304, 0]);
    assert.strictEqual((await crudo(h.base, '/static/site.css', { 'if-none-match': '"otra"' })).status, 200, 'otra etiqueta: el archivo entero');
    // lo chico no se comprime, y lo que no es estático sigue sin guardarse
    const vida = await crudo(h.base, '/livez', { 'accept-encoding': 'gzip' });
    assert.strictEqual(vida.headers['content-encoding'], undefined);
    assert.strictEqual(vida.headers['cache-control'], 'no-store');
    const pagina = await crudo(h.base, '/', { 'accept-encoding': 'gzip' });
    assert.strictEqual(pagina.headers['cache-control'], 'no-store', 'una página con datos no se guarda en el navegador');
    assert.strictEqual(pagina.headers.etag, undefined);
  } finally { await h.cerrar(); }
});

// La marca del sitio: la barra de arriba con el logo (o el nombre) de la organización, el pie con la versión, la
// licencia y los créditos, y el logo servido desde el repo de operaciones sin poder correr nada.
test('T45 Marca_LogoSeguroBarraYPie', async () => {
  const emisor = await arrancarEmisor();
  const lead = 'lead@acme.example';
  const perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'site-t45-perfil-'));
  const afuera = fs.mkdtempSync(path.join(os.tmpdir(), 'site-t45-afuera-'));
  fs.mkdirSync(path.join(perfil, 'marca'));
  const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(32, 1)]);
  fs.writeFileSync(path.join(perfil, 'marca', 'logo.png'), PNG);
  fs.writeFileSync(path.join(perfil, 'marca', 'falso.png'), 'no soy un png');
  fs.writeFileSync(path.join(perfil, 'marca', 'limpio.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><path id="a" d="M0 0h10v10z"/></defs><use href="#a"/></svg>');
  fs.writeFileSync(path.join(perfil, 'marca', 'codigo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  fs.writeFileSync(path.join(perfil, 'marca', 'evento.svg'), '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');
  fs.writeFileSync(path.join(perfil, 'marca', 'afuera.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://otro.example/x.png"/></svg>');
  fs.writeFileSync(path.join(afuera, 'secreto.png'), PNG);
  fs.symlinkSync(path.join(afuera, 'secreto.png'), path.join(perfil, 'marca', 'enlace.png'));
  const config = (brand) => ({ version: 1, owners: { default: lead }, site: { maintainers: [lead], ...(brand ? { brand } : {}) } });
  const fuentes = H.fuentesFijas({ config: config({ name: 'Acme Ingeniería', logo: 'marca/logo.png' }) });
  fuentes.clones = () => ({ operaciones: { dir: perfil }, perfil: null });
  const h = await H.arrancarSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer }), fuentes });
  try {
    const s = (await H.ingresar(h, emisor, { sub: 's-lead', email: lead, email_verified: true })).sesion;
    const logo = (rel, extra = {}) => { fuentes.st.config = config({ name: 'Acme Ingeniería', logo: rel, ...extra }); return h.pedir('/marca/logo', { cookie: s }); };
    assert.strictEqual((await h.pedir('/marca/logo')).status, 302, 'sin sesión, nada');
    const png = await logo('marca/logo.png');
    assert.deepStrictEqual([png.status, png.headers['content-type']], [200, 'image/png']);
    assert.match(png.headers['content-security-policy'], /default-src 'none'.*sandbox/, 'una política que no deja correr nada');
    assert.strictEqual((await logo('marca/falso.png')).status, 404, 'un .png que no es png');
    const svg = await logo('marca/limpio.svg');
    assert.deepStrictEqual([svg.status, svg.headers['content-type']], [200, 'image/svg+xml']);
    for (const malo of ['marca/codigo.svg', 'marca/evento.svg', 'marca/afuera.svg']) assert.strictEqual((await logo(malo)).status, 404, `${malo}: un svg con código o que sale afuera no se sirve`);
    assert.strictEqual((await logo('marca/enlace.png')).status, 404, 'un enlace que sale del repo de operaciones');
    assert.strictEqual((await logo('../afuera/secreto.png')).status, 404, 'una ruta que sube de carpeta');
    assert.ok(h.registro.some((l) => /el logo marca\/codigo\.svg trae código/.test(l)), 'y queda en el registro');
    // la barra: el logo (invertido en oscuro, salvo que se pida dejarlo), o el nombre; el pie, con la versión y los enlaces
    fuentes.st.config = config({ name: 'Acme Ingeniería', logo: 'marca/logo.png' });
    let p = (await h.pedir('/', { cookie: s })).texto;
    assert.match(p, /<header class="barra"><img class="logo invierte" src="\/marca\/logo" alt="Acme Ingeniería"><span class="sep" aria-hidden="true"><\/span><span class="producto">Arnés<\/span><span class="lema">Sitio de la organización<\/span>/);
    assert.match(p, /<form class="salir"[^>]*><span>lead@acme\.example<\/span> <input type="hidden" name="tok" value="[^"]+"> <button type="submit">Salir<\/button><\/form><\/header>/, 'quién entró y Salir, a la derecha de la barra');
    assert.match(p, /<footer class="pie"><span>Arnés( v[^<]+)?<\/span><a href="\/licencia">Licencia Apache 2\.0<\/a><a href="\/creditos">Créditos y componentes de terceros<\/a><span class="esp"><\/span><span>© Acme Ingeniería<\/span><\/footer>/);
    assert.doesNotMatch(p, /class="brand"/, 'el menú, sin la marca');
    fuentes.st.config = config({ name: 'Acme Ingeniería', logo: 'marca/logo.png', dark: 'keep' });
    assert.match((await h.pedir('/', { cookie: s })).texto, /<img class="logo" src="\/marca\/logo"/, 'un logo de colores no se invierte');
    fuentes.st.config = config({ name: 'Acme Ingeniería' });
    p = (await h.pedir('/', { cookie: s })).texto;
    assert.match(p, /<header class="barra"><span class="org">Acme Ingeniería<\/span><span class="sep"/, 'sin logo, el nombre');
    fuentes.st.config = config(null);
    p = (await h.pedir('/', { cookie: s })).texto;
    assert.match(p, /<header class="barra"><span class="producto">Arnés<\/span>/, 'sin marca, sólo el producto');
    assert.doesNotMatch(p, /©/);
    // la licencia, los créditos (con Lato) y la letra, servidos por el propio sitio
    const lic = await h.pedir('/licencia');
    assert.deepStrictEqual([lic.status, /Apache License/.test(lic.texto)], [200, true]);
    const cred = await h.pedir('/creditos');
    assert.match(cred.texto, /Lato \(la letra del sitio\)/);
    assert.match(cred.texto, /SIL Open Font License/);
    const letra = await h.pedir('/static/fonts/lato-400.woff2');
    assert.deepStrictEqual([letra.status, letra.headers['content-type'], letra.headers['content-encoding']], [200, 'font/woff2', undefined]);
    assert.ok(letra.headers.etag, 'con etiqueta: el navegador la guarda');
  } finally { await h.cerrar(); await emisor.cerrar(); fs.rmSync(perfil, { recursive: true, force: true }); fs.rmSync(afuera, { recursive: true, force: true }); }
});

// Un rechazo de /api/ dice por qué, en llano y con su código: sin eso, la pantalla de Configuración sólo puede mostrar
// el número. Los códigos HTTP son los de siempre, y las páginas (fuera de /api/) no cambian.
const MANTIENE = 'lead@acme.example';
const PERSONA = 'ana@acme.example';
const SIN_ROL = 'visita@acme.example';
const configRoles = () => ({ version: 1, owners: { default: MANTIENE }, site: { maintainers: [MANTIENE] }, people: { machines: { 'mac-ana': { person: PERSONA, reported_sha256: null, confirmed_by: MANTIENE, confirmed_on: '2026-10-01' } } } });
const soloMantenedores = { method: 'GET', path: '/api/solo-mantenedores', needs: ['maintainer'], handler: () => ({ status: 200, tipo: 'application/json; charset=utf-8', cuerpo: '{"ok":true}' }) };

test('Api_SinRol_403ConMensaje @story-2.38 @ac-1', async () => {
  const emisor = await arrancarEmisor();
  const h = await H.arrancarSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer }), fuentes: H.fuentesFijas({ config: configRoles() }), rutasExtra: [soloMantenedores] });
  try {
    const entrar = async (email) => (await H.ingresar(h, emisor, { sub: `s-${email}`, email, email_verified: true })).sesion;
    // sin rol: cualquier /api/
    const sinRol = await h.pedir('/api/inicio', { cookie: await entrar(SIN_ROL) });
    assert.strictEqual(sinRol.status, 403);
    assert.strictEqual(sinRol.json && sinRol.json.codigo, 'sin_rol', sinRol.texto);
    assert.match(sinRol.json.message, /visita@acme\.example/, 'el correo con que entró');
    assert.match(sinRol.json.message, /no (tiene rol|está confirmada)|quien mantiene/);
    // una persona pide lo que es sólo de quien mantiene
    const persona = await h.pedir('/api/solo-mantenedores', { cookie: await entrar(PERSONA) });
    assert.strictEqual(persona.status, 403);
    assert.strictEqual(persona.json && persona.json.codigo, 'sin_rol', persona.texto);
    assert.match(persona.json.message, /ana@acme\.example no está entre los que mantienen el sitio/);
    // nunca nombra a nadie más (decisión 4)
    for (const r of [sinRol, persona]) assert.ok(!r.texto.includes(MANTIENE), `el rechazo nombra a quien mantiene: ${r.texto}`);
    // quien mantiene pasa; y la página (no /api/) sigue siendo la de siempre
    assert.strictEqual((await h.pedir('/api/solo-mantenedores', { cookie: await entrar(MANTIENE) })).status, 200);
    const pagina = await h.pedir('/', { cookie: await entrar(SIN_ROL) });
    assert.strictEqual(pagina.status, 200);
    assert.match(pagina.texto, /Tu cuenta no está en la lista/);
  } finally { await h.cerrar(); await emisor.cerrar(); }
});

test('Api_SinMantenedores_NoMandaAPedirleANadie @story-2.38 @ac-1', async () => {
  // sin lista de quienes mantienen ni primer mantenedor, no hay a quién pedirle: el mensaje dice quién lo resuelve
  const emisor = await arrancarEmisor();
  const h = await H.arrancarSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer }), fuentes: H.fuentesFijas({ config: { version: 1, owners: { default: MANTIENE } } }) });
  try {
    const s = (await H.ingresar(h, emisor, { sub: 's-v', email: SIN_ROL, email_verified: true })).sesion;
    const r = await h.pedir('/api/inicio', { cookie: s });
    assert.deepStrictEqual([r.status, r.json && r.json.codigo], [403, 'sin_mantenedores'], r.texto);
    assert.match(r.json.message, /todavía no tiene a nadie que lo mantenga.*quien instaló el sitio/);
    assert.doesNotMatch(r.json.message, /pedíle|pedíselo/);
  } finally { await h.cerrar(); await emisor.cerrar(); }
});

test('Api_SinSesion_401ConMensaje @story-2.38 @ac-2', async () => {
  const h = await H.arrancarSitio({ env: H.envBase(), fuentes: H.fuentesFijas({ config: configRoles() }) });
  try {
    for (const cookie of [undefined, '__Host-site=una.sesion.firmada-con-otra-llave']) {
      const r = await h.pedir('/api/inicio', { cookie });
      assert.strictEqual(r.status, 401, `${cookie}: ${r.status}`);
      assert.deepStrictEqual([r.json && r.json.codigo, r.json && r.json.ok], ['sesion_vencida', false], r.texto);
      assert.match(r.json.message, /recargá la página/);
    }
  } finally { await h.cerrar(); }
});

test('Api_FrenadoYCargando_503ConMensaje @story-2.38 @ac-3', async () => {
  const emisor = await arrancarEmisor();
  try {
    for (const [caso, fuentes, rx] of [
      ['frenado', H.fuentesFijas({ config: configRoles(), frenado: { desde: Date.parse('2026-10-15T00:00:00Z') } }), /frenado desde 2026-10-15.*quien mantiene/],
      ['cargando', H.fuentesFijas({ config: configRoles(), cargado: false, navegable: false }), /cargando.*probá de nuevo en unos segundos/],
    ]) {
      const h = await H.arrancarSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer }), fuentes });
      try {
        const guardado = { frenado: fuentes.st.frenado, cargado: fuentes.st.cargado, navegable: fuentes.st.navegable };
        Object.assign(fuentes.st, { frenado: null, cargado: true, navegable: true });
        const s = (await H.ingresar(h, emisor, { sub: 's-lead', email: MANTIENE, email_verified: true })).sesion;
        Object.assign(fuentes.st, guardado);
        const r = await h.pedir('/api/inicio', { cookie: s });
        assert.strictEqual(r.status, 503, caso);
        assert.strictEqual(r.json && r.json.codigo, caso, r.texto);
        assert.match(r.json.message, rx, caso);
        // la página, la de siempre
        const p = await h.pedir('/', { cookie: s });
        assert.strictEqual(p.status, 503, `${caso}: la página`);
        assert.doesNotMatch(p.headers['content-type'] || '', /json/);
      } finally { await h.cerrar(); }
    }
  } finally { await emisor.cerrar(); }
});

// ── Salir: la vuelta no entra sola ───────────────────────────────────────────────────────────────────────
// Con una sola puerta, `/` sin sesión va directo al emisor; por eso Salir vuelve a una página que no redirige.
const LEAD = 'lead@acme.example';
/** «Salir» como lo manda el botón: el origen del sitio y el token de la sesión que la barra trae en el formulario. */
async function salirComoElBoton(h, sesion, headers = {}) {
  const barra = await h.pedir('/', { cookie: sesion });
  const tok = /name="tok" value="([^"]+)"/.exec(barra.texto)[1];
  return h.pedir('/auth/logout', { method: 'POST', cookie: sesion, headers: { origin: 'http://127.0.0.1', 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams({ tok }).toString() });
}
async function conUnaPuerta(fn) {
  const emisor = await arrancarEmisor();
  // con disco: «Salir» anota la sesión cerrada ahí (sin disco avisa que no pudo invalidarla)
  const disco = fs.mkdtempSync(path.join(os.tmpdir(), 'site-una-puerta-'));
  const h = await H.arrancarSitio({ env: H.envBase({ SITE_OIDC_ISSUER: emisor.issuer, SITE_DATA_DIR: disco }), fuentes: H.fuentesFijas({ config: configRoles() }) });
  try { await fn({ h, emisor }); } finally { await h.cerrar(); await emisor.cerrar(); fs.rmSync(disco, { recursive: true, force: true }); }
}

test('T20 Salir_UnaPuerta_NoVuelveAEntrar @story-2.46 @ac-18', async () => {
  await conUnaPuerta(async ({ h, emisor }) => {
    const sesion = (await H.ingresar(h, emisor, { sub: 's-lead', email: LEAD, email_verified: true })).sesion;
    const r = await salirComoElBoton(h, sesion);
    assert.strictEqual(r.status, 303);
    assert.strictEqual(r.headers.location, '/saliste');
    assert.match(String(r.headers['set-cookie']), /__Host-site=;|Max-Age=0|Expires=Thu, 01 Jan 1970/, 'borra la sesión');
    const p = await h.pedir('/saliste');
    assert.strictEqual(p.status, 200);
    assert.strictEqual(p.headers.location, undefined);
    // lo de siempre no cambia: sin sesión, `/` va al emisor
    assert.strictEqual((await h.pedir('/')).status, 302);
  });
});

test('T21 Salir_DetrasDelCandado_PasaPorAuthLogout @story-2.46 @ac-19', async () => {
  await conUnaPuerta(async ({ h, emisor }) => {
    const sesion = (await H.ingresar(h, emisor, { sub: 's-lead', email: LEAD, email_verified: true })).sesion;
    const detras = await salirComoElBoton(h, sesion, { 'X-MS-CLIENT-PRINCIPAL-NAME': LEAD });
    assert.strictEqual(detras.status, 303);
    // la vuelta se queda en el sitio aunque el pedido llegue por el candado: su salida lleva al proveedor y el navegador la corta
    assert.strictEqual(detras.headers.location, '/saliste');
    assert.match(String(detras.headers['set-cookie']), /__Host-site=;|Max-Age=0|Expires=Thu, 01 Jan 1970/, 'la cookie igual se borra');
    const sin = await h.pedir('/auth/logout', { method: 'POST', headers: { origin: 'http://127.0.0.1' } });
    assert.strictEqual(sin.headers.location, '/saliste');
  });
});

test('T22 Saliste_SinSesion_SinRedireccion_EnElIdioma @story-2.46 @ac-20', async () => {
  const verificar = async (h) => {
    for (const [idioma, titulo, otra] of [['es', 'Saliste', 'Entrar con otra cuenta'], ['en', 'You signed out', 'Sign in with another account']]) {
      const r = await h.pedir('/saliste', { headers: { 'accept-language': idioma } });
      assert.strictEqual(r.status, 200, idioma);
      assert.strictEqual(r.headers.location, undefined, 'nunca redirige');
      assert.doesNotMatch(r.texto, /http-equiv="refresh"/i);
      assert.ok(r.texto.includes(titulo), `${idioma}: ${titulo}`);
      assert.ok(r.texto.includes(otra), `${idioma}: ${otra}`);
      assert.match(r.texto, /href="\/auth\/login"/);
      assert.match(r.texto, /href="\/auth\/login\?otra=1"/);
    }
    assert.strictEqual((await h.pedir('/saliste', { method: 'POST' })).status, 405);
    assert.strictEqual((await h.pedir('/saliste', { method: 'POST' })).headers.allow, 'GET');
  };
  await conUnaPuerta(({ h }) => verificar(h));
  const { arrancarEmisorMicrosoft } = require('./lib/fake-oidc.js');
  const emisor = await arrancarEmisorMicrosoft();
  const h = await H.arrancarSitio({ env: H.envBase({ SITE_AUTH_PROVIDER: 'microsoft', SITE_AUTH_MICROSOFT_ACCOUNTS: 'any', SITE_AUTH_MICROSOFT_TENANT: '11111111-2222-4333-8444-555555555555', SITE_OIDC_ISSUER: emisor.issuer }), fuentes: H.fuentesFijas({ config: configRoles() }) });
  try { await verificar(h); } finally { await h.cerrar(); await emisor.cerrar(); }
});
