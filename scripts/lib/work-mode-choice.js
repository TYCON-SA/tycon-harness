#!/usr/bin/env node
'use strict';
/**
 * work-mode-choice.js — el modo de trabajo que elige el dev al encargar una tarea, y su registro.
 *
 * Qué es. Al encargar (al arrancar una corrida con historia, al abrir un camino corto, o la coordinadora al abrir una
 * sesión) el dev elige el modo en el cuadro de opciones. El click lo anota el gancho del cuadro
 * (scripts/hooks/owner-approval-record.js) en el registro de aprobaciones de la máquina, y `record` escribe con él un
 * archivo por elección en `.tycon/work-mode-choices/` del repo del cambio. El agente no puede elegir por el dev: el modelo
 * no llena la respuesta del cuadro, y la carpeta del repo y la del estado no se escriben a mano (story-gate.js,
 * bash-gate-commands.js).
 *
 * Apagado de fábrica. `LIVE` es `false` hasta que salgan los modos. Ninguna variable ni opción de la
 * línea de comandos lo cambia: sólo la opción `live` de las funciones, que usan las pruebas y el laboratorio. Las tres
 * entradas llaman con `live: WMC.LIVE`.
 *
 * El registro (un `.json` por elección, con el nombre sacado de su contenido, como signed-record-folder.js): `version`,
 * `cambio` (la rama), `tanda` (la de `pipeline.js start --batch`, o null), `modo` y `nombre`, `como` (`click`,
 * `terminal`, `propuesta` o `sin-persona`), `eligio`, `propuso`, `nota`, `sin_persona_por`, `copia` (el modo tal como lo
 * dio readModes) y `huella_modo` (su sha256), `sesion`, `en` y `cuadro` (`{ aprobacion, firma: 'work-mode', via,
 * aprobada_en, huella }`, ausente sólo sin persona). `work-mode` nombra el cuadro: no es una firma del catálogo.
 *
 * Reglas:
 *   · Un cuadro cerrado sin respuesta no elige nada: no se toma el predeterminado.
 *   · Sin persona presente (la marca owner-away o un proceso sin sesión; el modo autónomo de la ejecución no cuenta) se escribe el
 *     predeterminado de ese momento, nunca otro. La excepción es el camino corto que abrió una firma delegada con la marca
 *     puesta (`firma`, la que devolvió la firma: nunca un argumento del comando): va en un modo sin historia ni prioridad,
 *     con la causa `delegacion`, y vale sólo con esa firma en el registro de ESTA máquina.
 *   · Subir de modo (el nuevo tiene prendido todo lo que tenía el vigente) vale siempre; bajar, sólo antes de programar.
 *   · Un registro se acepta sólo con su cuadro en el registro de aprobaciones de ESTA máquina: uno traído de otra rama u
 *     otra máquina sale rechazado. La CI todavía no lo verifica.
 *   · Un registro sin persona no tapa el modo que eligió una persona.
 *   · Lo que la coordinadora dejó elegido para una carpeta vale 12 horas, y sólo para el trabajo de esa rama.
 *   · Un registro que no se puede leer no es «sin modo»: se dice.
 *   · Con menos de dos modos activos no hay nada que elegir: ni cuadro ni registro.
 *   · Con más de cuatro, el cuadro trae tres y «Ver los demás (N)», que da la lista entera para el chat. Ni ese click ni lo
 *     que la persona escriba después eligen: elige el click sobre el nombre de un modo, en el cuadro que arma `pick`.
 *
 *   askFor({ tree, sesion, cambio, tanda, historia, casa, live }) → { questions, pregunta, sello } | { sinPersona, motivo } | null
 *   record({ repo, sesion, cambio, tanda, historia, tree, casa, live, base, proposal, why, firma }) → { ok, archivo } | { ok: false, motivo }
 *   read({ repo, base, tanda, casa }) → { aceptados, rechazados, vigente }
 *   prLine({ repo, base, casa }) → { code, lines }
 *   pick({ casa, tree, sello, texto }) → { ok, cuadro } | { ok: false, motivo, lista? }   el cuadro con el modo que se escribió
 *   proposeModes({ tasks, tree, sesion, casa, live }) · openChoice({ tarea, coordinadora, name, cwd, casa, live })
 *   atEntry(...) — lo que llama cada entrada: la elección nueva; si no hay, el modo que la rama ya tiene; si no, el
 *   predeterminado sin persona presente, o el cuadro.
 *
 * Línea de comandos (sólo lee):
 *   node scripts/lib/work-mode-choice.js pr-line --repo <repo> [--base <ref>]   el renglón del pedido; sale 1 sin registro
 */
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnGit } = require('./clean-git-env.js');

const ROOT = path.join(__dirname, '..', '..');
const LIB = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib');

