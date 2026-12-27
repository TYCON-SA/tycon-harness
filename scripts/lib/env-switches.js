'use strict';
/**
 * env-switches.js — la lista única de las variables de entorno que lee el arnés (`env-switches.json`, al lado).
 *
 * Cada entrada dice qué valores la apagan de verdad (los que toma su lector, no una regla general), quién la lee y cómo
 * (`entorno`: la variable del proceso; `comando`: un freno que la busca en el texto del comando del agente), su clase,
 * si ESC-C1 pide la firma (`firma`), si la revisión de la noche la cuenta como escape (`noche`) y si en la configuración
 * de la herramienta apaga con cualquier valor que no sea 0 ni vacío (`en_configuracion: 'cualquiera'`). Una entrada
 * puede traer su fecha de corte (`enforce_from`): hasta ese día su escape avisa y anota; desde ese día pide la firma, o su
 * escotilla deja de valer (`corteDe`, `antesDelCorte`). `with_modes` dice qué le pasa con los modos de trabajo: los
 * valores que pierde (`drops`) o por qué queda (`stays`); la aplica lib/mode-switches.js del pipeline.
 *
 * La leen `apaga()` (controls-off.js, HARNESS-C2) y la revisión de la noche (runs-review/rules.js). Los dos frenos de
 * bash (ESC-C1 y HARNESS-C1) corren en cada comando y no la leen: una prueba los ata a ella
 * (scripts/tests/env-switches.test.js).
 *
 * También anota el escape de un lector en `bypass.log` (`anotarEscape`): si no puede, lo dice por la salida de error y
 * sigue, porque el registro no traba el trabajo.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const RUTA = path.join(__dirname, 'env-switches.json');

// las clases que apagan o aflojan un control: sólo éstas suman a `apaga()` y a HARNESS-C1
const APAGAN_UN_CONTROL = ['debilita-evidencia', 'kill-switch', 'escape-de-diseno'];

/** `with_modes`: `{ drops: [valores en minúsculas] }` o `{ stays: motivo }` (con `notice`, el arranque avisa que sobra). */
const conModosBienArmado = (w) => Boolean(w) && (w.drops !== undefined
  ? Array.isArray(w.drops) && w.drops.length > 0 && w.drops.every((v) => typeof v === 'string' && v !== '' && v === v.toLowerCase()) && w.stays === undefined
  : typeof w.stays === 'string' && w.stays.trim() !== '');

let cache = null;

/** La lista: `{ ok: true, entradas }`, o `{ ok: false, error }` si falta o no se puede leer. */
function leer({ ruta = RUTA } = {}) {
  if (ruta === RUTA && cache) return cache;
  let r;
  try {
    const datos = JSON.parse(fs.readFileSync(ruta, 'utf8'));
    if (!datos || !Array.isArray(datos.entradas)) throw new Error('no trae «entradas»');
    // una entrada mal armada la invalida entera: los lectores la usan sin más chequeos
    const mal = datos.entradas.find((e) => !e || typeof e.nombre !== 'string' || !Array.isArray(e.apagan) || !Array.isArray(e.lectores)
      || typeof e.clase !== 'string' || typeof e.firma !== 'boolean' || typeof e.noche !== 'boolean');
    if (mal !== undefined) throw new Error(`entrada mal armada: ${mal && mal.nombre ? mal.nombre : JSON.stringify(mal)}`);
    const conModos = datos.entradas.find((e) => e.with_modes !== undefined && !conModosBienArmado(e.with_modes));
    if (conModos) throw new Error(`with_modes mal armado: ${conModos.nombre}`);
    // los nombres que el código nombra y no son una lectura (un ejemplo, una marca, un nombre viejo, la de un hijo),
    // cada uno con su motivo: sin esta parte, cualquier nombre del código tendría que estar en la lista
    const fuera = datos.fuera_de_la_lista === undefined ? [] : datos.fuera_de_la_lista;
    if (!Array.isArray(fuera) || fuera.some((f) => !f || typeof f.nombre !== 'string' || typeof f.por !== 'string' || !f.por.trim())) throw new Error('«fuera_de_la_lista» mal armada: cada una con nombre y por');
    r = { ok: true, entradas: datos.entradas, fuera };
  } catch (e) {
    r = { ok: false, error: e.code || e.message, entradas: [], fuera: [] };
  }
  if (ruta === RUTA) cache = r;
  return r;
}

