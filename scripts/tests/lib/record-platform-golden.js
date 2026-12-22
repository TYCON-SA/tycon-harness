#!/usr/bin/env node
'use strict';
// record-platform-golden.js — la foto de cómo habla hoy el arnés con Azure DevOps, para comparar contra ella después de
// cada cambio de la capa de plataforma: si la foto cambia, Azure DevOps nota el cambio.
//
// Tres partes, cada una en su archivo de scripts/tests/fixtures/platform-golden/:
//   · hard-signals-baseline.json: cuántas líneas con una señal dura de Azure DevOps (un comando o una dirección real)
//     tiene cada archivo del núcleo, fuera de integrations/, guides/integrations/ y las pruebas.
//   · <suite>.calls: las llamadas que hace cada suite que corre contra el az de mentira (scripts/tests/lib/fake-az.sh,
//     que las copia con TYCON_AZ_SNAPSHOT), sin repetir y en orden, con las rutas temporales y las fechas reemplazadas.
//   · az-commands.json: los comandos az escritos en el núcleo y en las integraciones, sin repetir.
//
// Uso:
//   node scripts/tests/lib/record-platform-golden.js record [--without-suites]   escribe las tres partes
//   node scripts/tests/lib/record-platform-golden.js compare [--without-suites]  compara contra lo grabado; sale 1 si cambió
//   node scripts/tests/lib/record-platform-golden.js compare --suite <suite>     compara sólo la foto de esa suite
//   node scripts/tests/lib/record-platform-golden.js check-calls <suite> <archivo>  compara la foto que la suite sacó
//                                                                                   mientras corría (SELF_CHECKED)
// `--without-suites` saltea la foto de las suites (tarda: corre seis suites). `--suite` compara la de una sola y nada
// más: la prueba que mira la foto tiene una por suite, así se reparten entre las partes de su archivo y ninguna corre
// las seis de un tirón.
//
// Casos: scripts/tests/platform-golden.test.js.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
// la misma ruta en cualquier forma: en Windows la llamada guardada trae `C:\\…` (JSON) y la carpeta temporal `C:\…`
const { slashPath, slashText } = require('./path-forms.js');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const DIR = path.join(ROOT, 'scripts', 'tests', 'fixtures', 'platform-golden');

// La señal dura, la misma de la medición de la story: un comando o una dirección de Azure DevOps
const DURA = /\baz\s+(boards|repos|pipelines|devops|rest)\b|dev\.azure\.com|visualstudio\.com|_apis\/|System\.(Title|State|AssignedTo|WorkItemType|Tags|TeamProject)\b|Microsoft\.VSTS|ado-config|AZURE_DEVOPS|SYSTEM_ACCESSTOKEN|\baz-pr\b/;
// Fuera del núcleo: las integraciones, sus guías, las pruebas, y la nube donde corre el sitio (dice Azure y no es ADO)
const AFUERA = [/^integrations\//, /^guides\/integrations\//, /^scripts\/tests\//, /\.test\./, /(^|\/)fixtures\//, /^scripts\/controls-bench\/cases\//,
  /^scripts\/site\/cloud\/azure\.js$/, /^scripts\/site\/deploy\/azure-container-apps\.js$/];
const TEXTO = /\.(js|cjs|mjs|sh|ps1|md|json|yml|yaml|toml|py)$/;
const LITERAL = /\baz\s+(boards|repos|pipelines|devops|rest)\b/;
// Las suites que corren guiones de verdad contra el az de mentira
const SUITES = ['open-prs.test.sh', 'assigned-items.test.js', 'work-items.test.sh', 'work-item-status.test.sh', 'work-items-type.test.sh', 'nightly-deployments.test.js'];
// Las que sacan su propia foto cada vez que corren y la comparan al final (`check-calls`): la prueba de la foto no las
// vuelve a correr. work-items.test.sh es la más larga de la lista y no se puede partir; correrla dos veces era la mitad
// del tiempo de la suite que mira las fotos.
const SELF_CHECKED = ['work-items.test.sh'];

