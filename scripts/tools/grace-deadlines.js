#!/usr/bin/env node
'use strict';
/**
 * grace-deadlines.js — los plazos de gracia del núcleo, y qué rompe cuando vencen.
 *
 * Una regla nueva a veces entra avisando y empieza a frenar en una fecha fija (`const NOMBRE_FROM = 'AAAA-MM-DD'`).
 * Si una prueba de esa regla usa la fecha del día en vez de fijarla, ese día main da rojo sin que nadie haya tocado
 * nada. Esta herramienta encuentra esos plazos y, para los que vencen
 * pronto, corre las suites que los alcanzan con el reloj en el día siguiente al corte. Lo que da rojo así, y pasa el mismo
 * día con ese corte corrido lejos, es lo que va a romper: el reloj no adelanta las fechas de los archivos ni las de git,
 * y un umbral de días del propio arnés rompe igual, sin ser del plazo. Lo que ya daba rojo de noche no se mira. Para
 * correr los cortes, la herramienta edita la constante en el árbol que mide y la repone al terminar.
 *
 *   node scripts/tools/grace-deadlines.js list [--root <arnés>]
 *       los plazos: constante, fecha, archivo y la regla (el comentario de arriba).
 *   node scripts/tools/grace-deadlines.js check [--root <arnés>] [--days 7] [--today AAAA-MM-DD] [--into <reporte>] [--jobs 4]
 *       los que vencen en los próximos días (sin contar el de hoy: el de hoy lo miden las suites de la noche con el reloj de
 *       verdad): corre sus suites con el reloj adelantado y dice qué rompe. Con --into,
 *       lo anota en el reporte de las suites nocturnas (`ultimo-suites.json`), que el aviso del arranque ya cobra: una
 *       entrada `plazo:<constante>` en `failures`, con su motivo (y `plazo:sin-medir`, como no medida, lo que el reloj
 *       corrido rompe solo). Sale 1 si algo rompe, 2 si no pudo medir.
 *
 * Qué es un plazo: una constante del núcleo (fuera de pruebas, datos de prueba y librerías copiadas) con una fecha
 * fija, salvo versiones de API (`*VERSION*`, `API`). La que sólo se anuncia (`MODES_PLANNED_PRODUCTS`) sale en `list` y
 * `check` no la mide. Qué suites lo alcanzan: las de scripts/tests/suites.json que nombran su archivo, o un archivo del
 * núcleo que lo nombra (un nivel: el portón llega a las pruebas por el pre-commit).
 *
 * El reloj adelantado: Node, con un `--require` en NODE_OPTIONS (lo heredan los procesos de Node que lance la suite), y
 * el `date` del shell, con uno de mentira primero en el PATH. Git y los demás programas siguen con la fecha real.
 *
 * Cada suite corre con una casa vacía, su carpeta temporal y una cuenta de prueba suya, como en los corredores. El reloj
 * adelantado trae además la cuenta de prueba a todo proceso que lo carga: con otra fecha, ninguno lee ni escribe el estado
 * de quien mide, donde lo que tiene vencimiento se borraría por viejo.
 */
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { writeAtomic } = require('../setup/harness/state.js');
const { stateDir } = require('../setup/harness/tycon-home.js');
const LAB = require('../lib/lab-home.js');
const AWAY = require('../lib/owner-away.js');

const DIA_MS = 86400000;
const CONSTANTE = /^\s*const ([A-Z][A-Z0-9_]*)\s*=\s*'(\d{4}-\d{2}-\d{2})(?:T[0-9:.]+Z)?';/;
const NO_ES_PLAZO = /VERSION|^API$|FIJO/;
// una fecha que sólo se anuncia: cambia el texto del aviso y no prende ni frena nada. `list` la muestra y `check` no corre
// pruebas por ella. Va con su nombre entero: la que prende los productos (MODES_FROM_PRODUCTS) sí se mide
const SOLO_ANUNCIADA = 'MODES_PLANNED_PRODUCTS';
const TOPE_SUITE_MS = 10 * 60 * 1000;
// el cambio de casa de las pruebas: la cuenta que lee el código es la de prueba
const CAMBIO_DE_CASA = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'account-home-stub.js');
const LEJOS = `9999-12-31`; // con acentos graves: entre comillas, CONSTANTE la tomaría por un corte corrido sin reponer

