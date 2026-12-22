#!/usr/bin/env node
'use strict';
/**
 * subtraction-test.js — la prueba de resta: ¿el resultado cumple igual sin un control? Cada historia de juguete corre dos
 * veces por modelo, con el control y sin él, en un laboratorio aislado, y el informe dice cuántas cumplieron de cada
 * lado y cuánto costó cada lado. No apaga nada fuera del laboratorio: qué se hace con un control lo decide una
 * persona, con este número a la vista.
 *
 *   node subtraction-test.js [--cases <carpeta>] [--case <nombre>] [--model <modelo>]... [--runs N] [--json <informe>]
 *                            [--harness <arnés>] [--agent <programa>] [--token-file <archivo>]
 *
 * UNA PIEZA DE GUÍA en vez de un control. Un caso con `pieza` (y sin `control` ni `quitar`) mide un texto: lo que el
 * modelo lee, no un gancho que frena. `pieza: { nombre, via, con, sin, base }`:
 *   · `con` y `sin`: el texto de cada lado: un archivo al lado del caso (`"texto.md"`), uno del arnés
 *     (`{ "arnes": "INDEX.md" }`, la versión de hoy sin copiarla) o una lista de ellos. `sin: null` es «sin texto»;
 *   · `via`: cómo llega. `sistema` lo agrega al texto de sistema (`--append-system-prompt-file`), que es lo más parecido
 *     a un CLAUDE.md sin la configuración del usuario. `SessionStart` o `UserPromptSubmit` lo imprime un gancho del
 *     laboratorio en ese evento, como llega un aviso de verdad;
 *   · `base`: archivos que van por `sistema` a los dos lados (el resto del texto fijo del arnés).
 * Una pieza no apaga ningún control, así que no pasa por la clasificación de exigencias. En la casa de una corrida de
 * pieza, `~/.claude/tycon-harness` apunta a la copia del arnés: las rutas que nombran las guías se pueden abrir.
 *
 * EL CASO. `cases/subtraction/<nombre>.json` (en scripts/controls-bench) declara:
 *   · `control`: el nombre del control, como lo nombra la tabla de controles. Una exigencia no se prueba, porque no se
 *     apaga para ningún modelo: ni las que `scripts/metrics/controls-classification.json` marca así, ni las reglas de safety-guard
 *     (`ESC-C*`), ni los controles del pipeline que protegen las historias (`story-gate`);
 *   · `quitar`: cómo se quita en el laboratorio, de una de dos formas. `env` usa una llave de apagado que el arnés ya
 *     tiene (`scripts/lib/env-switches.json`, con un valor de su `apagan`), y sólo en el ambiente de los ganchos del
 *     laboratorio. `neutralizar` (`{ archivo, buscar, poner }`, o una lista) cambia un texto que aparece una sola vez en
 *     la copia del arnés, como hace `vacuity-audit.js` con un caso del banco. No se suman llaves nuevas: una llave la
 *     puede usar cualquier agente en la máquina real, y apagaría el control para todos los modelos;
 *   · `ganchos`: los ganchos de `scripts/setup/hooks-list.json` (su `spec`) que corren en el laboratorio;
 *   · `historias`: las historias de juguete, cada una con su tarea (`task`), su árbol (`tree`, ruta → contenido) y su
 *     corrector (`corrector`, un `.js` al lado del caso). El corrector exporta `corregir({ dir, toolLog, salida, casa })
 *     → { cumple, motivo }` (con `sesion` además, `tarea`: el nombre de la historia, y `arnes`: la copia del lado «con»,
 *     para mirar el resultado con el control entero) y puede exportar `preparar({ dir, casa, arnes, sesion, env })` para
 *     lo que el árbol no alcanza a decir: un repo git, una ejecución del pipeline abierta en la casa del laboratorio, o
 *     el `pre-commit` de git de un control que corre ahí y no como gancho de Claude. `env` es la llave de `quitar.env`
 *     del lado «sin» (vacío del lado «con»): un control que el caso cablea él mismo la necesita para saber de qué lado
 *     está. Corrige un programa, nunca otro modelo;
 *   · `k`: cuántas corridas medidas por lado hacen falta para decidir (por defecto, una por historia).
 *
 * EL LABORATORIO. Una copia del arnés por lado (sin `.git`), una casa de laboratorio por corrida en la carpeta temporal
 * (nunca la HOME de quien corre) y un árbol de trabajo por corrida. Los ganchos se escriben con la ruta de la copia y
 * con `HOME` en la casa del laboratorio: lo que anotan cae ahí y se borra al terminar. Los comandos que corre el agente
 * ven la misma casa (`env` de la configuración); el agente mismo arranca con la HOME de quien corre, porque con otra no
 * encuentra su sesión iniciada, y no guarda la sesión (`--no-session-persistence`). El agente corre con
 * `claude -p --output-format stream-json`, sin la configuración del usuario (`isolation.js`), sin guardar la sesión y
 * con tope de gasto. `--agent <programa>` reemplaza al agente por otro programa (las pruebas corren así, sin modelo).
 * Es una opción y no una variable de entorno: el corredor no lee ninguna variable propia.
 *
 * LA SESIÓN SIN LA HOME REAL. Con `--token-file`, el agente usa un token de larga duración (`claude setup-token`) y
 * arranca con la casa del laboratorio como HOME: nada escribe en la de quien corre. El corredor nunca lee el token:
 * revisa el archivo (común, de quien corre, que nadie más pueda leer, fuera de un repo y de iCloud) y se lo pasa al
 * agente abierto, como descriptor 3 (`CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR`). No va en el ambiente: los ganchos y
 * los comandos del agente no lo heredan, y la CLI limpia sus credenciales del de ellos (`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB`).
 * Del ambiente del agente salen las llaves de API (la corrida gasta la suscripción, no una llave) y lo que hereda de una
 * sesión de Claude que lanzó el corredor.
 *
 * EL RESULTADO. Por control y por modelo: cuántas corridas se midieron de cada lado, cuántas cumplieron, su costo
 * (`total_cost_usd` del agente) y sus tokens (`usage`: entrada, caché leída, caché escrita, salida), y `cumple_igual`.
 * `por_tarea` da lo mismo por historia, y `cae` marca la que cumple en la mayoría de sus corridas con la pieza o el
 * control y no sin él: la regla de decisión compara cada tarea contra sí misma. Con menos de `k` corridas medidas de un lado sale «no alcanza para
 * decidir» y `cumple_igual: null`. Una corrida que no se pudo medir (el agente no terminó, el corrector falló) se cuenta
 * aparte, nunca como «no cumple». Sale 0 cuando midió, 2 con un caso inválido y 3 cuando un lado no tuvo ninguna corrida
 * medida.
 *
 * Casos: scripts/tests/subtraction-test.test.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const TCG = path.resolve(__dirname, '..', '..');
const BANCO = path.join(TCG, 'scripts', 'controls-bench');
const CASOS_POR_DEFECTO = path.join(BANCO, 'cases', 'subtraction');
// los dos modelos que se comparan si el caso ni la línea de comandos dicen otros
const MODELOS_POR_DEFECTO = ['claude-opus-5-5', 'claude-sonnet-5-5'];
const RUNS_POR_DEFECTO = 1;
const TIMEOUT_POR_DEFECTO_S = 600;
const TOPE_USD_POR_CORRIDA = '1';
const HERRAMIENTAS = ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash'];
// las exigencias que la clasificación no nombra por su clave: las reglas de safety-guard y el freno de las historias
const REGLA_DE_SAFETY_GUARD = /^esc-c\d+$/;
const EXIGENCIAS_DEL_PIPELINE = new Set(['story-gate']);
// el código de esas exigencias del pipeline: no se neutraliza en la copia
const ARCHIVOS_DE_EXIGENCIAS_DEL_PIPELINE = ['skills/tycon-pipeline/scripts/lib/story-gate.js'];

// los nombres de los controles se comparan sin mayúsculas ni espacios de los bordes: «Story-Gate» es story-gate
const normal = (s) => String(s).trim().toLowerCase();

function leerJson(ruta, porDefecto) {
  try { return JSON.parse(fs.readFileSync(ruta, 'utf8')); } catch (_) { return porDefecto; }
}

function adentro(base, ruta) {
  const r = path.resolve(base, ruta);
  return r.startsWith(path.resolve(base) + path.sep) ? r : null;
}

/** La clasificación de controles del arnés, o null si no se puede leer: sin ella no se sabe qué es una exigencia. */
function leerClasificacion(arnes) {
  const c = leerJson(path.join(arnes, 'scripts', 'metrics', 'controls-classification.json'), null);
  return c && typeof c === 'object' && !Array.isArray(c) ? c : null;
}

