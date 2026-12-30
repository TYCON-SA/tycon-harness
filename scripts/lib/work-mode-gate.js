'use strict';
/**
 * work-mode-gate.js — el modo de trabajo de cada pedido, visto por el portón de CI (scripts/ci/tycon-ci-gate.js).
 *
 * Qué hace. Lee los registros del modo que el pedido agrega en `.tycon/work-mode-choices/` (los escribe
 * work-mode-choice.js con el click de la persona), los verifica sin la máquina que los escribió, muestra el modo con lo
 * que no tuvo, compara la línea «Modo de trabajo» del texto del pedido y dice qué controles deja de pedir el modo.
 *
 * Las tres fases, por la fecha del grupo del repo (modes-launch.js). Sin fecha: apagado, el portón no lee la carpeta y da
 * lo mismo que antes. En los días de aviso dice lo que está mal y no perdona nada; desde la fecha lo frena, y deja de
 * pedir lo que el modo no tiene. La fecha la pone un commit, que pide la firma del dueño sólo si los controles de la
 * base dan rojo con el pedido; ninguna variable ni opción de la línea de comandos la cambia. Las pruebas la fijan dentro
 * del proceso en modes-launch.js, o pasan la fase a `revisar({ modeGate })`.
 *
 * Un pedido sin ningún registro no frena por eso: se dice, y se le piden los mismos controles que con los modos apagados. No
 * poder leer los registros sí frena: no es lo mismo que no tener ninguno.
 *
 * Qué vale en la CI («ejecución registrada»). La CI no ve el registro de aprobaciones de la máquina: se fija que el
 * archivo tenga las claves del registro, que la copia del modo sea un modo válido y la de su huella, y que el cuadro
 * tenga sus cinco campos, la firma `work-mode`, una vía de persona, la huella del archivo y una aprobación que no se usó
 * en la base ni en otro registro del pedido. Un registro sin persona va sin cuadro y con el modo predeterminado, o con uno
 * sin historia ni prioridad si lo abrió una delegación: su firma tampoco se ve acá, y por eso no perdona nada.
 *
 * Lo que el modo perdona, sólo en freno y sólo si todos los modos vigentes lo tienen apagado: la evidencia de cierre
 * (sin «Probar en vivo»), el registro de autoría (sin revisores ni revisión a fondo) y el registro de aprobaciones (sin
 * plan). Perdona que FALTE; lo que está y es malo frena en todo modo. Un registro sin persona no perdona nada: sin cuadro,
 * nadie eligió ese modo.
 *
 * Límite: el registro no se ata a la rama ni al repo del pedido (`copy-to` lo copia tal cual a los otros repos de la
 * ejecución), así que un click real de otro pedido pegado en éste vale si su aprobación no está en la base de este repo.
 *
 *   faseDe({ repo, hoy })                         'apagado' | 'aviso' | 'freno'
 *   registrosDelPedido({ repo, base, staged })    los registros que el pedido agrega y los de la base que cambia
 *   registrosTocados(repo, p)                     lo que está mal en los de la base que cambia o borra, y cómo seguir
 *   verificarRegistro({ texto, ruta, aprobacionesDeLaBase, delPedido })   { ok, motivo?, registro? }
 *   noTuvo(registro) · compararLinea(cuerpo, esperados, deAntes) · perdona(regla, vigentes)
 *   revisarModo({ repo, base, staged, fase, prBody, aprobacionesDeLaBase })   lo que el portón muestra y decide
 *   resumen(modo, hallazgos)                      el markdown para el resumen de la compilación
 */
const fs = require('fs');
const crypto = require('crypto');
const { spawnGit } = require('./clean-git-env.js');

const FASES = Object.freeze(['apagado', 'aviso', 'freno']);
const VERIFICACION = 'ejecución registrada';
const CARPETA = '.tycon/work-mode-choices';
const ES_REGISTRO = /^\.tycon\/work-mode-choices\/[^/]+\.json$/i;
const SIN_CUERPO = 'el texto del pedido no llegó al portón: la línea no se comparó';
const ARBOL_VACIO = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

const wmc = () => require('./work-mode-choice.js');
const sra = () => require('./signed-record-approval.js');
const wm = () => require('./work-modes.js');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const esHex64 = (s) => /^[0-9a-f]{64}$/.test(String(s || ''));
/**
 * Un texto de afuera (lo que trae el pedido: un nombre de archivo, un campo del registro, el texto del pedido) listo para
 * imprimir en el registro de la compilación: sin saltos de línea y sin `##` ni `::`, con que las plataformas reciben
 * órdenes de lo que se imprime.
 */
