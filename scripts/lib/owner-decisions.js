#!/usr/bin/env node
/**
 * owner-decisions.js — una decisión del dueño con un código: se pide, se muestra en un cuadro y se aplica al click, sin
 * que la sesión repita un comando.
 *
 *   pedir     → valida lo pedido con el chequeo previo de su guion (sin firmar nada) y guarda la decisión pendiente.
 *               Devuelve el cuadro: la pregunta termina en «(decisión <código> · sesión <id>)» y las opciones son
 *               «Sí, aprobar» y «No». El código sale de la huella de lo pedido (la pregunta y el comando): si algo cambia
 *               después de que la persona vio la pregunta, el código ya no coincide y no se aplica.
 *   alClick   → lo llama sólo el gancho de los clicks (owner-approval-record.js), después de anotar el click y sólo si lo
 *               lanzó la herramienta. Con «Sí, aprobar» recalcula la huella, toma la decisión una vez y corre el guion
 *               guardado con el pase de esa decisión; con «No» la cierra.
 *   paseDelGuion → lo llama `exigir` (owner-window.js) dentro de ese guion: el pase vale sólo con la decisión tomada por
 *               el gancho, el mismo comando y el click de la persona anotado por el gancho y sin usar, que se gasta acá.
 *               El click se confirma como el de una firma (owner-approvals.js `confirmarClick`): la conversación dice
 *               que lo contestó la persona, ningún gancho ajeno escucha el cuadro y la pregunta es la mostrada. Sin
 *               huella del comando, sin vencimiento y sin mirar consolas de fondo.
 *   estado    → lo que pasó con una decisión (`status <código>`): la sesión lo mira si el aviso del gancho no le llegó.
 *   cuadroAntes → `show`: en Windows, el cuadro que daría el freno al comando de un tipo, antes de correrlo y sin que
 *               el freno anote nada (owner-window.js `cuadroSinEfectos`). Con el click, la sesión corre el comando de siempre una vez y
 *               el freno lo revisa entero: `show` no firma ni guarda nada, y no pasa por las decisiones con código.
 *               `show -- <comando>` hace lo mismo con cualquier firma de marker.js o pipeline.js (`cuadroAntesDelComando`),
 *               En Windows, el freno de consola cambia por este pedido el comando de una firma que negaría con el cuadro
 *               (scripts/hooks/pre-bash.js): la sesión recibe el cuadro sin la negativa, con cualquier modelo.
 *
 * Los arreglos del modelo de firmas (docs/signature-model, D1-D4):
 *   D1  una toma cuyo gancho ya no vive vence: sin guion arrancado vuelve a pendiente; con guion arrancado y muerto queda
 *       fallida con «no sé si se aplicó». Se mira si el proceso vive, y el reloj sólo como tope (un número de proceso
 *       se reusa). Lo vence quien la mira: el pedido, el click siguiente y `status`.
 *   D2  el click en la pestaña de la coordinadora confirmada vale para la decisión de una sesión de fondo, si el sello
 *       nombra a la que la pidió. El guion corre con la sesión de la decisión, y el pase lee el click de la coordinadora.
 *   D3  «No» sólo cierra una decisión pendiente: sobre una tomada o aplicada no crea la marca y dice lo que pasó.
 *   D4  una decisión fallida se vuelve a preguntar con el mismo comando, y pide un click nuevo. El guion que salió con 0
 *       ya la dejó aplicada (`aplicadaAlSalir`): esa no se vuelve a preguntar, aunque su gancho haya muerto (T-1346).
 *
 * Las decisiones viven en `<estado>/owner-approvals/decisiones/`, que el freno de escrituras protege como el registro de
 * aprobaciones. Cada tipo de `TIPOS` dice su guion, su comando, las firmas que ese comando pide y lo que dice el cuadro.
 * Hoy: el arreglo rápido (`adhoc-lane`) y las exenciones (`compare-waiver`, `manual-test`, `runtime-waiver`,
 * `critical-waiver`). Un tipo nuevo dice lo mismo que la ventana de su firma con `cuerpoDeLaVentana`
 * (owner-window.js `cuadroPara`, sin el sello de la ventana). Al firmar, el guion vuelve a armar lo que dice el cuadro y,
 * si cambió (otro criterio, otra historia), no firma.
 * El camino viejo de la firma sigue andando al lado.
 *
 * Uso: node owner-decisions.js show -- <comando de una firma, sin node ni la ruta del guion>
 *      node owner-decisions.js show <tipo> -- <comando del guion> (ejemplos en `main`)
 */
'use strict';
// lo mandan correr los pasos del pipeline (`show`, sólo en Windows): arranca por el piso de Node, como los demás
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
// los guiones de las decisiones: marker.js y pipeline.js, al lado del pipeline; un tipo con su guion en otra carpeta
// dice su `ruta`
const GUIONES = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts');
const rutaDelGuion = (t) => t.ruta || path.join(GUIONES, t.guion);
const SESION = /^[\w-]+$/;
const CODIGO = /^[0-9a-f]{12}$/;
// el ambiente con que el gancho lanza el guion de la decisión; sin la decisión tomada por el gancho no vale nada
const PASE = 'TYCON_OWNER_DECISION';
const SELLO = /\(decisión ([0-9a-f]{12}) · sesión ([\w-]+)\)\s*$/;
// lo que tarda el guion de una decisión; el gancho tiene su propio tope (60 s). Un tipo que tarda más dice su `plazo`
const PLAZO_MS = 40 * 1000;
// pasado este tope, una toma no tiene gancho ni guion vivos aunque su número de proceso exista: lo reusó otro programa
const TOPE_TOMA_MS = 10 * 60 * 1000;

