#!/usr/bin/env node
/**
 * bench-notice.js — destino del reporte del controls-bench.
 *
 * Hook SessionStart (mismo mecanismo que los meters de estilo/bloqueo): si la ÚLTIMA corrida
 * del banco dejó rojos —casos fallados, paridad rota o regresiones vs la línea de base— lo
 * grita al arranque de sesión. El rojo se ve sin que nadie se acuerde de mirar; si todo está
 * verde, silencio total.
 *
 * Lee los reportes que escriben runner.js y live-fire.js en scripts/controls-bench/.bench/.
 * Fail-open completo: sin reportes, o reportes ilegibles → exit 0 mudo.
 * Opt-out: TYCON_BENCH_NOTICE=0
 */
'use strict';
try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
// el arranque no espera este aviso: dice lo que dejó la mirada anterior y lanza la de ahora de fondo (scripts/lib/deferred-notice.js)
// en una sesión, lo verde no se dice y lo que no se sabe de cuándo es va a la coordinadora; un rojo largo sale en una línea (scripts/lib/startup-audience.js, T-1028)
if (require.main === module) try { require('../lib/startup-audience.js').install({ name: 'bench-notice', script: __filename, classify: (h) => (/: no sé si (la cuenta )?(corrió|corrieron)/.test(h) ? 'machine' : 'all') }); } catch { /* sin la pieza, el aviso sale entero */ }
if (require.main === module) try { if (require('../lib/deferred-notice.js').deferred({ name: 'bench-notice', script: __filename, repeat: true })) return; } catch { /* sin la pieza, en línea */ }
const fs = require('fs');
const path = require('path');
// La carpeta del estado la sabe scripts/setup/harness/tycon-home.js. Se carga SI ESTÁ, por su ruta: este
// archivo viaja suelto (al banco, a laboratorios de pruebas); ahí vale la ruta de siempre, que es la misma (T5 de
// scripts/tests/tycon-home.test.js). Si está y no carga, tira.
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();

if (process.env.TYCON_BENCH_NOTICE === '0' || process.env.TYCON_EVAL_SANDBOX === '1') process.exit(0);

/** Un texto que sale de una foto publicada o del mensaje de un error, antes de ir a la pantalla del arranque: una línea,
 *  sin caracteres de control (C0 y C1, DEL y los separadores U+2028/U+2029, armados por código), y cortado. */
const CONTROL = new RegExp('[' + String.fromCharCode(0) + '-' + String.fromCharCode(0x1f) + String.fromCharCode(0x7f) + '-' + String.fromCharCode(0x9f)
  + String.fromCharCode(0x2028) + String.fromCharCode(0x2029) + ']+', 'g');
const limpio = (t, max = 160) => String(t === undefined || t === null ? '' : t).replace(CONTROL, ' ').trim().slice(0, max);

// ── nocturnos ─────────────────────────────────────────
// «Esta máquina espera los resultados de los procesos nocturnos del equipo». Apagada (sin perfil del equipo ni
// llave), el banco NOCTURNO y las suites NOCTURNAS detenidos no se denuncian: afuera gritarían «NO ESTÁ CORRIENDO»
// en cada arranque por procesos que esa máquina no tiene. Lo LOCAL (.bench/, sellos) sigue. El examen de revisores
// también sigue hablando siempre. Con la configuración ROTA: el aviso en cada arranque
// y lo nocturno no se hace. Sin la lib al lado (un hook copiado a un arnés de mentira, como hace el banco):
// con los nocturnos prendidos — fail-open. El perfil del equipo la prende: adentro nada cambia.
let NOCTURNOS = true;
try {
  const cfg = require(path.join(__dirname, '..', 'lib', 'tycon-config.js'));
  if (typeof cfg.integracionParaHook === 'function') {
    const n = cfg.integracionParaHook('nightly');
    if (!n.ok) console.log(n.aviso);
    NOCTURNOS = n.prendida;
  }
} catch (e) {
  // sin la lib al lado (hook copiado a un arnés de mentira): con los nocturnos prendidos. Cualquier OTRO error del lector se dice —
  // un hook no frena, pero tragarlo dejaría un bug del lector invisible en todos los hooks a la vez
  if (!(e && e.code === 'MODULE_NOT_FOUND')) console.log(`bench-notice: el lector de configuración falló (${limpio(e && e.message)}) — sigo como si los nocturnos estuvieran prendidos`);
}

// TYCON_BENCH_DIR: override PARA EL BANCO — sin él, los casos del propio notice no
// pueden aislarse del .bench real y un laboratorio con sello trucho leería los reportes de verdad.
const BENCH = process.env.TYCON_BENCH_DIR || path.join(__dirname, '..', 'controls-bench', '.bench');

// El umbral de vejez lo define el PRODUCTOR del reporte de paridad (su cadencia); acá sólo se
// consume. Fallback local si la lib no está (clon viejo). Un ts ilegible cuenta como viejo:
// fail-closed — NaN compara false y el reporte ilegible quedaría eternamente "fresco".
let STALE_MS = 3 * 24 * 60 * 60 * 1000;
// y dónde ESCRIBE el reporte de paridad: en una versión bajada va a la carpeta del estado, no a
// .bench/ del árbol; la decide el productor, acá sólo se lee. Sin la lib (clon viejo), el de .bench/ de siempre.
let PARITY_REPORT = null;
try {
  const HP = require(path.join(__dirname, '..', 'lib', 'harness-parity.js'));
  STALE_MS = HP.STALE_MS;
  if (typeof HP.reportPath === 'function' && !process.env.TYCON_BENCH_DIR) PARITY_REPORT = HP.reportPath();
} catch { /* fallback */ }
function esViejo(ts) {
  const t = Date.parse(ts || '');
  return isNaN(t) || (Date.now() - t) > STALE_MS;
}

// ── El examen periódico de revisores ───────────────────────────────────────────────
// 🔴 Su umbral es OTRO y vive en un solo lugar: `periodic-exam.js`. Son dos preguntas
// distintas — `STALE_MS` contesta "¿cuán vieja es esta foto de paridad?" y el de allá contesta
// "¿el examen está corriendo?" —. Unificarlas las rompería a las dos, así que acá se importa,
// nunca se redefine. Si el módulo no está (clon viejo), NO se inventa un número: se dice que no
// se pudo evaluar, que es lo honesto — un "no sé" callado se lee igual que un verde.
let EXAMEN = null;
try { EXAMEN = require(path.join(__dirname, '..', 'controls-bench', 'periodic-exam.js')); } catch { /* clon viejo */ }
// 🔴 "NO MEDIDO" NO SE PINTA DE CERO. El chequeo de vida hace una corrida
// por caso sobre una herramienta, así que la inestabilidad y la paridad son imposibles de medir —
// y publicarlas en 0 las mostraría en cada arranque al lado de los
// rubros que sí se midieron, como si fueran un verde. El criterio vive en UN archivo (lo usa también el corredor al
// escribir) y se deriva de `tool`/`runs`, que todo reporte real trae: así el reporte que ya está
// en disco se corrige en el arranque siguiente, sin esperar a la próxima corrida. Con un clon
// viejo (sin el hermano) se muestra tal cual — fail-open, como todo en este archivo.
let rubrosNoMedidos = () => ({ inestables: null, paridad: null });
try { ({ rubrosNoMedidos } = require(path.join(__dirname, '..', 'controls-bench', 'unmeasured-categories.js'))); } catch { /* clon viejo */ }
// 🔴 De dónde se leen la máquina designada y el resultado: lo decide el examen (`lugarDelExamen`), para que el aviso mire
// lo mismo que el disparador y la corrida. En una versión bajada es el clon de mantenimiento: leer la copia pública
// (vacía) callaría sobre el examen y dejaría el sello de la corrida sin reporte que lo respalde.
let LUGAR_EXAMEN = null;
try { if (EXAMEN && typeof EXAMEN.lugarDelExamen === 'function') LUGAR_EXAMEN = EXAMEN.lugarDelExamen(); } catch { /* clon viejo */ }
// El camino de los resultados de la noche (scripts/lib/result-travel.js): dónde se guardan y si viajaron. Sin él (clon
// viejo, o el hook copiado solo), no hay nada de eso que leer.
let VIAJE = null;
try { VIAJE = require(path.join(__dirname, '..', 'lib', 'result-travel.js')); } catch { /* clon viejo */ }
// El reporte del examen más nuevo, por `ts`, entre el del clon y el guardado en la carpeta de estado: uno publicado que el
// clon todavía no bajó vive en el estado, y leer sólo el del clon denunciaría un examen viejo. Con la variable, manda ella.
const RUTA_EXAMEN = process.env.TYCON_EXAM_REPORT || (() => {
  const delClon = LUGAR_EXAMEN ? path.join(LUGAR_EXAMEN.repo, EXAMEN.RUTA_REPORTE_QUE_VIAJA) : path.join(__dirname, '..', 'controls-bench', 'ultimo-examen.json');
  if (!VIAJE || !EXAMEN) return delClon;
  let guardado;
  try { guardado = VIAJE.keptPath('exam', EXAMEN.RUTA_REPORTE_QUE_VIAJA); } catch { return delClon; }
  const fecha = (p) => { const r = readJson(p); const t = r && r.ts ? Date.parse(r.ts) : NaN; return Number.isFinite(t) ? t : -Infinity; };
  return fecha(guardado) > fecha(delClon) ? guardado : delClon;
})();
// Y lo PUBLICADO en el clon de mantenimiento (`origin/main`, sin red): su disco sólo avanza cuando alguien lo pone al día, y
// con cambios sin guardar queda semanas atrás. `{ rep, duda, ND }`; `duda`: por qué no se pudo leer. null = no se lee de ahí.
const EXAMEN_PUBLICADO = (() => {
  if (process.env.TYCON_EXAM_REPORT || !LUGAR_EXAMEN || LUGAR_EXAMEN.origen !== 'mantenimiento') return null;
  const sinLeer = (why) => ({ rep: null, duda: `no pude leer lo publicado (${limpio(why)})` });
  try {
    const ND = require(path.join(__dirname, '..', 'lib', 'night-data.js'));
    const r = ND.readPublished(LUGAR_EXAMEN.repo, EXAMEN.RUTA_REPORTE_QUE_VIAJA);
    if (r.from !== 'published') return sinLeer(r.why);
    if (r.state === 'missing') return { rep: null, duda: null, ND };
    let rep = null;
    try { rep = JSON.parse(r.text); } catch { return sinLeer('no es JSON'); }
    return rep && typeof rep === 'object' && !Array.isArray(rep) ? { rep, duda: null, ND } : sinLeer('no es un reporte');
  } catch (e) { return sinLeer((e && e.message) || e); }
})();

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

