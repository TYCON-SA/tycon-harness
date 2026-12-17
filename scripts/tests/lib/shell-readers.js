'use strict';
/**
 * scripts/tests/lib/shell-readers.js — los lectores de comandos del arnés, llevados a una misma forma para compararlos
 * contra el corpus (`scripts/tests/fixtures/shell-corpus.jsonl`) y contra el parser de referencia (`shfmt --to-json`).
 *
 * No se unifica el código de los lectores: se unifica la verdad esperada. Cada adaptador llama al partidor que el lector
 * ya tiene y devuelve `{ segmentos: [{ palabras: [...] }] }`, o `{ ilegible: true }` cuando el lector dice que no sabe
 * (una comilla sin cerrar, un `null`). Si el lector tira, el adaptador tira: tirar no es «ilegible».
 *
 * La comparación mira la PROYECCIÓN que todos los lectores comparten (`proyectar`): las palabras de cada comando simple,
 * sin comillas, sin redirecciones, sin los cuerpos de los heredocs, sin comentarios y sin los signos que abren o cierran
 * un grupo. Una palabra con una expansión (`$x`, `$(…)`, `` `…` ``, `<(…)`) no se compara: cada lector la guarda a su
 * modo. Los comandos de adentro de una sustitución son segmentos `anidado` del corpus: un lector puede listarlos o no.
 *
 * El parser de referencia sólo se usa acá, en pruebas: ningún freno lo carga.
 */
const path = require('path');
const fs = require('fs');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const desde = (...p) => require(path.join(ROOT, ...p));

