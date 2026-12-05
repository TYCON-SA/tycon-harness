'use strict';
/**
 * approvals — el registro de aprobaciones de una corrida: qué se aprobó, cuándo, sobre qué commit, y si lo aprobó una
 * persona con nombre (manual) o un agente o una regla (automática).
 *
 * Una línea JSON por aprobación en `<carpeta de la corrida>/approvals.jsonl`:
 *   { que, cuando, commit, tipo: 'manual' | 'automatica', quien, via, delegacion?, cita?, cita_cuando? }
 * `cita` y `cita_cuando`: las palabras de la persona tal como están en la conversación, y la hora de ese
 * mensaje, cuando la aprobación salió de un ok escrito en el chat.
 *
 * La regla del tipo, la que el portón de CI vuelve a mirar:
 *   - manual exige una persona con nombre (su correo o su usuario);
 *   - un agente, una regla o una delegación de una persona a un agente es siempre automática: la aprobación de un
 *     agente nunca cuenta como la de una persona, aunque actúe por delegación;
 *   - sin tipo o sin quién, automática con quien «sin nombrar».
 *
 * Quien escribe (marker.js) normaliza: un agente anotado como manual se guarda automático. Quien lee (el portón)
 * valida: una línea escrita a mano con un agente como manual frena el merge.
 */

const fs = require('fs');
const path = require('path');

const FILE = 'approvals.jsonl';
// El plan que se escribe al armarlo (borrador, nunca viaja) y la copia que se deja al aprobarlo, que sí viaja: así un plan
// sin aprobar no entra a git ni con `git add -A` (el bloque canónico del .gitignore nombra sólo la copia).
const PLAN_BORRADOR = 'step-02-bmad-plan.md';
const PLAN_APROBADO = 'step-02-plan-aprobado.md';
const SIN_NOMBRAR = 'sin nombrar';
const TIPOS = new Set(['manual', 'automatica']);

// Un «quién» que nombra a un agente, un modelo o una regla. Una persona se nombra con su correo o su usuario. Ante la
// duda la línea queda automática (decisión de la story: la opción más segura). Por eso un usuario que se llama como un
// rol de agente («coordinadora», «claude») queda automático; un correo de persona no (salvo los `noreply`).
const ES_AGENTE = [
  /^(agente|agent|regla|subagente|bot)\b/i,
  /\b(claude|opus|sonnet|haiku|fable|codex|gpt|gemini|llm|coordinadora|coordinador|subagente|agente)\b/i,
  /(^|[-_.\s])bot$/i,
  /^tycon-/i,
  /-(reviewer|checker|hunter|auditor|advisor|validator|capturer|analyzer|tracker|agent)$/i,
];
// Los agentes que trae Claude Code y no viven en una carpeta `agents/`.
const AGENTES_DE_FABRICA = ['general-purpose', 'explore', 'plan', 'statusline-setup', 'claude-code-guide'];
// un bot se nombra «bot» como palabra (`ci-bot@`, `bot@`, `release.bot@`), no por terminar en esas letras (`talbot@`)
const NOREPLY = /^(no-?reply|noreply\+?[^@]*|(?:[^@]*[-_.+])?bot)@/i;
const CORREO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