// El limpiador de línea del arnés; un clon viejo sin él saca al menos los caracteres de control comunes.
let limpiarLinea = (s, max) => String(s).replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
try { const { clean } = require(path.join(__dirname, '..', 'lib', 'maintainers-sync.js')); if (typeof clean === 'function') limpiarLinea = clean; } catch { /* clon viejo */ }

// ── ¿Alguien corre el examen? ──────────────────────────────────────────────────
// El examen corre sólo en la máquina que designa `exam-config.json`. Con el archivo presente y SIN máquina designada
// —la copia pública la deja vacía: afuera nadie corre ese examen— el aviso calla sobre él: si no, diría «NO ESTÁ
// CORRIENDO» en cada arranque, para siempre, por un proceso que nadie tiene. Sin el archivo, o ilegible, no se sabe si
// alguien lo corre: el aviso sigue como siempre (un «no sé» callado se lee igual que un verde). Con máquina designada
// —el equipo— nada cambia: el examen avisa siempre.
function examenSinMaquinaDesignada() {
  const ruta = process.env.TYCON_EXAM_CONFIG || (LUGAR_EXAMEN && LUGAR_EXAMEN.config)
    || path.join(__dirname, '..', 'controls-bench', 'exam-config.json');
  // las claves del equipo que el clon de mantenimiento trae encima (`teamConfig`): las compone el examen, para leer
  // la misma máquina designada que el disparador y la corrida
  const cfg = !process.env.TYCON_EXAM_CONFIG && LUGAR_EXAMEN && LUGAR_EXAMEN.teamConfig && typeof EXAMEN.leerConfig === 'function'
    ? EXAMEN.leerConfig(LUGAR_EXAMEN) : readJson(ruta);
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return false;
  return !String(cfg.designated_machine == null ? '' : cfg.designated_machine).trim();
}

// ── El banco de controles NOCTURNO ─────────────────────────────────────────────────
// El banco determinista corre de noche en Azure DevOps
// (pipelines/azure-pipelines-banco.yml) y su reporte viaja por git, FUERA de `.bench/` (que git ignora),
// para que todas las máquinas lean la MISMA foto. Correrlo también en cada máquina lo ejecutaría dos veces
// por arranque, y dos bancos superpuestos agotan el tiempo de los
// casos — el aviso gritaría "regresiones" sin un defecto real detrás.
// Criterio, el mismo que dependencies-notice: sin reporte = todavía no se estrenó (nada que decir);
// reporte con más de dos días = NO ESTÁ CORRIENDO, y se callan los números viejos; fresco con
// rojos o no medidos = se dicen; fresco y limpio = silencio.
const BANCO_VEJEZ_MS = 2 * 24 * 60 * 60 * 1000; // corre todas las noches: dos sin foto = se detuvo

// ── De dónde se leen las dos fotos nocturnas (scripts/lib/night-data.js) ────
// Una versión bajada no trae `ultimo-banco.json` ni `ultimo-suites.json` al lado de este hook: los nocturnos los dejan
// en el repo de mantenimiento. Con los dos nocturnos sanos, sin leer de ahí este
// aviso quedaría mudo, igual que si no corrieran. Orden de lectura, uno solo para TODOS los que miran una foto (la fecha con que
// se tapan los reportes locales viejos, y el estado que se dice):
//   1. la variable de siempre (`TYCON_BENCH_REPORT`, `TYCON_SUITES_REPORT`): manda, y lee ese disco;
//   2. en la máquina que declara su clon de mantenimiento, lo PUBLICADO en ese clon (`origin/main`, sin red) y, si git
//      no contesta, su disco, diciéndolo. Esa máquina ESPERA los nocturnos: ahí cada uno dice siempre una línea;
//   3. en cualquier otra, al lado de este hook, como siempre.
// Sin la biblioteca al lado (el hook copiado solo, como lo corre el banco): 1 y 3. El examen de los revisores NO pasa
// por acá: quién lo corre y dónde deja su reporte es otra pieza (`EXAMEN_PUBLICADO`, arriba).
const NOCHE = (() => {
  if (!NOCTURNOS) return null;
  const lib = path.join(__dirname, '..', 'lib', 'night-data.js');
  if (!fs.existsSync(lib)) return null;
  try {
    const N = require(lib);
    const r = N.resolve(path.resolve(__dirname, '..', '..'), { nightly: true });
    // Que el clon falte o no sirva lo dice el aviso de dependencias, una vez por arranque. Si ese aviso está apagado
    // con su interruptor, lo dice éste: si no, nadie.
    if (r.problem && process.env.TYCON_DEPS_NOTICE === '0') console.log(N.problemLine(r.problem));
    return r.source === 'maintainers' && r.dir ? { N, dir: r.dir } : null;
  } catch (e) {
    // 🔴 la biblioteca ESTÁ y no anda: callar acá dejaría al banco y a las suites leyendo al lado del hook, donde en
    // una versión bajada no hay nada — el mismo silencio que una noche sana
    console.log(`banco y suites nocturnos: no pude saber de qué clon leerlos (${limpio((e && e.message) || e)}) — asumilos NO medidos`);
    return null;
  }
})();
const FOTOS = new Map();
/**
 * La foto nocturna `nombre`: `{ rep, estado, espera, nota }`. `estado`: `ok` | `falta` | `ilegible` (los dos últimos
 * sólo se distinguen —y se dicen— cuando `espera`: la máquina que declara el clon de mantenimiento). `nota`: el
 * sufijo que avisa que se leyó del disco del clon y no de lo publicado.
 */
function fotoNocturna(nombre, variable) {
  if (FOTOS.has(nombre)) return FOTOS.get(nombre);
  const porVariable = process.env[variable];
  let out;
  if (porVariable || !NOCHE) {
    const rep = readJson(porVariable || path.join(__dirname, '..', 'controls-bench', nombre));
    out = { rep, estado: rep ? 'ok' : 'falta', espera: false, nota: '' };
  } else {
    const r = NOCHE.N.readPublished(NOCHE.dir, `scripts/controls-bench/${nombre}`);
    let rep = null;
    if (r.state === 'ok') { try { rep = JSON.parse(r.text); } catch (_) { rep = null; } }
    if (!rep || typeof rep !== 'object' || Array.isArray(rep)) rep = null;
    out = { rep, estado: r.state === 'missing' ? 'falta' : rep ? 'ok' : 'ilegible', espera: true,
      nota: r.from === 'disk' ? ` · ℹ️ leído del disco del clon de mantenimiento, no de lo publicado (${r.why})` : '' };
  }
  FOTOS.set(nombre, out);
  return out;
}
const fotoDelBanco = () => fotoNocturna('ultimo-banco.json', 'TYCON_BENCH_REPORT');
const fotoDeLasSuites = () => fotoNocturna('ultimo-suites.json', 'TYCON_SUITES_REPORT');
const fotoDeLasConstancias = () => fotoNocturna('ultimo-constancias.json', 'TYCON_APPROVALS_REPORT');

/**
 * Las constancias del dueño que salieron de main sin su firma (scripts/ci/approvals-removed.js). Calla sólo con una foto
 * fresca, medida y sin borrados sin firma. En la máquina que espera los nocturnos, sin foto o con una ilegible lo dice;
 * una foto vieja dice que no se sabe si la cuenta corrió (sus «cero» ya no son el estado de hoy), y una que no se pudo
 * medir, o con la lista mal formada, dice «no medido», nunca cero.
 */
