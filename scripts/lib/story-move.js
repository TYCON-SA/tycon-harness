'use strict';
/**
 * story-move.js — el manifiesto de una mudanza de historias de un repo a otro, leído igual por el portón de CI y por el
 * lint de historias del commit.
 *
 * Un producto pasa historias ya cerradas de un repo a otro, con su texto igual. El pedido de la mudanza trae un
 * manifiesto (`.tycon/story-moves/<nombre>.json`, lo arma scripts/tools/story-move-manifest.js) con el repo y el commit
 * de origen y la huella de cada archivo; el dueño del código aprueba ese pedido en la plataforma, y ésa es la firma
 * (guides/ci-gate.md §«La mudanza de historias de otro repo»).
 *
 * `leerManifiesto` es la lectura del archivo y `numeroComparable` la forma en que se comparan los números de historia:
 * los usa el portón para el pedido entero. `mudadasDelIndice` es la mirada del commit: el lint de historias la usa para
 * no tratar como «nace» a una historia mudada (T-1401). Cuenta como mudada, con los mismos tres pedidos que el portón:
 *   · la nombra un manifiesto que el mismo commit agrega, nueva en el repo y con la huella que dice el manifiesto (un
 *     manifiesto que no se lee, o con un archivo que no coincide, no acepta ninguno);
 *   · su número no estaba en el repo antes del commit;
 *   · el commit no trae evidencia suya (`.advisors/dod-runtime/<número>-…`, `.advisors/pipeline-runs/<número>[-…]`) que
 *     el manifiesto no nombre. El portón busca por la clave de la evidencia, que con un número nuevo es el número: acá
 *     se busca por el número, que acepta lo mismo o menos.
 * Falla hacia «no es mudada»: la historia vuelve a sus reglas de siempre.
 */
const crypto = require('crypto');
const path = require('path');
const { execFileSync } = require('child_process');

// el nombre del manifiesto sale en la salida del portón: sólo letras, números, punto, guion y guion bajo
const CARPETA_DE_MUDANZAS = /^\.tycon\/story-moves\/[A-Za-z0-9._-]+\.json$/;
const HUELLA_SHA256 = /^[0-9a-f]{64}$/;

// la evidencia de una historia en el repo: `<carpeta del producto>/.advisors/<tipo>/<nombre>[/…]` (la misma forma que el portón)
const EN_ADVISORS = /^(?:([^/]+)\/)?\.advisors\/(dod-runtime|pipeline-runs)\/([^/]+)(?:\/(.+))?$/;
const ARBOL_VACIO = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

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

/**
 * Las historias (rutas relativas a `raiz`, con `/`) que cuentan como mudadas en el índice: `Set`, vacío sin mudanza.
 * `null` si git no contestó. `env`: el del git (dentro de un commit, sin las variables del padre salvo el índice del
 * commit); sin HEAD (el primer commit) se compara contra el árbol vacío.
 */
function mudadasDelIndice(raiz, env) {
  const git = (args, encoding = 'utf8') => execFileSync('git', ['-C', raiz, '-c', 'core.quotepath=false', ...args], {
    encoding, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000, maxBuffer: 64 * 1024 * 1024, windowsHide: true, ...(env ? { env } : {}),
  });
  let viejo = 'HEAD';
  try { git(['rev-parse', '-q', '--verify', 'HEAD^{commit}']); } catch { viejo = ARBOL_VACIO; }
  const cambios = new Map();
  try {
    const partes = git(['diff', '--cached', '--name-status', '-M', '-z', viejo]).split('\0');
    for (let i = 0; i < partes.length;) {
      const letra = (partes[i] || '').charAt(0);
      if (!letra) { i += 1; continue; }
      if (letra === 'R' || letra === 'C') { cambios.set(partes[i + 2], letra); i += 3; } else { cambios.set(partes[i + 1], letra); i += 2; }
    }
  } catch { return null; }
  const aceptados = new Set();
  for (const [m, letra] of cambios) {
    if (letra !== 'A' || !CARPETA_DE_MUDANZAS.test(m)) continue;
    let leido;
    try { leido = leerManifiesto(git(['show', `:${m}`])); } catch { continue; }
    if (leido.error) continue;
    const buenos = [];
    for (const a of leido.archivos) {
      if (cambios.get(a.ruta) !== 'A') break;
      let bytes;
      try { bytes = git(['show', `:${a.ruta}`], 'buffer'); } catch { break; }
      if (sha256(bytes) !== a.sha256) break;
      buenos.push(a.ruta);
    }
    // con un archivo que no coincide, el manifiesto no acepta ninguno (como en el portón)
    if (buenos.length === leido.archivos.length) for (const r of buenos) aceptados.add(r);
  }
  if (!aceptados.size) return aceptados;
  // los números que ya estaban: cualquier `story:` al principio de un renglón de un `.md`, leído como texto
  const antes = new Set();
  if (viejo !== ARBOL_VACIO) {
    const fija = ['-c', 'grep.lineNumber=false', '-c', 'grep.column=false', '-c', 'color.grep=never', '-c', 'color.ui=never',
      '-c', 'grep.fullName=false', '-c', 'grep.patternType=extended'];
    let t = '';
    try { t = git([...fija, 'grep', '-a', '-h', '--no-color', '-E', '-e', '^story:', viejo, '--', '*.md']); } catch (e) { if (e.status !== 1) return null; }
    for (const l of t.split('\n')) { const id = numeroComparable(l.replace(/\r$/, '').replace(/^story:/, '')); if (id) antes.add(id); }
  }
  const out = new Set();
  for (const r of aceptados) {
    let id;
    try { id = numeroDelTexto(git(['show', `:${r}`])); } catch { continue; }
    if (!id || antes.has(id)) continue;
    const evidenciaAfuera = [...cambios].some(([c, letra]) => {
      if (letra === 'D' || aceptados.has(c)) return false;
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

module.exports = { CARPETA_DE_MUDANZAS, HUELLA_SHA256, leerManifiesto, numeroComparable, mudadasDelIndice, relDe };
