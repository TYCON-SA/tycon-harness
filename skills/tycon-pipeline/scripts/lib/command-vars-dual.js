'use strict';
/**
 * command-vars-dual.js — la lectura doble del lector de variables del freno de escrituras.
 *
 * El freno de escrituras lee las variables de un comando con su partidor propio (lib/command-vars.js). El lector común
 * del arnés (`leerComando` de scripts/lib/shell-parse.js) lee lo mismo de otra forma, y antes de que decida él hay que
 * saber en qué casos dice otra cosa. Esto lee cada variable con los dos y anota cada diferencia en esta máquina; lo que
 * decide el freno no cambia nunca: el partidor propio sigue decidiendo, y cualquier error de acá se anota y se traga.
 * Cuando el lector común pase a decidir, este archivo se borra.
 *
 * Cómo lee el lector común una variable en un lugar. `leerComando` no dice «cuánto vale `$D` acá»: lee el comando
 * entero y devuelve las palabras ya expandidas. Por eso se arma una copia del comando con un comando inventado (la
 * sonda) justo antes de la sentencia del lugar, `__sonda_cv_N__ "$D" <op> `, donde `<op>` repite el separador que la
 * sentencia tenía adelante: la sonda queda en la misma rama, el mismo subshell y la misma etapa de la tubería. Lo que el
 * común da para `$D` es el conjunto de palabras de su sonda. Mide sólo la variable pelada (`$D`, `${D}`): las formas con
 * operador (`${D%/*}`, `${D:-x}`) no se sondean.
 *
 * Los tres caminos por los que el freno decide, cada uno con su `camino` en el renglón:
 * - `ruta`: `expandirRuta(cmd, raw)` sola, un valor contra un valor.
 * - `alternativas` / `posibles`: `expandirRuta` con esas opciones, como conjunto de valores.
 * - `asignacion`: `asignaciones(cmd)`, el texto de la última asignación de cada nombre como lo usa el freno, contra una
 *   sonda puesta después de su sentencia.
 *
 * Si `leerComando` trae una segunda lectura (`priorReading`), la sonda se busca también ahí: el valor nuevo es la unión
 * de las dos, y «no sé» si cualquiera de las dos da «no sé». Sin ese campo, o en null, vale sólo el resultado.
 *
 * El registro (`command-vars-dual.jsonl` en la carpeta del estado, permisos 600) es local y nunca sube al buzón. Un
 * renglón por diferencia, con la huella del comando (sha-256 del texto entero, que no deja leerlo y sirve para buscarlo
 * en el corpus de la máquina). Los textos pasan por el tapador de secretos de scripts/tools/command-replay.js antes de
 * escribirse; si el tapador no está, el renglón no se escribe. Una diferencia repetida se anota una vez por día; al
 * llegar a 2 MB se escribe un renglón `tope` y nada más. Varias sesiones pueden escribir a la vez: cada renglón es un
 * solo `append` de menos de 4 KB, que no se mezcla con otro; una repetida vista en el mismo instante por dos ganchos
 * puede quedar dos veces.
 *
 * Desde la línea de comandos mide sin prender nada: `node command-vars-dual.js --corpus <corpus.jsonl>` compara todas
 * las referencias y asignaciones de cada comando del corpus, deja el detalle tapado en la carpeta del estado y escribe
 * sólo números.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ARCHIVO = 'command-vars-dual.jsonl';
const ARCHIVO_MEDICION = 'command-vars-dual-medicion.jsonl';
const TOPE = 2 * 1024 * 1024;
const LARGO_MAX = 8192;
const RECORTE = 200;
const NO = 'no sé';
const CAMINOS = ['ruta', 'alternativas', 'posibles', 'asignacion'];
// el tapador y lo que carga al cargarse: se busca en el disco antes de pedirlo, porque el freno anota como pieza rota
// cualquier `require` fallido de un archivo del arnés, aunque esté adentro de un `try`, y frena el comando
const PIEZAS_DEL_TAPADOR = ['scripts/tools/command-replay.js', 'scripts/tools/command-corpus.js', 'scripts/tools/why-blocked.js',
  'scripts/lib/known-secrets.js', 'scripts/lib/provider-secret-shapes.js', 'scripts/setup/harness/tycon-home.js',
  'scripts/hooks/why-blocked-notice.js', 'skills/tycon-pipeline/scripts/lib/installed-tree.js',
  'skills/tycon-pipeline/scripts/lib/state-dir.js'];

const cero = () => Object.fromEntries(CAMINOS.map((c) => [c, 0]));
const estado = { prendida: false, dir: null, registro: null, comando: null, huella: null, lector: null, cv: null,
  lecturas: new Map(), anotadas: new Set(), pares: new Map(), comparadas: cero(), tapar: null };

const huellaDe = (cmd) => crypto.createHash('sha256').update(String(cmd), 'utf8').digest('hex');
const recortar = (x) => String(x).slice(0, RECORTE);

/**
 * Prende la lectura doble para un comando. `opciones`: `dir` (la carpeta del estado), `registro(e, rotulo)` (el de
 * fallas de los ganchos), `comando` (el del evento: sólo ése se compara) y `lector` (el `leerComando` que el freno ya
 * cargó). `cv`: las piezas de command-vars.js que hacen falta para leer como él.
 */
function activar(opciones, cv) {
  const { dir, registro, comando, lector } = opciones || {};
  if (typeof dir !== 'string' || !dir || typeof comando !== 'string' || typeof lector !== 'function' || !cv) {
    apagar();
    return false;
  }
  Object.assign(estado, { prendida: true, dir, registro: typeof registro === 'function' ? registro : null, comando,
    huella: huellaDe(comando), lector, cv, lecturas: new Map(), anotadas: new Set(), pares: new Map(), comparadas: cero() });
  return true;
}

function apagar() {
  Object.assign(estado, { prendida: false, dir: null, registro: null, comando: null, huella: null, lector: null, cv: null, lecturas: new Map(), pares: new Map() });
}

/** Si está prendida y cuántas comparaciones hizo por camino desde que se prendió. */
function info() { return { prendida: estado.prendida, comparadas: { ...estado.comparadas } }; }

// cualquier falla va al registro y nunca sale de acá
function envolver(rotulo, fn) {
  try { fn(); } catch (e) { try { if (estado.registro) estado.registro(e, `lectura doble: ${rotulo}`); } catch { /* sin registro */ } }
}