// `comando`: las primeras palabras del pedido; `firmas`: las que ese comando puede pedir a `exigir`; `cuerpo`: lo que dice
// el cuadro, `{ texto }` o `{ problema }`; `plazo`: lo que puede tardar su guion, si no es PLAZO_MS; `ruta`: dónde está su
// guion, si no está al lado del pipeline; `chequeo`: su chequeo previo, si su guion no tiene el de la ventana
const TIPOS = {
  'adhoc-lane': {
    guion: 'marker.js',
    comando: ['adhoc', 'set'],
    firma: 'adhoc-lane',
    // las firmas del mismo pedido que `adhoc set` puede pedir: el tope pasado y el rojo de CI son el mismo comando
    firmas: new Set(['adhoc-lane', 'adhoc-lane:sobre-cupo', 'adhoc-lane:ci-rojo']),
    cuerpo: cuerpoDelArreglo,
  },
  // las exenciones (tanda 2): un comando de marker.js, una historia, sin pasos del pipeline. El cuadro, el de la ventana
  'compare-waiver': { guion: 'marker.js', comando: ['compare-waiver'], firma: 'compare-waiver', firmas: new Set(['compare-waiver']), cuerpo: cuerpoDeLaVentana },
  'manual-test': { guion: 'marker.js', comando: ['mark-tested'], firma: 'manual-test', firmas: new Set(['manual-test']), cuerpo: cuerpoDeLaVentana },
  // la matriz se calcula dos veces (el pase arma otra vez la pregunta, y la firma la mide), y con la máquina cargada cada
  // una puede tardar (T-1208): debajo del tope del gancho (60 s)
  'runtime-waiver': { guion: 'marker.js', comando: ['runtime-waiver'], firma: 'runtime-waiver', firmas: new Set(['runtime-waiver']), cuerpo: cuerpoDeLaVentana, plazo: 50 * 1000 },
  'critical-waiver': { guion: 'marker.js', comando: ['waive-critical'], firma: 'critical-waiver', firmas: new Set(['critical-waiver']), cuerpo: cuerpoDeLaVentana },
  // los salteos del pipeline (parte D, tanda 3): el cuadro dice lo mismo que la ventana de su firma. El de una sesión de
  // fondo lo contesta la coordinadora confirmada (D2), sin --for-session: el guion corre con la sesión que lo pidió
  'adversarial-skip': {
    guion: 'marker.js',
    comando: ['sign-adversarial-skip'],
    firma: 'adversarial-skip',
    firmas: new Set(['adversarial-skip']),
    cuerpo: cuerpoDeLaVentana,
  },
  'atdd-skip': {
    guion: 'marker.js',
    comando: ['sign-atdd-skip'],
    firma: 'atdd-skip',
    firmas: new Set(['atdd-skip']),
    cuerpo: cuerpoDeLaVentana,
  },
  'review-skip': {
    guion: 'marker.js',
    comando: ['review-answer'],
    firma: 'review-skip',
    firmas: new Set(['review-skip']),
    // `review-answer` firma `review-skip` sólo con «skip» al pase del código y sin --by-profile (owner-window.js
    // `firmaDeLlamado`): otra respuesta no es esta decisión. Las banderas se leen como el guion (`opcionesDe`: la primera,
    // con espacio); la forma `--kind=code` el guion no la entiende, y no se pregunta
    cuerpo: (args, donde, t) => {
      const valor = (b) => { const i = args.indexOf(b); return i >= 0 ? args[i + 1] : undefined; };
      if (valor('--kind') !== 'code' || valor('--choice') !== 'skip' || args.some((w) => w === '--by-profile' || /^--(kind|choice|by-profile)=/.test(w))) {
        return { problema: 'la decisión review-skip es contestar «skip» al pase del código: review-answer --kind code --choice skip, sin --by-profile' };
      }
      return cuerpoDeLaVentana(args, donde, t);
    },
  },
  // aprobar el plan: la pregunta de la ventana, con el plan. Las reglas del plan (la historia delicada, el veredicto de la
  // revisión automática, haberlo visto) las corre su guion antes de firmar, igual que con la ventana
  'plan-approval': {
    guion: 'marker.js',
    comando: ['complete-step', 'approve-plan'],
    firma: 'plan-approval',
    firmas: new Set(['plan-approval']),
    cuerpo: cuerpoDeLaVentana,
    plazo: 50 * 1000,
  },
  // una vuelta más de revisores pasado el tope: el mismo pedido del set con --extra-round. La nota de repensar la pide su
  // guion antes de firmar, igual que con la ventana
  'extra-round': {
    guion: 'pipeline.js',
    comando: ['smart-reloop'],
    firma: 'extra-round',
    firmas: new Set(['extra-round']),
    cuerpo: (args, o, t) => (args.includes('--extra-round') ? cuerpoDeLaVentana(args, o, t) : { problema: 'la vuelta extra se pide con --extra-round' }),
    plazo: 50 * 1000,
  },
  // tanda 5: las firmas sobre un archivo (`marker.js sign-file <firma> <archivo>`), un tipo por firma (`sign-file:<firma>`).
  // El cuadro dice lo mismo que la ventana (la firma y el archivo); el guion deja la constancia de siempre, que consume
  // la escritura siguiente de la sesión de la decisión sobre ese archivo, con el cuadro del dueño (el id del click)
  ...Object.fromEntries(require('./signatures.js').FIRMAS_DE_ARCHIVO.map((f) => [`sign-file:${f}`, {
    guion: 'marker.js',
    comando: ['sign-file', f],
    firma: `escape:${f}`,
    firmas: new Set([`escape:${f}`]),
    cuerpo: cuerpoDeLaVentana,
  }])),
  // la emergencia (nivel 3), con el click de la persona: el mismo permiso que la firma en la terminal. Su guion es la
  // biblioteca de la emergencia, no `harness.js sign`: el freno de seguridad frena todo `harness … sign` que corra un
  // agente, también el pedido del cuadro. Nunca por delegación: el pase pide el click anotado por el gancho
  emergency: {
    guion: 'harness-sign.js',
    ruta: path.join(ROOT, 'scripts', 'lib', 'harness-sign.js'),
    comando: ['emergency'],
    firma: 'emergency',
    firmas: new Set(['emergency']),
    cuerpo: (args, { cwd, casa } = {}) => require('./harness-sign.js').cuadroDeLaEmergencia(args, { cwd, casa }),
    // lo que la firma en la terminal comprueba antes de preguntar (el motivo, el pedido vigente) ya lo comprueba el cuerpo
    chequeo: () => ({ ok: true }),
  },
  // la llave del dueño (T-1275): el cuadro dice hasta cuándo y en qué repos; su guion niega la delegación y deja la llave
  'owner-key': { guion: 'owner-key.js', comando: ['on'], firma: 'owner-key', firmas: new Set(['owner-key']), cuerpo: (args) => require(rutaDelGuion(TIPOS['owner-key'])).cuerpoDelCuadro(args) },
};
const conSuForma = (t, args) => t.comando.every((w, i) => args[i] === w);

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const OA = () => require('./owner-approvals.js');
function carpeta(casa) { return path.join(OA().carpeta(casa), 'decisiones'); }
const archivo = (casa, codigo) => path.join(carpeta(casa), `${codigo}.json`);

/**
 * La huella de lo pedido: el tipo, la sesión, la carpeta, el comando, la pregunta que ve la persona y, si el cuadro sale
 * de la ventana, la huella de la ventana (`fuente`: cubre lo que la pregunta recorta). Sin `fuente`, la de siempre.
 */
function huella({ tipo, sesion, cwd, args, cuerpo, fuente }) {
  return sha(JSON.stringify({ tipo, sesion, cwd, args, cuerpo, fuente })).slice(0, 12);
}
const selloDe = (codigo, sesion) => `(decisión ${codigo} · sesión ${sesion})`;
function selloDeLaPregunta(pregunta) {
  const m = SELLO.exec(String(pregunta || ''));
  return m ? { codigo: m[1], sesion: m[2] } : null;
}

