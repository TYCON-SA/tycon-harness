'use strict';
/**
 * story-move.js — la regla de la mudanza de historias de un repo a otro, en un solo lugar: la usan el portón de CI y el
 * lint de historias del commit.
 *
 * Un producto pasa historias ya cerradas de un repo a otro, con su texto igual. El pedido de la mudanza trae un
 * manifiesto (`.tycon/story-moves/<nombre>.json`, lo arma scripts/tools/story-move-manifest.js) con el repo y el commit
 * de origen y la huella de cada archivo; el dueño del código aprueba ese pedido en la plataforma, y ésa es la firma
 * (guides/ci-gate.md §«La mudanza de historias de otro repo»).
 *
 * `mudanzasDelPedido` decide qué archivos acepta cada manifiesto que el pedido (o el commit) agrega: cada archivo que
 * nombra es nuevo en el repo y tiene su huella; con uno que no, o con un manifiesto que no se lee, no acepta ninguno y
 * deja el hallazgo con su mensaje. `numerosEn` dice qué números de historia ya estaban. Las usan el portón
 * (scripts/ci/tycon-ci-gate.js, con su git) y `mudadasDelIndice`, la mirada del commit que usa el lint de historias
 * para no tratar como «nace» a una historia mudada. scripts/lib/rule-places.json frena otra copia de ellas.
 *
 * `mudadasDelIndice` cuenta como mudada, con los mismos tres pedidos que el portón:
 *   · la nombra un manifiesto que el mismo commit agrega, nueva en el repo y con la huella que dice el manifiesto;
 *   · su número no estaba en el repo antes del commit;
 *   · el commit no trae evidencia suya (`.advisors/dod-runtime/<número>-…`, `.advisors/pipeline-runs/<número>[-…]`) que
 *     el manifiesto no nombre. El portón busca por la clave de la evidencia, que con un número nuevo es el número: acá
 *     se busca por el número, que acepta lo mismo o menos.
 * Falla hacia «no es mudada»: la historia vuelve a sus reglas de siempre.
 *
 * El git se inyecta: `git(args, opts)` devuelve la salida (texto, o bytes con `encoding: 'buffer'`) y lanza si git
 * falla. El portón pasa el suyo; el lint, uno con el índice del commit en curso.
 */
const crypto = require('crypto');
const path = require('path');
const { gitOrThrow } = require('./clean-git-env.js');

// la carpeta de los manifiestos; el nombre sale en la salida del portón: sólo letras, números, punto, guion y guion bajo
const CARPETA = '.tycon/story-moves';
// la misma carpeta, escrita entera: una prueba ata las dos
const CARPETA_DE_MUDANZAS = /^\.tycon\/story-moves\/[A-Za-z0-9._-]+\.json$/;
const HUELLA_SHA256 = /^[0-9a-f]{64}$/;

// la evidencia de una historia en el repo: `<carpeta del producto>/.advisors/<tipo>/<nombre>[/…]` (la misma forma que el portón)
const EN_ADVISORS = /^(?:([^/]+)\/)?\.advisors\/(dod-runtime|pipeline-runs)\/([^/]+)(?:\/(.+))?$/;
const ARBOL_VACIO = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
// lo que se imprime en el registro de la compilación, sin saltos ni órdenes de la plataforma; se carga recién al armar
// el mensaje de un manifiesto que no coincide
const seguro = (t) => require('./work-mode-gate.js').seguro(t);