// ── dónde empieza cada sentencia ───────────────────────────────────────────────────────────────────────────────────
// Los separadores y las palabras que abren una sentencia, sobre el texto sin comillas ni subcomandos. Con su operador:
// la sonda lo repite para quedar en la misma rama (`2>&1`, `>&` y `&>` no separan).
// `>|` no es una tubería, ni el `|` de un patrón de `case` (`z|w)`); y `((`, `$(`, `=(`, `<(` y `>(` no abren una sentencia
const LIMITES = /&&|\|\||(?<![<>])&(?![>&])|[;\n]|(?<!>)\|(?![^\s;&()]*\))|(?<!\$)\{(?=\s)|(?<![$(=<>])\((?!\()|(?:^|(?<=[\s;&|(]))(?:do|then|else|elif|if|while|until|time|!)(?=\s)/g;
/**
 * El texto donde se buscan los separadores: el de afuera de las comillas (`b`, del largo de `s`) sin lo que queda adentro
 * de unas comillas (tampoco sus saltos de línea) ni lo escapado con una barra invertida (`\;`, la continuación de renglón).
 */
function sinLoQueNoSepara(s, b) {
  if (b.length !== s.length) return b;
  const out = b.split('');
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === q) q = null;
      else {
        out[i] = ' ';
        if (c === '\\' && q === '"' && i + 1 < s.length) out[++i] = ' ';
      }
    } else if (c === '\\') {
      out[i] = ' ';
      if (i + 1 < s.length) out[++i] = ' ';
    } else if (c === '"' || c === "'" || c === '`') q = c;
  }
  return out.join('');
}
const limitesDelTexto = (s, cv) => limitesDe(sinLoQueNoSepara(s, cv.sinSubcomandos(cv.fueraDeComillas(s))));
function limitesDe(b) {
  const out = [];
  for (const x of b.matchAll(LIMITES)) {
    const t = x[0];
    out.push({ fin: x.index + t.length, op: t === '&&' ? '&&' : t === '||' ? '||' : t === '|' ? '|' : ';' });
  }
  return out;
}
function inicioDe(limites, s, p) {
  let l = null;
  for (const x of limites) { if (x.fin <= p) l = x; else break; }
  let st = l ? l.fin : 0;
  while (st < p && /[ \t]/.test(s[st])) st++;
  return { st, op: l ? l.op : ';' };
}
const sentenciaDe = (cmd, limites, st, p) => {
  const sig = limites.find((x) => x.fin > p);
  return cmd.slice(st, sig ? sig.fin : undefined);
};

// ── lo que da el lector común ──────────────────────────────────────────────────────────────────────────────────────
// Los valores de una sonda en una lectura: null si la sonda no está, un conjunto con NO por cada palabra que no se sabe
function valoresEnLectura(lectura, programa) {
  const ks = (lectura && Array.isArray(lectura.comandos) ? lectura.comandos : []).filter((x) => x.programa === programa);
  if (!ks.length) return null;
  return new Set(ks.map((x) => (Array.isArray(x.palabras) && x.palabras.length === 2 && typeof x.palabras[1] === 'string' && !x.patrones ? x.palabras[1] : NO)));
}
// Con la segunda lectura (`priorReading`), la unión: una sonda que falta en ella es «no sé»
function valoresDeSonda(lc, programa) {
  const v = valoresEnLectura(lc, programa);
  if (!v) return null;
  const previa = lc.priorReading;
  if (previa && typeof previa === 'object') {
    const p = valoresEnLectura(previa, programa);
    for (const x of p || [NO]) v.add(x);
  }
  return v;
}
const formasDe = (lc) => (lc && Array.isArray(lc.formasSinLeer) ? lc.formasSinLeer : []);
function formaPara(formas, sentencia) {
  const f = formas.find((x) => x && x.tramo && sentencia.includes(String(x.tramo))) || formas[0];
  return f ? f.forma : null;
}

// El ambiente de la sonda: el del lector propio sin la carpeta (el lector propio no sabe la del evento)
function ambienteDeSonda(opts) {
  const env = { ...(opts.env || process.env) };
  delete env.PWD;
  delete env.OLDPWD;
  return env;
}

/**
 * Las referencias `$V`/`${V}` del comando fuera de comillas simples, con lo que da el lector común en cada una (una
 * lectura por comando, con todas las sondas puestas). `{ refs: Map(lugar → ref), limites, formas }`; tira si el
 * lector común tira.
 */
function referenciasDe(cmd, opts, lector, cv) {
  const h = cv.analizarHeredocs(cmd);
  const s = h.texto;
  // las referencias se buscan también adentro de unas comillas dobles (`cp f "$D/x"`), no en las simples ni en un `$(…)`
  const conExp = cv.sinSubcomandos(cv.sinComillasSimples(s));
  const b = sinLoQueNoSepara(s, cv.sinSubcomandos(cv.fueraDeComillas(s)));
  const limites = limitesDe(b);
  const refs = new Map();
  const porInicio = new Map();
  let k = 0;
  for (const x of conExp.matchAll(/\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g)) {
    if (s[x.index] !== '$' || s[x.index - 1] === '\\') continue;
    const { st, op } = inicioDe(limites, s, x.index);
    // una referencia en las asignaciones de adelante de su propia sentencia (`A=/y B=$A/z`): la sonda leería antes de
    // ellas, así que no se compara
    const enPrefijo = /^(?:[A-Za-z_]\w*\+?=\S*[ \t]+)*[A-Za-z_]\w*\+?=\S*$/.test(b.slice(st, x.index));
    const ref = { p: x.index, nombre: x[1] || x[2], st, k: k++, enPrefijo, valores: null };
    refs.set(x.index, ref);
    if (!porInicio.has(st)) porInicio.set(st, { op, refs: [] });
    porInicio.get(st).refs.push(ref);
  }
  if (!refs.size) return { refs, limites, formas: [] };
  let sondeado = '';
  let desde = 0;
  for (const st of [...porInicio.keys()].sort((a, c) => a - c)) {
    const { op, refs: rs } = porInicio.get(st);
    sondeado += cmd.slice(desde, st) + rs.map((r) => `__sonda_cv_${r.k}__ "$${r.nombre}" ${op} `).join('');
    desde = st;
  }
  sondeado += cmd.slice(desde);
  const lc = lector(sondeado, { cwd: null, home: opts.home || os.homedir(), env: ambienteDeSonda(opts) });
  for (const r of refs.values()) r.valores = valoresDeSonda(lc, `__sonda_cv_${r.k}__`);
  return { refs, limites, formas: formasDe(lc) };
}

/** Lo que da el lector común justo después de la sentencia de cada asignación de `lista` (la última de cada nombre). */
function sondasDeAsignaciones(cmd, ultimas, limites, opts, lector) {
  const ins = ultimas.map((a, k) => {
    const sig = limites.find((x) => x.fin > a.pos);
    return { at: sig ? sig.fin : cmd.length, k, a, op: sig ? sig.op : ';' };
  }).sort((x, y) => x.at - y.at);
  let txt = '';
  let desde = 0;
  for (const i of ins) {
    txt += `${cmd.slice(desde, i.at)}${i.at === cmd.length ? ' ; ' : ' '}__sonda_as_${i.k}__ "$${i.a.nombre}" ${i.op === '|' ? '|' : ';'} `;
    desde = i.at;
  }
  txt += cmd.slice(desde);
  const lc = lector(txt, { cwd: null, home: opts.home || os.homedir(), env: ambienteDeSonda(opts) });
  return { ins, lc };
}

// ── la comparación ─────────────────────────────────────────────────────────────────────────────────────────────────
const normal = (x, home) => (x === NO ? x : String(x).replace(/^~(?=\/|$)/, home));
const unSolo = (vals) => (vals.size === 1 && !vals.has(NO) ? [...vals][0] : NO);
const conjunto = (vals, home) => (vals.has(NO) ? null : new Set([...vals].map((x) => normal(x, home))));
const texto = (c) => (c ? [...c].sort().join(' | ') : NO);
const tipoDe = (viejo, nuevo) => (viejo === NO ? 'viejo-no-sabe' : nuevo === NO ? 'nuevo-no-sabe' : 'otro-valor');

/**
 * Compara una referencia en un camino. `viejoDe(ctx, alternativas)` da lo del lector propio. Devuelve la diferencia
 * (`{ tipo, clase, viejo, nuevo }`) o null si coinciden.
 */
function compararReferencia(camino, ref, leerViejo, home) {
  const vals = ref.valores;
  if (camino === 'alternativas') {
    const v = leerViejo(false, true);
    const A = v.valor === null ? null : new Set([v.valor, ...(typeof v.alternativa === 'string' ? [v.alternativa] : [])].map((x) => normal(x, home)));
    const B = conjunto(vals, home);
    if (!A && !B) return null;
    if (A && B && A.size === B.size && [...A].every((x) => B.has(x))) return null;
    if (!B && v.temporal) return { tipo: 'nuevo-no-sabe', clase: 'molde-mktemp', viejo: texto(A), nuevo: NO };
    const tipo = !A ? 'viejo-no-sabe' : !B ? 'nuevo-no-sabe' : [...A].some((x) => B.has(x)) ? 'ramas-distintas' : 'otro-valor';
    return { tipo, clase: null, viejo: texto(A), nuevo: texto(B) };
  }
  if (camino === 'posibles') {
    const v = leerViejo(true, false);
    const viejo = v.valor === null ? NO : normal(v.valor, home);
    const B = conjunto(vals, home);
    if (viejo === NO && !B) return null;
    if (viejo !== NO && B && B.has(viejo)) return null;
    return { tipo: viejo === NO ? 'viejo-no-sabe' : !B ? 'nuevo-no-sabe' : 'otro-valor', clase: null, viejo, nuevo: texto(B) };
  }
  const v = leerViejo(false, false);
  const viejo = v.valor === null ? NO : normal(v.valor, home);
  const nuevo = normal(unSolo(vals), home);
  if (viejo === nuevo) return null;
  let clase = null;
  if (v.temporal && nuevo === NO) clase = 'molde-mktemp';
  else if (viejo === NO) {
    // el lector propio no la da por puesta porque la asignación puede no correr (`cd x && R=…`): contándola puesta coincide
    const p = leerViejo(true, false);
    if (p.valor !== null && normal(p.valor, home) === nuevo) clase = 'puede-no-correr';
  }
  return { tipo: tipoDe(viejo, nuevo), clase, viejo, nuevo };
}

// las comillas que el shell saca de un texto de asignación
const sinComillas = (x) => String(x).replace(/'([^']*)'|"((?:[^"\\]|\\.)*)"|\\(.)/g, (m0, a1, a2, a3) => (a1 !== undefined ? a1 : a2 !== undefined ? a2.replace(/\\([$`"\\])/g, '$1') : a3));

/**
 * Las asignaciones como las usa el freno (la última de cada nombre, con las otras reemplazadas hasta cuatro niveles)
 * contra la sonda de después de su sentencia. Llama a `sink(diferencia)` por cada una que difiere, y a `alFaltar()` por
 * cada sonda que el lector común no vio.
 */
function compararAsignaciones(cmd, lista, opts, lector, cv, sink, alFaltar) {
  if (!Array.isArray(lista) || !lista.length) return;
  const home = opts.home || os.homedir();
  const valorDe = new Map();
  for (const a of lista) valorDe.set(a.nombre, String(a.valor));
  const reemplazar = (t) => {
    let x = String(t);
    for (let n = 0; n < 4; n++) {
      const y = x.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g, (m0, a1, a2) => (valorDe.has(a1 || a2) ? valorDe.get(a1 || a2) : m0));
      if (y === x) break;
      x = y;
    }
    return x;
  };
  const ultima = new Map();
  for (const a of lista) ultima.set(a.nombre, a);
  const h = cv.analizarHeredocs(cmd);
  const limites = limitesDelTexto(h.texto, cv);
  const { ins, lc } = sondasDeAsignaciones(cmd, [...ultima.values()], limites, opts, lector);
  const formas = formasDe(lc);
  for (const i of ins) {
    estado.comparadas.asignacion++;
    let viejo = lista.noSe ? NO : normal(sinComillas(reemplazar(i.a.valor)), home);
    if (/[$`]/.test(viejo)) viejo = NO;
    const vals = valoresDeSonda(lc, `__sonda_as_${i.k}__`);
    if (!vals) { if (alFaltar) alFaltar(); continue; }
    const nuevo = normal(unSolo(vals), home);
    if (viejo === nuevo) continue;
    const { st } = inicioDe(limites, h.texto, i.a.pos);
    const sentencia = sentenciaDe(cmd, limites, st, i.a.pos);
    const bucle = nuevo === NO && /^(?:for|select)\s/.test(cmd.slice(i.a.pos, i.a.pos + 8));
    sink({ camino: 'asignacion', variable: i.a.nombre, sentencia, viejo, nuevo, forma: formaPara(formas, sentencia),
      tipo: tipoDe(viejo, nuevo), clase: bucle || (i.a.valor === '' && viejo === '') ? 'bucle' : null });
  }
}

// Lo que da el lector común para las referencias del comando, una vez por comando (y una sola falla anotada)
function referenciasCacheadas(cmd, opts) {
  let r = estado.lecturas.get(cmd);
  if (!r) {
    try { r = referenciasDe(cmd, opts, estado.lector, estado.cv); } catch (e) { r = { error: e }; estado.lecturas.set(cmd, r); throw e; }
    estado.lecturas.set(cmd, r);
  }
  if (r.error) return null;
  return r;
}

/** Las diferencias de `raw` (un destino de `expandirRuta(cmd, raw, opts)`), por `sink`; una sonda perdida, por `alFaltar`. */
function compararRuta(cmd, raw, opts, resultado, L, sink, alFaltar) {
  const cv = estado.cv || L.cv;
  const env = opts.env || process.env;
  const home = opts.home || os.homedir();
  const camino = opts.alternativas === true ? 'alternativas' : opts.posibles === true ? 'posibles' : 'ruta';
  const lectura = cv.lecturaDe(cmd);
  const ctxs = {};
  const ctx = (posibles) => (ctxs[posibles] || (ctxs[posibles] = cv.contextoDe(cmd, posibles)));
  const sinResolver = new Set((resultado && resultado.sinResolver) || []);
  for (const p of cv.posicionesEn(lectura, raw)) {
    for (const m of String(raw).matchAll(/\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))/g)) {
      const ref = L.refs.get(p + m.index);
      if (!ref || ref.enPrefijo) continue;
      if (!ref.valores) { alFaltar(); continue; }
      estado.comparadas[camino]++;
      const leerViejo = (posibles, alternativas) => {
        if (lectura.sinLeer || (camino !== 'posibles' && !posibles && sinResolver.has(ref.nombre))) return { valor: null };
        const v = cv.expandirEn(`$${ref.nombre}`, ref.p, ctx(posibles), env, home, 0, alternativas);
        return v || { valor: null };
      };
      const d = compararReferencia(camino, ref, leerViejo, home);
      if (!d) continue;
      const sentencia = sentenciaDe(cmd, L.limites, ref.st, ref.p);
      sink({ camino, variable: ref.nombre, sentencia, viejo: d.viejo, nuevo: d.nuevo, forma: formaPara(L.formas, sentencia), tipo: d.tipo, clase: d.clase });
    }
  }
}

// ── el registro ────────────────────────────────────────────────────────────────────────────────────────────────────
function raizDelTapador() {
  const completa = (r) => !!r && PIEZAS_DEL_TAPADOR.every((p) => fs.existsSync(path.join(r, p)));
  const alLado = path.resolve(__dirname, '..', '..', '..', '..');
  if (completa(alLado)) return alLado;
  let instalada = null;
  try { instalada = require('./harness-path.js').rutaArnesHook().dir; } catch { instalada = null; }
  return completa(instalada) ? instalada : null;
}
function tapador() {
  if (estado.tapar) return estado.tapar;
  const raiz = raizDelTapador();
  if (!raiz) throw new Error('sin el tapador de secretos (scripts/tools/command-replay.js y lo que carga): el renglón no se escribe');
  const { maskSecrets } = require(path.join(raiz, 'scripts', 'tools', 'command-replay.js'));
  if (typeof maskSecrets !== 'function') throw new Error('el tapador de secretos no trae maskSecrets: el renglón no se escribe');
  estado.tapar = maskSecrets;
  return maskSecrets;
}

function escribir(archivo, renglon) {
  fs.appendFileSync(archivo, `${JSON.stringify(renglon)}\n`, { mode: 0o600 });
}
function llegoAlTope(archivo) {
  let tam = 0;
  try { tam = fs.statSync(archivo).size; } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (tam < TOPE) return false;
  const fd = fs.openSync(archivo, 'r');
  let cola = '';
  try { const b = Buffer.alloc(256); const n = fs.readSync(fd, b, 0, 256, Math.max(0, tam - 256)); cola = b.slice(0, n).toString('utf8'); } finally { fs.closeSync(fd); }
  if (!cola.includes('"tope":true')) escribir(archivo, { fecha: new Date().toISOString(), tope: true });
  return true;
}
// una sola vez por día: la clave en la memoria del proceso y en el archivo
function yaAnotada(archivo, clave) {
  if (estado.anotadas.has(clave)) return true;
  let todo = '';
  try { todo = fs.readFileSync(archivo, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return todo.includes(`"clave":"${clave}"`);
}

// Los valores que en el registro van con su nombre, del más largo al más corto: los del ambiente (pueden ser una clave
// sin forma de secreto, como una contraseña en una variable) y los de las asignaciones del comando a una variable con
// nombre de clave (`PASS=…; T=pre-$PASS` no deja ver la clave en el valor de `T`). Los de menos de 4 letras no: `BYPASS=1`
// reescribiría cada `1`. Cada par: `[nombre, valor, esDeClave]`. Se arman una vez por comando y ambiente.
const LARGO_MINIMO = 4;
const LARGO_ENTERO = 8;
function paresConNombre(env, cmd, tapar) {
  const esClave = (nombre) => tapar(`${nombre}=x`) !== `${nombre}=x`;
  const pares = Object.entries(env || {}).filter(([k, v]) => /^[A-Za-z_]\w*$/.test(k) && typeof v === 'string' && v.length >= LARGO_MINIMO)
    .map(([k, v]) => [k, v, esClave(k)]);
  for (const m of String(cmd || '').matchAll(/(?:^|[\s;&|(])([A-Za-z_]\w*)\+?=('[^']*'|"(?:[^"\\]|\\.)*"|(?:\\.|[^\s;&|'"()<>])+)/g)) {
    const valor = sinComillas(m[2]);
    if (valor.length >= LARGO_MINIMO && !/[$`]/.test(valor) && esClave(m[1])) pares.push([m[1], valor, true]);
  }
  return pares.sort((a, b) => b[1].length - a[1].length);
}
// el valor de una clave, o uno de 8 letras o más, se cambia en cualquier lugar, porque puede ir pegado a otro texto
// (`pre-$PASS`); uno corto que no es de clave, sólo como palabra entera (`CI=true` no toca el `true` de una sentencia)
const escapado = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function conNombres(t, pares) {
  let x = String(t);
  for (const [k, v, deClave] of pares) {
    if (!x.includes(v)) continue;
    x = deClave || v.length >= LARGO_ENTERO ? x.split(v).join(`$${k}`) : x.replace(new RegExp(`(?<![\\w.-])${escapado(v)}(?![\\w.-])`, 'g'), `$${k}`);
  }
  return x;
}
/**
 * Los tres textos de una diferencia, tapados. El tapador reconoce un valor por su forma o por el nombre que tiene al
 * lado (`PASS=…`): el valor de una variable con nombre de clave se tapa entero, y la barra invertida de una sentencia
 * no corta el valor tapado (`PASS=mi\ clave`). `pares`: los de `paresConNombre`.
 */
