'use strict';
/**
 * work-mode-gate.js — el modo de trabajo de cada pedido, visto por el portón de CI (scripts/ci/tycon-ci-gate.js).
 *
 * Qué hace. Lee los registros del modo que el pedido agrega en `.tycon/work-mode-choices/` (los escribe
 * work-mode-choice.js con el click de la persona), los verifica sin la máquina que los escribió, muestra el modo con lo
 * que no tuvo, compara la línea «Modo de trabajo» del texto del pedido y dice qué controles deja de pedir el modo.
 *
 * Las tres fases, por una fecha. `MODE_GATE_FROM` en null: apagado, el portón no lee la carpeta y da lo mismo que antes.
 * Con una fecha: antes de ese día avisa lo que falta y no perdona nada; desde ese día frena lo que falta y deja de pedir
 * lo que el modo no tiene. La fecha la pone un commit con su constancia de cambio de control; ninguna variable ni
 * opción de la línea de comandos la cambia. Las pruebas la fijan dentro del proceso con `module.exports.MODE_GATE_FROM`,
 * o pasan la fase a `revisar({ modeGate })`.
 *
 * Qué vale en la CI («ejecución registrada»). La CI no ve el registro de aprobaciones de la máquina: se fija que el
 * archivo tenga las claves del registro, que la copia del modo sea un modo válido y la de su huella, y que el cuadro
 * tenga sus cinco campos, la firma `work-mode`, una vía de persona, la huella del archivo y una aprobación que no se usó
 * en la base ni en otro registro del pedido. Un registro sin persona va sin cuadro y con el modo predeterminado.
 *
 * Lo que el modo perdona, sólo en freno y sólo si todos los modos vigentes lo tienen apagado: la evidencia de cierre
 * (sin «Probar en vivo»), el registro de autoría (sin revisores ni revisión a fondo) y el registro de aprobaciones (sin
 * plan). Perdona que FALTE; lo que está y es malo frena en todo modo. Un registro sin persona no perdona nada: sin cuadro,
 * nadie eligió ese modo.
 *
 * Límite: el registro no se ata a la rama ni al repo del pedido (`copy-to` lo copia tal cual a los otros repos de la
 * ejecución), así que un click real de otro pedido pegado en éste vale si su aprobación no está en la base de este repo.
 *
 *   faseDe({ from, hoy })                         'apagado' | 'aviso' | 'freno'
 *   registrosDelPedido({ repo, base, staged })    los registros que el pedido agrega y los de la base que cambia
 *   verificarRegistro({ texto, ruta, aprobacionesDeLaBase, delPedido })   { ok, motivo?, registro? }
 *   noTuvo(registro) · compararLinea(cuerpo, esperados) · perdona(regla, vigentes)
 *   revisarModo({ repo, base, staged, fase, prBody, aprobacionesDeLaBase })   lo que el portón muestra y decide
 *   resumen(modo, hallazgos)                      el markdown para el resumen de la compilación
 */
const fs = require('fs');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

// apagado hasta la salida de los modos: lo cambia un commit, nunca una variable
const MODE_GATE_FROM = null;
const FASES = Object.freeze(['apagado', 'aviso', 'freno']);
const VERIFICACION = 'ejecución registrada';
const CARPETA = '.tycon/work-mode-choices';
const ES_REGISTRO = /^\.tycon\/work-mode-choices\/[^/]+\.json$/i;
const SIN_CUERPO = 'el texto del pedido no llegó al portón: la línea no se comparó';
const ARBOL_VACIO = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';