/** Un número de historia como se compara en la mudanza: el escalar del frontmatter, sin comillas, espacios ni mayúsculas. */
function numeroComparable(id) {
  let v = String(id == null ? '' : id).replace(/\r/g, '').trim();
  const q = /^(["'])(.*?)\1/.exec(v);
  v = q ? q[2] : v.replace(/\s+#.*$/, '');
  return v.replace(/^["']|["']$/g, '').trim().toLowerCase();
}

/** El número de la historia de un texto (el `story:` de su frontmatter), comparable, o '' si no lo trae. */
function numeroDelTexto(texto) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(texto));
  const l = m && /^story:(.*)$/m.exec(m[1]);
  return l ? numeroComparable(l[1]) : '';
}

/** Un manifiesto leído, o `{ error }` con lo que le falta. */
function leerManifiesto(texto) {
  let o;
  try { o = JSON.parse(String(texto)); } catch (_e) { return { error: 'no es JSON' }; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { error: 'no es un objeto' };
  if (o.v !== 1) return { error: 'falta `v: 1`' };
  const s = o.source;
  if (!s || typeof s.repo !== 'string' || !s.repo.trim()) return { error: 'falta `source.repo`' };
  // lo que nombra el origen sale en la salida del portón: un renglón de más inyectaría un mensaje de la plataforma
  if (/[\u0000-\u001f\u007f]/.test(s.repo) || s.repo.length > 200) return { error: '`source.repo` trae saltos de renglón o caracteres de control' };
  if (typeof s.commit !== 'string' || !/^[0-9a-f]{7,64}$/i.test(s.commit)) return { error: '`source.commit` no es un commit' };
  if (!Array.isArray(o.files) || !o.files.length) return { error: '`files` está vacío' };
  const vistos = new Set();
  for (const f of o.files) {
    if (!f || typeof f.path !== 'string' || !f.path || /(^|\/)\.\.(\/|$)|^\/|\\|[\u0000-\u001f\u007f]/.test(f.path)) return { error: 'un archivo sin `path` válido' };
    if (typeof f.sha256 !== 'string' || !HUELLA_SHA256.test(f.sha256)) return { error: `\`${f.path}\` no trae \`sha256\`` };
    if (vistos.has(f.path)) return { error: `\`${f.path}\` aparece dos veces` };
    vistos.add(f.path);
  }
  return { origen: { repo: s.repo, commit: s.commit }, archivos: o.files.map((f) => ({ ruta: f.path.replace(/^\.\//, ''), de: typeof f.from === 'string' ? f.from : null, sha256: f.sha256.toLowerCase() })) };
}

/** Lo que cambia entre `viejo` y la punta (el índice con `staged`), con renombres: `Map<ruta nueva, letra>`, o null. */
function cambiosConEstado(git, viejo, staged) {
  const args = staged
    ? ['diff', '--cached', '--name-status', '-M', '-z', viejo || ARBOL_VACIO]
    : ['diff', '--name-status', '-M', '-z', viejo, 'HEAD'];
  let partes;
  try { partes = git(args).split('\0'); } catch (_e) { return null; }
  const out = new Map();
  for (let i = 0; i < partes.length;) {
    const letra = (partes[i] || '').charAt(0);
    if (!letra) { i += 1; continue; }
    if (letra === 'R' || letra === 'C') { out.set(partes[i + 2], letra); i += 3; } else { out.set(partes[i + 1], letra); i += 2; }
  }
  return out;
}

/**
 * Las mudanzas que este pedido trae: `{ aceptados: Map<ruta, { origen, manifiesto }>, cambios, hallazgos, ninguno,
 * sinLeer }`. `viejo`: lo de antes (el ancestro común con la base en el pedido; HEAD antes del commit, o null en el
 * primero). `refNuevo`: la punta ('' es el índice). `sinLeer`: git no contestó qué cambia, y no se acepta nada.
 */
function mudanzasDelPedido({ git, viejo, refNuevo, staged }) {
  const aceptados = new Map();
  const hallazgos = [];
  const cambios = cambiosConEstado(git, viejo, staged);
  if (!cambios) return { aceptados, cambios: new Map(), hallazgos, ninguno: true, sinLeer: true };
  const texto = (rel) => { try { return git(['show', `${refNuevo}:${rel}`]); } catch (_e) { return null; } };
  // la huella se toma de los bytes, no del texto
  const bytes = (rel) => { try { return git(['show', `${refNuevo}:${rel}`], { encoding: 'buffer' }); } catch (_e) { return null; } };
  const manifiestos = [...cambios].filter(([r, l]) => l === 'A' && CARPETA_DE_MUDANZAS.test(r)).map(([r]) => r);
  for (const m of manifiestos) {
    const leido = leerManifiesto(texto(m));
    if (leido.error) {
      hallazgos.push({ archivo: m, regla: 'mudanza-ilegible', mensaje: `el manifiesto de la mudanza no se puede leer (${leido.error}): no acepta ninguna historia. Lo arma \`node scripts/tools/story-move-manifest.js\` comparando con el commit de origen.` });
      continue;
    }
    const malos = [];
    for (const a of leido.archivos) {
      const b = bytes(a.ruta);
      if (b === null) malos.push(`\`${a.ruta}\` no está`);
      else if (cambios.get(a.ruta) !== 'A') malos.push(`\`${a.ruta}\` no es nuevo en el repo${cambios.get(a.ruta) === 'R' ? ' (es un renombre)' : ''}`);
      else if (sha256(b) !== a.sha256) malos.push(`\`${a.ruta}\` no es el del origen (otra huella)`);
    }
    if (malos.length) {
      hallazgos.push({ archivo: m, regla: 'mudanza-no-coincide', mensaje: `lo que trae el pedido no es lo que dice el manifiesto de la mudanza: ${malos.slice(0, 8).map(seguro).join('; ')}${malos.length > 8 ? ` y ${malos.length - 8} más` : ''}. Una mudanza trae los archivos idénticos al origen y nuevos en este repo; con uno distinto, el manifiesto no acepta ninguna historia.` });
      continue;
    }
    for (const a of leido.archivos) aceptados.set(a.ruta, { origen: leido.origen, manifiesto: m });
  }
  return { aceptados, cambios, hallazgos, ninguno: !manifiestos.length, sinLeer: false };
}

/**
 * Los números de historia que ya estaban en cada `ref` (cualquier `story:` al principio de un renglón de un `.md`), o
 * null si git no contestó. Se lee como texto aunque un `.gitattributes` lo declare binario (`-a`), y con la config de
 * salida fija: el pedido trae su propio `.gitattributes` y la máquina su propia config, y ninguno apaga este chequeo.
 */
function numerosEn(git, refs) {
  const out = new Set();
  const fija = ['-c', 'grep.lineNumber=false', '-c', 'grep.column=false', '-c', 'color.grep=never', '-c', 'color.ui=never',
    '-c', 'grep.fullName=false', '-c', 'grep.extendedRegexp=true', '-c', 'grep.patternType=extended'];
  for (const ref of [...new Set(refs.filter(Boolean))]) {
    let t = '';
    try { t = git([...fija, 'grep', '-a', '-h', '--no-color', '-E', '-e', '^story:', ref, '--', '*.md'], { maxBuffer: 64 * 1024 * 1024 }); } catch (e) { if (e.status !== 1) return null; }
    for (const l of t.split('\n')) {
      const id = numeroComparable(l.replace(/\r$/, '').replace(/^story:/, ''));
      if (id) out.add(id);
    }
  }
  return out;
}

/**
 * Las historias (rutas relativas a `raiz`, con `/`) que cuentan como mudadas en el índice: `Set`, vacío sin mudanza.
 * `null` si git no contestó. `env`: el del git (dentro de un commit, sin las variables del padre salvo el índice del
 * commit); sin HEAD (el primer commit) se compara contra el árbol vacío.
 */
function mudadasDelIndice(raiz, env) {
  // `encoding: 'buffer'` (los bytes de una historia) es `binary` de la función
  // String(): una carpeta que no es texto llega a git como palabra y falla; sin `-C`, git contestaría por la carpeta del proceso
  const git = (args, { encoding, ...opts } = {}) => gitOrThrow(String(raiz), ['-c', 'core.quotepath=false', ...args], {
    timeout: 5000, maxBuffer: 64 * 1024 * 1024, ...(env ? { env } : {}), ...(encoding === 'buffer' ? { binary: true } : {}), ...opts,
  });
  let viejo = 'HEAD';
  try { git(['rev-parse', '-q', '--verify', 'HEAD^{commit}']); } catch { viejo = null; }
  const mud = mudanzasDelPedido({ git, viejo, refNuevo: '', staged: true });
  if (mud.sinLeer) return null;
  if (!mud.aceptados.size) return new Set();
  const antes = viejo ? numerosEn(git, [viejo]) : new Set();
  if (antes === null) return null;
  const out = new Set();
  for (const r of mud.aceptados.keys()) {
    let id;
    try { id = numeroDelTexto(git(['show', `:${r}`])); } catch { continue; }
    if (!id || antes.has(id)) continue;
    const evidenciaAfuera = [...mud.cambios].some(([c, letra]) => {
      if (letra === 'D' || mud.aceptados.has(c)) return false;
      const e = EN_ADVISORS.exec(c);
      if (!e) return false;
      const nombre = e[3].toLowerCase();
      return nombre.startsWith(`${id}-`) || (e[2] === 'pipeline-runs' && nombre === id);
    });
    if (!evidenciaAfuera) out.add(r);
  }
  return out;
}

/** La ruta de `abs` relativa a `raiz`, con `/` (las dos ya resueltas con realpath). */
const relDe = (raiz, abs) => path.relative(raiz, abs).split(path.sep).join('/');

module.exports = { CARPETA, CARPETA_DE_MUDANZAS, HUELLA_SHA256, leerManifiesto, numeroComparable, cambiosConEstado, mudanzasDelPedido, numerosEn, mudadasDelIndice, relDe };