function estadoDeLasConstancias() {
  const QUE = 'constancias del dueño que salieron de main';
  const foto = fotoDeLasConstancias();
  const rep = foto.rep;
  if (!rep && !foto.espera) return [];
  if (!rep) {
    // la noche dejó la foto del banco y no la de la cuenta: el pipeline del banco no la corrió, o falló antes de guardarla
    if (foto.estado !== 'ilegible' && fotoDelBanco().rep) {
      return [`🟠 ${QUE}: no medido — la noche dejó la foto del banco y no la de esta cuenta (el pipeline del banco no la corrió o falló antes de guardarla)${foto.nota}`];
    }
    return [sinFoto(QUE, foto)];
  }
  const t = rep.ts ? Date.parse(rep.ts) : NaN;
  const fecha = rep.ts ? limpio(String(rep.ts).slice(0, 10)) : '?';
  if (Number.isNaN(t) || (Date.now() - t) > BANCO_VEJEZ_MS) {
    // como las demás fotos de la noche: con la copia del clon vieja no se sabe; con la copia fresca, dejó de correr
    const vieja = copiaVieja(foto, t);
    if (vieja) return [`🟠 ${QUE}: no sé si la cuenta corrió — su última foto es del ${fecha} y ${vieja}${foto.nota}`];
    const dias = Number.isNaN(t) ? null : Math.floor((Date.now() - t) / 86400000);
    return [`🔕 la cuenta de las ${QUE} NO ESTÁ CORRIENDO desde el ${fecha}${dias === null ? ' (fecha ilegible)' : ` (hace ${dias} día(s))`}`
      + ' — su «cero» ya no es el estado de hoy · revisar el pipeline "Banco de controles (nocturno)" en Azure DevOps' + foto.nota];
  }
  if (rep.medido !== true) return [`🟠 ${QUE} (${fecha}): no medido — ${limpio(rep.motivo || 'la foto no dice por qué')}${foto.nota}`];
  const sin = rep.sin_firma;
  if (!Array.isArray(sin)) return [`🟠 ${QUE} (${fecha}): no medido — la foto no trae la lista de las que salieron sin firma${foto.nota}`];
  if (!sin.length) return [];
  const nombres = sin.slice(0, 3).map((x) => limpio((x && x.path) || '?')).join(' · ');
  return [`🔴 constancias del dueño que salieron de main (${fecha}): ${sin.length} sin su firma — ${nombres}${sin.length > 3 ? ` (+${sin.length - 3} más)` : ''}`
    + ` · el registro de lo que firmó se perdió: revisá esos commits${foto.nota}`];
}
/** En la máquina que espera los nocturnos, «no hay foto» y «la foto no se lee» se dicen, cada una con su texto. */
function sinFoto(que, foto) {
  if (foto.estado === 'ilegible') return `🔴 ${que}: la foto está en el clon de mantenimiento y no se puede leer${foto.nota}`;
  // sin foto y con la copia del clon vieja: tampoco se sabe (puede haber una foto que esta copia no trajo)
  const vieja = NOCHE.N.copyAfter(NOCHE.dir, Date.now() - BANCO_VEJEZ_MS);
  return vieja ? `🟠 ${que}: no sé si corrió — no hay ninguna foto en mi copia del clon de mantenimiento y ${vieja}${foto.nota}`
    : `🔴 ${que}: no hay ninguna foto en el clon de mantenimiento${foto.nota}`;
}
/** En la máquina que espera los nocturnos, una foto fechada más de una hora adelante no vence nunca: no se lee como sana. */
function delFuturo(foto, t) { return foto.espera && !isNaN(t) && (t - Date.now()) > 60 * 60 * 1000; }
/** Foto vencida: si la copia del clon no se trae desde antes de que venciera, el texto que lo dice; si no, null. */
function copiaVieja(foto, t) {
  if (!foto.espera || isNaN(t)) return null;
  return NOCHE.N.copyAfter(NOCHE.dir, t + BANCO_VEJEZ_MS);
}

const BANCO_TS = (() => {
  if (!NOCTURNOS) return null;   // sin nocturnos, la foto local no se compara contra ninguna nocturna
  const b = fotoDelBanco().rep;
  const t = b && b.ts ? Date.parse(b.ts) : NaN;
  return isNaN(t) ? null : t;
})();

// Las SUITES nocturnas juegan el mismo juego que el banco: reporte que viaja, denuncia si
// envejece, silencio si está fresco y limpio.
/** La fecha de la foto nocturna de suites, o null (sin foto, ilegible, o nocturnos apagada). */
function tsSuitesNocturnas() {
  if (!NOCTURNOS) return null;
  const b = fotoDeLasSuites().rep;
  const t = b && b.ts ? Date.parse(b.ts) : NaN;
  return isNaN(t) ? null : t;
}

function estadoDeLasSuitesNocturnas() {
  const foto = fotoDeLasSuites();
  const rep = foto.rep;
  if (!rep) return foto.espera ? [sinFoto('suites de prueba nocturnas', foto)] : [];
  const t = rep.ts ? Date.parse(rep.ts) : NaN;
  const fecha = rep.ts ? limpio(String(rep.ts).slice(0, 10)) : '?';
  const dias = isNaN(t) ? null : Math.floor((Date.now() - t) / 86400000);
  if (isNaN(t) || (Date.now() - t) > BANCO_VEJEZ_MS) {
    const vieja = copiaVieja(foto, t);
    if (vieja) return [`🟠 suites de prueba nocturnas: no medido — no sé si corrieron, su última foto es del ${fecha} y ${vieja}${foto.nota}`];
    return [`🔕 suites de prueba nocturnas: no medido — las suites de prueba NOCTURNAS NO ESTÁN CORRIENDO desde el ${fecha}`
      + (dias === null ? ' (fecha ilegible)' : ` (hace ${dias} día(s))`)
      + ' — sus números no se muestran a propósito: no son el estado de hoy'
      + ' · revisar el pipeline "Banco de controles (nocturno)" en Azure DevOps' + foto.nota];
  }
  if (delFuturo(foto, t)) return [`🟡 suites de prueba nocturnas: la foto dice ser del ${fecha}, posterior a hoy — no se lee como el estado de la noche${foto.nota}`];
  const f = rep.failures || [];
  // 🔴 La EDAD de la foto va en la línea: esto no mide nada, muestra lo
  // que vio el nocturno de la madrugada. Un rojo que se arregló durante el día se sigue mostrando
  // hasta la corrida siguiente, y sin la edad se lee como «está roto AHORA».
  const horas = isNaN(t) ? null : Math.floor((Date.now() - t) / 3600000);
  const cuando = horas === null ? '' : horas < 1 ? ', recién' : horas < 24 ? `, hace ${horas} h` : `, hace ${Math.floor(horas / 24)} día(s)`;
  if (!f.length) {
    if (!foto.espera) return [];   // fresca y limpia: silencio, como siempre
    // En la máquina que espera los nocturnos habla igual, y dice ✅ sólo con la noche completa: corrió al menos una
    // suite y ninguna de la foto anterior desapareció. Sin eso, «ninguna en rojo» no es verde.
    const cab = `suites de prueba nocturnas (foto del ${fecha}${cuando})`;
    const corridas = Array.isArray(rep.ran) ? rep.ran.length : (Number(rep.corridas) || 0);
    const idas = Array.isArray(rep.disappeared) ? rep.disappeared.length : 0;
    if (!corridas) return [`🟡 ${cab}: no medido — la foto no dice que haya corrido ninguna suite, no es verde${foto.nota}`];
    if (idas) return [`🟡 ${cab}: no medido — ninguna en rojo, pero ${idas} suite(s) de la foto anterior no corrieron — la noche no está completa · detalle: scripts/controls-bench/ultimo-suites.json${foto.nota}`];
    return [`✅ ${cab}: ${corridas} ejecución(es), ninguna en rojo${foto.nota}`];
  }
  // El MOTIVO al lado del nombre: con el nombre solo, saber por qué
  // está roja exige volver a correrla. Corto a propósito; el reporte trae hasta tres líneas.
  const motivos = rep.motivos && typeof rep.motivos === 'object' ? rep.motivos : {};
  // 🔴 «No medida» no es «roja». Desde que las suites corren en trabajos paralelos, las de un trabajo que
  // no terminó viajan en `failures` con su marca y, aparte, en `unmeasured`. Contadas como rojas y listadas una por
  // una, un solo trabajo cortado llenaría de nombres cada arranque de cada máquina. Las rojas se
  // nombran; las no medidas se CUENTAN, agrupadas por su motivo («el trabajo 2 no terminó»). El detalle, en el reporte.
  const noMedidas = Array.isArray(rep.unmeasured) ? f.filter((n) => rep.unmeasured.includes(n)) : [];
  const rojasTodas = f.filter((n) => !noMedidas.includes(n));
  // 🔴 La cuarentena (scripts/ci/suites-report.js --quarantine): las rojas conocidas, con su dueño y su vencimiento, no
  // tapan a la nueva. Se nombran sólo las de afuera; las de adentro van aparte, de la más vieja a la más nueva, con su
  // edad y su dueño. Una foto sin el campo es de antes de la cuarentena: todas sus rojas cuentan.
  const conCuarentena = rep.quarantined && typeof rep.quarantined === 'object' && !Array.isArray(rep.quarantined);
  const adentro = conCuarentena ? rojasTodas.filter((n) => Object.prototype.hasOwnProperty.call(rep.quarantined, n)) : [];
  const rojas = rojasTodas.filter((n) => !adentro.includes(n));
  const edad = (n) => { const d = Date.parse(`${(rep.quarantined[n] || {}).since}T00:00:00Z`); return Number.isNaN(d) ? null : Math.max(0, Math.floor((Date.now() - d) / 86400000)); };
  const MAX_CUARENTENA = 3;
  const viejas = adentro.map((n) => ({ n, dias: edad(n) })).sort((a, b) => (b.dias || 0) - (a.dias || 0));
  const problemasCuarentena = conCuarentena && Array.isArray(rep.quarantineProblems) ? rep.quarantineProblems.length : 0;
  const enCuarentena = (adentro.length
    ? ` · en cuarentena (no cuentan): ${adentro.length} — ${viejas.slice(0, MAX_CUARENTENA).map(({ n, dias }) => `${limpio(n)} (${dias === null ? 'edad ilegible' : `${dias} día(s)`}, dueño ${limpio((rep.quarantined[n] || {}).owner || '?', 60)})`).join(' · ')}`
      + (adentro.length > MAX_CUARENTENA ? ` · y ${adentro.length - MAX_CUARENTENA} más` : '') : '')
    + (problemasCuarentena ? ` · ⚠️ la cuarentena tiene ${problemasCuarentena} entrada(s) sin dueño o sin fechas: no excusan nada` : '');
  // nombres y motivos salen de la foto publicada: van saneados a la pantalla (una línea, sin caracteres de control)
  const conMotivo = rojas.map((n) => (typeof motivos[n] === 'string' && motivos[n]
    ? `${limpio(n)} (${motivos[n].length > 140 ? `${limpio(motivos[n], 139)}…` : limpio(motivos[n], 140)})` : limpio(n)));
  const porMotivo = new Map();
  for (const n of noMedidas) {
    const m = typeof motivos[n] === 'string' && motivos[n] ? limpio(motivos[n].replace(/^no medida:\s*/, ''), 140) : 'sin motivo anotado';
    porMotivo.set(m, (porMotivo.get(m) || 0) + 1);
  }
  const sinMedir = [...porMotivo].map(([m, cuantas]) => `${cuantas} suite(s) no medidas: ${m}`).join(' · ');
  const cola = horas !== null && horas >= 2 ? ' · es lo que vio el nocturno, no una medición de ahora: si se arregló después, esto no lo sabe' : '';
  if (!rojas.length && sinMedir) {
    return [`🟡 suites de prueba nocturnas (foto del ${fecha}${cuando}): no medido — ${sinMedir}; la noche quedó incompleta: no son rojas ni verdes`
      + enCuarentena + ' · detalle: scripts/controls-bench/ultimo-suites.json' + cola + foto.nota];
  }
  if (!rojas.length) {
    // todas las rojas están en cuarentena: verde sólo con la noche entera, como la rama sin rojas (corrió al menos una
    // suite y ninguna de la foto anterior desapareció); las de adentro se dicen igual
    const corridas = Array.isArray(rep.ran) ? rep.ran.length : (Number(rep.corridas) || 0);
    const idas = Array.isArray(rep.disappeared) ? rep.disappeared.length : 0;
    if (!corridas || idas) {
      return [`🟡 suites de prueba nocturnas (foto del ${fecha}${cuando}): no medido — ${idas ? `${idas} suite(s) de la foto anterior no corrieron` : 'la foto no dice que haya corrido ninguna suite'}, la noche no está completa: ningún rojo nuevo entre las medidas no es verde`
        + enCuarentena + ' · detalle: scripts/controls-bench/ultimo-suites.json' + cola + foto.nota];
    }
    return [`✅ suites de prueba nocturnas (foto del ${fecha}${cuando}): ningún rojo nuevo${enCuarentena}`
      + ' · detalle: scripts/controls-bench/ultimo-suites.json' + cola + foto.nota];
  }
  // El aviso viaja en cada arranque: nombra las tres primeras con su motivo y cuenta el resto; la lista entera está en
  // el reporte. Con 22 rojas, la línea entera pesaba ~8.600 bytes en cada sesión de cada máquina.
  const MAX_ROJAS = 3;
  const nombradas = conMotivo.slice(0, MAX_ROJAS).join(' · ') + (rojas.length > MAX_ROJAS ? ` · y ${rojas.length - MAX_ROJAS} más` : '');
  return [`🔴 suites de prueba nocturnas (foto del ${fecha}${cuando}): ${rojas.length} ${conCuarentena ? 'rojo(s) nuevo(s), fuera de cuarentena' : 'en rojo'} — ${nombradas}`
    + (sinMedir ? ` · 🟡 ${sinMedir}` : '') + enCuarentena + ' · detalle: scripts/controls-bench/ultimo-suites.json' + cola + foto.nota,
  ...desdeLaUltimaVerde(rojas.slice(0, MAX_ROJAS), rep, foto)];
}