// apagado hasta la salida de los modos: lo cambia un commit, nunca una variable
const LIVE = false;
const VERSION = 1;
const CARPETA = path.join('.tycon', 'work-mode-choices');
const FIRMA = 'work-mode';
const VENCE_MIN = 30;
const MAX_OPCIONES = 4;
const CLAVES = Object.freeze(['version', 'cambio', 'tanda', 'modo', 'nombre', 'como', 'eligio', 'propuso', 'nota', 'sin_persona_por', 'copia', 'huella_modo', 'sesion', 'en', 'cuadro']);
const COMOS = Object.freeze(['click', 'terminal', 'propuesta', 'sin-persona']);
const DELEGACION = 'delegacion';
const CAUSAS = Object.freeze(['owner-away', 'proceso', DELEGACION]);
// lo que no cuenta como código para bajar de modo: el registro, las historias y la carpeta de la corrida
const NO_ES_CODIGO = [/^\.tycon\/work-mode-choices\//, /^specs\//, /^\.advisors\/pipeline-runs\//];

const APAGADO = 'los modos de trabajo todavía están apagados: no se pide ni se registra el modo';
const SIN_ELEGIR = 'el modo no quedó elegido: el cuadro no tiene una respuesta de la persona (no se toma el predeterminado por eso)';
const NO_TAREA = 'esa tarea no tiene modo elegido: falta el click del dev en el cuadro de la coordinadora, o venció';
const BAJAR = 'bajar de modo sólo vale antes de programar: el cambio ya tiene código';
const POCOS = (n) => `hay menos de dos modos activos (${n}): no hay nada que elegir, así que no se arma el cuadro ni se registra el modo`;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const una = (s, n) => { const t = String(s == null ? '' : s).replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const sinControles = (s) => String(s == null ? '' : s).replace(/\p{Cc}|\p{Cf}/gu, ' ');
const on = (o) => (o && typeof o.live === 'boolean' ? o.live : LIVE);
const ahoraDe = (o) => (o && o.ahora != null ? Number(o.ahora) : Date.now());
const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };
const sra = () => require('./signed-record-approval.js');
const oa = () => require('./owner-approvals.js');
const casaDe = (o) => (o && o.casa) || require('./real-home.js').casaDeLaCuenta();
const stateDir = (casa) => require(path.join(LIB, 'state-dir.js')).stateDir(casa);
// la regla de rutas del pipeline; esta biblioteca ya carga la carpeta de la skill para saber la del estado
const rutas = () => require(path.join(LIB, 'path-resolver.js'));
const estadoModos = (casa) => path.join(stateDir(casa), 'work-mode-choices');
const huellaModo = (copia) => sha(sra().canonico(copia));
const igual = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

function git(cwd, args) {
  const r = spawnGit(String(cwd), args, { timeout: 'none', maxBuffer: 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
}
/** El punto en común de la rama con `base`, o el de una mezcla sin cerrar si es más nuevo (open-merge-base.js); null si git falla. */
function puntoComun(repo, base) {
  const run = (a) => { const r = git(repo, a); return { ok: r != null, out: r == null ? '' : r.trim() }; };
  return require(path.join(LIB, 'open-merge-base.js')).mergeBaseWithOpenMerge(base, run).sha || null;
}
const ramaDe = (repo) => { const r = git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']); return r ? r.trim() : null; };
const devDe = (repo) => { const r = git(repo, ['config', 'user.name']); return r && r.trim() ? r.trim() : null; };
/** La base del cambio: la dada, o la primera que exista de origin/main, origin/master, main, master. */
function baseDe(repo, base) {
  for (const b of base ? [base] : ['origin/main', 'origin/master', 'main', 'master']) {
    if (git(repo, ['rev-parse', '--verify', '--quiet', `${b}^{commit}`])) return b;
  }
  return null;
}

/** Los modos activos en el orden del cuadro: el predeterminado primero, después los demás como vienen. */
function modosDe(tree) {
  const WM = require('./work-modes.js');
  const r = tree ? WM.readModes({ tree }) : WM.readModes();
  const def = r.default;
  return { def, activos: [def, ...r.active.filter((m) => !(m.id === def.id && m.source === def.source))] };
}
/** Los modos activos en el orden del cuadro (la lista numerada de la terminal de Codex). */
const modosActivos = (tree) => modosDe(tree).activos;
const nombres = (activos) => activos.map((m) => `«${m.name}»`).join(', ');
const delNombre = (activos, texto) => activos.find((m) => igual(m.name, texto)) || null;

// --- quién está ------------------------------------------------------------------------------------------------------

/**
 * Por qué no hay una persona presente, o null si la hay: la marca owner-away (`owner-away`) o un proceso sin sesión
 * (`proceso`, la noche). El modo autónomo de la ejecución no cuenta: viene prendido en toda ejecución, y contarlo
 * dejaría al dev sin cuadro siempre.
 */
function sinPersonaDe({ casa, sesion, ahora }) {
  if (!sesionDe({ sesion })) return 'proceso';
  if (ausente(casa, ahora)) return 'owner-away';
  return null;
}

// --- el cuadro -------------------------------------------------------------------------------------------------------

/** Para qué conviene un modo, en un renglón y sin caracteres de control, o null si no lo dice. */
const fraseDe = (modo) => (typeof modo.purpose === 'string' && modo.purpose.trim() ? una(sinControles(modo.purpose), 160) : null);
/**
 * ¿La frase del modo es la de fábrica y ya dice `que`? Entonces el cuadro no lo repite: «pasa primero» en «Urgencia»,
 * «historia» en «Cambio chico». La frase de la organización puede no contarlo, y con ella todo se dice.
 */
const yaLoDice = (modo, que) => {
  const fabrica = require('./work-modes.js').FACTORY_MODES.find((m) => m.id === modo.id);
  return Boolean(fabrica) && typeof modo.purpose === 'string' && modo.purpose === fabrica.purpose && fabrica.purpose.includes(que);
};
const soloPrecio = (modo) => require('./work-modes.js').priceLine(modo, { conLaFila: !yaLoDice(modo, 'pasa primero') });
/** Para qué conviene un modo, si lo dice, y lo que cuesta: lo que la terminal de Codex dice al lado del nombre. */
const precioDe = (modo) => [fraseDe(modo), soloPrecio(modo)].filter(Boolean).join(' · ');
/** «con historia completa», «con historia corta» o «sin historia»; nada si la frase de fábrica ya lo dice. */
const historiaDe = (modo) => (yaLoDice(modo, 'historia') ? null
  : modo.story === 'full' ? 'con historia completa' : modo.story === 'short' ? 'con historia corta' : 'sin historia');

// `def`: el predeterminado; `activos` puede venir filtrada y no traerlo, y entonces no lleva la marca ninguno
function opcionesDe(activos, { def = activos[0], primero = null, porque = null } = {}) {
  const orden = primero ? [primero, ...activos.filter((m) => m !== primero)] : activos;
  const opciones = orden.slice(0, MAX_OPCIONES).map((m) => ({
    label: m.name,
    // la frase primero: es lo que se lee sin desplegar la opción
    description: [fraseDe(m), m === primero && porque ? `Propuesto: ${una(porque, 160)}` : null, m === def ? '(predeterminado)' : null, historiaDe(m), soloPrecio(m)]
      .filter(Boolean).join(' · '),
  }));
  return opciones;
}

/**
 * El cuadro para elegir el modo de `cambio` (y de su `tanda`): una pregunta con los modos activos y el sello «modo de
 * trabajo · sesión <id> · código <huella>». Apagado → null. Sin persona presente (owner-away) → `{ sinPersona, motivo }`.
 */
// la sesión, o null sin ninguna: `_nosession` es el nombre de relleno que usa el arnés cuando no hay id (session-id.js)
const sesionDe = (o) => (o.sesion && o.sesion !== '_nosession' ? o.sesion : null);

// ¿está puesta la marca owner-away a la hora `ahora` (la del llamador: la marca vence a las 24 h)? Sin poder leerla, la
// persona cuenta como presente (como en sinPersonaPor)
function ausente(casa, ahora) {
  try { return Boolean(require('./owner-away.js').get({ estado: stateDir(casa), ahora }).mark); } catch (_) { return false; }
}
const AUSENTE = 'la persona no está (marca owner-away): no se arma el cuadro; corre el predeterminado, sin persona presente';

/**
 * Los modos que ofrece el cuadro: los activos, o sólo los de `o.modos` (ids) si viene la lista (`choose`, con el núcleo
 * de datos tocado).
 */
function ofrecidos(activos, o) {
  return Array.isArray(o.modos) ? activos.filter((m) => o.modos.includes(m.id)) : activos;
}

function askFor(o = {}) {
  if (!on(o)) return null;
  const casa = casaDe(o);
  const sesion = sesionDe(o);
  const { def, activos: todos } = modosDe(o.tree);
  const activos = ofrecidos(todos, o);
  if (activos.length < 2 && !Array.isArray(o.modos)) return { sinModos: true, motivo: POCOS(activos.length) };
  if (!activos.length) return { sinModos: true, motivo: 'ningún modo activo cumple lo que pide el cambio: no hay nada que ofrecer' };
  if (!sesion) return { sinPersona: 'proceso', motivo: 'sin sesión no hay quién haga click: no se arma el cuadro; corre el predeterminado, sin persona presente' };
  // `presente`: quien corre `choose` está ahí, aunque la marca de ausente siga puesta
  if (o.presente !== true && ausente(casa, ahoraDe(o))) return { sinPersona: 'owner-away', motivo: AUSENTE };
  const tanda = o.tanda == null ? null : String(o.tanda);
  const historia = o.historia == null ? null : String(o.historia);
  const cambio = o.cambio || (o.repo ? ramaDe(o.repo) : null);
  const codigo = sha(sra().canonico({ modos: activos.map((m) => [m.id, m.name]), cambio, tanda, historia, sesion })).slice(0, 12);
  const sello = `modo de trabajo · sesión ${sesion} · código ${codigo}`;
  const objeto = historia ? `la historia ${historia}${tanda ? `, tanda ${tanda}` : ''}` : `el cambio ${cambio}`;
  const porque = o.porque ? ` ${una(o.porque, 240)}.` : '';
  const pregunta = `¿Con qué modo de trabajo va ${objeto}?${porque} Queda registrado con el cambio. (${sello})`;
  return { questions: [{ question: pregunta, header: 'Modo', multiSelect: false, options: opcionesConLista(activos, { casa, pregunta, pedido: o.pedido || o.why, def }) }], pregunta, sello };
}

// --- la lista entera, cuando hay más modos de los que entran en el cuadro ----------------------------------------------

const VER_LOS_DEMAS = 'Ver los demás';
const EN_EL_CUADRO = MAX_OPCIONES - 1;
const plano = (s) => String(s == null ? '' : s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
const pideLaLista = (texto) => /^ver los demas(?: \(\d+\))?$/.test(plano(texto));

// lo que dice cualquier pedido: no acerca un modo más que otro
const PALABRAS_VACIAS = new Set(('para algo alguien nuevo nueva cambio cambia cambiar arreglo arreglar trabajo modo historia pedido tarea como cuando donde '
  + 'desde hasta sobre entre cada todo toda otro otra este esta esto tiene tener hacer hace puede poder usar usan necesita existe primero esperar porque').split(' '));
/** Una palabra como está, sin su «s» y sin su «es»: el plural y el singular se encuentran. */
const formasDe = (w) => { const p = plano(w); return [p, p.replace(/s$/, ''), p.replace(/es$/, '')]; };
const palabrasDe = (s) => (String(s == null ? '' : s).toLowerCase().match(/\p{L}{4,}/gu) || []).filter((w) => !formasDe(w).some((f) => PALABRAS_VACIAS.has(f)));

/**
 * Los modos en el orden de la lista: los tres del cuadro y los demás por el alfabeto. Los tres son el que propone la
 * coordinadora (`primero`), los que comparten más palabras con el `pedido` y, si queda afuera, el predeterminado en el
 * tercer lugar; sin nada que los distinga, el predeterminado y el orden del perfil. `coincide(modo)`: con qué palabras del
 * pedido, en una frase, o null.
 */
function ordenDeLaLista(activos, { def, primero = null, pedido = null }) {
  const pide = new Set(palabrasDe(pedido).flatMap(formasDe));
  const comunes = new Map(activos.map((m) => [m, [...new Set(palabrasDe(`${m.name} ${m.purpose || ''}`).filter((w) => formasDe(w).some((f) => pide.has(f))))]]));
  const puntos = (m) => (m === primero ? Infinity : comunes.get(m).length);
  // `sort` conserva el orden de los iguales: con los mismos puntos, el predeterminado y después el del perfil
  const tres = [...activos].sort((a, b) => (puntos(a) === puntos(b) ? Number(b === def) - Number(a === def) : puntos(b) - puntos(a))).slice(0, EN_EL_CUADRO);
  if (activos.includes(def) && !tres.includes(def)) tres[tres.length - 1] = def;
  const coincide = (m) => (m !== primero && comunes.get(m).length ? `Va con tu pedido: habla de ${comunes.get(m).slice(0, 2).map((w) => `«${w}»`).join(' y ')}.` : null);
  return { orden: [...tres, ...activos.filter((m) => !tres.includes(m)).sort((a, b) => a.name.localeCompare(b.name, 'es'))], coincide };
}

/** Un renglón por modo, con la frase entera. `numero` da el de cada uno: en una parte de la lista, el que tiene en la entera. */
function renglonesDeLaLista(modos, def, numero = (i) => i + 1) {
  const { stepsOf } = require('./work-modes.js');
  return modos.map((m, i) => {
    const frase = typeof m.purpose === 'string' && m.purpose.trim() ? una(sinControles(m.purpose), Infinity).replace(/\.$/, '') : null;
    const fila = m.priority === true && !yaLoDice(m, 'pasa primero') ? 'pasa primero en la fila' : null;
    return `${numero(i)}. **${m.name}** — ${[frase, m === def ? 'es el predeterminado' : null, fila, `${stepsOf(m).length} pasos`].filter(Boolean).join(' · ')}`;
  }).join('\n');
}
const COMO_SE_ELIGE = 'Escribí el número o el nombre del que querés.';

/** Lo que hace el agente después de mostrar la lista: la persona contesta en el chat, y su click va en el cuadro de `pick`. */
function despuesDeLaLista(sello) {
  const { homeCommand } = require(path.join(LIB, 'home-command.js'));
  return `Con lo que conteste, corré ${homeCommand('.tycon/harness/scripts/lib/work-mode-choice.js')} pick --seal "${sello}" --answer "<lo que escribió>", mostrá el cuadro que da y, con el click, volvé a entrar`;
}

const listaPath = (casa, codigo) => path.join(estadoModos(casa), 'lists', `${codigo}.json`);
/** La lista que quedó guardada con ese sello, o null. */
function listaDe(casa, sello) {
  const s = oa().selloDeModo(`(${sello})`);
  const g = s && leerJson(listaPath(casa, s.codigo));
  return g && Array.isArray(g.orden) && (oa().selloDeModo(g.pregunta) || {}).sello === s.sello ? g : null;
}
/** Los modos de una lista guardada, en su orden, o null sin lista o si el perfil cambió desde entonces. */
function modosDeLaLista(g, activos) {
  const orden = (g ? g.orden : []).map((x) => activos.find((m) => m.id === x.id && m.name === x.name));
  return orden.length && !orden.includes(undefined) ? orden : null;
}
/**
 * Las opciones del cuadro de `pregunta`. Con más modos de los que entran, tres y «Ver los demás (N)», y la lista entera
 * queda en el estado de la máquina con el código del sello: la leen `pick`, el click que la pide y la terminal de Codex.
 * Sin `pedido` (un camino corto ya abierto no lo repite), vale el orden de la lista que ya salió para esa pregunta.
 */
function opcionesConLista(activos, { casa, pregunta, pedido = null, def = activos[0], primero = null, porque = null, ...resto }) {
  if (activos.length <= MAX_OPCIONES) return opcionesDe(activos, { ...resto, def, primero, porque });
  const { sello, codigo } = oa().selloDeModo(pregunta);
  const previa = pedido ? null : listaDe(casa, sello);
  const antes = modosDeLaLista(previa, activos);
  const { orden, coincide } = antes ? { orden: antes, coincide: (m) => previa.orden[antes.indexOf(m)].porque } : ordenDeLaLista(activos, { def, primero, pedido });
  const texto =`Los ${orden.length} modos. Los tres primeros son los del cuadro; los demás van por orden alfabético.\n\n${renglonesDeLaLista(orden, def)}\n\n${COMO_SE_ELIGE}`;
  const f = listaPath(casa, codigo);
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `${JSON.stringify({ pregunta, orden: orden.map((m) => ({ id: m.id, name: m.name, porque: coincide(m) })), texto, resto })}\n`);
  } catch (_) { /* sin guardarla, el cuadro sale igual y el nombre exacto se puede escribir en «Other» */ }
  return [...opcionesDe(orden.slice(0, EN_EL_CUADRO), { ...resto, def, primero, porque }).map((x, i) => ({ ...x, description: [coincide(orden[i]), x.description].filter(Boolean).join(' · ') })),
    { label: `${VER_LOS_DEMAS} (${orden.length - EN_EL_CUADRO})`, description: `La lista entera de los ${orden.length}, numerada. Elegís por número o por nombre.` }];
}

/**
 * Lo que escribió la persona contra los nombres de la lista, en su orden: `{ hay: [<lugar>…], entero }` o `{ motivo }`.
 * `entero`: un número de la lista o un nombre completo, que gana a los que lo contienen. Las tildes cuentan primero: dos
 * modos pueden diferenciarse sólo en una, y sin ella son dos que se parecen.
 */
function buscarEnLaLista(nombresDeLaLista, texto) {
  const t = plano(texto);
  const total = nombresDeLaLista.length;
  if (!t) return { motivo: 'No escribió un número ni un nombre' };
  if (/^\d+$/.test(t) && Number(t) >= 1 && Number(t) <= total) return { hay: [Number(t) - 1], entero: true };
  const lugares = (coincide) => nombresDeLaLista.flatMap((n, i) => (coincide(n) ? [i] : []));
  const [hay = []] = [lugares((n) => igual(n, texto)), lugares((n) => plano(n) === t)].filter((x) => x.length);
  if (hay.length === 1) return { hay, entero: true };
  if (/^\d+$/.test(t)) return { motivo: `No hay un modo ${una(t, 12)}: la lista va del 1 al ${total}` };
  const parecidos = hay.length ? hay : lugares((n) => plano(n).includes(t));
  return parecidos.length ? { hay: parecidos, entero: false } : { motivo: `Ningún modo se llama «${una(texto, 60)}»` };
}

/**
 * Lo que la persona escribió (`texto`) después de ver la lista del `sello`. No elige: arma el cuadro con el nombre del modo, o
 * con los dos o tres que se parecen, y la misma pregunta de antes, para que el click valga como en el primero. Con más, los
 * nombra con su número. `{ ok, cuadro }` o `{ ok: false, motivo, lista?, otra? }` (`otra`: puede escribir de nuevo).
 */
function pick(o = {}) {
  const g = listaDe(casaDe(o), o.sello);
  if (!g) return { ok: false, motivo: 'ese sello no es el de una lista de modos de esta máquina: volvé a entrar' };
  const { def, activos } = modosDe(o.tree);
  const orden = modosDeLaLista(g, activos);
  if (!orden) return { ok: false, motivo: 'los modos cambiaron desde que salió la lista: volvé a entrar' };
  const { hay, motivo } = buscarEnLaLista(orden.map((m) => m.name), o.texto);
  if (motivo) return { ok: false, motivo, otra: true };
  const modos = hay.map((i) => orden[i]);
  if (modos.length > EN_EL_CUADRO) return { ok: false, motivo: `Con «${una(o.texto, 60)}» hay ${modos.length}`, lista: `${renglonesDeLaLista(modos, def, (i) => hay[i] + 1)}\n\n${COMO_SE_ELIGE}` };
  const options = [...opcionesDe(modos, { ...g.resto, def }).map((x, i) => ({ ...x, description: `Es el ${hay[i] + 1} de la lista. · ${x.description}` })), { label: VER_LOS_DEMAS, description: 'Vuelve a la lista entera.' }];
  return { ok: true, cuadro: { questions: [{ question: g.pregunta, header: 'Modo', multiSelect: false, options }], pregunta: g.pregunta, sello: o.sello } };
}

/**
 * Cómo sigue una respuesta del cuadro largo que todavía no elige: «Ver los demás», un número o un nombre a medias. Null si
 * ese cuadro no tiene lista o si la respuesta es el nombre de un modo. Con algo que mostrar lleva `cuadro`, aunque sea sin
 * preguntas: sin él, el arranque seguiría como si no faltara elegir (lib/run-mode.js `modoAlArrancar`).
 */
function sinElegir({ casa, tree, pregunta, respuesta }) {
  const { sello } = oa().selloDeModo(pregunta) || {};
  const g = sello ? listaDe(casa, sello) : null;
  if (!g || g.orden.some((x) => igual(x.name, respuesta))) return null;
  const conLista = (dice, lista) => ({ motivo: `${dice}. Escribí esta lista tal cual en el chat, sin abrir otro cuadro, y terminá el turno:\n\n${lista}\n\n${despuesDeLaLista(sello)}`, lista, cuadro: { sello } });
  if (pideLaLista(respuesta)) return conLista('La persona pidió ver los demás modos', g.texto);
  const r = pick({ casa, tree, sello, texto: respuesta });
  if (r.ok) return { motivo: `«${una(respuesta, 60)}» no es el nombre entero de un modo. Mostrá este cuadro tal cual y volvé a entrar`, cuadro: r.cuadro };
  return r.lista ? conLista(r.motivo, r.lista) : { motivo: r.motivo };
}

// --- los clicks ------------------------------------------------------------------------------------------------------

const usada = (casa, id) => fs.existsSync(path.join(oa().carpeta(casa), 'usadas', id));
const fresca = (r, ahora, min = VENCE_MIN) => { const edad = ahora - Date.parse(r.ts); return edad >= 0 && edad <= min * 60000; };
// la elección de una tarea que espera sesión con su ficha (work-priority.js) vale lo que vale la ficha: 12 horas
const VENCE_TAREA_MIN = 12 * 60;
const wp = () => require('./work-priority.js');
const tareaConFicha = (casa, id) => /^[0-9a-f]{12}$/.test(String(id || '')) && fs.existsSync(path.join(wp().tareasDir(casa), `${id}.json`));

/**
 * El click más nuevo, sin usar y de los últimos `ventanaMin` minutos (30 si no se dice), de `sesion` en la pregunta
 * `pregunta`. Uno anterior a otro ya usado en la misma pregunta no vale: la persona lo reemplazó.
 */
function clickDe(casa, sesion, pregunta, ahora, ventanaMin = VENCE_MIN) {
  let rs = [];
  try { rs = oa().leerSesion(casa, sesion); } catch (_) { rs = []; }
  const suyos = rs.filter((r) => r.sesion === sesion && r.tipo === 'modo' && r.pregunta === pregunta && typeof r.respuesta === 'string');
  const ultimoUsado = Math.max(...suyos.filter((r) => usada(casa, r.id)).map((r) => Date.parse(r.ts)));
  return suyos.filter((r) => fresca(r, ahora, ventanaMin) && !usada(casa, r.id) && Date.parse(r.ts) > ultimoUsado)
    .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))[0] || null;
}

/** La constancia de Codex con el sello del cuadro y su marca de la terminal. */
function terminalDe(casa, sesion, sello, ahora, ventanaMin = VENCE_MIN) {
  let rs = [];
  try { rs = oa().leerSesion(casa, sesion); } catch (_) { rs = []; }
  const c = rs.filter((r) => r.sesion === sesion && r.tipo === 'terminal' && r.plataforma === 'codex' && r.sello === sello && fresca(r, ahora, ventanaMin) &&!usada(casa, r.id))
    .sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));
  return c.find((r) => marcaVale(casa, r)) || null;
}
function marcaVale(casa, r) {
  let m;
  try { m = require('./harness-sign.js').marcaDeConstancia({ casa, sesion: r.sesion, ts: r.ts }); } catch (_) { return false; }
  return Boolean(m) && m.sesion === r.sesion && m.sello === r.sello && m.texto === r.texto && m.ts === r.ts && m.renglon === r.id;
}