/** Lo que dice el cuadro de un arreglo rápido: el motivo, la lista y el cupo, como la ventana de hoy. */
function cuerpoDelArreglo(args) {
  // la forma JSON, la de una sesión: la de banderas va sólo con --terminal, y una decisión no va por la terminal
  let payload;
  try { payload = JSON.parse(String(args[2] || '')); } catch (e) { return { problema: `el pedido va en JSON, como desde una sesión (${e.message})` }; }
  const reason = String((payload && payload.reason) || '').replace(/\s+/g, ' ').trim();
  const lista = Array.isArray(payload && payload.allowedFiles) ? payload.allowedFiles.map(String) : [];
  if (!reason || !lista.length) return { problema: 'el arreglo rápido necesita el motivo y la lista de archivos' };
  const i = args.indexOf('--for-session');
  const para = i >= 0 ? ` para la sesión ${args[i + 1]}` : '';
  const archivos = `${lista.length} archivo${lista.length === 1 ? '' : 's'} (${lista.slice(0, 3).map((f) => path.basename(f)).join(', ')}${lista.length > 3 ? ', …' : ''})`;
  const cupo = payload.maxFiles !== undefined ? ` · hasta ${payload.maxFiles} de implementación` : '';
  return { texto: `¿Abro el arreglo rápido${para}? «${reason}» · ${archivos}${cupo}.` };
}

/**
 * Lo que dice el cuadro de una exención: la pregunta que arma la ventana para su firma (motivo, qué hace y qué pasa si sale
 * mal), sin su sello. La pregunta recorta: `fuente` es la huella de la ventana, que cubre la fuente entera (un criterio
 * que cambia en lo recortado la cambia), y `detalle` lo que la ventana manda al detalle, que el cuadro muestra. La arma `cuadroPara` con el pedido en la forma de la ventana (la ruta del guion y sus palabras), en
 * la carpeta y con la sesión de la decisión: lo mismo que vería la persona en la ventana de permiso.
 */
const citar = (w) => (/^[\w./:@=,+-]+$/.test(w) ? w : `'${w.replace(/'/g, "'\\''")}'`);
function cuerpoDeLaVentana(args, { cwd, sesion, casa } = {}, t) {
  const i = args.indexOf('--for-session');
  const destino = i >= 0 ? args[i + 1] : sesion;
  const palabras = [rutaDelGuion(t), ...args];
  let q;
  try { q = require('./owner-window.js').cuadroPara({ firma: t.firma, comando: ['node', ...palabras].map(citar).join(' '), palabras, destino, cwd, casa, sesion }); } catch (e) {
    return { problema: `no pude armar la pregunta de la ventana (${(e && e.message) || e})` };
  }
  if (!q || q.error) return { problema: (q && q.error) || 'la ventana no armó la pregunta' };
  const texto = String(q.texto || '').replace(/\s+/g, ' ').trim();
  const fuente = (/· código ([0-9a-f]+)$/.exec(String(q.sello || '')) || [])[1];
  if (!texto || !fuente) return { problema: texto ? 'la ventana no dio la huella de su pregunta' : 'la ventana armó la pregunta vacía' };
  return { texto, fuente, detalle: (q.detalle || []).map(String) };
}

/**
 * Pide una decisión: `{ ok, codigo, pregunta, cuadro }` o `{ ok: false, motivo }`. `comprobar` corre el chequeo previo
 * del guion (las pruebas lo cambian); sin un sí del chequeo no se guarda nada: el dueño no aprueba algo que se va a negar.
 */
function pedir({ casa, tipo, args, cwd, sesion, ahora = Date.now(), comprobar = null, vivo = procesoVivo } = {}) {
  const t = TIPOS[tipo];
  if (!t) return { ok: false, motivo: `no conozco la decisión «${tipo}»; las que hay: ${Object.keys(TIPOS).join(', ')}` };
  if (!SESION.test(String(sesion || ''))) return { ok: false, motivo: 'sin sesión no sé a qué pestaña va el cuadro' };
  args = (args || []).map(String);
  if (!conSuForma(t, args)) return { ok: false, motivo: `la decisión ${tipo} es el comando ${t.guion} ${t.comando.join(' ')}` };
  if (args.includes('--terminal')) return { ok: false, motivo: 'una decisión con código no va por la terminal: sacá --terminal' };
  cwd = path.resolve(cwd || process.cwd());
  const c = t.cuerpo(args, { cwd, sesion, casa }, t);
  if (c.problema) return { ok: false, motivo: c.problema };
  const ch = (comprobar || t.chequeo || chequeoDelGuion)({ firma: t.firma, guion: t.guion, args, cwd, sesion, casa });
  if (!ch || !ch.ok) return { ok: false, motivo: ch && ch.niega ? `el guion lo niega antes de preguntar: ${ch.niega}` : `no pude comprobar el pedido con su guion (${(ch && ch.sinRespuesta) || 'no contestó'}): no pregunto algo que no sé si se puede aplicar` };
  const codigo = huella({ tipo, sesion, cwd, args, cuerpo: c.texto, fuente: c.fuente });
  const pregunta = `${c.texto} ${selloDe(codigo, sesion)}`;
  const d = { codigo, tipo, sesion, cwd, args, cuerpo: c.texto, ...(c.fuente ? { fuente: c.fuente } : {}), ...(c.detalle && c.detalle.length ? { detalle: c.detalle } : {}),
    pregunta, estado: 'pendiente', pedida: new Date(ahora).toISOString() };
  fs.mkdirSync(carpeta(casa), { recursive: true });
  try { fs.writeFileSync(archivo(casa, codigo), `${JSON.stringify(d, null, 2)}\n`, { flag: 'wx' }); } catch (e) {
    if (e.code !== 'EEXIST') return { ok: false, motivo: `no pude guardar la decisión (${e.code || e.message})` };
    // el mismo pedido dos veces es la misma decisión: si ya se usó, se pide cambiando algo, o se espera su resultado
    const vieja = leer(casa, codigo);
    if (!vieja.ok) return { ok: false, motivo: `esa misma decisión no se lee: ${vieja.motivo}` };
    const v = vencerToma(casa, codigo, { ahora, vivo });
    // la que recién quedó «no sé si se aplicó» no se vuelve a preguntar en el mismo paso: primero se mira su efecto
    if (v.vencida && v.estado === 'fallida') return { ok: false, motivo: v.aviso };
    let estado = estadoDe(casa, codigo);
    // D4: la fallida se vuelve a preguntar con el mismo comando; el click viejo ya no sirve, pide uno nuevo
    if (estado === 'fallida') estado = reabrir(casa, codigo, ahora) ? estadoDe(casa, codigo) : 'fallida';
    if (estado === 'tomada') return { ok: false, motivo: 'esa misma decisión se está aplicando con el click de la persona: esperá su aviso o mirá su estado' };
    if (estado !== 'pendiente') return { ok: false, motivo: `esa misma decisión ya está ${estado}: no se vuelve a preguntar` };
    if (v.vencida) return { ok: true, codigo, pregunta, cuadro: cuadroDe(pregunta, vieja.d.detalle), aviso: v.aviso };
    return { ok: true, codigo, pregunta, cuadro: cuadroDe(pregunta, vieja.d.detalle) };
  }
  return { ok: true, codigo, pregunta, cuadro: cuadroDe(pregunta, d.detalle) };
}

/**
 * El cuadro tal cual: la pregunta con su sello y las dos opciones, sin agregados. Con `detalle` (lo que la ventana manda
 * al detalle), la opción de aprobar lo muestra al lado: es lo que la pregunta recorta.
 */