// ── Qué entró desde la última noche verde de cada suite roja ────────────────────────────────────────────────────────
// Cada pedido corre sólo las suites que nombran lo que tocó (scripts/ci/suites-for-change.js --direct); lo que rompe
// por un camino indirecto lo ve la noche. Para saber a quién le toca, la línea de abajo nombra los pedidos del privado
// que entraron a main desde la última foto en que esa suite estaba verde, y el rango del público con su enlace. Sólo en
// la máquina que lee las fotos de su clon de mantenimiento (ahí está la historia); sin una noche verde en las últimas
// HISTORIA_NOCHES fotos, si git no contesta o si se pasa de TOPE_MS en total (el arranque no espera), no agrega nada.
// El rango va de la foto verde a la roja, por la hora en que cada una se guardó: un pedido que entró mientras corría la
// noche puede caer en la noche siguiente. Por eso la línea lo dice, y cuenta también los commits directos a main.
const HISTORIA_NOCHES = 12;
const TOPE_MS = 4000;
const TOPE_PEDIDOS = 5;
function desdeLaUltimaVerde(rojas, rep, foto) {
  if (!foto.espera || !NOCHE || !rojas.length) return [];
  const { spawnGit } = require('../lib/clean-git-env.js');
  const hasta = Date.now() + TOPE_MS;
  let agotado = false;
  const git = (args) => {
    const resta = hasta - Date.now();
    if (resta <= 0) { agotado = true; return null; }
    const r = spawnGit(String(NOCHE.dir), args, { timeout: resta, maxBuffer: 16 * 1024 * 1024 });
    if (r.status !== 0) { agotado = agotado || Date.now() >= hasta; return null; }
    return String(r.stdout);
  };
  const ARCHIVO = 'scripts/controls-bench/ultimo-suites.json';
  const log = git(['log', 'origin/main', '--format=%H', `-n${HISTORIA_NOCHES}`, '--', ARCHIVO]);
  const shas = log ? log.split('\n').filter(Boolean) : [];
  if (shas.length < 2) return [];
  const fotos = new Map();
  const fotoEn = (sha) => {
    if (!fotos.has(sha)) {
      let j = null;
      const t = git(['show', `${sha}:${ARCHIVO}`]);
      try { j = t ? JSON.parse(t) : null; } catch (_) { j = null; }
      fotos.set(sha, j && typeof j === 'object' ? j : null);
    }
    return fotos.get(sha);
  };
  let url = null;
  try { url = String(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'setup', 'public-remotes.json'), 'utf8')).remotes[0] || '').replace(/\.git$/, '') || null; } catch (_) { url = null; }
  const corto = (c) => String(c).slice(0, 7);
  const comun = (j) => (j && j.harness && /^[0-9a-f]{7,40}$/.test(String(j.harness.commit)) ? String(j.harness.commit) : null);
  const out = [];
  for (const suite of rojas) {
    const verde = shas.slice(1).find((sha) => {
      const j = fotoEn(sha);
      return j && Array.isArray(j.ran) && j.ran.includes(suite) && !(j.failures || []).includes(suite);
    });
    if (agotado) return [];
    if (!verde) continue;
    // los commits de main entre las dos fotos: los merges dan los números de pedido; los demás (salvo los que guardan la
    // propia foto) son commits directos. Si git no contesta, la línea no se escribe: «ningún pedido» sería falso.
    const commits = git(['log', '--first-parent', '--format=%H%x09%P%x09%s', `${verde}..${shas[0]}`]);
    if (commits === null) { if (agotado) return []; continue; }
    const filas = commits.split('\n').filter(Boolean).map((l) => { const [h, p, ...s] = l.split('\t'); return { h, merge: p.trim().split(/\s+/).length > 1, s: s.join('\t') }; });
    // del más viejo al más nuevo (git log da primero el último)
    const prs = [...new Set(filas.filter((f) => f.merge).flatMap((f) => [...f.s.matchAll(/pull request (\d+)/gi)].map((m) => m[1])))].reverse();
    // las fotos mismas no son cambios: se guardan en commits propios de la noche
    const directos = filas.filter((f) => !f.merge && !shas.includes(f.h) && !/\[nocturno\]/i.test(f.s)).length;
    const antes = comun(fotoEn(verde));
    const ahora = comun(rep);
    const publico = antes && ahora && antes !== ahora
      ? (url ? `${url}/compare/${corto(antes)}...${corto(ahora)}` : `${corto(antes)}...${corto(ahora)}`) : null;
    const fecha = limpio(String((fotoEn(verde) || {}).ts || '').slice(0, 10)) || '?';
    // los últimos TOPE_PEDIDOS y cuántos más; la lista entera, con el comando que la da (una suite roja hace días traía
    // ~180 números en cada arranque)
    const ultimos = prs.slice(-TOPE_PEDIDOS);
    const resto = prs.length - ultimos.length;
    const lista = !prs.length ? 'ningún pedido' : `${ultimos.join(', ')}${resto
      ? ` y ${resto} más (la lista entera: git -C ${limpio(NOCHE.dir, 200)} log --first-parent --merges --oneline ${corto(verde)}..${corto(shas[0])})` : ''}`;
    out.push(`   ↳ ${limpio(suite)} — entró desde su última noche verde (${fecha}): privado: ${lista}`
      + (directos ? `${resto ? ',' : ''} y ${directos} commit(s) directo(s) a main` : '')
      + (publico ? ` · público: ${limpio(publico, 200)}` : ''));
  }
  // la advertencia vale para todas las líneas: va una vez, al final
  if (out.length) out[out.length - 1] += ' · por la hora en que se guardó cada foto: un pedido que entró mientras corría la noche puede caer en la siguiente';
  return out;
}