/** El renglón del registro de aprobaciones con ese id, en cualquier sesión de esta máquina, o null. */
function aprobacionEnLaMaquina(casa, id) {
  const dir = oa().carpeta(casa);
  let archivos = [];
  try { archivos = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')); } catch (_) { return null; }
  for (const f of archivos) {
    let rs = [];
    try { rs = oa().leerSesion(casa, f.slice(0, -'.jsonl'.length)); } catch (_) { continue; }
    const r = rs.find((x) => x.id === id);
    if (r) return r;
  }
  return null;
}

// --- subir y bajar ---------------------------------------------------------------------------------------------------

/**
 * El registro con la copia del modo completa, para leer sus pasos y sus casillas: la pudo escribir otra versión del arnés
 * (work-modes.js `completeMode`). La huella sigue siendo la de la copia escrita, así que se mira antes. Con `log`, anota
 * qué se completó y qué no se conoce. Un paso desconocido no queda en la copia: sus acciones correrían. El mismo
 * registro si no hay nada que cambiar.
 */
function withFullCopy(reg, { log } = {}) {
  const { MODE_STEPS, completeMode } = require('./work-modes.js');
  const { mode, completed, ignored } = completeMode(reg.copia);
  // una constancia armada a mano puede traer cualquier cosa en `steps`: la rechaza quien la lee
  const pasos = mode && typeof mode.steps === 'object' ? mode.steps : null;
  const deMas = Object.keys(pasos || {}).filter((id) => !MODE_STEPS.some((s) => s.id === id));
  for (const id of deMas) delete mode.steps[id];
  // `source` lo agrega readModes a cada modo: no es de otra versión
  const rutas = { completed: completed.map((c) => c.ruta), ignored: ignored.map((c) => c.ruta).filter((r) => r !== 'source') };
  for (const [que, lista] of Object.entries(rutas)) {
    if (log && lista.length) log({ name: `mode-copy-${que}`, status: 'ok', modo: reg.modo, tanda: reg.tanda == null ? null : String(reg.tanda), cambio: reg.cambio, rutas: lista });
  }
  return completed.length || deMas.length ? { ...reg, copia: mode } : reg;
}

/**
 * ¿`nuevo` tiene prendido cada paso y cada casilla que tenía `vigente`? Lo que ni sube ni baja cuenta como bajar. Se
 * comparan completos, y sólo lo que esta versión conoce: lo demás no corre. Con una copia mal formada no se puede
 * comparar, y cuenta como bajar.
 */
const NO_CUENTAN_PARA_SUBIR = new Set(['final_summary', 'by_person']);
function sube(vigente, nuevo) {
  const WM = require('./work-modes.js');
  const copias = [vigente, nuevo].map((c) => WM.completeMode(c));
  if (copias.some((c) => c.problems.length)) return false;
  const [v, n] = copias.map((c) => c.mode.steps);
  return WM.MODE_STEPS.every((s) => v[s.id].on !== true || n[s.id].on === true)
    // no cuentan para subir ni bajar de modo: el resumen final, que no controla nada (dos renglones del cierre); «lo
    // aprueba una persona», porque pasar de Mejora a Funcionalidad nueva es subir, como hoy, y producción, base de datos y
    // quién ve qué van igual a una persona (plan-review.js approverOf); y una casilla `onlyData`, que todavía no decide nada
    && WM.MODE_CHECKS.filter((c) => !NO_CUENTAN_PARA_SUBIR.has(c.id) && !c.onlyData).every((c) => v[c.step].checks[c.id] !== true || n[c.step].checks[c.id] === true);
}

/**
 * ¿En `p` cambió sólo lo que escribe el arranque de una corrida, en el disco y en lo preparado? En el `.gitignore`, los
 * renglones que agrega al final (`ignore`: es el del repo): con uno propio, el archivo cuenta. En una historia fuera de
 * `specs/`, los renglones de su estado.
 */
function onlyFromStart(repo, mb, p, ignore) {
  if (!ignore && !/\.md$/i.test(p)) return false;
  let disk;
  try { disk = fs.readFileSync(path.join(git(repo, ['rev-parse', '--show-toplevel']).trim(), p), 'utf8'); } catch (_) { return false; }
  if (!ignore && !require(path.join(LIB, 'save-ok.js')).declaraHistoriaElTexto(disk)) return false;
  const lines = (t) => String(t || '').split(/\r?\n/).filter((l) => l || !ignore);
  const before = lines(git(repo, ['cat-file', 'blob', `${mb}:${p}`]));
  const added = ignore ? require(path.join(LIB, 'pipeline-reports.js')).GITIGNORE_FROM_START : [];
  const started = (l) => (ignore ? l : l.replace(/^(\s*status\s*:\s*)["']?[\w-]+["']?/i, '$1in-progress'));
  return [disk, git(repo, ['cat-file', 'blob', `:${p}`])].map(lines)
    .every((now) => before.every((l, i) => now[i] === l || now[i] === started(l)) && now.slice(before.length).every((l) => added.includes(l)));
}

/**
 * El primer archivo de código del cambio (commits desde la base y lo que no está commiteado), o null si no hay. Si git
 * no deja mirar (sin base, sin merge-base, un diff o un ls-files que fallan) devuelve `{ ciego: <por qué> }`: no poder
 * mirar no es «no hay código».
 */
function primerCodigo(repo, base) {
  const cambiados = [];
  const b = baseDe(repo, base);
  if (!b) return { ciego: base ? `la base ${base} no existe` : 'no encontré la base (origin/main, origin/master, main ni master)' };
  const mb = puntoComun(repo, b);
  if (!mb) return { ciego: `git merge-base con ${b} falló` };
  // la carpeta y lo preparado contra el punto en común, no los commits más el estado contra HEAD: con una mezcla de main
  // sin cerrar, el estado muestra lo que trae la mezcla como tocado, y no es del cambio
  // con `-z`, cada nombre llega tal cual es: `onlyFromStart` lee el archivo con él
  const diff = git(repo, ['diff', '--name-only', '-z', mb]);
  const preparado = git(repo, ['diff', '--name-only', '-z', '--cached', mb]);
  if (diff == null || preparado == null) return { ciego: 'git diff falló' };
  cambiados.push(...diff.split('\0'), ...preparado.split('\0'));
  // todo el repo y desde su raíz, como el diff: `repo` puede ser una subcarpeta
  const sinSeguir = git(repo, ['ls-files', '--others', '--exclude-standard', '--full-name', '-z', '--', ':/']);
  if (sinSeguir == null) return { ciego: 'git ls-files falló' };
  cambiados.push(...sinSeguir.split('\0'));
  // con una subcarpeta como repo, el registro, las historias y el .gitignore del arranque están adentro de ella
  const sub = (git(repo, ['rev-parse', '--show-prefix']) || '').replace(/\r?\n$/, '');
  const formas = (p) => (sub && p.startsWith(sub) ? [p, p.slice(sub.length)] : [p]);
  return cambiados.filter(Boolean)
    .find((p) => !formas(p).some((x) => NO_ES_CODIGO.some((re) => re.test(x))) && !onlyFromStart(repo, mb, p, formas(p).includes('.gitignore'))) || null;
}

// --- escribir --------------------------------------------------------------------------------------------------------

function escribir(repo, reg) {
  return escribirEn(path.join(repo, CARPETA), reg);
}
function escribirEn(carpeta, reg) {
  const texto = JSON.stringify(reg);
  const destino = path.join(carpeta, require(path.join(LIB, 'signed-record-folder.js')).nombreDe(texto));
  fs.mkdirSync(carpeta, { recursive: true });
  fs.writeFileSync(destino, `${texto}\n`, { flag: 'wx' });
  return destino;
}

function pendientePath(casa, cwd) { return path.join(estadoModos(casa), 'pending', `${sha(real(cwd))}.json`); }
/** Borra la elección pendiente. Si no se puede, sigue en el disco y la próxima entrada la vuelve a mirar. */
function soltar(f) { try { fs.rmSync(f, { force: true }); } catch (_) { /* la mira la próxima entrada */ } }
function leerJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } }

/**
 * ¿La elección pendiente es de otra rama? Vale en la rama en que estaba la carpeta al abrir y en una que se creó después:
 * la que se hizo la sesión para su trabajo. Sin la hora en que se creó (el reflog), es de otra.
 */
function deOtraRama(repo, pendiente, cambio) {
  if (!pendiente || !pendiente.cambio || pendiente.cambio === cambio) return false;
  const entradas = (git(repo, ['log', '-g', '--date=unix', '--format=%gd %gs', `refs/heads/${cambio}`, '--']) || '').trim().split('\n');
  const creada = /@\{(\d+)\} branch: Created/.exec(entradas[entradas.length - 1]);
  return !creada || (Number(creada[1]) + 1) * 1000 <= Date.parse(pendiente.ts);
}

/**
 * Escribe el registro de la elección de `cambio` en el repo. En orden: la elección pendiente que dejó la coordinadora
 * para esta carpeta; el click de la persona (o la constancia de Codex) en el cuadro de `askFor`; con `sigueVigente` (las
 * entradas), el modo que la rama ya tiene, sin escribir otro registro; sin persona presente, el predeterminado.
 * `{ ok, archivo, registro, aviso? }` (`aviso`: la elección que se descartó sin la persona, o un registro ilegible) o
 * `{ ok: false, motivo, sinClick?, negado?, historia? }`: con `sinClick`, falta una respuesta que valga; con `negado`, la delegación no pone un modo (`historia`, la del que la rama ya tiene).
 */
function record(o = {}) {
  if (!on(o)) return { ok: false, motivo: APAGADO };
  const casa = casaDe(o);
  const ahora = ahoraDe(o);
  if (!o.repo) return { ok: false, motivo: 'falta el repo del cambio' };
  const repo = real(o.repo);
  const sesion = sesionDe(o);
  const cambio = o.cambio || ramaDe(repo);
  if (!cambio) return { ok: false, motivo: `no sé en qué rama está ${repo}: no registro el modo` };
  const tanda = o.tanda == null ? null : String(o.tanda);
  const { def, activos } = modosDe(o.tree);
  if (activos.length < 2) return { ok: false, motivo: POCOS(activos.length), sinModos: true };
  const vacio = { version: VERSION, cambio, tanda, propuso: null, nota: null, sin_persona_por: null, sesion, en: new Date(ahora).toISOString() };

  let reg;
  let gastar = null;
  // `sinPendiente` (choose, record-process): la elección pendiente de la coordinadora para esta carpeta no se lee ni se toca
  let pend = o.sinPendiente === true ? null : pendientePath(casa, repo);
  let pendiente = pend && fs.existsSync(pend) ? leerJson(pend) : null;
  // la de otra rama queda para esa rama, o vence
  if (deOtraRama(repo, pendiente, cambio)) { pend = null; pendiente = null; }
  const deLaRama = read({ repo, base: o.base, casa });
  const roto = o.sigueVigente === true && deLaRama.rechazados.find((x) => x.ilegible);
  const noLei = roto ? `no pude leer ${una(path.relative(repo, roto.archivo).split(path.sep).join('/'), 120)}, del registro del modo: no sé qué modo dice` : null;
  // sin poder leer la carpeta, lo que se elija tampoco se podría leer: preguntar gastaría la respuesta en cada entrada
  if (roto && roto.archivo === path.join(repo, CARPETA)) return { ok: false, motivo: noLei };
  const deEste = (x) => Boolean(x) && x.cambio === cambio && x.tanda === tanda;
  const [escrito] = vigentesDe(deLaRama.aceptados.filter(deEste));
  // se lee completo, porque lo pudo escribir otra versión; el nombre de su archivo sale de lo escrito
  const vig = escrito && withFullCopy(escrito);
  // un click anterior al modo vigente no es una elección nueva, salvo que ése sea el predeterminado que se puso sin la persona
  const anterior = (x) => Boolean(vig) && vig.como !== 'sin-persona' && Date.parse(x.ts) < Date.parse(vig.en);
  const ajeno = o.sigueVigente === true && deLaRama.rechazados.map((x) => ({ reg: leerJson(x.archivo), porque: x.motivo })).find(({ reg: x }) => deEste(x) && !(vig && Date.parse(x.en) <= Date.parse(vig.en)));
  const causa = o.presencia && typeof o.presencia === 'object' && 'causa' in o.presencia ? o.presencia.causa : sinPersonaDe({ casa, sesion, ahora });
  // un modo sin historia no sirve para arrancar una historia: con la persona presente se vuelve a preguntar, y el que puso
  // una delegación no lo eligió nadie
  const sigue = o.sigueVigente === true && vig && (o.historia == null || vig.copia.story !== 'none' || (causa && vig.sin_persona_por !== DELEGACION));
  // los 30 minutos del click se midieron hasta el open, que dejó la pendiente con su hora: una sesión que tarda en
  // arrancar no pierde la elección, hasta las 12 horas. La pendiente la escribe sólo openChoice (la carpeta del estado no
  // se toca a mano)
  const alAbrir = pendiente && Number.isFinite(Date.parse(pendiente.ts)) ? Date.parse(pendiente.ts) : ahora;
  const pasada = ahora - alAbrir > VENCE_TAREA_MIN * 60000;
  let p = pend && fs.existsSync(pend) && !(pendiente && pendiente.sinPersona === true) ? propuestaElegida(casa, pendiente, alAbrir, o.tree) : null;
  const viejo = Boolean(p && p.ok) && anterior(p.click);
  if (p && p.ok && !viejo && pasada) p = { ok: false, motivo: `la elección «${una(p.click.respuesta, 60)}» venció sin usarse: la sesión se abrió hace más de ${VENCE_TAREA_MIN / 60} horas` };
  const pedido = p && p.ok && !viejo ? delNombre(activos, p.click.respuesta) : null;
  // por qué no vale la elección más nueva: con la persona presente se vuelve a preguntar, aunque la rama ya tenga modo
  let motivo = ajeno ? `la rama tiene un modo que esta máquina no puede dar por elegido: ${una(ajeno.porque, 120)}` : (!vig && noLei) || SIN_ELEGIR;
  if (p && !pedido && !viejo) motivo = p.ok ? `«${una(p.click.respuesta, 60)}» no es un modo activo: valen ${nombres(activos)}` : p.motivo;
  // la propuesta sin persona vale mientras la persona siga ausente: si volvió antes de que arranque la sesión, se
  // descarta y la elección va por su cuadro. Tampoco vale si la rama ya tiene modo. La elección vencida o sin un modo
  // activo se descarta igual
  if ((p && !pedido) || (pendiente && pendiente.sinPersona === true && (sigue || pasada || !ausente(casa, ahora)))) {
    soltar(pend);
    pendiente = null;
  }
  // el click vale también si la persona se fue después de contestar: `presente` arma el mismo cuadro para buscarlo
  const c = sesion ? askFor({ ...o, casa, live: true, cambio, tanda, presente: true }) : {};
  const click = sesion ? clickDe(casa, sesion, c.pregunta, ahora) : null;
  const term = click || !sesion ? null : terminalDe(casa, sesion, c.sello, ahora);
  const contestado = [click || term].find((x) => x && !anterior(x));
  // una respuesta que no es un modo de los ofrecidos vale como ninguna: se dice y se vuelve a preguntar
  const valen = ofrecidos(activos, o);
  const texto = contestado && (click ? click.respuesta : term.texto);
  const elegido = contestado && delNombre(valen, texto);
  if (contestado && !elegido) motivo = `«${una(texto, 60)}» no es un modo de los que ofreció el cuadro: valen ${nombres(valen)}`;
  // la que venció sin usarse tampoco se pierde callada: sin mirarla, seguiría el modo de antes
  const sinUsar = () => clickDe(casa, sesion, c.pregunta, ahora, Infinity) || terminalDe(casa, sesion, c.sello, ahora, Infinity);
  const vencida = sesion && !contestado && o.sigueVigente === true ? sinUsar() : null;
  if (vencida && !anterior(vencida)) motivo = `la elección «${una(vencida.respuesta || vencida.texto, 60)}» venció sin usarse (vale ${VENCE_MIN} minutos)`;
  const r = elegido ? contestado : null;
  // sin la persona no hay a quién preguntarle: la respuesta dice qué se descartó. El registro ilegible se dice siempre
  const avisos = [...new Set([causa && motivo !== SIN_ELEGIR ? motivo : null, noLei])].filter(Boolean);
  const dicho = avisos.length ? { aviso: avisos.join('; ') } : {};
  const delegada = causa === 'owner-away' && Boolean(o.firma) && o.firma.via === 'delegacion' && !pedido && !r;
  const chico = delegada ? valen.find((m) => m.story === 'none' && m.priority !== true) : null;
  if (delegada) {
    const noBaja = conHistoria(deLaRama);
    if (noBaja) return { ok: false, negado: true, ...noBaja };
    if (!sigue && !chico) return { ok: false, negado: true, motivo: 'no hay un modo activo sin historia y sin prioridad: sin una persona no se abre' };
  }
  if (delegada && !sigue) {
    reg = { ...vacio, modo: chico.id, nombre: chico.name, como: 'sin-persona', eligio: null, propuso: o.firma.automatica ? null : 'coordinadora',
      nota: o.why ? require(path.join(LIB, 'run-lines.js')).recortar(o.why) : null, sin_persona_por: DELEGACION, sesion: o.sesionDeTrabajo || sesion, copia: chico };
    const falta = sinFirmaDelegada(reg, casa);
    if (falta) return { ok: false, negado: true, motivo: falta };
    if (pendiente) gastar = { pendiente: pend };
  } else if (pendiente && pendiente.sinPersona === true) {
    // la propuesta de la coordinadora con la persona ausente (openProposal): el predeterminado, con su propuesta como nota
    const propuesto = activos.find((m) => m.id === pendiente.mode);
    const nota = `la coordinadora habría propuesto «${propuesto ? propuesto.name : una(pendiente.mode, 60)}»${pendiente.why ? `: ${una(pendiente.why, 200)}` : ''}`;
    reg = { ...vacio, modo: def.id, nombre: def.name, como: 'sin-persona', eligio: null, nota, sin_persona_por: 'owner-away', copia: def };
    gastar = { pendiente: pend };
  } else if (pedido) {
    const propuesto = activos.find((m) => m.id === p.propuesta.mode);
    reg = { ...vacio, modo: pedido.id, nombre: pedido.name, como: 'propuesta', eligio: devDe(repo), propuso: 'coordinadora',
      nota: pedido.id === p.propuesta.mode ? null : `la coordinadora había propuesto «${propuesto ? propuesto.name : p.propuesta.mode}»`, copia: pedido };
    gastar = { click: p.click, via: 'click', pendiente: pend };
  } else if (sigue && !r && (causa || motivo === SIN_ELEGIR)) {
    return { ...conFicha({ casa, repo, sesion: o.sesionDeTrabajo || sesion }, vig, path.join(repo, CARPETA, require(path.join(LIB, 'signed-record-folder.js')).nombreDe(JSON.stringify(escrito)))), ...dicho };
  } else if (causa && !r) {
    if (!CAUSAS.includes(causa)) return { ok: false, motivo: `«${causa}» no es una causa de sin persona (${CAUSAS.join(', ')})` };
    const nota = o.proposal ? `la coordinadora habría propuesto «${una(o.proposal, 60)}»${o.why ? `: ${una(o.why, 200)}` : ''}` : null;
    reg = { ...vacio, modo: def.id, nombre: def.name, como: 'sin-persona', eligio: null, nota, sin_persona_por: causa, sesion: causa === 'proceso' ? null : sesion, copia: def };
  } else {
    if (!r) return { ok: false, motivo, ...(contestado && !elegido ? sinElegir({ casa, tree: o.tree, pregunta: c.pregunta, respuesta: texto }) : null), sinClick: true };
    reg = { ...vacio, modo: elegido.id, nombre: elegido.name, como: click ? 'click' : 'terminal', eligio: devDe(repo), copia: elegido };
    gastar = { click: r, via: click ? 'click' : 'terminal' };
  }
  reg.copia = JSON.parse(JSON.stringify(reg.copia));
  reg.huella_modo = huellaModo(reg.copia);

  // subir vale siempre; bajar, sólo sin código
  if (vig && !sube(vig.copia, reg.copia)) {
    const f = primerCodigo(repo, o.base);
    if (f && f.ciego) return { ok: false, motivo: `bajar de modo sólo vale antes de programar, y no pude mirar el código del cambio (${f.ciego}). El vigente sigue siendo «${vig.nombre}»` };
    // rechazada no espera: la pendiente la tomaría el cambio siguiente de esta carpeta, y el click volvería a rechazarse o
    // a darse por vencido en cada entrada. Se gastan también los de antes en el mismo cuadro: la persona ya los reemplazó
    if (f && gastar && gastar.pendiente) soltar(gastar.pendiente);
    else if (f && gastar) for (let x = gastar.click; x && oa().consumir(casa, x, { ahora, firma: FIRMA, sesion }).ok;) x = sinUsar();
    if (f) return { ok: false, motivo: `${BAJAR} (${una(f, 120)}). El vigente sigue siendo «${vig.nombre}»` };
  }

  const ordenado = Object.fromEntries(CLAVES.filter((k) => k !== 'cuadro').map((k) => [k, reg[k] === undefined ? null : reg[k]]));
  let final = ordenado;
  if (gastar && gastar.click) {
    const aprobacion = { aprobacion: gastar.click.id, firma: FIRMA, via: gastar.via, aprobada_en: gastar.click.ts };
    final = sra().conCuadro(ordenado, aprobacion);
    const u = oa().consumir(casa, gastar.click, { ahora, firma: FIRMA, sesion });
    if (!u.ok) return { ok: false, motivo: u.motivo };
  }
  let archivo;
  // `destino` (record-process): la carpeta donde lo deja, para que el guion lo sume a la rama que arma sin copia de trabajo
  try { archivo = o.destino ? escribirEn(o.destino, final) : escribir(repo, final); } catch (e) {
    if (gastar && gastar.click) oa().devolver(casa, gastar.click);
    return { ok: false, motivo: `no pude escribir el registro del modo (${e.code || e.message})` };
  }
  if (gastar && gastar.pendiente) soltar(gastar.pendiente);
  return { ...conFicha({ casa, repo, sesion: o.sesionDeTrabajo }, final, archivo), ...dicho };
}

/**
 * La respuesta de `record`, con la ficha de la prioridad (work-priority.js) al día. `sesion` es la que trabaja el cambio,
 * que en `adhoc set --for-session` no es la que contestó el cuadro; sin ella, la del registro. Si la ficha no se puede
 * escribir, el registro queda y se dice.
 */
function conFicha({ casa, repo, sesion }, registro, archivo) {
  let motivoFicha = null;
  try {
    const url = git(repo, ['remote', 'get-url', 'origin']);
    wp().writeChange(casa, { origen: wp().originOf(url ? url.trim() : null), carpeta: repo, sesion: sesion || registro.sesion, reg: registro, registro: path.basename(archivo) });
  } catch (e) { motivoFicha = `no pude escribir la ficha de la prioridad (${e.code || e.message})`; }
  return { ok: true, archivo, registro, ...(motivoFicha ? { motivo_ficha: motivoFicha } : {}) };
}

// --- leer ------------------------------------------------------------------------------------------------------------

/**
 * Los archivos del registro que agregó la rama: los de la carpeta en el disco que la base no tiene. Si la carpeta está y no
 * se puede leer, va ella, que `read` rechaza por ilegible: no es «sin modo».
 */
function archivosDeLaRama(repo, base) {
  const carpeta = path.join(repo, CARPETA);
  let nombresDisco = [];
  try { nombresDisco = fs.readdirSync(carpeta).filter((f) => /^[^/\\]+\.json$/i.test(f)).sort(); } catch (e) { return e.code === 'ENOENT' ? [] : [carpeta]; }
  const b = baseDe(repo, base);
  const enBase = new Set();
  if (b) for (const l of String(git(repo, ['ls-tree', '-r', '--name-only', b, '--', `${CARPETA.split(path.sep).join('/')}/`]) || '').split('\n')) if (l.trim()) enBase.add(path.posix.basename(l.trim()));
  return nombresDisco.filter((f) => !enBase.has(f)).map((f) => path.join(carpeta, f));
}

/**
 * Por qué no vale lo que dice un registro sin persona, o null: el delegado va en un modo sin historia ni prioridad; los
 * demás, en el predeterminado. Lo miran la máquina (`rechazo`) y la CI (work-mode-gate.js), que no ve la firma.
 */
function malSinPersona(reg) {
  if (reg.sin_persona_por === DELEGACION) return reg.copia.story === 'none' && reg.copia.priority !== true ? null : 'una delegación con un modo que lleva historia o prioridad';
  if (reg.copia.default !== true) return 'sin persona con un modo que no era el predeterminado';
  return CAUSAS.includes(reg.sin_persona_por) ? null : 'sin persona sin una causa conocida';
}

/** Por qué falta la firma de un registro delegado, o null: la de abrir, de su sesión y su vía, de los 2 minutos de antes. */
function sinFirmaDelegada(reg, casa) {
  const en = Date.parse(reg.en);
  const r = require('./run-signatures.js').deCorrida({ sesiones: [reg.sesion], desde: en - 2 * 60000, hasta: en, casas: [casa], sanear: String });
  if (r.estado === 'no_medido') return `no pude leer el registro de firmas (${r.motivo})`;
  const via = reg.propuso ? 'delegation' : 'automatic';
  return (r.lineas || []).some((f) => ['adhoc-lane', 'adhoc-lane:sobre-cupo'].includes(f.firma) && f.via === via) ? null : 'la firma delegada no está en esta máquina';
}

/**
 * Por qué no se acepta un registro, o null si se acepta. Con `sinMaquina`, todo menos el click en el registro de
 * aprobaciones de esta máquina: la forma, las claves, la copia con su huella y el cuadro completo con la suya (lo que
 * mira la constancia del modo después del merge, que puede leerse en otra máquina: run-mode.js `stampedSteps`).
 */
function rechazo(reg, casa, { sinMaquina = false } = {}) {
  if (!reg || typeof reg !== 'object' || Array.isArray(reg)) return 'no es un objeto JSON';
  const sinPersona = reg.como === 'sin-persona';
  if (!sinPersona && reg.cuadro === undefined) return 'sin cuadro';
  const esperadas = sinPersona ? CLAVES.filter((k) => k !== 'cuadro') : CLAVES;
  const de = Object.keys(reg).filter((k) => !esperadas.includes(k));
  const faltan = esperadas.filter((k) => !(k in reg));
  if (de.length || faltan.length) return `las claves no son las del registro (${[...de.map((k) => `de más: ${k}`), ...faltan.map((k) => `falta: ${k}`)].join(', ')})`;
  if (reg.version !== VERSION || !COMOS.includes(reg.como)) return 'la versión o el «como» no son los de un registro';
  if (!reg.copia || typeof reg.copia !== 'object' || reg.huella_modo !== huellaModo(reg.copia)) return 'la copia no es la de su huella';
  if (reg.copia.id !== reg.modo || reg.copia.name !== reg.nombre) return 'la copia no es la del modo registrado';
  if (sinPersona) return malSinPersona(reg) || (reg.sin_persona_por === DELEGACION && !sinMaquina ? sinFirmaDelegada(reg, casa) : null);
  const c = reg.cuadro;
  if (!c || typeof c !== 'object' || ['aprobacion', 'firma', 'via', 'aprobada_en', 'huella'].some((k) => typeof c[k] !== 'string' || !c[k])) return 'el cuadro está incompleto';
  if (c.firma !== FIRMA) return `el cuadro no es de «${FIRMA}»`;
  if (c.huella !== sra().huella(reg)) return 'la huella no es la del archivo';
  if (sinMaquina) return null;
  const r = aprobacionEnLaMaquina(casa, c.aprobacion);
  if (!r || r.ts !== c.aprobada_en) return 'el cuadro no está en esta máquina';
  if (c.via === 'click' && r.tipo === 'modo' && oa().selloDeModo(r.pregunta) && igual(r.respuesta, reg.nombre)) return null;
  if (c.via === 'terminal' && r.tipo === 'terminal' && r.plataforma === 'codex' && oa().selloDeModo(`(${r.sello})`) && igual(r.texto, reg.nombre) && marcaVale(casa, r)) return null;
  return 'el cuadro no está en esta máquina';
}

/**
 * Los registros que agregó la rama del repo respecto de su base, cada uno aceptado o rechazado con su motivo (`ilegible`:
 * cortado o sin permiso de lectura), y el vigente (`vigentesDe`). Con `tanda` (también null), sólo los de esa tanda.
 */
function read(o = {}) {
  const casa = casaDe(o);
  const repo = real(o.repo || process.cwd());
  const aceptados = [];
  const rechazados = [];
  for (const f of archivosDeLaRama(repo, o.base)) {
    const reg = leerJson(f);
    const m = rechazo(reg, casa);
    if (m) rechazados.push({ archivo: f, motivo: m, ...(reg === null ? { ilegible: true } : {}) });
    else aceptados.push(reg);
  }
  const de = o.tanda === undefined ? aceptados : aceptados.filter((r) => r.tanda === (o.tanda == null ? null : String(o.tanda)));
  de.sort((a, b) => Date.parse(a.en) - Date.parse(b.en));
  const vigentes = vigentesDe(de);
  return { aceptados: de, rechazados, vigente: de.filter((r) => vigentes.includes(r)).pop() || null };
}

// --- el renglón del pedido -------------------------------------------------------------------------------------------

const dos = (n) => String(n).padStart(2, '0');
// en UTC: la máquina que arma el pedido y la CI que lo compara pueden estar en zonas distintas
const fecha = (iso) => { const d = new Date(iso); return `${d.getUTCFullYear()}-${dos(d.getUTCMonth() + 1)}-${dos(d.getUTCDate())} ${dos(d.getUTCHours())}:${dos(d.getUTCMinutes())} UTC`; };
function quien(r) {
  if (r.como === 'propuesta') return `propuso la coordinadora, aprobó ${r.eligio || 'la persona'}`;
  if (r.como === 'sin-persona' && r.sin_persona_por === DELEGACION) return r.propuso ? 'lo abrió la coordinadora por tu delegación' : 'lo abrió la sesión con la delegación del perfil';
  if (r.como === 'sin-persona') return `predeterminado, sin persona presente (${r.sin_persona_por})`;
  return `eligió ${r.eligio || 'la persona'} (${r.como === 'terminal' ? 'terminal' : 'click'})`;
}
/** El renglón de un registro: el mismo texto en el pedido (`prLine`) y en el portón de CI (work-mode-gate.js). */
const renglonDe = (r) => `Modo de trabajo${r.tanda == null ? '' : `, tanda ${r.tanda}`}: ${r.nombre}${r.copia && r.copia.priority === true ? ' (con prioridad)' : ''} · ${quien(r)} · ${fecha(r.en)}`;
/**
 * El vigente de cada tanda, ordenado por tanda: el de `en` más reciente, salvo uno sin persona que pide menos que el que ya
 * tenía el cambio (o no se puede comparar): bajar lo decide una persona. Lo usan la corrida, el pedido y el portón de CI.
 */
function vigentesDe(aceptados) {
  const porTanda = new Map();
  for (const r of [...aceptados].sort((a, b) => Date.parse(a.en) - Date.parse(b.en))) {
    const antes = porTanda.get(r.tanda);
    if (!(antes && antes.cambio === r.cambio && r.como === 'sin-persona' && !sube(antes.copia, r.copia))) porTanda.set(r.tanda, r);
  }
  return [...porTanda.keys()].sort((a, b) => String(a).localeCompare(String(b))).map((t) => porTanda.get(t));
}

/**
 * El modo con historia que la rama ya tiene, que una delegación no baja: `{ historia, motivo }`, o null. Mira todas las
 * tandas y también lo que esta máquina no puede comprobar: lo pudo elegir una persona en otra. Uno de historia corta va
 * antes que uno de historia completa, que abre como hoy.
 */
function conHistoria({ aceptados, rechazados }) {
  const con = [...vigentesDe(aceptados), ...rechazados.map((x) => leerJson(x.archivo))].filter((x) => x && x.copia && x.copia.story !== 'none');
  const r = con.find((x) => x.copia.story === 'short') || con[0];
  return r ? { historia: r.copia.story || 'full', motivo: `la rama ya tiene «${una(r.nombre, 60)}», que lleva historia: una delegación no la baja` } : null;
}

/** Con la persona ausente, lo que le impide a una delegación abrir en una rama que ya tiene un modo sin historia. Sólo lee. */
const delegacionNoBaja = (o = {}) => (on(o) && sinPersonaDe({ casa: casaDe(o), sesion: sesionDe(o), ahora: ahoraDe(o) }) === 'owner-away' ? conHistoria(read({ repo: o.repo, casa: casaDe(o) })) : null);

/** El renglón del modo para el pedido: uno, o uno por tanda. `{ code: 0, lines }`, o `{ code: 1 }` sin registro aceptado. */
function prLine(o = {}) {
  const { aceptados, rechazados } = read({ ...o, tanda: undefined });
  const noCuenta = (porque) => `Registro del modo que no cuenta: ${porque}`;
  const sinLeer = rechazados.filter((x) => x.ilegible).map((x) => noCuenta(`no pude leer ${una(path.basename(x.archivo), 120)}`));
  if (!aceptados.length) return { code: 1, lines: ['Modo de trabajo: sin registro', ...sinLeer] };
  const vigentes = vigentesDe(aceptados);
  const vig = vigentes.map((r) => withFullCopy(r));
  const tandas = vig.map((r) => r.tanda);
  // quién aprobó el plan, sólo si algún modo vigente tiene «Aprobar el plan»; lo que sumó cada regla, siempre
  const conAprobacion = vig.some((r) => require(path.join(LIB, 'run-mode.js')).stepsFor(r.copia).includes('approve-plan'));
  const plan = registroDelPlan({ repo: real(o.repo || process.cwd()), tandas, casa: casaDe(o), conAprobacion });
  const lines = [];
  for (const r of vig) {
    lines.push(renglonDe(r));
    const sin = pasosQueNoTiene(r.copia, { sumados: (plan.sumados && plan.sumados.get(r.tanda == null ? null : String(r.tanda))) || null });
    if (sin.length) lines.push(`Pasos que este modo no tiene: ${sin.join(', ')}`);
    lines.push(...casillasQueNoTiene(r.copia, { porRegla: plan.porRegla.get(r.tanda == null ? null : String(r.tanda)) || null }));
    lines.push(...miradasQueCorren(r.copia));
    lines.push(...modeloYEsfuerzo({ repo: real(o.repo || process.cwd()), reg: r, casa: casaDe(o), base: o.base }));
  }
  lines.push(...plan.lineas);
  // lo que llegó después y no le cambió el modo
  const demas = aceptados.filter((r) => vigentes.some((v) => v.tanda === r.tanda && Date.parse(v.en) < Date.parse(r.en)));
  lines.push(...new Set(demas.map((r) => noCuenta(`«${una(r.nombre, 60)}» no lo eligió una persona, y pide menos que el modo del cambio`))), ...sinLeer);
  lines.push(...lineasDelNucleo({ repo: real(o.repo || process.cwd()), tandas, casa: casaDe(o) }));
  lines.push(...lineasDeControles({ repo: real(o.repo || process.cwd()), casa: casaDe(o) }));
  // las acciones extra (lib/extra-actions.js): las del modo, y las que tenía el de antes y no corrieron
  const EA = require(path.join(LIB, 'extra-actions.js'));
  const lleva = vig.some((r) => Object.keys(EA.momentsOf(r.copia)).length);
  lines.push(...lineasDeAcciones({ repo: real(o.repo || process.cwd()), tandas, casa: casaDe(o), cuando: EA.cuando, lleva }));
  return { code: 0, lines };
}

/**
 * Las casillas apagadas de los pasos que el modo tiene («Controles que este modo no tiene») y, en un modo sin historia,
 * las que necesitan una («No aplican sin historia»), con su nombre (lib/run-mode.js `checksOf`). Con `porRegla` (una
 * regla pidió una persona para aprobar el plan), «lo aprueba una persona» apagada sale en su propio renglón, con la regla.
 */
function casillasQueNoTiene(copia, { porRegla = null } = {}) {
  const RM = require(path.join(LIB, 'run-mode.js'));
  const pasos = new Set(RM.stepsFor(copia));
  const casillas = RM.checksOf(copia);
  const out = [];
  // las miradas de «Revisar el plan» apagadas no son controles que falten: el renglón dice cuáles corrieron
  const mirada = new Set(require('./work-modes.js').MODE_CHECKS.filter((c) => c.lens).map((c) => c.id));
  let sinPersona = false;
  const apagadas = casillas.filter((c) => c.estado === 'no' && pasos.has(c.paso) && !mirada.has(c.id))
    .filter((c) => !(porRegla && c.id === 'by_person' && (sinPersona = true))).map((c) => c.nombre);
  if (apagadas.length) out.push(`Controles que este modo no tiene: ${apagadas.join(', ')}`);
  // que se entienda sin el renglón de quién aprobó: el modo no la pide, la regla sí
  if (sinPersona) out.push(`Este modo no pide una persona para aprobar el plan; acá la pide ${porRegla.replace(/^lo exige /, '')}`);
  const noAplican = casillas.filter((c) => c.estado === 'no-aplica').map((c) => c.nombre);
  if (noAplican.length) out.push(`No aplican sin historia: ${noAplican.join(', ')}`);
  return out;
}

/** «Qué miró la revisión del plan: …», las casillas de mirada prendidas de un modo con «Revisar el plan». */
function miradasQueCorren(copia) {
  const RM = require(path.join(LIB, 'run-mode.js'));
  const mirada = new Set(require('./work-modes.js').MODE_CHECKS.filter((c) => c.lens).map((c) => c.id));
  // «Revisar el plan» no es un paso de la corrida: es una parte del modo, prendida en `steps['plan-review'].on`
  const revisa = !!(copia && copia.steps && copia.steps['plan-review'] && copia.steps['plan-review'].on === true);
  if (!mirada.size || !revisa) return [];
  const corren = RM.checksOf(copia).filter((c) => mirada.has(c.id) && c.estado === 'si').map((c) => c.nombre);
  return [`Qué miró la revisión del plan: ${corren.length ? corren.join(', ') : 'nada'}`];
}

// por qué aprobó quien aprobó, en palabras de la persona que lee el pedido (la `fuente` de approverOf, plan-review.js)
function porQueAprobo(l) {
  const f = String(l.fuente || '');
  if (f.startsWith('regla:')) return l.por || `lo exige la regla ${f.slice(6)}`;
  if (f === 'modo') return l.aprobador === 'revision' ? 'lo elige el modo' : 'el modo pide una persona';
  if (f === 'sin-revisar-el-plan') return 'el modo no revisa el plan';
  if (f === 'cierre') return 'el diff entero salió delicado al guardar';
  if (f === 'organizacion') return 'la organización pide una persona';
  if (f === 'maquina') return 'esta máquina pide una persona';
  if (f === 'no-medido') return 'no se pudo medir quién tenía que aprobarlo';
  if (f === 'persona-sin-esperar') return 'aprobó sin esperar la revisión, que el modo dejaba';
  if (f === 'revision-sin-persona') return `ojo: se pedía una persona${l.por ? ` (${l.por})` : ''}`;
  return 'sin motivo anotado';
}

/**
 * De `gates.log` de esta máquina, por repo y rama: quién aprobó el plan (el último `plan-approval` con `aprobador` de cada
 * tanda e historia, si `conAprobacion`) y lo que sumaron las reglas (`rule-added`), un renglón por regla y control. Nunca
 * de lo que escribe el agente. → `{ lineas, porRegla }`: `porRegla`, por tanda, el motivo de la regla que pidió una
 * persona para aprobar el plan («lo exige la regla X (archivo)»), para que el renglón de los controles del modo lo diga;
 * `sumados`, por tanda, los pasos que sumó una regla (sin registro legible, no viene).
 */
function registroDelPlan({ repo, tandas, casa, conAprobacion = true }) {
  const porRegla = new Map();
  const noMedido = (motivo) => ({ lineas: [conAprobacion ? `Aprobación del plan: no medido — ${motivo}` : `Lo que sumaron las reglas: no medido — ${motivo}`], porRegla });
  let texto;
  try { texto = fs.readFileSync(path.join(stateDir(casa), 'gates.log'), 'utf8'); } catch (e) {
    // sin registro todavía no hay nada que una regla haya sumado; ilegible, no se sabe, y se dice
    if (!conAprobacion && e && e.code === 'ENOENT') return { lineas: [], porRegla };
    return noMedido('no pude leer el registro de esta máquina');
  }
  // sin una rama con nombre, los renglones de otra corrida del mismo repo se confundirían con los de ésta
  const rama = ramaDe(repo);
  if (!rama || rama === 'HEAD') return noMedido('la copia no está en una rama con nombre');
  const { nativeRecord } = rutas();
  const aprobaciones = new Map();
  // un renglón por regla y motivo, con los pasos que sumó por el nombre que les dan las pantallas (steps.js): «revisores»
  // se anota una vez por paso (Revisores y Hallazgos), y sólo se nombran los pasos de un modo. Varios archivos dan el
  // primero y cuántos más
  const reglas = new Map();
  const S = require(path.join(LIB, 'steps.js'));
  // el nombre de cada paso, el de las pantallas; «Revisar el plan» es parte de «Aprobar el plan» y lleva el suyo del modo
  const nombreDelPaso = new Map(require('./work-modes.js').MODE_STEPS.map((s) => [s.id, S.byId(s.id) ? S.byId(s.id).name : s.name]));
  // por tanda, los pasos que sumó una regla: el pedido no los cuenta entre los que el modo no tiene
  const sumados = new Map();
  for (const t of texto.split('\n')) {
    let l;
    try { l = JSON.parse(t); } catch (_) { continue; }
    l = nativeRecord(l);
    if (!l || !l.repo || real(l.repo) !== repo) continue;
    // una regla que sumó sin poder anotar la rama sale igual, marcada: callarla escondería un control
    const sinRama = l.name === 'rule-added' && l.rama == null;
    if (l.rama !== rama && !sinRama) continue;
    const tanda = l.tanda == null ? null : String(l.tanda);
    if (tanda != null && !tandas.includes(tanda)) continue;
    if (l.name === 'plan-approval' && l.status === 'ok' && l.aprobador) aprobaciones.set(`${tanda}\0${l.story || ''}`, l);
    if (l.name === 'rule-added' && l.renglon) {
      // el texto del registro, en un renglón y sin caracteres de control: un nombre de archivo con un salto de línea no
      // arma un renglón falso, ni uno con un escape le cambia la terminal a quien lo lee
      // «pase: lo pide la regla X, por a.sql» (rule-check.js renglon): el control antes de los dos puntos, el motivo después
      const sinArchivo = una(sinControles(String(l.renglon).replace(/, por .*$/, '')), 160);
      const corte = sinArchivo.match(/^([^:]+): (.*)$/);
      const motivo = (corte ? corte[2] : sinArchivo) + (sinRama ? ' (rama sin anotar)' : '');
      // lo sumado que no corrió (o que no se supo) va en su propio renglón y lo dice: no se junta con lo que sí corrió
      const nota = l.corrio === false ? 'no corrió' : l.corrio === null ? 'no se pudo saber si corrió' : null;
      const clave = `${l.regla || ''}\0${motivo}\0${nota || ''}`;
      const r = reglas.get(clave) || { motivo, nota, controles: [], pasos: [], archivos: [] };
      if (corte && !r.controles.includes(corte[1])) r.controles.push(corte[1]);
      const paso = l.paso && nombreDelPaso.has(String(l.paso)) ? String(l.paso) : null;
      if (paso && !r.pasos.includes(paso)) r.pasos.push(paso);
      if (paso) sumados.set(tanda, new Set([...(sumados.get(tanda) || []), paso]));
      const archivo = l.archivo ? una(sinControles(l.archivo), 160) : null;
      if (archivo && !r.archivos.includes(archivo)) r.archivos.push(archivo);
      reglas.set(clave, r);
    }
  }
  for (const l of aprobaciones.values()) {
    if (l.aprobador === 'persona' && /^regla:/.test(String(l.fuente || ''))) porRegla.set(l.tanda == null ? null : String(l.tanda), una(sinControles(porQueAprobo(l)), 200));
  }
  const out = [];
  if (conAprobacion) {
    const varias = new Set([...aprobaciones.values()].map((l) => l.story || '')).size > 1;
    out.push(...(aprobaciones.size ? [...aprobaciones.values()].map((l) => `Aprobó el plan${varias && l.story ? ` (historia ${una(l.story, 40)})` : ''}: `
      + `${l.aprobador === 'revision' ? 'la revisión automática (aprobado)' : 'una persona'} · ${una(sinControles(porQueAprobo(l)), 200)}`)
      : ['Aprobación del plan: no medido — no hay registro de la aprobación en esta rama']));
  }
  // → «Se sumó: Revisión a fondo — lo pide la regla X, por a.sql y 2 más»; un renglón sin el paso anotado, con su control
  for (const r of reglas.values()) {
    const donde = r.archivos.length ? `, por ${r.archivos[0]}${r.archivos.length > 1 ? ` y ${r.archivos.length - 1} más` : ''}` : '';
    const que = r.pasos.length ? r.pasos.map((p) => nombreDelPaso.get(p)).join(', ') : r.controles.join(', ');
    out.push(`Se sumó: ${que ? `${que} — ` : ''}${r.motivo}${donde}${r.nota ? ` · ${r.nota}` : ''}`);
  }
  return { lineas: out, porRegla, sumados };
}

// los estados del chequeo de mutantes que no midieron (lib/mutation-gate.js)
const MUTANTES_SIN_MEDIR = new Set(['warn-no-mutants', 'warn-unmeasured', 'warn-unparsed', 'warn-deadline', 'structural', 'error', 'timeout-posible-mutacion']);

/**
 * De `gates.log` de esta máquina, por repo y rama de la corrida, lo que dice el ÚLTIMO de cada control: la última
 * cobertura mínima, si no pudo medir; y del último chequeo de mutantes de cada repo medido (el de la historia y cada
 * hermano dejan su renglón), los que no midieron y los sobrevivientes sumados. Un chequeo posterior limpio borra los
 * sobrevivientes y el «no medido» de uno anterior. Los dos frenos escriben el repo de la corrida explícito (`repo` en la
 * cobertura; `repo_corrida` en los mutantes, cuyo `repo` es el medido). Sin `gates.log` legible lo dice.
 */
function lineasDeControles({ repo, casa }) {
  let texto;
  try { texto = fs.readFileSync(path.join(stateDir(casa), 'gates.log'), 'utf8'); } catch (_) { return ['Controles medidos: no medido en esta máquina']; }
  const rama = ramaDe(repo);
  const WM = require('./work-modes.js');
  const nombre = (id) => (WM.MODE_CHECKS.find((c) => c.id === id) || { name: id }).name;
  let cobertura = null;
  const mutantes = new Map();
  for (const t of texto.split('\n')) {
    let l;
    try { l = JSON.parse(t); } catch (_) { continue; }
    if (!l || l.rama !== rama) continue;
    if (l.name === 'coverage-min' && l.repo && real(l.repo) === repo) cobertura = l;
    if (l.name === 'mutation' && l.repo_corrida && real(l.repo_corrida) === repo) mutantes.set(l.repo ? real(l.repo) : repo, l);
  }
  const out = [];
  if (cobertura && cobertura.status === 'no-medido') out.push(`${nombre('coverage_min')}: no medido (${cobertura.motivo || 'sin motivo'})`);
  const varios = mutantes.size > 1;
  let vivos = 0;
  let total = 0;
  for (const [medido, l] of mutantes) {
    if (MUTANTES_SIN_MEDIR.has(l.status)) {
      out.push(`${nombre('mutation')}${varios ? ` en ${path.basename(medido)}` : ''}: no medido (${l.reason || l.status})`);
      continue;
    }
    if (Number(l.survived) > 0) { vivos += Number(l.survived); total += Number(l.total) || 0; }
  }
  if (vivos) out.push(`Mutantes que sobrevivieron: ${vivos} de ${total || '?'}`);
  return out;
}

const tandaDe = (x) => (x == null ? null : String(x));

/**
 * ¿La historia del marcador `m` es de esta rama? Con la historia dentro de `repo`, la rama la cambió contra su base (o
 * la creó sin commitear). Con la historia en otro repo, o sin base, no se puede mirar desde acá: cuenta.
 */
function historiaDeLaRama(repo, m, base) {
  const sp = typeof m.storyPath === 'string' && m.storyPath ? (path.isAbsolute(m.storyPath) ? m.storyPath : path.join(repo, m.storyPath)) : null;
  if (!sp) return true;
  // con «/», como la lee git; null si está afuera, '' si es el repo mismo
  const rel = rutas().relativeInside(repo, real(sp));
  if (!rel) return true;
  const b = baseDe(repo, base);
  if (!b) return true;
  const cambio = git(repo, ['diff', '--name-only', b, '--', rel]);
  const nueva = git(repo, ['ls-files', '--others', '--exclude-standard', '--', rel]);
  // git que no contesta: no se sabe, y cuenta (ante la duda, el renglón muestra lo de la corrida más reciente)
  if (cambio == null || nueva == null) return true;
  return Boolean(String(cambio).trim() || String(nueva).trim());
}

/**
 * El bloque «Modelo y esfuerzo:» de un registro: lo que se lanzó en la última ejecución de la rama, de
 * `models-launched.jsonl` de la carpeta que nombra el marcador vivo de esa rama, cruzado con el registro del gancho de
 * esa sesión (skills/tycon-pipeline/scripts/lib/step-runners.js `prBlock`). Los marcadores son por sesión: se busca el
 * más reciente con el repo y la huella del modo del registro. Sin marcador o sin lanzamientos, cada paso de agente dice
 * «sin lanzamientos anotados»; si el archivo no se pudo leer, «no medido» con el motivo. Nunca tira.
 */
function modeloYEsfuerzo({ repo, reg, casa, base }) {
  try {
    const SR = require(path.join(LIB, 'step-runners.js'));
    const dir = stateDir(casa);
    let marker = null;
    let sid = null;
    let nombres = [];
    // lo que no se pudo leer (que no sea «no está»): sin el marcador de la rama, «sin lanzamientos» sería mentira
    const ilegibles = [];
    const noEsta = (e) => e && e.code === 'ENOENT';
    try { nombres = fs.readdirSync(path.join(dir, 'active')).filter((f) => f.endsWith('.json')); } catch (e) {
      nombres = [];
      if (!noEsta(e)) ilegibles.push(`no pude leer la carpeta de marcadores (${e.code || e.message})`);
    }
    let marcadoresRotos = 0;
    // un marcador de otro repo cuenta sólo si su corrida tocó archivos de éste: «Preparar el pull request» pide el
    // renglón en cada repo de la corrida, y en un hermano el marcador vive en el repo de la historia
    // `p` dentro de `dir`, sin ser `dir`
    const { isInside, samePath } = rutas();
    const dentro = (dir, p) => isInside(p, dir) && !samePath(p, dir);
    // un archivo dentro de una copia anidada (un worktree bajo el repo, un submódulo) es de esa copia, no de éste
    const dentroDeOtraCopia = (p) => {
      for (let d = path.dirname(p); isInside(d, repo) && !samePath(d, repo); d = path.dirname(d)) {
        if (fs.existsSync(path.join(d, '.git'))) return true;
      }
      return false;
    };
    // lo que esta rama cambió contra su base (y lo nuevo sin commitear); sin base no se puede mirar, y cuenta
    let cambiosDeLaRama = null;
    const bRama = baseDe(repo, base);
    if (bRama) {
      const dif = git(repo, ['diff', '--name-only', bRama]);
      const nuevos = git(repo, ['ls-files', '--others', '--exclude-standard']);
      if (dif != null && nuevos != null) cambiosDeLaRama = new Set(`${dif}\n${nuevos}`.split('\n').map((l) => l.trim()).filter(Boolean));
    }
    const tocoEsteRepo = (m) => Array.isArray(m.filesTouched) && m.filesTouched.some((p) => {
      if (typeof p !== 'string' || !path.isAbsolute(p)) return false;
      // un archivo borrado no se resuelve con realpath: se resuelve su carpeta (en macOS /tmp es un enlace)
      const abs = fs.existsSync(p) ? real(p) : path.join(real(path.dirname(p)), path.basename(p));
      if (!dentro(repo, abs) || dentroDeOtraCopia(abs)) return false;
      // un archivo bajo el repo del propio marcador es de esa copia aunque esté adentro de éste (un worktree anidado,
      // aun borrado)
      if (dentro(real(m.repoPath), abs)) return false;
      // y lo cambió esta rama: otra corrida que tocó el mismo repo en otra rama no presta sus lanzamientos
      return !cambiosDeLaRama || cambiosDeLaRama.has(path.relative(repo, abs).split(path.sep).join('/'));
    });
    let otro = null;
    let otroSid = null;
    const masNuevo = (m, actual) => !actual || (Date.parse(m.lastTouch || m.startedAt || '') || 0) >= (Date.parse(actual.lastTouch || actual.startedAt || '') || 0);
    for (const f of nombres) {
      let m;
      try { m = rutas().nativeRecord(JSON.parse(fs.readFileSync(path.join(dir, 'active', f), 'utf8'))); } catch (e) { if (!noEsta(e)) marcadoresRotos += 1; continue; }
      if (!m || !m.workMode || m.workMode.huella_modo !== reg.huella_modo || !m.repoPath) continue;
      // la misma tanda que el registro: dos tandas con el mismo modo no prestan sus lanzamientos
      if (tandaDe(m.workMode.tanda) !== tandaDe(reg.tanda)) continue;
      if (real(m.repoPath) !== repo) {
        // y su historia es de la rama de su repo: el marcador viejo de otra historia no presta sus lanzamientos
        if (tocoEsteRepo(m) && historiaDeLaRama(real(m.repoPath), m) && masNuevo(m, otro)) { otro = m; otroSid = f.replace(/\.json$/, ''); }
        continue;
      }
      // en el repo de la corrida, una historia que esta rama tocó: el marcador viejo de otra historia en el mismo
      // checkout no presta sus lanzamientos
      if (!historiaDeLaRama(repo, m, base)) continue;
      if (masNuevo(m, marker)) { marker = m; sid = f.replace(/\.json$/, ''); }
    }
    if (!marker && otro) { marker = otro; sid = otroSid; }
    if (!marker && marcadoresRotos) ilegibles.push(marcadoresRotos === 1 ? '1 marcador de ejecución ilegible' : `${marcadoresRotos} marcadores de ejecución ilegibles`);
    let rows = [];
    let problem = null;
    let hookLines = [];
    if (marker) {
      // la carpeta de la corrida vive en el repo del marcador (en un hermano, el de la historia)
      const repoDeLaCorrida = real(marker.repoPath);
      const storyAbs = typeof marker.storyPath === 'string' && marker.storyPath ? (path.isAbsolute(marker.storyPath) ? marker.storyPath : path.join(repoDeLaCorrida, marker.storyPath)) : undefined;
      const runDir = require(path.join(LIB, 'run-dir.js')).resolveRunDir(repoDeLaCorrida, String(marker.storyId), false, storyAbs, { marker });
      if (runDir) ({ rows, problem } = SR.readLaunches(runDir));   // problem: el archivo está y no se leyó entero
      try {
        hookLines = fs.readFileSync(path.join(dir, 'advisor-runs', `${sid}.jsonl`), 'utf8').split('\n').filter(Boolean)
          .map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
      } catch (e) {
        hookLines = [];
        // sin el registro del gancho, lo lanzado sale de lo que dio el arnés, sin el cruce
        if (!noEsta(e)) ilegibles.push(`no pude leer el registro del gancho (${e.code || e.message}): sin el cruce con lo que vio`);
      }
    }
    problem = [problem, ...ilegibles].filter(Boolean).join('; ') || null;
    const conHerramienta = rows.filter((x) => x && x.herramienta);
    // la herramienta sale de lo lanzado; sin lanzamientos no se sabe, y no se toma la de quien arma el renglón
    const tool = conHerramienta.length ? conHerramienta[conHerramienta.length - 1].herramienta : null;
    return SR.prBlock({ copia: reg.copia, tool, rows, hookLines, problem });
  } catch (e) {
    return [`Modelo y esfuerzo: no medido (${String((e && e.message) || e).split('\n')[0]})`];
  }
}

/**
 * Las acciones extra que no se pudieron hacer en esta rama (el último resultado de cada acción en su paso y momento es
 * `extra-action-failed`) y las que no corrieron (`extra-action-not-run`), de `gates.log` de esta máquina. Una falla
 * seguida de un `extra-action-ok` de la misma acción en el mismo momento no suma renglón. Sin `gates.log` legible lo dice, si
 * el modo `lleva` acciones.
 */
function lineasDeAcciones({ repo, tandas, casa, cuando, lleva }) {
  let texto;
  try { texto = fs.readFileSync(path.join(stateDir(casa), 'gates.log'), 'utf8'); } catch (_) { return lleva ? ['Acciones extra: no medido en esta máquina'] : []; }
  const rama = ramaDe(repo);
  const ultimo = new Map();
  // la regla se carga antes de los renglones: si está rota, la falla sale en vez de tirar cada renglón
  const { nativeRecord } = rutas();
  for (const t of texto.split('\n')) {
    let l;
    try { l = JSON.parse(t); } catch (_) { continue; }
    l = nativeRecord(l);
    if (!l || !['extra-action-failed', 'extra-action-ok', 'extra-action-not-run'].includes(l.name) || !l.repo || real(l.repo) !== repo || l.rama !== rama) continue;
    if (l.tanda != null && !tandas.includes(l.tanda)) continue;
    const clave = `${l.tanda}\0${l.paso}\0${l.momento}\0${l.accion}`;
    ultimo.delete(clave);
    ultimo.set(clave, l);
  }
  // el pedido sale afuera: el nombre y el motivo pasan por el saneador de motivos (rutas, secretos, sesiones); sin
  // saneador, el motivo no se publica
  let limpiar = () => 'sin detalle';
  try { limpiar = require(path.join(LIB, 'run-lines.js')).recortar; } catch (_) { /* sin saneador, sin detalle */ }
  const out = [];
  for (const l of ultimo.values()) {
    const donde = `${limpiar(String(l.nombre || l.accion || ''))} (${limpiar(cuando(l.paso, l.momento))})`;
    const linea = l.name === 'extra-action-failed' ? `Acciones extra que no se pudieron hacer: ${donde}: ${limpiar(String(l.motivo || ''))}`
      : l.name === 'extra-action-not-run' ? `Acciones extra sin correr: ${donde}${l.motivo ? `: ${limpiar(String(l.motivo).replace(/^no corrió: /, ''))}` : ''}` : null;
    if (linea && !out.includes(linea)) out.push(linea);
  }
  return out;
}

/**
 * Los pasos apagados de la copia, sin el núcleo, con el nombre de la corrida (steps.js) o, si no corre uno propio, el del
 * modo. `sumados`: los que sumó una regla en la corrida, que el pedido dice en su «Se sumó» y no acá.
 */
function pasosQueNoTiene(copia, { sumados = null } = {}) {
  const WM = require('./work-modes.js');
  const S = require(path.join(LIB, 'steps.js'));
  return WM.MODE_STEPS.filter((s) => !s.core && !(copia && copia.steps && copia.steps[s.id] && copia.steps[s.id].on === true) && !(sumados && sumados.has(s.id)))
    .map((s) => (S.byId(s.id) ? S.byId(s.id).name : s.name));
}

/**
 * Un renglón por cada paso que sumó el núcleo en esta rama (`mode-core-added`) y por cada «pruebas de lo tocado» sin
 * medir que aceptó una persona (`untested-accepted`), de `gates.log` de esta máquina. Sin `gates.log` legible lo dice:
 * no poder mirar no es «no sumó nada».
 */
function lineasDelNucleo({ repo, tandas, casa }) {
  let texto;
  try { texto = fs.readFileSync(path.join(stateDir(casa), 'gates.log'), 'utf8'); } catch (_) { return ['Lo que sumó el núcleo: no medido en esta máquina']; }
  const rama = ramaDe(repo);
  const out = [];
  const { nativeRecord } = rutas();
  for (const t of texto.split('\n')) {
    let l;
    try { l = JSON.parse(t); } catch (_) { continue; }
    l = nativeRecord(l);
    if (!l || !['mode-core-added', 'untested-accepted'].includes(l.name) || !l.repo || real(l.repo) !== repo || l.rama !== rama) continue;
    if (l.tanda != null && !tandas.includes(l.tanda)) continue;
    const linea = l.name === 'mode-core-added'
      ? `Se sumaron por el núcleo: Revisores (${l.motivo}: ${l.archivo})`
      : `Pruebas de lo tocado: sin medir en ${l.archivo}, lo aceptó ${l.persona}: ${l.porque}`;
    if (!out.includes(linea)) out.push(linea);
  }
  return out;
}

// --- un cambio de afuera, los procesos y los otros repos de la corrida --------------------------------------------------

const faseActual = (o) => (o && o.fase) || require('./work-mode-gate.js').faseDe({ hoy: new Date(ahoraDe(o)).toISOString().slice(0, 10) });

/**
 * El núcleo de datos sobre lo que la rama cambia respecto de su base (source-signals.js): el primer archivo con
 * una señal fuerte o sin detector, o `{ ciego }` si no se pudo medir. Sin hallazgo, null.
 */
function nucleoTocado(repo, base, o) {
  const SS = require(path.join(LIB, 'source-signals.js'));
  let senales = o.senales;
  try { if (!senales) senales = SS.cargar({ repo, packsDir: o.packsDir }).senales; } catch (e) { return { ciego: `no pude cargar las señales de los paquetes (${e.message})` }; }
  const mb = puntoComun(repo, base);
  if (!mb) return { ciego: `git merge-base con ${base} falló` };
  const carril = { reason: 'elegir el modo de trabajo', maxFiles: 100000, files: [], bases: { [repo]: { sha: mb, traida: true } } };
  let r;
  try { r = SS.buscar(carril, senales, { repos: [repo], sinSeguir: true }); } catch (e) { return { ciego: e.message }; }
  if (r.fallas && r.fallas.length) return { ciego: r.fallas[0] };
  const h = (r.hallazgos || []).find((x) => x.strength === 'strong');
  return h ? { archivo: h.file, says: h.says } : null;
}

/**
 * El modo de un pedido que el portón frenó por no traer registro (un cambio desde la web, otra máquina o con los ganchos
 * salteados). Lo corre una persona en una sesión parada en la rama del pedido: mide el núcleo de datos, arma el cuadro
 * (sólo los modos con revisores si el cambio toca el núcleo) y, con el click ya dado, escribe el registro. Funciona con
 * `LIVE` apagado. `{ ok, archivo, registro }`, `{ ok: false, motivo, cuadro }` (mostrar el cuadro y volver a correrlo) o
 * `{ ok: false, motivo }`.
 */
function choose(o = {}) {
  if (!o.repo) return { ok: false, motivo: 'falta --repo' };
  const repo = real(o.repo);
  const base = baseDe(repo, o.base);
  if (!base) return { ok: false, motivo: o.base ? `la base ${o.base} no existe` : 'no encontré la base (origin/main, origin/master, main ni master)' };
  const n = nucleoTocado(repo, base, o);
  let modos = null;
  let porque = null;
  if (n) {
    modos = modosDe(o.tree).activos.filter((m) => m.steps && m.steps.reviewers && m.steps.reviewers.on === true).map((m) => m.id);
    porque = n.ciego
      ? `No pude medir si el cambio toca de dónde sale un dato (${n.ciego}): sólo los modos con revisores`
      : `El cambio toca ${n.archivo} (${n.says}): sólo los modos con revisores`;
  }
  const opciones = { ...o, repo, base, live: true, cambio: o.cambio || ramaDe(repo), modos, porque, presente: true, sinPendiente: true, presencia: { causa: null } };
  const r = record(opciones);
  if (r.ok || !r.sinClick || r.cuadro) return r;
  const c = askFor(opciones);
  if (!c || !c.questions) return { ok: false, motivo: (c && c.motivo) || SIN_ELEGIR };
  return { ok: false, motivo: `${r.motivo}. Mostrá este cuadro tal cual y volvé a correr choose`, cuadro: c };
}

/**
 * El registro sin persona de un proceso que abre un pedido (open-pr-per-finding.sh): el predeterminado, con
 * `sin_persona_por: 'proceso'` y la rama `cambio` del pedido, escrito en la carpeta `destino` (el guion arma la rama sin
 * copia de trabajo). En `apagado` no escribe nada, ni sobre el modo que una persona eligió para esa rama, en esta máquina o
 * en otra: lo taparía. `{ ok, archivo }`, `{ ok: true, apagado: true }` o `{ ok: false, motivo }`.
 */
function recordProcess(o = {}) {
  if (faseActual(o) === 'apagado') return { ok: true, apagado: true };
  if (!o.repo || !o.cambio || !o.destino) return { ok: false, motivo: 'faltan --repo, --change o --to' };
  let enDestino = [];
  try { enDestino = fs.readdirSync(o.destino).map((f) => path.join(o.destino, f)); } catch (_) { /* sin la carpeta no hay nada que tapar */ }
  const elegido = [...archivosDeLaRama(real(o.repo), o.base), ...enDestino].map(leerJson)
    .find((x) => x && x.cambio === o.cambio && x.como !== 'sin-persona' && !rechazo(x, null, { sinMaquina: true }));
  if (elegido) return { ok: false, motivo: `una persona ya eligió «${una(elegido.nombre, 60)}» para ${o.cambio}: el predeterminado lo taparía` };
  return record({ ...o, live: true, sesion: null, presencia: { causa: 'proceso' }, sinPendiente: true });
}

/** ¿El repo tiene cambios propios en su rama? Cambios sin commitear, o commits sobre su base. */
function cambiosPropios(repo, base) {
  const estado = git(repo, ['status', '--porcelain']);
  if (estado == null) return true;
  if (estado.trim()) return true;
  const b = baseDe(repo, base);
  if (!b) return true;
  const n = git(repo, ['rev-list', '--count', `${b}..HEAD`]);
  return n == null ? true : Number(n.trim()) > 0;
}

/**
 * Copia a `repo` los registros que acepta `read` en el repo de la corrida `from` (tal cual, con su cuadro) y los commitea
 * en la rama de `repo`: el portón de cada pedido mira sólo su repo. No escribe registros nuevos. `{ code: 0|1, motivo,
 * copiados }`: 1 si un archivo con el mismo nombre y otro contenido ya está (no se pisa).
 */
function copyTo(o = {}) {
  if (faseActual(o) === 'apagado') return { code: 0, motivo: 'los modos todavía están apagados: no se copia nada', copiados: [] };
  if (!o.from || !o.repo) return { code: 2, motivo: 'faltan --from o --repo', copiados: [] };
  const desde = real(o.from);
  const hacia = real(o.repo);
  if (desde === hacia) return { code: 0, motivo: 'es el mismo repo', copiados: [] };
  if (!cambiosPropios(hacia, o.base)) return { code: 0, motivo: `${hacia} no tiene cambios propios en su rama: no recibe el registro`, copiados: [] };
  // el commit va en la rama de trabajo del otro repo, nunca en una compartida ni con la cabeza suelta
  const rama = ramaDe(hacia);
  if (!rama || rama === 'HEAD' || COMPARTIDAS.test(rama)) return { code: 1, motivo: `${hacia} está en ${rama && rama !== 'HEAD' ? `la rama ${rama}` : 'un commit suelto'}: el registro va en la rama de trabajo del pedido, no lo commiteo ahí`, copiados: [] };
  const casa = casaDe(o);
  // una carpeta que no está es «nada que copiar»; una que no se puede leer, o registros que esta máquina rechaza, no:
  // el otro repo se quedaría sin registro y su portón lo frenaría después
  const carpetaDesde = path.join(desde, CARPETA);
  if (fs.existsSync(carpetaDesde)) {
    try { fs.readdirSync(carpetaDesde); } catch (e) { return { code: 1, motivo: `no pude leer ${carpetaDesde} (${e.code || e.message})`, copiados: [] }; }
  }
  const deLaRama = archivosDeLaRama(desde, o.base);
  const rechazados = deLaRama.map((f) => ({ f, m: rechazo(leerJson(f), casa) })).filter((x) => x.m);
  if (rechazados.length) return { code: 1, motivo: `no copio registros que esta máquina no acepta: ${rechazados.map((x) => `${path.basename(x.f)} (${x.m})`).join('; ')}`, copiados: [] };
  const aceptados = deLaRama;
  const copiados = [];
  const porCommitear = [];
  for (const f of aceptados) {
    const texto = fs.readFileSync(f, 'utf8');
    const rel = path.join(CARPETA, path.basename(f)).split(path.sep).join('/');
    const destino = path.join(hacia, CARPETA, path.basename(f));
    if (fs.existsSync(destino)) {
      if (fs.readFileSync(destino, 'utf8') !== texto) return { code: 1, motivo: `${destino} ya existe con otro contenido: no lo piso`, copiados };
      // el mismo archivo que un intento anterior dejó sin commitear: se commitea ahora
      const estado = git(hacia, ['status', '--porcelain', '--', rel]);
      if (estado == null) return { code: 1, motivo: `git no dijo si ${rel} está commiteado en ${hacia}`, copiados };
      if (estado.trim()) porCommitear.push(rel);
      continue;
    }
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, texto, { flag: 'wx' });
    copiados.push(rel);
    porCommitear.push(rel);
  }
  if (porCommitear.length) {
    if (git(hacia, ['add', '--', ...porCommitear]) == null) return { code: 1, motivo: 'git add de los registros copiados falló', copiados };
    if (git(hacia, ['commit', '-q', '-m', 'chore(modo): el registro del modo de trabajo de la ejecución', '--', ...porCommitear]) == null) return { code: 1, motivo: 'el commit de los registros copiados falló', copiados };
  }
  return { code: 0, motivo: porCommitear.length ? `commiteados ${porCommitear.length}` : 'nada nuevo que copiar', copiados };
}
// las ramas compartidas: el registro copiado no se commitea ahí
const COMPARTIDAS = /^(main|master|dev|release\/.+)$/;

// --- la coordinadora -------------------------------------------------------------------------------------------------

/**
 * Los cuadros de la coordinadora para varias tareas: una pregunta por tarea (de a cuatro por cuadro), con el modo
 * propuesto primero y su porqué. Cada tarea lleva su id (los primeros 12 del sha256 del encargo, la hora del cuadro y su lugar en la tanda) en
 * el sello. Deja cada propuesta en el estado de la máquina para que `openChoice` la encuentre.
 */
function proposeModes(o = {}) {
  if (!on(o)) return { ok: false, motivo: APAGADO };
  const casa = casaDe(o);
  const sesion = sesionDe(o);
  if (!sesion || !/^[\w-]+$/.test(String(sesion))) return { ok: false, motivo: 'propose-modes lo corre una sesión: no sé cuál es ésta' };
  const tasks = Array.isArray(o.tasks) ? o.tasks : [];
  if (!tasks.length) return { ok: false, motivo: 'falta al menos una tarea (--task "<encargo>" --mode <id> --why "<porqué>")' };
  if (ausente(casa, ahoraDe(o))) return { ok: false, sinPersona: 'owner-away', motivo: AUSENTE };
  const { activos } = modosDe(o.tree);
  if (activos.length < 2) return { ok: false, sinModos: true, motivo: POCOS(activos.length) };
  const hora = new Date(ahoraDe(o)).toISOString();
  const preguntas = [];
  const tareas = [];
  for (const [i, t] of tasks.entries()) {
    const propuesto = activos.find((m) => m.id === t.mode);
    if (!propuesto) return { ok: false, motivo: `«${t.mode}» no es un modo activo (${activos.map((m) => m.id).join(', ')})` };
    if (!String(t.task || '').trim()) return { ok: false, motivo: 'una tarea sin encargo' };
    // con su lugar en la tanda: dos tareas con el mismo encargo no comparten id ni se pisan la propuesta
    const id = sha(`${t.task}\n${hora}\n${i}`).slice(0, 12);
    const codigo = sha(sra().canonico({ tarea: id, task: t.task, mode: t.mode, why: t.why || null, modos: activos.map((m) => [m.id, m.name]) })).slice(0, 12);
    const pregunta = `¿Con qué modo de trabajo va «${una(t.task, 120)}»? (modo de trabajo · tarea ${id} · sesión ${sesion} · código ${codigo})`;
    preguntas.push({ question: pregunta, header: 'Modo', multiSelect: false, options: opcionesConLista(activos, { casa, pregunta, pedido: t.task, primero: propuesto, porque: t.why || 'sin porqué' }) });
    const propuesta = { tarea: id, encargo: String(t.task), mode: t.mode, why: t.why || null, sesion, pregunta, ts: hora };
    const f = path.join(estadoModos(casa), 'proposals', `${id}.json`);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `${JSON.stringify(propuesta)}\n`);
    tareas.push({ id, task: String(t.task), mode: t.mode });
  }
  const cuadros = [];
  for (let i = 0; i < preguntas.length; i += MAX_OPCIONES) cuadros.push({ questions: preguntas.slice(i, i + MAX_OPCIONES) });
  return { ok: true, cuadros, tareas };
}