let conocidos = null;
// Los nombres de los agentes del arnés: `agents/*.md` y `packs/*/agents/*.md` del mismo checkout. Así un revisor nuevo
// no necesita entrar a una lista escrita a mano para no pasar por persona.
function agentesConocidos() {
  if (conocidos) return conocidos;
  conocidos = new Set(AGENTES_DE_FABRICA);
  const raiz = path.join(__dirname, '..', '..', '..', '..');
  const carpetas = [path.join(raiz, 'agents')];
  // Una carpeta ausente es normal (un checkout sin paquetes). Cualquier otro error achica la lista y deja pasar a un
  // agente conocido sólo por su nombre: se dice, una vez (los patrones de arriba siguen valiendo).
  const avisar = (donde, e) => { process.stderr.write(`⚠️  approvals: no pude leer ${donde} (${e.code || e.message}): la lista de agentes conocidos queda incompleta.\n`); };
  // Sólo las carpetas: un archivo suelto de packs/ (su README) no es un paquete.
  try { for (const p of fs.readdirSync(path.join(raiz, 'packs'), { withFileTypes: true })) if (p.isDirectory()) carpetas.push(path.join(raiz, 'packs', p.name, 'agents')); } catch (e) { if (e.code !== 'ENOENT') avisar('packs/', e); }
  for (const c of carpetas) {
    try { for (const f of fs.readdirSync(c)) if (f.endsWith('.md')) conocidos.add(f.slice(0, -3).toLowerCase()); } catch (e) { if (e.code !== 'ENOENT') avisar(path.relative(raiz, c) || c, e); }
  }
  return conocidos;
}

function texto(v) { return typeof v === 'string' ? v.trim() : ''; }

function esAgente(quien) {
  const q = texto(quien);
  if (!q) return false;
  if (CORREO.test(q)) return NOREPLY.test(q);
  if (agentesConocidos().has(q.toLowerCase())) return true;
  return ES_AGENTE.some((re) => re.test(q));
}

/** Las líneas de una firma por terminal (`marker.js runtime-waiver`): manual, una por AC, a nombre de quien firmó. */
function lineasDeFirmaPorTerminal(acs, firmante) {
  return (acs || []).map((n) => ({ que: `AC ${n} imposible de verificar en vivo`, via: 'runtime-waiver (terminal)', tipo: 'manual', quien: firmante }));
}

// Las vías de una firma que dio la persona misma: su click en el cuadro, su «aprobado» escrito, o «firmo» en su terminal.
const VIAS_DE_LA_PERSONA = new Set(['click', 'mensaje', 'terminal']);

/**
 * La aprobación que dio la persona misma, por la vía de su firma (scripts/lib/owner-window.js `exigir`): manual, a nombre
 * del usuario de la máquina. Un nombre escrito en el comando no cuenta, porque el comando no lo vio. Cualquier otra vía
 * (la ventana de permiso, la delegación, la revisión, el arnés, una pestaña sin permisos) devuelve null: el quién sale de
 * las opciones del comando.
 */
function deLaPersona(via, persona) {
  if (!VIAS_DE_LA_PERSONA.has(via)) return null;
  return { tipo: 'manual', quien: texto(persona) || 'persona' };
}

/** El tipo, el quién y la delegación a partir de las opciones del marcador (`--approved-by`, `--delegated-by`, `--agent`). */
function quienDesdeOpciones({ approvedBy, delegatedBy, agent, regla } = {}) {
  const deleg = texto(delegatedBy);
  if (deleg) {
    const ag = texto(agent);
    return { tipo: 'automatica', quien: ag ? (/^agente\b/i.test(ag) ? ag : `agente ${ag}`) : `agente ${SIN_NOMBRAR}`, delegacion: deleg };
  }
  if (texto(regla)) return { tipo: 'automatica', quien: `regla ${texto(regla)}` };
  const persona = texto(approvedBy);
  if (persona) return { tipo: esAgente(persona) ? 'automatica' : 'manual', quien: persona };
  return { tipo: 'automatica', quien: SIN_NOMBRAR };
}

/** La línea tal como se guarda: con la regla del tipo aplicada. */
function normalizar(e) {
  const quien = texto(e && e.quien);
  const delegacion = texto(e && e.delegacion);
  let tipo = e && e.tipo === 'manual' && quien && !delegacion && !esAgente(quien) && quien !== SIN_NOMBRAR ? 'manual' : 'automatica';
  if (!quien) tipo = 'automatica';
  const out = {
    que: texto(e && e.que) || '(sin decir)',
    cuando: texto(e && e.cuando) || new Date().toISOString(),
    commit: texto(e && e.commit) || null,
    tipo,
    quien: quien || SIN_NOMBRAR,
    via: texto(e && e.via) || null,
  };
  if (delegacion) out.delegacion = delegacion;
  // la firma pedida desde otra sesión: la sesión que la pidió
  const por = texto(e && e.por);
  if (por) out.por = por;
  const cita = texto(e && e.cita);
  if (cita) {
    out.cita = cita;
    if (texto(e && e.cita_cuando)) out.cita_cuando = texto(e.cita_cuando);
  }
  // el registro del cuadro que aprobó la persona (scripts/lib/signed-record-approval.js) se conserva tal cual: la CI lo pide
  if (e && e.cuadro && typeof e.cuadro === 'object' && !Array.isArray(e.cuadro)) out.cuadro = e.cuadro;
  return out;
}