function estadoDelBancoNocturno() {
  const foto = fotoDelBanco();
  const rep = foto.rep;
  if (!rep) return foto.espera ? [sinFoto('banco de controles nocturno', foto)] : [];
  const t = rep.ts ? Date.parse(rep.ts) : NaN;
  const fecha = rep.ts ? limpio(String(rep.ts).slice(0, 10)) : '?';
  const dias = isNaN(t) ? null : Math.floor((Date.now() - t) / 86400000);
  if (isNaN(t) || (Date.now() - t) > BANCO_VEJEZ_MS) {
    // la foto venció, pero la copia del clon de mantenimiento no se trae desde antes: no prueba que no corrió
    const vieja = copiaVieja(foto, t);
    if (vieja) return [`🟠 banco de controles nocturno: no sé si corrió — su última foto es del ${fecha} y ${vieja}${foto.nota}`];
    // 🔴 Se denuncia y NO se muestran los números: una foto vieja hace perseguir rojos que
    // quizá ya se arreglaron, o tranquiliza con un verde que ya no es de hoy.
    return [`🔕 el banco de controles NOCTURNO NO ESTÁ CORRIENDO desde el ${fecha}`
      + (dias === null ? ' (fecha ilegible)' : ` (hace ${dias} día(s))`)
      + ' — sus números no se muestran a propósito: no son el estado de hoy'
      + ' · revisar el pipeline "Banco de controles (nocturno)" en Azure DevOps' + foto.nota];
  }
  if (delFuturo(foto, t)) return [`🟡 banco de controles nocturno: la foto dice ser del ${fecha}, posterior a hoy — no se lee como el estado de la noche${foto.nota}`];
  // Los contadores salen de la foto y van a la pantalla: tienen que ser NÚMEROS. Un texto en su lugar no se imprime ni se
  // suma (una cadena volvía «rojos» una cadena y forzaba la línea, con lo que trajera): la foto no se puede leer.
  const contadores = ['failed', 'parityBreaks', 'baselineRegressions', 'nomedido'];
  if (contadores.some((k) => rep[k] !== undefined && rep[k] !== null && !(typeof rep[k] === 'number' && Number.isFinite(rep[k])))) {
    return [`🔴 banco de controles nocturno (${fecha}): la foto trae contadores que no son números — no se puede leer${foto.nota}`];
  }
  const rojos = (rep.failed || 0) + (rep.parityBreaks || 0) + (rep.baselineRegressions || 0);
  const nm = rep.nomedido || 0;
  const sinBase = rep.sinLineaDeBase ? ' · regresiones sin comparar: no había línea de base legible' : '';
  if (sinBase && rojos === 0 && nm === 0) return [`🟡 banco de controles nocturno (${fecha}): ${Number(rep.ran) || 0} caso(s), sin rojos${sinBase}${foto.nota}`];
  if (rojos === 0 && nm === 0) {
    if (!foto.espera) return [];   // fresco y limpio: silencio, como siempre
    // En la máquina que espera los nocturnos habla igual, y dice ✅ sólo si la foto dice que corrió algún caso:
    // un banco de cero casos también tiene cero rojos.
    const casos = Number(rep.ran) || 0;
    return [casos > 0
      ? `✅ banco de controles nocturno (${fecha}): ${casos} caso(s), sin rojos${foto.nota}`
      : `🟡 banco de controles nocturno (${fecha}): la foto no dice que haya corrido ningún caso — no es verde${foto.nota}`];
  }
  // La foto junta dice por qué; una de antes de juntar sólo pudo quedar sin medir por el tiempo.
  const motivos = rep.nomedidoPorMotivo && typeof rep.nomedidoPorMotivo === 'object'
    ? Object.entries(rep.nomedidoPorMotivo).filter(([, n]) => typeof n === 'number' && n > 0).sort((a, b) => b[1] - a[1])
      .map(([m, n]) => `${n}: ${limpio(m)}`).join(' · ')
    : '';
  return [`${rojos ? '🔴' : '🟡'} banco de controles nocturno (${fecha}): ${rep.failed || 0} rojos`
    + ` · paridad rota ${rep.parityBreaks || 0} · regresiones ${rep.baselineRegressions || 0}`
    + (nm ? ` · 🟡 ${nm} NO MEDIDO(s) (${motivos || 'se les agotó el tiempo'} — la ejecución no está completa)` : '')
    + sinBase + ' · detalle: scripts/controls-bench/ultimo-banco.json' + foto.nota];
}

// ── ¿El sello diario lo escribió el JOB, o una mano? ─────────────────────────
// Los frenos diarios se gatean por un archivo-sello con la fecha (`*-last-run`): si dice hoy, la
// suite no corre. Con `echo $(date +%F) > ~/.tycon/state/bash-tests-last-run`
// se saltea la tanda del día sin error y sin rastro, sobre el estado local.
// La detección usa lo que el flujo legítimo YA produce: el job escribe SIEMPRE su reporte en
// .bench/ ANTES del sello, así que un sello de hoy con reporte viejo (o sin reporte) no salió del
// job. No se bloquea nada: se grita acá, que es el canal donde ya se cobran los rojos del banco.
function selloSinReporte(stampPath, reportPath, etiqueta) {
  let sello = '';
  try { sello = fs.readFileSync(stampPath, 'utf8').trim(); } catch { return null; }
  const hoy = new Date().toISOString().slice(0, 10);
  // `.slice(0,10)`: los sellos diarios guardan `YYYY-MM-DD` y el del examen un timestamp ISO
  // completo (marca el INSTANTE en que terminó, no el día que le tocaba).
  if (sello.slice(0, 10) !== hoy) return null;          // sello viejo: mañana corre igual, no hay salto
  const rep = readJson(reportPath);
  const tsRep = rep && rep.ts ? String(rep.ts).slice(0, 10) : null;
  if (tsRep === hoy) return null;                       // el job corrió hoy: sello legítimo
  return `${etiqueta}: el sello de HOY (${stampPath.replace(process.env.HOME || '', '~')}) no lo escribió el job — ` +
    (tsRep ? `su reporte es del ${tsRep}` : 'no hay reporte suyo en .bench/') +
    '. La suite de hoy NO corrió y algo la selló igual. Borrá el sello para que corra: rm <sello>';
}

/**
 * ¿El examen de los 28 revisores está corriendo?
 *
 * 🔴 Este aviso habla aunque no haya fallas, y lee también el reporte que viaja por git (`.bench/` lo ignora git).
 * Sin eso, el resultado del examen no sale de la máquina que lo corrió, y "no corrió" y
 * "corrió verde hace nueve días" son el mismo silencio: una
 * foto vieja mostrada sin fecha se lee como el estado de esta semana.
 *
 * Devuelve las líneas a decir. Vacío = hay una medición completa y fresca, y no tenía rojos:
 * ése es el único silencio legítimo.
 */