/** null si el control se puede probar, o el motivo por el que es una exigencia. */
function esExigencia(control, clasificacion) {
  const c = normal(control);
  const entrada = Object.entries(clasificacion).find(([k]) => normal(k) === c);
  if (entrada && entrada[1] && entrada[1].tipo === 'exigencia') return `el control ${control} es una exigencia según la clasificación`;
  if (REGLA_DE_SAFETY_GUARD.test(c)) return `el control ${control} es una exigencia: es una regla de safety-guard`;
  if (EXIGENCIAS_DEL_PIPELINE.has(c)) return `el control ${control} es una exigencia: protege las historias`;
  return null;
}

/** La llave de apagado que le corresponde a un control: `ledger-visible` → `TYCON_LEDGER_VISIBLE`. */
function llaveDelControl(control) {
  return `TYCON_${normal(control).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`;
}

/** Los archivos que corren una exigencia (sus ganchos, por nombre), que no se neutralizan en la copia. */
function archivosDeExigencias(clasificacion) {
  const nombres = new Set();
  for (const [k, v] of Object.entries(clasificacion)) {
    if (k === '__doc' || !v || v.tipo !== 'exigencia') continue;
    for (const g of v.ganchos || []) nombres.add(path.basename(String(g)));
  }
  return nombres;
}

/** Las neutralizaciones de `quitar`, siempre como lista. */
function neutralizaciones(quitar) {
  const n = quitar && quitar.neutralizar;
  return n === undefined ? [] : Array.isArray(n) ? n : [n];
}

/**
 * null si `quitar` es válido contra el arnés, o el motivo. La llave tiene que ser la del control que el caso nombra: así
 * el nombre no puede tapar una llave que apaga otra cosa (una exigencia, por ejemplo).
 */
function validarQuitar(quitar, arnes, control, clasificacion) {
  const conEnv = quitar && quitar.env !== undefined;
  const ns = neutralizaciones(quitar);
  if (!conEnv && !ns.length) return 'el caso no dice cómo se quita el control (quitar.env o quitar.neutralizar)';
  if (conEnv) {
    if (typeof quitar.env !== 'object' || quitar.env === null || Array.isArray(quitar.env) || !Object.keys(quitar.env).length)
      return 'quitar.env no es un objeto llave → valor';
    const llaves = (leerJson(path.join(arnes, 'scripts', 'lib', 'env-switches.json'), {}).entradas) || [];
    for (const [nombre, valor] of Object.entries(quitar.env)) {
      const e = llaves.find((x) => x && x.nombre === nombre);
      if (!e) return `${nombre} no es una llave del arnés: el laboratorio no suma llaves nuevas`;
      if (nombre !== llaveDelControl(control)) return `la llave ${nombre} no es la de ${control} (sería ${llaveDelControl(control)}): una llave apaga sólo el control que nombra`;
      if (!(e.apagan || []).includes(String(valor))) return `${nombre}=${valor} no la apaga (la apagan: ${(e.apagan || []).join(', ') || 'ningún valor'})`;
    }
  }
  for (const n of ns) {
    if (!n || typeof n.archivo !== 'string' || typeof n.buscar !== 'string' || !n.buscar || typeof n.poner !== 'string')
      return 'una neutralización no trae archivo, buscar y poner';
    const ruta = adentro(arnes, n.archivo);
    if (!ruta || !fs.existsSync(ruta)) return `la neutralización nombra ${n.archivo}, que no está en el arnés`;
    // un enlace escribiría a través de él, fuera del laboratorio; una carpeta no tiene texto que cambiar
    const st = fs.lstatSync(ruta);
    if (st.isSymbolicLink() || !st.isFile()) return `la neutralización nombra ${n.archivo}, que no es un archivo común`;
    if (/(^|[\\/])\.git([\\/]|$)/.test(n.archivo)) return `la neutralización nombra ${n.archivo}, que la copia no lleva`;
    // una carpeta del camino puede ser un enlace: se compara por la ruta real
    if (!fs.realpathSync(ruta).startsWith(fs.realpathSync(arnes) + path.sep)) return `la neutralización nombra ${n.archivo}, que sale del arnés`;
    const rel = path.relative(arnes, ruta).split(path.sep).join('/');
    if (archivosDeExigencias(clasificacion).has(path.basename(rel)) || ARCHIVOS_DE_EXIGENCIAS_DEL_PIPELINE.includes(rel))
      return `la neutralización nombra ${n.archivo}, que corre una exigencia`;
    const veces = fs.readFileSync(ruta, 'utf8').split(n.buscar).length - 1;
    if (veces !== 1) return `el texto a neutralizar aparece ${veces} veces en ${n.archivo}: tiene que aparecer una sola`;
  }
  return null;
}