function cuadroDe(pregunta, detalle) {
  const oa = OA();
  const alLado = Array.isArray(detalle) && detalle.length ? { preview: detalle.join('\n') } : {};
  return { questions: [{ question: pregunta, header: 'Decisión', multiSelect: false, options: [
    { label: oa.APRUEBA, description: 'Se aplica en el momento, sin otro paso.', ...alLado },
    { label: oa.NIEGA, description: 'No se aplica nada.' },
  ] }] };
}

/** El chequeo previo del guion, el mismo que corre la ventana antes de la firma (owner-window.js `comprobarConElGuion`). */
function chequeoDelGuion({ firma, guion, args, cwd, sesion, casa }) {
  return require('./owner-window.js').comprobarConElGuion({ firma, palabras: [guion, ...args], cwd, sesion, casa });
}

function leer(casa, codigo) {
  if (!CODIGO.test(String(codigo || ''))) return { ok: false, motivo: 'el código de la decisión no se lee' };
  let d;
  try { d = JSON.parse(fs.readFileSync(archivo(casa, codigo), 'utf8')); } catch (e) {
    return { ok: false, motivo: e.code === 'ENOENT' ? `no hay una decisión ${codigo} pedida` : `no pude leer la decisión ${codigo} (${e.code || e.message})` };
  }
  if (!d || typeof d !== 'object' || !TIPOS[d.tipo] || !Array.isArray(d.args)) return { ok: false, motivo: `la decisión ${codigo} no se lee` };
  // la huella de lo guardado tiene que ser su código: un pedido cambiado después de mostrarse no es el que vio la persona
  if (huella(d) !== codigo || d.pregunta !== `${d.cuerpo} ${selloDe(codigo, d.sesion)}`) return { ok: false, motivo: `la decisión ${codigo} cambió desde que se preguntó: no es lo que vio la persona` };
  return { ok: true, d };
}