function estadoDelExamen(benchDir) {
  const lineas = [];
  if (examenSinMaquinaDesignada()) return lineas;   // nadie corre el examen: no hay nada que denunciar
  if (!EXAMEN) {
    lineas.push('examen de revisores: no pude evaluar si está corriendo (falta scripts/controls-bench/periodic-exam.js — ¿clon desactualizado?)');
    return lineas;
  }
  // el más nuevo entre el del disco (o el guardado en esta máquina) y el publicado
  const cuando = (r) => { const x = r && r.ts ? Date.parse(r.ts) : NaN; return Number.isFinite(x) ? x : -Infinity; };
  const local = readJson(RUTA_EXAMEN);
  const publicado = EXAMEN_PUBLICADO && EXAMEN_PUBLICADO.rep;
  const rep = cuando(publicado) > cuando(local) ? publicado : local;
  const t = rep && rep.ts ? Date.parse(rep.ts) : NaN;
  const fecha = rep && rep.ts ? limpio(rep.ts, 10) : null;
  const dias = isNaN(t) ? null : Math.floor((Date.now() - t) / 86400000);

  // El por qué del último intento, si es posterior a la última medición completa: sin él la denuncia dice que no corre
  // pero no por qué, y el motivo ya está escrito en la máquina (lo limpia de secretos quien lo escribe)
  const ultimoIntento = () => {
    const i = readJson(path.join(benchDir, 'examen-intento.json'));
    const ti = i && i.ts ? Date.parse(i.ts) : NaN;
    if (!i || i.estado === 'completo' || !i.motivo || isNaN(ti) || (!isNaN(t) && rep && rep.estado === 'completo' && ti <= t)) return '';
    // el motivo lo escribió otro proceso: sin caracteres de control ni de dirección, que partirían o disfrazarían la línea
    return ` · último intento ${limpiarLinea(String(i.ts).slice(0, 10), 10)}: ${limpiarLinea(i.motivo, 520)}`;
  };
  const completo = Boolean(rep && rep.estado === 'completo' && !isNaN(t));
  const vencido = completo && (Date.now() - t) > EXAMEN.VEJEZ_MS;
  // Sin una medición vigente, se acusa al examen sólo si se pudo leer lo publicado y la copia del clon es posterior al
  // vencimiento: si no, puede haber una más nueva que esta máquina no ve, y se dice cuál de las dos cosas pasó
  let duda = null;
  let traer = null;
  if ((!completo || vencido) && EXAMEN_PUBLICADO) {
    duda = EXAMEN_PUBLICADO.duda;
    if (!duda) {
      duda = EXAMEN_PUBLICADO.ND.copyAfter(LUGAR_EXAMEN.repo, completo ? t + EXAMEN.VEJEZ_MS : Date.now() - EXAMEN.VEJEZ_MS);
      if (duda) traer = EXAMEN_PUBLICADO.ND.fetchHint(LUGAR_EXAMEN.repo);
    }
  }
  if (duda) {
    lineas.push(`🟠 examen de revisores: no sé si corrió — ${limpio(duda, 300)}; `
      + (completo ? `la última medición completa que veo es del ${fecha}` : 'no veo ninguna medición completa') + ultimoIntento());
    if (traer) lineas.push(traer);
  } else if (!completo) {
    lineas.push('🔕 el examen de los revisores NO ESTÁ CORRIENDO: no hay ninguna medición completa registrada'
      + ' · diagnóstico: node scripts/controls-bench/periodic-exam.js --dry-run' + ultimoIntento());
  } else if (vencido) {
    // 🔴 Se denuncia y NO se muestran los números: una foto de hace 9 días no es el estado de
    // esta semana, y mostrarla hace perseguir rojos que quizá ya arregló lo que vino después.
    lineas.push(`🔕 el examen de los revisores NO ESTÁ CORRIENDO desde el ${fecha} (hace ${dias} días)`
      + ` — sus números no se muestran a propósito: no son el estado de esta semana`
      + ` · diagnóstico: node scripts/controls-bench/periodic-exam.js --dry-run` + ultimoIntento());
  } else {
    // 🔴 `erroresDeCorrida` y `skippedMcp` CUENTAN. Sin contarlos, un
    // reporte fresco y "completo" con 30 casos caídos en error de corrida, y los otros contadores
    // en cero, no imprimiría absolutamente nada — silencio, o sea verde. Y los casos salteados por un
    // servidor MCP ausente tampoco se pueden perder: el propio examen los llama "constancia, no verde".
    // La rama hermana de este mismo archivo (la de los reportes locales) ya usa `failed`,
    // que sí los incluye.
    const errores = rep.erroresDeCorrida || 0;
    const salteados = rep.skippedMcp || 0;
    // 🔴 LAS FUGAS TAMBIÉN SE DENUNCIAN. Con el desglose, un examen que se
    // escapa del corral deja `criterio` en cero — y sin esta línea el aviso queda callado
    // sobre corridas que NO quedaron aisladas, o sea que canta verde una corrida no medida.
    // Es el mismo error que la nota de arriba documenta para `erroresDeCorrida`, con otro nombre.
    const fugas = rep.fugas || 0;
    // con una ejecución por caso, el examen repite los rojos de criterio: ahí sí se sabe cuáles son inestables (los que
    // acertaron de entrada no se repiten, y su inestabilidad sigue sin medir). El número sale de la repetición misma, no
    // del contador de arriba (un recuento a mano lo vuelve a «no medido»), y sólo si alguno se pudo repetir
    const rp = rep.repeticion && typeof rep.repeticion.repetidos === 'number' ? rep.repeticion : null;
    const rpMedida = rp && Number(rp.inestables || 0) + Number(rp.siguen || 0) > 0;
    const inestablesN = rpMedida ? Number(rp.inestables || 0) : (rep.inestables || 0);
    const rojos = (rep.criterio || 0) + inestablesN + (rep.paridadReal || 0)
      + (rep.baselineRegressions || 0) + errores + salteados + fugas;
    // Lo que esta corrida NO pudo medir se dice con esas palabras, nunca "0". No suma
    // rojos —no dice nada del revisor— y NO fuerza la línea: un examen fresco y sin rojos sigue
    // callado (caso `quiet-examen-fresco-y-verde` del banco). Con el chequeo de vida estos dos
    // rubros quedan sin medir en TODA corrida, por diseño; hablar por eso sería una línea en cada
    // arranque para siempre, y un aviso que sale siempre se ignora. El silencio no afirma nada;
    // lo que afirmaría algo es el 0, y ése no se imprime ni cuando la línea sale (T50, T54).
    const nm = rubrosNoMedidos({ tool: rep.tool, runs: rep.runs });
    const sinRepetir = rp && rp.sin_repetir ? ` (${rp.sin_repetir} rojo(s) no se pudieron repetir)` : '';
    const inestables = nm.inestables && rpMedida
      ? `${inestablesN} inestables de ${rp.repetidos} que fallaron y se repitieron${sinRepetir}`
      : nm.inestables
        ? `inestables NO MEDIDOS (${nm.inestables})${sinRepetir}`
        : `${rep.inestables || 0} inestables (cambia de opinión entre ejecuciones)`;
    const paridad = nm.paridad
      ? `paridad NO MEDIDA (${nm.paridad})`
      : `paridad rota ${rep.paridadReal || 0}`;
    if (rojos > 0) {
      lineas.push(`examen de revisores (${fecha}, hace ${dias} día(s), máquina ${rep.maquina || '?'}):`
        + ` ${rep.criterio || 0} de criterio (el revisor razona mal) · ${inestables}`
        + ` · ${paridad} · regresiones ${rep.baselineRegressions || 0}`
        + (fugas ? ` · 🚧 ${fugas} ejecuciones que se escaparon del corral (NO están medidas: el veredicto depende de qué tiene el dev en el disco)` : '')
        + (errores ? ` · ${errores} en error de ejecución (no llegaron a correr — esa parte del examen NO está medida)` : '')
        + (salteados ? ` · ${salteados} salteados por MCP ausente (constancia, no verde)` : ''));
    }
  }

  // Las corridas ACOTADAS son información complementaria, jamás el estado general (AC 13b). Sólo
  // se nombran si ya estamos hablando del examen: si no, serían ruido en una mañana tranquila.
  if (lineas.length) {
    try {
      for (const f of fs.readdirSync(benchDir).filter((x) => /^advisors-.*-parcial-.*\.json$/.test(x))) {
        const p = readJson(path.join(benchDir, f));
        if (!p) continue;
        lineas.push(`   ℹ️ hay además una ejecución PARCIAL (${p.model ? `con ${p.model}, ` : ''}${(p.only || []).join(', ') || 'alcance acotado'}, ${String(p.ts || '').slice(0, 10)})`
          + ' — es complementaria; no dice nada de los revisores que no cubrió');
      }
    } catch { /* sin .bench/, nada que agregar */ }
  }
  return lineas;
}

// El nocturno lleva las entradas a main cerca de las 07:15 UTC; lo publicado después espera a la noche siguiente.
// 36 h cubren una noche perdida por la hora, no dos.
const PLAZO_DEL_NOCTURNO_MS = 36 * 60 * 60 * 1000;
/**
 * ¿Viajaron los resultados de la noche? (scripts/lib/result-travel.js). Una línea por pieza que no pudo publicar; y de lo
 * publicado, lo que `carried.json` de `origin/main` del clon dice rechazado, o que no llegó a main en el plazo. Sin salir
 * a la red: con la copia del clon anterior al plazo, no se sabe, y se dice con el comando para traerla.
 */
function estadoDelViaje() {
  // Sin la librería calla: el aviso y la librería viajan juntos, y los casos del banco copian el aviso solo y esperan
  // silencio (scripts/controls-bench/cases/hooks/08-bench-notice.json).
  if (!VIAJE) return [];
  const QUE = 'resultados de la noche';
  const st = VIAJE.readStatus();
  if (st.state === 'missing') return [];
  if (st.state === 'unreadable') return [`🟠 ${QUE}: no sé si viajaron — no puedo leer ${limpio(st.path, 300)} (${limpio(st.why)})`];
  let ND = null;
  try { ND = require(path.join(__dirname, '..', 'lib', 'night-data.js')); } catch { /* clon viejo */ }
  const dir = LUGAR_EXAMEN && LUGAR_EXAMEN.repo;
  let llevados = null;
  const leerLlevados = () => {
    if (llevados) return llevados;
    if (!ND || !dir) return (llevados = { state: 'unknown', why: 'no sé cuál es el clon de mantenimiento' });
    const r = ND.readPublished(dir, VIAJE.CARRIED);
    if (r.from !== 'published') return (llevados = { state: 'unknown', why: r.why || 'no pude leer lo publicado' });
    if (r.state === 'missing') return (llevados = { state: 'ok', entries: {} });
    try {
      const d = JSON.parse(r.text);
      return (llevados = { state: 'ok', entries: d && d.entries && typeof d.entries === 'object' ? d.entries : {} });
    } catch { return (llevados = { state: 'unknown', why: `${VIAJE.CARRIED} de main no es JSON` }); }
  };
  const lineas = [];
  for (const [pieza, nombre] of Object.entries(VIAJE.PIECES)) {
    const p = st.pieces[pieza];
    if (!p || typeof p !== 'object') continue;
    if (p.ok === false) {
      lineas.push(`🔴 ${QUE}: ${nombre} no se pudo publicar (${limpio(String(p.at || '?').slice(0, 10), 10)}): ${limpiarLinea(p.motivo || 'sin motivo', 300)}`
        + ` — lo medido quedó guardado en ${limpio(path.join(VIAJE.rootDir(), pieza), 300)}`);
      continue;
    }
    if (!p.entry || !p.publishedAt) continue;
    const t = Date.parse(p.publishedAt);
    const fecha = limpio(String(p.publishedAt).slice(0, 10), 10);
    const c = leerLlevados();
    const e = c.entries && c.entries[p.entry];
    if (e && e.status === 'carried') continue;
    if (e && e.status === 'rejected') {
      lineas.push(`🔴 ${QUE}: ${nombre} (publicado el ${fecha}) no entró a main: ${limpiarLinea(e.reason || 'sin motivo', 200)} — el nocturno rechazó su entrada`);
      continue;
    }
    if (Number.isNaN(t) || Date.now() - t <= PLAZO_DEL_NOCTURNO_MS) continue;
    const vieja = c.state === 'ok' ? ND.copyAfter(dir, t + PLAZO_DEL_NOCTURNO_MS) : c.why;
    if (vieja) {
      lineas.push(`🟠 ${QUE}: no sé si ${nombre} (publicado el ${fecha}) llegó a main — ${limpio(vieja, 200)}`);
      if (ND && dir) lineas.push(ND.fetchHint(dir));
      continue;
    }
    lineas.push(`🔴 ${QUE}: ${nombre} se publicó el ${fecha} y no llegó a main en 36 h — revisar el trabajo NightResults del pipeline "Banco de controles (nocturno)"`);
  }
  return lineas;
}