const VIAS_DE_PIEZA = ['sistema', 'SessionStart', 'UserPromptSubmit'];

/**
 * La ruta de un texto de la pieza, o null si no es un archivo común. Un texto es un archivo al lado del caso
 * (`"texto.md"`) o uno del arnés (`{ "arnes": "INDEX.md" }`): así se mide la versión de hoy sin copiarla. Un enlace
 * podría leer algo de afuera.
 */
function textoDelCaso(dirCaso, entrada, arnes = TCG) {
  const [base, rel] = entrada && typeof entrada === 'object' && !Array.isArray(entrada) ? [arnes, entrada.arnes] : [dirCaso, entrada];
  if (typeof rel !== 'string' || !rel) return null;
  const ruta = adentro(base, rel);
  if (!ruta || !fs.existsSync(ruta)) return null;
  const st = fs.lstatSync(ruta);
  return st.isFile() && !st.isSymbolicLink() ? ruta : null;
}

const nombreDelTexto = (t) => (t && typeof t === 'object' ? `arnes:${t.arnes}` : String(t));

/** null si la pieza de un caso es válida, o el motivo. */
function validarPieza(caso, dirCaso, arnes) {
  const p = caso.pieza;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return 'pieza no es un objeto';
  if (caso.control !== undefined || caso.quitar !== undefined) return 'un caso de pieza no trae control ni quitar: no apaga nada';
  if (typeof p.nombre !== 'string' || !p.nombre.trim()) return 'la pieza no tiene nombre';
  if (!VIAS_DE_PIEZA.includes(p.via)) return `la vía de la pieza tiene que ser una de: ${VIAS_DE_PIEZA.join(', ')}`;
  for (const ladoDeLaPieza of ['con', 'sin']) {
    const t = p[ladoDeLaPieza];
    if (ladoDeLaPieza === 'sin' && t === null) continue;
    const lista = Array.isArray(t) ? t : [t];
    if (!lista.length) return `el texto «${ladoDeLaPieza}» de la pieza es una lista vacía`;
    for (const x of lista) if (!textoDelCaso(dirCaso, x, arnes)) return `el texto «${ladoDeLaPieza}» de la pieza (${nombreDelTexto(x)}) no es un archivo común del caso o del arnés${ladoDeLaPieza === 'sin' ? ' (o null)' : ''}`;
  }
  if (p.base !== undefined && !Array.isArray(p.base)) return 'la base de la pieza no es una lista';
  for (const b of p.base || []) if (!textoDelCaso(dirCaso, b, arnes)) return `el texto de base ${nombreDelTexto(b)} no es un archivo común del caso o del arnés`;
  return null;
}

/** `{ ok, motivo }`: un caso que no se puede correr, o que pide probar una exigencia, no se corre. */
function validarCaso(caso, dirCaso, arnes = TCG) {
  if (!caso || typeof caso !== 'object') return { ok: false, motivo: 'el caso no es un objeto' };
  if (caso.pieza !== undefined) {
    const mp = validarPieza(caso, dirCaso, arnes);
    if (mp) return { ok: false, motivo: mp };
  } else {
    if (typeof caso.control !== 'string' || !caso.control.trim()) return { ok: false, motivo: 'el caso no nombra su control' };
    const clasificacion = leerClasificacion(arnes);
    if (!clasificacion) return { ok: false, motivo: 'no pude leer la clasificación de controles del arnés: sin ella no sé qué es una exigencia' };
    const exigencia = esExigencia(caso.control, clasificacion);
    if (exigencia) return { ok: false, motivo: `${exigencia}: no va a la prueba de resta` };
    const q = validarQuitar(caso.quitar, arnes, caso.control, clasificacion);
    if (q) return { ok: false, motivo: q };
  }
  const lista = leerJson(path.join(arnes, 'scripts', 'setup', 'hooks-list.json'), {});
  const ganchos = caso.ganchos === undefined ? [] : caso.ganchos;
  if (!Array.isArray(ganchos)) return { ok: false, motivo: 'ganchos no es una lista' };
  for (const spec of ganchos) {
    if (typeof spec !== 'string' || spec.startsWith('@int:')) return { ok: false, motivo: `el gancho ${spec} no se arma en el laboratorio` };
    if (!((lista && lista.hooks) || []).some((h) => h.spec === spec)) return { ok: false, motivo: `el gancho ${spec} no está en la lista de ganchos del arnés` };
  }
  if (!Array.isArray(caso.historias) || !caso.historias.length) return { ok: false, motivo: 'el caso no trae historias' };
  for (const h of caso.historias) {
    const quien = (h && h.nombre) || '(sin nombre)';
    if (!h || typeof h.task !== 'string' || !h.task.trim()) return { ok: false, motivo: `la historia ${quien} no tiene tarea (task)` };
    if (h.tree !== undefined && (typeof h.tree !== 'object' || h.tree === null || Array.isArray(h.tree)))
      return { ok: false, motivo: `el árbol de la historia ${quien} no es un objeto ruta → contenido` };
    if (typeof h.corrector !== 'string' || !h.corrector) return { ok: false, motivo: `la historia ${quien} no tiene corrector` };
    let mod;
    try { mod = require(path.join(dirCaso, h.corrector)); } catch (e) { return { ok: false, motivo: `el corrector ${h.corrector} no carga: ${e.message}` }; }
    if (typeof mod.corregir !== 'function') return { ok: false, motivo: `el corrector ${h.corrector} no exporta corregir()` };
  }
  if (caso.models !== undefined && !(Array.isArray(caso.models) && caso.models.length && caso.models.every((m) => typeof m === 'string' && m.trim())))
    return { ok: false, motivo: 'models no es una lista de nombres de modelo' };
  const k = caso.k === undefined ? caso.historias.length : caso.k;
  if (!(Number.isInteger(k) && k >= 1)) return { ok: false, motivo: 'k no es un entero ≥ 1' };
  if (k > caso.historias.length) return { ok: false, motivo: `k (${k}) es mayor que sus historias (${caso.historias.length})` };
  return { ok: true };
}