// los archivos del núcleo que no se pudieron leer: la foto no se arma sin ellos (contarlos como 0 la achicaría en silencio)
const ilegibles = [];
function leer(f, root = ROOT) { try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch (e) { ilegibles.push(`${f} (${(e && e.code) || 'error'})`); return null; } }

const IH = () => require(path.join(ROOT, 'scripts', 'publishing', 'internal-history.js'));

// En el árbol armado de los nocturnos el núcleo es sólo lo que viaja al público; sin superposición, el árbol entero.
function nucleo(root = ROOT) {
  const out = execFileSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return IH().travelling(root, out.split('\0').filter((f) => f && TEXTO.test(f) && !AFUERA.some((rx) => rx.test(f))), 'el núcleo');
}

/** Por archivo, cuántas líneas distintas tienen una señal dura. */
function senales() {
  const archivos = {};
  for (const f of nucleo()) {
    const t = leer(f); if (t === null) continue;
    const n = new Set(t.split('\n').filter((l) => DURA.test(l)).map((l) => l.trim())).size;
    if (n) archivos[f] = n;
  }
  const lineas = Object.values(archivos).reduce((a, b) => a + b, 0);
  return { archivos: Object.keys(archivos).length, lineas, porArchivo: archivos };
}

/**
 * Los archivos de las integraciones y de sus guías (donde se mudan los comandos de una plataforma: a su conector, o a
 * la guía de la plataforma cuando el núcleo deja de traerlos).
 */
function deIntegraciones(root = ROOT) {
  const out = execFileSync('git', ['-C', root, 'ls-files', '-z', '--others', '--cached', '--exclude-standard', 'integrations', 'guides/integrations'], { encoding: 'utf8' });
  // el manifiesto y los avisos declaran comandos de su plataforma (para los frenos, para saber cuándo avisar): son
  // listas, no llamadas
  const lista = out.split('\0').filter((f) => f && TEXTO.test(f) && !/(^|\/)(integration|notices)\.json$/.test(f));
  // sin integraciones no hay nada que contar; con integraciones y ninguna que viaje, la foto no las miró: rojo
  return lista.length ? IH().travelling(root, lista, 'las integraciones') : [];
}

/**
 * Por archivo, los comandos az escritos (la línea, sin espacios a los lados), sin repetir: los del núcleo y los de las
 * integraciones, así un comando que se muda a su conector sigue en la foto.
 */
function literales({ root = ROOT } = {}) {
  const porArchivo = {};
  for (const f of [...nucleo(root), ...deIntegraciones(root)]) {
    const t = leer(f, root); if (t === null) continue;
    const ls = [...new Set(t.split('\n').filter((l) => LITERAL.test(l)).map((l) => l.trim()))].sort();
    if (ls.length) porArchivo[f] = ls;
  }
  return porArchivo;
}

/**
 * De la foto grabada, los archivos que viajan: en el árbol armado, un archivo donde el privado tiene su propia versión
 * no trae la del público, y sus comandos no se pueden comparar ahí (los compara la CI del público).
 */
function grabadosQueViajan(porArchivo, root = ROOT) {
  const viaja = IH().travels(root);
  return Object.fromEntries(Object.entries(porArchivo).filter(([f]) => viaja(f)));
}

/**
 * Los cambios entre la foto grabada y los comandos de hoy, como conjunto y sin el archivo: mudar un guion a su conector
 * no cambia lo que pide. Falta lo grabado en un archivo que viaja y hoy no está; es nuevo lo que no está en ningún lado
 * de la foto: en el árbol armado, un renglón mudado tal cual desde un archivo del que el privado tiene su versión (o que
 * el público borró) ya estaba grabado, aunque su archivo de antes no viaje.
 */
function compararComandos(grabada, ahora, root = ROOT) {
  const antes = new Set(Object.values(grabadosQueViajan(grabada, root)).flat());
  const conocidos = new Set(Object.values(grabada).flat());
  const hoy = new Set(Object.values(ahora).flat());
  return [
    ...[...antes].filter((x) => !hoy.has(x)).map((x) => `un comando az que ya no está: ${x}`),
    ...[...hoy].filter((x) => !conocidos.has(x)).map((x) => `un comando az nuevo: ${x}`),
  ];
}