// 🔴 El examen se evalúa Y SE IMPRIME acá arriba, en su propio `try`, ANTES de tocar nada del
// banco. Todo lo de abajo vive dentro de un único bloque que atrapa cualquier error y se calla
// (fail-open: un aviso jamás puede romper el arranque de sesión) — así que si la denuncia del
// examen se computara ahí adentro, un reporte corrupto de OTRO control, o un permiso mal puesto,
// la borraría sin dejar rastro: un fallo silencioso, justo lo que esta pieza evita.
// Su reporte además vive FUERA de `.bench/`, así que una
// máquina que nunca corrió el banco igual tiene que enterarse de que el examen se detuvo.
try {
  for (const l of estadoDelExamen(BENCH)) console.log(l);
} catch (e) {
  console.log(`examen de revisores: no pude evaluar si está corriendo (${limpio(e && e.message)}) — asumilo NO medido`);
}

// Main roto en esta máquina (skills/tycon-pipeline/scripts/lib/main-check.js): una línea por registro abierto en
// `<estado>/main-check/*.json`, leídos sin cargar ese guion. Un archivo que no se deja leer se dice: no medido no es «sin
// main roto». Cerrado el registro (main pasó), deja de salir. Va en su propio `try`, como el examen.
function estadoDeMainRoto() {
  const dir = path.join(stateDirOf(require('os').homedir()), 'main-check');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort(); } catch { return []; }
  const out = [];
  for (const f of files) {
    let s;
    try { s = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { out.push(`🟡 main roto: no pude leer ${limpio(f, 80)} (${limpio(e && e.message, 80)}): no medido`); continue; }
    const repo = limpio(s && s.repo ? path.basename(String(s.repo)) : f.replace(/-[0-9a-f]{8}\.json$/, ''), 80);
    for (const r of Array.isArray(s && s.broken) ? s.broken : []) {
      if (!r || r.closed) continue;
      const d = new Date(r.since);
      const hh = Number.isNaN(d.getTime()) ? '??:??' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      const suites = (Array.isArray(r.suites) ? r.suites : []).map((x) => path.basename(String(x))).join(', ');
      const n = Array.isArray(r.waiting) ? r.waiting.length : 0;
      const arreglo = r.fix && r.fix.pr ? `pedido #${limpio(r.fix.pr, 12)}` : r.fix && r.fix.session ? `lo tomó ${limpio(String(r.fix.session).slice(0, 8), 8)}, sin pedido` : 'nadie lo tomó';
      out.push(`🔴 main roto en ${repo} desde ${hh} (${limpio(r.id, 20)}): ${limpio(suites)}; esperan ${n} sesiones; arreglo: ${arreglo}`);
    }
  }
  return out;
}
try {
  for (const l of estadoDeMainRoto()) console.log(l);
} catch (e) {
  console.log(`main roto: no pude evaluar los registros (${limpio(e && e.message)}) — asumilo NO medido`);
}
// Lo mismo con el viaje de los resultados de la noche: su estado vive en la carpeta de estado, no en .bench/, y se dice
// aunque esta máquina no tenga .bench/.
try {
  for (const l of estadoDelViaje()) console.log(l);
} catch (e) {
  console.log(`resultados de la noche: no pude evaluar si viajaron (${limpio(e && e.message)}) — asumilo NO medido`);
}
if (NOCTURNOS) {
  try {
    for (const l of estadoDelBancoNocturno()) console.log(l);
  } catch (e) {
    console.log(`banco nocturno: no pude evaluar si está corriendo (${limpio(e && e.message)}) — asumilo NO medido`);
  }
  try {
    for (const l of estadoDeLasSuitesNocturnas()) console.log(l);
  } catch (e) {
    console.log(`suites nocturnas: no pude evaluar si están corriendo (${limpio(e && e.message)}) — asumilo NO medido`);
  }
  try {
    for (const l of estadoDeLasConstancias()) console.log(l);
  } catch (e) {
    console.log(`constancias del dueño que salieron de main: no pude evaluarlas (${limpio(e && e.message)}) — asumilo NO medido`);
  }
}