// la biblioteca del registro del cuadro, en scripts/lib del mismo árbol; sin ella, la línea va sin cuadro, como antes
function registroDelCuadro() {
  try { return require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'signed-record-approval.js')); } catch (_) { return null; }
}

/** Lo que el cuadro guarda de la aprobación que devolvió `exigir` para `firma`, o null (sin persona, o sin la biblioteca). */
function aprobacionDe(r, firma) {
  const sra = registroDelCuadro();
  return sra ? sra.aprobacionDe(r, firma) : null;
}

/** Los problemas de una línea leída del registro. Vacío = válida. */
function validar(e) {
  const p = [];
  if (!e || typeof e !== 'object' || Array.isArray(e)) return [{ regla: 'registro-de-aprobaciones-invalido', detalle: 'una línea no es un objeto' }];
  if (!texto(e.que)) p.push({ regla: 'registro-de-aprobaciones-invalido', detalle: 'una línea no dice qué se aprobó' });
  if (!texto(e.cuando)) p.push({ regla: 'registro-de-aprobaciones-invalido', detalle: `«${texto(e.que) || '?'}» no dice cuándo` });
  if (!TIPOS.has(e.tipo)) p.push({ regla: 'registro-de-aprobaciones-invalido', detalle: `«${texto(e.que) || '?'}» tiene tipo ${JSON.stringify(e.tipo)} (es manual o automatica)` });
  if (e.tipo === 'manual') {
    const quien = texto(e.quien);
    if (!quien || quien === SIN_NOMBRAR) {
      p.push({ regla: 'aprobacion-de-agente-como-manual', detalle: `«${texto(e.que)}» figura manual sin una persona con nombre` });
    } else if (texto(e.delegacion)) {
      p.push({ regla: 'aprobacion-de-agente-como-manual', detalle: `«${texto(e.que)}» figura manual y la dio un agente por delegación de ${texto(e.delegacion)}` });
    } else if (esAgente(quien)) {
      p.push({ regla: 'aprobacion-de-agente-como-manual', detalle: `«${texto(e.que)}» figura manual y la dio un agente o una regla («${quien}»)` });
    }
  }
  return p;
}

/**
 * Agrega una línea al registro de la carpeta de la corrida. Devuelve la línea guardada; lanza si no puede escribir.
 * `e.aprobacion` (de `aprobacionDe` de signed-record-approval.js): en una línea manual, el registro del cuadro que aprobó
 * la persona, armado sobre la línea tal como se guarda. Las automáticas no lo llevan.
 */
function anotar(runDir, e) {
  let linea = normalizar(e);
  const sra = linea.tipo === 'manual' && e && e.aprobacion ? registroDelCuadro() : null;
  if (sra) linea = sra.conCuadro(linea, e.aprobacion);
  fs.mkdirSync(runDir, { recursive: true });
  // una manual firmada de nuevo con el cuadro reemplaza la del pedido que no lo traía, en vez de sumar otra (T-464)
  const mismo = (o) => o.tipo === 'manual' && o.que === linea.que;
  const reescrita = Boolean(sra && require('./signed-record-resign.js').firmarDeNuevo({ archivo: path.join(runDir, FILE), linea: JSON.stringify(linea), mismo }));
  if (!reescrita) fs.appendFileSync(path.join(runDir, FILE), JSON.stringify(linea) + '\n');
  // la aprobación del plan deja su copia, la que viaja; una aprobación nueva la pone al día con el plan de ese momento
  if (linea.que === 'plan' && fs.existsSync(path.join(runDir, PLAN_BORRADOR))) {
    fs.copyFileSync(path.join(runDir, PLAN_BORRADOR), path.join(runDir, PLAN_APROBADO));
  }
  return linea;
}