const esPrueba = (f) => /(^|\/)tests?\//.test(f) || /\.test\.(js|sh)$/.test(f) || /(^|\/)fixtures\//.test(f);
const esCodigo = (f) => (/\.(js|mjs|cjs|sh)$/.test(f) || /(^|\/)\.githooks\//.test(f)) && !/(^|\/)vendor\//.test(f) && !esPrueba(f);

function archivosDelNucleo(root) {
  return execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20, windowsHide: true }).split('\n').filter(Boolean).filter(esCodigo);
}

/** La regla: el comentario que está justo arriba de la constante, en una línea. */
function reglaDe(lineas, i) {
  const partes = [];
  for (let j = i - 1; j >= 0 && /^\s*(\/\/|\*|\/\*)/.test(lineas[j]); j--) partes.unshift(lineas[j].replace(/^\s*(\/\/+|\/\*+|\*+\/?)\s?/, '').trim());
  const texto = partes.join(' ').replace(/\s+/g, ' ').trim();
  return texto.length > 200 ? `${texto.slice(0, 199)}…` : texto;
}

/** Los plazos del núcleo: `[{ nombre, fecha, archivo, linea, regla }]`. */
function plazos(root) {
  const out = [];
  for (const f of archivosDelNucleo(root)) {
    if (!/\.(js|mjs|cjs)$/.test(f)) continue;
    let texto;
    try { texto = fs.readFileSync(path.join(root, f), 'utf8'); } catch (_) { continue; }
    if (!texto.includes("= '20")) continue;
    const lineas = texto.split('\n');
    lineas.forEach((l, i) => {
      const m = CONSTANTE.exec(l);
      if (m && !NO_ES_PLAZO.test(m[1])) out.push({ nombre: m[1], fecha: m[2], archivo: f, linea: i + 1, regla: reglaDe(lineas, i) });
    });
  }
  return out.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.archivo.localeCompare(b.archivo));
}

function listaDeSuites(root) {
  const s = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'tests', 'suites.json'), 'utf8'));
  return [...(s.diarias || []), ...(s.semanales || [])].filter((x) => x && x.ruta)
    .map((x) => ({ ruta: x.ruta, archivo: path.join(x.raiz === 'agent-skills' ? 'skills' : 'scripts', x.ruta) }));
}

/** Las suites que alcanzan a `archivo`: las que lo nombran, o nombran un archivo del núcleo que lo nombra. */
function suitesDe(root, archivo, suites, codigo) {
  const leer = (f) => { try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch (_) { return ''; } };
  const base = path.basename(archivo);
  const nombres = new Set([base]);
  for (const f of codigo) if (f !== archivo && leer(f).includes(base)) nombres.add(path.basename(f));
  return suites.filter((s) => { const t = leer(s.archivo); return [...nombres].some((n) => t.includes(n)); });
}