const entrada = (nombre) => leer().entradas.find((e) => e.nombre === String(nombre).toUpperCase()) || null;
const apagaUnControl = (e) => Boolean(e) && APAGAN_UN_CONTROL.includes(e.clase) && (e.en_configuracion === 'cualquiera' || e.apagan.length > 0);

/**
 * ¿La lista dice que `nombre=valor` apaga un control? `true`/`false` si la variable es de las que apagan; `null` si la
 * lista no la conoce, o la conoce y no apaga nada (manda la regla general de `apaga()`).
 */
function apagaSegunLista(nombre, valor) {
  const e = entrada(nombre);
  if (!apagaUnControl(e)) return null;
  const v = String(valor == null ? '' : valor).trim().toLowerCase();
  if (e.en_configuracion === 'cualquiera') return v !== '' && v !== '0';
  return e.apagan.map((x) => String(x).toLowerCase()).includes(v);
}

const cualquiera = () => leer().entradas.filter((e) => e.en_configuracion === 'cualquiera').map((e) => e.nombre);
const conFirma = () => leer().entradas.filter((e) => e.firma).map((e) => e.nombre);
/**
 * La fecha de corte de una variable (`enforce_from`, `AAAA-MM-DD`): desde ese día su escape pide la firma del dueño, o su
 * escotilla deja de valer. `null` si no la trae o no se puede leer.
 */
function corteDe(nombre) {
  const e = entrada(nombre);
  const f = e && typeof e.enforce_from === 'string' ? e.enforce_from : null;
  return f && /^\d{4}-\d{2}-\d{2}$/.test(f) && !Number.isNaN(Date.parse(`${f}T00:00:00Z`)) ? f : null;
}

/**
 * ¿`ahora` (fecha, milisegundos o texto) cae antes de la fecha de corte de `nombre`, a medianoche UTC? Sin fecha legible,
 * `false`: falla cerrado, y el escape pide la firma igual que desde el corte.
 */
function antesDelCorte(nombre, ahora = new Date()) {
  const f = corteDe(nombre);
  if (!f) return false;
  const t = ahora instanceof Date ? ahora.getTime() : (typeof ahora === 'number' ? ahora : Date.parse(String(ahora)));
  return Number.isFinite(t) && t < Date.parse(`${f}T00:00:00Z`);
}

/** Los escapes que cuenta la revisión de la noche, con los valores que de verdad los activan. */
const escapesDeLaNoche = () => leer().entradas.filter((e) => e.noche).map((e) => ({ nombre: e.nombre, apagan: e.apagan.slice() }));

// ── El inventario: qué variables lee el código ───────────────────────────────────────────────────────────────────────

