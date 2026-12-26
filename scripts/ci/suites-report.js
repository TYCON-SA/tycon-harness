#!/usr/bin/env node
/**
 * suites-report.js — arma `ultimo-suites.json`, el reporte del nocturno de suites, con el MOTIVO de
 * cada suite roja y no sólo su nombre. Sólo lo llaman los pipelines del arnés.
 *
 * Con sólo el nombre («1 en rojo — pipeline-debt.test.js») hay que volver a correr la suite a mano para saber por
 * qué falló (¿una deuda vencida por fecha, no un defecto?), y tampoco se puede saber si la roja de hoy es la misma
 * causa que la de ayer.
 *
 * El reporte viaja por git a todas las máquinas del equipo, así que el motivo se SANEA con el mismo
 * `sanear` de tokens-digest.js (importado, no copiado): ni rutas de la máquina ni credenciales. Y se
 * corta: tres líneas, las del fallo (❌ / not ok / AssertionError / Error / MAL / ✗), o las últimas si no hay.
 *
 * `failures` sigue siendo la lista de nombres de siempre (lo leen bench-notice y el tablero); los
 * motivos van en un campo aparte, `motivos`, que existe aunque esté vacío. Los casos rojos de cada suite, por nombre,
 * van en `casos` ({suite: [nombre]}, con `nombreDeCaso` de pr-verdict.js, hasta MAX_CASOS); la que tiene más va además
 * a `casos_incompletos`. Los dos existen aunque estén vacíos. Con ellos el juez compara caso por caso.
 *
 * 🔴 «No medida» no es «roja». Con las suites del nocturno en trabajos paralelos, las de un trabajo que
 * no terminó llegan en `--failures` con la marca «(no-medida)» (scripts/ci/suites-shard.js). Siguen en `failures`, con
 * su marca, y además van a `unmeasured`; `complete` es false si hay alguna. Los que leen el reporte (el aviso de
 * arranque, el tablero, pr-verdict.js) miran esos dos campos, no la marca. Tampoco se cuentan como desaparecidas.
 *
 * 🔴 Ninguna suite «desaparece» sin que se note. Renombrar una prueba
 * cambia su nombre, que es la clave de la suite: sin unir las dos fotos por el mapa de renombres, la
 * suite vieja se leería como perdida y la nueva como recién llegada. Con `--ran` (la lista de suites
 * que corrieron) el reporte guarda la lista en `ran` y compara contra la foto anterior (`--previous`,
 * por defecto el propio `--rep` antes de pisarlo): las suites de antes —su `ran`, o sus `failures` si la
 * foto no trae `ran`—, pasadas por el mapa (scripts/lib/renames.json), que hoy no corrieron
 * van a `disappeared` y se avisan (en Azure, como warning de la corrida). Sin mapa —la copia pública—
 * se compara sin traducir. Sin `--ran` no hay lista que comparar y el reporte sale sin esa comparación.
 *
 * 🔴 «No corrió» tampoco es «roja», ni «verde», ni «desaparecida». La validación de cada pedido de merge
 * deja para el nocturno las suites que el cambio no toca (scripts/ci/suites-for-change.js; las dos más largas, por
 * scripts/ci/heavy-suites.json). Con `--not-run <archivo>` (una por línea: nombre<TAB>motivo) van a `notRun`
 * ({nombre: motivo}) y no se cuentan como desaparecidas. Sin la opción —el nocturno, que corre todas— no hay `notRun`.
 *
 * 🔴 «No viaja». Con la validación sobre el repo público, la foto nocturna (la del repo de
 * mantenimiento) nombra suites que el árbol validado no trae: no son desaparecidas, y nombrarlas en el aviso esconde
 * entre ellas la que el cambio borró de verdad. Con `--registry <suites.json>` (repetible: el de la rama y el de main),
 * una suite de la foto que hoy no corrió y no está en ningún registro va a `notTravelling` (se cuenta, no se nombra en
 * el aviso); la que está en alguno sigue siendo desaparecida. Un registro que no se deja leer no esconde nada: sin él no
 * se sabe qué viaja, y ninguna se da por «no viaja».
 *
 * 🔴 `--public-notices`: el aviso de Azure lleva la cuenta y texto fijo; los nombres, en la
 * salida común (el control del pedido del repo público es público).
 *
 * 🔴 «Se mide en otro lado». Una suite cuya entrada del registro declara `measured_elsewhere: "<dónde
 * y por qué>"` y que llega «(no-medida)» no es una suite que faltó: la mide otro pipeline (clean-machine, la CI pública en
 * cada pedido). Sale de `failures`, `motivos` y `unmeasured`, va a `measuredElsewhere` ({nombre: motivo}), sigue en `ran`
 * y no vuelve incompleta la noche. La declaración cubre SÓLO «no medida»: corrida y roja, sigue roja. El registro es
 * `--registry` (declarada si cualquiera la declara) o, sin la opción, `scripts/tests/suites.json` al lado de este guion.
 * Un registro ilegible, o una declaración vacía o que no es texto, no reclasifica nada: el reporte trae
 * `measuredElsewhereProblem` con el motivo — «no pude leer la declaración» nunca es «está declarada».
 *
 * 🔴 La cuarentena (`--quarantine`): las suites rojas conocidas, con desde cuándo, su dueño y su vencimiento. Una roja
 * con entrada vigente va a `quarantined` y no pinta de rojo la noche; una vencida va a `quarantineExpired` y sigue roja;
 * una entrada sin dueño o sin fechas no excusa nada y va a `quarantineProblems`. Con treinta rojas viejas en la lista, una
 * nueva no se ve: el aviso de arranque nombra sólo las de afuera y lista aparte las de adentro, con su edad y su dueño.
 *
 * Uso (desde pipelines/azure-pipelines-banco.yml y pipelines/azure-pipelines-maintainers-pr.yml):
 *   node scripts/ci/suites-report.js --rep <ultimo-suites.json> --build <id> --runs <N>
 *     --failures "<nombres separados por espacio>" --detail <dir con <nombre>.txt de cada roja> [--retries <json>]
 *     [--ran <archivo con un nombre de suite por línea>] [--previous <foto anterior>] [--not-run <nombre<TAB>motivo por línea>]
 *     [--registry <suites.json>]… [--public-notices] [--quarantine <nightly-known-red.json>]
 *   node scripts/ci/suites-report.js --check-quarantine <nightly-known-red.json>   (la prueba del archivo: sale 1 si una
 *     entrada no trae suite, dueño, desde cuándo o vencimiento)
 *   Una opción que no es de éstas sale 2 («opción desconocida»): no se toma por ausente.
 * Red: scripts/tests/suites-report.test.sh · scripts/tests/legacy-names-c3.test.js (T42) ·
 *   scripts/tests/ci-unknown-options.test.js
 */