/** Una carpeta con el reloj adelantado a `destinoMs`: el --require de Node y un `date` primero en el PATH. */
function relojAdelantado(destinoMs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grace-clock-'));
  const corrimiento = destinoMs - Date.now();
  fs.writeFileSync(path.join(dir, 'clock.js'), `'use strict';
const Real = Date;
const corrimiento = ${corrimiento};
// una función y no una clase: Date() sin new devuelve el texto, como el de verdad, y "x instanceof Date" sigue valiendo
// para las fechas que arma Node (las de fs.stat, por ejemplo), porque el prototipo es el mismo
function Adelantado(...a) {
  if (!new.target) return new Real(Real.now() + corrimiento).toString();
  return a.length === 0 ? new Real(Real.now() + corrimiento) : new Real(...a);
}
Adelantado.prototype = Real.prototype;
Object.setPrototypeOf(Adelantado, Real);
Adelantado.now = () => Real.now() + corrimiento;
global.Date = Adelantado;
// La cuenta de prueba va con el reloj. El cambio de casa sólo toma una que esté en la carpeta temporal del proceso, y una
// prueba puede cambiarla o sacar la variable: se carga con la de la cuenta, y sin cuenta, con una vacía de este proceso. Va
// por su ruta real, también si es un enlace; de una que todavía no existe, la de su carpeta.
{
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const CAMBIO_DE_CASA = ${JSON.stringify(CAMBIO_DE_CASA)};
  const pedida = process.env.TYCON_TEST_ACCOUNT_HOME;
  const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
  const suya = pedida || fs.mkdtempSync(path.join(__dirname, 'cuenta-'));
  const cuenta = real(suya) || path.join(real(path.dirname(suya)) || path.dirname(suya), path.basename(suya));
  const temporal = os.tmpdir;
  delete require.cache[CAMBIO_DE_CASA];
  os.tmpdir = () => path.dirname(cuenta);
  process.env.TYCON_TEST_ACCOUNT_HOME = cuenta;
  try { require(CAMBIO_DE_CASA); } finally {
    os.tmpdir = temporal;
    if (pedida) process.env.TYCON_TEST_ACCOUNT_HOME = pedida; else delete process.env.TYCON_TEST_ACCOUNT_HOME;
  }
}
`);
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  let real = '/bin/date';
  try { real = execFileSync('sh', ['-c', 'command -v date'], { encoding: 'utf8', windowsHide: true }).trim() || real; } catch (_) { /* el de siempre */ }
  const seg = Math.round(corrimiento / 1000);
  // con -d, -r o --date propios, el date de verdad; si no, el instante corrido (GNU con -d @N, BSD con -r N)
  fs.writeFileSync(path.join(bin, 'date'), `#!/bin/sh
for a in "$@"; do case "$a" in -d|-r|--date|--date=*|--reference*) exec "${real}" "$@";; esac; done
N=$(( $("${real}" +%s) + ${seg} ))
if "${real}" -d @0 >/dev/null 2>&1; then exec "${real}" -d "@$N" "$@"; else exec "${real}" -r "$N" "$@"; fi
`, { mode: 0o755 });
  return { dir, require: path.join(dir, 'clock.js'), bin, corrimiento };
}

/**
 * El entorno de una suite con su cuenta de prueba (`suiteEnvWithOwnAccount`), donde la persona no está. La marca de
 * ausente se fecha con el reloj de la suite: vence a las 24 horas, y con la hora de verdad ya estaría vencida.
 */
function conSuCuenta(env, dir, corrimiento) {
  const out = LAB.suiteEnvWithOwnAccount(env, dir);
  const marca = path.join(stateDir(out.TYCON_TEST_ACCOUNT_HOME), AWAY.ARCHIVO);
  const m = JSON.parse(fs.readFileSync(marca, 'utf8'));
  fs.writeFileSync(marca, JSON.stringify({ ...m, setAt: new Date(Date.now() + corrimiento).toISOString() }));
  return out;
}

/** Borra una carpeta de trabajo. Si no se puede (una suite dejó algo sin permiso), lo dice y sigue: no corta la medición. */
function borrar(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { console.error(`grace-deadlines: no pude borrar ${dir} (${e.code || e.message}): queda ahí`); }
}