// El formato del registro del modo y su renglón en el pedido: lo escribe work-mode-choice.js y lo lee este portón. Vive
// acá para que el portón, que corre en la CI, no cargue el archivo que escribe el registro.
const VERSION = 1;
const FIRMA = 'work-mode';
const CLAVES = Object.freeze(['version', 'cambio', 'tanda', 'modo', 'nombre', 'como', 'eligio', 'propuso', 'nota', 'sin_persona_por', 'copia', 'huella_modo', 'sesion', 'en', 'cuadro']);
const COMOS = Object.freeze(['click', 'terminal', 'propuesta', 'sin-persona']);
const CAUSAS = Object.freeze(['owner-away', 'proceso']);
const dos = (n) => String(n).padStart(2, '0');
// en UTC: la máquina que arma el pedido y la CI que lo compara pueden estar en zonas distintas
const fecha = (iso) => { const d = new Date(iso); return `${d.getUTCFullYear()}-${dos(d.getUTCMonth() + 1)}-${dos(d.getUTCDate())} ${dos(d.getUTCHours())}:${dos(d.getUTCMinutes())} UTC`; };
function quien(r) {
  if (r.como === 'propuesta') return `propuso la coordinadora, aprobó ${r.eligio || 'la persona'}`;
  if (r.como === 'sin-persona') return `predeterminado, sin persona presente (${r.sin_persona_por})`;
  return `eligió ${r.eligio || 'la persona'} (${r.como === 'terminal' ? 'terminal' : 'click'})`;
}
/** El renglón de un registro: el mismo texto en el pedido (work-mode-choice.js `prLine`) y en este portón. */
const renglonDe = (r) => `Modo de trabajo${r.tanda == null ? '' : `, tanda ${r.tanda}`}: ${r.nombre}${r.copia && r.copia.priority === true ? ' (con prioridad)' : ''} · ${quien(r)} · ${fecha(r.en)}`;
/** El vigente de cada tanda (el de `en` más reciente), ordenado por tanda. */
function vigentesDe(aceptados) {
  const porTanda = new Map();
  for (const r of [...aceptados].sort((a, b) => Date.parse(a.en) - Date.parse(b.en))) porTanda.set(r.tanda, r);
  return [...porTanda.keys()].sort((a, b) => String(a).localeCompare(String(b))).map((t) => porTanda.get(t));
}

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

/** La fase del portón para el día `hoy` (AAAA-MM-DD, UTC). Una fecha que no se lee frena: nunca apaga en silencio. */
function faseDe({ from = module.exports.MODE_GATE_FROM, hoy } = {}) {
  if (from == null) return 'apagado';
  const dia = hoy || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(from))) return 'freno';
  return dia < from ? 'aviso' : 'freno';
}
/** La fase con que corre el portón: la de la opción de las pruebas, o la de la fecha. */
const faseDelPorton = ({ modeGate, hoy } = {}) => (FASES.includes(modeGate) ? modeGate : faseDe({ hoy }));

function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, '-c', 'core.quotepath=false', ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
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
  const esAncestro = (a, b) => spawnSync('git', ['-C', repo, 'merge-base', '--is-ancestor', a, b], { windowsHide: true }).status === 0;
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

/**
 * Los registros del pedido: los archivos de la carpeta que agrega respecto del ancestro común con `base` (con `staged`,
 * los del índice que no están en `HEAD`), y los de la base que cambia o borra. `{ agregados: [{ ruta, texto }],
 * cambiados: [ruta], error }`.
 */
function registrosDelPedido({ repo, base, staged }) {
  const out = { agregados: [], cambiados: [], error: null };
  try {
    let args;
    let leer;
    let padres = [];
    if (staged) {
      // antes del commit, lo de antes es donde la rama salió de su rama compartida: un registro que la rama ya commiteó
      // sigue siendo del pedido, y el commit siguiente (la historia, una guía) no tiene que traer otro
      const viejo = baseDelCommit(repo) || ARBOL_VACIO;
      padres = otrosPadres(repo);
      args = ['diff', '--cached', '--name-status', '--no-renames', '-z', viejo];
      leer = (ruta) => git(repo, ['show', `:${ruta}`]);
    } else {
      if (!esCommit(repo, base)) { out.error = `\`${String(base).slice(0, 80)}\` no es un commit de este repo`; return out; }
      let viejo;
      try { viejo = git(repo, ['merge-base', base, 'HEAD']).trim() || base; } catch (_) { viejo = base; }
      args = ['diff', '--name-status', '--no-renames', '-z', viejo, 'HEAD'];
      leer = (ruta) => git(repo, ['show', `HEAD:${ruta}`]);
    }
    const partes = git(repo, [...args, '--', `:(icase)${CARPETA}/`]).split('\0');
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
    }
  } catch (e) { out.error = `git no listó los registros del pedido (${e.message})`; }
  return out;
}

/** La copia del modo como la valida work-modes.js: sin `source`, que readModes le agrega a cada modo. */
const sinFuente = (copia) => { const resto = { ...(copia || {}) }; delete resto.source; return resto; };