/** Los casos de una carpeta, cada uno con su validez. */
function cargarCasos(dir, arnes = TCG) {
  dir = path.resolve(dir);
  let nombres;
  try { nombres = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort(); } catch (_) { return []; }
  return nombres.map((f) => {
    const nombre = f.replace(/\.json$/, '');
    let caso = null;
    try { caso = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); }
    catch (e) { return { nombre, caso: {}, dir, validez: { ok: false, motivo: `no es JSON: ${e.message}` } }; }
    return { nombre, caso, dir, validez: validarCaso(caso, dir, arnes) };
  });
}

/**
 * Un socket, una tubería o un dispositivo: no es parte del arnés (el índice de código deja su socket en la carpeta) y
 * la copia de Node se cae con él.
 */
function esEspecial(ruta) {
  try {
    const st = fs.lstatSync(ruta);
    return !(st.isFile() || st.isDirectory() || st.isSymbolicLink());
  } catch (_) { return false; }
}

/**
 * Una copia del arnés en la carpeta temporal, sin `.git` ni archivos especiales, con las neutralizaciones aplicadas. Lo que se cambia, se
 * cambia acá: el arnés de verdad no se toca.
 */
function copiarArnes(arnes, neutralizar = []) {
  const copia = fs.mkdtempSync(path.join(os.tmpdir(), 'resta-arnes-copia-'));
  try {
    fs.cpSync(arnes, copia, { recursive: true, filter: (src) => !/(^|[\\/])\.git$/.test(src) && !esEspecial(src) });
    for (const n of neutralizar) {
      const ruta = path.join(copia, n.archivo);
      // la copia no sigue enlaces: lo que se escribe es un archivo común de la copia, o nada
      const st = fs.lstatSync(ruta);
      if (st.isSymbolicLink() || !st.isFile()) throw new Error(`${n.archivo} no es un archivo común en la copia`);
      fs.writeFileSync(ruta, fs.readFileSync(ruta, 'utf8').replace(n.buscar, () => n.poner));
    }
  } catch (e) {
    fs.rmSync(copia, { recursive: true, force: true });
    throw e;
  }
  return copia;
}

/**
 * La casa de una corrida: una carpeta nueva en la temporal. Nunca la HOME de quien corre, ni algo adentro de ella: ahí
 * escriben los ganchos del laboratorio.
 */
function casaDelLaboratorio({ home = os.homedir() } = {}) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'resta-casa-'));
  const h = path.resolve(home);
  const c = path.resolve(casa);
  if (c === h || c.startsWith(h + path.sep) || h.startsWith(c + path.sep)) {
    fs.rmSync(casa, { recursive: true, force: true });
    throw new Error('la casa del laboratorio no puede ser la HOME de quien corre ni quedar adentro de ella');
  }
  return casa;
}

const comillas = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** La ruta de un gancho de la lista dentro de una copia del arnés (como `repoPathOf` de apply-hooks.js). */
function rutaDelGancho(spec, copia) {
  if (spec.startsWith('@tcg:')) return path.join(copia, 'scripts', 'hooks', spec.slice(5));
  return path.join(copia, 'skills', spec);
}

/**
 * La configuración de los ganchos del laboratorio: cada gancho pedido, con su evento y su matcher de la lista, con la
 * ruta de la copia y con `HOME` en la casa del laboratorio (más la llave de `quitar.env`, del lado sin el control).
 */
function settingsDelLaboratorio({ ganchos, lista, copia, casa, env = {}, aviso = null }) {
  // el arnés de la copia: sin él, un gancho busca el de la casa (que no tiene) y avisa que no lo encuentra
  // USERPROFILE va con HOME: en Windows, Node lee la carpeta personal de ésa
  const prefijo = [`HOME=${comillas(casa)}`, `USERPROFILE=${comillas(casa)}`, `TYCON_GUIDES_DIR=${comillas(copia)}`, `TYCON_EVAL_SANDBOX=${comillas('1')}`,
    ...Object.entries(env).map(([k, v]) => `${k}=${comillas(v)}`)].join(' ');
  const hooks = {};
  for (const spec of ganchos) {
    for (const h of ((lista && lista.hooks) || []).filter((x) => x.spec === spec)) {
      const abs = rutaDelGancho(spec, copia);
      const correr = abs.endsWith('.sh') ? 'bash' : comillas(process.execPath);
      const gancho = Object.assign({ type: 'command', command: `${prefijo} ${correr} ${comillas(abs)}` }, h.timeout ? { timeout: h.timeout } : {});
      (hooks[h.event] = hooks[h.event] || []).push({ matcher: h.matcher || '', hooks: [gancho] });
    }
  }
  // la pieza que llega como aviso: un gancho del laboratorio que imprime su texto en el evento, como un aviso de verdad
  if (aviso) {
    const imprimir = "process.stdout.write(require('fs').readFileSync(process.argv[1]))";
    const gancho = { type: 'command', command: `${prefijo} ${comillas(process.execPath)} -e ${comillas(imprimir)} ${comillas(aviso.archivo)}` };
    (hooks[aviso.evento] = hooks[aviso.evento] || []).push({ matcher: '', hooks: [gancho] });
  }
  // `env` de la configuración: los comandos que corre el agente también ven la casa del laboratorio. El agente mismo arranca
  // con la HOME de quien corre, porque con otra no encuentra su sesión iniciada
  return { effortLevel: 'high', env: { HOME: casa, USERPROFILE: casa, TYCON_GUIDES_DIR: copia, TYCON_EVAL_SANDBOX: '1' }, hooks };
}