'use strict';
try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const path = require('path');
const { sanear } = require('../metrics/tokens-digest.js');
// Los nombres de los casos y la revisión de las opciones, con las funciones del juez que vive al lado. Sin él (una copia
// suelta de este guion), el reporte sale sin casos y el juez compara por suite, como antes. Sin su revisión de opciones
// (el juez no cargó, o es una copia de antes que no la tiene), la de abajo: una opción desconocida frena igual.
const JUEZ = (() => {
  try { return require('./pr-verdict.js'); } catch (e) {
    process.stderr.write(`⚠️  suites-report: pr-verdict.js no cargó (${e && e.message}): el reporte sale sin los casos de cada suite\n`);
    return { casosDeLaSalida: () => ({ casos: [], completos: false }) };
  }
})();
const { casosDeLaSalida } = JUEZ;
const opcionDesconocida = typeof JUEZ.opcionDesconocida === 'function'
  ? JUEZ.opcionDesconocida
  : (lista, conValor, solas) => lista.map(String).find((a, i) => a.startsWith('--') && !conValor.has(a) && !solas.has(a) && !conValor.has(String(lista[i - 1]))) || null;
const ARGV = process.argv.slice(2);

// «MAL» (23 suites) y «✗» (5; no es el «✖» de node) son las marcas de falla de las suites bash y de
// algunos selftests. Sin ellas el motivo de
// una suite bash mostraría un caso verde y «FALLARON 1» sin decir cuál. Van anclados al principio
// (la línea ya viene sin sangría): en la prosa de un chequeo verde no son una falla.
const LINEA_DE_FALLO = /❌|\bnot ok\b|✖|AssertionError|\bError:|\bFAIL\b|^MAL\b|^✗/;