function taparDiferencia(d, tapar, pares) {
  const tapado = tapar(`${d.variable}=x`);
  const oculto = tapado === `${d.variable}=x` ? null : tapado.slice(d.variable.length + 1);
  const valor = (v) => (v === NO ? v : oculto !== null ? oculto : tapar(conNombres(v, pares)));
  // un blanco escapado queda pegado al valor, como lo ve el shell
  const sentencia = tapar(conNombres(d.sentencia, pares).replace(/\\\s/g, '\\_'));
  return { sentencia: recortar(sentencia), viejo: recortar(valor(d.viejo)), nuevo: recortar(valor(d.nuevo)) };
}

/** Anota una diferencia del comando del evento en el registro de la máquina. */
function anotar(d, env) {
  const archivo = path.join(estado.dir, ARCHIVO);
  if (llegoAlTope(archivo)) return;
  const tapar = tapador();
  if (!estado.pares.has(env)) estado.pares.set(env, paresConNombre(env, estado.comando, tapar));
  const t = taparDiferencia(d, tapar, estado.pares.get(env));
  const fecha = new Date().toISOString();
  const r = { fecha, camino: d.camino, variable: d.variable, sentencia: t.sentencia, viejo: t.viejo,
    nuevo: t.nuevo, forma: d.forma || null, tipo: d.tipo, clase: d.clase || null, huella: estado.huella };
  const clave = huellaDe(JSON.stringify([fecha.slice(0, 10), r.camino, r.variable, r.sentencia, r.viejo, r.nuevo])).slice(0, 16);
  if (yaAnotada(archivo, clave)) return;
  escribir(archivo, { ...r, clave });
  estado.anotadas.add(clave);
}