// ── la proyección común ──────────────────────────────────────────────────────────────────────────────
// Una redirección que trae su destino pegado (`>f`, `2>&1`, `&>/dev/null`, `<<EOF`, `<<<x`) o sola (`>`, `2>`).
const REDIRECCION_PEGADA = /^(?:[0-9]+|&|\{[A-Za-z_][A-Za-z0-9_]*\})?(?:>>?\|?|>&|<<<|<<-?|<>|<&|<)/;
const REDIRECCION_SOLA = /^(?:[0-9]+|&|\{[A-Za-z_][A-Za-z0-9_]*\})?(?:>>?\|?|>&|<<<|<<-?|<>|<&|<)$/;
const GRUPO = new Set(['(', ')', '{', '}', '((', '))', ';;', 'then', 'do', 'done', 'fi', 'else', 'elif', 'esac', '!']);
const EXPANDE = /[$`]|^[<>]\(/;
const MARCA_DE_HEREDOC = /^__HEREDOC__$/;
// Lo que abre un comando compuesto: no es un comando, aunque un lector lo deje como primera palabra de un segmento.
const PALABRA_CLAVE_DELANTE = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', 'time']);
// Un segmento que es la cabecera de un `for` o de un `case` (`for f in a b`, `case $x in`): no corre nada.
const CABECERA = new Set(['for', 'select', 'case']);
// Una asignación cuyo valor es una sustitución o un arreglo, que un lector corta en `X=` o `a=(-S`.
const ASIGNACION_CORTADA = /^[A-Za-z_][A-Za-z0-9_]*=(?:\(.*)?$/s;

function proyectarPalabras(palabras) {
  const out = [];
  let i = 0;
  while (i < palabras.length && PALABRA_CLAVE_DELANTE.has(palabras[i])) {
    if (palabras[i] === 'time' && palabras[i + 1] === '-p') i++;
    i++;
  }
  if (CABECERA.has(palabras[i])) return [];
  for (; i < palabras.length; i++) {
    let w = palabras[i];
    if (typeof w !== 'string') continue;
    if (ASIGNACION_CORTADA.test(w)) continue;
    if (w === '#' || /^#/.test(w)) break; // un comentario termina el comando
    if (REDIRECCION_SOLA.test(w)) { i++; continue; } // el operador y su destino
    if (REDIRECCION_PEGADA.test(w)) continue;
    if (MARCA_DE_HEREDOC.test(w)) continue;
    // los signos de un grupo pegados a una palabra (`(cd`, `ls)`, `a;`): un lector que no los separa los deja pegados
    while (/^[({]/.test(w) && w.length > 1 && !/^\(\(/.test(w)) w = w.slice(1);
    // un signo escapado (`\\;` de `find -exec`) es una palabra, no un grupo
    while (/[)};]$/.test(w) && !/\\[)};]$/.test(w) && w.length > 1 && !/\$\(|`|\$\{|\(/.test(w)) w = w.slice(0, -1);
    if (GRUPO.has(w)) continue;
    if (EXPANDE.test(w)) continue;
    if (w === '') continue;
    out.push(w);
  }
  return out;
}

/** La proyección de una lectura: los segmentos con palabras, sin los vacíos. */
function proyectar(lectura) {
  return (lectura.segmentos || [])
    .map((s) => ({ palabras: proyectarPalabras(s.palabras), anidado: !!s.anidado }))
    .filter((s) => s.palabras.length > 0);
}

const sinBarraSuelta = (w) => w.replace(/\\(.)/gs, '$1');
/**
 * Una palabra leída contra la esperada. Lo esperado trae las barras como las deja el shell: una barra que queda es una
 * citada (`'C:\x'`) y tiene que estar igual. Donde el shell ya las sacó (`C:\x` sin comillas da `C:x`), unos lectores
 * la sacan y otros la dejan para quien llama: ahí se tolera que la dejen.
 */
const palabraIgual = (esperada, leida) => esperada === leida || (!esperada.includes('\\') && sinBarraSuelta(leida) === esperada);
const igual = (a, b) => a.length === b.length && a.every((x, i) => palabraIgual(x, b[i]));

/**
 * Compara una lectura con lo esperado. Devuelve null si coinciden, o el motivo. Los segmentos `anidado` de lo esperado
 * pueden faltar en la lectura, o estar en cualquier lugar: cada lector los lista a su modo.
 */
function comparar(esperado, obtenido, { estricto = false } = {}) {
  const e = proyectar(esperado);
  const o = proyectar(obtenido);
  if (estricto) {
    // la referencia: los mismos segmentos, anidados incluidos, en el mismo orden
    const clave = (s) => JSON.stringify([s.palabras, s.anidado]);
    if (e.length === o.length && e.every((s, i) => clave(s) === clave(o[i]))) return null;
    return { esperado: e.map((s) => s.palabras), obtenido: o.map((s) => s.palabras) };
  }
  const arriba = e.filter((s) => !s.anidado).map((s) => s.palabras);
  const anidados = e.filter((s) => s.anidado).map((s) => s.palabras);
  const quedan = o.map((s) => s.palabras).filter((p) => {
    const k = anidados.findIndex((a) => igual(a, p));
    if (k < 0) return true;
    anidados.splice(k, 1);
    return false;
  });
  if (quedan.length === arriba.length && quedan.every((p, i) => igual(arriba[i], p))) return null;
  return { esperado: arriba, obtenido: quedan };
}

// ── los adaptadores ──────────────────────────────────────────────────────────────────────────────────
const deTextos = (textos, partir) => ({ segmentos: textos.map((t) => ({ palabras: partir(t) })) });

/**
 * El lector común y su copia del freno de producción: `segmentos`, y en cada uno `parseSimpleCommand`, que aparta las
 * asignaciones y las redirecciones; cada palabra, sin comillas, con `tokens`.
 */
function comun(modulo) {
  return (cmd) => {
    const sp = modulo();
    const sinComillas = (w) => sp.tokens(w).join(' ');
    return deTextos(sp.segmentos(cmd).map((s) => s.texto), (t) => {
      const c = sp.parseSimpleCommand(t);
      return [...(c.reserved || []), ...c.assignments.map((a) => `${a.name}${a.op}${sinComillas(a.raw)}`), ...c.words.map(sinComillas)];
    });
  };
}

/** Las fichas de un segmento de `fichasDePlataforma`: sólo las palabras, sin los operadores. */
const textoDeFicha = (f) => (f && f.op === undefined ? (f.texto !== undefined ? f.texto : f.valor) : undefined);

const ADAPTADORES = {
  'shell-parse': comun(() => desde('scripts', 'lib', 'shell-parse.js')),
  'shell-parse-copia-produccion': comun(() => desde('scripts', 'production', 'guard-libs', 'lib', 'shell-parse.js')),
  'command-tokens': (cmd) => {
    const ct = desde('scripts', 'lib', 'command-tokens.js');
    return { segmentos: ct.segmentos(cmd).map((s) => ({ palabras: s.map(textoDeFicha).filter((x) => x !== undefined) })) };
  },
  'command-reader': (cmd) => {
    const cr = desde('integrations', 'github', 'scripts', 'command-reader.js');
    return { segmentos: cr.segmentosConCorte(cmd).map((s) => ({ palabras: s.fichas.map(textoDeFicha).filter((x) => x !== undefined) })) };
  },
  'bash-gate-words': (cmd) => {
    const w = desde('skills', 'tycon-pipeline', 'scripts', 'lib', 'bash-gate-words.js');
    return deTextos(w.splitSegments(cmd), (t) => w.palabrasDelComando(t));
  },
  'marker-command': (cmd) => {
    const mc = desde('skills', 'tycon-pipeline', 'scripts', 'lib', 'marker-command.js');
    const r = mc.tramos(cmd);
    if (r.abierta) return { ilegible: true };
    const segs = r.tramos.map((t) => ({ palabras: t.palabras.filter((p) => !p.redir).map((p) => (p.literal ? p.texto : '$(…)')) }));
    for (const s of r.subs || []) {
      const sub = ADAPTADORES['marker-command'](typeof s === 'string' ? s : s.texto || '');
      if (sub.segmentos) for (const x of sub.segmentos) segs.push({ palabras: x.palabras, anidado: true });
    }
    return { segmentos: segs };
  },
  'save-brake': (cmd) => {
    const sb = desde('skills', 'tycon-pipeline', 'scripts', 'lib', 'save-brake.js');
    const sp = desde('scripts', 'lib', 'shell-parse.js');
    return deTextos(sp.segmentos(cmd).map((s) => s.texto), (t) => sb.palabrasDelShell(t));
  },
  'stash-guard': (cmd) => {
    const sg = desde('skills', 'tycon-pipeline', 'scripts', 'lib', 'stash-guard.js');
    const sp = desde('scripts', 'lib', 'shell-parse.js');
    return deTextos(sp.segmentos(cmd).map((s) => s.texto), (t) => sg.palabras(t));
  },
  'chained-add': (cmd) => {
    const ca = desde('skills', 'tycon-pipeline', 'scripts', 'lib', 'chained-add.js');
    const segs = ca.segmentar(cmd);
    if (!segs) return { ilegible: true };
    const out = [];
    for (const s of segs) {
      if (s.seg.trim() === '') continue;
      const p = ca.palabras(s.seg);
      if (!p) return { ilegible: true };
      out.push({ palabras: p });
    }
    return { segmentos: out };
  },
  'on-deprecated-edit': (cmd) => {
    const de = desde('skills', 'tycon-pipeline', 'scripts', 'on-deprecated-edit.js');
    return deTextos(de.comandos(cmd), (t) => de.palabras(t));
  },
};

// ── el parser de referencia ─────────────────────────────────────────────────────────────────────────
/** La ruta del parser de referencia, o null si no está en el PATH que se le pasa. */
function buscarShfmt(env = process.env) {
  // se recorre el PATH acá: con un PATH recortado puede faltar `which`, y eso no es lo mismo que faltar shfmt
  const win = process.platform === 'win32';
  const nombres = win ? ['shfmt.exe', 'shfmt'] : ['shfmt'];
  for (const dir of String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean)) {
    for (const n of nombres) {
      const p = path.join(dir, n);
      try { if (fs.statSync(p).isFile()) { if (!win) fs.accessSync(p, fs.constants.X_OK); return p; } } catch (_) { /* no está acá */ }
    }
  }
  return null;
}