/**
 * ¿Vale este registro en la CI? Sin la máquina: claves, copia, huella, cuadro y aprobación sin repetir.
 * `aprobacionesDeLaBase`: las del historial de la base; `delPedido`: por aprobación, las huellas de los registros del pedido.
 */
function verificarRegistro({ texto, aprobacionesDeLaBase = new Set(), delPedido = new Map() } = {}) {
  const reg = objeto(texto);
  const no = (motivo) => ({ ok: false, motivo });
  if (!reg) return no('no es un objeto JSON');
  const sinPersona = reg.como === 'sin-persona';
  const esperadas = sinPersona ? CLAVES.filter((k) => k !== 'cuadro') : CLAVES;
  const de = Object.keys(reg).filter((k) => !esperadas.includes(k));
  const faltan = esperadas.filter((k) => !(k in reg));
  if (de.length || faltan.length) return no(`las claves no son las del registro (${[...de.map((k) => `de más: ${k}`), ...faltan.map((k) => `falta: ${k}`)].join(', ')})`);
  if (reg.version !== VERSION || !COMOS.includes(reg.como)) return no('la versión o el «como» no son los de un registro');
  // la fecha decide cuál es el vigente de cada tanda: una que no se lee lo dejaría al azar
  if (typeof reg.en !== 'string' || !Number.isFinite(Date.parse(reg.en))) return no('la fecha del registro (`en`) no se lee');
  if (!reg.copia || typeof reg.copia !== 'object' || Array.isArray(reg.copia)) return no('no trae la copia del modo');
  if (reg.huella_modo !== sha(sra().canonico(reg.copia))) return no('la huella del modo no es la de su copia');
  if (reg.copia.id !== reg.modo || reg.copia.name !== reg.nombre) return no('la copia no es la del modo registrado');
  const problemas = wm().validateMode(sinFuente(reg.copia));
  if (problemas.length) return no(`la copia no es un modo válido (${problemas[0]})`);
  if (sinPersona) {
    if (reg.copia.default !== true) return no('sin persona con un modo que no era el predeterminado');
    if (reg.eligio !== null) return no('sin persona con alguien que eligió');
    if (!CAUSAS.includes(reg.sin_persona_por)) return no('sin persona sin una causa conocida');
    return { ok: true, registro: reg };
  }
  const c = reg.cuadro;
  if (!c || typeof c !== 'object') return no('no trae el cuadro de la persona');
  const incompletos = ['aprobacion', 'firma', 'via', 'aprobada_en', 'huella'].filter((k) => typeof c[k] !== 'string' || !c[k]);
  if (incompletos.length) return no(`el cuadro está incompleto (falta ${incompletos.join(', ')})`);
  if (!esHex64(c.aprobacion) || !esHex64(c.huella)) return no('el cuadro no tiene la forma de un registro');
  if (!Number.isFinite(Date.parse(c.aprobada_en))) return no('la fecha de la aprobación del cuadro no se lee');
  if (c.firma !== FIRMA) return no(`el cuadro no es de «${FIRMA}»`);
  if (!sra().VIAS.includes(c.via)) return no(`«${String(c.via).slice(0, 40)}» no es una vía de una persona`);
  if (c.huella !== sra().huella(reg)) return no('la huella del cuadro no es la de este archivo');
  if (aprobacionesDeLaBase.has(c.aprobacion)) return no('esa aprobación ya se usó en el historial de la base');
  if ((delPedido.get(c.aprobacion) || []).some((h) => h !== c.huella)) return no('la misma aprobación aparece en otro registro del pedido con otra elección');
  return { ok: true, registro: reg };
}

/** El vigente de cada tanda (el de `en` más reciente), en el orden del renglón del pedido. */
const vigentes = (aceptados) => vigentesDe(aceptados);

/** Lo que el modo no tuvo: sus pasos apagados y las casillas que «Funcionalidad nueva» prende y él apaga. */
function noTuvo(reg) {
  const { MODE_STEPS, MODE_CHECKS, FACTORY_MODES, DEFAULT_ID } = wm();
  const pasos = (reg.copia && reg.copia.steps) || {};
  const completo = FACTORY_MODES.find((m) => m.id === DEFAULT_ID);
  const fuera = MODE_STEPS.filter((s) => !(pasos[s.id] && pasos[s.id].on === true)).map((s) => s.name);
  const casillas = MODE_CHECKS.filter((c) => completo.steps[c.step].checks[c.id] === true && pasos[c.step] && pasos[c.step].on === true
    && !(pasos[c.step].checks && pasos[c.step].checks[c.id] === true)).map((c) => c.name);
  const todo = [...fuera, ...casillas];
  return `No tuvo: ${todo.length ? todo.join(', ') : 'nada'}`;
}

