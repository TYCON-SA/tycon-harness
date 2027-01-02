#!/usr/bin/env node
'use strict';
/**
 * product-lab.js — un producto de prueba de tres repos, sobre el que corren la matriz y los cierres reales.
 *
 * Por qué existe: las pruebas de cada regla arman el repo justo que esa regla mira, y lo que depende de la forma de un
 * producto no se ve ahí: historias en un repo, código en otro, ramas `dev` y `main`, fusiones de pedido, copias locales
 * atrasadas. Por eso un defecto así lo encuentra un dev en su producto, después de publicado.
 *
 * Qué hace: arma tres repos con nombres inventados, con su remoto y con fechas fijas, y una copia de esa base por caso, para
 * que un caso no le cambie la clave de evidencia a otro. Cada caso lanza un comando del arnés como proceso y dice si dio lo
 * esperado. Mira el motivo, no sólo el color: un rojo por otra causa no cuenta como el rojo esperado.
 *
 * Tres resultados: `ok` (dio lo esperado), `falla` (el comando corrió y dio otra cosa) y `no-medido` (falta el guion, no
 * terminó, devolvió algo que no se sabe leer o llamó afuera). No medido nunca se lee como verde ni como un rojo esperado.
 *
 * Aislamiento: cada comando corre con un entorno armado desde cero, sin credenciales de quien lo lanza; con un `PATH` que
 * tiene marcas en lugar de los clientes de red; con git limitado a remotos locales; y con una guarda de node que anota y
 * rechaza toda conexión, datagrama o consulta de nombres. Si la guarda no puede dejar su marca, corta el proceso: el caso da
 * «no medido». Límite: no es una jaula. Un binario llamado por su ruta absoluta, o que no está en la lista, puede salir a la
 * red, sin credenciales. Cerrarlo pide un contenedor sin red.
 *
 * En Windows el aislamiento es el mismo y se arma de otra forma: un programa enlazado no encuentra su instalación, y Node
 * no lanza un guion de sh. Las marcas son un `.exe` (lib/fake-tool.js) en una carpeta que va primera en el `PATH`, con las
 * carpetas de verdad detrás. A git no se le pone un guion en el medio, que en miles de llamadas cuesta minutos: su propia
 * configuración rechaza todo remoto que no sea local y anota cada llamada, y el laboratorio lee esas notas al terminar el
 * caso. Sin notas, o con notas que no se leen, el caso da «no medido». Dos límites propios de Windows: el bash de Git pone
 * sus carpetas primeras en el `PATH`, así que un cliente de red llamado desde un guion de bash no pasa por su marca; y un
 * comando que saca todas las variables de git y además pone su propia configuración global corre git sin notas ni rechazo.
 *
 * Uso: node scripts/tests/lib/product-lab.js [--harness <carpeta>] [--json] [--with-mode]
 * Con `--with-mode`, una segunda pasada con la fecha de los modos cumplida y el registro del modo «Funcionalidad nueva» de
 * fábrica en cada repo: la salida JSON suma `conModo`, y cada caso tiene que dar el mismo resultado y el mismo motivo que
 * sin él. La primera pasada corre con los modos apagados, sea cual sea la fecha del arnés que se mide.
 * Sale 0 si midió todos los casos, aunque alguno falle, y 2 si alguno no se midió. Sirve para comparar dos versiones del
 * arnés: no escribe fuera de su carpeta temporal.
 *
 * stable-data: sólo lee el reloj para la fase `aviso`, que va dos días adelante de hoy. Los commits llevan GIT_AUTHOR_DATE
 * y GIT_COMMITTER_DATE fijas, con maintenance.auto=false.
 */
const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..', '..');
const ledgerLine = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'smoke-ledger-line.js'));
const { plantilla } = require(path.join(__dirname, 'template-dir.js'));
const { fakeTool, releaseShim } = require(path.join(__dirname, 'fake-tool.js'));
const { WIN, shellPath } = require(path.join(__dirname, 'shell-path.js'));

const TOPE_MS = 60000;
const T0 = 1790000000;
const PROHIBIDOS = ['az', 'gh', 'curl', 'wget', 'ssh', 'scp', 'sftp', 'ftp', 'rsync', 'nc', 'ncat', 'socat', 'telnet', 'openssl', 'dig', 'nslookup',
  'ping', 'python', 'python2', 'python3', 'perl', 'ruby'];
const VARIABLES_QUE_PASAN = ['LANG', 'LC_ALL', 'LC_CTYPE', 'TZ'];

class NoMedido extends Error {}

/** Los guiones que corre el laboratorio, en una versión del arnés. */
function rutasDeComandos(harness) {
  return {
    matriz: path.join(harness, 'skills', 'tycon-pipeline', 'scripts', 'runtime-matrix.js'),
    freno: path.join(harness, 'skills', 'tycon-pipeline', 'scripts', 'on-pre-commit.js'),
    guia: path.join(harness, 'skills', 'tycon-pipeline', 'scripts', 'qa-guide.js'),
    retro: path.join(harness, 'scripts', 'hooks', 'retro-pending.js'),
    arreglo: path.join(harness, 'skills', 'tycon-pipeline', 'scripts', 'marker.js'),
    edicion: path.join(harness, 'skills', 'tycon-pipeline', 'scripts', 'hook-pre-edit.js'),
  };
}

// ---------------------------------------------------------------- el aislamiento

const SIN_MARCA = 86;
const GUARDA_DE_RED = `'use strict';
const fs = require('fs');
const net = require('net');
const dgram = require('dgram');
const dns = require('dns');
function rechazar(destino) {
  try { fs.appendFileSync(process.env.LAB_CALLS, 'red ' + destino + '\\n'); } catch (_) {
    process.stderr.write('el laboratorio no pudo anotar una conexión de red: ' + destino + '\\n');
    process.exit(${SIN_MARCA});
  }
  throw new Error('el laboratorio no deja abrir una conexión de red: ' + destino);
}
const conectar = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const primero = Array.isArray(args[0]) ? args[0][0] : args[0];
  // un texto que no es un número es la ruta de un socket local: connect(ruta, cb) no sale de la máquina
  if (typeof primero === 'string' && !/^\\d+$/.test(primero)) return conectar.apply(this, args);
  const opciones = primero && typeof primero === 'object' ? primero : { port: primero, host: args[1] };
  if (opciones.path) return conectar.apply(this, args);
  return rechazar(String(opciones.host || 'localhost') + ':' + String(opciones.port));
};
dgram.Socket.prototype.send = function () { return rechazar('udp'); };
// toda consulta de nombres de la interfaz con devolución de llamada: lookup, lookupService, reverse y cada resolve
for (const f of Object.keys(dns)) {
  if (typeof dns[f] === 'function' && /^(lookup|resolve|reverse)/.test(f)) dns[f] = function (nombre) { return rechazar('dns ' + nombre); };
}
`;

function aEnlazar(dirs) {
  const vistos = new Map();
  for (const d of dirs) {
    let nombres = [];
    try { nombres = fs.readdirSync(d); } catch (_) { continue; }
    for (const n of nombres) if (!vistos.has(n)) vistos.set(n, path.join(d, n));
  }
  return vistos;
}

/** El guion que va en lugar de un cliente de red: anota la llamada y sale 127. */
const marcaDe = (nombre) => `#!/bin/sh\nprintf '%s\\n' "${nombre} $*" >> "$LAB_CALLS" || exit ${SIN_MARCA}\necho "${nombre}: el laboratorio no deja llamarlo" >&2\nexit 127\n`;

/** El `PATH` en Windows: la carpeta de marcas primera, y detrás el node de esta corrida y las carpetas de verdad. */
function caminoEnWindows(bin, dirs) {
  for (const nombre of PROHIBIDOS) fakeTool(bin, nombre, marcaDe(nombre));
  // la carpeta donde se compiló el lanzador, ya: el laboratorio no deja nada suyo en la temporal, tampoco si lo cortan
  releaseShim();
  return [bin, path.dirname(process.execPath), ...dirs].join(path.delimiter);
}

/**
 * La carpeta de herramientas de una corrida: enlaces a lo del `PATH`, marcas en lugar de lo prohibido y la guarda de red.
 * `camino` es el `PATH` con que corre cada comando.
 */
function armarHerramientas(dir) {
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean).map((d) => path.resolve(d));
  const todos = aEnlazar(dirs);
  const git = todos.get(WIN ? 'git.exe' : 'git');
  if (!git) throw new NoMedido('no hay git en el PATH');
  const guarda = path.join(dir, 'guarda-de-red.js');
  fs.writeFileSync(guarda, GUARDA_DE_RED);
  if (WIN) return { camino: caminoEnWindows(bin, dirs), guarda };
  for (const [nombre, destino] of todos) {
    if (PROHIBIDOS.includes(nombre) || nombre === 'git' || nombre === 'node') continue;
    try { fs.symlinkSync(destino, path.join(bin, nombre)); } catch (_) { /* un nombre raro: queda sin enlazar */ }
  }
  fs.symlinkSync(process.execPath, path.join(bin, 'node'));
  for (const nombre of PROHIBIDOS) {
    fs.writeFileSync(path.join(bin, nombre), marcaDe(nombre), { mode: 0o755 });
  }
  // Sólo mira los subcomandos que salen a un remoto: `git log -S` lleva líneas del espejo, y esas nombran URLs de la app.
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh
sub=""; saltar=""
for a in "$@"; do
  if [ -n "$saltar" ]; then saltar=""; continue; fi
  case "$a" in
    -c|-C|--git-dir|--work-tree|--namespace) saltar=1 ;;
    -*) ;;
    *) sub="$a"; break ;;
  esac
done
case "$sub" in
  clone|fetch|pull|push|ls-remote|remote|submodule)
    case " $* " in
      *http://*|*https://*|*ssh://*|*git://*|*git@*)
        printf 'git %s\\n' "$*" >> "$LAB_CALLS" || exit ${SIN_MARCA}
        echo "git: el laboratorio sólo deja remotos locales" >&2
        exit 128 ;;
    esac ;;