/** Cambia el estado de la decisión una sola vez: la marca `<código>.<estado>` se crea sólo si no existe. */
function marcar(casa, codigo, estado, extra = {}) {
  try { fs.writeFileSync(path.join(carpeta(casa), `${codigo}.${estado}`), `${JSON.stringify({ ts: new Date().toISOString(), ...extra })}\n`, { flag: 'wx' }); return true; } catch (_) { return false; }
}
const tiene = (casa, codigo, estado) => fs.existsSync(path.join(carpeta(casa), `${codigo}.${estado}`));
function estadoDe(casa, codigo) {
  for (const e of ['aplicada', 'fallida', 'negada', 'tomada']) if (tiene(casa, codigo, e)) return e;
  return 'pendiente';
}
function leerMarca(casa, codigo, estado) {
  try { return JSON.parse(fs.readFileSync(path.join(carpeta(casa), `${codigo}.${estado}`), 'utf8')); } catch (_) { return null; }
}
/** Las marcas de los guiones que pasaron por el pase de esta toma: `<código>.guion-<número de proceso>`. */
function guionesDe(casa, codigo) {
  let nombres = [];
  try { nombres = fs.readdirSync(carpeta(casa)); } catch (_) { return []; }
  return nombres.filter((n) => n.startsWith(`${codigo}.guion-`) && /^\d+$/.test(n.slice(codigo.length + 7)))
    .map((n) => ({ nombre: n, pid: Number(n.slice(codigo.length + 7)), marca: leerMarca(casa, codigo, n.slice(codigo.length + 1)) }));
}
/** ¿Vive el proceso? Un permiso negado es un proceso vivo de otro usuario. */
function procesoVivo(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
/** Saca una marca de en medio sin borrarla: queda con la hora, para leer después qué pasó. true si la movió. */
function apartar(casa, nombre, ahora) {
  const dir = carpeta(casa);
  try { fs.renameSync(path.join(dir, nombre), path.join(dir, `${nombre}.vieja-${ahora}`)); return true; } catch (_) { return false; }
}

/**
 * D1: la toma sin gancho vivo vence. `{ vencida: false }` si no está tomada o algo suyo vive; si no, `{ vencida: true,
 * estado, aviso }`. Sin guion que haya pasado el pase, el click no aplicó nada y vuelve a pendiente. Con un guion que
 * pasó el pase y ya no vive, no se sabe si se aplicó: queda fallida con ese motivo, y se puede volver a preguntar (D4).
 */
function vencerToma(casa, codigo, { ahora = Date.now(), vivo = procesoVivo } = {}) {
  if (estadoDe(casa, codigo) !== 'tomada') return { vencida: false };
  const toma = leerMarca(casa, codigo, 'tomada') || {};
  const guiones = guionesDe(casa, codigo);
  const reciente = (m) => Number.isFinite(Date.parse(m && m.ts)) && ahora - Date.parse(m.ts) < TOPE_TOMA_MS;
  const vive = (pid, m) => reciente(m) && vivo(pid);
  if (vive(toma.gancho, toma) || guiones.some((g) => vive(g.pid, g.marca))) return { vencida: false };
  // el gancho pudo dejar su marca justo antes de salir: con la decisión ya aplicada o fallida, no hay toma que vencer
  if (estadoDe(casa, codigo) !== 'tomada') return { vencida: false };
  if (guiones.length) {
    const motivo = 'el gancho del click se cortó después de que el guion arrancó: no sé si se aplicó';
    if (!marcar(casa, codigo, 'fallida', { motivo, vencida: true })) return { vencida: false };
    return { vencida: true, estado: 'fallida', aviso: `La decisión ${codigo} quedó sin terminar: ${motivo}. Mirá su efecto antes de pedirla de nuevo; si hace falta, se pide igual y sale el cuadro.` };
  }
  // la toma se aparta primero: mientras tanto se ve tomada, nunca pendiente con un guion por arrancar
  if (!apartar(casa, `${codigo}.tomada`, ahora)) return { vencida: false };
  // un guion que pasó el pase mientras se apartaba la toma: ya no se sabe si se aplicó, y no vuelve a pendiente
  if (guionesDe(casa, codigo).length) {
    const motivo = 'el gancho del click se cortó mientras el guion arrancaba: no sé si se aplicó';
    marcar(casa, codigo, 'fallida', { motivo, vencida: true });
    return { vencida: true, estado: 'fallida', aviso: `La decisión ${codigo} quedó sin terminar: ${motivo}. Mirá su efecto antes de pedirla de nuevo; si hace falta, se pide igual y sale el cuadro.` };
  }
  return { vencida: true, estado: 'pendiente', aviso: `La decisión ${codigo} no se aplicó: el gancho del click se cortó antes de correr su guion. El click no aprobó nada; hace falta otro click en el cuadro.` };
}

/**
 * T-1346: el guion que pasó el pase deja la decisión aplicada él mismo cuando sale con 0, sin esperar al gancho. Si el
 * gancho muere entre el efecto y su marca, D1 vería «no sé si se aplicó», y D4 dejaría pedirla de nuevo y aplicarla dos
 * veces. Con la marca del guion, la toma queda aplicada (`aplicada` pesa sobre `fallida` en `estadoDe`) y no se vuelve a
 * preguntar. Sale distinto de 0, o lo matan, y no marca nada: sigue el camino de siempre. Lo llama `exigir`.
 */
function aplicadaAlSalir({ casa, codigo, proceso = process } = {}) {
  if (!CODIGO.test(String(codigo || ''))) return false;
  proceso.once('exit', (c) => { if (c === 0) marcar(casa, codigo, 'aplicada', { por: 'guion', pid: proceso.pid }); });
  return true;
}

/** D4: una fallida vuelve a pendiente para preguntarse otra vez. Aparta la toma, sus guiones y la marca de fallida. */
function reabrir(casa, codigo, ahora = Date.now()) {
  for (const g of guionesDe(casa, codigo)) apartar(casa, g.nombre, ahora);
  apartar(casa, `${codigo}.tomada`, ahora);
  return apartar(casa, `${codigo}.fallida`, ahora);
}

/**
 * Lo que hace el gancho con un cuadro ya anotado: por cada pregunta con sello de decisión, aplica o cierra. Devuelve los
 * avisos para la sesión (uno por decisión). `correr` lanza el guion (las pruebas lo cambian). `sesion` es la del evento
 * del cuadro; `herramienta`, la que anotó el click.
 */
function alClick({ casa, sesion, salida, herramienta, correr = correrElGuion, coordinadora = coordinadoraDe, vivo = procesoVivo, pid = process.pid, ahora = Date.now() } = {}) {
  const oa = OA();
  const todas = oa.respuestasDelCuadro(salida);
  if (!todas.ok) return [];
  const avisos = [];
  let coord;
  const laCoordinadora = () => (coord === undefined ? (coord = coordinadora(casa) || null) : coord);
  for (const [pregunta, respuesta] of todas.respuestas) {
    const s = selloDeLaPregunta(pregunta);
    if (!s) continue;
    // D2: el cuadro de una sesión de fondo se contesta en la coordinadora; el aviso le pide que se lo pase a esa sesión
    const enLaCoordinadora = s.sesion !== sesion;
    const pasale = enLaCoordinadora ? ` Es de la sesión ${s.sesion}: pasáselo.` : '';
    const no = (motivo) => avisos.push(`La decisión ${s.codigo} no se aplicó: ${motivo}. El click no aprobó nada más; si todavía hace falta, la sesión la pide de nuevo.${pasale}`);
    if (enLaCoordinadora && (!SESION.test(String(sesion || '')) || laCoordinadora() !== sesion)) { no('el cuadro lo mostró otra sesión que la que la pidió, y no es la coordinadora confirmada'); continue; }
    const l = leer(casa, s.codigo);
    if (!l.ok) { no(l.motivo); continue; }
    const d = l.d;
    if (d.sesion !== s.sesion || d.pregunta !== String(pregunta)) { no('la pregunta del cuadro no es la que se guardó'); continue; }
    // D1: una toma vieja sin gancho vivo vence acá también, y este click la puede tomar de nuevo
    const v = vencerToma(casa, s.codigo, { ahora, vivo });
    if (v.vencida && v.estado === 'fallida') { avisos.push(`${v.aviso}${pasale}`); continue; }
    if (respuesta === oa.NIEGA) {
      // D3: «No» sólo cierra una pendiente; sobre una tomada o aplicada dice lo que pasó y no cambia nada
      const antes = estadoDe(casa, s.codigo);
      if (antes === 'pendiente' && marcar(casa, s.codigo, 'negada')) {
        // un «Sí» que la tomó al mismo tiempo gana: la marca de negada se saca y no se avisa nada falso
        if (tiene(casa, s.codigo, 'tomada')) { try { fs.unlinkSync(path.join(carpeta(casa), `${s.codigo}.negada`)); } catch (_) { /* queda negada: el pase la niega y avisa fallida */ } avisos.push(`El «No» a la decisión ${s.codigo} llegó cuando ya se estaba aplicando con un «Sí»: no la frenó.${pasale}`); continue; }
        avisos.push(`La persona dijo que no a la decisión ${s.codigo}: no se aplicó nada.${pasale}`);
      } else avisos.push(`El «No» a la decisión ${s.codigo} no cambió nada: ${antes === 'aplicada' ? 'ya estaba aplicada, y el «No» no la deshace' : antes === 'tomada' ? 'ya se estaba aplicando con un «Sí», y el «No» no la frena' : `ya estaba ${antes}`}.${pasale}`);
      continue;
    }
    if (respuesta !== oa.APRUEBA) { no('la opción elegida no es «Sí, aprobar»'); continue; }
    if (estadoDe(casa, s.codigo) !== 'pendiente' || !marcar(casa, s.codigo, 'tomada', { herramienta: herramienta || null, gancho: pid, clickDe: sesion })) { no(`ya estaba ${estadoDe(casa, s.codigo)}`); continue; }
    const r = correr({ casa, d });
    const dijo = String(r.salida || '').split('\n').map((x) => x.trim()).filter(Boolean).slice(-4).join(' · ').slice(0, 600);
    if (r.ok) { marcar(casa, s.codigo, 'aplicada'); avisos.push(`Decisión ${s.codigo} aplicada con el click de la persona: ${dijo || 'listo'}.${/falta cerrar el paso/.test(dijo) ? '' : ' No hace falta correr nada.'}${pasale}`); }
    else { marcar(casa, s.codigo, 'fallida', { motivo: dijo }); no(`su guion salió ${r.status}${dijo ? ` (${dijo})` : ''}`); }
  }
  return avisos;
}

/** La coordinadora confirmada por el dueño, o null (owner-approvals.js `coordinadoraConfirmada`). */
function coordinadoraDe(casa) { return OA().coordinadoraConfirmada(casa); }

/**
 * Lo que pasó con una decisión, para la sesión que la pidió: `{ ok, codigo, estado, motivo?, aviso? }`. Vence una toma
 * sin gancho vivo (D1), así que mirarla también la destraba.
 */
function estado({ casa, codigo, ahora = Date.now(), vivo = procesoVivo } = {}) {
  const l = leer(casa, codigo);
  if (!l.ok) return { ok: false, motivo: l.motivo };
  const v = vencerToma(casa, codigo, { ahora, vivo });
  const e = estadoDe(casa, codigo);
  const marca = e === 'pendiente' ? null : leerMarca(casa, codigo, e);
  return { ok: true, codigo, sesion: l.d.sesion, estado: e, ...(marca && marca.motivo ? { motivo: marca.motivo } : {}), ...(v.vencida ? { aviso: v.aviso } : {}) };
}

/** Corre el guion de la decisión con su pase, en su carpeta, con la sesión que la pidió y la casa de la cuenta. */
function correrElGuion({ casa, d }) {
  const t = TIPOS[d.tipo];
  const plazo = t.plazo || PLAZO_MS;
  const env = { ...process.env, HOME: casa, USERPROFILE: casa, CLAUDE_CODE_SESSION_ID: d.sesion, [PASE]: d.codigo };
  delete env[require('./owner-window.js').PRECHEQUEO];
  const r = require('child_process').spawnSync(process.execPath, [rutaDelGuion(t), ...d.args], { cwd: d.cwd, env, encoding: 'utf8', timeout: plazo, windowsHide: true });
  const salida = `${r.stdout || ''}\n${r.stderr || ''}`;
  if (r.error) return { ok: false, status: r.error.code === 'ETIMEDOUT' ? `por tiempo (${plazo / 1000} s)` : r.error.code || 'sin correr', salida };
  return { ok: r.status === 0, status: r.status, salida };
}

/**
 * El pase dentro del guion: `{ ok, codigo, sesion, herramienta, aprobadaTs }` o `{ ok: false, motivo }`. Vale con la
 * decisión tomada por el gancho y no aplicada, el mismo comando (`argv` del guion: su ruta y sus palabras) y el click de
 * la persona a esa pregunta, anotado por el gancho de la herramienta, confirmado como el de una firma y sin usar; el click
 * se gasta acá.
 */
function paseDelGuion({ codigo, firma, argv, casa, sesion, cwd, coordinadora = coordinadoraDe, pid = process.pid, arbol }) {
  const l = leer(casa, codigo);
  if (!l.ok) return { ok: false, motivo: l.motivo };
  const d = l.d;
  const t = TIPOS[d.tipo];
  if (!t.firmas.has(firma)) return { ok: false, motivo: `la decisión ${codigo} es de ${d.tipo}, no de ${firma}` };
  if (estadoDe(casa, codigo) !== 'tomada') return { ok: false, motivo: `la decisión ${codigo} no la tomó el gancho del click (está ${estadoDe(casa, codigo)})` };
  // la misma sesión y la misma carpeta que la pidieron: el pase no firma lo de otra pestaña ni de otra copia
  if (sesion !== d.sesion) return { ok: false, motivo: `la decisión ${codigo} es de la sesión ${d.sesion}, no de ${sesion || 'una sin sesión'}` };
  if (path.resolve(String(cwd || '')) !== d.cwd) return { ok: false, motivo: `la decisión ${codigo} se pidió en otra carpeta` };
  const palabras = (argv || []).map(String);
  if (path.basename(palabras[0] || '') !== t.guion || JSON.stringify(palabras.slice(1)) !== JSON.stringify(d.args)) return { ok: false, motivo: `el comando no es el de la decisión ${codigo}` };
  // lo que se aprueba, armado otra vez ahora: si cambió desde la pregunta (otro criterio pendiente, otro texto de la
  // historia), el click no lo vio. Antes de gastar el click, que sigue valiendo para nada: la decisión se pide de nuevo
  const ahora = t.cuerpo(d.args, { cwd: d.cwd, sesion: d.sesion, casa }, t);
  if (ahora.problema || ahora.texto !== d.cuerpo || ahora.fuente !== d.fuente) return { ok: false, motivo: `lo que aprueba la decisión ${codigo} cambió desde que se preguntó${ahora.problema ? ` (${ahora.problema})` : ''}: no es lo que vio la persona; pedila de nuevo` };
  const oa = OA();
  // D2: el click se lee de la sesión que contestó el cuadro: la que pidió, o la coordinadora confirmada todavía hoy
  const toma = leerMarca(casa, codigo, 'tomada') || {};
  const deQuien = toma.clickDe && toma.clickDe !== d.sesion ? String(toma.clickDe) : d.sesion;
  if (deQuien !== d.sesion && (!SESION.test(deQuien) || coordinadora(casa) !== deQuien)) return { ok: false, motivo: `el click de la decisión ${codigo} lo dio la sesión ${deQuien}, que no es la coordinadora confirmada` };
  let clicks;
  try { clicks = oa.leerSesion(casa, deQuien); } catch (e) { return { ok: false, motivo: e.message }; }
  const click = clicks.reverse().find((r) => r && r.tipo === 'click' && r.pregunta === d.pregunta && r.respuesta === oa.APRUEBA && r.herramienta);
  if (!click) return { ok: false, motivo: `no hay un click de la persona anotado por el gancho para la decisión ${codigo}` };
  // el click se comprueba igual que el de una firma, con la función del freno (owner-approvals.js `confirmarClick`): que
  // lo contestó la persona y no un gancho, que ningún gancho ajeno escucha el cuadro y que la pregunta y las opciones son
  // las que se mostraron. Sin eso el click no se gasta
  const q = cuadroDe(d.pregunta, d.detalle).questions[0];
  // `arbol`: los procesos de la máquina, para las pruebas; si no, se leen una vez, como en el freno
  let leido = arbol;
  const v = oa.confirmarClick(click, { casa, sesion: d.sesion, cwd: d.cwd, herramienta: click.herramienta,
    cuadro: { pregunta: d.pregunta, opciones: q.options.map((o) => o.label), descripciones: q.options.map((o) => o.description) },
    arbol: () => (leido === undefined ? (leido = require('./owner-window.js').arbolDeLaPlataforma(undefined, process.platform, { pid: process.pid, herramientas: true })) : leido) });
  if (!v || !v.ok) return { ok: false, motivo: `el click de la decisión ${codigo} no se confirmó como de la persona: ${(v && v.motivo) || 'no se pudo confirmar'}` };
  const g = oa.consumir(casa, click, { firma, sesion: d.sesion });
  if (!g.ok) return { ok: false, motivo: g.motivo };
  // D1: el guion que pasó el pase deja su marca; si el gancho muere, la toma no vence mientras este proceso viva, y
  // después queda «no sé si se aplicó», nunca pendiente
  if (!marcar(casa, codigo, `guion-${pid}`, { pid })) { oa.devolver(casa, click); return { ok: false, motivo: `no pude anotar el guion de la decisión ${codigo}: el click vuelve a valer` }; }
  // si la toma venció mientras tanto (el gancho se cortó), este guion no aplica: saca su marca y devuelve el click
  if (!tiene(casa, codigo, 'tomada')) {
    try { fs.unlinkSync(path.join(carpeta(casa), `${codigo}.guion-${pid}`)); } catch (_) { /* queda la marca: la toma se ve «no sé si se aplicó» */ }
    oa.devolver(casa, click);
    return { ok: false, motivo: `la toma de la decisión ${codigo} venció antes de que el guion arrancara: no se aplicó` };
  }
  // `aprobacion`: el id del click (el sha256 de su renglón), el que guardan las constancias como el cuadro del dueño
  return { ok: true, codigo, sesion: d.sesion, herramienta: click.herramienta, aprobacion: click.id, aprobadaTs: click.ts || null, controlRemoto: click.control_remoto, ...(deQuien !== d.sesion ? { clickDe: deQuien } : {}) };
}

/**
 * El cuadro antes del comando (`show`): `{ ok, comando, cuadro, notas }` o `{ ok: false, comando?, motivo }`. Arma el comando
 * de siempre del tipo (`node <guion> <palabras>`, con `/`: lo corre la consola Bash de Git) y le pregunta al freno, sin
 * efectos, qué cuadro daría en esta pestaña. Fuera de Windows, o si el freno no lo negaría con su cuadro, no hay cuadro:
 * se corre el comando como siempre. `inyectado`: el árbol, las aprobaciones y lo demás del freno, para las pruebas.
 */
function cuadroAntes({ tipo, args, casa, cwd, sesion, plataforma = process.platform, inyectado = {} } = {}) {
  // sólo los tipos propios: «constructor» o «toString» no son una decisión
  const t = Object.hasOwn(TIPOS, String(tipo)) ? TIPOS[tipo] : null;
  if (!t) return { ok: false, falla: true, motivo: `no conozco la decisión «${tipo}»; las que hay: ${Object.keys(TIPOS).join(', ')}` };
  args = (args || []).map(String);
  if (!conSuForma(t, args)) return { ok: false, falla: true, motivo: `el tipo ${tipo} es el comando ${t.guion} ${t.comando.join(' ')}` };
  return alFreno({ ruta: rutaDelGuion(t), args, casa, cwd, sesion, plataforma, inyectado });
}

const conBarras = (ruta) => require(path.join(GUIONES, 'lib', 'path-shape.js')).driveSlashPath(ruta);

/** El comando `node <guion> <palabras>`, con `/`, y lo que el freno daría en esta pestaña, sin efectos. */
function alFreno({ ruta, args, casa, cwd, sesion, plataforma, inyectado }) {
  const comando = ['node', conBarras(ruta), ...args].map(citar).join(' ');
  if (!SESION.test(String(sesion || ''))) return { ok: false, falla: true, comando, motivo: 'sin sesión no sé a qué pestaña va el cuadro' };
  const evento = { session_id: sesion, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: comando }, cwd: path.resolve(cwd || process.cwd()), permission_mode: 'default' };
  return { ...require('./owner-window.js').cuadroSinEfectos({ pedido: { evento, casa, plataforma }, inyectado }), comando };
}