/**
 * Si el plan cambió después de aprobarlo, viaja la copia aprobada, que quedó vieja. Devuelve el aviso de una línea para
 * «Preparar el pull request», o null: sin copia aprobada, sin borrador o con los dos iguales. No frena: decide la persona.
 */
function avisoDelPlanCambiado(runDir) {
  let borrador;
  let aprobado;
  try {
    borrador = fs.readFileSync(path.join(runDir, PLAN_BORRADOR));
    aprobado = fs.readFileSync(path.join(runDir, PLAN_APROBADO));
  } catch (_e) { return null; }
  if (borrador.equals(aprobado)) return null;
  return `⚠️  el plan cambió después de aprobarlo; viaja el aprobado: aprobá de nuevo si el cambio vale (${path.basename(runDir)}).`;
}

/** Lee el registro: { existe, lineas, ilegibles } — una línea que no es JSON se cuenta, no se descarta en silencio. */
function leer(runDir) {
  let raw;
  try { raw = fs.readFileSync(path.join(runDir, FILE), 'utf8'); } catch (e) {
    if (e && e.code === 'ENOENT') return { existe: false, lineas: [], ilegibles: 0 };
    return { existe: true, lineas: [], ilegibles: 0, error: e.code || e.message };
  }
  const lineas = [];
  let ilegibles = 0;
  for (const l of raw.split('\n')) {
    if (!l.trim()) continue;
    try { lineas.push(JSON.parse(l)); } catch (_e) { ilegibles++; }
  }
  return { existe: true, lineas, ilegibles };
}

function resumir(lineas) {
  const r = { manual: 0, automatica: 0, sinNombrar: 0 };
  for (const l of lineas) {
    if (l && l.tipo === 'manual') r.manual++; else r.automatica++;
    if (l && l.tipo !== 'manual' && (!texto(l.quien) || texto(l.quien) === SIN_NOMBRAR)) r.sinNombrar++;
  }
  return r;
}

/** El día desde el que la corrida copia su registro al repo de la story (AAAAMMDD). */
const DESDE_EN_LA_STORY = '20261026';

/**
 * La fecha (AAAAMMDD) del nombre de una carpeta de corrida, o null. Hay dos formas en los repos reales:
 * `1.1-AAAAMMDDhhmmss` y `4.2-AAAAMMDD-hhmm`.
 */
function selloDeCorrida(nombre) {
  const m = String(nombre).match(/-(\d{8})(?:-?\d*)?$/);
  return m ? m[1] : null;
}

/**
 * Si la corrida de `dir` es anterior a `DESDE_EN_LA_STORY` por algo que el agente no elige: el nombre trae una fecha
 * anterior Y su `review-roster.json` entró antes de ese día en la historia de `ref` (la base del pedido en el portón,
 * `origin/main` en la máquina). Un nombre viejo sin ese rastro, una ref que no existe o un git que falla: no es anterior.
 */