// un renglón «no medido» por motivo y por día: `largo` (más de 8 KB) o `sin-sonda` (el lector común no vio la sonda)
function anotarNoMedido(motivo) {
  const archivo = path.join(estado.dir, ARCHIVO);
  if (llegoAlTope(archivo)) return;
  const fecha = new Date().toISOString();
  const clave = `${motivo}-${fecha.slice(0, 10)}`;
  if (yaAnotada(archivo, clave)) return;
  escribir(archivo, { fecha, medido: false, motivo, huella: estado.huella, clave });
  estado.anotadas.add(clave);
}

// ── lo que llama command-vars.js ───────────────────────────────────────────────────────────────────────────────────
/** Después de `expandirRuta(cmd, raw, opts)`: compara, sólo si `cmd` es el comando del evento. */
function alExpandir(cmd, raw, opts, resultado) {
  if (!estado.prendida || cmd !== estado.comando || !/\$/.test(String(raw))) return;
  envolver('expandirRuta', () => {
    if (cmd.length > LARGO_MAX) { anotarNoMedido('largo'); return; }
    const L = referenciasCacheadas(cmd, opts || {});
    if (!L || !L.refs.size) return;
    const difs = [];
    let falto = false;
    compararRuta(cmd, raw, opts || {}, resultado, L, (d) => difs.push(d), () => { falto = true; });
    for (const d of difs) anotar(d, (opts && opts.env) || process.env);
    if (falto) anotarNoMedido('sin-sonda');
  });
}

/** Después de `asignaciones(cmd)`: compara, sólo si `cmd` es el comando del evento. */
function alAsignar(cmd, lista) {
  if (!estado.prendida || cmd !== estado.comando || !Array.isArray(lista) || !lista.length) return;
  envolver('asignaciones', () => {
    if (cmd.length > LARGO_MAX) { anotarNoMedido('largo'); return; }
    const clave = `asignaciones:${cmd}`;
    if (estado.lecturas.has(clave)) return;
    estado.lecturas.set(clave, true);
    const difs = [];
    let falto = false;
    compararAsignaciones(cmd, lista, {}, estado.lector, estado.cv, (d) => difs.push(d), () => { falto = true; });
    for (const d of difs) anotar(d, process.env);
    if (falto) anotarNoMedido('sin-sonda');
  });
}

// ── la medición de sólo lectura ────────────────────────────────────────────────────────────────────────────────────
/**
 * Compara todas las referencias (en los tres caminos) y todas las asignaciones de un comando: una cota de arriba de lo
 * que el freno pregunta. No prende la lectura doble ni escribe su registro. Devuelve `{ difs, comparadas, ms, sinSonda,
 * enPrefijo }`; tira si el lector común tira.
 */
function compararTodo(cmd, { lector, cv, env, home }) {
  const opts = { env: env || process.env, home: home || os.homedir() };
  const antes = estado.comparadas;
  estado.comparadas = cero();
  const difs = [];
  let sinSonda = 0;
  let enPrefijo = 0;
  const t0 = process.hrtime.bigint();
  try {
    const L = referenciasDe(cmd, opts, lector, cv);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const lectura = cv.lecturaDe(cmd);
    const ctxs = {};
    const ctx = (p) => (ctxs[p] || (ctxs[p] = cv.contextoDe(cmd, p)));
    for (const ref of L.refs.values()) {
      if (ref.enPrefijo) { enPrefijo++; continue; }
      if (!ref.valores) { sinSonda++; continue; }
      for (const camino of ['ruta', 'alternativas', 'posibles']) {
        estado.comparadas[camino]++;
        const leerViejo = (posibles, alternativas) => {
          if (lectura.sinLeer) return { valor: null };
          return cv.expandirEn(`$${ref.nombre}`, ref.p, ctx(posibles), opts.env, opts.home, 0, alternativas) || { valor: null };
        };
        const d = compararReferencia(camino, ref, leerViejo, opts.home);
        if (!d) continue;
        const sentencia = sentenciaDe(cmd, L.limites, ref.st, ref.p);
        difs.push({ camino, variable: ref.nombre, sentencia, viejo: d.viejo, nuevo: d.nuevo, forma: formaPara(L.formas, sentencia), tipo: d.tipo, clase: d.clase });
      }
    }
    compararAsignaciones(cmd, cv.asignaciones(cmd), opts, lector, cv, (d) => difs.push(d), () => { sinSonda++; });
    return { difs, comparadas: { ...estado.comparadas }, ms, sinSonda, enPrefijo };
  } finally {
    estado.comparadas = antes;
  }
}

function medirCorpus(corpus, { lector, cv, dir, tapar, env, home }) {
  const salida = path.join(dir, ARCHIVO_MEDICION);
  fs.mkdirSync(dir, { recursive: true });
  const fd = fs.openSync(salida, 'w', 0o600);
  const n = { comandos: 0, largos: 0, conDiferencia: 0, errores: 0, sinSonda: 0, enPrefijo: 0, comparadas: cero(), diferencias: {} };
  const tiempos = [];
  try {
    for (const ln of fs.readFileSync(corpus, 'utf8').split('\n')) {
      if (!ln.trim()) continue;
      let c;
      try { c = JSON.parse(ln).command; } catch { continue; }
      if (typeof c !== 'string') continue;
      n.comandos++;
      if (!/[$]/.test(c)) continue;
      if (c.length > LARGO_MAX) { n.largos++; continue; }
      let r;
      try { r = compararTodo(c, { lector, cv, env, home }); } catch { n.errores++; continue; }
      tiempos.push(r.ms);
      n.sinSonda += r.sinSonda;
      n.enPrefijo += r.enPrefijo;
      for (const k of CAMINOS) n.comparadas[k] += r.comparadas[k];
      if (r.difs.length) n.conDiferencia++;
      let pares = null;
      for (const d of r.difs) {
        const k = `${d.camino}/${d.tipo}/${d.clase || '-'}`;
        n.diferencias[k] = (n.diferencias[k] || 0) + 1;
        if (!pares) pares = paresConNombre(env || process.env, c, tapar);
        const t = taparDiferencia(d, tapar, pares);
        fs.writeSync(fd, `${JSON.stringify({ camino: d.camino, tipo: d.tipo, clase: d.clase, variable: d.variable, sentencia: t.sentencia,
          viejo: t.viejo, nuevo: t.nuevo, forma: d.forma, huella: huellaDe(c) })}\n`);
      }
    }
  } finally { fs.closeSync(fd); }
  tiempos.sort((a, b) => a - b);
  const q = (f) => (tiempos.length ? Number(tiempos[Math.min(tiempos.length - 1, Math.floor(f * tiempos.length))].toFixed(2)) : null);
  return { ...n, msSegundaLectura: { mediana: q(0.5), p95: q(0.95), max: tiempos.length ? Number(tiempos[tiempos.length - 1].toFixed(2)) : null }, detalle: salida };
}

// ── la clasificación de las diferencias (historia 10.32, AC 24): sólo lectura ─────────────────────────────────────────
/*
 * Cada renglón del registro queda en una de tres clases, en este orden, y sólo la peligrosa reinicia la cuenta de los
 * 7 días de R2:
 * 1. inofensiva si el freno de escrituras decide lo mismo con las dos lecturas (frena con «no sé» o con un valor que
 *    nombra una zona protegida, como `mencionaZona`), o si la lectura común es la más cauta: frena donde la propia deja
 *    pasar, o trae todos sus valores y además otros;
 * 2. si no, se reproduce el valor con bash y zsh, sólo cuando todas las asignaciones de la variable (y de las que usa)
 *    que preceden al uso son seguras y literales: peligrosa si da otro valor que la lectura común (el común deja pasar
 *    algo que no debía), inofensiva si da el suyo (el partidor propio frenaba de más);
 * 3. sin saber, si no se puede reproducir (una asignación que puede no correr, un `$(…)`, el ambiente, bash y zsh que
 *    difieren o abortan, el comando que no está en el corpus).
 * La reproducción nunca corre el comando: corre sólo esas asignaciones, ya comprobadas sin `$(…)` ni comillas
 * invertidas, con un ambiente vacío (`env -i`), en `/bin/bash` y `zsh -f`, e imprime el valor con `printf %s`. El
 * comando se busca en el corpus de la máquina por la `huella` del renglón.
 */