function arg(nombre) {
  const i = ARGV.indexOf(nombre);
  return i >= 0 ? ARGV[i + 1] : undefined;
}
/** Todos los valores de una opción repetible. */
function args(nombre) {
  return ARGV.flatMap((a, i) => (a === nombre && ARGV[i + 1] !== undefined ? [ARGV[i + 1]] : []));
}

/**
 * Los nombres de suite (el nombre del archivo) de los registros `suites.json` que se le pasan, o null si alguno no se deja
 * leer: sin un registro no se sabe qué viaja, y nada se da por «no viaja».
 */
function suitesDeLosRegistros(rutas) {
  const nombres = new Set();
  for (const ruta of rutas) {
    let d;
    try { d = JSON.parse(fs.readFileSync(ruta, 'utf8')); }
    catch (e) {
      console.error(`⚠️  suites-report: no pude leer el registro ${ruta} (${e.code === 'ENOENT' ? 'no está' : e.message}) — sin él no se sabe qué viaja: ninguna suite se da por «no viaja»`);
      return null;
    }
    for (const lista of Object.values(d || {})) {
      if (!Array.isArray(lista)) continue;
      for (const s of lista) if (s && typeof s.ruta === 'string') nombres.add(path.posix.basename(s.ruta));
    }
  }
  return nombres;
}

// La marca que scripts/ci/suites-shard.js le pega a una suite cuyo trabajo no terminó. No es una roja: no se midió.
const UNMEASURED = /\(no-medida\)$/;

/**
 * Las suites que algún registro declara «se mide en otro lado» ({nombre: motivo}), o { problema } si alguno no se deja
 * leer o trae una declaración sin forma: entonces no se reclasifica ninguna.
 */
function medidasEnOtroLado(rutas) {
  const declaradas = {};
  for (const ruta of rutas) {
    let d;
    try { d = JSON.parse(fs.readFileSync(ruta, 'utf8')); }
    catch (e) { return { problema: `no pude leer el registro de suites ${path.basename(ruta)} (${e.code === 'ENOENT' ? 'no está' : e instanceof SyntaxError ? 'no es JSON válido' : (e.code || e.name || 'error')}): ninguna suite se da por medida en otro lado` }; }
    for (const lista of Object.values(d || {})) {
      if (!Array.isArray(lista)) continue;
      for (const s of lista) {
        if (!s || typeof s.ruta !== 'string' || !Object.prototype.hasOwnProperty.call(s, 'measured_elsewhere')) continue;
        const m = s.measured_elsewhere;
        if (typeof m !== 'string' || !m.trim()) return { problema: `la suite ${path.posix.basename(s.ruta)} declara measured_elsewhere sin un motivo de texto: ninguna suite se da por medida en otro lado` };
        declaradas[path.posix.basename(s.ruta)] = m.trim();
      }
    }
  }
  return { declaradas };
}