try {
  const problems = [];
  // sin .bench/ no hay nada que cobrar… salvo el reporte de paridad, que en una versión bajada vive en la carpeta del
  // estado y el árbol bajado no trae .bench/ (git lo ignora): salir acá lo callaría para siempre
  const parityElsewhere = Boolean(PARITY_REPORT && path.dirname(PARITY_REPORT) !== BENCH && fs.existsSync(path.dirname(PARITY_REPORT)));
  if (!fs.existsSync(BENCH) && !parityElsewhere) process.exit(0);
  {
    const os = require('os');
    const ST = path.join(stateDirOf(os.homedir()));
    // Los 4 sellos diarios y el reporte que cada job deja. Las dos suites EN LÍNEA (backfill y
    // matriz) dejan también reporte para poder entrar acá: sin reporte, un sello
    // escrito a mano en ésas sería indetectable.
    for (const [stamp, rep, tag] of [
      ['bash-tests-last-run', 'bash-tests.json', 'suites bash diarias'],
      ['bash-tests-semanal-last-run', 'bash-tests-semanal.json', 'suites bash semanales (las caras: vacuidad del banco)'],
      ['controls-bench-last-run', 'last-run-claude.json', 'banco de controles'],
      ['backfill-tests-last-run', 'backfill-tests.json', 'suite diaria de descubrimiento y lints'],
      ['matrix-tests-last-run', 'matrix-tests.json', 'suite de la matriz runtime'],
    ]) {
      const w = selloSinReporte(path.join(ST, stamp), path.join(BENCH, rep), tag);
      if (w) problems.push(w);
    }
    // El sello del examen periódico juega el mismo juego, pero su reporte vive FUERA de .bench/
    // (tiene que viajar por git). Sellar a mano acá se robaría un turno del examen entero.
    const we = selloSinReporte(path.join(ST, 'periodic-exam-last-run'), RUTA_EXAMEN, 'examen de revisores');
    if (we) problems.push(we);
  }
  // los reportes de .bench/, y el de paridad desde donde lo escribe su productor (si es otro lugar): se suma a la lista
  // con su nombre; si en .bench/ quedó uno viejo con el mismo nombre, manda el del productor
  const reportFiles = (fs.existsSync(BENCH) ? fs.readdirSync(BENCH) : []).filter((x) => x.endsWith('.json')).map((f) => [f, path.join(BENCH, f)]);
  if (PARITY_REPORT && path.dirname(PARITY_REPORT) !== BENCH && fs.existsSync(PARITY_REPORT)) {
    const i = reportFiles.findIndex(([f]) => f === 'harness-parity.json');
    if (i >= 0) reportFiles.splice(i, 1);
    reportFiles.push(['harness-parity.json', PARITY_REPORT]);
  }
  // …y los del disparo real (live-fire-*.json), que se escriben en esa misma carpeta del productor:
  // en una versión bajada quedarían en .bench/ del árbol, que cada actualización reemplaza entero, y el rojo se iría con él
  if (PARITY_REPORT && path.dirname(PARITY_REPORT) !== BENCH) {
    const dir = path.dirname(PARITY_REPORT);
    let names = [];
    try { names = fs.readdirSync(dir).filter((x) => /^live-fire-.*\.json$/.test(x)); } catch (e) { if (e && e.code !== 'ENOENT') problems.push(`no pude leer ${dir} (${e.code || e.message}): los reportes del disparo real NO se miraron`); }
    for (const f of names) {
      const i = reportFiles.findIndex(([n]) => n === f);
      if (i >= 0) reportFiles.splice(i, 1);
      reportFiles.push([f, path.join(dir, f)]);
    }
  }
  for (const [f, file] of reportFiles) {
    const r = readJson(file);
    if (!r) continue;
    if (/^last-run-.*-parcial-.*\.json$/.test(f)) {
      // Corrida ACOTADA del banco determinista (`--only`): NO es el estado general, y muchas son
      // experimentos con el arreglo desactivado a propósito, que dejan rojos
      // deliberados en el disco, con días de antigüedad, y el arranque los mostraría
      // como si fueran del banco. Mismo criterio que las
      // acotadas del examen: complementarias, no estado.
      continue;
    }
    if (/^advisors-.*-parcial-.*\.json$/.test(f)) {
      // Corrida ACOTADA: la trata `estadoDelExamen()` como información complementaria. Acá se
      // saltea a propósito — si cayera en el brazo de abajo, tres revisores en verde se mostrarían
      // con la misma cara que la foto de los 28, que es justo el error a evitar.
      // (Y si cayera en el brazo de "kind desconocido", gritaría en cada arranque.)
      continue;
    }
    if (r.kind === 'examen-periodico-intento') {
      // Un intento que no terminó NO es un verde y NO es una medición: es un "no pude mirar".
      // `no-viajo` es un intento de antes de la rama de resultados: midió bien. Que un resultado no viajó lo dice ahora la
      // línea de los resultados de la noche; acá no es «incompleto».
      if (r.estado === 'no-viajo') continue;
      if (r.estado !== 'completo') {
        problems.push(`el examen de revisores quedó INCOMPLETO (${String(r.ts || '').slice(0, 16)}): ${r.motivo || 'sin motivo registrado'}`
          + ` — es una ejecución que NO midió, no un resultado`);
      }
      continue;
    }
    if (f.startsWith('last-run-') || f.startsWith('advisors-')) {
      // 🔴 Una foto LOCAL más vieja que el nocturno no se muestra: como el banco
      // corre en Azure DevOps, el `last-run-*.json` de esta máquina es lo que quedó de la última
      // vez que alguien lo corrió a mano — y sin lanzamiento local, ese archivo va a
      // envejecer para siempre gritando rojos que el nocturno ya dio por arreglados. Sólo se
      // muestra si es MÁS NUEVO que el nocturno (una corrida a mano de hoy sí es información).
      if (f.startsWith('last-run-') && BANCO_TS !== null && r.ts && Date.parse(r.ts) < BANCO_TS) continue;
      // 🔴 Los NO MEDIDOS también hablan. Son casos a los que se les agotó el
      // tiempo dos veces: no son rojos —no dicen nada del control— pero tampoco son verdes, y
      // una corrida con no medidos NO está completa. Si no se contaran acá, el aviso diría
      // "todo bien" sobre una foto con agujeros, que es el modo de falla que este arnés
      // persigue en todos lados ("no medido nunca es limpio").
      const noMedidos = r.nomedido || 0;
      // En Windows una corrida también es roja por un hueco viejo de known-gaps.json (`staleGaps`): el
      // banco sale 1 por eso solo, y sin contarlo acá el aviso diría «todo bien».
      const total = (r.failed || 0) + (r.parityBreaks || 0) + (r.baselineRegressions || 0) + (r.staleGaps || 0) + noMedidos;
      if (total > 0) {
        // 🔴 El aviso distingue CRITERIO de INESTABILIDAD cuando el reporte lo trae.
        // "19 rojos" mezcla dos problemas opuestos —el revisor razona mal vs. el revisor cambia
        // de opinión entre corridas— y se lee como el peor de los dos. Un aviso que no se puede
        // usar para decidir es un aviso que se ignora.
        // Los reportes sin el desglose se siguen mostrando como antes.
        // Y lo que esa corrida NO pudo medir se nombra así, no "0" — mismo criterio
        // que la rama del examen que viaja, derivado de `tool`/`runs`.
        const nm = rubrosNoMedidos({ tool: r.tool, runs: r.runs });
        const desglose = typeof r.criterio === 'number'
          ? `${r.criterio} de criterio (el revisor razona mal) · `
            + (nm.inestables ? `inestables NO MEDIDOS (${nm.inestables})` : `${r.inestables || 0} inestables (cambia de opinión entre ejecuciones)`)
            + (r.fugas ? ` · 🚧 ${r.fugas} que se escaparon del corral (NO medidas)` : '')
          : `${r.failed} rojos`;
        const par = nm.paridad
          ? `paridad NO MEDIDA (${nm.paridad})`
          : typeof r.paridadReal === 'number'
            ? `paridad rota ${r.paridadReal}${r.paridadPorInestabilidad ? ` (+${r.paridadPorInestabilidad} por ruido)` : ''}`
            : `paridad rota ${r.parityBreaks || 0}`;
        // 🔴 La ANTIGÜEDAD va en el aviso: un reporte de hace 4 días se lee igual
        // que uno de recién ("la última corrida"), y esa lectura hace perseguir rojos que quizá
        // ya arregló lo que vino después. Si el reporte trae
        // `nota` (cancelación, contexto), se muestra: es la explicación que evita el susto.
        const dias = r.ts ? Math.floor((Date.now() - new Date(r.ts).getTime()) / 86400000) : null;
        const edad = dias === null ? '' : dias >= 1 ? ` — FOTO DE HACE ${dias} DÍA(S), anterior a lo que se arregló después` : '';
        problems.push(`${f}: ${desglose} · ${par} · regresiones ${r.baselineRegressions == null ? 'sin comparar (no se leyó la línea de base)' : r.baselineRegressions}`
          + (noMedidos ? ` · 🟡 ${noMedidos} NO MEDIDO(s) (se les agotó el tiempo — la ejecución no está completa)` : '')
          + ` (${r.ts})${edad}`
          + (r.nota ? `\n     ℹ️ ${r.nota}` : ''));
      }
    } else if (f === 'live-fire-guard.json') {
      for (const [t, v] of Object.entries(r.tools || {}))
        if (v && v.pass === false) problems.push(`${f} [${t}]: ${(v.failures || []).join(' | ')} (${r.ts})`);
    } else if (f.startsWith('live-fire-')) {
      // Los reportes en modo prueba (r.prove) son reconocidos y se saltean a propósito — si
      // cayeran a la rama "sin dueño" de abajo, cada --prove-detection gritaría un falso rojo.
      if (!r.prove && (r.failures || []).length > 0) problems.push(`${f}: ${r.failures.join(' | ')} (${r.ts})`);
    } else if (f === 'harness-parity.json' || r.kind === 'harness-parity') {
      // Paridad de instalación Claude↔Codex. Dos gritos, INDEPENDIENTES (como else-if, un reporte viejo CON rojos
      // nunca diría "dejó de correr"): superficies en rojo, y reporte viejo — pero SÓLO en máquinas con lado Codex
      // (deployed:true): en las demás no hay nada corriendo que pueda "dejar de correr".
      if (r.deployed && (r.reds || 0) > 0)
        problems.push(`${f}: ${r.reds} superficie(s) de paridad en rojo — ${(r.surfaces || []).filter((s) => !s.ok).map((s) => s.name).join(', ')} · correr: node scripts/lib/harness-audit.js --parity (${r.ts})`);
      if (r.deployed && esViejo(r.ts))
        problems.push(`${f}: el reporte de paridad quedó viejo (${r.ts || 'sin fecha'}) — la auditoría dejó de correr; revisá el bloque de paridad del instalador`);
    } else if (r.kind === 'backfill-tests' || r.kind === 'matrix-tests') {
      // Estas dos familias también corren en ADO (job `Suites`): el reporte
      // local es lo que quedó de la última corrida en esta máquina, y si es más viejo que el
      // nocturno de suites no es el estado de nada.
      const SUITES_TS3 = tsSuitesNocturnas();
      if (SUITES_TS3 !== null && r.ts && Date.parse(r.ts) < SUITES_TS3) continue;
      // Suites diarias del instalador con el MISMO contrato que bash-tests: {kind, ts, failures[]}.
      // Ramas propias (no un fallback genérico por shape) a propósito: el brazo "kind desconocido"
      // de abajo es el que garantiza que un reporte nuevo GRITE hasta que alguien lo mire y decida
      // su rama — un fallback silencioso por forma lo dejaría nacer sin que nadie lo revisara.
      if ((r.failures || []).length > 0)
        problems.push(`${f}: suite(s) en rojo — ${r.failures.join(' · ')} (${r.ts})`);
    } else if (r.kind === 'bash-tests-semanal') {
      // Las suites SEMANALES (la cara: vacuidad del banco). También corren en
      // ADO (job `Suites`, todas las noches — allá los 135 s no le cuestan a nadie); el reporte
      // local es lo que quedó de la última corrida en esta máquina y, si es más viejo que el
      // nocturno de suites, no es el estado de nada.
      const SUITES_TS2 = tsSuitesNocturnas();
      if (SUITES_TS2 !== null && r.ts && Date.parse(r.ts) < SUITES_TS2) continue;
      if ((r.failures || []).length > 0) problems.push(`${f}: suite(s) semanal(es) en rojo — ${r.failures.join(' · ')} (${r.ts})`);
    } else if (r.kind === 'bash-tests') {
      // 🔴 Con las suites mudadas a ADO, el bash-tests.json LOCAL es lo que quedó de la
      // última corrida en esta máquina y no se refresca más: si es más viejo que el reporte
      // nocturno, no es el estado de las suites — es una foto vieja, y una foto vieja con rojos
      // hace perseguir lo que el nocturno ya dio por verde.
      const SUITES_TS = tsSuitesNocturnas();
      if (SUITES_TS !== null && r.ts && Date.parse(r.ts) < SUITES_TS) continue;
      // La corrida diaria de suites bash del instalador (que corre DE FONDO: su stdout no llega
      // al SessionStart — este reporte es su único canal de cobro).
      if ((r.failures || []).length > 0)
        problems.push(`${f}: suite(s) bash en rojo — ${r.failures.join(' · ')} · diagnóstico: bash <suite> (${r.ts})`);
    } else if (r.kind) {
      // Un reporte con `kind` que ningún brazo reconoce NO se ignora: así un control nuevo no
      // nace muerto. Los .json SIN kind (scratch de advisor-runner --json)
      // se ignoran como siempre — gritarlos sería una pared de falsos rojos por
      // arranque.
      problems.push(`${f}: reporte con kind "${r.kind}" que bench-notice no reconoce — agregale su rama`);
    }
  }
  if (problems.length) {
    console.log('🔴 controls-bench EN ROJO — el banco de pruebas de controles detectó fallas en la última ejecución:');
    for (const p of problems) console.log(`   · ${p}`);
    console.log(`   Correr: node ${path.join(BENCH, '..', 'runner.js')} --tool claude --baseline check · detalle en ${BENCH}/`);
  }
} catch { /* fail-open */ }
process.exit(0);