// las firmas de pipeline.js: la vuelta extra y los revisores que el arnés no vio correr
const DE_PIPELINE = new Set(['smart-reloop', 'check-count']);

/**
 * `show -- <palabras>`: el cuadro de cualquier firma de marker.js o pipeline.js, con el comando sin `node` ni la ruta del
 * guion (el freno de seguridad lee toda mención de marker.js como una llamada). El guion sale de la primera palabra: el
 * de un tipo de TIPOS si es su comando, pipeline.js para las suyas y marker.js para lo demás. Si el comando no pide una
 * firma con cuadro en esta pestaña, el freno lo dice y no hay cuadro: `show` nunca corre el comando ni deja un permiso.
 */
function cuadroAntesDelComando({ palabras, casa, cwd, sesion, plataforma = process.platform, inyectado = {} } = {}) {
  const args = (palabras || []).map(String);
  if (!args.length) return { ok: false, falla: true, porComando: true, motivo: 'falta el comando después de «--» (por ejemplo: show -- adhoc set \'{…}\')' };
  const t = Object.values(TIPOS).find((x) => conSuForma(x, args));
  const ruta = t ? rutaDelGuion(t) : path.join(GUIONES, DE_PIPELINE.has(args[0]) ? 'pipeline.js' : 'marker.js');
  return { ...alFreno({ ruta, args, casa, cwd, sesion, plataforma, inyectado }), porComando: true };
}