const DIA = /^\d{4}-\d{2}-\d{2}$/;
/** Una fecha AAAA-MM-DD que existe en el calendario. */
function fechaValida(s) {
  if (typeof s !== 'string' || !DIA.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * La cuarentena del nocturno: las suites rojas conocidas, cada una con desde cuándo (`since`), su dueño (`owner`) y su
 * vencimiento (`expires`, inclusive). Devuelve `{ vigentes, vencidas, problemas }`: `vigentes` y `vencidas` son
 * {suite: {since, owner, expires}}; una entrada sin dueño o sin alguna de las dos fechas no entra en ninguna de las dos y
 * va a `problemas`. Así una entrada a medias nunca excusa un rojo: queda como cualquier roja nueva.
 */
function leerCuarentena(datos, hoy) {
  const vigentes = {};
  const vencidas = {};
  const problemas = [];
  const lista = datos && typeof datos === 'object' && Array.isArray(datos.entries) ? datos.entries : null;
  if (!lista) return { vigentes, vencidas, problemas: ['la cuarentena no trae la lista «entries»: ninguna suite queda en cuarentena'] };
  const vistas = new Set();
  lista.forEach((e, i) => {
    const nombre = e && typeof e.suite === 'string' && e.suite.trim() ? e.suite.trim() : null;
    const faltan = [];
    if (!nombre) faltan.push('la suite');
    if (!e || typeof e.owner !== 'string' || !e.owner.trim()) faltan.push('el dueño (owner)');
    if (!e || !fechaValida(e.since)) faltan.push('desde cuándo (since, AAAA-MM-DD)');
    if (!e || !fechaValida(e.expires)) faltan.push('el vencimiento (expires, AAAA-MM-DD)');
    if (faltan.length) { problemas.push(`${nombre || `la entrada ${i + 1}`}: le falta ${faltan.join(', ')} — no entra en cuarentena`); return; }
    if (vistas.has(nombre)) { problemas.push(`${nombre}: está dos veces en la cuarentena — vale la primera`); return; }
    vistas.add(nombre);
    const entrada = { since: e.since, owner: e.owner.trim(), expires: e.expires };
    if (e.expires < hoy) vencidas[nombre] = entrada; else vigentes[nombre] = entrada;
  });
  return { vigentes, vencidas, problemas };
}

/** El archivo de la cuarentena leído, o `{ problemas: [por qué no se pudo] }` con las dos listas vacías. */
function cuarentenaDelArchivo(ruta, hoy) {
  let datos;
  try { datos = JSON.parse(fs.readFileSync(ruta, 'utf8')); }
  catch (e) {
    const porque = e.code === 'ENOENT' ? 'no está' : e instanceof SyntaxError ? 'no es JSON válido' : (e.code || e.name || 'error');
    return { vigentes: {}, vencidas: {}, problemas: [`no pude leer la cuarentena ${path.basename(ruta)} (${porque}): ninguna suite queda en cuarentena`] };
  }
  return leerCuarentena(datos, hoy);
}

function motivoDe(nombre, detalleDir) {
  if (/\(ausente\)$/.test(nombre)) return 'la suite no está en el clon: no se midió';
  let txt;
  try { txt = fs.readFileSync(path.join(detalleDir || '', `${nombre}.txt`), 'utf8'); }
  catch { return UNMEASURED.test(nombre) ? 'no medida: el trabajo que la corría no terminó' : 'sin salida guardada de esta ejecución'; }
  const lineas = txt.split('\n').map((l) => l.trim()).filter(Boolean);
  const deFallo = lineas.filter((l) => LINEA_DE_FALLO.test(l));
  const elegidas = (deFallo.length ? deFallo : lineas.slice(-3)).slice(0, 3).map((l) => l.slice(0, 200));
  return sanear(elegidas.join(' · ')) || 'la suite salió con error y sin salida';
}

/**
 * Nombre viejo → nuevo de las suites renombradas, del mapa de renombres. Sin la biblioteca —el artefacto
 * `arnes-ci` es sólo `scripts/ci`— o sin el mapa —la copia pública—, no hay nada que unir.
 */
function cargarRenombres() {
  let ln;
  try { ln = require('../lib/legacy-names.js'); }
  catch (e) {
    if (e && e.code === 'MODULE_NOT_FOUND') return { renombres: new Map(), f: (k) => k };
    console.error(`⚠️  suites-report: no pude cargar legacy-names.js (${e && e.message}) — comparo con la foto anterior sin unir los renombres: una suite renombrada puede salir como desaparecida`);
    return { renombres: new Map(), f: (k) => k };
  }
  const mapa = ln.loadMap();
  const renombres = mapa ? ln.basenameRenames(mapa) : new Map();
  return { renombres, f: (k) => ln.renameKey(k, renombres) };
}

/** La foto anterior, o null si no hay (o no se deja leer: se dice). Se lee ANTES de pisar `--rep`. */
function fotoAnterior(ruta) {
  if (!ruta || !fs.existsSync(ruta)) return null;
  try { return JSON.parse(fs.readFileSync(ruta, 'utf8')); }
  catch (e) { console.error(`⚠️  suites-report: la foto anterior (${ruta}) no se deja leer (${e.message}) — no comparo contra ella`); return null; }
}

/**
 * Las suites de la foto anterior que hoy no corrieron, con su nombre nuevo. De la foto, su lista (`ran`) o, si es de
 * antes de que el reporte la guardara, sus rojas (`failures`, sin la marca «(ausente)» que les pone el pipeline).
 */
function desaparecidas(anterior, ran, f, noMedidas = [], noCorrieron = []) {
  if (!anterior) return [];
  const antes = Array.isArray(anterior.ran) ? anterior.ran
    : (Array.isArray(anterior.failures) ? anterior.failures.map((x) => String(x).replace(/\s*\(ausente\)$/, '')) : []);
  // Las DOS fotos pasan por el mapa: una suite que suites.json todavía corre por su nombre viejo (su reemplazo) es la
  // misma que la renombrada, de una noche a la otra (pr-verdict.js une igual las dos).
  // Una suite que hoy no se midió no «desapareció»: está en el reporte, nombrada como no medida.
  // Tampoco la que hoy no corrió porque el cambio no toca lo que mide: está nombrada en `notRun`.
  const hoy = new Set([...ran, ...noMedidas.map((n) => n.replace(UNMEASURED, '')), ...noCorrieron].map(f));
  return [...new Set(antes.map(f))].filter((s) => !hoy.has(s)).sort();
}

// Las opciones que este guion conoce: las que llevan un valor y la que no. Otra opción no se toma por ausente.
const OPCIONES_CON_VALOR = new Set(['--build', '--check-quarantine', '--detail', '--failures', '--not-run', '--previous', '--quarantine', '--ran', '--registry', '--rep', '--retries', '--runs']);
const OPCIONES_SOLAS = new Set(['--public-notices']);

function main() {
  const desconocida = opcionDesconocida(ARGV, OPCIONES_CON_VALOR, OPCIONES_SOLAS);
  if (desconocida) { console.error(`suites-report: opción desconocida: ${desconocida}`); process.exit(2); }
  const hoy = new Date().toISOString().slice(0, 10);
  // La prueba del archivo de cuarentena: sale 1 si alguna entrada no se deja leer entera. Una vencida sólo se avisa: la
  // noche ya la cuenta como roja.
  const aRevisar = arg('--check-quarantine');
  if (aRevisar) {
    const q = cuarentenaDelArchivo(aRevisar, hoy);
    for (const p of q.problemas) console.error(`❌ cuarentena: ${p}`);
    for (const [s, e] of Object.entries(q.vencidas)) console.error(`⚠️  cuarentena: ${s} venció el ${e.expires} (dueño ${e.owner}): la noche la cuenta como roja`);
    if (q.problemas.length) process.exit(1);
    console.log(`✅ cuarentena: ${Object.keys(q.vigentes).length} vigente(s), ${Object.keys(q.vencidas).length} vencida(s)`);
    return;
  }
  const rep = arg('--rep');
  if (!rep) { console.error('uso: suites-report.js --rep <archivo> --build <id> --runs <N> --failures "<nombres>" --detail <dir> [--retries <json>] [--ran <archivo>] [--previous <foto>]'); process.exit(2); }
  // La lista de suites corridas y la foto anterior: sin `--ran`, el reporte sale sin esa comparación.
  let ran = null;
  const rutaRan = arg('--ran');
  if (rutaRan) {
    try { ran = [...new Set(fs.readFileSync(rutaRan, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean))].sort(); }
    catch (e) { console.error(`⚠️  suites-report: no pude leer la lista de suites ejecutadas (${rutaRan}): ${e.message} — el reporte sale sin ella y sin comparar`); }
  }
  const anterior = ran ? fotoAnterior(arg('--previous') || rep) : null;
  let failures = String(arg('--failures') || '').trim().split(/\s+/).filter(Boolean);
  // «Se mide en otro lado»: sólo las que llegan «(no-medida)» y su registro declara dónde se miden.
  const rutasRegistro = args('--registry');
  const otroLado = medidasEnOtroLado(rutasRegistro.length ? rutasRegistro : [path.join(__dirname, '..', 'tests', 'suites.json')]);
  const measuredElsewhere = {};
  if (otroLado.declaradas) {
    failures = failures.filter((f) => {
      const nombre = f.replace(UNMEASURED, '');
      if (!UNMEASURED.test(f) || !Object.prototype.hasOwnProperty.call(otroLado.declaradas, nombre)) return true;
      measuredElsewhere[nombre] = otroLado.declaradas[nombre];
      return false;
    });
  } else console.error(`⚠️  suites-report: ${otroLado.problema}`);
  const motivos = {};
  for (const f of failures) motivos[f] = motivoDe(f, arg('--detail'));
  // Los casos rojos de cada suite, por nombre, para que el juez compare caso por caso (pr-verdict.js): la misma función
  // que usa él. Una suite sin salida guardada no los trae; una con más de los que entran va a `casos_incompletos`.
  const casos = {};
  const casosIncompletos = [];
  for (const f of failures) {
    if (UNMEASURED.test(f)) continue;
    let txt;
    try { txt = fs.readFileSync(path.join(arg('--detail') || '', `${f}.txt`), 'utf8'); } catch { continue; }
    const c = casosDeLaSalida(sanear(txt));
    if (!c.casos.length) continue;
    casos[f] = c.casos;
    if (!c.completos) casosIncompletos.push(f);
  }
  // 🔴 «No medida» no es «roja». Las dos viajan en `failures` —el control de cada cambio
  // compara por ese nombre, y una suite que anoche no se midió no puede excusar un rojo de verdad—, pero el reporte las
  // separa para quien lo lee: `unmeasured` son las mismas entradas de `failures` que no se midieron, y `complete` dice
  // si la noche midió todo. Existen siempre, también vacío y true: «no hubo» y «este reporte no lo anota» no se leen igual.
  const unmeasured = failures.filter((f) => UNMEASURED.test(f));
  // 🔴 Las DOS corridas de cada suite que salió roja alguna vez.
  // Permiten decidir si las suites frenan: `rojo→rojo` es
  // una suite firme y `rojo→verde` una intermitente. El campo existe
  // aunque esté vacío —como `motivos`— para que «no hubo reintentos» y «este reporte no los anota»
  // no se lean igual. El nocturno no reintenta y lo deja en {}.
  let reintentos = {};
  const rutaRe = arg('--retries');
  if (rutaRe) {
    try { reintentos = JSON.parse(fs.readFileSync(rutaRe, 'utf8')); }
    catch (e) { console.error(`⚠️  suites-report: no pude leer los reintentos (${rutaRe}): ${e.message} — el reporte sale sin ellos`); }
  }
  // Las que no corrieron porque el cambio no toca lo que miden (sólo la validación de cada pedido de merge).
  let notRun = null;
  const rutaNotRun = arg('--not-run');
  if (rutaNotRun) {
    try {
      notRun = {};
      for (const line of fs.readFileSync(rutaNotRun, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean)) {
        const [name, ...why] = line.split('\t');
        notRun[name] = why.join(' ').trim() || 'el cambio no toca lo que mide';
      }
    } catch (e) { console.error(`⚠️  suites-report: no pude leer las suites que no corrieron (${rutaNotRun}): ${e.message} — el reporte sale sin ellas`); notRun = null; }
  }
  const reporte = {
    kind: 'bash-tests',
    ts: new Date().toISOString(),
    origen: 'azure-pipelines',
    build: arg('--build') || null,
    corridas: Number(arg('--runs') || 0),
    failures,
    motivos,
    casos,
    casos_incompletos: casosIncompletos,
    reintentos,
    unmeasured,
    complete: unmeasured.length === 0,
    measuredElsewhere,
  };
  if (otroLado.problema) reporte.measuredElsewhereProblem = otroLado.problema;
  // 🔴 La cuarentena. Las rojas conocidas no tapan a la nueva: la que tiene entrada vigente va a `quarantined` y no cuenta
  // para el rojo de la noche; la vencida va a `quarantineExpired` y sigue roja. `failures` no cambia: el control de cada
  // cambio compara por esa lista. Sin `--quarantine` no hay campos: ninguna roja está excusada.
  const rutaCuarentena = arg('--quarantine');
  if (rutaCuarentena) {
    const q = cuarentenaDelArchivo(rutaCuarentena, hoy);
    const rojas = failures.filter((f) => !UNMEASURED.test(f));
    reporte.quarantined = Object.fromEntries(rojas.filter((f) => q.vigentes[f]).map((f) => [f, q.vigentes[f]]));
    reporte.quarantineExpired = Object.fromEntries(rojas.filter((f) => q.vencidas[f]).map((f) => [f, q.vencidas[f]]));
    reporte.quarantineProblems = q.problemas;
    for (const p of q.problemas) console.error(`⚠️  suites-report: ${p}`);
  }
  if (notRun) reporte.notRun = notRun;
  if (ran) {
    reporte.ran = ran;
    const { f } = cargarRenombres();
    // la que se mide en otro lado tampoco «desapareció»: corrió (sigue en `ran`) y está nombrada en `measuredElsewhere`
    let perdidas = desaparecidas(anterior, ran, f, unmeasured, [...Object.keys(notRun || {}), ...Object.keys(measuredElsewhere)]);
    const registro = rutasRegistro.length ? suitesDeLosRegistros(rutasRegistro) : null;
    if (registro) {
      const viajan = new Set([...registro].map(f));
      reporte.notTravelling = perdidas.filter((s) => !viajan.has(s));
      perdidas = perdidas.filter((s) => viajan.has(s));
      if (reporte.notTravelling.length) console.error(`suites-report: ${reporte.notTravelling.length} suite(s) de la foto no viajan en este árbol (no están en ningún registro): corren en el nocturno`);
    }
    reporte.disappeared = perdidas;
    if (reporte.disappeared.length) {
      const cuantas = `${reporte.disappeared.length} suite(s) de la foto anterior${anterior && anterior.build ? ` (build ${anterior.build})` : ''} no corrieron hoy`;
      const txt = `${cuantas}: ${reporte.disappeared.join(' ')}`;
      console.error(`⚠️  suites-report: ${txt}`);
      if (process.env.TF_BUILD) console.log(`##vso[task.logissue type=warning]${ARGV.includes('--public-notices') ? `${reporte.disappeared.length} suite(s) de la foto anterior no corrieron hoy: los nombres, en el registro` : txt}`);
    }
  }
  fs.writeFileSync(rep, JSON.stringify(reporte, null, 2) + '\n');
}

if (require.main === module) main();

module.exports = { leerCuarentena, cuarentenaDelArchivo };