/**
 * La propuesta de la tarea y el click del dev en su pregunta (sin usar). Vale 30 minutos; 12 horas si la tarea espera
 * con su ficha de prioridad (la ventana la deja `openChoice` en la pendiente: `ventana_min`). La propuesta es de la
 * coordinadora que abre, o de otra si la tarea espera con su ficha y quien abre es la designada de ahora (`heredada`):
 * la tarea sigue al relevo (T-1403). El click se busca siempre en la pestaña donde el dev contestó.
 */
function propuestaElegida(casa, pendiente, ahora, tree) {
  if (!pendiente || !/^[0-9a-f]{12}$/.test(String(pendiente.tarea || ''))) return { ok: false, motivo: NO_TAREA };
  const propuesta = leerJson(path.join(estadoModos(casa), 'proposals', `${pendiente.tarea}.json`));
  const deQuienAbre = propuesta && (propuesta.sesion === pendiente.coordinadora || (pendiente.heredada === true && pendiente.ventana_min === VENCE_TAREA_MIN));
  if (!deQuienAbre) return { ok: false, motivo: NO_TAREA };
  const ventana = pendiente.ventana_min === VENCE_TAREA_MIN ? VENCE_TAREA_MIN : VENCE_MIN;
  const click = clickDe(casa, propuesta.sesion, propuesta.pregunta, ahora, ventana);
  if (!click) return { ok: false, motivo: NO_TAREA };
  const falta = sinElegir({ casa, tree, pregunta: propuesta.pregunta, respuesta: click.respuesta });
  return falta ? { ok: false, ...falta } : { ok: true, propuesta, click };
}