esac
exec '${git.split("'").join("'\\''")}' "$@"
`, { mode: 0o755 });
  return { camino: bin, guarda };
}

/** La configuración con que git rechaza todo remoto que no sea local y anota cada llamada, con sus argumentos, en `notas`. */
const gitQueAnota = (notas) => ['[trace2]', `\teventTarget = ${JSON.stringify(shellPath(notas))}`,
  '[protocol]', '\tallow = never', '[protocol "file"]', '\tallow = always', ''].join('\n');

const GIT_CON_VALOR = ['-c', '-C', '--git-dir', '--work-tree', '--namespace'];
const GIT_A_UN_REMOTO = ['clone', 'fetch', 'pull', 'push', 'ls-remote', 'remote', 'submodule'];
const DE_AFUERA = /(https?|ssh|git):\/\/|git@/;

/**
 * Las llamadas de git a un remoto de afuera, de lo que git anotó: la misma regla que el guion de Mac y Linux. Lanza si las
 * notas no están, no se leen o no traen ninguna llamada: el laboratorio usa git en cada caso, así que vacías no miden nada.
 */
function llamadasDeGit(notas) {
  let eventos;
  try { eventos = fs.readFileSync(notas, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (e) {
    throw new NoMedido(`no pude leer lo que anotó git: ${e.code || e.name}`);
  }
  const llamadas = eventos.filter((e) => e.event === 'start' && Array.isArray(e.argv)).map((e) => e.argv.slice(1));
  if (!llamadas.length) throw new NoMedido('git no anotó ninguna llamada');
  return llamadas.filter((args) => {
    let i = 0;
    while (i < args.length && args[i].startsWith('-')) i += GIT_CON_VALOR.includes(args[i]) ? 2 : 1;
    return GIT_A_UN_REMOTO.includes(args[i]) && DE_AFUERA.test(args.join(' '));
  }).map((args) => `git ${args.join(' ')}`);
}

// La casa de la cuenta (la de la base de usuarios del sistema, no `HOME`) es la del caso: ahí el arnés busca la marca de
// ausente y el click del modo, y anota el modo elegido. Con la de la máquina, un caso da otra cosa si la persona está
// ausente, y deja sus registros en el estado de verdad. En la del caso no hay marca: la persona está presente.
const CASA_DE_LA_CUENTA = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'account-home-stub.js');
/** Lo que carga antes cada Node del laboratorio: la guarda de las llamadas afuera y la casa de la cuenta. */
const cargasDe = (c) => [c.herramientas.guarda, CASA_DE_LA_CUENTA].map((f) => `--require ${JSON.stringify(f)}`).join(' ');

/** El entorno de un comando: desde cero, con lo que pasa de la lista cerrada y lo del laboratorio. */
function entornoDe(c, extra = {}) {
  const env = {};
  for (const k of VARIABLES_QUE_PASAN) if (process.env[k] !== undefined) env[k] = process.env[k];
  return {
    ...env,
    PATH: c.herramientas.camino,
    HOME: c.home,
    USERPROFILE: c.home,
    TMPDIR: c.tmp,
    TEMP: c.tmp,
    TMP: c.tmp,
    LAB_CALLS: c.llamadas,
    TYCON_TEST_ACCOUNT_HOME: c.cuenta,
    // los repos del equipo son los del caso: sin esto el arnés toma los que tiene al lado, los de la máquina
    TYCON_REPOS_ROOT: path.join(c.dir, 'repos'),
    NODE_OPTIONS: cargasDe(c),
    GIT_CONFIG_GLOBAL: c.gitconfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_ALLOW_PROTOCOL: 'file',
    GIT_TERMINAL_PROMPT: '0',
    // la variable vale más que la configuración: un comando que sólo cambia la global sigue anotado
    ...(c.notasDeGit ? { GIT_TRACE2_EVENT: shellPath(c.notasDeGit) } : {}),
    ...extra,
  };
}

// ---------------------------------------------------------------- git y los repos

function correrGit(c, repo, args, fecha = T0) {
  const r = spawnSync('git', ['-c', 'user.name=Lab', '-c', 'user.email=lab@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'maintenance.auto=false',
    '-c', 'gc.auto=0', '-c', `core.hooksPath=${path.join(c.dir, 'sin-hooks')}`, ...args], {
    cwd: repo,
    encoding: 'utf8',
    maxBuffer: 1 << 26,
    env: entornoDe(c, { GIT_AUTHOR_DATE: `${fecha} +0000`, GIT_COMMITTER_DATE: `${fecha} +0000` }),
  });
  if (r.error || r.status !== 0) throw new NoMedido(`git ${args[0]} falló: ${String((r.error && r.error.message) || r.stderr).trim().split('\n')[0]}`);
  return r.stdout.trim();
}

function escribir(repo, rel, texto) {
  const abs = path.join(repo, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, texto);
  return abs;
}

function commit(c, repo, mensaje, fecha) {
  correrGit(c, repo, ['add', '-A'], fecha);
  correrGit(c, repo, ['commit', '-q', '-m', mensaje], fecha);
}

function repoNuevo(c, nombre) {
  const remoto = path.join(c.dir, 'remotos', `${nombre}.git`);
  fs.mkdirSync(remoto, { recursive: true });
  correrGit(c, remoto, ['init', '-q', '--bare', '-b', 'main']);
  // el lado que recibe un empuje no ve los `-c` de correrGit (git los borra) y deja `maintenance run --auto --detach` de
  // fondo: su candado en `objects/` aparecía y desaparecía en medio de la copia del laboratorio. Se apaga en el remoto
  correrGit(c, remoto, ['config', 'receive.autogc', 'false']);
  correrGit(c, remoto, ['config', 'maintenance.auto', 'false']);
  const repo = path.join(c.dir, 'repos', nombre);
  fs.mkdirSync(path.dirname(repo), { recursive: true });
  correrGit(c, path.dirname(repo), ['clone', '-q', remoto, repo]);
  correrGit(c, repo, ['checkout', '-q', '-b', 'main']);
  return repo;
}

/** Una fusión como la de un pedido: en una copia aparte, como la hace el servidor, y se empuja. `resolver` escribe un choque a mano. */
function fusionar(c, repo, rama, destino, fecha, { asunto, resolver, squash } = {}) {
  c.pedido += 1;
  // el número del pedido lo pone el laboratorio: uno escrito a mano se lee como un pedido de verdad
  const titulo = asunto ? asunto.replace('{n}', String(c.pedido)) : `Merge pull request ${c.pedido} from ${rama} into ${destino}`;
  const copia = path.join(c.dir, 'servidor', `${path.basename(repo)}-${c.pedido}`);
  fs.mkdirSync(path.dirname(copia), { recursive: true });
  correrGit(c, path.dirname(copia), ['clone', '-q', correrGit(c, repo, ['remote', 'get-url', 'origin']), copia]);
  correrGit(c, copia, ['checkout', '-q', destino]);
  if (squash) {
    correrGit(c, copia, ['merge', '-q', '--squash', `origin/${rama}`], fecha);
    correrGit(c, copia, ['commit', '-q', '-m', titulo], fecha);
  } else if (resolver) {
    // el choque es lo esperado: la fusión sale distinta de cero y deja MERGE_HEAD
    spawnSync('git', ['-c', 'user.name=Lab', '-c', 'user.email=lab@example.invalid', 'merge', '-q', '--no-ff', '--no-commit', `origin/${rama}`], { cwd: copia, env: entornoDe(c), stdio: 'ignore' });
    if (!fs.existsSync(path.join(copia, '.git', 'MERGE_HEAD'))) throw new NoMedido(`la fusión de ${rama} no quedó a medio hacer: no hay choque que resolver`);
    resolver(copia);
    commit(c, copia, titulo, fecha);
  } else {
    correrGit(c, copia, ['merge', '-q', '--no-ff', '-m', titulo, `origin/${rama}`], fecha);
  }
  correrGit(c, copia, ['push', '-q', 'origin', destino], fecha);
  fs.rmSync(copia, { recursive: true, force: true });
  return correrGit(c, repo, ['ls-remote', 'origin', `refs/heads/${destino}`]).split(/\s/)[0];
}

function bajar(c, repo, rama = 'main') {
  correrGit(c, repo, ['checkout', '-q', rama]);
  correrGit(c, repo, ['pull', '-q', '--ff-only', 'origin', rama]);
}

/** Una rama desde `main`, con un cambio commiteado y empujado. */
function cambiarEnRama(c, repo, rama, archivo, fecha, texto) {
  correrGit(c, repo, ['checkout', '-q', 'main']);
  correrGit(c, repo, ['checkout', '-q', '-b', rama]);
  fs.mkdirSync(path.dirname(path.join(repo, archivo)), { recursive: true });
  fs.appendFileSync(path.join(repo, archivo), texto || `// ${rama}\n`);
  commit(c, repo, `feat: ${rama}`, fecha);
  correrGit(c, repo, ['push', '-q', 'origin', rama], fecha);
  correrGit(c, repo, ['checkout', '-q', 'main']);
}

const iso = (s) => new Date(s * 1000).toISOString().replace(/\.\d+Z$/, 'Z');

/** `lista`: las líneas de `files_to_modify` tal cual, para los casos que miden cómo se lee la lista. */
function historiaTexto({ id, titulo, status = 'review', archivos, marca, lista }) {
  return [
    '---', `story: "${id}"`, 'epic: 1', `title: "${titulo}"`, `status: ${status}`, ...(lista || ['files_to_modify:', ...archivos.map((a) => `  - ${a}`)]), '---', '',
    `# Story ${id}: ${titulo}`, '', '## Acceptance Criteria', '',
    '1. **Given** un pedido, **When** se consulta, **Then** responde 200.',
    '2. **Given** un pedido sin datos, **When** se consulta, **Then** responde 422.', '',
    '### Tests', '', '| ID | Test | AC | Nivel | Escenario | Esperado |', '|---|---|---|---|---|---|',
    '| T1 | `Pedido_Responde` | 1,2 | integration | x | y |', '',
    ...(marca ? [marca, ''] : []),
  ].join('\n');
}

function gatesLog(home) {
  const { stateDir } = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'tycon-home.js'));
  const d = stateDir(home);
  fs.mkdirSync(d, { recursive: true });
  return path.join(d, 'gates.log');
}

/** `hermanos`: el ancla de cada repo hermano, en el registro y en el espejo. `script`: el guion que corrió el humo. */
function humo(c, clave, tsSeg, { acs = [1, 2], hermanos, script } = {}) {
  const dodDir = path.join(c.repos['Lab-Historias'], '.advisors', 'dod-runtime');
  fs.mkdirSync(dodDir, { recursive: true });
  // La salida va escrita acá con un nombre fijo: la del ayudante lleva un sufijo al azar y cambiaría el hash del commit.
  const salida = path.join(`${clave}-smoke-outputs`, `${tsSeg}.txt`).split(path.sep).join('/');
  const texto = 'HTTP 200';
  fs.mkdirSync(path.dirname(path.join(dodDir, salida)), { recursive: true });
  fs.writeFileSync(path.join(dodDir, salida), texto);
  const outputSha = crypto.createHash('sha256').update(texto).digest('hex');
  const espejo = gatesLog(c.home);
  const enRegistro = { ...(hermanos ? { target: { hermanos } } : {}), ...(script ? { script, script_sha: crypto.createHash('sha256').update(script).digest('hex') } : {}) };
  ledgerLine.append({ dodDir, gatesLog: espejo, story: clave, acs, ts: iso(tsSeg), cmd: 'curl -s http://app/pedido', enRegistro, v2: { pasaSi: 'responde 200', output: salida, outputSha } });
  if (hermanos) {
    const lineas = fs.readFileSync(espejo, 'utf8').trimEnd().split('\n');
    lineas[lineas.length - 1] = JSON.stringify({ ...JSON.parse(lineas[lineas.length - 1]), hermanos });
    fs.writeFileSync(espejo, `${lineas.join('\n')}\n`);
  }
}