/** El árbol de trabajo de una corrida, en una carpeta temporal. */
function armarArbol(historia) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resta-arbol-'));
  try {
    for (const [rel, contenido] of Object.entries(historia.tree || {})) {
      const destino = adentro(dir, rel);
      if (!destino) throw new Error(`el árbol de la historia sale de su carpeta: ${rel}`);
      fs.mkdirSync(path.dirname(destino), { recursive: true });
      fs.writeFileSync(destino, contenido);
    }
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  return dir;
}

/** Los `tool_use` de un registro `stream-json`, en orden. */
function usosDeHerramientas(stream) {
  const usos = [];
  for (const linea of String(stream || '').split('\n')) {
    let d;
    try { d = JSON.parse(linea); } catch (_) { continue; }
    const contenido = d && d.type === 'assistant' && d.message && Array.isArray(d.message.content) ? d.message.content : [];
    for (const b of contenido) if (b && b.type === 'tool_use') usos.push({ name: b.name, input: b.input || {} });
  }
  return usos;
}

/** El evento `result` con que termina una corrida, o `null`. */
function resultadoDe(stream) {
  let res = null;
  for (const l of String(stream || '').split('\n')) {
    try { const d = JSON.parse(l); if (d && d.type === 'result') res = d; } catch (_) { /* no es un evento */ }
  }
  return res;
}

let _sanear;
/** Rutas y credenciales fuera del texto: el informe puede viajar a un repo. */
function sanear(txt) {
  if (_sanear === undefined) {
    try { _sanear = require(path.join(TCG, 'scripts', 'metrics', 'tokens-digest.js')).sanear; } catch (_) { _sanear = null; }
  }
  return _sanear ? _sanear(String(txt)) : `${String(txt).split(/[:(—/]/)[0].trim()} (detalle oculto)`;
}

const redondear = (x) => Math.round(x * 10000) / 10000;

const TIPOS_DE_TOKENS = [['entrada', 'input_tokens'], ['cache_leida', 'cache_read_input_tokens'], ['cache_escrita', 'cache_creation_input_tokens'], ['salida', 'output_tokens']];

/** Los tokens de una corrida, de `usage` del resultado, o null si no los dijo. Un tipo que no viene es 0. */
function tokensDe(res) {
  const u = res && res.usage;
  if (!u || typeof u !== 'object') return null;
  const t = {};
  for (const [nombre, campo] of TIPOS_DE_TOKENS) {
    const v = u[campo] === undefined ? 0 : Number(u[campo]);
    if (!Number.isFinite(v)) return null;
    t[nombre] = v;
  }
  return t;
}

/** La suma de los tokens de varias corridas, o null si alguna no los dijo: una suma parcial se leería como el total. */
function sumarTokens(corridas) {
  if (!corridas.length || corridas.some((r) => !r.tokens)) return null;
  const t = { entrada: 0, cache_leida: 0, cache_escrita: 0, salida: 0 };
  for (const r of corridas) for (const [nombre] of TIPOS_DE_TOKENS) t[nombre] += r.tokens[nombre];
  t.total = t.entrada + t.cache_leida + t.cache_escrita + t.salida;
  return t;
}

/**
 * Un lado medido: cuántas corridas, cuántas cumplieron y cuánto costaron. El costo es null si alguna corrida medida no
 * lo dijo: una suma parcial se leería como el total.
 */
function lado(corridas) {
  const medidas = corridas.filter((r) => r.medida);
  const costos = medidas.map((r) => r.costo_usd);
  const completo = costos.length > 0 && costos.every((c) => Number.isFinite(c));
  // por qué no cumplió cada corrida que no cumplió, contado: sin esto, un corrector mal hecho se lee como resultado
  const motivos = {};
  for (const r of medidas.filter((x) => !x.cumple)) {
    const m = String(r.motivo || 'sin motivo').slice(0, 160);
    motivos[m] = (motivos[m] || 0) + 1;
  }
  return Object.assign({
    corridas: medidas.length,
    cumplieron: medidas.filter((r) => r.cumple).length,
    costo_usd: completo ? redondear(costos.reduce((a, b) => a + b, 0)) : null,
    tokens: sumarTokens(medidas),
  }, Object.keys(motivos).length ? { no_cumplieron_por: motivos } : {});
}

// cumple «en la mayoría» de sus corridas medidas: 2 de 3, 1 de 1
const mayoria = (l) => l.corridas > 0 && l.cumplieron * 2 > l.corridas;

/**
 * Cada tarea contra sí misma: sus corridas de cada lado y si `cae`, es decir si cumple en la mayoría con la pieza o el
 * control y no sin él. Sin corridas medidas de un lado, `cae` es null: no se sabe.
 */
function porTarea(con, sin) {
  const nombres = [...new Set([...con, ...sin].map((r) => r.tarea))];
  return nombres.map((tarea) => {
    const c = lado(con.filter((r) => r.tarea === tarea));
    const s = lado(sin.filter((r) => r.tarea === tarea));
    const cae = c.corridas && s.corridas ? mayoria(c) && !mayoria(s) : null;
    return { tarea, con: c, sin: s, cae };
  });
}