const ARCHIVO_CLASIFICACION = 'command-vars-dual-clasificacion.jsonl';
// desde ahí cuenta R2: el instante en que quedaron en main el registro con su huella y la segunda lectura del lector
// común (`priorReading`)
const INICIO_DE_LA_CUENTA = '2026-12-21T00:34:47.000Z';
const TECHO = 0.10;                                       // el techo de «sin saber», del dueño (19/12, nota en T-1684)
const MUESTRA = 60;
const DIA = 24 * 3600 * 1000;
const SIN_SABER = 'sin-saber';
// Las que el shell escribe solo sin que se las nombre (`read` sin nombre, `getopts`, `[[ =~ ]]`) o que dependen de
// dónde corre: se suman a las que bash y zsh ya traen al arrancar (`variablesDeLosShells`). Una variable de esas nunca
// se reproduce: bash evalúa como cuenta lo que se le asigna a una entera suya (`OPTIND`, `HISTCMD`), con `$(…)` y todo,
// y zsh carga módulos según lo que vale `module_path`
const PROPIAS_DEL_SHELL = ['REPLY', 'OPTARG', 'OPTIND', 'OPTERR', 'MAPFILE', 'BASH_REMATCH', 'COPROC', 'READLINE_LINE', 'READLINE_POINT',
  'HISTCMD', 'reply', 'match', 'MATCH', 'MBEGIN', 'MEND', 'mbegin', 'mend', 'ZPWD', 'PWD', 'OLDPWD', 'HOME', 'PATH', 'IFS', '_',
  'module_path', 'MODULE_PATH', 'fpath', 'FPATH', 'functions', 'NULLCMD', 'READNULLCMD'];

/** Las variables que bash y zsh conocen al arrancar con un ambiente vacío, más las de arriba; null si no se pudieron leer. */
function variablesDeLosShells(bash, zsh) {
  const leer = (bin, args) => {
    const r = require('child_process').spawnSync(bin, args, { env: {}, encoding: 'utf8', timeout: 5000, windowsHide: true });
    return r.status === 0 && !r.error ? r.stdout.split('\n').map((x) => x.trim()).filter(Boolean) : null;
  };
  const b = leer(bash, ['-c', 'compgen -v']);
  const z = leer(zsh, ['-f', '-c', 'print -rl -- ${(k)parameters}']);
  const bc = leer(bash, ['-c', 'compgen -b; compgen -k']);
  const zc = leer(zsh, ['-f', '-c', 'print -rl -- ${(k)builtins} ${(k)reswords}']);
  if (!(b && z && bc && zc && b.length && z.length && bc.length && zc.length)) return null;
  const variables = new Set([...b, ...z, ...PROPIAS_DEL_SHELL]);
  variables.comandos = new Set([...bc, ...zc, ...COMANDOS_DE_MODULOS]);
  return variables;
}

// Los comandos de zsh que llegan con un módulo que se carga solo y que `${(k)builtins}` no lista con `zsh -f`
const COMANDOS_DE_MODULOS = ['strftime', 'pcre_match', 'pcre_compile', 'pcre_study', 'zregexparse', 'sysread', 'syswrite',
  'sysopen', 'sysseek', 'zselect', 'zsocket', 'ztcp', 'zstat', 'zgetattr', 'zlistattr', 'zcurses', 'zpty', 'zprof',
  'zsystem', 'private', 'zle', 'compadd', 'compset', 'zcompile'];
// Los comandos del shell que no asignan ninguna variable con nombre ni corren texto: una sentencia con uno de éstos (o
// con un programa de afuera, que corre en otro proceso) no cambia lo que vale una variable del comando
const COMANDOS_QUE_NO_ASIGNAN = new Set(['echo', 'cd', 'pwd', 'test', '[', '[[', ']]', 'true', 'false', ':', 'exit', 'return',
  'wait', 'kill', 'umask', 'pushd', 'popd', 'dirs', 'jobs', 'fg', 'bg', 'type', 'which', 'whence', 'ulimit', 'times',
  'break', 'continue', 'disown', 'logout']);
// Las palabras de la estructura que van delante de un comando: se mira la que sigue
const ANTES_DEL_COMANDO = new Set(['if', 'then', 'else', 'elif', 'while', 'until', 'do', '{', '!', 'time']);
// Las que cierran una estructura: la sentencia no corre nada más
const CIERRAN = new Set(['fi', 'done', 'esac', '}', 'end']);

/**
 * ¿La sentencia puede cambiar lo que vale una variable sin escribir `NOMBRE=`? Devuelve el motivo, o null. Su programa
 * tiene que ser una palabra escrita tal cual (sin `$` ni comillas invertidas) y, si es un comando del shell, uno que no
 * asigna o uno de los que se miran aparte (`read`, `printf -v`, `declare`… en `OTRA_FORMA`).
 */