// los separadores de línea de Unicode (U+2028 y U+2029) también cortan el renglón: se arman por su código
const SALTOS = new RegExp(`[\\r\\n${String.fromCharCode(0x2028, 0x2029)}]+`, 'g');
const seguro = (t) => String(t == null ? '' : t).replace(SALTOS, ' ').replace(/#{2,}/g, '#').replace(/:{2,}/g, ':');
const objeto = (t) => { try { const o = JSON.parse(String(t)); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch (_) { return null; } };

/**
 * La fase del portón para `repo` el día `hoy` (AAAA-MM-DD, UTC), por la fecha de su grupo (modes-launch.js). Sin `repo`
 * (quien no lo sabe), en freno desde que se prendió algún grupo, y antes la de los productos.
 */
function faseDe({ repo, hoy } = {}) {
  const ML = require('./modes-launch.js');
  if (repo === undefined && ML.anyLive(hoy)) return 'freno';
  return { antes: 'apagado', aviso: 'aviso', salida: 'freno' }[ML.phase(repo, hoy)];
}
/** La fase con que corre el portón: la de la opción de las pruebas, o la de la fecha. */
const faseDelPorton = ({ modeGate, repo, hoy } = {}) => (FASES.includes(modeGate) ? modeGate : faseDe({ repo, hoy }));

function git(repo, args) {
  const r = spawnGit(String(repo), ['-c', 'core.quotepath=false', ...args], { timeout: 'none', maxBuffer: 64 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw new Error(String((r.stderr || (r.error && r.error.message) || '')).split('\n')[0] || `git salió con ${r.status}`);
  return r.stdout;
}
const esCommit = (repo, ref) => { try { git(repo, ['rev-parse', '--verify', '-q', `${ref}^{commit}`]); return true; } catch (_) { return false; } };

// las ramas compartidas de donde sale una rama de trabajo: la principal del remoto y `dev`; sin remoto, las locales
const COMPARTIDAS_REMOTAS = Object.freeze(['origin/HEAD', 'origin/main', 'origin/master', 'origin/dev']);
const COMPARTIDAS_LOCALES = Object.freeze(['main', 'master', 'dev']);

/**
 * Antes del commit, desde dónde salió la rama: el ancestro común más cercano entre `HEAD` y las ramas compartidas que
 * existen (una rama salida de `dev` cuenta desde `dev`, no desde `main`). Sin ninguna, `HEAD`. Sin `HEAD`, null.
 */
function baseDelCommit(repo) {
  if (!esCommit(repo, 'HEAD')) return null;
  let actual = null;
  try { actual = git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).trim(); } catch (_) { actual = null; }
  let refs = COMPARTIDAS_REMOTAS.filter((r) => esCommit(repo, r));
  if (!refs.length) refs = COMPARTIDAS_LOCALES.filter((r) => r !== actual && esCommit(repo, r));
  const bases = [];
  for (const r of refs) { try { const b = git(repo, ['merge-base', r, 'HEAD']).trim(); if (b && !bases.includes(b)) bases.push(b); } catch (_) { /* sin ancestro común con esa rama */ } }
  if (!bases.length) return 'HEAD';
  const esAncestro = (a, b) => spawnGit(String(repo), ['merge-base', '--is-ancestor', a, b], { timeout: 'none' }).status === 0;
  // la más cercana: la que tiene a todas las demás como ancestros
  return bases.find((b) => bases.every((o) => o === b || esAncestro(o, b))) || bases[0];
}

/** Los otros padres del commit que está por hacerse si es el de un merge (`MERGE_HEAD`): lo que traen no es del pedido. */
function otrosPadres(repo) {
  try {
    const f = git(repo, ['rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD']).trim();
    if (!fs.existsSync(f)) return [];
    return fs.readFileSync(f, 'utf8').split('\n').map((l) => l.trim()).filter((c) => /^[0-9a-f]{40,64}$/.test(c) && esCommit(repo, c));
  } catch (_) { return []; }
}

/** Desde qué commit cuenta el pedido, y qué se compara con él: el índice (`staged`) o `HEAD`. */
function rangoDelPedido({ repo, base, staged, desdeHead = false }) {
  // la revisión de un pedido pone la base en `HEAD` y el pedido en el índice (run-base-controls.sh): ésa es la base exacta,
  // también en la cola o contra una rama que no es main, master ni dev
  if (staged && desdeHead && esCommit(repo, 'HEAD')) return ['--cached', 'HEAD'];
  // antes del commit, lo de antes es donde la rama salió de su rama compartida: un registro que la rama ya commiteó
  // sigue siendo del pedido, y el commit siguiente (la historia, una guía) no tiene que traer otro
  if (staged) return ['--cached', baseDelCommit(repo) || ARBOL_VACIO];
  if (!esCommit(repo, base)) throw new Error(`\`${String(base).slice(0, 80)}\` no es un commit de este repo`);
  let viejo;
  try { viejo = git(repo, ['merge-base', base, 'HEAD']).trim() || base; } catch (_) { viejo = base; }
  return [viejo, 'HEAD'];
}

/**
 * Los registros del pedido: los archivos de la carpeta que agrega respecto del ancestro común con `base` (con `staged`,
 * los del índice que no están en `HEAD`), y los de la base que cambia o borra. `{ agregados: [{ ruta, texto }],
 * cambiados: [ruta], borrados: [ruta], error }`: `borrados` son los de `cambiados` que ya no están. `desdeHead`: con
 * `staged`, la base es `HEAD` (la revisión de un pedido).
 */
function registrosDelPedido({ repo, base, staged, desdeHead }) {
  const out = { agregados: [], cambiados: [], borrados: [], error: null };
  try {
    const padres = staged ? otrosPadres(repo) : [];
    const leer = (ruta) => git(repo, ['show', `${staged ? '' : 'HEAD'}:${ruta}`]);
    const partes = git(repo, ['diff', '--name-status', '--no-renames', '-z', ...rangoDelPedido({ repo, base, staged, desdeHead }), '--', `:(icase)${CARPETA}/`]).split('\0');
    for (let i = 0; i + 1 < partes.length; i += 2) {
      const estado = partes[i].charAt(0);
      const ruta = partes[i + 1];
      // sólo los registros: la constancia de la corrida (`historias/`) y cualquier otro archivo de la carpeta se
      // reescriben o se borran sin que eso cambie una elección
      if (!ES_REGISTRO.test(ruta)) continue;
      if (estado === 'A') {
        const texto = leer(ruta);
        // al cerrar a mano un merge, lo que trae el otro padre (main, dev) es de otro pedido
        if (padres.some((p) => { try { return git(repo, ['show', `${p}:${ruta}`]) === texto; } catch (_) { return false; } })) continue;
        out.agregados.push({ ruta, texto });
      } else out.cambiados.push(ruta);
      if (estado === 'D') out.borrados.push(ruta);
    }
  } catch (e) { out.error = `git no listó los registros del pedido (${e.message})`; }
  return out;
}

/**
 * ¿Vale este registro en la CI? Sin la máquina: claves, copia, huella, cuadro y aprobación sin repetir. El que vale sale
 * con la copia completa, la que leen `noTuvo` y `perdona`; lo que esta versión no conoce no lo rechaza.
 * `aprobacionesDeLaBase`: las del historial de la base; `delPedido`: por aprobación, las huellas de los registros del
 * pedido; `log`: recibe lo que se completó y lo que no se conoce.
 */
function verificarRegistro({ texto, aprobacionesDeLaBase = new Set(), delPedido = new Map(), log } = {}) {
  const W = wmc();
  const reg = objeto(texto);
  const no = (motivo) => ({ ok: false, motivo });
  if (!reg) return no('no es un objeto JSON');
  const sinPersona = reg.como === 'sin-persona';
  const esperadas = sinPersona ? W.CLAVES.filter((k) => k !== 'cuadro') : W.CLAVES;
  const de = Object.keys(reg).filter((k) => !esperadas.includes(k) && !W.CLAVES_OPCIONALES.includes(k));
  const faltan = esperadas.filter((k) => !(k in reg));
  if (de.length || faltan.length) return no(`las claves no son las del registro (${[...de.map((k) => `de más: ${k}`), ...faltan.map((k) => `falta: ${k}`)].join(', ')})`);
  if (reg.version !== W.VERSION || !W.COMOS.includes(reg.como)) return no('la versión o el «como» no son los de un registro');
  // la fecha decide cuál es el vigente de cada tanda: una que no se lee lo dejaría al azar
  if (typeof reg.en !== 'string' || !Number.isFinite(Date.parse(reg.en))) return no('la fecha del registro (`en`) no se lee');
  if (W.malOpcional(reg)) return no(W.malOpcional(reg));
  if (!reg.copia || typeof reg.copia !== 'object' || Array.isArray(reg.copia)) return no('no trae la copia del modo');
  if (reg.huella_modo !== sha(sra().canonico(reg.copia))) return no('la huella del modo no es la de su copia');
  if (reg.copia.id !== reg.modo || reg.copia.name !== reg.nombre) return no('la copia no es la del modo registrado');
  const problemas = wm().validateMode(reg.copia);
  if (problemas.length) return no(`la copia no es un modo válido (${problemas[0]})`);
  if (sinPersona) {
    if (reg.eligio !== null) return no('sin persona con alguien que eligió');
    const mal = W.malSinPersona(reg);
    if (mal) return no(mal);
    return { ok: true, registro: W.withFullCopy(reg, { log }) };
  }
  const c = reg.cuadro;
  if (!c || typeof c !== 'object') return no('no trae el cuadro de la persona');
  const incompletos = ['aprobacion', 'firma', 'via', 'aprobada_en', 'huella'].filter((k) => typeof c[k] !== 'string' || !c[k]);
  if (incompletos.length) return no(`el cuadro está incompleto (falta ${incompletos.join(', ')})`);
  if (!esHex64(c.aprobacion) || !esHex64(c.huella)) return no('el cuadro no tiene la forma de un registro');
  if (!Number.isFinite(Date.parse(c.aprobada_en))) return no('la fecha de la aprobación del cuadro no se lee');
  if (c.firma !== W.FIRMA) return no(`el cuadro no es de «${W.FIRMA}»`);
  if (!sra().VIAS.includes(c.via)) return no(`«${String(c.via).slice(0, 40)}» no es una vía de una persona`);
  if (c.huella !== sra().huella(reg)) return no('la huella del cuadro no es la de este archivo');
  if (aprobacionesDeLaBase.has(c.aprobacion)) return no('esa aprobación ya se usó en el historial de la base');
  if ((delPedido.get(c.aprobacion) || []).some((h) => h !== c.huella)) return no('la misma aprobación aparece en otro registro del pedido con otra elección');
  return { ok: true, registro: W.withFullCopy(reg, { log }) };
}

/** El vigente de cada tanda (el de `en` más reciente), en el orden del renglón del pedido. */
const vigentes = (aceptados) => wmc().vigentesDe(aceptados);

/** Lo que el modo no tuvo: sus pasos apagados y las casillas que «Funcionalidad nueva» prende, ya deciden algo y él apaga. */
function noTuvo(reg) {
  const { MODE_STEPS, MODE_CHECKS, FACTORY_MODES, DEFAULT_ID } = wm();
  const pasos = (reg.copia && reg.copia.steps) || {};
  const completo = FACTORY_MODES.find((m) => m.id === DEFAULT_ID);
  const fuera = MODE_STEPS.filter((s) => !(pasos[s.id] && pasos[s.id].on === true)).map((s) => s.name);
  const casillas = MODE_CHECKS.filter((c) => !c.onlyData && completo.steps[c.step].checks[c.id] === true && pasos[c.step] && pasos[c.step].on === true
    && !(pasos[c.step].checks && pasos[c.step].checks[c.id] === true)).map((c) => c.name);
  const todo = [...fuera, ...casillas];
  return `No tuvo: ${todo.length ? todo.join(', ') : 'nada'}`;
}

// el renglón que da `work-mode-choice.js pr-line` cuando no hay ninguno
const SIN_REGISTRO = 'Modo de trabajo: sin registro';
/**
 * ¿El renglón habla de los modos sin afirmar uno? El de «sin registro», o prosa: sigue en minúscula, sin dos puntos (tampoco
 * los anchos), sin « · » y sin el nombre ni el id de un modo de fábrica. Ante la duda, afirma uno.
 */
function noAfirmaUnModo(linea) {
  if (linea === SIN_REGISTRO) return true;
  const palabras = (t) => ` ${t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  return /^Modo de trabajo(?: \p{Ll}[^:\uFF1A·]*)?$/u.test(linea)
    && !wm().FACTORY_MODES.some((m) => [m.name, m.id].some((x) => palabras(linea).includes(palabras(x))));
}

/**
 * Los renglones «Modo de trabajo…» del texto del pedido contra los del registro (sin espacios al principio ni al
 * final). `deAntes` son los de un modo que la rama tuvo y cambió, `[{ linea, vigente }]`: valen sólo al lado del renglón del
 * modo que los reemplazó. `sinRegistro`: el pedido no trae ninguno, ni bueno ni malo, y cuentan sólo los que afirman un modo.
 * `{ estado: 'igual' | 'distinta' | 'sin-linea', distintas: [{ linea, esperado }] }`.
 */
function compararLinea(cuerpo, esperados, deAntes = [], { sinRegistro = false } = {}) {
  const validos = new Set(esperados.map((e) => e.trim()));
  const lineas = String(cuerpo || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => /^Modo de trabajo/.test(l) && !(sinRegistro && noAfirmaUnModo(l)));
  if (!lineas.length) return { estado: 'sin-linea', distintas: [] };
  for (const a of deAntes) if (lineas.includes(a.vigente.trim())) validos.add(a.linea.trim());
  const distintas = lineas.filter((l) => !validos.has(l)).map((linea) => ({ linea, esperado: esperados.join(' / ') }));
  return { estado: distintas.length ? 'distinta' : 'igual', distintas };
}

// lo que el modo deja de pedir: la regla de la falta y los pasos que tienen que estar apagados en todos los vigentes; `dice`,
// lo que el portón muestra al lado de lo que no pidió; `conConstancia`, sólo si está la constancia del modo de esa historia: el
// de un arreglo de la rama solo no alcanza
const PERDONES = Object.freeze([
  { reglas: ['sin-evidencia-de-cierre', 'evidencia-no-comparada', 'evidencia-vieja'], apagados: ['live-check'] },
  { reglas: ['sin-registro-de-autoria'], apagados: ['reviewers', 'adversarial-pass'] },
  { reglas: ['sin-constancia-de-revisores'], apagados: ['reviewers', 'adversarial-pass'], dice: 'el modo no trae revisores', conConstancia: true },
  { reglas: ['sin-registro-de-aprobaciones', 'sin-aprobacion-del-plan'], apagados: ['plan'] },
]);
/**
 * ¿Los modos vigentes dejan de pedir lo que falta en `regla`? Sin ningún vigente aceptado, nunca. Un registro sin persona
 * tampoco perdona: no lleva cuadro, así que nadie eligió ese modo (y el predeterminado no apaga pasos). Un paso que se le
 * sumó a la corrida (`sumados`, de su constancia) cuenta como prendido.
 */
function perdona(regla, vigentesDelPedido) {
  const p = PERDONES.find((x) => x.reglas.includes(regla));
  if (!p || !vigentesDelPedido || !vigentesDelPedido.length) return false;
  if (vigentesDelPedido.some((v) => v.como === 'sin-persona')) return false;
  return vigentesDelPedido.every((v) => p.apagados.every((paso) => v.copia && v.copia.steps && v.copia.steps[paso] && v.copia.steps[paso].on === false
    && !(Array.isArray(v.sumados) && v.sumados.includes(paso))));
}

/** ¿El mismo número de historia, escrito con punto o con guion? */
const conPuntos = (id) => String(id).replace(/[^a-z0-9]+/gi, '.');
const mismaHistoria = (a, b) => conPuntos(a) === conPuntos(b);

/**
 * Los modos con que corrió la historia del hallazgo `h`, uno por tanda, de las constancias que deja la corrida (run-mode.js
 * `writeStamp`), con lo que se le sumó. Si el pedido trae las suyas, sólo ésas: las de una tanda que ya está en la base no
 * juzgan a ésta. `vale`: su registro es uno de los aceptados del pedido, y ése se eligió para esta historia o sin ninguna.
 */
function modosDeLaHistoria(h, { repo, base, staged, aceptados }) {
  const carpeta = `${CARPETA}/historias/`;
  const listar = (args) => git(repo, [...args, '--', carpeta]).split('\0').filter((f) => f.endsWith('.json'));
  const delPedido = new Set(listar(['diff', '--name-only', '--no-renames', '-z', ...rangoDelPedido({ repo, base, staged })]));
  const esSuyo = (r) => r && r.cuadro
    && aceptados.some((a) => a.cuadro && (a.historia == null || mismaHistoria(a.historia, h.story)) && a.cuadro.aprobacion === r.cuadro.aprobacion && a.en === r.en && a.huella_modo === r.huella_modo && sha(sra().canonico(r.copia)) === r.huella_modo);
  const todos = listar(staged ? ['ls-files', '-z'] : ['ls-tree', '-r', '-z', '--name-only', 'HEAD']).map((ruta) => ({ ruta, c: objeto(git(repo, ['show', `${staged ? '' : 'HEAD'}:${ruta}`])) }))
    // sin poder leerla no se sabe de qué historia es: cuenta para todas
    .filter(({ c }) => !c || c.historia === h.archivo);
  const suyos = todos.some(({ ruta, c }) => c && delPedido.has(ruta)) ? todos.filter(({ ruta }) => delPedido.has(ruta)) : todos;
  return suyos.map(({ ruta, c }) => {
    if (!c) return { ilegible: ruta };
    try { return { ...wmc().withFullCopy(c.registro), sumados: c.sumados, vale: esSuyo(c.registro) }; } catch (_) { return { nombre: 'un modo que no se puede leer' }; }
  });
}

/**
 * Lo que el portón dice de un modo elegido para un arreglo que trae pasos que acá no se ven (las constancias quedan en la
 * máquina), o null: con historia los juzga por ella, y un modo sin esos pasos no tiene nada que decir.
 */
const DE_LA_MAQUINA = Object.freeze(['approve-plan', 'reviewers', 'adversarial-pass', 'live-check']);
function sinComprobar(reg, { repo, staged }) {
  const pasos = (reg.copia && reg.copia.steps) || {};
  if (reg.historia || !wmc().esDelArreglo(reg) || !DE_LA_MAQUINA.some((p) => pasos[p] && pasos[p].on === true)) return null;
  const carpeta = `${CARPETA}/historias/`;
  try {
    // un registro de antes no dice de qué historia es: lo dice la constancia que dejó su ejecución
    const rutas = git(repo, staged ? ['ls-files', '-z', '--', carpeta] : ['ls-tree', '-r', '-z', '--name-only', 'HEAD', '--', carpeta]).split('\0').filter((f) => f.endsWith('.json'));
    const suyos = rutas.map((f) => (objeto(git(repo, ['show', `${staged ? '' : 'HEAD'}:${f}`])) || {}).registro);
    if (suyos.some((x) => x && x.en === reg.en && x.huella_modo === reg.huella_modo)) return null;
  } catch (_) { /* sin poder mirar, se dice igual: no afloja nada */ }
  return 'Los pasos de este modo no se comprueban acá: lo que falta lo dice el texto del pedido';
}

/**
 * ¿El modo deja de pedir el hallazgo `h` de una historia? Lo tienen que dejar los vigentes del pedido y también el modo con que
 * corrió esa historia: el de un arreglo posterior de la misma rama no se lo baja. `{ perdona, nota }`: `nota`, por qué no lo
 * pide, o con qué modo se juzgó si los vigentes solos no lo pedían. Sin constancia de la historia, sólo los vigentes, salvo en
 * lo que la necesita (`conConstancia`): ahí tiene que valer, porque sin ella el portón lo pediría.
 */
function juzgar(h, vigentesDelPedido, { repo, base, staged, aceptados }) {
  if (!perdona(h.regla, vigentesDelPedido)) return { perdona: false, nota: null };
  let suyos;
  try { suyos = modosDeLaHistoria(h, { repo, base, staged, aceptados }); } catch (e) { return { perdona: false, nota: `No pude leer con qué modo corrió la historia (${seguro(e.message)}): se pide todo.` }; }
  const p = PERDONES.find((x) => x.reglas.includes(h.regla));
  // y los que se eligieron para ella, aunque falte su constancia
  const elegidos = vigentes(aceptados.filter((a) => a.historia != null && mismaHistoria(a.historia, h.story)));
  const pide = [...suyos, ...elegidos].find((m) => !perdona(h.regla, [m]));
  if (!pide && p.conConstancia && !(suyos.length && suyos.every((m) => m.vale))) return { perdona: false, nota: `No está la constancia del modo con que corrió la historia (${CARPETA}/historias/), o no es de un modo elegido en este pedido: sin ella no se sabe si traía revisores. Si corrió con un modo que no los trae, commiteá esa constancia.` };
  if (!pide) return { perdona: true, nota: p.dice || null };
  if (pide.ilegible) return { perdona: false, nota: seguro(`No pude leer la constancia ${pide.ilegible}: se pide todo.`) };
  // sólo los que un modo nombra: «Hallazgos» va siempre con «Revisores»
  const sumados = wm().MODE_STEPS.filter((s) => Array.isArray(pide.sumados) && pide.sumados.includes(s.id)).map((s) => s.name).join(', ');
  return { perdona: false, nota: seguro(`La historia va con «${pide.nombre}»${sumados && `, y se le sumó ${sumados}`}: se le pide lo de ese modo, no lo del último de la rama.`) };
}

const ARREGLO = 'Cómo se elige: desde una sesión de Claude Code parada en la rama del pedido, `node <arnés>/scripts/lib/work-mode-choice.js choose --repo <repo> --base origin/<destino>`; desde Codex, en tu terminal, `harness.js sign work-mode`. El archivo que queda en `.tycon/work-mode-choices/` se commitea y se empuja a la rama del pedido.';

/**
 * Cómo volver a poner `ruta` como está en la rama compartida del remoto que la tiene. El comando va sólo si se sabe cuál es, y
 * con un nombre simple: uno raro lo elige quien abrió el pedido, y ninguna comilla lo cubre igual en bash, PowerShell y cmd.
 */
function reponer(repo, ruta) {
  const rama = COMPARTIDAS_REMOTAS.find((r) => r !== 'origin/HEAD' && spawnGit(String(repo), ['cat-file', '-e', `${r}:${ruta}`], { timeout: 'none' }).status === 0);
  if (!rama) return 'traelo de la rama destino del pedido';
  return /^[\w./-]+$/.test(ruta) ? `corré \`git checkout ${rama} -- ${ruta}\`` : `traelo de \`${rama}\` (su nombre tiene caracteres que no van en un comando para copiar)`;
}
/**
 * Lo que está mal en lo que el pedido les hace a los registros que la base ya tiene: uno por cada uno que cambia o borra, o
 * que no se pudieron leer, con el comando para seguir. `p`: lo que dio `registrosDelPedido`. Lo miran el portón entero y la
 * pasada de las constancias, que corre en todo pedido.
 */
function registrosTocados(repo, p) {
  const h = (regla, archivo, mensaje) => ({ archivo: seguro(archivo), regla, mensaje: seguro(mensaje) });
  // en la terminal de una persona: en una sesión, el freno de escrituras no deja tocar esa carpeta
  const seguir = (ruta) => `en tu terminal, parado en la rama del pedido, ${reponer(repo, ruta)} y hacé commit y push`;
  return [
    ...(p.error ? [h('modo-sin-registro', '(modo de trabajo)', `no pude leer los registros del modo: ${p.error}. ${ARREGLO}`)] : []),
    ...p.cambiados.map((ruta) => h('modo-registro-cambiado', ruta, p.borrados.includes(ruta)
      ? `el pedido borra \`${ruta}\`, que ya estaba en la base. Un registro del modo no se borra, tampoco al revertir un pedido: dice con qué modo se hizo ese trabajo. Para seguir, volvé a ponerlo: ${seguir(ruta)}.`
      : `el pedido cambia \`${ruta}\`, que ya estaba en la base. Un registro del modo se suma, nunca se reescribe. Para seguir, devolvelo como estaba: ${seguir(ruta)}. Para cambiar de modo se elige de nuevo y queda otro archivo.`)),
  ];
}

/**
 * Lo que el portón muestra y decide del modo. `fase` ya resuelta (no `apagado`). `prBody`: la ruta del texto del pedido,
 * o null. `{ modo, hallazgos, vigentes }`: `modo` va al `--json`; `hallazgos` son avisos en `aviso` y frenan en `freno`;
 * `vigentes` y `aceptados`, los registros completos para `juzgar`. `deAfuera`: el pedido viene de otra copia del repo (un fork). No se le
 * pide modo, y uno suyo no perdona nada, porque se escribió en la máquina de otra persona: van los controles de siempre.
 */
function revisarModo({ repo, base, staged, fase, prBody = null, deAfuera = false, aprobacionesDeLaBase = new Set(), sinHistorial = null }) {
  const hallazgos = [];
  // todo lo que se imprime pasa por `seguro`: el nombre del archivo y los campos del registro los escribe quien abre el pedido
  const decir = (regla, archivo, mensaje) => hallazgos.push({ archivo: seguro(archivo), regla, mensaje: seguro(mensaje) });
  const p = registrosDelPedido({ repo, base, staged });
  hallazgos.push(...registrosTocados(repo, p));
  // por aprobación, las huellas de los registros del pedido: una misma aprobación en dos elecciones no vale
  const delPedido = new Map();
  for (const a of p.agregados) {
    const c = (objeto(a.texto) || {}).cuadro;
    if (c && typeof c.aprobacion === 'string') delPedido.set(c.aprobacion, [...(delPedido.get(c.aprobacion) || []), c.huella]);
  }
  const aceptados = [];
  const rechazados = [];
  // lo que le faltaba a una copia y lo que trae y no se conoce: va al lado de lo que el modo no tuvo, que sale de ahí
  const deOtraVersion = new Map();
  // una casilla que todavía no decide nada no se nombra: que falte no cambia lo que el modo tuvo
  const soloDato = wm().MODE_CHECKS.filter((c) => c.onlyData).map((c) => `steps.${c.step}.checks.${c.id}`);
  for (const a of p.agregados) {
    const notas = [];
    const v = verificarRegistro({ texto: a.texto, aprobacionesDeLaBase, delPedido, log: (x) => {
      const rutas = x.rutas.filter((r) => !soloDato.includes(r));
      if (rutas.length) notas.push(`${x.name === 'mode-copy-completed' ? 'completé' : 'no conozco'} ${rutas.join(', ')}`);
    } });
    if (v.ok) {
      aceptados.push(v.registro);
      if (notas.length) deOtraVersion.set(v.registro, ` (lo escribió otra versión del arnés: ${notas.join('; ')})`);
    } else {
      rechazados.push({ archivo: seguro(a.ruta), motivo: seguro(v.motivo) });
      decir('modo-registro-rechazado', a.ruta, `\`${a.ruta}\`: el registro del modo no vale (${v.motivo}). Lo escribe el arnés con el click de la persona: uno escrito a mano o cambiado no vale. ${ARREGLO}`);
    }
  }
  if (sinHistorial && aceptados.some((r) => r.cuadro)) decir('modo-registro-rechazado', CARPETA, `no se pudo ver si la aprobación de un registro ya se usó: ${sinHistorial}`);
  const vig = vigentes(aceptados);
  const renglones = vig.map((r) => wmc().renglonDe(r));
  let linea = 'no-comparada';
  if (prBody) {
    let cuerpo = null;
    try { cuerpo = fs.readFileSync(prBody, 'utf8'); } catch (_) { cuerpo = null; }
    if (cuerpo !== null) {
      const c = compararLinea(cuerpo, renglones, wmc().anterioresDe(aceptados).map((x) => ({ linea: wmc().renglonDe(x.registro), vigente: wmc().renglonDe(x.vigente) })),
        { sinRegistro: !p.error && !p.agregados.length });
      linea = c.estado;
      for (const d of c.distintas) decir('modo-linea-distinta', '(texto del pedido)', `el texto del pedido dice «${d.linea}» y el registro dice «${d.esperado || 'sin registro'}». Corregí el renglón con el que da \`node <arnés>/scripts/lib/work-mode-choice.js pr-line --repo <repo>\`.`);
    }
  }
  const modo = {
    fase,
    vigentes: vig.map((r) => ({ nombre: seguro(r.nombre), modo: seguro(r.modo), tanda: r.tanda == null ? null : seguro(r.tanda), como: r.como })),
    rechazados,
    cambiados: p.cambiados,
    ...(!vig.length && !p.error && !rechazados.length && !p.cambiados.length ? { sinModo: 'Sin modo elegido: se le piden los mismos controles que siempre' } : {}),
    ...(deAfuera ? { deAfuera: `Vino de afuera, ${vig.length ? 'y su modo de trabajo no cuenta' : 'sin modo de trabajo'}: se le piden los mismos controles que siempre` } : {}),
    faltantes: hallazgos.map((h) => `${h.regla}: ${h.archivo}`),
    // para mostrar: la comparación con el texto del pedido usó los renglones tal cual
    renglones: renglones.map(seguro),
    noTuvo: vig.map((r) => seguro(noTuvo(r) + (deOtraVersion.get(r) || ''))),
    sinComprobar: vig.map((r) => sinComprobar(r, { repo, staged })),
    linea,
    verificacion: VERIFICACION,
  };
  return { modo, hallazgos, aceptados, vigentes: deAfuera ? [] : vig };
}

/** El renglón del modo y lo que no tuvo, en markdown, para el resumen de la compilación. */
function resumen(modo, hallazgos = []) {
  // el resumen se lee como markdown: el texto del registro sale literal, sin enlaces, imágenes ni etiquetas
  const md = (t) => seguro(t).replace(/[\\`*_[\]<>|!]/g, '\\$&');
  const out = ['### Modo de trabajo', ''];
  if (modo.deAfuera) out.push(`${modo.deAfuera}.`);
  else if (!modo.renglones.length) out.push(`${modo.sinModo || 'Sin registro del modo aceptado'}.`);
  modo.renglones.forEach((r, i) => { out.push(`- ${md(r)}`); out.push(`  - ${md(modo.noTuvo[i])}`); if ((modo.sinComprobar || [])[i]) out.push(`  - ${md(modo.sinComprobar[i])}`); });
  if (modo.linea === 'no-comparada') out.push('', `_${SIN_CUERPO}._`);
  if (hallazgos.length) { out.push('', modo.fase === 'freno' ? '**Lo que frena:**' : '**Avisos (desde la fecha de salida, frenan):**'); for (const h of hallazgos) out.push(`- \`${h.regla}\` · ${md(h.archivo)}`); }
  out.push('', `Nivel: ${VERIFICACION} (la CI no ve el registro de aprobaciones de la máquina).`);
  return `${out.join('\n')}\n`;
}

module.exports = {
  FASES, VERIFICACION, CARPETA, ES_REGISTRO, SIN_CUERPO, PERDONES,
  faseDe, faseDelPorton, baseDelCommit, registrosDelPedido, registrosTocados, verificarRegistro, vigentes, noTuvo, compararLinea, perdona, juzgar, revisarModo, resumen, seguro,
};