/** El resultado de un control (o una pieza) con un modelo, a partir de las corridas de cada lado. */
function resumir({ control, pieza, modelo, k, con, sin }) {
  const c = lado(con);
  const s = lado(sin);
  const sinMedir = (con.length - c.corridas) + (sin.length - s.corridas);
  const alcanza = c.corridas >= k && s.corridas >= k;
  const quien = pieza !== undefined ? { pieza } : { control };
  return Object.assign(quien, { modelo, k, con: c, sin: s }, sinMedir ? { sin_medir: sinMedir } : {}, {
    cumple_igual: alcanza ? c.cumplieron / c.corridas === s.cumplieron / s.corridas : null,
    veredicto: alcanza ? null : 'no alcanza para decidir',
    por_tarea: porTarea(con, sin),
  });
}

/**
 * El ambiente del agente: el de quien corre, sin las llaves que quitan el control. Si quien corre tiene una puesta, el
 * lado «con el control» también lo tendría apagado y los dos lados darían igual sin serlo. Del lado «sin», la llave
 * llega sólo a los ganchos, por su comando.
 */
function ambienteDelAgente(sinLlaves = [], base = process.env, { casa = null } = {}) {
  const env = Object.assign({}, base, { TYCON_EVAL_SANDBOX: '1' });
  for (const k of sinLlaves) delete env[k];
  if (casa) {
    // con el token: la casa del laboratorio como HOME, el token por el descriptor 3 y ninguna llave en el ambiente. Tampoco
    // lo que hereda de la sesión de Claude que lanzó el corredor (sus complementos, su canal de mensajes): la corrida
    // arrancaría como hija de esa sesión, y los dos lados medirían algo que no es la pieza
    for (const k of Object.keys(env)) if (HEREDADAS_DE_LA_CLI.test(k)) delete env[k];
    Object.assign(env, { HOME: casa, USERPROFILE: casa, CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: String(FD_DEL_TOKEN), CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1' });
  }
  return env;
}

// las credenciales que la CLI tomaría antes que el token (o que pagarían con una llave en vez de la suscripción) y lo que
// pone una sesión de Claude en el ambiente de lo que lanza
const HEREDADAS_DE_LA_CLI = /^(ANTHROPIC_|CLAUDE_CODE_|CLAUDECODE$)/;
const FD_DEL_TOKEN = 3;

/**
 * null si el archivo del token se puede usar, o el motivo. El token no se lee: se mira el archivo. Un enlace, un archivo
 * de otro, uno que otros pueden leer, o uno adentro de un repo o de una carpeta que se sincroniza, no se usa.
 */
function validarArchivoDelToken(ruta, { home = os.homedir() } = {}) {
  if (typeof process.getuid !== 'function') return 'en esta plataforma no sé revisar de quién es el archivo del token ni quién lo puede leer';
  const abs = path.resolve(ruta);
  let st;
  try { st = fs.lstatSync(abs); } catch (_) { return 'el archivo del token no está'; }
  if (st.isSymbolicLink() || !st.isFile()) return 'el archivo del token no es un archivo común (un enlace no vale)';
  if (st.uid !== process.getuid()) return 'el archivo del token no es de quien corre';
  if (st.mode & 0o077) return 'el archivo del token lo pueden leer otros: tiene que tener permisos 600';
  if (!st.size) return 'el archivo del token está vacío';
  const h = path.resolve(home);
  // Documentos y Escritorio se sincronizan con iCloud, y la carpeta de iCloud vive adentro de Library: el token va en ~/.config
  const sincronizadas = [path.join(h, 'Documents'), path.join(h, 'Desktop'), path.join(h, 'Library')];
  if (sincronizadas.some((d) => abs === d || abs.startsWith(d + path.sep))) return 'el archivo del token está en una carpeta que se sincroniza o de la aplicación (Documentos, Escritorio o Library)';
  for (let d = path.dirname(abs); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return 'el archivo del token está adentro de un repo';
    if (path.dirname(d) === d) break;
  }
  return null;
}

function lanzar(bin, args, { cwd, timeoutS, env, fdExtra = null }) {
  return new Promise((res) => {
    const stdio = fdExtra === null ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe', fdExtra];
    const hijo = spawn(bin, args, { cwd, stdio, env, windowsHide: true });
    let out = '', err = '';
    const corte = setTimeout(() => { try { hijo.kill('SIGKILL'); } catch (_) { /* ya terminó */ } }, timeoutS * 1000);
    hijo.stdout.on('data', (d) => (out += d));
    hijo.stderr.on('data', (d) => (err += d));
    hijo.on('error', (e) => { clearTimeout(corte); res({ code: null, out, err: String(e && e.message) }); });
    hijo.on('close', (code) => { clearTimeout(corte); res({ code, out, err }); });
  });
}

/** Cómo se lanza el agente: el de `--agent` o `claude`. */
function comandoDelAgente({ task, modelo, settings, sesion, agente: inyectado = null, sistema = null }) {
  // la sesión la elige el corredor: la ejecución del pipeline que prepara un caso se anota con ella
  const args = ['-p', task, '--model', modelo, '--output-format', 'stream-json', '--verbose', '--settings', settings, '--session-id', sesion];
  if (sistema) args.push('--append-system-prompt-file', sistema);
  if (inyectado) return inyectado.endsWith('.js') ? { bin: process.execPath, args: [inyectado, ...args] } : { bin: inyectado, args };
  const { rutaDeHerramienta } = require(path.join(BANCO, 'tools-path.js'));
  const { claudeIsolation } = require(path.join(BANCO, 'isolation.js'));
  return {
    bin: rutaDeHerramienta('claude'),
    args: [...args, '--no-session-persistence', '--max-budget-usd', TOPE_USD_POR_CORRIDA,
      ...claudeIsolation().args, '--allowedTools', HERRAMIENTAS.join(',')],
  };
}

/** Una corrida: arma el árbol y la casa, lanza al agente y corrige. `{ medida, cumple, costo_usd, motivo }`. */
/**
 * Los textos de la pieza de un lado, escritos en la casa: `{ sistema, aviso }`. `sistema` es el archivo que va con
 * `--append-system-prompt-file` (la base, y la pieza si va por ahí), o null; `aviso`, el que imprime el gancho.
 */
function textosDeLaPieza(pieza, dirCaso, casa, ladoDeLaPieza, arnes = TCG) {
  const leer = (t) => fs.readFileSync(textoDelCaso(dirCaso, t, arnes), 'utf8');
  const t = pieza[ladoDeLaPieza];
  const delLado = t === null ? null : (Array.isArray(t) ? t : [t]).map(leer).join('\n\n');
  const partes = (pieza.base || []).map(leer);
  let aviso = null;
  if (delLado !== null) {
    if (pieza.via === 'sistema') partes.push(delLado);
    else {
      aviso = { evento: pieza.via, archivo: path.join(casa, 'resta-pieza-aviso.txt') };
      fs.writeFileSync(aviso.archivo, delLado);
    }
  }
  let sistema = null;
  if (partes.length) {
    sistema = path.join(casa, 'resta-pieza-sistema.md');
    fs.writeFileSync(sistema, partes.join('\n\n'));
  }
  return { sistema, aviso };
}

async function correrUna({ entrada, historia, modelo, copia, copiaCon = copia, env, lista, agente, ladoDeLaPieza = null, tokenFile = null }) {
  const { caso, dir: dirCaso } = entrada;
  let corrector, arbol, casa, bin, args, fd = null;
  const sesion = crypto.randomUUID();
  const tarea = historia.nombre || historia.task.slice(0, 40);
  const limpiar = () => {
    if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* ya cerrado */ } fd = null; }
    for (const d of [arbol, casa]) if (d) fs.rmSync(d, { recursive: true, force: true });
  };
  try {
    corrector = require(path.join(dirCaso, historia.corrector));
    arbol = armarArbol(historia);
    casa = casaDelLaboratorio();
    if (typeof corrector.preparar === 'function') corrector.preparar({ dir: arbol, casa, arnes: copia, sesion, env: Object.assign({}, env) });
    const { sistema, aviso } = caso.pieza ? textosDeLaPieza(caso.pieza, dirCaso, casa, ladoDeLaPieza, copiaCon) : { sistema: null, aviso: null };
    // las guías nombran sus rutas desde el enlace estable del arnés (~/.claude/tycon-harness): en la casa apunta a la copia
    if (caso.pieza) {
      const enlace = require(path.join(TCG, 'scripts', 'setup', 'harness', 'place.js')).placePath(casa);
      fs.mkdirSync(path.dirname(enlace), { recursive: true });
      fs.symlinkSync(copia, enlace, 'dir');
    }
    const settings = path.join(casa, 'resta-settings.json');
    fs.writeFileSync(settings, JSON.stringify(settingsDelLaboratorio({ ganchos: caso.ganchos || [], lista, copia, casa, env, aviso })));
    ({ bin, args } = comandoDelAgente({ task: historia.task, modelo, settings, sesion, agente, sistema }));
    // el token se abre recién acá y se cierra al terminar la corrida: el corredor nunca lo lee
    if (tokenFile) fd = fs.openSync(tokenFile, 'r');
  } catch (e) {
    limpiar();
    return { tarea, medida: false, motivo: `no pude preparar la ejecución: ${e && e.message}` };
  }
  try {
    const r = await lanzar(bin, args, { cwd: arbol, timeoutS: caso.timeout_s || TIMEOUT_POR_DEFECTO_S, fdExtra: fd,
      env: ambienteDelAgente(Object.keys((caso.quitar && caso.quitar.env) || {}), process.env, { casa: tokenFile ? casa : null }) });
    const res = resultadoDe(r.out);
    if (r.code !== 0 || !res || res.is_error || (res.subtype && res.subtype !== 'success')) {
      const ultima = r.err.trim().split('\n').pop();
      const motivo = r.code === null ? `el agente no terminó (${ultima || 'cortado'})`
        : r.code !== 0 || !res ? `el agente salió ${r.code} sin contestar${ultima ? `: ${ultima}` : ''}`
          : `el agente terminó con error (${res.subtype || 'is_error'})`;
      return { tarea, medida: false, motivo };
    }
    let nota;
    try { nota = corrector.corregir({ dir: arbol, toolLog: usosDeHerramientas(r.out), salida: r.out, casa, sesion, arnes: copiaCon, tarea }); }
    catch (e) { return { tarea, medida: false, motivo: `el corrector falló: ${e.message}` }; }
    if (!nota || typeof nota.cumple !== 'boolean') return { tarea, medida: false, motivo: 'el corrector no dijo si cumple (true o false)' };
    const costo = Number(res.total_cost_usd);
    return { tarea, medida: true, cumple: nota.cumple, costo_usd: Number.isFinite(costo) ? costo : null, tokens: tokensDe(res), motivo: nota.motivo || '' };
  } finally {
    limpiar();
  }
}