/**
 * `coordination.js open --mode-choice <tarea>`: deja en el estado de la máquina la elección pendiente de la sesión que
 * se abre en `cwd`, si el dev contestó el cuadro de esa tarea. La consume la primera entrada de esa sesión. Con
 * `designada: true` (quien abre es la coordinadora designada de ahora, lo mira `open`), también la de una tarea con
 * ficha que el dev eligió en la pestaña de otra coordinadora.
 */
function openChoice(o = {}) {
  if (!on(o)) return { ok: false, motivo: APAGADO };
  const casa = casaDe(o);
  const ahora = ahoraDe(o);
  if (!o.cwd) return { ok: false, motivo: 'falta la carpeta de la sesión' };
  // una tarea que espera con su ficha de prioridad no vence a los 30 minutos: la ficha vale 12 horas. La ficha no se borra
  // acá (esto corre antes de lanzar): la borra `open` cuando la sesión arrancó
  const ventana = tareaConFicha(casa, o.tarea) ? VENCE_TAREA_MIN : VENCE_MIN;
  const heredada = o.designada === true;
  const p = propuestaElegida(casa, { tarea: o.tarea, coordinadora: o.coordinadora, ventana_min: ventana, heredada }, ahora, o.tree);
  if (!p.ok) return p;
  const f = pendientePath(casa, o.cwd);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, `${JSON.stringify({ tarea: o.tarea, coordinadora: o.coordinadora, cwd: real(o.cwd), cambio: ramaDe(o.cwd), name: o.name || null, ts: new Date(ahora).toISOString(), ventana_min: ventana, ...(heredada ? { heredada } : {}) })}\n`);
  return { ok: true, pendiente: f };
}