const NOMBRE = 'TYCON_[A-Z0-9_]+|DOD_BYPASS|STOP_AUTONOMY';
// en .js: process.env.X, process.env['X'], env.X, env['X'] (el `env` inyectado)
const EN_JS = new RegExp(`\\benv(?:\\.(${NOMBRE})\\b|\\[\\s*['"](${NOMBRE})['"]\\s*\\])`, 'g');
// en .js, por una constante del archivo: `const X = 'TYCON_…'` (o "…") y después `env[X]`
const CONSTANTE_JS = new RegExp(`\\bconst\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*(?:'(${NOMBRE})'|"(${NOMBRE})")\\s*[;,\\n]`, 'g');
const EN_JS_POR_CONSTANTE = /\benv\[\s*([A-Za-z_$][\w$]*)\s*\]/g;
// en .js, por una función de ayuda del mismo archivo que lee el entorno con el nombre que recibe (`numEnv('X', 5)`,
// `readVar('X')`, `leerVariable(env, 'X')`): la definición (`const f = (…) =>`, `const f = (() => {`, `function f(`) y,
// en su cuerpo (hasta 12 renglones), una lectura del entorno por un nombre que no es fijo, o una llamada a otra función
// de ayuda del archivo con un nombre que no es fijo (`const numero = (n, d) => Number(readVar(n)) || d`)
const AYUDANTE_JS = /\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*(?:\(\s*\(\s*\)\s*=>\s*\{|(?:async\s*)?\([^)]*\)\s*=>)|\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g;
const CUERPO_QUE_LEE = /process\.env\[\s*[A-Za-z_$]|\benv\[\s*[A-Za-z_$]/;
const escapar = (n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function ayudantesQueLeen(texto) {
  const renglones = texto.split('\n');
  // el cuerpo: el renglón de la definición y los que siguen con sangría, hasta el cierre al margen o la próxima sentencia
  const cuerpoDesde = (desde) => {
    const out = [renglones[desde]];
    for (let i = desde + 1; i < Math.min(renglones.length, desde + 12); i++) {
      const r = renglones[i];
      if (/^[}\])]/.test(r)) { out.push(r); break; }
      if (/^\S/.test(r)) break;
      out.push(r);
    }
    return out.join('\n');
  };
  const definiciones = [...texto.matchAll(AYUDANTE_JS)].map((m) => ({ nombre: m[1] || m[2], cuerpo: cuerpoDesde(texto.slice(0, m.index).split('\n').length - 1) }));
  const out = new Set();
  // dos vueltas alcanzan para la cadena de ayudantes que tiene el arnés (una que llama a otra que lee)
  for (let vuelta = 0; vuelta < 3; vuelta++) {
    const llamaAUno = out.size ? new RegExp(`\\b(?:${[...out].map(escapar).join('|')})\\(\\s*[A-Za-z_$]`) : null;
    for (const d of definiciones) if (!out.has(d.nombre) && (CUERPO_QUE_LEE.test(d.cuerpo) || (llamaAUno && llamaAUno.test(d.cuerpo)))) out.add(d.nombre);
  }
  return out;
}
// en .sh: $X y ${X, y también las formas de .js (el node que un guion lleva adentro lee `process.env.X`)
const EN_SH = new RegExp(`\\$\\{?(${NOMBRE})\\b|\\benv\\.(${NOMBRE})\\b`, 'g');
// en la lista de ganchos del instalador: `optin:X`, la variable con que el instalador decide si registra el gancho
const LISTA_DE_GANCHOS = path.join('scripts', 'setup', 'hooks-list.json');
const EN_GANCHOS = new RegExp(`optin:(${NOMBRE})\\b`, 'g');
const CARPETAS_FUERA = new Set(['.git', 'node_modules', 'tests', '__tests__', 'test', 'controls-bench', 'fixtures']);
// Una prueba fuera de las carpetas de pruebas se llama `*.test.js`; un `test-*.js` suelto es código (lib/test-scope.js).
const esPrueba = (nombre) => /\.test\.[cm]?js$/.test(nombre);

// Las carpetas del código del núcleo. `integrations/` queda afuera (cada integración lleva lo suyo), y también lo que
// otro árbol pone encima del arnés (las historias, las tareas, la evidencia de un repo que lo usa).
const CARPETAS_DEL_NUCLEO = ['scripts', 'skills', 'build'];


/**
 * Recorre los archivos de código del núcleo bajo `raiz` (`.js` y `.sh` fuera de pruebas y del banco, más la lista
 * de ganchos del instalador) y llama `fn({ rel, texto, nombre, ganchos })` por cada uno.
 */
function recorrerNucleo(raiz, fn) {
  const visitar = (dir) => {
    let hijos;
    try { hijos = fs.readdirSync(dir, { withFileTypes: true }); } catch (_e) { return; }
    for (const h of hijos) {
      const p = path.join(dir, h.name);
      if (dir === raiz && !(h.isDirectory() && CARPETAS_DEL_NUCLEO.includes(h.name))) continue;
      if (h.isDirectory()) { if (!CARPETAS_FUERA.has(h.name)) visitar(p); continue; }
      const ganchos = path.relative(raiz, p) === LISTA_DE_GANCHOS;
      if (!ganchos && (!/\.(c|m)?js$|\.sh$/.test(h.name) || esPrueba(h.name))) continue;
      let texto;
      try { texto = fs.readFileSync(p, 'utf8'); } catch (_e) { continue; }
      fn({ rel: path.relative(raiz, p).split(path.sep).join('/'), texto, nombre: h.name, ganchos });
    }
  };
  visitar(raiz);
}

// en .js, una tabla de claves a variables (la clave entre comillas y, como valor, la lista de sus variables) en un archivo
// que lee el entorno por un nombre que no es fijo: la configuración (tycon-config.js) las lee de a una con su clave
const TABLA_JS = new RegExp(`['"][\\w.]+['"]\\s*:\\s*\\[\\s*['"](${NOMBRE})['"]`, 'g');

function lecturas(raiz) {
  const out = new Map();
  recorrerNucleo(raiz, ({ rel, texto, nombre, ganchos }) => {
    const sh = nombre.endsWith('.sh');
    const anotar = (variable) => {
      if (!out.has(variable)) out.set(variable, new Set());
      out.get(variable).add(rel);
    };
    const re = new RegExp(ganchos ? EN_GANCHOS : sh ? EN_SH : EN_JS);
    let m;
    while ((m = re.exec(texto))) anotar(m[1] || m[2] || m[3] || m[4]);
    if (ganchos || sh) return;
    // la variable nombrada por una constante del mismo archivo (`const X = 'TYCON_…'`) y leída con `env[X]`
    const constantes = new Map();
    for (const c of texto.matchAll(new RegExp(CONSTANTE_JS))) constantes.set(c[1], c[2] || c[3]);
    for (const l of texto.matchAll(new RegExp(EN_JS_POR_CONSTANTE))) if (constantes.has(l[1])) anotar(constantes.get(l[1]));
    // la que se lee por una función de ayuda: `f('X')` o `f(env, 'X')`
    const ayudantes = [...ayudantesQueLeen(texto)].map(escapar);
    if (ayudantes.length) {
      const porAyudante = new RegExp(`\\b(?:${ayudantes.join('|')})\\(\\s*(?:[A-Za-z_$][\\w$.]*\\s*,\\s*)?['"](${NOMBRE})['"]`, 'g');
      for (const l of texto.matchAll(porAyudante)) anotar(l[1]);
    }
    if (CUERPO_QUE_LEE.test(texto)) for (const l of texto.matchAll(TABLA_JS)) anotar(l[1]);
  });
  return out;
}

/**
 * Todos los nombres de variables que aparecen en el código del núcleo, leídos o no (también en comentarios y
 * mensajes): nombre → archivos. Cada uno tiene que estar en la lista o en `fuera_de_la_lista`, con su motivo.
 */
function nombresDelNucleo(raiz) {
  const out = new Map();
  recorrerNucleo(raiz, ({ rel, texto, ganchos }) => {
    if (ganchos) return;
    for (const m of texto.matchAll(/\bTYCON_[A-Z0-9_]*[A-Z0-9]\b/g)) {
      if (!out.has(m[0])) out.set(m[0], new Set());
      out.get(m[0]).add(rel);
    }
  });
  return out;
}

/**
 * Lo que la lista no explica: `sinDocumentar`, los nombres del código que no están ni en la lista ni fuera de ella; y
 * `deMas`, los de `fuera_de_la_lista` que ya no aparecen en el código o que también están en la lista.
 */
function sinExplicar({ entradas, fuera }, raiz, nombresDelArbol = nombresDelNucleo(raiz)) {
  const enLista = new Set(entradas.map((e) => e.nombre));
  const anotadas = new Set(fuera.map((f) => f.nombre));
  return {
    sinDocumentar: [...nombresDelArbol.keys()].filter((n) => !enLista.has(n) && !anotadas.has(n)).sort(),
    deMas: fuera.map((f) => f.nombre).filter((n) => enLista.has(n) || !nombresDelArbol.has(n)).sort(),
  };
}

/** Las variables que el código lee y la lista no trae. */
const faltantes = (entradas, lecturasDelArbol) => {
  const nombres = new Set(entradas.map((e) => e.nombre));
  return [...lecturasDelArbol.keys()].filter((n) => !nombres.has(n)).sort();
};

/**
 * Las entradas que nadie lee y no se declaran `sin-lector`. Una de `entorno` se lee si el escaneo la encuentra; una de
 * `comando`, si alguno de sus lectores trae `X=` en su texto (el patrón del freno); una de `nombre` (el lector le pasa
 * el nombre a otra función, o a un proceso que lo lee: `workersFor({ varName: 'X' })`), si alguno de sus lectores la
 * nombra fuera de un comentario.
 */
const nombraFueraDeComentario = (raiz, f, nombre) => {
  try { return fs.readFileSync(path.join(raiz, f), 'utf8').split('\n').some((r) => r.includes(nombre) && !/^\s*(\/\/|\/?\*|#)/.test(r)); } catch (_e) { return false; }
};
function sinLector(entradas, raiz, lecturasDelArbol) {
  const leida = (e) => {
    if (e.lectura === 'comando') {
      return e.lectores.some((f) => { try { return fs.readFileSync(path.join(raiz, f), 'utf8').includes(`${e.nombre}=`); } catch (_e) { return false; } });
    }
    if (e.lectura === 'nombre') return e.lectores.some((f) => nombraFueraDeComentario(raiz, f, e.nombre));
    return lecturasDelArbol.has(e.nombre);
  };
  return entradas.filter((e) => e.clase !== 'sin-lector' && !leida(e)).map((e) => e.nombre).sort();
}

// ── El registro de un escape ─────────────────────────────────────────────────────────────────────────────────────────

const estadoDe = (home) => require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).stateDir(home);
const sesionDe = (env) => env.CLAUDE_CODE_SESSION_ID || env.TYCON_SESSION_ID || env.CODEX_SESSION_ID || null;

/**
 * Anota un escape en `bypass.log`: `{ stateDir | home, sessionId, kind, variable, ...campos }`. Con `unaVez` (una clave),
 * una sola vez por sesión, clave y día (UTC): la marca vive en `<estado>/escapes-anotados/`. Devuelve `true` si escribió,
 * `false` si no pudo (y lo dice por la salida de error) o si ya estaba anotado hoy.
 */
function anotarEscape({ stateDir, home = os.homedir(), sessionId, kind, variable, unaVez, ahora = new Date(), ...campos }) {
  const dir = stateDir || estadoDe(home);
  const ts = ahora.toISOString();
  try {
    fs.mkdirSync(dir, { recursive: true });
    let marca = null;
    if (unaVez && sessionId) {
      const seguro = (s) => String(s).replace(/[^A-Za-z0-9._-]/g, '_');
      marca = path.join(dir, 'escapes-anotados', `${seguro(kind)}-${seguro(sessionId)}-${seguro(unaVez)}-${ts.slice(0, 10)}`);
      fs.mkdirSync(path.dirname(marca), { recursive: true });
      // La marca se toma antes de escribir, y de una sola vez: dos procesos a la par no anotan el mismo escape dos veces.
      try { fs.writeFileSync(marca, '', { flag: 'wx' }); } catch (e) { if (e.code === 'EEXIST') return false; throw e; }
    }
    const r = require('./signature-log.js').appendEscape(dir, { ts, sessionId: sessionId || null, kind, variable, ...campos });
    const viejo = r.errors.find((f) => f.file === 'bypass.log');
    for (const f of r.errors) if (f !== viejo) process.stderr.write(`⚠️  no pude anotar el escape ${variable} en ${f.file} (${f.code})\n`);
    if (viejo) {
      if (marca) { try { fs.unlinkSync(marca); } catch (_e) { /* la marca sin línea sólo pierde el aviso de hoy */ } }
      throw Object.assign(new Error(viejo.code), { code: viejo.code });
    }
    return true;
  } catch (e) {
    process.stderr.write(`⚠️  no pude anotar el escape ${variable} en bypass.log (${e.code || e.message})\n`);
    return false;
  }
}

/** ¿Corre dentro de una CI? Azure DevOps (`TF_BUILD`, que Azure pone como `True`) o GitHub (`GITHUB_ACTIONS`). */
const esCI = (env = process.env) => /^true$/i.test(String(env.TF_BUILD || '').trim()) || /^true$/i.test(String(env.GITHUB_ACTIONS || '').trim());

module.exports = { RUTA, APAGAN_UN_CONTROL, leer, entrada, apagaUnControl, apagaSegunLista, cualquiera, conFirma, escapesDeLaNoche, corteDe, antesDelCorte,
  lecturas, faltantes, sinLector, nombresDelNucleo, sinExplicar, anotarEscape, sesionDe, esCI };