/** Una historia en el repo de historias, con su evidencia commiteada: el humo a la hora `t` y el commit a `t + 5`. */
function historiaConEvidencia(c, { id, nombre, tema = 'cobranza', archivos, t, clave, status, marca, lista, delHumo }) {
  const repo = c.repos['Lab-Historias'];
  const rel = `specs/${tema}/stories/${id.replace('.', '-')}-${nombre}.md`;
  const abs = escribir(repo, rel, historiaTexto({ id, titulo: nombre, archivos, status, marca, lista }));
  humo(c, clave || id, t, delHumo);
  commit(c, repo, `docs(${id}): evidencia`, t + 5);
  return abs;
}

/** Una historia sin evidencia: sólo para que su número esté en el catálogo del repo de historias. */
function historiaDelCatalogo(c, id, nombre, t) {
  const repo = c.repos['Lab-Historias'];
  escribir(repo, `specs/cobranza/stories/${id.replace('.', '-')}-${nombre}.md`, historiaTexto({ id, titulo: nombre, archivos: ['Lab-Backend/src/Clientes/ClienteEndpoint.cs'], status: 'in-progress' }));
  commit(c, repo, `docs(${id}): historia`, t);
}

function armarBase(c) {
  const historias = repoNuevo(c, 'Lab-Historias');
  const backend = repoNuevo(c, 'Lab-Backend');
  const formularios = repoNuevo(c, 'Lab-Formularios');
  c.repos = { 'Lab-Historias': historias, 'Lab-Backend': backend, 'Lab-Formularios': formularios };
  for (const [rel, texto] of [['src/Pedidos/PedidoEndpoint.cs', '// v1\n'], ['src/Pedidos/Base.cs', '// v1\n'], ['src/Pedidos/Choque.cs', '// v1\n'], ['src/Clientes/ClienteEndpoint.cs', '// v1\n'], ['tests/PedidoTests.cs', '// v1\n']]) escribir(backend, rel, texto);
  commit(c, backend, 'base', T0);
  escribir(formularios, 'forms/pedido/index.tsx', '// v1\n');
  escribir(formularios, 'forms/pedido/helper.cs', '// v1\n');
  commit(c, formularios, 'base', T0);
  escribir(historias, '.tycon/advisors.yaml', 'evidence:\n  companion_repos:\n    - ../Lab-Backend\n    - ../Lab-Formularios\n');
  commit(c, historias, 'base', T0);
  for (const r of [historias, backend, formularios]) {
    correrGit(c, r, ['push', '-q', '-u', 'origin', 'main']);
    correrGit(c, r, ['push', '-q', 'origin', 'main:dev']);
    correrGit(c, r, ['fetch', '-q', 'origin']);
    correrGit(c, r, ['branch', '-q', '--track', 'dev', 'origin/dev']);
  }
  // una historia vieja, ya fusionada por `dev` y `main`, con su evidencia; y otra abierta
  cambiarEnRama(c, backend, 'story/0.1-alta', 'src/Pedidos/Base.cs', T0 + 10);
  fusionar(c, backend, 'story/0.1-alta', 'dev', T0 + 20);
  fusionar(c, backend, 'dev', 'main', T0 + 30, { asunto: 'Merged PR {n}: alta de pedidos' });
  bajar(c, backend, 'dev');
  bajar(c, backend, 'main');
  historiaConEvidencia(c, { id: '0.1', nombre: 'alta', archivos: ['Lab-Backend/src/Pedidos/Base.cs'], t: T0 + 40, status: 'done' });
  historiaDelCatalogo(c, '0.2', 'baja', T0 + 60);
  correrGit(c, historias, ['push', '-q', 'origin', 'main'], T0 + 60);
}

/** Lo que cada corrida y cada caso necesitan, en una carpeta propia. `gitAnota`: git anota sus llamadas también fuera de Windows. */
function contexto(dir, herramientas, topeMs, harness, gitAnota = false) {
  const c = { dir, herramientas, topeMs, harness, home: path.join(dir, 'home'), tmp: path.join(dir, 'tmp'), llamadas: path.join(dir, 'llamadas'), gitconfig: path.join(dir, 'gitconfig'), pedido: 100, repos: {} };
  // en la carpeta temporal del caso: el cambio de casa sólo la acepta ahí
  c.cuenta = path.join(c.tmp, 'cuenta');
  fs.mkdirSync(c.home, { recursive: true });
  fs.mkdirSync(c.cuenta, { recursive: true });
  fs.writeFileSync(c.llamadas, '');
  // la configuración global de git, vacía y en la carpeta del caso: os.devNull no anda en el git de Windows, y una en el
  // temporal del proceso ensuciaría la carpeta temporal que el caso exige vacía
  fs.writeFileSync(c.gitconfig, '');
  if (WIN || gitAnota) {
    c.notasDeGit = path.join(dir, 'notas-de-git');
    fs.writeFileSync(c.notasDeGit, '');
    // también en la casa del caso: un comando que saca las variables de git lee la de ahí
    for (const f of [c.gitconfig, path.join(c.home, '.gitconfig')]) fs.writeFileSync(f, gitQueAnota(c.notasDeGit));
  }
  return c;
}

/**
 * La base: las herramientas y los tres repos, armados una vez por proceso en una carpeta propia (lib/template-dir.js), y
 * una por `PATH`, que es de donde salen las herramientas. El arnés, el tope y la carpeta de cada llamada van en la copia.
 */
const BASE = plantilla('lab-producto-base-', (dir) => {
  try {
    const base = contexto(path.join(dir, 'base'), armarHerramientas(path.join(dir, 'herramientas')), TOPE_MS, RAIZ);
    armarBase(base);
    return { dir: base.dir, herramientas: base.herramientas, repos: base.repos };
  } catch (e) {
    // lo lanzado puede no ser un Error: el motivo sale igual, sin la carpeta de la plantilla
    if (e instanceof Error) {
      e.message = sanear(e.message, [[dir, '<lab>']]);
      throw e;
    }
    throw new NoMedido(sanear(String(e), [[dir, '<lab>']]));
  }
});
const laBase = () => BASE.obtener(process.env.PATH || '').valor;

function copiaDeLaBase(base, dir, topeMs, harness, gitAnota) {
  fs.cpSync(base.dir, dir, { recursive: true, verbatimSymlinks: true });
  const c = contexto(dir, base.herramientas, topeMs, harness, gitAnota);
  c.dirBase = path.dirname(base.dir);
  for (const nombre of Object.keys(base.repos)) {
    c.repos[nombre] = path.join(dir, 'repos', nombre);
    correrGit(c, c.repos[nombre], ['remote', 'set-url', 'origin', path.join(dir, 'remotos', `${nombre}.git`)]);
  }
  return c;
}

// ---------------------------------------------------------------- los comandos

/** Saca de un texto las carpetas de la corrida y la del arnés: la salida se puede pegar sin nombrar la máquina. */
function sanear(texto, carpetas) {
  let t = String(texto);
  for (const [ruta, rotulo] of carpetas) {
    if (!ruta) continue;
    // en Windows la misma carpeta sale con `\`, con `/` (git) y con `\\` (adentro de un JSON); en Mac y Linux las tres son una
    for (const forma of new Set([JSON.stringify(ruta).slice(1, -1), ruta, shellPath(ruta)])) t = t.split(forma).join(rotulo);
  }
  return t;
}
/** Las carpetas que un texto de la corrida en `raiz` no puede nombrar. */
const carpetasDe = (raiz, harness) => [[raiz, '<lab>'], [path.dirname(raiz), '<tmp>'], [harness, '<arnés>'], [RAIZ, '<arnés>']];
const sinCarpeta = (c, texto) => sanear(texto, [[c.dir, '<lab>'], [c.dirBase, '<lab>'], ...carpetasDe(path.dirname(c.dir), c.harness)]);

/** Las fechas de los modos de trabajo de una fase: `antes`, ninguna; `aviso`, los productos en dos días; `salida`, ya pasadas. */
function fechasDeLaFase(fase) {
  const pasada = '2000-01-01';
  const productos = { antes: null, aviso: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10), salida: pasada }[fase];
  return { MODES_FROM_HARNESS: productos && pasada, MODES_FROM_PRODUCTS: productos, MODES_PLANNED_PRODUCTS: productos };
}

/**
 * Deja el archivo que carga antes cada comando del caso, con las fechas de `fase`: así un caso da lo mismo sea cual sea la
 * fecha del arnés que se mide. Una versión del arnés sin esas fechas corre como es, salvo que se pida una fase que las trae.
 */
function fijarFase(c, fase) {
  const lib = path.join(c.harness, 'scripts', 'lib', 'modes-launch.js');
  if (!fs.existsSync(lib)) {
    if (fase === 'antes') return;
    throw new NoMedido('esa versión del arnés no tiene las fechas de los modos');
  }
  c.fechas = path.join(c.dir, 'fechas-de-los-modos.js');
  fs.writeFileSync(c.fechas, `Object.assign(require(${JSON.stringify(lib)}), ${JSON.stringify(fechasDeLaFase(fase))});\n`);
}

function lanzar(c, nombre, args, { cwd, input, extra } = {}) {
  const guion = rutasDeComandos(c.harness)[nombre];
  if (!fs.existsSync(guion)) throw new NoMedido(`falta ${path.basename(guion)} en la versión del arnés`);
  const env = entornoDe(c, extra);
  if (c.fechas) env.NODE_OPTIONS += ` --require ${JSON.stringify(c.fechas)}`;
  const r = spawnSync(process.execPath, [guion, ...args], {
    cwd: cwd || c.repos['Lab-Historias'],
    input,
    encoding: 'utf8',
    timeout: c.topeMs,
    killSignal: 'SIGKILL',
    maxBuffer: 1 << 26,
    env,
  });
  if (r.error && r.error.code === 'ETIMEDOUT') throw new NoMedido(`${path.basename(guion)} no terminó en ${c.topeMs} ms`);
  if (r.error) throw new NoMedido(`${path.basename(guion)} no se pudo lanzar: ${r.error.message}`);
  return r;
}