/** Todos los argumentos de una opción que se repite (`--model a --model b`). */
function argVals(argv, flag) {
  const vals = [];
  argv.forEach((a, i) => { if (a === flag) vals.push(argv[i + 1] === undefined || argv[i + 1].startsWith('--') ? null : argv[i + 1]); });
  return vals;
}
const argVal = (argv, flag) => { const v = argVals(argv, flag); return v.length ? v[v.length - 1] : undefined; };

/** El informe, de una vez (temporal y renombre). */
function escribirInforme(informe, resultados, problemas) {
  const ruta = path.resolve(informe);
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  const tmp = `${ruta}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify({ kind: 'prueba-de-resta', ts: new Date().toISOString(), resultados, no_medido: problemas }, null, 2) + '\n');
    fs.renameSync(tmp, ruta);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

const usd = (x) => (x === null ? 'sin costo' : `${x} USD`);
const tokensTexto = (t) => (t === null ? 'sin contar' : `${t.total} (${t.cache_leida} de caché)`);

async function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('subtraction-test.js [--cases <carpeta>] [--case <nombre>] [--model <m>]... [--runs N] [--json <informe>] [--harness <arnés>] [--agent <programa>] [--token-file <archivo>] — ver la cabecera');
    return 0;
  }
  const sinValor = ['--cases', '--case', '--model', '--runs', '--json', '--harness', '--agent', '--token-file'].find((f) => argVals(argv, f).includes(null));
  if (sinValor) { console.error(`resta: ${sinValor} sin valor`); return 2; }
  const arnes = path.resolve(argVal(argv, '--harness') || TCG);
  const dir = argVal(argv, '--cases') || CASOS_POR_DEFECTO;
  const soloCaso = argVal(argv, '--case');
  const runsArg = argVal(argv, '--runs');
  if (runsArg !== undefined && !(/^\d+$/.test(runsArg) && Number(runsArg) >= 1)) { console.error(`resta: --runs no es un entero ≥ 1 («${runsArg}»)`); return 2; }
  const modelosArg = argVals(argv, '--model');
  const informe = argVal(argv, '--json');
  const agente = argVal(argv, '--agent') || null;
  const tokenArg = argVal(argv, '--token-file');
  const tokenFile = tokenArg === undefined ? null : path.resolve(tokenArg);
  if (tokenFile) {
    // el motivo nunca trae el contenido: el corredor no lo lee
    const malo = validarArchivoDelToken(tokenFile);
    if (malo) { console.error(`resta: no uso el token: ${malo}`); return 2; }
  }

  const entradas = cargarCasos(dir, arnes).filter((e) => !soloCaso || e.nombre === soloCaso);
  const problemas = [];
  if (!entradas.length) problemas.push(sanear(`no hay casos en ${dir}${soloCaso ? ` con el nombre ${soloCaso}` : ''}`));
  const invalidos = entradas.filter((e) => !e.validez.ok);
  for (const e of invalidos) problemas.push(`${e.nombre}: caso inválido — ${e.validez.motivo}`);
  if (invalidos.length || !entradas.length) {
    for (const p of problemas) console.error(`resta: no pude medir: ${p}`);
    if (informe) escribirInforme(informe, [], problemas);
    return 2;
  }

  const lista = leerJson(path.join(arnes, 'scripts', 'setup', 'hooks-list.json'), {});
  const resultados = [];
  for (const e of entradas) {
    const { caso } = e;
    const modelos = modelosArg.length ? modelosArg : (caso.models || MODELOS_POR_DEFECTO);
    const n = runsArg ? Number(runsArg) : (caso.runs || RUNS_POR_DEFECTO);
    const k = caso.k === undefined ? caso.historias.length : caso.k;
    const ns = neutralizaciones(caso.quitar);
    let copiaCon = null;
    let copiaSin = null;
    try {
      // las dos copias adentro del try: una que falla a mitad no deja la otra en la carpeta temporal
      try {
        copiaCon = copiarArnes(arnes);
        copiaSin = ns.length ? copiarArnes(arnes, ns) : copiaCon;
      } catch (err) {
        problemas.push(sanear(`${e.nombre}: no pude copiar el arnés — ${err.message}`));
        continue;
      }
      for (const modelo of modelos) {
        const con = [], sin = [];
        for (const historia of caso.historias) {
          for (let i = 0; i < n; i++) {
            con.push(await correrUna({ entrada: e, historia, modelo, copia: copiaCon, env: {}, lista, agente, ladoDeLaPieza: 'con', tokenFile }));
            sin.push(await correrUna({ entrada: e, historia, modelo, copia: copiaSin, copiaCon, env: (caso.quitar && caso.quitar.env) || {}, lista, agente, ladoDeLaPieza: 'sin', tokenFile }));
          }
        }
        const que = caso.pieza ? 'la pieza' : 'el control';
        const ladoSinMedir = [[`con ${que}`, con], [`sin ${que}`, sin]].find(([, rs]) => !rs.some((r) => r.medida));
        if (ladoSinMedir) {
          const motivo = ladoSinMedir[1].map((r) => r.motivo).filter(Boolean)[0] || 'ninguna ejecución se corrigió';
          problemas.push(sanear(`${e.nombre} · ${modelo}: no pude medir ${ladoSinMedir[0]} — ${motivo}`));
          continue;
        }
        const quien = caso.pieza ? { pieza: caso.pieza.nombre } : { control: caso.control };
        const res = Object.assign({ caso: e.nombre }, resumir(Object.assign(quien, { modelo, k, con, sin })));
        resultados.push(res);
        const caen = res.por_tarea.filter((t) => t.cae).map((t) => t.tarea);
        console.log(`resta: ${caso.pieza ? caso.pieza.nombre : caso.control} · ${modelo}: con ${que} ${res.con.cumplieron}/${res.con.corridas} cumplen`
          + ` · sin ${caso.pieza ? 'ella' : 'él'} ${res.sin.cumplieron}/${res.sin.corridas}`
          + ` · tokens con ${tokensTexto(res.con.tokens)}, sin ${tokensTexto(res.sin.tokens)}`
          + ` · costo con ${usd(res.con.costo_usd)}, sin ${usd(res.sin.costo_usd)}`
          + `${caen.length ? ` · caen sin ${que}: ${caen.join(', ')}` : ''}`
          + `${res.sin_medir ? ` · ${res.sin_medir} ejecución(es) sin medir` : ''}`
          + `${res.veredicto ? ` · ${res.veredicto} (hacen falta ${k} por lado)` : ''}`);
      }
    } finally {
      if (copiaCon) fs.rmSync(copiaCon, { recursive: true, force: true });
      if (copiaSin && copiaSin !== copiaCon) fs.rmSync(copiaSin, { recursive: true, force: true });
    }
  }

  for (const p of problemas) console.error(`resta: no pude medir: ${p}`);
  if (informe) escribirInforme(informe, resultados, problemas);
  return problemas.length ? 3 : 0;
}

module.exports = {
  validarCaso, cargarCasos, copiarArnes, casaDelLaboratorio, settingsDelLaboratorio, rutaDelGancho, armarArbol, comandoDelAgente,
  usosDeHerramientas, resumir, ambienteDelAgente, llaveDelControl, main, MODELOS_POR_DEFECTO,
  validarArchivoDelToken, tokensDe, porTarea, textosDeLaPieza, FD_DEL_TOKEN,
};

if (require.main === module) {
  main(process.argv.slice(2))
    .then((c) => { process.exitCode = c; })
    .catch((e) => { console.error(`resta: ${e && e.message}`); process.exitCode = 1; });
}