/**
 * Los renglones «Modo de trabajo…» del texto del pedido contra los del registro (sin espacios al principio ni al
 * final). `{ estado: 'igual' | 'distinta' | 'sin-linea', distintas: [{ linea, esperado }] }`.
 */
function compararLinea(cuerpo, esperados) {
  const validos = new Set(esperados.map((e) => e.trim()));
  const lineas = String(cuerpo || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => /^Modo de trabajo/.test(l));
  if (!lineas.length) return { estado: 'sin-linea', distintas: [] };
  const distintas = lineas.filter((l) => !validos.has(l)).map((linea) => ({ linea, esperado: esperados.join(' / ') }));
  return { estado: distintas.length ? 'distinta' : 'igual', distintas };
}

// lo que el modo deja de pedir: la regla de la falta y los pasos que tienen que estar apagados en todos los vigentes
const PERDONES = Object.freeze([
  { reglas: ['sin-evidencia-de-cierre', 'evidencia-no-comparada', 'evidencia-vieja'], apagados: ['live-check'] },
  { reglas: ['sin-registro-de-autoria'], apagados: ['reviewers', 'adversarial-pass'] },
  { reglas: ['sin-registro-de-aprobaciones', 'sin-aprobacion-del-plan'], apagados: ['plan'] },
]);
/**
 * ¿Los modos vigentes dejan de pedir lo que falta en `regla`? Sin ningún vigente aceptado, nunca. Un registro sin persona
 * tampoco perdona: no lleva cuadro, así que nadie eligió ese modo (y el predeterminado no apaga pasos).
 */
function perdona(regla, vigentesDelPedido) {
  const p = PERDONES.find((x) => x.reglas.includes(regla));
  if (!p || !vigentesDelPedido || !vigentesDelPedido.length) return false;
  if (vigentesDelPedido.some((v) => v.como === 'sin-persona')) return false;
  return vigentesDelPedido.every((v) => p.apagados.every((paso) => v.copia && v.copia.steps && v.copia.steps[paso] && v.copia.steps[paso].on === false));
}

const ARREGLO = 'Cómo se elige: desde una sesión de Claude Code parada en la rama del pedido, `node <arnés>/scripts/lib/work-mode-choice.js choose --repo <repo> --base origin/<destino>`; desde Codex, en tu terminal, `harness.js sign work-mode`. El archivo que queda en `.tycon/work-mode-choices/` se commitea y se empuja a la rama del pedido.';

/**
 * Lo que el portón muestra y decide del modo. `fase` ya resuelta (no `apagado`). `prBody`: la ruta del texto del pedido,
 * o null. `{ modo, hallazgos, vigentes }`: `modo` va al `--json`; `hallazgos` son avisos en `aviso` y frenan en `freno`;
 * `vigentes`, los registros completos para `perdona`.
 */