function matriz(c, historia) {
  const r = lanzar(c, 'matriz', ['--story', historia, '--no-write', '--json']);
  if (![0, 1].includes(r.status)) throw new NoMedido(`la matriz salió ${r.status}: ${sinCarpeta(c, r.stderr).split('\n')[0]}`);
  let j;
  try { j = JSON.parse(r.stdout); } catch (_) { throw new NoMedido('la matriz no devolvió un JSON que se pueda leer'); }
  if (typeof j.green !== 'boolean' || !Array.isArray(j.acs) || !j.perAc) throw new NoMedido('la matriz devolvió un JSON sin `green`, `acs` o `perAc`');
  if (j.green !== (r.status === 0)) throw new NoMedido(`la matriz salió ${r.status} y dijo green=${j.green}`);
  const acs = j.acs.map((n) => j.perAc[n] && j.perAc[n].verdict);
  if (!acs.length || acs.some((v) => typeof v !== 'string')) throw new NoMedido('la matriz no dio un veredicto por criterio');
  return { verde: j.green, acs, avisos: (j.warnings || []).map((w) => sinCarpeta(c, w)) };
}

function freno(c) {
  const historias = c.repos['Lab-Historias'];
  const r = lanzar(c, 'freno', [], {
    cwd: historias,
    input: JSON.stringify({ session_id: 'lab', cwd: historias, tool_name: 'Bash', tool_input: { command: 'git commit -m "historia a done"' } }),
    extra: { TYCON_CLOSURE_RECORD: 'off', TYCON_ADVISORS_GATE: 'off' },
  });
  if (![0, 2].includes(r.status)) throw new NoMedido(`el freno salió ${r.status}`);
  const salida = sinCarpeta(c, `${r.stdout}${r.stderr}`);
  if (!salida.trim()) throw new NoMedido('el freno no dijo nada');
  // `tycon-story-evidence` es la parte del freno que miró la historia: sin ella, el freno no la evaluó
  return { codigo: r.status, salida, evaluo: /tycon-story-evidence/.test(salida), porLaMatriz: /DODRT-C6|Criterios sin evidencia|sin verificar/.test(salida) };
}

function guia(c, historia) {
  const r = lanzar(c, 'guia', ['--story', historia, '--check']);
  if (![0, 2].includes(r.status)) throw new NoMedido(`la guía salió ${r.status}`);
  const salida = sinCarpeta(c, `${r.stdout}${r.stderr}`);
  if (!/qa-guide --check/.test(salida)) throw new NoMedido('la guía no dijo su resultado');
  return { codigo: r.status, salida };
}

const ENTORNO_RETRO = { TYCON_RETRO_LAB_DIRS: '', TYCON_RETRO_PENDING_MIN_AGE_MIN: '0' };

function retroAnotar(c, carpeta, sesion) {
  const r = lanzar(c, 'retro', [], {
    cwd: carpeta,
    input: JSON.stringify({ session_id: sesion, hook_event_name: 'PostToolUse', cwd: carpeta, tool_name: 'Bash', tool_input: { command: 'az repos pr create --org https://ejemplo.invalid --project P --repository Lab-Backend --source-branch dev --target-branch main --auto-complete true' } }),
    extra: ENTORNO_RETRO,
  });
  if (![0, 2].includes(r.status)) throw new NoMedido(`retro-pending salió ${r.status}`);
  return sinCarpeta(c, `${r.stdout}${r.stderr}`);
}

function retroAviso(c, carpeta) {
  const r = lanzar(c, 'retro', ['--mode', 'notice'], {
    cwd: carpeta,
    input: JSON.stringify({ session_id: 'lab-aviso', hook_event_name: 'SessionStart', cwd: carpeta }),
    extra: ENTORNO_RETRO,
  });
  if (r.status !== 0) throw new NoMedido(`el aviso de retro-pending salió ${r.status}`);
  return sinCarpeta(c, `${r.stdout}${r.stderr}`);
}