// La versión de Claude Code desde la que el comando cambiado por un gancho se mantiene aunque otros ganchos miren el mismo
const CAMBIA_DESDE = '2.1.326';
// `node <guion> <palabras>`, cada palabra suelta, entre comillas simples o entre dobles sin nada que el shell expanda: sin
// operadores, sin variables, sin un segundo comando. Separan sólo el espacio y el tabulador, como en bash: otro blanco
// (`\v`, `\f`, uno de Unicode) queda dentro de la palabra para bash, y acá no se acepta
const PALABRA = /^(?:[\w./:=+%-]+|'[^']*'|"[^"$`\\!]*")(?=[ \t]|$)/;
const sinBordes = (s) => s.replace(/^[ \t]+|[ \t]+$/g, '');
function palabrasDe(texto) {
  const out = [];
  let s = sinBordes(String(texto));
  while (s) {
    const m = PALABRA.exec(s);
    if (!m) return null;
    const w = m[0];
    out.push(w[0] === "'" || w[0] === '"' ? w.slice(1, -1) : w);
    s = sinBordes(s.slice(w.length));
  }
  return out;
}

/**
 * En Windows, el comando de una firma que el freno de seguridad negaría con el cuadro se cambia por su `show -- <…>`: la
 * sesión recibe el cuadro sin la negativa en rojo, con cualquier modelo y sin leer ninguna guía (scripts/hooks/pre-bash.js).
 * Devuelve `{ comando }` con el pedido o null, y null también ante cualquier duda: entonces la negativa sigue como hoy.
 * El comando de la firma nunca corre por acá: corre `show`, que no ejecuta nada ni deja un permiso, y con el click la
 * sesión repite el comando, que el freno revisa entero. Sólo con todo esto:
 *   · Windows y Claude Code (Codex trae `turn_id`) desde `CAMBIA_DESDE`, por la consola Bash;
 *   · la negativa es una sola, la del freno de seguridad (`texto`), con el cuadro de esa misma pregunta;
 *   · el comando es `node <marker.js|pipeline.js> <palabras>` solo, y `show` elige ese mismo guion;
 *   · la consulta sin efectos da el cuadro (si no, `show` diría que no hace falta y la sesión volvería al rojo).
 */