// shfmt deja el texto de un literal como está escrito: las barras se sacan acá, como las saca el shell
const sinBarras = (s) => s.replace(/\\\n/g, '').replace(/\\(.)/gs, '$1');
const sinBarrasEnDobles = (s) => s.replace(/\\\n/g, '').replace(/\\([\\"$`])/g, '$1');
const ANSI_C = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };
/** El texto de un `$'…'`, como lo decodifica bash. */
function decodificarAnsiC(s) {
  return s.replace(/\\(x[0-9A-Fa-f]{1,2}|[0-7]{1,3}|u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8}|c.|.)/gs, (m, e) => {
    if (/^x/.test(e)) return String.fromCharCode(parseInt(e.slice(1), 16));
    if (/^[0-7]/.test(e)) return String.fromCharCode(parseInt(e, 8) & 0xff);
    if (/^[uU]/.test(e)) return String.fromCodePoint(parseInt(e.slice(1), 16));
    if (/^c/.test(e)) return String.fromCharCode(e.charCodeAt(1) & 0x1f);
    return ANSI_C[e] !== undefined ? ANSI_C[e] : m;
  });
}

/** Una palabra del árbol de shfmt: su texto sin comillas, o el texto crudo si lleva una expansión. */
function palabraDeShfmt(w, fuente) {
  let out = '';
  let expande = false;
  const parte = (p, enDobles) => {
    switch (p.Type) {
      case 'Lit': out += enDobles ? sinBarrasEnDobles(p.Value || '') : sinBarras(p.Value || ''); break;
      case 'SglQuoted': out += p.Dollar ? decodificarAnsiC(p.Value || '') : (p.Value || ''); break;
      case 'DblQuoted': for (const q of p.Parts || []) parte(q, true); break;
      default: expande = true;
    }
  };
  for (const p of w.Parts || []) parte(p, false);
  if (!expande) return out;
  return fuente.slice(w.Pos.Offset, w.End.Offset);
}

/** Una asignación delante de un comando: `NOMBRE=valor`, con el valor sin comillas; un arreglo, crudo. */
function asignacionDeShfmt(a, fuente) {
  if (a.Array || a.Index || !a.Name) return fuente.slice(a.Pos.Offset, a.End.Offset);
  return `${a.Name.Value}${a.Append ? '+=' : '='}${a.Value ? palabraDeShfmt(a.Value, fuente) : ''}`;
}

/** Los comandos de adentro de las sustituciones de una palabra. */
function sustitucionesDe(nodo, fuente, segs) {
  if (!nodo || typeof nodo !== 'object') return;
  if (Array.isArray(nodo)) { for (const x of nodo) sustitucionesDe(x, fuente, segs); return; }
  if ((nodo.Type === 'CmdSubst' || nodo.Type === 'ProcSubst') && nodo.Stmts) {
    const antes = segs.length;
    recorrer(nodo.Stmts, fuente, segs);
    for (let i = antes; i < segs.length; i++) segs[i].anidado = true;
    return;
  }
  for (const k of Object.keys(nodo)) if (k !== 'Pos' && k !== 'End') sustitucionesDe(nodo[k], fuente, segs);
}

function recorrer(stmts, fuente, segs) {
  for (const st of stmts || []) {
    comando(st.Cmd, fuente, segs);
    // un heredoc sin comillas en su palabra corre sus `$(…)`; una redirección a `$(…)` también
    sustitucionesDe(st.Redirs, fuente, segs);
  }
}

function comando(c, fuente, segs) {
  if (!c) return;
  switch (c.Type) {
    case 'CallExpr': {
      const palabras = [];
      for (const a of c.Assigns || []) palabras.push(asignacionDeShfmt(a, fuente));
      for (const w of c.Args || []) palabras.push(palabraDeShfmt(w, fuente));
      segs.push({ palabras });
      sustitucionesDe([c.Assigns, c.Args], fuente, segs);
      break;
    }
    case 'BinaryCmd': recorrer([c.X], fuente, segs); recorrer([c.Y], fuente, segs); break;
    case 'Subshell': case 'Block': recorrer(c.Stmts, fuente, segs); break;
    case 'IfClause':
      // el `else` y cada `elif` vienen como otro IfClause en `Else`, a veces sin su tipo
      for (let r = c; r; r = r.Else) { recorrer(r.Cond, fuente, segs); recorrer(r.Then, fuente, segs); }
      break;
    case 'WhileClause': recorrer(c.Cond, fuente, segs); recorrer(c.Do, fuente, segs); break;
    case 'ForClause': recorrer(c.Do, fuente, segs); break;
    case 'CaseClause': for (const it of c.Items || []) recorrer(it.Stmts, fuente, segs); break;
    case 'FuncDecl': recorrer([c.Body], fuente, segs); break;
    case 'TimeClause': case 'CoprocClause': recorrer([c.Stmt], fuente, segs); break;
    default: segs.push({ palabras: [fuente.slice(c.Pos.Offset, c.End.Offset)], forma: c.Type });
  }
}

/** Lo que lee la referencia: `{ segmentos }`, `{ ilegible, error }` si shfmt no lo acepta. */
function referencia(cmd, shfmt) {
  const r = spawnSync(shfmt, ['--to-json', '-ln', 'bash'], { input: cmd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) return { ilegible: true, error: String(r.stderr).trim().split('\n')[0] };
  const arbol = JSON.parse(r.stdout);
  const segs = [];
  // shfmt cuenta los desplazamientos en bytes: la fuente se recorta como bytes
  const fuente = { slice: (a, b) => Buffer.from(cmd, 'utf8').subarray(a, b).toString('utf8') };
  recorrer(arbol.Stmts, fuente, segs);
  return { segmentos: segs };
}

// ── el corpus y el inventario ───────────────────────────────────────────────────────────────────────
const CORPUS = path.join(ROOT, 'scripts', 'tests', 'fixtures', 'shell-corpus.jsonl');
const INVENTARIO = path.join(ROOT, 'scripts', 'tests', 'fixtures', 'shell-readers.json');

function leerCorpus(archivo = CORPUS) {
  return fs.readFileSync(archivo, 'utf8').split('\n').map((l, i) => ({ l, n: i + 1 })).filter((x) => x.l.trim())
    .map(({ l, n }) => { const o = JSON.parse(l); o.renglon = n; return o; });
}

const leerInventario = (archivo = INVENTARIO) => JSON.parse(fs.readFileSync(archivo, 'utf8'));

module.exports = { ADAPTADORES, proyectar, proyectarPalabras, comparar, buscarShfmt, referencia, leerCorpus, leerInventario, CORPUS, INVENTARIO };