function anteriorAlControl(dir, nombre, ref = 'origin/main') {
  const sello = selloDeCorrida(nombre);
  if (!sello || sello >= DESDE_EN_LA_STORY || !ref) return false;
  // Dentro de un gancho de git llegan GIT_DIR, GIT_WORK_TREE y compañía del repo que commitea: con ellos `-C` no elige
  // el repo y la ruta del roster no coincide con nada. Se sacan (la misma lista que private-tree.js) para que git
  // encuentre el repo desde la carpeta de la corrida.
  const env = { ...process.env };
  for (const k of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX']) delete env[k];
  let salida;
  try {
    salida = require('child_process').execFileSync('git', ['-C', dir, 'log', ref, '--diff-filter=A', '--format=%cs', '--', 'review-roster.json'],
      { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env });
  } catch (_e) { return false; }
  const fechas = salida.split('\n').map((l) => l.trim().replace(/-/g, '')).filter((l) => /^\d{8}$/.test(l));
  return fechas.length > 0 && fechas[fechas.length - 1] < DESDE_EN_LA_STORY;
}

/**
 * Lo que le falta al registro de una corrida, con la regla que aplican el portón de CI y el cierre del pipeline.
 * `registro` es lo que devuelve `leer`; `roster`, el `review-roster.json` de la misma carpeta (o null). La ausencia
 * cuenta sólo si la corrida declara que la hizo un arnés que anota aprobaciones (`roster.registro_aprobaciones`) y no
 * es `anterior` al control (`anteriorAlControl`): antes de `DESDE_EN_LA_STORY` el registro quedaba sólo en el repo del
 * código y el repo de la story no pudo recibirlo. Un registro presente y malo cuenta siempre.
 * Con `heredado` (el nombre de otra corrida de la misma historia, de `planHeredado`), la ausencia del registro o del
 * plan no cuenta: es la corrida de cierre de una historia cuyo plan ya aprobó una persona.
 * Devuelve la lista en orden: registro ilegible, registro ausente, plan sin anotar. Vacía = no falta nada.
 */
function problemasDelRegistro({ registro, roster, anterior = false, heredado = null }) {
  const p = [];
  const exigible = !!(roster && roster.registro_aprobaciones) && !anterior && !heredado;
  if (registro.error || registro.ilegibles) {
    p.push({ regla: 'registro-de-aprobaciones-invalido',
      detalle: registro.error ? `no se puede leer (${registro.error})` : `tiene ${registro.ilegibles} línea(s) que no son JSON` });
  }
  if (!registro.existe) {
    if (exigible) p.push({ regla: 'sin-registro-de-aprobaciones', detalle: `no trae \`${FILE}\`` });
    return p;
  }
  if (exigible && !registro.lineas.some((l) => l && l.que === 'plan')) {
    p.push({ regla: 'sin-aprobacion-del-plan', detalle: 'no trae la aprobación del plan' });
  }
  return p;
}

/**
 * La aprobación del plan que hereda la corrida de cierre `actual` (review → done): la de una corrida ANTERIOR de la
 * misma historia (`carpetas`, de `carpetasDeCorrida`), con su registro legible, una línea `plan` y ninguna línea mala
 * (un agente anotado como persona no es una aprobación). La más nueva que cumpla. `{ nombre }` o null: sin ninguna, el
 * cierre frena como cualquier corrida. La orden la da el sello completo del nombre (`<clave>-AAAAMMDDhhmmss`).
 */
function planHeredado(carpetas, actual) {
  const sello = (n) => (String(n).match(/-(\d{8,14})(?:-\d+)?$/) || [])[1] || '';
  const propio = sello(actual);
  if (!propio) return null;
  const antes = carpetas.filter((c) => c.nombre !== actual && sello(c.nombre) && sello(c.nombre) < propio)
    .sort((a, b) => (sello(a.nombre) < sello(b.nombre) ? 1 : -1));
  for (const c of antes) {
    const reg = leer(c.dir);
    if (!reg.existe || reg.error || reg.ilegibles) continue;
    if (reg.lineas.some((l) => validar(l).length)) continue;
    if (reg.lineas.some((l) => l && l.que === 'plan')) return { nombre: c.nombre };
  }
  return null;
}

/** Las reglas que perdona `advisors_exempt`: la falta del registro, no un registro presente y malo. */
const POR_FALTA = new Set(['sin-registro-de-aprobaciones', 'sin-aprobacion-del-plan']);

/**
 * Las carpetas de corrida de una story en `repo`: las de `<repo>/.advisors/pipeline-runs` y las de cada subcarpeta de
 * primer nivel (`<repo>/<sub>/.advisors/pipeline-runs`), con nombre `<clave>` o `<clave>-…`. La usan el portón de CI y
 * el cierre del pipeline. Con `estricto`, una carpeta de corridas que existe y no se lista lanza; sin él, se saltea.
 * Devuelve [{ dir, nombre }].
 */
function carpetasDeCorrida(repo, clave, { estricto = false } = {}) {
  if (!clave) return [];
  const bases = [path.join(repo, '.advisors', 'pipeline-runs')];
  try {
    for (const e of fs.readdirSync(repo, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'node_modules') continue;
      bases.push(path.join(repo, e.name, '.advisors', 'pipeline-runs'));
    }
  } catch (e) {
    if (estricto) throw new Error(`no pude listar ${repo} (${(e && (e.code || e.message)) || e})`);
  }
  const out = [];
  for (const b of bases) {
    let entradas = [];
    try { entradas = fs.readdirSync(b); } catch (e) {
      if (estricto && e && e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw new Error(`no pude listar ${b} (${e.code || e.message})`);
      continue;
    }
    for (const n of entradas) {
      if (n !== clave && !n.startsWith(`${clave}-`)) continue;
      out.push({ dir: path.join(b, n), nombre: n });
    }
  }
  return out;
}

/** El primer problema de `problemasDelRegistro`, o null. */
function faltaElPlan(args) {
  return problemasDelRegistro(args)[0] || null;
}

/** Con la maqueta aprobada en el marcador: el registro tiene que traer su línea. Devuelve el problema o null. */
function faltaLaMaqueta(registro) {
  if (registro.existe && registro.lineas.some((l) => l && l.que === 'maqueta')) return null;
  return { regla: 'sin-aprobacion-de-la-maqueta', detalle: 'la maqueta se aprobó y el registro no lo anota' };
}

/**
 * Suma al registro de `destinoDir` las líneas de `origenDir` que no tiene (por línea exacta), al final y en el orden
 * del origen. Nunca borra ni reordena las del destino. Escribe por un archivo temporal y lo renombra: un corte no
 * deja el registro a medias. Un destino que existe y no se puede leer lanza sin escribir.
 * Devuelve { agregadas }.
 */
function unir(origenDir, destinoDir) {
  let origen;
  try { origen = fs.readFileSync(path.join(origenDir, FILE), 'utf8'); } catch (e) {
    if (e && e.code === 'ENOENT') return { agregadas: 0 };
    throw e;
  }
  const destino = path.join(destinoDir, FILE);
  let actual = '';
  try { actual = fs.readFileSync(destino, 'utf8'); } catch (e) {
    if (!e || e.code !== 'ENOENT') throw e;
  }
  // El `\r` final no cuenta: un registro sacado de git con CRLF trae las mismas líneas.
  const sinCr = (l) => l.replace(/\r$/, '');
  const tiene = new Set(actual.split('\n').map(sinCr).filter((l) => l.trim()));
  const nuevas = [];
  for (const crudo of origen.split('\n')) {
    const l = sinCr(crudo);
    if (!l.trim() || tiene.has(l)) continue;
    tiene.add(l);
    nuevas.push(l);
  }
  if (!nuevas.length) return { agregadas: 0 };
  const base = actual && !actual.endsWith('\n') ? `${actual}\n` : actual;
  fs.mkdirSync(destinoDir, { recursive: true });
  const tmp = `${destino}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${base}${nuevas.join('\n')}\n`);
  fs.renameSync(tmp, destino);
  return { agregadas: nuevas.length };
}

module.exports = {
  FILE, PLAN_BORRADOR, PLAN_APROBADO, avisoDelPlanCambiado, SIN_NOMBRAR, esAgente, lineasDeFirmaPorTerminal, deLaPersona, quienDesdeOpciones, normalizar, validar, anotar, aprobacionDe, leer, resumir,
  problemasDelRegistro, planHeredado, faltaElPlan, faltaLaMaqueta, unir, carpetasDeCorrida, POR_FALTA, DESDE_EN_LA_STORY, selloDeCorrida, anteriorAlControl,
};