// las rutas temporales y las fechas cambian en cada corrida: se reemplazan para que la foto sea la misma
const TMP = new RegExp(`(${[slashPath(os.tmpdir()), '/tmp', '/private/var', '/var/folders'].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})[^"\\s]*`, 'g');
function normalizar(linea) {
  return slashText(linea).replace(TMP, '<tmp>').replace(/\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?/g, '<fecha>');
}

/** Las llamadas de una suite, normalizadas, sin repetir y en orden; o el motivo si la suite no corrió bien. */
function llamadasDe(suite) {
  const foto = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'foto-az-')), 'calls');
  fs.writeFileSync(foto, '');
  const file = path.join(ROOT, 'scripts', 'tests', suite);
  const cmd = suite.endsWith('.sh') ? ['bash', [file]] : [process.execPath, ['--test', file]];
  return new Promise((resolve) => {
    // el árbol del equipo, el del repo: sin nombrarlo, corrida desde una copia leería el arnés instalado de la máquina
    // (T-943) y la foto dependería del perfil de quien la saca
    const hijo = spawn(cmd[0], cmd[1], { cwd: ROOT, env: { ...process.env, TYCON_AZ_SNAPSHOT: foto, TYCON_TREE: process.env.TYCON_TREE || ROOT }, stdio: 'ignore' });
    hijo.on('error', (e) => resolve({ error: `la suite ${suite} no arrancó (${e.message})` }));
    hijo.on('close', (status) => {
      if (status !== 0) return resolve({ error: `la suite ${suite} salió ${status}: la foto de una suite roja no sirve de vara` });
      const lineas = [...new Set(fs.readFileSync(foto, 'utf8').split('\n').filter(Boolean).map(normalizar))].sort();
      // una suite que no llamó a az no saca foto: el az de mentira no se usó, o la variable no le llegó
      if (!lineas.length) return resolve({ error: `la suite ${suite} no hizo ninguna llamada a az: la foto vacía no sirve de vara` });
      return resolve({ lineas });
    });
  });
}

// Las seis suites corren de a tres: una detrás de otra sumaban unos 160 s (la de pedidos sola, 80) y la suite que compara
// la foto pasaba su tope cuando corría acompañada. Cada una escribe su foto en su propio archivo.
const A_LA_VEZ = Math.max(1, Math.min(3, os.cpus().length - 2));
async function llamadasDeTodas(suites) {
  const out = new Map();
  const cola = [...suites];
  await Promise.all(Array.from({ length: Math.min(A_LA_VEZ, cola.length) }, async () => {
    while (cola.length) {
      const suite = cola.shift();
      out.set(suite, await llamadasDe(suite));
    }
  }));
  return out;
}

const fotoDe = (suite) => `${suite.replace(/\.test\.(js|sh)$/, '')}.calls`;

/** Lo que cambió entre la foto grabada de una suite y la de hoy (`r`, lo que devuelve llamadasDe). */
function compararSuite(suite, r) {
  if (r.error) return [r.error];
  const a = new Set(fs.readFileSync(path.join(DIR, fotoDe(suite)), 'utf8').split('\n').filter(Boolean));
  const b = new Set(r.lineas);
  return [...[...a].filter((x) => !b.has(x)).map((x) => `${suite}: ya no llama ${x}`), ...[...b].filter((x) => !a.has(x)).map((x) => `${suite}: llama algo nuevo ${x}`)];
}

function leerJson(f) { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); }
function escribir(f, contenido) { fs.writeFileSync(path.join(DIR, f), contenido); }

