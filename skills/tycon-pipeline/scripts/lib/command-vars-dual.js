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

function main(argv) {
  const i = argv.indexOf('--corpus');
  if (i < 0 || !argv[i + 1]) {
    process.stderr.write('uso: node command-vars-dual.js --corpus <corpus.jsonl>\n');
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

module.exports = { ARCHIVO, TOPE, LARGO_MAX, NO, PIEZAS_DEL_TAPADOR, activar, apagar, info, alExpandir, alAsignar, compararTodo, medirCorpus, huellaDe };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