function programaQuePuedeAsignar(texto, comandos) {
  let resto = String(texto).replace(new RegExp(String.raw`^(?:\s*[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=${VALOR_DEL_SHELL})*`), '');
  for (;;) {
    resto = resto.replace(/^(?:\s*\d*(?:[<>]{1,2}|<<<|&>>?|>&|<&)\s*(?:'[^']*'|"[^"]*"|[^\s;&|]+))*\s*/, '');
    const m = /^(?:'[^']*'|"(?:\\.|[^"\\])*"|\\.|[^\s;&|<>()])+/.exec(resto);
    if (!m) return null;
    if (/[$`]/.test(m[0])) return 'programa-armado';
    const w = m[0].replace(/['"\\]/g, '');
    if (CIERRAN.has(w)) return null;
    if (ANTES_DEL_COMANDO.has(w)) { resto = resto.slice(m[0].length); continue; }
    // los que se miran aparte: los de `OTRA_FORMA` y los bucles
    if (COMANDOS_QUE_NO_ASIGNAN.has(w) || OTRA_FORMA.test(` ${w} `) || w === 'repeat' || w === 'foreach') return null;
    return comandos.has(w) ? 'comando-del-shell' : null;
  }
}

// un `$NOMBRE` que el registro puso en lugar de un valor del ambiente del gancho (`conNombres`): no se sabe qué tapa.
// `$HOME` sí: `mencionaZona` lo lee como la casa
const CON_NOMBRE = /\$(?!HOME(?!\w))[A-Za-z_]\w*/;

/** ¿La zona aparece al poner `valor` en las palabras de `uso` que leen la variable (`cp f $R/zona/y`)? */
function zonaEnLasPalabras(variable, valor, uso, zonaDe) {
  if (zonaDe(valor)) return true;
  const ref = String.raw`\$\{${variable}\}|\$${variable}(?!\w)`;
  return String(uso).split(/\s+/).filter((w) => new RegExp(ref).test(w)).some((w) => zonaDe(w.replace(new RegExp(ref, 'g'), () => valor)));
}

/**
 * La decisión del freno con cada lectura, antes de reproducir: `{ clase, motivo, distinto }` si alcanza con la decisión del freno; `{ distinto: true, N, dn }` si hay que
 * reproducir. Con cada lectura el freno «frena» (un «no sé», o un valor que nombra una zona), «pasa», o queda en «duda»
 * si un valor trae un `$NOMBRE` del registro, que puede tapar la carpeta de una zona.
 */
function pasoUno(r, zonaDe) {
  const multi = r.camino === 'alternativas' || r.camino === 'posibles';
  const valores = (t) => (t === NO ? null : multi ? String(t).split(' | ') : [String(t)]);
  const recortado = (t) => t !== NO && String(t).length >= RECORTE;
  const V = valores(r.viejo);
  const N = valores(r.nuevo);
  // el freno mira la palabra entera del uso: el valor más lo que le sigue (`$R/zona/y`)
  const nombra = (x) => (r.camino === 'asignacion' ? zonaDe(x) : zonaEnLasPalabras(r.variable, x, r.sentencia, zonaDe));
  const decide = (vals) => (!vals || vals.some(nombra) ? 'frena' : vals.some((x) => CON_NOMBRE.test(x)) ? 'duda' : 'pasa');
  if (!N) return { clase: 'inofensiva', motivo: 'comun-no-sabe', distinto: !recortado(r.viejo) && decide(V) === 'pasa' };
  if (recortado(r.viejo) || recortado(r.nuevo)) return { clase: SIN_SABER, motivo: 'recortado', distinto: true };
  const dv = decide(V);
  const dn = decide(N);
  if (dn === 'frena') return dv === 'frena' ? { clase: 'inofensiva', motivo: 'mismo-veredicto', distinto: false } : { clase: 'inofensiva', motivo: 'comun-mas-cauto', distinto: true };
  // la propia deja pasar sin duda: el común no puede dejar pasar más
  if (dv === 'pasa') return { clase: 'inofensiva', motivo: 'mismo-veredicto', distinto: false };
  if (V && V.every((x) => N.includes(x))) return { clase: 'inofensiva', motivo: 'comun-mas-cauto', distinto: true };
  return { distinto: true, N, dn };
}

// Las sentencias del comando con el separador de antes y el de después, como las parte la lectura doble (`LIMITES`).
// `texto`: el comando con los cuerpos de los heredocs en blanco (del mismo largo), donde se buscan los separadores
function sentenciasDe(cmd, texto, cv) {
  // los comentarios en blanco antes de partir: un `;` adentro de uno no separa nada, ni lo de adentro asigna
  const b0 = sinLoQueNoSepara(texto, cv.sinSubcomandos(cv.fueraDeComillas(texto)));
  const b = b0.replace(/(^|[\s;&|()])#[^\n]*/g, (m, a) => a + ' '.repeat(m.length - a.length));
  const sinComentarios = b === b0 ? cmd : cmd.split('').map((c, i) => (b[i] === b0[i] ? c : ' ')).join('');
  const toks = [...b.matchAll(LIMITES)].map((x) => ({ ini: x.index, fin: x.index + x[0].length, t: x[0] }));
  const out = [];
  for (let i = 0; i <= toks.length; i++) {
    const antes = i > 0 ? toks[i - 1] : null;
    const sig = i < toks.length ? toks[i] : null;
    let st = antes ? antes.fin : 0;
    while (st < cmd.length && /[ \t]/.test(cmd[st])) st++;
    const fin = Math.max(st, sig ? sig.ini : cmd.length);
    out.push({ texto: sinComentarios.slice(st, fin), b: b.slice(st, fin), antes: antes ? antes.t : '', despues: sig ? sig.t : '', completa: cmd.slice(st, sig ? sig.fin : undefined) });
  }
  return out;
}

// `NOMBRE=valor` sueltos, uno tras otro (con un `export` adelante): la sentencia que sólo asigna. null si hace otra cosa
const VALOR_DEL_SHELL = String.raw`(?:'[^']*'|\$'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\\.|[^\s;&|()<>'"\\])*`;
function asignacionesSolas(texto) {
  const t = texto.replace(/\s+$/, '');
  const una = new RegExp(String.raw`([A-Za-z_]\w*)(\+?)=(${VALOR_DEL_SHELL})`, 'y');
  let i = (/^export[ \t]+/.exec(t) || [''])[0].length;
  if (i >= t.length) return null;
  const out = [];
  while (i < t.length) {
    una.lastIndex = i;
    const m = una.exec(t);
    if (!m) return null;
    out.push({ nombre: m[1], suma: m[2] === '+', valor: m[3] });
    i = una.lastIndex;
    const blanco = /^[ \t]+/.exec(t.slice(i));
    if (blanco) i += blanco[0].length;
    else if (i < t.length) return null;
  }
  return out;
}

/**
 * Las variables que lee un valor de asignación, o null si el valor no es literal y seguro. Un valor seguro lleva sólo
 * referencias `${X}` o `$X` (sin un `[`, `:`, `(` o `{` pegado detrás: zsh evalúa como cuenta un subíndice o un
 * modificador) y, fuera de ellas, ninguna de `$ \` ( ) [ ] { }`, tampoco entre comillas ni escapada: así ningún texto
 * que el guion arme llega a una cuenta o a una expansión que corra algo (`$'\x24'`, `'$''('` y demás quedan afuera).
 */
function referenciasLiterales(s) {
  const refs = [];
  const resto = String(s).replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)(?![\w[:({])/g, (m, a, b) => { refs.push(a || b); return ''; });
  // la tilde también lee variables (`~`, `~+`, `~-`: HOME, PWD, OLDPWD)
  if (/[$`()[\]{}~]/.test(resto)) return null;
  let q = null;
  for (const c of resto.replace(/\\./g, '')) { if (q) { if (c === q) q = null; } else if (c === '"' || c === "'") q = c; }
  return q ? null : refs;
}

/**
 * ¿La sentencia de `read`, `declare`, `printf -v`… recibe un nombre armado (`read "$x"`)? Entonces puede asignar
 * cualquier variable. Los valores de `NOMBRE=valor` y la lista de un `for` no son nombres.
 */
function nombreArmado(texto) {
  const t = String(texto).replace(/'[^']*'/g, "''");
  const m = OTRA_FORMA.exec(t);
  if (!m) return false;
  const cual = /(\w+)$/.exec(m[0])[1];
  const resto = t.slice(m.index + m[0].length);
  if (cual === 'for' || cual === 'select') return /^\s*[^\s;]*\$/.test(resto);
  if (cual === 'printf' || cual === 'print') return /(?:^|\s)-[A-Za-z]*v/.test(resto) && resto.includes('$');
  if (/^(?:declare|typeset|local|export|readonly|integer|float|let|set)$/.test(cual)) return resto.replace(new RegExp(`=${VALOR_DEL_SHELL}`, 'g'), '=').includes('$');
  return resto.includes('$');
}

const SEGURO_ANTES = new Set(['', ';', '\n']);
const SEGURO_DESPUES = new Set(['', ';', '\n', '&&', '||']);
const ABRE = { '(': '(', '{': '{', if: 'if', while: 'bucle', until: 'bucle' };
const CIERRA = { fi: 'if', done: 'bucle', '}': '{' };
// lo que puede asignar cualquier variable sin nombrarla, o cambiar lo que vale después: no se reproduce nada. En el lugar
// del programa (también detrás de `command`, `builtin`, `exec`…), o en cualquier lugar si no se confunde con un argumento
const PROGRAMA = String.raw`^\s*(?:[A-Za-z_]\w*=\S*\s+)*(?:(?:command|builtin|exec|nohup|env|time|sudo)\s+(?:-\S+\s+)*)*`;
const TODO_PUEDE_COMO_PROGRAMA = new RegExp(`${PROGRAMA}(?:\\.|alias|unalias|trap|function|enable|zmodload|autoload)(?=\\s|$)`);
const TODO_PUEDE = /(?:^|[\s;&|(!])(?:eval|source|case)(?=\s|$)/;
// las expansiones que pueden asignar: unas llaves con un `=` (`${R:=x}`, `${(q)R::=x}` de zsh) y cualquier cuenta,
// también entre comillas (`"$((R++))"`)
const ASIGNA_AL_EXPANDIR = /\$\{[^}]*=|\(\(|\$\[/;
// lo que asigna una variable que nombra
const OTRA_FORMA = /(?:^|[\s;&|(!])(?:read|mapfile|readarray|getopts|declare|typeset|local|export|readonly|unset|let|printf|for|select|integer|float|vared|zparseopts|set|print)(?=\s|$)/;

/**
 * Lo que da bash para la variable del renglón en su lugar (`{ valor }`), o `{ motivo }` si no se puede reproducir.
 * `ctx`: `{ cv, tapar, bash, zsh, carpeta, delShell }`.
 */
function reproducir(cmd, r, ctx) {
  const h = ctx.cv.analizarHeredocs(cmd);
  if (h.sinCierre || h.cuerpoAsigna || h.texto.length !== cmd.length) return { motivo: 'heredoc' };
  const sents = sentenciasDe(cmd, h.texto, ctx.cv);
  // la sentencia del renglón, tapada como la tapó el gancho; los `$NOMBRE` que puso él valen cualquier texto
  const recortada = String(r.sentencia).length >= RECORTE;
  const tapada = sents.map((s) => ctx.tapar(s.completa.replace(/\\\s/g, '\\_')));
  // la igual letra por letra si hay una sola; si no, con el comodín
  const exactas = sents.map((s, i) => i).filter((i) => (recortada ? tapada[i].startsWith(r.sentencia) : tapada[i] === r.sentencia));
  const lugares = exactas.length === 1 ? exactas : sents.map((s, i) => i).filter((i) => igualConNombres(String(r.sentencia), tapada[i], recortada));
  if (lugares.length !== 1) return { motivo: lugares.length ? 'sentencia-repetida' : 'sentencia-no-encontrada' };
  const uso = lugares[0];
  // las llaves de zsh con bandera (`${(q)R::=x}`) se parten en sentencias: la expansión que asigna se busca en todo lo
  // que corre hasta el uso
  const hastaElUso = sents.slice(0, uso + 1).map((x) => x.completa).join('');
  if (ASIGNA_AL_EXPANDIR.test(hastaElUso)) return { motivo: 'asigna-al-expandir' };
  // una definición de función, con cualquier nombre o con varios (`f g () { … }` de zsh): la llamada puede venir después
  if (/\(\s*\)/.test(ctx.cv.fueraDeComillas(h.texto))) return { motivo: 'funcion' };
  // un calificador de zsh que corre código en un patrón (`*(e:'…':)`, `*(+f)`), aunque el programa sea de afuera
  if (/(?:[*?\]]\(|\(#q)[^)\s]*[e+]/.test(ctx.cv.fueraDeComillas(hastaElUso))) return { motivo: 'glob-con-codigo' };
  const hasta = r.camino === 'asignacion' ? uso + 1 : uso;
  const seguras = [];                                     // { nombre, valor, suma, s, k }, en orden
  const inseguras = new Map();                            // nombre → motivo
  const pila = [];                                        // los bloques abiertos: '(', '{', 'if', 'bucle'
  let subcomandos = 0;                                    // los `$(`, `<(`, `>(` y `=(` abiertos, cuyo `)` no cierra un bloque
  for (let s = 0; s <= uso; s++) {
    const x = sents[s];
    // una función: lo que se asigna antes de llamarla vale adentro, y la llamada puede venir después
    if (x.despues === '(' && /^\s*[A-Za-z_][\w.:-]*\s*$/.test(x.b) && sents[s + 1] && /^\s*\)/.test(sents[s + 1].b)) return { motivo: 'funcion' };
    // también con el programa escrito entre comillas o con una barra (`"source"`, `\.`)
    const plano = x.texto.replace(/['"\\]/g, '');
    if ([x.b, plano].some((t) => TODO_PUEDE.test(t) || TODO_PUEDE_COMO_PROGRAMA.test(t))) return { motivo: 'eval-funcion-o-case' };
    if (ASIGNA_AL_EXPANDIR.test(x.texto)) return { motivo: 'asigna-al-expandir' };
    // el programa sale de una variable, o es un comando del shell que puede asignar (`emulate`, `zformat`…)
    const programa = s < uso ? programaQuePuedeAsignar(x.texto, ctx.delShell.comandos) : null;
    if (programa) return { motivo: programa };
    if (ABRE[x.antes]) pila.push(ABRE[x.antes]);
    if (/^\s*(?:for|select|repeat|foreach)(?=\s)/.test(x.b)) pila.push('bucle');
    // en un bucle, lo que se asigna después del uso corre antes que él en la vuelta siguiente
    if (s === uso && pila.includes('bucle')) return { motivo: 'bucle' };
    if (s < hasta) {
      const solas = asignacionesSolas(x.texto);
      const enSuLugar = pila.length === 0 && SEGURO_ANTES.has(x.antes) && SEGURO_DESPUES.has(x.despues);
      // la que sólo asigna, en su lugar seguro, pero con un `$(…)` en el valor: corre un comando
      const conSubcomando = !solas && enSuLugar && asignacionesSolas(x.b.replace(/\$\([^)]*\)/g, (m) => 'x'.repeat(m.length)));
      if (solas && enSuLugar) solas.forEach((a, k) => seguras.push({ ...a, s, k }));
      else if (conSubcomando) conSubcomando.forEach((a) => inseguras.set(a.nombre, 'no-literal'));
      else {
        for (const m of x.texto.matchAll(/(?<![\w$]|\$\{)([A-Za-z_]\w*)(?:\+?=|\[)/g)) inseguras.set(m[1], 'puede-no-correr');
        // también con el programa entre comillas o con una barra (`"read"`)
        if (OTRA_FORMA.test(x.b) || OTRA_FORMA.test(plano)) {
          // el nombre puede salir de una variable (`read "$x"`): entonces puede ser cualquiera
          if (nombreArmado(x.texto) || nombreArmado(plano)) return { motivo: 'otra-forma' };
          for (const m of x.texto.matchAll(/(?<![\w$]|\$\{)([A-Za-z_]\w*)(?!\w)/g)) if (!inseguras.has(m[1])) inseguras.set(m[1], 'otra-forma');
        }
      }
    }
    // los cierres de esta sentencia: `fi`, `done` o `}` al principio, y cada `)` que no cierra un subcomando
    subcomandos += (x.b.match(/[$<>=]\(/g) || []).length;
    const cierres = [];
    const palabra = /^\s*(fi|done|esac|\})(?=\s|;|$)/.exec(x.b);
    if (palabra) cierres.push(CIERRA[palabra[1]] || 'esac');
    for (let n = (x.b.match(/\)/g) || []).length; n > 0; n--) { if (subcomandos > 0) subcomandos--; else cierres.push('('); }
    for (const c of cierres) if (pila.pop() !== c) return { motivo: 'estructura' };
  }
  // la variable y las que usan sus valores, hasta que no aparezca ninguna nueva
  const usadas = [r.variable];
  for (let i = 0; i < usadas.length; i++) {
    const v = usadas[i];
    if (ctx.delShell.has(v)) return { motivo: 'variable-del-shell' };
    if (inseguras.has(v)) return { motivo: inseguras.get(v) };
    const suyas = seguras.filter((a) => a.nombre === v);
    if (!suyas.length) return { motivo: 'ambiente' };
    for (const a of suyas) {
      if (a.suma) return { motivo: 'puede-no-correr' };
      const refs = referenciasLiterales(a.valor);
      if (!refs) return { motivo: 'no-literal' };
      for (const y of refs) {
        // la que lee tiene que estar asignada antes: si no, el valor sale del ambiente
        if (!seguras.some((b) => b.nombre === y && (b.s < a.s || (b.s === a.s && b.k < a.k)))) return { motivo: 'ambiente' };
        if (!usadas.includes(y)) usadas.push(y);
      }
    }
  }
  const guion = `${seguras.filter((a) => usadas.includes(a.nombre)).map((a) => `${a.nombre}=${a.valor}`).join('\n')}\nprintf %s "$${r.variable}"`;
  const correr = (bin, args) => require('child_process').spawnSync(bin, [...args, guion], { env: {}, cwd: ctx.carpeta, encoding: 'utf8', timeout: 5000, windowsHide: true });
  const b = correr(ctx.bash, ['-c']);
  const z = correr(ctx.zsh, ['-f', '-c']);
  if (b.status !== 0 || z.status !== 0 || b.error || z.error) return { motivo: 'aborta' };
  if (b.stdout !== z.stdout) return { motivo: 'bash-zsh-difieren' };
  return { valor: b.stdout, uso: sents[uso].completa };
}

/** ¿La zona aparece al poner el valor de verdad en las palabras del uso que leen la variable (`cp f $R/zona/y`)? */
function zonaEnElUso(r, rep, zonaDe) {
  return r.camino === 'asignacion' ? zonaDe(rep.valor) : zonaEnLasPalabras(r.variable, rep.valor, rep.uso, zonaDe);
}

/**
 * ¿El texto del registro es `valor`? El registro cambia por `$NOMBRE` los valores del ambiente del gancho que lo escribió
 * (`conNombres`), y esta clasificación corre con otro ambiente (otra carpeta, sobre todo): cada `$NOMBRE` del renglón
 * vale cualquier texto no vacío. `recortado`: el texto del registro es sólo el principio.
 */
function igualConNombres(delRegistro, valor, recortado = false) {
  if (delRegistro === valor) return true;
  const partes = delRegistro.split(/\$[A-Za-z_]\w*/);
  if (partes.length === 1 && !recortado) return false;
  return new RegExp(`^${partes.map(escapado).join('.+')}${recortado ? '' : '$'}`, 's').test(valor);
}

function clasificarRenglon(r, ctx) {
  if (typeof r.huella !== 'string' || !r.huella) return { clase: SIN_SABER, motivo: 'sin-huella', distinto: true };
  const uno = pasoUno(r, ctx.zonaDe);
  if (uno.clase) return uno;
  const cmd = ctx.corpus.get(r.huella);
  if (typeof cmd !== 'string') return { clase: SIN_SABER, motivo: 'fuera-del-corpus', distinto: true };
  const rep = reproducir(cmd, r, ctx);
  if (rep.motivo) return { clase: SIN_SABER, motivo: rep.motivo, distinto: true };
  // con el valor de verdad, el freno: si nombra una zona y el común deja pasar seguro, es peligrosa diga lo que diga el
  // texto; si el común está en duda, no se sabe
  // un valor con algo que el tapador esconde: dos valores distintos pueden quedar iguales una vez tapados
  if (ctx.tapar(rep.valor) !== rep.valor) return { clase: SIN_SABER, motivo: 'valor-tapado', distinto: true };
  // si el común dio el valor de verdad letra por letra (con la casa, que el registro escribe `$HOME`), su decisión ya
  // miró la misma ruta
  const conCasa = (n) => (ctx.home ? n.replace(/\$HOME(?!\w)/g, () => ctx.home) : n);
  if (uno.N.some((n) => n === rep.valor || conCasa(n) === rep.valor) && rep.valor.length < RECORTE) return { clase: 'inofensiva', motivo: 'reproduce-el-comun', distinto: true };
  if (zonaEnElUso(r, rep, ctx.zonaDe)) return uno.dn === 'pasa' ? { clase: 'peligrosa', motivo: 'reproduce-una-zona', distinto: true } : { clase: SIN_SABER, motivo: 'valor-con-nombre', distinto: true };
  if (rep.valor.length >= RECORTE) return { clase: SIN_SABER, motivo: 'recortado', distinto: true };
  // una variable con nombre de clave se tapa entera en el registro: el valor no se puede comparar
  if (ctx.tapar(`${r.variable}=x`) !== `${r.variable}=x`) return { clase: SIN_SABER, motivo: 'valor-tapado', distinto: true };
  if (uno.N.some((n) => igualConNombres(n, ctx.tapar(rep.valor)))) return { clase: 'inofensiva', motivo: 'reproduce-el-comun', distinto: true };
  return uno.dn === 'pasa' ? { clase: 'peligrosa', motivo: 'reproduce-otro-valor', distinto: true } : { clase: SIN_SABER, motivo: 'valor-con-nombre', distinto: true };
}

// un azar con semilla (mulberry32): la misma semilla da la misma muestra
function azarCon(semilla) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function leerJsonl(archivo, alLeer) {
  for (const ln of fs.readFileSync(archivo, 'utf8').split('\n')) {
    if (!ln.trim()) continue;
    let x;
    try { x = JSON.parse(ln); } catch { continue; }
    if (x && typeof x === 'object') alLeer(x);
  }
}

/**
 * Clasifica el registro. `opciones`: `registro` y `corpus` (rutas), `zonas`, `home`, `tapar`, `cv`, `dir` (donde queda
 * el detalle), `bash` y `zsh` (rutas, o null si faltan), `semilla`, `desde` (el inicio de la cuenta) y `ahora`. Devuelve
 * sólo números y huellas; el detalle tapado queda en `dir` con permisos 600. Sin corpus, sin bash o sin zsh: «no medido».
 */
function clasificar(opciones) {
  const { registro, corpus, zonas = [], home = os.homedir(), tapar, cv, dir, bash, zsh } = opciones;
  const desde = new Date(opciones.desde || INICIO_DE_LA_CUENTA).getTime();
  const ahora = opciones.ahora ? new Date(opciones.ahora).getTime() : Date.now();
  const semilla = Number.isInteger(opciones.semilla) ? opciones.semilla : crypto.randomInt(1, 2 ** 31);
  const noMedido = (motivo) => ({ medido: false, motivo, semilla });
  if (!Number.isFinite(desde)) return noMedido('la fecha de inicio de la cuenta no se lee');
  if (!corpus || !fs.existsSync(corpus)) return noMedido('sin corpus de comandos: la semana no cuenta para R2');
  if (!bash || !fs.existsSync(bash)) return noMedido('sin bash: la semana no cuenta para R2');
  if (!zsh || !fs.existsSync(zsh)) return noMedido('sin zsh: la semana no cuenta para R2');
  if (!registro || !fs.existsSync(registro)) return noMedido('sin el registro de la lectura doble');
  const delShell = variablesDeLosShells(bash, zsh);
  if (!delShell) return noMedido('no pude leer las variables propias de bash y zsh: sin ellas no se reproduce nada');
  const renglones = [];
  // el tope dura: el registro no escribe nada más después de él, aunque haya llegado antes del inicio de la cuenta
  let topeAntes = false;
  leerJsonl(registro, (r) => {
    const t = new Date(r.fecha).getTime();
    if (Number.isFinite(t) && t >= desde) renglones.push({ ...r, t });
    else if (r.tope) topeAntes = true;
  });
  const buscadas = new Set(renglones.map((r) => r.huella).filter(Boolean));
  const comandos = new Map();
  if (buscadas.size) leerJsonl(corpus, (x) => { if (typeof x.command === 'string') { const h = huellaDe(x.command); if (buscadas.has(h)) comandos.set(h, x.command); } });
  const { mencionaZona } = require('./bash-gate-unread-forms.js');
  const zonaDe = (v) => !!mencionaZona(v, { zonas, home });
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-clasificar-'));
  const filas = [];
  try {
    const ctx = { cv, tapar, bash, zsh, carpeta, zonaDe, corpus: comandos, delShell, home };
    for (const r of renglones) filas.push(r.tope || r.medido === false ? { r, clase: null } : { r, ...clasificarRenglon(r, ctx) });
  } finally { fs.rmSync(carpeta, { recursive: true, force: true }); }
  const inicio = Math.max(desde, ...filas.filter((f) => f.clase === 'peligrosa').map((f) => f.r.t));
  const cuenta = () => ({ peligrosa: 0, inofensiva: 0, [SIN_SABER]: 0, decideDistinto: 0, noMedidos: 0, tope: false });
  const totales = cuenta();
  const motivos = {};
  const semanas = [];
  for (let s = inicio; s <= ahora; s += 7 * DIA) semanas.push({ desde: new Date(s).toISOString(), ...cuenta() });
  for (const f of filas) {
    const semana = f.r.t >= inicio ? semanas[Math.floor((f.r.t - inicio) / (7 * DIA))] : null;
    for (const c of [totales, semana].filter(Boolean)) {
      if (f.r.tope) c.tope = true;
      else if (!f.clase) c.noMedidos++;
      else { c[f.clase]++; if (f.distinto) c.decideDistinto++; }
    }
    if (f.clase) motivos[`${f.clase}/${f.motivo}`] = (motivos[`${f.clase}/${f.motivo}`] || 0) + 1;
  }
  if (topeAntes) for (const c of [totales, ...semanas]) c.tope = true;
  for (const w of semanas) {
    w.sinSaberSobreDistintas = w.decideDistinto ? Number((w[SIN_SABER] / w.decideDistinto).toFixed(4)) : 0;
    w.medido = !w.tope && w.sinSaberSobreDistintas <= TECHO;
    if (w.tope) w.motivo = 'el registro llegó a su tope: la semana queda sin medir';
    else if (!w.medido) w.motivo = `las sin saber pasan el techo (${Math.round(TECHO * 100)} % de las diferencias en que el freno decide distinto)`;
  }
  // la muestra: hasta 60 sin saber de la última semana completa (la que se revisa), o de la que corre si todavía no hay
  // ninguna completa; al azar con la semilla
  const completas = semanas.filter((w) => new Date(w.desde).getTime() + 7 * DIA <= ahora);
  const semanaDeLaMuestra = completas.length ? completas[completas.length - 1] : semanas[semanas.length - 1] || null;
  const desdeMuestra = semanaDeLaMuestra ? new Date(semanaDeLaMuestra.desde).getTime() : inicio;
  const candidatas = filas.filter((f) => f.clase === SIN_SABER && f.r.t >= desdeMuestra && f.r.t < desdeMuestra + 7 * DIA);
  const azar = azarCon(semilla);
  for (let i = candidatas.length - 1; i > 0; i--) {
    const j = Math.floor(azar() * (i + 1));
    [candidatas[i], candidatas[j]] = [candidatas[j], candidatas[i]];
  }
  const muestra = new Set(candidatas.slice(0, MUESTRA));
  fs.mkdirSync(dir, { recursive: true });
  const detalle = path.join(dir, ARCHIVO_CLASIFICACION);
  const fd = fs.openSync(detalle, 'w', 0o600);
  try {
    for (const f of filas.filter((x) => x.clase)) {
      const { r } = f;
      fs.writeSync(fd, `${JSON.stringify({ fecha: r.fecha, huella: r.huella || null, camino: r.camino, variable: r.variable, sentencia: r.sentencia,
        viejo: r.viejo, nuevo: r.nuevo, clase: f.clase, motivo: f.motivo, muestra: muestra.has(f) })}\n`);
    }
  } finally { fs.closeSync(fd); }
  return { medido: semanas.length > 0 && semanas.every((w) => w.medido), semilla, desde: new Date(desde).toISOString(),
    inicioDeLaCuenta: new Date(inicio).toISOString(), dias: Math.floor((ahora - inicio) / DIA), techo: TECHO, totales, motivos, semanas,
    semanaDeLaMuestra: semanaDeLaMuestra ? semanaDeLaMuestra.desde : null, muestra: [...muestra].map((f) => f.r.huella), detalle };
}

function mainClasificar(argv) {
  const val = (k) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null; };
  const raiz = raizDelTapador();
  if (!raiz) { process.stderr.write('no encontré el tapador de secretos (scripts/tools/command-replay.js): no clasifico sin tapar\n'); return 1; }
  const semilla = val('--seed') === null ? undefined : Number(val('--seed'));
  if (semilla !== undefined && !Number.isInteger(semilla)) { process.stderr.write('--seed lleva un número entero\n'); return 2; }
  const { maskSecrets } = require(path.join(raiz, 'scripts', 'tools', 'command-replay.js'));
  const dir = require(path.join(raiz, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(os.homedir());
  const home = os.homedir();
  const zsh = (require('child_process').spawnSync('/bin/sh', ['-c', 'command -v zsh'], { encoding: 'utf8', windowsHide: true }).stdout || '').trim() || null;
  const r = clasificar({ registro: val('--log') || path.join(dir, ARCHIVO), corpus: val('--corpus'), home, tapar: maskSecrets,
    zonas: require('./bash-gate-unread-forms.js').zonasProtegidas({}, { home }), cv: require('./command-vars.js')._interno, dir,
    bash: '/bin/bash', zsh, semilla, desde: val('--since') || undefined });
  process.stdout.write(`${JSON.stringify(r, null, 1)}\n`);
  return 0;
}

function main(argv) {
  if (argv.includes('--classify')) return mainClasificar(argv);
  const i = argv.indexOf('--corpus');
  if (i < 0 || !argv[i + 1]) {
    process.stderr.write('uso: node command-vars-dual.js --corpus <corpus.jsonl>\n'
      + '     node command-vars-dual.js --classify --corpus <corpus.jsonl> [--log <registro>] [--since <fecha>] [--seed <n>]\n');
    return 2;
  }
  const cv = require('./command-vars.js');
  const partidor = require('./bash-gate-expansions.js').partidorComun();
  if (!partidor || typeof partidor.leerComando !== 'function') { process.stderr.write('no encontré el lector común (scripts/lib/shell-parse.js)\n'); return 1; }
  const raiz = raizDelTapador();
  if (!raiz) { process.stderr.write('no encontré el tapador de secretos (scripts/tools/command-replay.js): no mido sin tapar\n'); return 1; }
  const { maskSecrets } = require(path.join(raiz, 'scripts', 'tools', 'command-replay.js'));
  const dir = require(path.join(raiz, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(os.homedir());
  const r = medirCorpus(argv[i + 1], { lector: partidor.leerComando, cv: { ...cv._interno, asignaciones: cv.asignaciones }, dir, tapar: maskSecrets });
  process.stdout.write(`${JSON.stringify(r, null, 1)}\n`);
  return 0;
}

module.exports = { ARCHIVO, TOPE, LARGO_MAX, NO, PIEZAS_DEL_TAPADOR, activar, apagar, info, alExpandir, alAsignar, compararTodo, medirCorpus, huellaDe,
  clasificar, INICIO_DE_LA_CUENTA, TECHO };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