/** Lo que anotó retro-pending. Que no exista es «no anotó nada»; cualquier otro error es «no lo pude leer». */
function registroDeRetro(c) {
  const f = path.join(path.dirname(gatesLog(c.home)), 'retro-pending.jsonl');
  try { return sinCarpeta(c, fs.readFileSync(f, 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return '';
    throw new NoMedido(`no pude leer lo que anotó retro-pending: ${e.code}`);
  }
}

// ---------------------------------------------------------------- lo que se espera

const OK = { ok: true, motivo: '' };
const falla = (motivo) => ({ ok: false, motivo });

function esperaVerde(m, avisoRe) {
  if (!m.verde) return falla(`esperaba verde, dio rojo: ${(m.avisos[0] || m.acs.join(',')).slice(0, 200)}`);
  if (m.acs.some((v) => v !== 'RUNTIME')) return falla(`esperaba RUNTIME, dio ${m.acs.join(',')}`);
  if (avisoRe && !m.avisos.some((a) => avisoRe.test(a))) return falla(`esperaba un aviso con ${avisoRe}, y no está`);
  return OK;
}

/** `nombra`: textos que el aviso tiene que traer; `unoDe`: listas de las que el aviso trae al menos uno (un commit o su fusión). */
function esperaRojo(m, { nombra = [], unoDe = [], aviso } = {}) {
  if (m.verde) return falla('esperaba rojo, dio verde');
  const texto = m.avisos.join('\n');
  for (const n of nombra) if (!texto.includes(n)) return falla(`dio rojo por otra causa: el aviso no nombra ${n}`);
  for (const lista of unoDe) if (!lista.some((n) => texto.includes(n))) return falla(`dio rojo por otra causa: el aviso no nombra ${lista.join(' ni ')}`);
  if (aviso && !aviso.test(texto)) return falla(`dio rojo, y el aviso no cumple ${aviso}`);
  return OK;
}

// ---------------------------------------------------------------- los arreglos que comparten varios casos

const ENDPOINT = 'src/Pedidos/PedidoEndpoint.cs';
const CLIENTE = 'src/Clientes/ClienteEndpoint.cs';
const PRUEBA = 'tests/PedidoTests.cs';
const CHOQUE = 'src/Pedidos/Choque.cs';
const delBackend = (rel) => `Lab-Backend/${rel}`;

/** Código, evidencia y después la fusión: primero a `dev`, y `dev` a `main`. */
function fusionPropia(c, { asunto, marca, status } = {}) {
  const backend = c.repos['Lab-Backend'];
  cambiarEnRama(c, backend, 'story/1.1-consulta', ENDPOINT, T0 + 1000);
  const historia = historiaConEvidencia(c, { id: '1.1', nombre: 'consulta', archivos: [delBackend(ENDPOINT)], t: T0 + 1005, marca, status });
  if (asunto) fusionar(c, backend, 'story/1.1-consulta', 'main', T0 + 1100, { asunto });
  else {
    fusionar(c, backend, 'story/1.1-consulta', 'dev', T0 + 1100);
    fusionar(c, backend, 'dev', 'main', T0 + 1200);
  }
  bajar(c, backend);
  const fusiones = correrGit(c, backend, ['log', '--merges', '--format=%h', '--abbrev=7', `${correrGit(c, backend, ['rev-parse', 'HEAD~1'])}..HEAD`]).split('\n').filter(Boolean);
  return { historia, fusion: correrGit(c, backend, ['rev-parse', '--short=7', 'HEAD']), fusiones };
}

/** Evidencia ya guardada, con la fusión propia antes, y después otra historia cambia ese archivo y entra. */
function cambioPosterior(c, { archivo = CLIENTE, ramaOtra = 'story/2.5-otra', marca, status, ruta, lista } = {}) {
  const backend = c.repos['Lab-Backend'];
  cambiarEnRama(c, backend, 'story/1.2-propia', archivo, T0 + 2000);
  fusionar(c, backend, 'story/1.2-propia', 'main', T0 + 2010);
  bajar(c, backend);
  const historia = historiaConEvidencia(c, { id: '1.2', nombre: 'propia', archivos: [ruta || delBackend(archivo)], t: T0 + 2020, marca, status, lista });
  if (ramaOtra === 'story/2.5-otra') historiaDelCatalogo(c, '2.5', 'otra', T0 + 2030);
  cambiarEnRama(c, backend, ramaOtra, archivo, T0 + 2100);
  const commitOtra = correrGit(c, backend, ['rev-parse', '--short=7', ramaOtra]);
  const fusionOtra = fusionar(c, backend, ramaOtra, 'main', T0 + 2110).slice(0, 7);
  bajar(c, backend);
  return { historia, otra: [commitOtra, fusionOtra] };
}

/** La historia, ya commiteada en `in-progress`, pasa a `done` en el índice: es lo que mira el freno del commit. */
function aDone(c, historia) {
  const repo = c.repos['Lab-Historias'];
  fs.writeFileSync(historia, fs.readFileSync(historia, 'utf8').replace(/^status:\s*\S+/m, 'status: done'));
  correrGit(c, repo, ['add', '--', path.relative(repo, historia)]);
}

/** Un archivo que entró a `origin/main` del hermano, y que la copia local no bajó. */
function hermanoAtrasado(c, archivo) {
  const formularios = c.repos['Lab-Formularios'];
  cambiarEnRama(c, formularios, 'story/1.9-nuevo', archivo, T0 + 4500);
  fusionar(c, formularios, 'story/1.9-nuevo', 'main', T0 + 4600);
  correrGit(c, formularios, ['branch', '-q', '-D', 'story/1.9-nuevo']);
  return historiaConEvidencia(c, { id: '1.9', nombre: 'nuevo', archivos: [`Lab-Formularios/${archivo}`], t: T0 + 4505 });
}

const MARCA_DEL_FRENO = 'Pruebas: smoke runtime.';

// La regla de la entrada: una historia probada en una rama `wt/`, con el ancla de esa rama, que después entra a main.
const CONSULTA = 'src/Entrada/Consulta.cs';
const anclaDe = (c, rama) => ({ repo: 'Lab-Backend', commit: correrGit(c, c.repos['Lab-Backend'], ['rev-parse', rama]) });
function probadaEnRama(c, id, nombre, delHumo = {}) {
  cambiarEnRama(c, c.repos['Lab-Backend'], 'wt/Sesion-1', CONSULTA, T0 + 7000);
  return historiaConEvidencia(c, { id, nombre, archivos: [delBackend(CONSULTA)], t: T0 + 7005, delHumo: { hermanos: [anclaDe(c, 'wt/Sesion-1')], ...delHumo } });
}
function otraFusion(c, rama, t) {
  const backend = c.repos['Lab-Backend'];
  bajar(c, backend);
  cambiarEnRama(c, backend, rama, CONSULTA, t);
  fusionar(c, backend, rama, 'main', t + 10);
  return c.pedido;
}

// ---------------------------------------------------------------- los casos

const CASOS = [
  {
    id: 'fusion-propia', ac: 5,
    prepara: (c) => fusionPropia(c),
    corre: (c, x) => ({ ...matriz(c, x.historia), fusiones: x.fusiones }),
    juzga: (m) => {
      const v = esperaVerde(m, /supone/i);
      if (!v.ok) return v;
      return m.avisos.some((a) => /supone/i.test(a) && m.fusiones.some((f) => a.includes(f))) ? OK : falla('el aviso no nombra la fusión');
    },
  },
  {
    id: 'freno-fusion', ac: 6,
    prepara: (c) => { const x = fusionPropia(c, { marca: MARCA_DEL_FRENO, status: 'in-progress' }); aDone(c, x.historia); return x; },
    corre: (c) => freno(c),
    juzga: (f) => {
      if (!f.evaluo) return falla('el freno no evaluó la historia');
      return f.porLaMatriz ? falla('esperaba que el freno no frene por la matriz, y frenó') : OK;
    },
  },
  {
    id: 'cambio-real', ac: 7,
    prepara: (c) => cambioPosterior(c),
    corre: (c, x) => ({ ...matriz(c, x.historia), otra: x.otra }),
    juzga: (m) => esperaRojo(m, { nombra: [delBackend(CLIENTE)], unoDe: [m.otra] }),
  },
  {
    id: 'choque-en-la-fusion', ac: 8,
    prepara: (c) => {
      const backend = c.repos['Lab-Backend'];
      cambiarEnRama(c, backend, 'story/1.10-choque', CHOQUE, T0 + 5400, '// de la historia\n');
      const historia = historiaConEvidencia(c, { id: '1.10', nombre: 'choque', archivos: [delBackend(CHOQUE)], t: T0 + 5405 });
      cambiarEnRama(c, backend, 'story/2.5-otra', CHOQUE, T0 + 5350, '// de otra historia\n');
      fusionar(c, backend, 'story/2.5-otra', 'main', T0 + 5360);
      fusionar(c, backend, 'story/1.10-choque', 'main', T0 + 5500, { resolver: (copia) => escribir(copia, CHOQUE, '// resuelto a mano, distinto de lo probado\n') });
      bajar(c, backend);
      return { historia };
    },
    corre: (c, x) => matriz(c, x.historia),
    juzga: (m) => esperaRojo(m, { nombra: [delBackend(CHOQUE)] }),
  },
  {
    id: 'freno-cambio-real', ac: 9,
    prepara: (c) => { const x = cambioPosterior(c, { marca: MARCA_DEL_FRENO, status: 'in-progress' }); aDone(c, x.historia); return x; },
    corre: (c) => freno(c),
    juzga: (f) => (f.evaluo && f.codigo === 2 && f.porLaMatriz ? OK : falla(`esperaba que el freno evalúe la historia, salga 2 y nombre la matriz, y salió ${f.codigo}`)),
  },
  {
    id: 'comillas', ac: 10,
    prepara: (c) => cambioPosterior(c, { ruta: `"${delBackend(CLIENTE)}"` }),
    corre: (c, x) => matriz(c, x.historia),
    juzga: (m) => {
      const r = esperaRojo(m, { nombra: [delBackend(CLIENTE)] });
      if (!r.ok) return r;
      return m.avisos.join('\n').includes(`"${delBackend(CLIENTE)}`) ? falla('el aviso nombra el archivo con sus comillas') : OK;
    },
  },
  {
    id: 'numero-repetido', ac: 11,
    prepara: (c) => {
      const ventas = historiaConEvidencia(c, { id: '1.7', nombre: 'ventas', tema: 'ventas', clave: 'ventas__1.7', archivos: [delBackend('src/Pedidos/Base.cs')], t: T0 + 300 });
      const repo = c.repos['Lab-Historias'];
      const compras = escribir(repo, 'specs/compras/stories/1-7-compras.md', historiaTexto({ id: '1.7', titulo: 'compras', archivos: [delBackend('src/Pedidos/Base.cs')] }));
      commit(c, repo, 'docs: el mismo número en otro tema', T0 + 310);
      return { ventas, compras };
    },
    corre: (c, x) => ({ ventas: matriz(c, x.ventas), compras: matriz(c, x.compras), acs: [] }),
    juzga: (r) => {
      const v = esperaVerde(r.ventas);
      if (!v.ok) return v;
      return r.compras.acs.includes('RUNTIME') ? falla('la historia sin evidencia tomó la de otro tema') : OK;
    },
  },
  {
    id: 'vieja-tras-cambio-de-rama', ac: 12,
    prepara: (c) => {
      const backend = c.repos['Lab-Backend'];
      correrGit(c, backend, ['checkout', '-q', '-b', 'otra-rama']);
      fs.appendFileSync(path.join(backend, 'src/Pedidos/Base.cs'), '// otra rama\n');
      commit(c, backend, 'otra rama', T0 + 4820);
      correrGit(c, backend, ['checkout', '-q', 'main']);
      // la vuelta a main reescribe el archivo: igual al de main, con la fecha de disco posterior a la evidencia
      const abs = path.join(backend, 'src/Pedidos/Base.cs');
      if (fs.readFileSync(abs, 'utf8') !== correrGit(c, backend, ['show', 'HEAD:src/Pedidos/Base.cs']) + '\n') throw new NoMedido('el archivo no quedó como en main');
      if (fs.statSync(abs).mtimeMs / 1000 <= T0 + 40) throw new NoMedido('el archivo no quedó reescrito en disco');
      return { historia: path.join(c.repos['Lab-Historias'], 'specs/cobranza/stories/0-1-alta.md') };
    },
    corre: (c, x) => matriz(c, x.historia),
    juzga: (m) => esperaVerde(m),
  },
  {
    id: 'mismo-repo', ac: 13,
    prepara: (c) => {
      const repo = c.repos['Lab-Historias'];
      correrGit(c, repo, ['checkout', '-q', '-b', 'story/2.1-guion']);
      escribir(repo, 'tools/guion.cs', '// v1\n');
      commit(c, repo, 'feat: guion', T0 + 5100);
      const historia = historiaConEvidencia(c, { id: '2.1', nombre: 'guion', archivos: ['tools/guion.cs'], t: T0 + 5105 });
      correrGit(c, repo, ['push', '-q', 'origin', 'story/2.1-guion'], T0 + 5110);
      correrGit(c, repo, ['checkout', '-q', 'main']);
      fusionar(c, repo, 'story/2.1-guion', 'main', T0 + 5200);
      bajar(c, repo);
      return { historia };
    },
    corre: (c, x) => matriz(c, x.historia),
    juzga: (m) => esperaVerde(m),
  },
  {
    id: 'hermano-atrasado-matriz', ac: 14,
    prepara: (c) => ({ historia: hermanoAtrasado(c, 'forms/nuevo/helper.cs') }),
    corre: (c, x) => matriz(c, x.historia),
    juzga: (m) => esperaRojo(m, { nombra: ['forms/nuevo/helper.cs'], aviso: /no (se )?pud/i }),
  },
  {
    id: 'hermano-atrasado-guia', ac: 15,
    prepara: (c) => ({ historia: hermanoAtrasado(c, 'forms/nuevo/index.tsx') }),
    corre: (c, x) => guia(c, x.historia),
    juzga: (g) => (/atrasad/i.test(g.salida) && /hermano|copia/i.test(g.salida) ? OK : falla('la guía no dice que la copia del hermano puede estar atrasada')),
  },
  {
    id: 'dev-local-vieja', ac: 16,
    prepara: (c) => {
      const backend = c.repos['Lab-Backend'];
      cambiarEnRama(c, backend, 'story/1.20-punta', ENDPOINT, T0 + 5000);
      fusionar(c, backend, 'story/1.20-punta', 'dev', T0 + 5010);
      const punta = correrGit(c, backend, ['ls-remote', 'origin', 'refs/heads/dev']).split(/\s/)[0];
      const carpeta = path.join(c.dir, 'repos', 'Lab-Backend--wt-f-6');
      correrGit(c, backend, ['worktree', 'add', '-q', carpeta, 'dev']);
      fs.mkdirSync(path.join(carpeta, '.tycon'), { recursive: true });
      return { punta, carpeta };
    },
    corre: (c, x) => ({ salida: retroAnotar(c, x.carpeta, 'lab-s1'), registro: registroDeRetro(c), punta: x.punta }),
    juzga: (r) => {
      const anotada = (r.registro.match(/"sha":"([0-9a-f]+)"/) || [])[1];
      if (!anotada) return falla('retro-pending no anotó el pedido');
      if (r.punta.startsWith(anotada) || /no (la )?pud[oe] confirmar/i.test(r.salida)) return OK;
      return falla('reclama un commit que no es la punta real de origin/dev, sin decirlo');
    },
  },
  {
    id: 'carpeta-borrada', ac: 17,
    prepara: (c) => {
      const backend = c.repos['Lab-Backend'];
      const a = path.join(c.dir, 'repos', 'Lab-Backend--wt-f-6');
      const b = path.join(c.dir, 'repos', 'Lab-Backend--slot-1');
      correrGit(c, backend, ['worktree', 'add', '-q', a, 'dev']);
      correrGit(c, backend, ['worktree', 'add', '-q', '--detach', b, 'dev']);
      for (const d of [a, b]) fs.mkdirSync(path.join(d, '.tycon'), { recursive: true });
      return { a, b, backend };
    },
    corre: (c, x) => {
      retroAnotar(c, x.a, 'lab-s1');
      retroAnotar(c, x.b, 'lab-s2');
      const sha = (registroDeRetro(c).match(/"sha":"([0-9a-f]+)"/) || [])[1];
      if (!sha) throw new NoMedido('retro-pending no anotó el pedido');
      correrGit(c, x.backend, ['worktree', 'remove', '--force', x.a]);
      return { salida: retroAviso(c, x.backend), sha };
    },
    juzga: (r) => {
      if (/--wt-f-6/.test(r.salida)) return falla('el aviso nombra una carpeta que ya no existe');
      if (/OTROS proyectos/.test(r.salida)) return falla('reclama el mismo commit dos veces: una como de otro proyecto');
      const todos = [...r.salida.matchAll(/^\s+- .* @ ([0-9a-f]+)/gm)];
      if (!todos.length) throw new NoMedido('el aviso no trae ningún reclamo con la forma «- <carpeta> @ <commit>»');
      const reclamos = todos.filter((x) => x[1] === r.sha).length;
      return reclamos === 1 ? OK : falla(`reclama ese commit ${reclamos} veces`);
    },
  },
  {
    id: 'prueba-de-otra-historia', ac: 34,
    prepara: (c) => cambioPosterior(c, { archivo: PRUEBA }),
    corre: (c, x) => ({ ...matriz(c, x.historia), otra: x.otra }),
    juzga: (m) => {
      const v = esperaVerde(m);
      if (!v.ok) return v;
      const conTodo = m.avisos.some((a) => a.includes(PRUEBA) && /2[.-]5/.test(a) && m.otra.some((s) => a.includes(s)));
      return conTodo ? OK : falla('esperaba un aviso con el archivo, el commit y la historia');
    },
  },
  {
    id: 'prueba-de-la-misma-historia', ac: 35,
    prepara: (c) => cambioPosterior(c, { archivo: PRUEBA, ramaOtra: 'story/1.2-arreglo' }),
    corre: (c, x) => ({ ...matriz(c, x.historia), otra: x.otra }),
    juzga: (m) => esperaRojo(m, { nombra: [PRUEBA], unoDe: [m.otra] }),
  },
  {
    id: 'commit-ajeno-viejo', ac: 36,
    prepara: (c) => {
      const backend = c.repos['Lab-Backend'];
      historiaDelCatalogo(c, '2.6', 'ajena', T0 + 890);
      cambiarEnRama(c, backend, 'story/2.6-ajena', ENDPOINT, T0 + 900);
      const historia = historiaConEvidencia(c, { id: '1.12', nombre: 'evidencia', archivos: [delBackend(ENDPOINT)], t: T0 + 1005 });
      const fusion = fusionar(c, backend, 'story/2.6-ajena', 'main', T0 + 1100);
      bajar(c, backend);
      return { historia, fusion: fusion.slice(0, 7) };
    },
    corre: (c, x) => ({ ...matriz(c, x.historia), fusion: x.fusion }),
    juzga: (m) => esperaRojo(m, { nombra: [delBackend(ENDPOINT), m.fusion] }),
  },
  {
    id: 'fusion-sin-rama', ac: 37,
    prepara: (c) => fusionPropia(c, { asunto: 'Merged PR {n}: consulta de pedidos' }),
    corre: (c, x) => ({ ...matriz(c, x.historia), fusion: x.fusion }),
    juzga: (m) => esperaRojo(m, { nombra: [delBackend(ENDPOINT), m.fusion] }),
  },
  {
    id: 'squash-propio', ac: 38,
    prepara: (c) => {
      const backend = c.repos['Lab-Backend'];
      cambiarEnRama(c, backend, 'story/1.6-squash', ENDPOINT, T0 + 3500);
      const historia = historiaConEvidencia(c, { id: '1.6', nombre: 'squash', archivos: [delBackend(ENDPOINT)], t: T0 + 3505 });
      fusionar(c, backend, 'story/1.6-squash', 'main', T0 + 3600, { squash: true, asunto: 'Merged PR {n}: squash' });
      bajar(c, backend);
      return { historia };
    },
    corre: (c, x) => matriz(c, x.historia),
    juzga: (m) => esperaRojo(m, { nombra: [delBackend(ENDPOINT)], aviso: /squash/i }),
  },
  {
    id: 'numero-repetido-fusion', ac: 39,
    prepara: (c) => {
      const backend = c.repos['Lab-Backend'];
      cambiarEnRama(c, backend, 'story/1.7-ventas', ENDPOINT, T0 + 700);
      cambiarEnRama(c, backend, 'story/1.7', CLIENTE, T0 + 700);
      const ventas = historiaConEvidencia(c, { id: '1.7', nombre: 'ventas', tema: 'ventas', clave: 'ventas__1.7', archivos: [delBackend(ENDPOINT)], t: T0 + 705 });
      const compras = historiaConEvidencia(c, { id: '1.7', nombre: 'compras', tema: 'compras', clave: 'compras__1.7', archivos: [delBackend(CLIENTE)], t: T0 + 715 });
      fusionar(c, backend, 'story/1.7-ventas', 'main', T0 + 800);
      const commitSolo = correrGit(c, backend, ['rev-parse', '--short=7', 'story/1.7']);
      const fusionSolo = fusionar(c, backend, 'story/1.7', 'main', T0 + 810).slice(0, 7);
      bajar(c, backend);
      return { ventas, compras, solo: [fusionSolo, commitSolo] };
    },
    corre: (c, x) => ({ ventas: matriz(c, x.ventas), compras: matriz(c, x.compras), solo: x.solo, acs: [] }),
    juzga: (r) => {
      const v = esperaVerde(r.ventas);
      if (!v.ok) return v;
      return esperaRojo(r.compras, { nombra: [delBackend(CLIENTE)], unoDe: [r.solo] });
    },
  },
  {
    id: 'comentario-sin-sangria', ac: 41,
    prepara: (c) => cambioPosterior(c, { lista: ['files_to_modify:', `  - ${delBackend('src/Pedidos/Base.cs')}`, '# nota', `  - ${delBackend(CLIENTE)}`] }),
    corre: (c, x) => matriz(c, x.historia),
    juzga: (m) => esperaRojo(m, { nombra: [delBackend(CLIENTE)] }),
  },
  {
    id: 'lista-partida', ac: 42,
    prepara: (c) => cambioPosterior(c, { lista: ['files_to_modify: [', `  ${delBackend(CLIENTE)},`, `  "${delBackend('src/Pedidos/Base.cs')}"`, ']'] }),
    corre: (c, x) => matriz(c, x.historia),
    juzga: (m) => esperaRojo(m, { nombra: [delBackend(CLIENTE)] }),
  },
  {
    id: 'ruta-relativa-al-hermano', ac: 40,
    prepara: (c) => {
      const formularios = c.repos['Lab-Formularios'];
      const historia = historiaConEvidencia(c, { id: '1.13', nombre: 'relativa', archivos: ['forms/pedido/helper.cs'], t: T0 + 6000 });
      cambiarEnRama(c, formularios, 'story/2.5-otra', 'forms/pedido/helper.cs', T0 + 6100);
      fusionar(c, formularios, 'story/2.5-otra', 'main', T0 + 6110);
      bajar(c, formularios);
      return { historia };
    },
    corre: (c, x) => matriz(c, x.historia),
    // La matriz busca la ruta también en el hermano: la encuentra, y el aviso nombra el commit que la cambió después
    juzga: (m) => esperaRojo(m, { nombra: ['forms/pedido/helper.cs'], aviso: /commit \w+ (es posterior|después)/i }),
  },
  {
    id: 'entrada-igual-cambia-otra', ac: 24,
    prepara: (c) => {
      const historia = probadaEnRama(c, '1.20', 'entrada');
      fusionar(c, c.repos['Lab-Backend'], 'wt/Sesion-1', 'main', T0 + 7100);
      otraFusion(c, 'wt/Sesion-2', T0 + 7200);
      bajar(c, c.repos['Lab-Backend']);
      return { historia };
    },
    corre: (c, x) => matriz(c, x.historia),
    juzga: (m) => esperaVerde(m, /entró igual a lo probado/),
  },
  {
    id: 'propia-antes-de-entrar', ac: 24,
    prepara: (c) => {
      const backend = c.repos['Lab-Backend'];
      const historia = probadaEnRama(c, '1.21', 'cambio-antes');
      correrGit(c, backend, ['checkout', '-q', 'wt/Sesion-1']);
      fs.appendFileSync(path.join(backend, CONSULTA), '// después de probar\n');
      commit(c, backend, 'fix: después de probar', T0 + 7050);
      correrGit(c, backend, ['push', '-q', 'origin', 'wt/Sesion-1'], T0 + 7050);
      fusionar(c, backend, 'wt/Sesion-1', 'main', T0 + 7100);
      bajar(c, backend);
      return { historia };
    },
    corre: (c, x) => matriz(c, x.historia),
    juzga: (m) => esperaRojo(m, { nombra: [delBackend(CONSULTA)], aviso: /no es lo que se probó/ }),
  },
  {
    id: 'propia-despues-de-entrar', ac: 24,
    prepara: (c) => {
      const historia = probadaEnRama(c, '1.22', 'cambio-despues');
      fusionar(c, c.repos['Lab-Backend'], 'wt/Sesion-1', 'main', T0 + 7100);
      const pedido = otraFusion(c, 'wt/Sesion-2', T0 + 7200);
      bajar(c, c.repos['Lab-Backend']);
      const historias = c.repos['Lab-Historias'];
      escribir(historias, '.advisors/dod-runtime/1.22-pedidos.jsonl', `${JSON.stringify({ historia: '1.22', clave: '1.22', repo: 'Lab-Backend', pedido, ts: iso(T0 + 7300) })}\n`);
      commit(c, historias, 'docs(1.22): pedido', T0 + 7300);
      return { historia };
    },
    corre: (c, x) => matriz(c, x.historia),
    juzga: (m) => esperaRojo(m, { nombra: [delBackend(CONSULTA)], aviso: /la propia historia/ }),
  },
  {
    id: 'guion-adaptado-tras-entrar', ac: 24,
    prepara: (c) => {
      const historia = probadaEnRama(c, '1.23', 'guion', { acs: [1], script: '.advisors/dod-runtime/1.23-humo.js' });
      fusionar(c, c.repos['Lab-Backend'], 'wt/Sesion-1', 'main', T0 + 7100);
      bajar(c, c.repos['Lab-Backend']);
      humo(c, '1.23', T0 + 7150, { hermanos: [anclaDe(c, 'main')], script: '.advisors/dod-runtime/1.23-humo-adaptado.js' });
      commit(c, c.repos['Lab-Historias'], 'docs(1.23): repetición', T0 + 7155);
      otraFusion(c, 'wt/Sesion-2', T0 + 7200);
      bajar(c, c.repos['Lab-Backend']);
      return { historia };
    },
    corre: (c, x) => matriz(c, x.historia),
    // el humo original entró igual y cuenta; la repetición es posterior a la entrada y no usa la regla
    juzga: (m) => {
      if (m.acs[0] !== 'RUNTIME' || m.acs[1] === 'RUNTIME') return falla(`esperaba el criterio 1 en vivo y el 2 sin evidencia, dio ${m.acs.join(',')}`);
      return m.avisos.some((a) => /guion distinto/.test(a)) ? OK : falla('la matriz no avisó el guion distinto');
    },
  },
];

// ---------------------------------------------------------------- el arreglo rápido en los hermanos

const SESION_DEL_ARREGLO = 'lab-arreglo';
const ARREGLO_EN_DOS = ['Lab-Backend/src/Pedidos/Base.cs', 'Lab-Formularios/forms/pedido/index.tsx'];

/**
 * El grupo de los tres repos en la rama principal de su remoto, con `origin/HEAD` fijado. `sinVuelta`: un repo que no
 * declara al de historias.
 */
function declararGrupo(c, { sinVuelta = null } = {}) {
  const nombres = Object.keys(c.repos);
  for (const nombre of nombres) {
    const repo = c.repos[nombre];
    const otros = nombres.filter((n) => n !== nombre && !(nombre === sinVuelta && n === 'Lab-Historias'));
    correrGit(c, repo, ['checkout', '-q', 'main']);
    const yaml = path.join(repo, '.tycon', 'advisors.yaml');
    const antes = fs.existsSync(yaml) ? fs.readFileSync(yaml, 'utf8') : '';
    escribir(repo, '.tycon/advisors.yaml', `${antes}repo_group: [${otros.join(', ')}]\n`);
    commit(c, repo, 'chore: repo_group', T0 + 8000);
    correrGit(c, repo, ['push', '-q', 'origin', 'main'], T0 + 8000);
    correrGit(c, repo, ['remote', 'set-head', 'origin', 'main']);
  }
}

/** `adhoc set` desde `cwd` (de fábrica, el repo de historias), aprobado con el click del dueño (la ventana de las pruebas). */
function pedirArreglo(c, allowedFiles, { cwd, extra = {} } = {}) {
  const ventana = require(path.join(__dirname, 'window-passed.js')).conVentana({}, { via: 'click' });
  const r = lanzar(c, 'arreglo', ['adhoc', 'set', JSON.stringify({ reason: 'el pedido no guarda la sucursal', datos: 'sin-cambio', allowedFiles })], {
    cwd,
    extra: { ...extra, ...ventana, NODE_OPTIONS: `${cargasDe(c)} ${ventana.NODE_OPTIONS}`, CLAUDE_CODE_SESSION_ID: SESION_DEL_ARREGLO },
  });
  return { codigo: r.status, salida: sinCarpeta(c, `${r.stdout}${r.stderr}`) };
}

/** El portón de edición sobre un archivo de un repo: `{ codigo, salida }` (2 frena). */
function editar(c, abs) {
  const r = lanzar(c, 'edicion', [], {
    cwd: c.repos['Lab-Historias'],
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: SESION_DEL_ARREGLO, cwd: c.repos['Lab-Historias'], tool_name: 'Edit', tool_input: { file_path: abs, old_string: '// v1', new_string: '// v2' } }),
    extra: { CLAUDE_CODE_SESSION_ID: SESION_DEL_ARREGLO },
  });
  return { codigo: r.status, salida: sinCarpeta(c, `${r.stdout}${r.stderr}`) };
}