/**
 * `coordination.js open --proposal <modo> --why "<porqué>"`: con la persona ausente (marca owner-away), la coordinadora
 * deja su propuesta y su porqué como elección pendiente de la sesión que abre. La sesión registra el predeterminado,
 * nunca el propuesto, con la propuesta como nota. Con la persona presente no vale: la propuesta va por el cuadro.
 */
function openProposal(o = {}) {
  if (!on(o)) return { ok: false, motivo: APAGADO };
  const casa = casaDe(o);
  const ahora = ahoraDe(o);
  if (!o.cwd) return { ok: false, motivo: 'falta la carpeta de la sesión' };
  if (!ausente(casa, ahora)) return { ok: false, motivo: 'la persona está (sin marca owner-away): la propuesta va por el cuadro (propose-modes y --mode-choice)' };
  const { activos } = modosDe(o.tree);
  if (activos.length < 2) return { ok: false, motivo: POCOS(activos.length) };
  const modo = activos.find((m) => m.id === o.mode);
  if (!modo) return { ok: false, motivo: `«${una(o.mode, 60)}» no es un modo activo (${activos.map((m) => m.id).join(', ')})` };
  const f = pendientePath(casa, o.cwd);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, `${JSON.stringify({ sinPersona: true, mode: modo.id, why: o.why ? String(o.why) : null, coordinadora: o.coordinadora || null, cwd: real(o.cwd), cambio: ramaDe(o.cwd), name: o.name || null, ts: new Date(ahora).toISOString() })}\n`);
  return { ok: true, pendiente: f };
}