function correrSuite(root, suite, reloj) {
  return new Promise((resolve) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'grace-home-'));
    const casa = path.join(raiz, 'home');
    const tmp = path.join(raiz, 'tmp');
    for (const d of [casa, tmp]) fs.mkdirSync(d);
    const env = conSuCuenta({
      ...LAB.sinMarcasDeLaSesion(LAB.sinLaMaquina(process.env, casa)),
      // entre comillas y con la barra invertida escapada: sin eso Node corta la ruta en un espacio y la suite no arranca
      NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${JSON.stringify(reloj.require)}`.trim(),
      PATH: `${reloj.bin}${path.delimiter}${process.env.PATH || ''}`,
    }, tmp, reloj.corrimiento);
    delete env.TYCON_HOME;
    // lanzada desde una prueba, la suite heredaría el contexto de node:test y le contaría al de afuera, sin salir con
    // su propio código: el rojo se perdería
    delete env.NODE_TEST_CONTEXT;
    const abs = path.join(root, suite.archivo);
    const [cmd, args] = /\.js$/.test(abs) ? [process.execPath, ['--test', abs]] : ['bash', [abs]];
    const hijo = spawn(cmd, args, { cwd: path.dirname(abs), env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', windowsHide: true });
    let salida = '';
    const juntar = (c) => { salida += c; if (salida.length > 1 << 20) salida = salida.slice(-(1 << 19)); };
    hijo.stdout.on('data', juntar);
    hijo.stderr.on('data', juntar);
    const tope = setTimeout(() => { try { process.kill(-hijo.pid, 'SIGKILL'); } catch (_) { try { hijo.kill('SIGKILL'); } catch (__) { /* ya no está */ } } }, TOPE_SUITE_MS);
    hijo.on('close', (code, signal) => {
      clearTimeout(tope);
      borrar(raiz);
      resolve({ ruta: suite.ruta, ok: code === 0, code, signal, salida });
    });
  });
}

async function enTandas(items, n, f) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.max(1, n) }, async () => { while (i < items.length) { const k = i++; out[k] = await f(items[k]); } }));
  return out;
}

/**
 * Corre `f` con la fecha de cada plazo de `lista` corrida al 9999-12-31 en su archivo, y los repone al terminar (también
 * si `f` falla). Toca el árbol que se mide: la noche lo hace sobre su copia de trabajo, y a mano conviene hacerlo en una
 * copia propia.
 */
async function conCortesCorridos(root, lista, f) {
  reponerPendiente(root);
  const originales = {};
  for (const p of lista) {
    const abs = path.join(root, p.archivo);
    if (!(abs in originales)) originales[abs] = fs.readFileSync(abs, 'utf8');
  }
  // Los originales quedan primero en un diario fuera del árbol: si al proceso lo matan a mitad (el tope de la noche, un
  // Ctrl-C), la corrida siguiente los repone antes de medir, en vez de tomar el corte corrido por el de verdad
  const diario = diarioDe(root);
  writeAtomic(diario, JSON.stringify(originales));
  const reponer = () => {
    for (const [abs, texto] of Object.entries(originales)) fs.writeFileSync(abs, texto);
    fs.rmSync(diario, { force: true });
  };
  const alCorte = (senal) => { try { reponer(); } finally { process.exit(senal === 'SIGINT' ? 130 : 143); } };
  const senales = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const sg of senales) process.once(sg, alCorte);
  try {
    for (const p of lista) {
      const abs = path.join(root, p.archivo);
      const lineas = fs.readFileSync(abs, 'utf8').split('\n');
      const i = p.linea - 1;
      if (!CONSTANTE.test(lineas[i] || '')) throw new Error(`${p.archivo}:${p.linea} ya no es la constante ${p.nombre}`);
      lineas[i] = lineas[i].replace(/'\d{4}-\d{2}-\d{2}(?:T[0-9:.]+Z)?'/, `'${LEJOS}'`);
      fs.writeFileSync(abs, lineas.join('\n'));
    }
    return await f();
  } finally {
    for (const sg of senales) process.removeListener(sg, alCorte);
    reponer();
  }
}

/** El diario de los originales: en la carpeta de git del árbol (no se commitea), o en la temporal si no es un repo. */
function diarioDe(root) {
  try {
    const g = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
    if (g) return path.join(g, 'grace-deadlines-restore.json');
  } catch (_) { /* no es un repo */ }
  return path.join(os.tmpdir(), `grace-deadlines-restore-${crypto.createHash('sha1').update(path.resolve(root)).digest('hex').slice(0, 12)}.json`);
}

/** Si una corrida anterior murió con cortes corridos, los repone. Devuelve los archivos repuestos. */
function reponerPendiente(root) {
  const diario = diarioDe(root);
  if (!fs.existsSync(diario)) return [];
  const originales = JSON.parse(fs.readFileSync(diario, 'utf8'));
  for (const [abs, texto] of Object.entries(originales)) fs.writeFileSync(abs, texto);
  fs.rmSync(diario, { force: true });
  return Object.keys(originales);
}

/** Las constantes del núcleo con el corte corrido lejos: lo que deja una corrida que murió sin su diario. */
function cortesSinReponer(root) {
  const out = [];
  for (const f of archivosDelNucleo(root)) {
    if (!/\.(js|mjs|cjs)$/.test(f)) continue;
    let texto;
    try { texto = fs.readFileSync(path.join(root, f), 'utf8'); } catch (_) { continue; }
    if (!texto.includes(`'${LEJOS}'`)) continue;
    texto.split('\n').forEach((l, i) => { const m = CONSTANTE.exec(l); if (m && m[2] === LEJOS) out.push(`${f}:${i + 1} (${m[1]})`); });
  }
  return out;
}

/** El día `AAAA-MM-DD` más `dias`. */
const masDias = (dia, dias) => new Date(Date.parse(`${dia}T00:00:00Z`) + dias * DIA_MS).toISOString().slice(0, 10);

/**
 * Los plazos que vencen entre `hoy` y `hoy + dias`, y qué rompe cada uno: `{ hoy, hasta, reloj, plazos: [{ ...plazo,
 * suites: n, rompen: [ruta] }] }`. Primero una pasada, con el reloj en el día siguiente al último corte de la ventana:
 * una regla que frena desde una fecha sigue frenando después, así que lo que rompe el primer corte también rompe ahí.
 * Después, las rojas otra vez con los cortes corridos lejos (conCortesCorridos): las que pasan son de algún plazo.
 * `yaRojas`: las suites que ya daban rojo (no son del plazo). Además de `plazos`, devuelve `combinadas` (rompen con los
 * cortes juntos y con ninguno solo: van como rojas) y `sinMedir` (rojas aunque los cortes se corran lejos: el reloj
 * corrido las rompe solo, y no se puede decir si un plazo también; no medidas, nunca verdes).
 */
async function revisar({ root, hoy, dias = 7, jobs = 4, yaRojas = [] }) {
  reponerPendiente(root);
  const sueltos = cortesSinReponer(root);
  if (sueltos.length) throw new Error(`hay cortes corridos a ${LEJOS} sin reponer y sin diario: ${sueltos.join(', ')}`);
  const hasta = masDias(hoy, dias);
  // el de hoy no cuenta: esa regla ya rige, y las suites de la noche la miden con el reloj de verdad
  const proximos = plazos(root).filter((p) => p.nombre !== SOLO_ANUNCIADA && p.fecha > hoy && p.fecha <= hasta);
  if (!proximos.length) return { hoy, hasta, reloj: null, plazos: [], combinadas: [], sinMedir: [] };
  const ultimo = proximos.map((p) => p.fecha).sort().pop();
  const dia = masDias(ultimo, 1);
  const suites = listaDeSuites(root);
  const codigo = archivosDelNucleo(root);
  const porPlazo = proximos.map((p) => ({ ...p, alcance: suitesDe(root, p.archivo, suites, codigo) }));
  const unicas = [...new Map(porPlazo.flatMap((p) => p.alcance).map((s) => [s.ruta, s])).values()]
    .filter((s) => !yaRojas.includes(path.basename(s.ruta)) && !yaRojas.includes(s.ruta));
  const relojes = new Map();
  // nunca antes de ahora: con el reloj en el pasado, lo que la prueba crea en git o en el disco quedaría «en el futuro»
  // y el rojo sería del corrimiento, no del plazo
  const relojDel = (d) => {
    if (!relojes.has(d)) relojes.set(d, relojAdelantado(Math.max(Date.parse(`${d}T12:00:00Z`), Date.now() + 60000)));
    return relojes.get(d);
  };
  try {
    const res = await enTandas(unicas, jobs, (s) => correrSuite(root, s, relojDel(dia)));
    const rojas = unicas.filter((s) => res.some((r) => r.ruta === s.ruta && !r.ok));
    // Adelantar el reloj no adelanta las fechas de los archivos ni las de git: lo que mide «hace cuánto» también cambia,
    // y una regla del propio arnés con un umbral de días rompe igual. Por eso la roja se vuelve a correr, el mismo día,
    // con los cortes corridos lejos: si sigue roja, no es de ningún plazo. Si pasa, se busca cuál: con todos corridos
    // menos uno, la que vuelve a romper es de ése. Se prueba con todos los plazos y no sólo con los que la alcanzan: el
    // alcance mira un nivel, y una suite puede llegar a una regla por dos.
    const sinPlazos = await conCortesCorridos(root, porPlazo, () => enTandas(rojas, jobs, (s) => correrSuite(root, s, relojDel(dia))));
    const delPlazo = rojas.filter((s) => sinPlazos.some((r) => r.ruta === s.ruta && r.ok));
    const sinMedir = rojas.filter((s) => !delPlazo.includes(s)).map((s) => s.ruta);
    const rompen = new Map(porPlazo.map((p) => [p, []]));
    if (delPlazo.length) {
      for (const p of porPlazo) {
        const res2 = await conCortesCorridos(root, porPlazo.filter((x) => x !== p), () => enTandas(delPlazo, jobs, (s) => correrSuite(root, s, relojDel(dia))));
        rompen.set(p, res2.filter((r) => !r.ok).map((r) => r.ruta));
      }
    }
    const atribuidas = new Set([...rompen.values()].flat());
    return {
      hoy, hasta, reloj: dia,
      plazos: porPlazo.map((p) => { const { alcance, ...q } = p; return { ...q, suites: alcance.length, rompen: rompen.get(p) }; }),
      combinadas: delPlazo.map((s) => s.ruta).filter((x) => !atribuidas.has(x)),
      sinMedir,
    };
  } finally {
    for (const r of relojes.values()) borrar(r.dir);
  }
}

/** Lo anota en el reporte de las suites nocturnas: una entrada `plazo:<constante>` por plazo que rompe, con su motivo. */
function anotar(reporte, r, problema) {
  const rep = JSON.parse(fs.readFileSync(reporte, 'utf8'));
  rep.failures = (rep.failures || []).filter((n) => !String(n).startsWith('plazo:'));
  rep.motivos = rep.motivos && typeof rep.motivos === 'object' ? rep.motivos : {};
  for (const k of Object.keys(rep.motivos)) if (k.startsWith('plazo:')) delete rep.motivos[k];
  if (Array.isArray(rep.unmeasured)) rep.unmeasured = rep.unmeasured.filter((n) => !String(n).startsWith('plazo:'));
  if (problema) {
    rep.failures.push('plazo:no-medido');
    rep.unmeasured = [...(rep.unmeasured || []), 'plazo:no-medido'];
    rep.motivos['plazo:no-medido'] = `no medida: los plazos de gracia no se pudieron medir (${problema})`;
  } else {
    for (const p of r.plazos.filter((x) => x.rompen.length)) {
      const n = `plazo:${p.nombre}`;
      rep.failures.push(n);
      rep.motivos[n] = `vence el ${p.fecha} (${p.archivo}:${p.linea}); con el reloj en el ${r.reloj} rompe(n), y con el corte corrido lejos pasa(n): ${p.rompen.join(', ')}`;
    }
    if ((r.combinadas || []).length) {
      rep.failures.push('plazo:combinacion');
      rep.motivos['plazo:combinacion'] = `con el reloj en el ${r.reloj} rompe(n) con los cortes de la semana juntos y con ninguno solo: ${r.combinadas.join(', ')}`;
    }
    if ((r.sinMedir || []).length) {
      rep.failures.push('plazo:sin-medir');
      rep.unmeasured = [...(rep.unmeasured || []), 'plazo:sin-medir'];
      rep.motivos['plazo:sin-medir'] = `no medida: con el reloj en el ${r.reloj} rompe(n) aunque los cortes se corran lejos, así que no se sabe si un plazo también: ${r.sinMedir.join(', ')}`;
    }
  }
  fs.writeFileSync(reporte, `${JSON.stringify(rep, null, 2)}\n`);
}

function argumentos(argv) {
  const a = { cmd: argv[0], root: path.resolve(__dirname, '..', '..'), days: 7, today: null, into: null, jobs: 4 };
  for (let i = 1; i < argv.length; i++) {
    const k = argv[i];
    const v = () => { const x = argv[++i]; if (x === undefined) throw new Error(`falta el valor de ${k}`); return x; };
    if (k === '--root') a.root = path.resolve(v());
    else if (k === '--days') a.days = Number(v());
    else if (k === '--today') a.today = v();
    else if (k === '--into') a.into = path.resolve(v());
    else if (k === '--jobs') a.jobs = Number(v());
    else throw new Error(`no conozco ${k}`);
  }
  if (a.today && !/^\d{4}-\d{2}-\d{2}$/.test(a.today)) throw new Error(`--today no es AAAA-MM-DD: ${a.today}`);
  if (!Number.isInteger(a.days) || a.days < 0) throw new Error('--days es un entero ≥ 0');
  if (!Number.isInteger(a.jobs) || a.jobs < 1) throw new Error('--jobs es un entero ≥ 1');
  return a;
}

async function main() {
  let a;
  try { a = argumentos(process.argv.slice(2)); } catch (e) { console.error(`grace-deadlines: ${e.message}`); return 2; }
  if (a.cmd === 'list') {
    for (const p of plazos(a.root)) console.log(`${p.fecha}  ${p.nombre}  ${p.archivo}:${p.linea}  ${p.regla}`);
    return 0;
  }
  if (a.cmd !== 'check') { console.error('grace-deadlines: uso: list | check [--days N] [--today AAAA-MM-DD] [--into reporte]'); return 2; }
  const hoy = a.today || new Date().toISOString().slice(0, 10);
  let yaRojas = [];
  if (a.into) {
    try { yaRojas = (JSON.parse(fs.readFileSync(a.into, 'utf8')).failures || []).map(String); } catch (e) { console.error(`grace-deadlines: no pude leer ${a.into}: ${e.message}`); return 2; }
  }
  // Cortada por un tope (el `timeout` de la noche, el del trabajo): lo anota como no medido antes de salir, para que la
  // foto no quede verde. Si en ese momento hay cortes corridos, su propio manejador los repone y sale después.
  const alCorte = (senal) => {
    if (a.into) { try { anotar(a.into, null, `cortada por ${senal} antes de terminar`); } catch (_) { /* no hay más que hacer */ } }
    console.error(`grace-deadlines: cortada por ${senal}: no medido`);
    if (process.listenerCount(senal) <= 1) process.exit(senal === 'SIGINT' ? 130 : 143);
  };
  for (const sg of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sg, alCorte);
  let r;
  try { r = await revisar({ root: a.root, hoy, dias: a.days, jobs: a.jobs, yaRojas }); } catch (e) {
    console.error(`grace-deadlines: no pude medir: ${e.message}`);
    if (a.into) { try { anotar(a.into, null, e.message.slice(0, 160)); } catch (_) { /* lo dice arriba */ } }
    return 2;
  }
  if (!r.plazos.length) console.log(`grace-deadlines: ningún plazo vence después del ${r.hoy} y hasta el ${r.hasta}`);
  for (const p of r.plazos) {
    console.log(p.rompen.length
      ? `🔴 ${p.nombre} vence el ${p.fecha} (${p.archivo}:${p.linea}): con el reloj en el ${r.reloj} rompe(n), y con el corte corrido lejos pasa(n): ${p.rompen.join(', ')} — ${p.regla}`
      : `✅ ${p.nombre} vence el ${p.fecha} (${p.archivo}:${p.linea}): con el reloj en el ${r.reloj}, sus ${p.suites} suite(s) no rompen`);
  }
  if (r.combinadas.length) console.log(`🔴 con el reloj en el ${r.reloj} rompe(n) con los cortes juntos y con ninguno solo: ${r.combinadas.join(', ')}`);
  if (r.sinMedir.length) console.log(`🟡 no medida(s): con el reloj en el ${r.reloj} rompe(n) aunque los cortes se corran lejos, así que no se sabe si un plazo también: ${r.sinMedir.join(', ')}`);
  if (a.into) anotar(a.into, r, null);
  return r.plazos.some((p) => p.rompen.length) || r.combinadas.length ? 1 : 0;
}

module.exports = { plazos, suitesDe, listaDeSuites, revisar, anotar, masDias, relojAdelantado, conCortesCorridos, reponerPendiente, cortesSinReponer };

if (require.main === module) main().then((c) => process.exit(c), (e) => { console.error(`grace-deadlines: ${e && e.stack || e}`); process.exit(2); });