const CASOS_DEL_ARREGLO = [
  {
    id: 'arreglo-en-dos-hermanos', ac: 17,
    prepara: (c) => declararGrupo(c),
    corre: (c) => {
      const pedido = pedirArreglo(c, ARREGLO_EN_DOS);
      const ediciones = pedido.codigo === 0 ? ARREGLO_EN_DOS.map((rel) => {
        const [repo, ...resto] = rel.split('/');
        return editar(c, path.join(c.repos[repo], ...resto));
      }) : [];
      // una fuera de la lista, en el mismo hermano: tiene que frenar (el portón miró de verdad)
      const fuera = pedido.codigo === 0 ? editar(c, path.join(c.repos['Lab-Backend'], 'src', 'Pedidos', 'Choque.cs')) : null;
      return { pedido, ediciones, fuera };
    },
    juzga: (x) => {
      if (x.pedido.codigo !== 0) return falla(`el arreglo en los dos hermanos no abrió: ${x.pedido.salida.split('\n').slice(-2).join(' ')}`);
      if (!/la lista \(2 archivos\): Lab-Backend\/src\/Pedidos\/Base\.cs, Lab-Formularios\/forms\/pedido\/index\.tsx/.test(x.pedido.salida)) return falla('la lista no nombra los archivos con su repo');
      const frenada = x.ediciones.find((e) => e.codigo !== 0);
      if (frenada) return falla(`una edición de la lista frenó: ${frenada.salida.split('\n')[0]}`);
      return x.fuera && x.fuera.codigo === 2 && /FUERA DE LA LISTA/.test(x.fuera.salida) ? OK : falla('una edición fuera de la lista no frenó: el portón no miró');
    },
  },
  {
    id: 'arreglo-repo-fuera-del-grupo', ac: 17,
    prepara: (c) => {
      declararGrupo(c);
      const otro = repoNuevo(c, 'Lab-Otro');
      escribir(otro, 'src/a.cs', '// v1\n');
      commit(c, otro, 'base', T0);
      correrGit(c, otro, ['push', '-q', '-u', 'origin', 'main']);
      correrGit(c, otro, ['remote', 'set-head', 'origin', 'main']);
    },
    corre: (c) => pedirArreglo(c, ['Lab-Otro/src/a.cs']),
    juzga: (x) => (x.codigo !== 0 && /Lab-Otro no está en repo_group de Lab-Historias/.test(x.salida) ? OK : falla(`esperaba «no está en repo_group», dio ${x.codigo}: ${x.salida.split('\n').slice(-1)[0]}`)),
  },
  {
    id: 'arreglo-hermano-sin-vuelta', ac: 17,
    prepara: (c) => declararGrupo(c, { sinVuelta: 'Lab-Formularios' }),
    corre: (c) => pedirArreglo(c, ARREGLO_EN_DOS),
    juzga: (x) => (x.codigo !== 0 && /Lab-Formularios no declara a Lab-Historias/.test(x.salida) ? OK : falla(`esperaba «no declara a Lab-Historias», dio ${x.codigo}: ${x.salida.split('\n').slice(-1)[0]}`)),
  },
];
CASOS.push(...CASOS_DEL_ARREGLO);