function revisarModo({ repo, base, staged, fase, prBody = null, aprobacionesDeLaBase = new Set(), sinHistorial = null }) {
  const hallazgos = [];
  // todo lo que se imprime pasa por `seguro`: el nombre del archivo y los campos del registro los escribe quien abre el pedido
  const decir = (regla, archivo, mensaje) => hallazgos.push({ archivo: seguro(archivo), regla, mensaje: seguro(mensaje) });
  const p = registrosDelPedido({ repo, base, staged });
  if (p.error) decir('modo-sin-registro', '(modo de trabajo)', `no pude leer los registros del modo: ${p.error}. ${ARREGLO}`);
  for (const ruta of p.cambiados) decir('modo-registro-cambiado', ruta, `\`${ruta}\` ya estaba en la base y el pedido lo cambia o lo borra: un registro del modo se suma, nunca se reescribe. Devolvelo como estaba; para cambiar de modo se elige de nuevo y queda otro archivo.`);
  // por aprobación, las huellas de los registros del pedido: una misma aprobación en dos elecciones no vale
  const delPedido = new Map();
  for (const a of p.agregados) {
    const c = (objeto(a.texto) || {}).cuadro;
    if (c && typeof c.aprobacion === 'string') delPedido.set(c.aprobacion, [...(delPedido.get(c.aprobacion) || []), c.huella]);
  }
  const aceptados = [];
  const rechazados = [];
  for (const a of p.agregados) {
    const v = verificarRegistro({ texto: a.texto, aprobacionesDeLaBase, delPedido });
    if (v.ok) aceptados.push(v.registro);
    else {
      rechazados.push({ archivo: seguro(a.ruta), motivo: seguro(v.motivo) });
      decir('modo-registro-rechazado', a.ruta, `\`${a.ruta}\`: el registro del modo no vale (${v.motivo}). Lo escribe el arnés con el click de la persona: uno escrito a mano o cambiado no vale. ${ARREGLO}`);
    }
  }
  if (sinHistorial && aceptados.some((r) => r.cuadro)) decir('modo-registro-rechazado', CARPETA, `no se pudo ver si la aprobación de un registro ya se usó: ${sinHistorial}`);
  const vig = vigentes(aceptados);
  if (!vig.length && !p.error) decir('modo-sin-registro', '(modo de trabajo)', `el pedido no trae ningún registro del modo de trabajo aceptado: nadie eligió con qué modo se hizo. ${ARREGLO}`);
  const renglones = vig.map((r) => renglonDe(r));
  let linea = 'no-comparada';
  if (prBody) {
    let cuerpo = null;
    try { cuerpo = fs.readFileSync(prBody, 'utf8'); } catch (_) { cuerpo = null; }
    if (cuerpo !== null) {
      const c = compararLinea(cuerpo, renglones);
      linea = c.estado;
      for (const d of c.distintas) decir('modo-linea-distinta', '(texto del pedido)', `el texto del pedido dice «${d.linea}» y el registro dice «${d.esperado || 'sin registro'}». Corregí el renglón con el que da \`node <arnés>/scripts/lib/work-mode-choice.js pr-line --repo <repo>\`.`);
    }
  }
  const modo = {
    fase,
    vigentes: vig.map((r) => ({ nombre: seguro(r.nombre), modo: seguro(r.modo), tanda: r.tanda == null ? null : seguro(r.tanda), como: r.como })),
    rechazados,
    cambiados: p.cambiados,
    faltantes: hallazgos.map((h) => `${h.regla}: ${h.archivo}`),
    // para mostrar: la comparación con el texto del pedido usó los renglones tal cual
    renglones: renglones.map(seguro),
    noTuvo: vig.map((r) => seguro(noTuvo(r))),
    linea,
    verificacion: VERIFICACION,
  };
  return { modo, hallazgos, vigentes: vig };
}

/** El renglón del modo y lo que no tuvo, en markdown, para el resumen de la compilación. */
function resumen(modo, hallazgos = []) {
  // el resumen se lee como markdown: el texto del registro sale literal, sin enlaces, imágenes ni etiquetas
  const md = (t) => seguro(t).replace(/[\\`*_[\]<>|!]/g, '\\$&');
  const out = ['### Modo de trabajo', ''];
  if (!modo.renglones.length) out.push('Sin registro del modo aceptado.');
  modo.renglones.forEach((r, i) => { out.push(`- ${md(r)}`); out.push(`  - ${md(modo.noTuvo[i])}`); });
  if (modo.linea === 'no-comparada') out.push('', `_${SIN_CUERPO}._`);
  if (hallazgos.length) { out.push('', modo.fase === 'freno' ? '**Lo que frena:**' : '**Avisos (desde la fecha de salida, frenan):**'); for (const h of hallazgos) out.push(`- \`${h.regla}\` · ${md(h.archivo)}`); }
  out.push('', `Nivel: ${VERIFICACION} (la CI no ve el registro de aprobaciones de la máquina).`);
  return `${out.join('\n')}\n`;
}

module.exports = {
  VERSION, FIRMA, CLAVES, COMOS, CAUSAS, renglonDe, vigentesDe,
  MODE_GATE_FROM, FASES, VERIFICACION, CARPETA, ES_REGISTRO, SIN_CUERPO, PERDONES,
  faseDe, faseDelPorton, baseDelCommit, registrosDelPedido, verificarRegistro, vigentes, noTuvo, compararLinea, perdona, revisarModo, resumen, seguro,
};