function enVezDeNegar({ evento = {}, texto = '', casa, env = process.env, plataforma = process.platform, inyectado = {} } = {}) {
  if (plataforma !== 'win32' || evento.turn_id || evento.tool_name !== 'Bash') return null;
  const V = require('./claude-versions.js');
  const version = V.runningVersion(env);
  if (!version || V.isOlder(version, CAMBIA_DESDE)) return null;
  const comando = String((evento.tool_input || {}).command || '');
  const m = /^[ \t]*node[ \t]+("[^"]+"|'[^']+'|[^\s'"]+)[ \t]+([^\r\n]+)$/.exec(comando);
  // la ruta del guion, sin nada que el shell lea como otro comando, una variable o un patrón
  if (!m || /[;&|<>$`!()*?{}[\]\r\n]/.test(m[1])) return null;
  const guion = path.basename(m[1].replace(/^["']|["']$/g, '').replace(/\\/g, '/'));
  if (guion !== 'marker.js' && guion !== 'pipeline.js') return null;
  const palabras = palabrasDe(m[2]);
  if (!palabras || !palabras.length) return null;
  const t = Object.values(TIPOS).find((x) => conSuForma(x, palabras));
  const elegido = path.basename(t ? rutaDelGuion(t) : (DE_PIPELINE.has(palabras[0]) ? 'pipeline.js' : 'marker.js'));
  if (elegido !== guion) return null;
  const r = cuadroAntesDelComando({ palabras, casa, cwd: evento.cwd, sesion: evento.session_id, plataforma, inyectado });
  if (!r.ok || !r.cuadro || !r.cuadro.pregunta) return null;
  if (!String(texto).includes('mostrale AskUserQuestion') || !String(texto).includes(r.cuadro.pregunta)) return null;
  return { comando: `node ${citar(conBarras(path.join(__dirname, 'owner-decisions.js')))} show -- ${sinBordes(m[2])}` };
}

/**
 * Lo que imprime `show`: el cuadro para AskUserQuestion y el comando que se corre con el click (sale 0), o el comando de
 * siempre. «No hace falta» también sale 0, por la salida normal: no es un error, y en Windows un código distinto sería
 * otro renglón rojo antes de la firma. Lo que no se pudo mirar sale 2, por la de errores, con el mismo consejo; si el
 * freno no terminó (`retry`), el consejo es repetir: no se sabe si la firma pide el cuadro.
 */
function textoDeShow(r) {
  if (!r.ok && r.retry) return { codigo: 2, salida: `El freno no terminó de mirar esta firma: ${r.motivo}. No quiere decir que no haga falta el cuadro, y no se firmó nada. Repetí el mismo comando, solo, cuando la máquina esté menos cargada; si pasa tres veces, decíselo a la persona con este texto.\n` };
  // con `show -- <comando>`, el comando que se arma lleva un guion elegido por su primera palabra: si no hay cuadro,
  // se corre el que la sesión iba a correr, no ese
  const deSiempre = r.porComando ? 'Corré tu comando como siempre, solo; si pide una firma, el freno da su cuadro. Si el freno lo vuelve a cambiar por este pedido, no lo repitas: decíselo a la persona con este texto.\n'
    : `Corré el comando de siempre${r.comando ? `, solo: ${r.comando}` : ''}; si pide una firma, el freno da su cuadro.\n`;
  if (!r.ok && r.falla) return { codigo: 2, salida: `No pude preparar el cuadro antes: ${r.motivo}. ${deSiempre}` };
  if (!r.ok) return { codigo: 0, salida: `No hace falta pedir el cuadro antes: ${r.motivo}. ${deSiempre}` };
  const oa = OA();
  const desc = Array.isArray(r.cuadro.descripciones) && r.cuadro.descripciones.length === 2 ? r.cuadro.descripciones : ['La sesión corre el comando una vez.', 'No se corre nada.'];
  const preguntas = { questions: [{ question: r.cuadro.pregunta, header: 'Firma', multiSelect: false, options: [
    { label: oa.APRUEBA, description: desc[0] }, { label: oa.NIEGA, description: desc[1] }] }] };
  return { codigo: 0, salida: [
    'El cuadro de esta firma, antes del comando. Mostralo con AskUserQuestion tal cual, sin cambiarle una letra:',
    JSON.stringify(preguntas),
    ...(r.notas.length ? r.notas : []),
    `Con «${oa.APRUEBA}», corré una sola vez, solo y tal cual: ${r.comando}`,
    `Con «${oa.NIEGA}», no lo corras. Sin el click, ese comando se niega igual y el freno da este mismo cuadro.`,
    '',
  ].join('\n') };
}

function main(argv) {
  const [accion, tipo, sep] = argv;
  // `show -- <comando>` (cualquier firma) o `show <tipo> -- <comando de su guion>`
  if (accion === 'show' && (tipo === '--' || (tipo && sep === '--'))) {
    let antes;
    try {
      const donde = { casa: require('./real-home.js').casaDeLaCuenta(), cwd: process.cwd(), sesion: process.env.CLAUDE_CODE_SESSION_ID };
      antes = tipo === '--' ? cuadroAntesDelComando({ palabras: argv.slice(2), ...donde }) : cuadroAntes({ tipo, args: argv.slice(3), ...donde });
    } catch (err) { antes = { ok: false, falla: true, motivo: `se cayó al armarlo (${String((err && err.message) || err).split('\n')[0].slice(0, 200)})` }; }
    const r = textoDeShow(antes);
    // un cuadro que espera un click: PowerShell arranca mientras la persona lo lee (owner-window.js `despertarPowerShell`)
    if (antes && antes.ok) require('./owner-window.js').despertarPowerShell();
    (r.codigo === 0 ? process.stdout : process.stderr).write(r.salida);
    return r.codigo;
  }
  if (accion === 'status' && tipo && sep === undefined) {
    const r = estado({ casa: require('./real-home.js').casaDeLaCuenta(), codigo: tipo });
    if (!r.ok) { process.stderr.write(`owner-decisions: ${r.motivo}\n`); return 1; }
    process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
    return 0;
  }
  if (accion !== 'request' || !tipo || sep !== '--') {
    process.stderr.write([
      'Uso: node owner-decisions.js show -- <el comando de una firma, sin node ni la ruta del guion>',
      '     node owner-decisions.js show <tipo> -- <el comando de su guion, sin la ruta del guion>',
      '     node owner-decisions.js status <código>',
      '     (request ya no muestra cuadros: el click de una decisión no firma por ese camino)',
      `Los tipos: ${Object.entries(TIPOS).map(([k, t]) => `${k} (${t.guion} ${t.comando.join(' ')})`).join(', ')}. Por ejemplo:`,
      '  show plan-approval -- complete-step approve-plan --approved "<qué se aprueba>"',
      '  show critical-waiver -- waive-critical --rule <regla> --reason "<por qué>" [--file <archivo>]',
      '  show runtime-waiver -- runtime-waiver <historia> --acs <n,m>',
      '  show extra-round -- smart-reloop <los mismos argumentos> --extra-round',
      '',
    ].join('\n'));
    return 2;
  }
  // el click se confirma con la conversación de la sesión, y Claude Code la escribe después del gancho que aplica la
  // decisión: por este camino ningún click firmaría. No se muestra un cuadro que no firma, y se dice el camino que sirve
  const otro = SIN_ESTE_CAMINO[tipo] || (TIPOS[tipo]
    ? `corré el comando de siempre (${TIPOS[tipo].guion} ${TIPOS[tipo].comando.join(' ')} …) y mostrá el cuadro que da el freno`
    : `las que hay: ${Object.keys(TIPOS).join(', ')}`);
  process.stderr.write(`owner-decisions: no pregunté nada — el cuadro de una decisión todavía no firma: el click se comprueba con la conversación de la sesión, que se escribe después de aplicarlo. Lo que sirve: ${otro}.\n`);
  return 1;
}

// la emergencia y la llave del dueño no tienen cuadro en el freno: sin este camino, las firma la persona en su terminal
const SIN_ESTE_CAMINO = {
  emergency: 'la persona la firma en su terminal, con `harness.js sign emergency --reason "<por qué>" (--request <número> | --commit)`',
  'owner-key': 'la persona la pone en su terminal, con `owner-key.js on --until <AAAA-MM-DD> --repos <repo> --terminal`',
};

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { PASE, TIPOS, cuerpoDeLaVentana, cuadroAntes, cuadroAntesDelComando, enVezDeNegar, palabrasDe, textoDeShow, TOPE_TOMA_MS, carpeta, huella, selloDeLaPregunta, pedir, cuadroDe, leer, estadoDe, vencerToma, reabrir, estado, alClick, correrElGuion, paseDelGuion, aplicadaAlSalir, procesoVivo, main };