// --- las entradas ----------------------------------------------------------------------------------------------------

/**
 * Lo que llama cada entrada (pipeline.js start, marker.js adhoc set, coordination.js open), con `live: WMC.LIVE`.
 * Apagado → null y nada cambia. Prendido: registra (la pendiente o el click ya dado), usa el modo que la rama ya tiene
 * para esa tanda, registra el predeterminado sin persona, o devuelve el cuadro que hay que mostrar (`cuadro`) para volver
 * a entrar después del click; en Codex, `cuadro` trae el comando para elegirlo en la terminal, sin `questions`. Elegir
 * otro modo a propósito es `choose`.
 */
function atEntry(o = {}) {
  if (!on(o)) return null;
  const r = record({ ...o, sigueVigente: true });
  if (r.ok || !r.sinClick || r.cuadro) return r;
  const c = askFor(o);
  if (c && c.sinModos) return { ok: false, motivo: c.motivo };
  if (c && c.sinPersona) return record({ ...o, presencia: { causa: c.sinPersona } });
  // Codex no tiene el cuadro: la persona elige en su terminal, con el mismo sello
  if (c && require('./hook-ask.js').esCodex(null)) {
    const { homeCommand } = require(path.join(LIB, 'home-command.js'));
    const comando = `${homeCommand('.tycon/harness/scripts/setup/harness.js')} sign work-mode --session ${o.sesion} --seal "${c.sello}"`;
    return { ok: false, motivo: `${r.motivo}. En Codex el modo se elige en tu terminal (valen ${nombres(ofrecidos(modosDe(o.tree).activos, o))}): ${comando} — y después volvé a entrar`, cuadro: { sello: c.sello, comando } };
  }
  return { ok: false, motivo: `${r.motivo}. Mostrá este cuadro tal cual y volvé a entrar`, cuadro: c };
}