// ---------------------------------------------------------------- el arreglo chico que cambia datos

const RAMA_DEL_CHICO = 'wt/sucursal';
const COMPLETA_DATOS = 'UPDATE Pedidos SET Sucursal = 1 WHERE Sucursal IS NULL;\n';

/** El click de una persona en el cuadro del modo, anotado como lo anota el gancho, y el registro que deja en la rama. */
function elegirModo(c, repo, nombre) {
  const deLib = (f) => require(path.join(RAIZ, 'scripts', 'lib', f));
  const WMC = deLib('work-mode-choice.js');
  const ahora = (T0 + 9000) * 1000;
  // `tree`: una carpeta sin perfil del equipo da los modos de fábrica, tenga los que tenga la máquina
  const o = { live: true, ahora, presencia: null, casa: c.cuenta, tree: c.cuenta, sesion: SESION_DEL_ARREGLO, cambio: RAMA_DEL_CHICO, tanda: null, historia: null, repo };
  const { pregunta } = WMC.askFor(o);
  const evento = { hook_event_name: 'PostToolUse', tool_name: 'AskUserQuestion', session_id: SESION_DEL_ARREGLO, tool_use_id: 'toolu_lab001', tool_response: { answers: { [pregunta]: nombre } } };
  for (const r of require(path.join(RAIZ, 'scripts', 'hooks', 'owner-approval-record.js')).registrosDe(evento, { ahora: ahora - 30000 })) {
    deLib('owner-approvals.js').anotar(c.cuenta, { ...r, herramienta: { pid: 4242, inicio: 'x' } });
  }
  const r = WMC.record(o);
  if (!r.ok) throw new NoMedido(`no pude registrar el modo ${nombre}: ${r.motivo}`);
}

/**
 * El paquete de revisores del producto, con un detector de permisos en `.sql`: sin uno que mire esa tecnología, el
 * control de datos frena antes que el de riesgo y pide el click de una persona.
 */
function paqueteDeSql(c) {
  const dir = path.join(c.dir, 'paquetes');
  escribir(dir, 'lab-sql/agents/lab-sql-reviewer.md', '---\nname: lab-sql-reviewer\n---\n# lab-sql-reviewer\n');
  escribir(dir, 'lab-sql/pack.json', JSON.stringify({
    name: 'lab-sql', description: 'mira los permisos en los .sql del laboratorio',
    reviewers: [{ agent: 'lab-sql-reviewer', group: 'condicional', when: { files: '\\.sql$' }, surface: { paths: ['**/*.sql'] }, depth: 'lean', prefixes: ['LSQ'] }],
    shortPathSignals: [{ id: 'permisos-sql', strength: 'strong', pattern: '\\b(GRANT|DENY|REVOKE)\\b', files: ['**/*.sql'], says: 'cambia un permiso de la base' }],
  }));
  return dir;
}

/** El juez de `arregloConSql`: mira que el camino corto lleve el modo elegido, y qué pide el freno al guardar. */
function juzgarElSql({ archivo, modo, pide }, { pedido, prueba, guardar }) {
  if (pedido.codigo !== 0) return falla(`el camino corto no abrió: ${pedido.salida.split('\n').slice(-2).join(' ')}`);
  if (prueba.codigo !== 0) return falla(`la corrida de pruebas no quedó anotada: ${prueba.salida.split('\n').slice(-2).join(' ')}`);
  const pasos = (pedido.salida.match(/"id": "small-change"[^[]*"pasos": \[([^\]]*)\]/) || [])[1];
  if ((pasos !== undefined) !== Boolean(modo)) return falla(modo ? `el camino corto no lleva «${modo}»` : 'el camino corto lleva un modo que nadie eligió');
  if (/reviewers|adversarial-pass/.test(pasos || '')) return falla(`«${modo}» trae los revisores o el pase: el caso no mide lo que pide la regla`);
  const salio = `y salió ${guardar.codigo}: ${guardar.dijo.split('\n')[0]}`;
  // el rastro del commit nombra el camino corto: el freno lo vio, y pasar no es no haber mirado
  if (!pide) return guardar.codigo === 0 && /este commit es del camino rápido/.test(guardar.dijo) ? OK : falla(`esperaba que guarde sin pedir nada, ${salio}`);
  if (guardar.codigo !== 2 || !/faltan los revisores y el pase/.test(guardar.dijo)) return falla(`esperaba que pida los revisores y el pase, ${salio}`);
  return guardar.dijo.includes(`Los pide la regla «Base de datos», por Lab-Backend/${archivo}.`) ? OK : falla(`esperaba que nombre la regla y el archivo, ${salio}`);
}

/**
 * Un camino corto entero en el backend, con un `.sql` que cambia datos: se abre, se escribe el archivo, se prueba y se
 * intenta commitear. `modo`: el que eligió la persona, o null sin registro. `pide`: si guardar pide revisores y pase.
 */