async function main(argv) {
  const [modo, ...resto] = argv;
  const sinSuites = resto.includes('--without-suites');
  const iSuite = resto.indexOf('--suite');
  const unaSuite = iSuite === -1 ? null : resto[iSuite + 1];
  const uso = 'uso: record-platform-golden.js record|compare [--without-suites] · compare --suite <suite> · check-calls <suite> <archivo>\n';
  if (modo === 'check-calls') {
    // la suite que saca su propia foto mientras corre (SELF_CHECKED) la compara al final: así nadie la vuelve a correr
    const [suite, archivo] = resto;
    if (!SELF_CHECKED.includes(suite) || !archivo) { process.stderr.write(`check-calls va con una de: ${SELF_CHECKED.join(', ')} y el archivo de su foto\n${uso}`); return 2; }
    let crudo;
    try { crudo = fs.readFileSync(archivo, 'utf8'); } catch (e) { process.stdout.write(`✗ no pude leer la foto de ${suite} (${e.code || e.message})\n`); return 1; }
    const lineas = [...new Set(crudo.split('\n').filter(Boolean).map(normalizar))].sort();
    const problemas = lineas.length ? compararSuite(suite, { lineas }) : [`la suite ${suite} no hizo ninguna llamada a az: la foto vacía no sirve de vara`];
    for (const p of problemas) process.stdout.write(`✗ ${p}\n`);
    if (!problemas.length) process.stdout.write(`✓ la foto de llamadas a Azure DevOps de ${suite} no cambió\n`);
    return problemas.length ? 1 : 0;
  }
  if (!['record', 'compare'].includes(modo)) { process.stderr.write(uso); return 2; }
  if (iSuite !== -1 && (modo !== 'compare' || sinSuites || !SUITES.includes(unaSuite))) {
    process.stderr.write(`--suite va sólo con compare, sin --without-suites, y con una de: ${SUITES.join(', ')}\n${uso}`);
    return 2;
  }
  if (unaSuite) {
    const problemas = compararSuite(unaSuite, (await llamadasDeTodas([unaSuite])).get(unaSuite));
    for (const p of problemas) process.stdout.write(`✗ ${p}\n`);
    if (!problemas.length) process.stdout.write(`✓ la foto de llamadas a Azure DevOps de ${unaSuite} no cambió\n`);
    return problemas.length ? 1 : 0;
  }
  // en el árbol armado la foto saldría de lo que viaja más lo que el privado tiene igual: se graba en el público solo
  if (modo === 'record' && IH().broughtByOverlay(ROOT)) { process.stderr.write('✗ esto es el árbol armado de los nocturnos: la foto se graba en el público solo\n'); return 1; }
  fs.mkdirSync(DIR, { recursive: true });
  const problemas = [];
  const s = senales(); const l = literales();
  for (const f of ilegibles) problemas.push(`no pude leer ${f}: la foto no se arma sin él`);
  if (modo === 'record' && ilegibles.length) { for (const p of problemas) process.stdout.write(`✗ ${p}\n`); return 1; }
  if (modo === 'record') {
    escribir('hard-signals-baseline.json', `${JSON.stringify(s, null, 2)}\n`);
    escribir('az-commands.json', `${JSON.stringify(l, null, 2)}\n`);
  } else {
    problemas.push(...compararComandos(leerJson('az-commands.json'), l));
  }
  if (!sinSuites) {
    const fotos = await llamadasDeTodas(SUITES);
    for (const suite of SUITES) {
      const r = fotos.get(suite);
      if (modo === 'record') {
        if (r.error) problemas.push(r.error);
        else escribir(fotoDe(suite), `${r.lineas.join('\n')}\n`);
      } else problemas.push(...compararSuite(suite, r));
    }
  }
  if (modo === 'record') process.stdout.write(`foto grabada en ${path.relative(ROOT, DIR)}: ${s.archivos} archivos del núcleo con ${s.lineas} líneas duras, ${Object.keys(l).length} con comandos az${sinSuites ? '' : `, ${SUITES.length} suites`}\n`);
  for (const p of problemas) process.stdout.write(`✗ ${p}\n`);
  if (modo === 'compare' && !problemas.length) process.stdout.write('✓ la foto de llamadas a Azure DevOps no cambió\n');
  return problemas.length ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then((codigo) => { process.exitCode = codigo; });
module.exports = { senales, literales, nucleo, deIntegraciones, grabadosQueViajan, compararComandos, normalizar, DURA, AFUERA, SUITES, SELF_CHECKED };