// --- línea de comandos -----------------------------------------------------------------------------------------------

const USO = [
  'uso: node scripts/lib/work-mode-choice.js pr-line --repo <repo> [--base <ref>]',
  '     node scripts/lib/work-mode-choice.js choose --repo <repo> [--base <ref>]',
  '     node scripts/lib/work-mode-choice.js pick --seal "<sello>" --answer "<número o nombre>"',
  '     node scripts/lib/work-mode-choice.js record-process --repo <repo> --change <rama> --to <carpeta> [--base <ref>]',
  '     node scripts/lib/work-mode-choice.js copy-to --from <repo de la ejecución> --repo <otro repo> [--base <ref>]',
].join('\n');

function main(argv) {
  const [cmd, ...rest] = argv;
  const val = (k) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : undefined; };
  let casa;
  try { casa = require('./real-home.js').casaDeLaCuenta(); } catch (_) { casa = os.homedir(); }
  if (cmd === 'pr-line' && val('--repo')) {
    const r = prLine({ repo: val('--repo'), base: val('--base'), casa });
    process.stdout.write(`${r.lines.join('\n')}\n`);
    return r.code;
  }
  if (cmd === 'choose' && val('--repo')) {
    const sesion = process.env.CLAUDE_CODE_SESSION_ID || null;
    if (!sesion) { process.stderr.write('choose lo corre una sesión de Claude Code (desde Codex: harness.js sign work-mode en tu terminal)\n'); return 2; }
    const r = choose({ repo: val('--repo'), base: val('--base'), casa, sesion });
    if (r.ok) { process.stdout.write(`registrado «${r.registro.nombre}»: ${r.archivo}. Commitealo y empujalo a la rama del pedido.\n`); return 0; }
    if (r.cuadro) { if (r.cuadro.questions) process.stdout.write(`${JSON.stringify({ questions: r.cuadro.questions })}\n`); process.stderr.write(`${r.motivo}\n`); return 3; }
    process.stderr.write(`${r.motivo}\n`);
    return 1;
  }
  if (cmd === 'pick' && val('--seal')) {
    const r = pick({ casa, sello: val('--seal'), texto: val('--answer') });
    if (r.ok) { process.stdout.write(`${JSON.stringify({ questions: r.cuadro.questions })}\n`); return 0; }
    process.stdout.write(`${r.motivo}. Todavía no elegiste.${r.otra ? ' Escribí otro número, o el nombre.' : ''}${r.lista ? `\n\n${r.lista}` : ''}\n`);
    return 1;
  }
  if (cmd === 'record-process' && val('--repo')) {
    const r = recordProcess({ repo: val('--repo'), base: val('--base'), cambio: val('--change'), destino: val('--to'), casa });
    if (r.ok && r.apagado) return 0;
    if (r.ok) { process.stdout.write(`${path.basename(r.archivo)}\n`); return 0; }
    process.stderr.write(`no escribí el registro del modo: ${r.motivo}\n`);
    return 1;
  }
  if (cmd === 'copy-to' && val('--from') && val('--repo')) {
    const r = copyTo({ from: val('--from'), repo: val('--repo'), base: val('--base'), casa });
    process.stdout.write(`${r.motivo}\n`);
    return r.code;
  }
  process.stderr.write(`${USO}\n`);
  return 2;
}

/** La forma de un registro sin el click de esta máquina (`rechazo` con `sinMaquina`): null si está bien formado. */
const formaDelRegistro = (reg) => rechazo(reg, null, { sinMaquina: true });

module.exports = { LIVE, precioDe, porQueAprobo, VERSION, CARPETA, FIRMA, CLAVES, COMOS, CAUSAS, VENCE_MIN, VENCE_TAREA_MIN, askFor, record, read, prLine, renglonDe, vigentesDe, choose, pick, sinElegir, listaDe, modosDeLaLista, buscarEnLaLista, recordProcess, copyTo, proposeModes, openChoice, openProposal, atEntry, modosActivos, sube, sinPersonaDe, primerCodigo, formaDelRegistro, malSinPersona, delegacionNoBaja, withFullCopy };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