const arregloConSql = (id, { archivo, modo = null, pide }) => ({
  id, ac: 26,
  prepara: (c) => {
    const repo = c.repos['Lab-Backend'];
    correrGit(c, repo, ['remote', 'set-head', 'origin', 'main']);
    correrGit(c, repo, ['checkout', '-q', '-b', RAMA_DEL_CHICO]);
    if (modo) elegirModo(c, repo, modo);
    return { repo };
  },
  corre: (c, { repo }) => {
    // la casa del caso no tiene el arnés instalado: se le dice cuál se mide y con qué paquetes
    const deLaSesion = { CLAUDE_CODE_SESSION_ID: SESION_DEL_ARREGLO,
      TYCON_GUIDES_DIR: c.harness, TYCON_PACKS_DIR: paqueteDeSql(c), TYCON_PACKS_DEFAULT: 'all' };
    const pedido = pedirArreglo(c, [archivo], { cwd: repo, extra: deLaSesion });
    escribir(repo, archivo, COMPLETA_DATOS);
    correrGit(c, repo, ['add', '--', archivo]);
    const prueba = lanzar(c, 'arreglo', ['adhoc', 'test', '--', process.execPath, '-e', 'console.log("ℹ tests 1\\nℹ pass 1")'], { cwd: repo, extra: deLaSesion });
    const guardar = lanzar(c, 'freno', [], {
      cwd: repo, extra: deLaSesion,
      input: JSON.stringify({ session_id: SESION_DEL_ARREGLO, cwd: repo, tool_name: 'Bash', tool_input: { command: 'git commit -m "fix(pedidos): completar la sucursal de los pedidos viejos"' } }),
    });
    const salida = (r) => sinCarpeta(c, `${r.stdout}${r.stderr}`);
    // el archivo, desde el nombre de su repo y con `/`: en Windows git da la misma carpeta con otro nombre que el del caso
    const dijo = salida(guardar).split('\\').join('/').replace(/, por .*\/(?=Lab-Backend\/)/, ', por ');
    return { pedido, prueba: { codigo: prueba.status, salida: salida(prueba) }, guardar: { codigo: guardar.status, dijo } };
  },
  juzga: (x) => juzgarElSql({ archivo, modo, pide }, x),
});

const MIGRACION = 'database/migrations/0042-sucursal.sql';
/**
 * Van aparte de `CASOS`: cada uno dice con qué modo corre, y la segunda pasada les pondría otro. Los corre `solo`, por su
 * id. Lo que se espera es lo que pide el camino corto sin modo: una migración pide los revisores y el pase; un `.sql`
 * suelto, que nada instala ni despliega, no pide nada.
 */
const CASOS_CON_SU_MODO = [
  arregloConSql('migracion-sin-modo', { archivo: MIGRACION, pide: true }),
  arregloConSql('migracion-en-cambio-chico', { archivo: MIGRACION, modo: 'Cambio chico', pide: true }),
  arregloConSql('sql-suelto-en-cambio-chico', { archivo: 'sql/completar-sucursal.sql', modo: 'Cambio chico', pide: false }),
];

// ---------------------------------------------------------------- correr

function conCarpeta(tmp, prefijo, fn) {
  const padre = tmp || os.tmpdir();
  fs.mkdirSync(padre, { recursive: true });
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(padre, prefijo)));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/**
 * El registro del modo de trabajo «Funcionalidad nueva» de fábrica en cada repo del caso, en su rama, como lo deja la
 * entrada sin persona presente (la segunda pasada): con él, cada caso tiene que dar lo mismo que sin él.
 */
function conModoDeFabrica(c) {
  const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
  for (const repo of Object.values(c.repos)) {
    const r = WMC.record({ live: true, repo, casa: c.home, sesion: 'lab', presencia: { causa: 'proceso' } });
    if (!r.ok) throw new NoMedido(`no pude escribir el registro del modo en ${path.basename(repo)}: ${r.motivo}`);
  }
}

function correrCaso(caso, c, { conModo = false, fase = 'antes' } = {}) {
  const res = { id: caso.id, ac: caso.ac, estado: 'no-medido', motivo: '', llamadas: [], detalle: {} };
  try {
    fijarFase(c, fase);
    const x = caso.prepara(c);
    if (conModo) conModoDeFabrica(c);
    const salida = caso.corre(c, x);
    res.detalle = salida;
    const j = caso.juzga(salida);
    res.estado = j.ok ? 'ok' : 'falla';
    res.motivo = j.motivo || '';
  } catch (e) {
    res.estado = 'no-medido';
    res.motivo = sinCarpeta(c, e.message);
  }
  let llamadas;
  try { llamadas = fs.readFileSync(c.llamadas, 'utf8'); } catch (e) {
    return { ...res, estado: 'no-medido', motivo: `no pude leer las marcas de llamadas: ${e.code}` };
  }
  let deGit = [];
  if (c.notasDeGit) {
    try { deGit = llamadasDeGit(c.notasDeGit); } catch (e) { return { ...res, estado: 'no-medido', motivo: e.message }; }
  }
  res.llamadas = [...llamadas.split('\n').filter(Boolean), ...deGit].map((l) => sinCarpeta(c, l));
  if (res.llamadas.length) {
    res.estado = 'no-medido';
    res.motivo = `llamó afuera: ${res.llamadas[0]}`;
  }
  return res;
}

/**
 * Corre los casos contra una versión del arnés. `solo`: los ids, también los de `CASOS_CON_SU_MODO`; `casos`: otra lista;
 * `topeMs`: el tope de cada comando; `conModo`: cada caso con el registro de «Funcionalidad nueva» de fábrica en sus repos
 * (la segunda pasada); `fase`: antes de la fecha de los modos, en los días de aviso o ya cumplida (`fijarFase`).
 * `gitAnota`: git anota sus llamadas y el caso las lee; siempre en Windows, y en los otros sistemas sólo si una prueba lo
 * pide.
 */
function correrCasos({ harness = RAIZ, solo, casos = CASOS, tmp, topeMs = TOPE_MS, conModo = false, fase = 'antes', gitAnota = false } = {}) {
  const lista = solo ? [...casos, ...CASOS_CON_SU_MODO].filter((k) => solo.includes(k.id)) : casos;
  return conCarpeta(tmp, 'lab-producto-', (raiz) => {
    let base;
    try {
      base = laBase();
    } catch (e) {
      const motivo = `no pude armar el laboratorio: ${sanear(e.message, carpetasDe(raiz, harness))}`;
      return { resultados: lista.map((k) => ({ id: k.id, ac: k.ac, estado: 'no-medido', motivo, llamadas: [], detalle: {} })) };
    }
    const resultados = lista.map((caso, i) => {
      const dir = path.join(raiz, `caso-${i}`);
      try {
        return correrCaso(caso, copiaDeLaBase(base, dir, topeMs, harness, gitAnota), { conModo, fase });
      } catch (e) {
        return { id: caso.id, ac: caso.ac, estado: 'no-medido', motivo: sanear(e.message, [[path.dirname(base.dir), '<lab>'], ...carpetasDe(raiz, harness)]), llamadas: [], detalle: {} };
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
    return { resultados };
  });
}

/** Le pasa a `fn` una copia de la base, en una carpeta temporal que borra al volver. */
function conBase({ tmp } = {}, fn) {
  return conCarpeta(tmp, 'lab-producto-', (raiz) => {
    const c = copiaDeLaBase(laBase(), path.join(raiz, 'base'), TOPE_MS, RAIZ);
    return fn({ repos: c.repos, git: (repo, args) => correrGit(c, repo, args), entorno: () => entornoDe(c), espejo: gatesLog(c.home) });
  });
}

// ---------------------------------------------------------------- los huecos conocidos

/** La lista de lo que hoy falla y tiene dueño. Lanza si un hueco no dice su motivo o quién lo cierra. */
function leerHuecos(archivo) {
  const { gaps } = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  if (!Array.isArray(gaps)) throw new Error(`${path.basename(archivo)}: falta la lista gaps`);
  for (const h of gaps) {
    if (!h.id) throw new Error('un hueco sin id');
    if (!h.pending) throw new Error(`${h.id}: falta pending, quién lo cierra`);
    if (!h.match) throw new Error(`${h.id}: falta match, el motivo con que falla`);
    try { new RegExp(h.match); } catch (e) { throw new Error(`${h.id}: match no es una expresión: ${e.message}`); }
  }
  return gaps;
}

/**
 * pasa: anda y no está en la lista · conocido: falla por el motivo declarado · rojo: falla por otro motivo o sin estar en la
 * lista · sobra: está en la lista y ya anda, o no tiene caso · no-medido: nunca es conocido.
 */
function juzgarHuecos(resultados, huecos) {
  const porId = new Map(huecos.map((h) => [h.id, h]));
  const salida = resultados.map((r) => {
    const h = porId.get(r.id);
    if (r.estado === 'no-medido') return { id: r.id, veredicto: 'no-medido', mensaje: r.motivo };
    if (r.estado === 'ok') {
      return h
        ? { id: r.id, veredicto: 'sobra', mensaje: `${r.id} ya anda: sacalo de product-lab-known-gaps.json en este mismo pedido (lo cerraba: ${h.pending})` }
        : { id: r.id, veredicto: 'pasa', mensaje: '' };
    }
    if (!h) return { id: r.id, veredicto: 'rojo', mensaje: r.motivo };
    if (new RegExp(h.match).test(r.motivo)) return { id: r.id, veredicto: 'conocido', mensaje: `${r.motivo} (lo cierra: ${h.pending})` };
    return { id: r.id, veredicto: 'rojo', mensaje: `falla por otro motivo que el declarado: ${r.motivo}` };
  });
  const corridos = new Set(resultados.map((r) => r.id));
  for (const h of huecos) if (!corridos.has(h.id)) salida.push({ id: h.id, veredicto: 'sobra', mensaje: `${h.id} no tiene caso: sacalo de product-lab-known-gaps.json` });
  return salida;
}

module.exports = { CASOS, TOPE_MS, fechasDeLaFase, gitQueAnota, llamadasDeGit, rutasDeComandos, correrCasos, conBase, leerHuecos, juzgarHuecos };

// ---------------------------------------------------------------- línea de comandos

if (require.main === module) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--harness');
  if (i >= 0 && (!argv[i + 1] || argv[i + 1].startsWith('--'))) {
    process.stderr.write('product-lab: --harness necesita la carpeta de una versión del arnés\n');
    process.exit(2);
  }
  const harness = path.resolve(i >= 0 ? argv[i + 1] : RAIZ);
  const { resultados } = correrCasos({ harness });
  // --with-mode: la segunda pasada, con la fecha cumplida y el registro de «Funcionalidad nueva» de fábrica: cada caso igual
  const conModo = argv.includes('--with-mode') ? correrCasos({ harness, conModo: true, fase: 'salida' }).resultados : null;
  if (argv.includes('--json')) process.stdout.write(`${JSON.stringify({ casos: resultados, ...(conModo ? { conModo } : {}) }, null, 1)}\n`);
  else for (const r of resultados) process.stdout.write(`${r.estado.padEnd(9)} ${r.id}${r.motivo ? ` — ${r.motivo}` : ''}\n`);
  process.exitCode = !resultados.length || [...resultados, ...(conModo || [])].some((r) => r.estado === 'no-medido') ? 2 : 0;
}
