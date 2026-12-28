'use strict';
/**
 * source-signals.js — las señales de que un cambio cambia de dónde sale un dato o quién lo puede ver, buscadas en lo
 * propio de un camino corto (@story-8.196).
 *
 * Las señales fuertes las declara cada paquete del stack en `shortPathSignals` de su `pack.json`: el núcleo no nombra
 * herramientas. El núcleo trae sólo la débil, el nombre del archivo. Una señal se busca en las líneas que el carril
 * agrega o borra (`git diff -U0` contra la base propia de cada repo, la de adhoc-base.js), nunca en lo que no tocó: las de
 * la copia de trabajo y las preparadas para guardar, y un archivo renombrado con su nombre viejo.
 *
 *   DEBILES                    las señales del núcleo: el nombre del archivo habla de roles o permisos (en inglés o en
 *                              castellano; `rol` sólo al comienzo de un tramo de la ruta, para no confundir `Controller`).
 *   LENGUAJES_CON_DATOS        las terminaciones de los lenguajes que leen o filtran datos (@story-9.3). Un archivo con
 *                              una de ellas, que no es de prueba y que ninguna señal fuerte cubre, da el hallazgo fuerte
 *                              `sin-detector`: sin detector para esa tecnología, «no medido», y decide una persona.
 *   DEL_ARNES                  el detector propio del código del arnés (@T-576): la regla de quién ve qué en el sitio
 *                              de la organización (quién entra, con qué rol, qué corridas y máquinas ve cada uno). Cubre
 *                              los lenguajes en que está escrito el arnés, y sólo en un repo del arnés: así su código no
 *                              queda cubierto de rebote por la señal de un paquete de producto, ni frena «sin detector»
 *                              cuando la organización no activa ese paquete.
 *   validarSenales(lista, p)   `{ validas, avisos }`: una señal rota es un aviso con el nombre del paquete, no un
 *                              paquete roto.
 *   cargar({ repo, packsDir }) `{ senales, avisos }`: las de los paquetes que activa la organización más las del
 *                              núcleo, y en un repo del arnés también DEL_ARNES (lo decide `esDelArnes`, por defecto el
 *                              criterio de story-gate-io.js). El `packs:` del repo achica los revisores, no las señales:
 *                              el núcleo no lo saca el repo (@story-9.3). Un paquete roto, o uno que la organización pide
 *                              y no está instalado, sube (PackError): quien llama lo trata como «sin medir».
 *   buscar(adhoc, senales, o)  `{ hallazgos, avisos, fallas }`. `senales` es una lista, o una función repo → lista.
 *                              Un hallazgo: `{ id, strength, says, repo, file, line, borrada, texto }`; la línea de una
 *                              borrada es la del archivo de antes, y la débil y `sin-detector` no tienen línea. `fallas`: git que no
 *                              contestó, o un archivo nuevo que no se pudo leer; con una falla la medición está
 *                              incompleta. Sin base, un archivo seguido que ya no está es un aviso, no una falla.
 *   huella(hallazgos)         lo que cubre el click del dueño: las fuertes, contadas, sin el número de línea.
 *   leerTexto(bytes)           el texto de un archivo por su marca: UTF-8, UTF-16 en los dos órdenes, o Latin-1; null si
 *                              trae nulos sin marca (T-2144). Un archivo así, en una terminación que miran las señales,
 *                              es «no medido», también en el camino corto; una imagen o un binario de otra cosa, no.
 *   descripcion(h)             «una llamada a un proceso, src/a.tsx:42».
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { mergeBaseWithOpenMerge } = require('./open-merge-base.js');

// `autoriz` es el castellano de `authoriz`; `rol` va al comienzo de un tramo de la ruta y sin una `l` después, para no
// confundir `Controller`, `Payroll`, `Patrol`, `Enrollment` ni `rollback` (`UsuarioRol.ts` no avisa: límite conocido)
const DEBILES = Object.freeze([Object.freeze({ id: 'nombre-de-archivo', strength: 'weak',
  path: 'role|permis|polic|authoriz|autoriz|(?:^|[/_.-])rol(?!l)',
  says: 'el nombre del archivo habla de roles o permisos' })]);
// las de los lenguajes que leen o filtran datos; `isCodeFile` no sirve: cuenta `.css` o `.sh`, que no tocan datos
const LENGUAJES_CON_DATOS = Object.freeze(['.cs', '.razor', '.cshtml', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts',
  '.cts', '.go', '.py', '.java', '.kt', '.rb', '.php', '.rs', '.swift', '.svelte', '.vue', '.sql']);
// la señal de las migraciones mira otra cosa (si borra datos), no quién ve qué dato: no cubre una terminación
const MIGRACION = 'migracion-destructiva';
const SIN_DETECTOR = 'sin-detector';
const PRUEBAS = Object.freeze(['**/*.test.*', '**/*.spec.*', '**/tests/**', '**/__tests__/**', '**/*Tests/**']);
// para decir si un cambio es sólo de pruebas (no para sacar archivos de las señales): también las carpetas de pruebas de
// code-files.js (`e2e/`, `src/test/`, `test/` y `playwright/` en la raíz), los dobles de jest (`__mocks__/`), las de
// rspec (`spec/` en la raíz) y los ayudantes de pytest (`conftest.py`)
const CARPETAS_DE_PRUEBA = Object.freeze(['**/e2e/**', '**/src/test/**', 'test/**', 'playwright/**', 'spec/**', '**/__mocks__/**', '**/conftest.py']);
// los lenguajes en que está escrito el arnés: con ellos, ningún archivo suyo queda «sin detector»
const CODIGO_DEL_ARNES = Object.freeze(['**/*.js', '**/*.mjs', '**/*.cjs', '**/*.jsx', '**/*.ts', '**/*.mts', '**/*.tsx', '**/*.py']);
// la regla de quién ve qué en el sitio vive en dos archivos (scripts/lib/people.js la escribe y scripts/site/access.js la
// aplica en cada pedido): cualquier línea que cambie ahí cambia quién ve qué. Fuera de ellos, cuenta la línea que la
// llama, la que compara el rol de quien entra y la que lee la lista de acceso o las máquinas ocultas
const DEL_ARNES = Object.freeze([
  { id: 'regla-de-quien-ve', strength: 'strong', files: ['scripts/lib/people.js', 'scripts/site/access.js'], exclude: PRUEBAS,
    pattern: '\\S', says: 'un cambio en la regla de quién ve qué en el sitio' },
  { id: 'llamada-a-la-regla', strength: 'strong', files: CODIGO_DEL_ARNES, exclude: PRUEBAS,
    pattern: '\\b(?:puedeVer|esPersona|listaDeAcceso|correosDe|estadoDeMaquina|maquinasPorConfirmar|dondeTrabaja|quienPide|oficinasQueVe|filtrarCorridas|crearReglas|mantenedores)\\s*\\(|\\b(?:access|acceso|reglas)\\.filtrar\\s*\\(',
    says: 'una llamada a la regla de quién ve qué en el sitio' },
  { id: 'rol-de-quien-entra', strength: 'strong', files: CODIGO_DEL_ARNES, exclude: PRUEBAS,
    // la comparación con un rol, la lista de roles de una ruta o de una pestaña (`needs: ['maintainer', 'person']`),
    // `includes(quien.rol)`, un `case` por rol y el rol que se le pone a quien entra
    pattern: '\\b(?:rol|role)\\s*[!=]==?\\s*[\'"`](?:maintainer|person|dev|none)[\'"`]|[\'"`](?:maintainer|person|dev|none)[\'"`]\\s*[!=]==?\\s*[\\w.]*\\b(?:rol|role)\\b|\\brole\\s*:\\s*[\'"`](?:maintainer|dev)[\'"`]|\\[[^\\]]*[\'"`](?:maintainer|person)[\'"`]|\\.includes\\(\\s*[\\w.?]*\\b(?:rol|role)\\s*\\)|\\bcase\\s+[\'"`](?:maintainer|person|dev|none)[\'"`]\\s*:|\\brol\\s*:\\s*[\'"`](?:maintainer|person|none)[\'"`]',
    says: 'una decisión por el rol de quien entra al sitio' },
  { id: 'lista-de-acceso', strength: 'strong', files: CODIGO_DEL_ARNES, exclude: PRUEBAS,
    pattern: '\\bhidden_machines\\b|\\bSITE_FIRST_MAINTAINER\\b|\\bsite(?:\\??\\.access\\b|\\[[\'"]access[\'"]\\])|\\breported_sha256\\b',
    says: 'la lista de quién entra al sitio o de las máquinas que no se muestran' },
].map((s) => Object.freeze({ ...s, files: Object.freeze([...s.files]) })));
const FUERZAS = ['strong', 'weak'];
const TEXTO_MAX = 200;
const SALIDA_MAX = 64 * 1024 * 1024;

/** Las señales válidas de un paquete y los avisos de las rotas, con el nombre del paquete. */
function validarSenales(lista, paquete) {
  const validas = [];
  const avisos = [];
  if (lista == null) return { validas, avisos };
  if (!Array.isArray(lista)) return { validas, avisos: [`paquete «${paquete}»: «shortPathSignals» no es una lista; no cuenta`] };
  lista.forEach((s, i) => {
    const nombre = s && typeof s.id === 'string' ? s.id : `#${i + 1}`;
    const no = (m) => avisos.push(`paquete «${paquete}», señal «${nombre}»: ${m}; no cuenta`);
    if (!s || typeof s !== 'object') return no('no es un objeto');
    if (typeof s.id !== 'string' || !/^[\w-]+$/.test(s.id)) return no('falta «id»');
    if (!FUERZAS.includes(s.strength)) return no('«strength» es strong o weak');
    if (typeof s.pattern !== 'string' || !s.pattern) return no('falta «pattern»');
    try { new RegExp(s.pattern); } catch (e) { return no(`«pattern» no compila (${e.message})`); }
    for (const k of ['files', 'exclude']) {
      if (s[k] != null && !(Array.isArray(s[k]) && s[k].every((g) => typeof g === 'string' && g))) return no(`«${k}» es una lista de rutas`);
    }
    if (typeof s.says !== 'string' || !s.says.trim()) return no('falta «says»');
    // `topic` (el tema del que también es detector, lib/topics.js) se conserva y nada más: el freno no lo mira
    validas.push({ id: s.id, strength: s.strength, pattern: s.pattern, files: s.files || null, exclude: s.exclude || [], says: s.says.trim(), paquete,
      ...(typeof s.topic === 'string' ? { topic: s.topic } : {}) });
  });
  return { validas, avisos };
}

/**
 * Las señales de los paquetes que activa la organización, más las del núcleo. `repo` no recorta: un repo con `packs: []`
 * o con una lista corta achica sus revisores, pero las señales son el núcleo que ningún repo ni modo apaga.
 */
function cargar({ repo, packsDir, esDelArnes = (r) => require('./story-gate-io.js').isHarnessRepo(r) } = {}) {
  const packs = require('./packs.js');
  // con las banderas de detectStack: sin ellas, un revisor con `when.detection` vuelve inválido al paquete
  const instalados = packs.cargarPaquetes({ packsDir, banderas: packs.BANDERAS });
  // sin repo, `paquetesActivos` da los de la organización (`packs.default`), sin el recorte de `packs:` del repo
  const activos = packs.paquetesActivos({ repo: null, instalados, packsDir });
  const senales = [];
  const avisos = [];
  for (const p of activos) {
    const v = validarSenales(p.senales, p.nombre);
    senales.push(...v.validas);
    avisos.push(...v.avisos);
  }
  // el detector propio del arnés, sólo en sus repos (@T-576): en un repo de producto cubriría su .js de rebote
  const propias = repo && esDelArnes(repo) ? validarSenales(DEL_ARNES, 'arnés').validas : [];
  return { senales: [...senales, ...propias, ...DEBILES], avisos };
}

function gitPorDefecto(repo, args) {
  // rutas literales: `pages/[id].tsx` nombra ese archivo, no es un patrón que también traiga a `pages/i.tsx`
  const r = require('./path-resolver.js').runGit(repo, ['--literal-pathspecs', '-c', 'core.quotepath=false', ...args], { timeout: 10000, maxBuffer: SALIDA_MAX });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(r.err.split('\n')[0] || `git salió con ${r.status}`);
  return r.raw;
}

const ESCAPES = { a: '\x07', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r', '"': '"', '\\': '\\' };
/** Una ruta de una cabecera del diff (pedido con `--no-prefix`: la ruta tal cual, sin `a/` ni `b/`, diga lo que diga la
 * configuración del dev): git pone entre comillas (con escapes de C) la que lleva comillas, tabs o barras, y le agrega
 * un tab al final a la que lleva un espacio. */
function rutaDeCabecera(resto) {
  let r = resto;
  if (r.startsWith('"')) {
    const bytes = [];
    for (let i = 1; i < r.length && r[i] !== '"'; i++) {
      if (r[i] !== '\\') {
        // el carácter entero: un emoji ocupa dos posiciones del texto
        const c = String.fromCodePoint(r.codePointAt(i));
        bytes.push(...Buffer.from(c, 'utf8'));
        i += c.length - 1;
        continue;
      }
      const o = /^[0-7]{3}/.exec(r.slice(i + 1));
      if (o) { bytes.push(parseInt(o[0], 8)); i += 3; } else { i++; bytes.push(...Buffer.from(ESCAPES[r[i]] || r[i] || '', 'utf8')); }
    }
    r = Buffer.from(bytes).toString('utf8');
  } else if (r.endsWith('\t')) r = r.slice(0, -1);
  return r === '/dev/null' ? null : r;
}

/**
 * Las líneas `+` y `-` de un diff `-U0`, por archivo: `[{ file, line, borrada, texto }]`, con `binarios`: los archivos
 * que git no muestra por línea. Dentro de un tramo se cuentan sus líneas (la cabecera `@@` dice cuántas): un renglón que
 * empieza con «-- » o «++ » es del tramo, no la cabecera de otro archivo.
 */
function lineasDelDiff(salida) {
  const out = [];
  out.binarios = [];
  let viejo = null;
  let nuevo = null;
  let a = 0;
  let b = 0;
  let quedanA = 0;
  let quedanB = 0;
  for (const l of String(salida).split('\n')) {
    if (quedanA > 0 && l.startsWith('-')) { if (viejo !== null) out.push({ file: viejo, line: a, borrada: true, texto: l.slice(1) }); a++; quedanA--; continue; }
    if (quedanB > 0 && l.startsWith('+')) { if (nuevo !== null) out.push({ file: nuevo, line: b, borrada: false, texto: l.slice(1) }); b++; quedanB--; continue; }
    if (l.startsWith('\\')) continue;
    quedanA = 0;
    quedanB = 0;
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(l);
    if (h) {
      a = Number(h[1]);
      b = Number(h[3]);
      quedanA = h[2] === undefined ? 1 : Number(h[2]);
      quedanB = h[4] === undefined ? 1 : Number(h[4]);
      continue;
    }
    if (l.startsWith('diff --git ')) { viejo = null; nuevo = null; continue; }
    if (l.startsWith('--- ')) { viejo = rutaDeCabecera(l.slice(4)); continue; }
    if (l.startsWith('+++ ')) { nuevo = rutaDeCabecera(l.slice(4)); continue; }
    const bin = /^Binary files (.+) and (.+) differ$/.exec(l);
    if (bin) {
      const r = rutaDeCabecera(bin[2]) || rutaDeCabecera(bin[1]);
      if (r) out.binarios.push(r);
    }
  }
  return out;
}

/** Los nombres viejos de los archivos que git ve renombrados contra `sha`, en la copia de trabajo o en lo preparado. */
function nombresViejos(git, repo, sha, nuevos) {
  const quiero = new Set(nuevos);
  const viejos = new Set();
  for (const donde of [[], ['--cached']]) {
    const t = git(repo, ['diff', ...donde, '-M', '--name-status', '-z', '--no-color', '--no-ext-diff', sha]).split('\0');
    for (let i = 0; i < t.length && t[i];) {
      if (/^[RC]/.test(t[i])) {
        if (t[i].startsWith('R') && quiero.has(t[i + 2])) viejos.add(t[i + 1]);
        i += 3;
      } else i += 2;
    }
  }
  return [...viejos].filter((v) => !quiero.has(v));
}

const aplica = (s, rel) => {
  const { matchGlob } = require('./match-glob.js');
  if (s.files && !s.files.some((g) => matchGlob(rel, g))) return false;
  return !(s.exclude || []).some((g) => matchGlob(rel, g));
};
/** ¿Un archivo de prueba? Los que el arnés ya trata como tales, o los que las señales excluyen como pruebas. */
function esDePrueba(rel) {
  const { matchGlob } = require('./match-glob.js');
  return require('./code-files.js').isTestFile(rel) || [...PRUEBAS, ...CARPETAS_DE_PRUEBA].some((g) => matchGlob(rel, g));
}

/** La terminación de un archivo, en minúsculas, si es de un lenguaje que lee o filtra datos; si no, null. */
function terminacionConDatos(rel) {
  const base = String(rel).replace(/\\/g, '/').split('/').pop();
  const i = base.lastIndexOf('.');
  const t = i > 0 ? base.slice(i).toLowerCase() : '';
  return LENGUAJES_CON_DATOS.includes(t) ? t : null;
}

/**
 * Los archivos de lenguajes con datos que ninguna señal fuerte cubre (por su `files`; sin `files` cubre todo, y
 * `migracion-destructiva` no cuenta), sin los de prueba: un hallazgo fuerte `sin-detector` por archivo. Un archivo
 * renombrado cuenta por su ruta nueva; uno borrado, con `borrada`.
 */
function sinDetector(repo, rels, lista) {
  const { matchGlob } = require('./match-glob.js');
  const cubren = lista.filter((s) => s.strength === 'strong' && s.id !== MIGRACION && s.id !== SIN_DETECTOR);
  const out = [];
  for (const rel of rels) {
    const t = terminacionConDatos(rel);
    if (!t || esDePrueba(rel)) continue;
    if (cubren.some((s) => !s.files || s.files.some((g) => matchGlob(rel, g)))) continue;
    out.push({ id: SIN_DETECTOR, strength: 'strong', says: `no tengo detector de quién ve qué dato para ${t}`, repo, file: rel,
      line: null, borrada: !fs.existsSync(path.join(repo, rel)), texto: t });
  }
  return out;
}

/**
 * El texto de un archivo por su marca (T-2144): UTF-16 en los dos órdenes (el editor de SQL Server guarda así), UTF-8
 * con marca o sin ella, y un juego de caracteres de un byte (Latin-1) si no es UTF-8 válido: ahí las palabras que buscan
 * las señales se leen igual. null si trae un nulo sin la marca de UTF-16: así no se sabe qué dice. Es el único lector
 * de texto de las señales; quien necesite leer un archivo como ellas, lo reusa.
 */
function leerTexto(bytes) {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le');
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) {
    const le = Buffer.from(b.subarray(2));
    for (let i = 0; i + 1 < le.length; i += 2) { const x = le[i]; le[i] = le[i + 1]; le[i + 1] = x; }
    return le.toString('utf16le');
  }
  const sinMarca = b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? b.subarray(3) : b;
  if (sinMarca.includes(0)) return null;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(sinMarca); } catch (_) { return sinMarca.toString('latin1'); }
}

/** ¿Las señales miran este archivo? Una terminación con datos, o una señal fuerte de línea que lo cubre. */
const miraLasSenales = (rel, deLinea) => !esDePrueba(rel) && (!!terminacionConDatos(rel) || deLinea.some((s) => s.strength === 'strong' && aplica(s, rel)));

/** El hallazgo de un archivo que no se lee como texto: «no medido», como uno sin detector, y decide una persona. */
function noSeLeeComoTexto(repo, rel) {
  return { id: SIN_DETECTOR, strength: 'strong', says: `no pude leer ${rel} como texto (ni UTF-8 ni UTF-16 con su marca)`, repo, file: rel,
    line: null, borrada: !fs.existsSync(path.join(repo, rel)), texto: terminacionConDatos(rel) || path.extname(rel).toLowerCase() };
}

/**
 * Los bytes de `rel` en git: en el commit `rev`, o en lo preparado si `rev` es null. Un archivo que no está ahí da
 * null; si git no contesta, sube el error: la medición queda incompleta, no vacía.
 */
function bytesDeGit(repo, rev, rel, git) {
  const esta = rev ? git(repo, ['ls-tree', '-z', '--name-only', rev, '--', rel]) : git(repo, ['ls-files', '-z', '--cached', '--', rel]);
  if (!esta.split('\0').includes(rel)) return null;
  const r = require('./path-resolver.js').runGit(repo, ['show', `${rev || ''}:${rel}`], { binary: true, timeout: 10000, maxBuffer: SALIDA_MAX });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(r.err.split('\n')[0] || `git salió con ${r.status}`);
  return r.raw;
}

const TOPE_DEL_DIFF = 4 * 1000 * 1000;

/**
 * Los renglones agregados y borrados entre `antes` y `ahora`, como los ve un diff: un renglón movido cuenta como
 * borrado y agregado. Primero saca lo igual del principio y del final, y después busca la subsecuencia común más larga.
 * null si lo que queda es demasiado grande para comparar (más de TOPE_DEL_DIFF pares de renglones).
 */
function diffDeRenglones(antes, ahora) {
  let i = 0;
  while (i < antes.length && i < ahora.length && antes[i] === ahora[i]) i++;
  let fa = antes.length;
  let fb = ahora.length;
  while (fa > i && fb > i && antes[fa - 1] === ahora[fb - 1]) { fa--; fb--; }
  const a = antes.slice(i, fa);
  const b = ahora.slice(i, fb);
  if (a.length * b.length > TOPE_DEL_DIFF) return null;
  const ancho = b.length + 1;
  const largo = new Uint32Array((a.length + 1) * ancho);
  for (let x = a.length - 1; x >= 0; x--) {
    for (let y = b.length - 1; y >= 0; y--) {
      largo[x * ancho + y] = a[x] === b[y] ? largo[(x + 1) * ancho + y + 1] + 1 : Math.max(largo[(x + 1) * ancho + y], largo[x * ancho + y + 1]);
    }
  }
  const agregadas = [];
  const borradas = [];
  let x = 0;
  let y = 0;
  while (x < a.length || y < b.length) {
    // ante un empate, primero lo borrado, como git
    if (x < a.length && y < b.length && a[x] === b[y]) { x++; y++; } else if (x < a.length && (y >= b.length || largo[(x + 1) * ancho + y] >= largo[x * ancho + y + 1])) {
      borradas.push({ line: i + x + 1, texto: a[x] }); x++;
    } else { agregadas.push({ line: i + y + 1, texto: b[y] }); y++; }
  }
  return { agregadas, borradas };
}

/**
 * Los renglones que agrega o borra un archivo que git ve como binario, si todas sus versiones se leen como texto
 * (`leerTexto`): la base (`sha`) contra la copia de trabajo y contra lo preparado, con un diff de renglones como el de
 * un archivo de texto. null si alguna versión no se lee como texto o el archivo es demasiado grande para comparar.
 */
function renglonesDeUnBinario(repo, sha, rel, { copia, preparado, git }) {
  const base = bytesDeGit(repo, sha, rel, git);
  const viejo = base === null ? '' : leerTexto(base);
  if (viejo === null) return null;
  const nuevos = [];
  if (copia) {
    let disco = null;
    try { disco = fs.readFileSync(path.join(repo, rel)); } catch (e) { if (!e || (e.code !== 'ENOENT' && e.code !== 'EISDIR')) throw e; }
    if (disco) { const t = leerTexto(disco); if (t === null) return null; nuevos.push(t); } else nuevos.push('');
  }
  if (preparado) {
    const indice = bytesDeGit(repo, null, rel, git);
    const t = indice === null ? '' : leerTexto(indice);
    if (t === null) return null;
    nuevos.push(t);
  }
  const renglones = (t) => (t === '' ? [] : t.replace(/\n$/, '').split('\n'));
  const antes = renglones(viejo);
  const out = [];
  const vistos = new Set();
  const sumar = (l) => { const k = `${l.borrada}\0${l.line}\0${l.texto}`; if (!vistos.has(k)) { vistos.add(k); out.push(l); } };
  for (const t of nuevos) {
    const d = diffDeRenglones(antes, renglones(t));
    if (!d) return null;
    for (const l of d.agregadas) sumar({ file: rel, line: l.line, borrada: false, texto: l.texto });
    for (const l of d.borradas) sumar({ file: rel, line: l.line, borrada: true, texto: l.texto });
  }
  return out;
}

const corto = (t) => { const x = String(t).trim(); return x.length > TEXTO_MAX ? `${x.slice(0, TEXTO_MAX)}…` : x; };

const primerRenglon = (e) => String((e && e.message) || e).split('\n')[0];
/**
 * El primer error de un paquete roto (la lista de `PackError`), con los mismos campos que su mensaje, y cuántos más hay:
 * el primer renglón sólo dice cuántos, y el freno que lo muestra no podría nombrar el paquete. Sin lista, o con un
 * primer error sin archivo, nada. El motivo va en su primer renglón: a veces trae el mensaje de otro error (un JSON roto,
 * un módulo que no carga) y la falla es de un renglón. Sin motivo (o con su primer renglón vacío), termina en lo anterior.
 */
function primerErrorDePaquete(e) {
  const x = e && Array.isArray(e.errores) && e.errores[0];
  if (!x || !x.archivo) return '';
  const mas = e.errores.length > 1 ? ` (y ${e.errores.length - 1} más)` : '';
  const motivo = String(x.motivo ?? '').split('\n')[0].trim();
  return ` — ${x.archivo}${x.revisor ? ` · revisor ${x.revisor}` : ''}${x.clave ? ` · clave ${x.clave}` : ''}${motivo ? ` · ${motivo}` : ''}${mas}`;
}

/**
 * Las señales en las líneas que agrega o borra lo propio del carril, cada repo contra su base. `medida`: la de esta vuelta
 * del freno (sin ella, mide); de ella salen los archivos y la base de cada repo.
 */
function buscar(adhoc, senales, { repos = [], sinSeguir = false, git = gitPorDefecto, medida } = {}) {
  const base = require('./adhoc-base.js');
  const m = medida || base.medirLoPropio(adhoc, { repos });
  const porRepo = base.rutasDe(m, adhoc, { como: 'propio', repos: [...new Set([...base.reposDelCarril(adhoc), ...repos])], sinSeguir });
  const out = { hallazgos: [], avisos: [...m.avisos.filter((x) => !m.fallas.includes(x))], fallas: [...m.fallas] };
  for (const repo of Object.keys(porRepo)) {
    const rels = porRepo[repo];
    if (!rels.length) continue;
    buscarEnRepo(repo, rels, { sha: m.porRepo[repo].base.sha, cambios: m.porRepo[repo].cambios, senales, git }, out);
  }
  return out;
}

/**
 * El cuerpo de `buscar` para un repo: el diff `-U0` de lo seguido (en la copia de trabajo y lo preparado) contra `sha`,
 * lo sin seguimiento leído entero, las señales de línea y de ruta, y los archivos sin detector. Suma en `out`.
 * `cambios`: los cambios medidos del repo (para decir que un archivo borrado sin base no se miró).
 */
function buscarEnRepo(repo, rels, { sha, cambios = [], senales, git = gitPorDefecto, quien = 'camino corto', renombres = true }, out) {
  const { isCodeFile } = require('./story-gate.js');
  const { hallazgos, avisos, fallas } = out;
  try {
    const lista = typeof senales === 'function' ? senales(repo) : senales;
    const deLinea = lista.filter((s) => s.pattern).map((s) => ({ ...s, re: new RegExp(s.pattern) }));
    const deRuta = lista.filter((s) => s.path).map((s) => ({ ...s, re: new RegExp(s.path, 'i') }));
    // con más rutas que una tanda, la lista entera y sin rutas, cruzada con las pedidas: lo mismo para cada una, sin que git
    // compare cada ruta contra cada archivo ni pase el tope de la línea de comandos (T-2368)
    const pocas = require('./adhoc-base.js').porTandas(rels).length <= 1;
    const listadas = git(repo, ['ls-files', '-z', '--others', '--exclude-standard', ...(pocas ? ['--', ...rels] : [])]).split('\0').filter(Boolean);
    const sinSeguirDeGit = new Set(pocas ? listadas : rels.filter(((todas) => (r) => todas.has(r))(new Set(listadas))));
    const seguidos = rels.filter((r) => !sinSeguirDeGit.has(r));
    const lineas = [];
    if (sha && seguidos.length) {
      // con su nombre viejo, un archivo renombrado muestra sólo lo que cambió (y lo que se borró al moverlo); los
      // sin prefijos, para que la configuración del dev no cambie las cabeceras
      // sin renombres (la corrida), un archivo movido muestra todas sus líneas: el que sale de una carpeta de pruebas
      // excluida se mira entero al llegar al código
      const rutas = renombres ? [...seguidos, ...nombresViejos(git, repo, sha, seguidos)] : seguidos;
      const diff = (donde) => lineasDelDiff(git(repo, ['diff', ...donde, '-U0', '--no-color', renombres ? '-M' : '--no-renames', '--no-ext-diff', '--no-prefix', sha, '--', ...rutas]));
      const deLaCopia = diff([]);
      // lo preparado para guardar es lo que guarda el commit: lo que no está en la copia de trabajo también cuenta
      const cuenta = new Map();
      const clave = (l) => `${l.file}\0${l.borrada}\0${l.texto}`;
      for (const l of deLaCopia) cuenta.set(clave(l), (cuenta.get(clave(l)) || 0) + 1);
      const preparado = diff(['--cached']);
      lineas.push(...deLaCopia);
      for (const l of preparado) {
        const n = cuenta.get(clave(l)) || 0;
        if (n) cuenta.set(clave(l), n - 1); else lineas.push(l);
      }
      for (const b of new Set([...deLaCopia.binarios, ...preparado.binarios])) {
        // un texto que git ve como binario (UTF-16) se lee por su marca y se miden sus renglones, como los de un diff (T-2144)
        // la ejecución de historia (que trae `binariosCubiertos`) sigue como siempre: el binario cubierto es «no medido»
        const leidos = out.binariosCubiertos || !miraLasSenales(b, deLinea) ? null : renglonesDeUnBinario(repo, sha, b, { copia: deLaCopia.binarios.includes(b), preparado: preparado.binarios.includes(b), git });
        if (leidos) { lineas.push(...leidos); continue; }
        // lo que no se lee como texto, en una terminación que las señales miran: en el camino corto, «no medido», y decide
        // una persona, como un archivo sin detector (una imagen o un binario de otra cosa no cuenta, como siempre)
        if (!out.binariosCubiertos && miraLasSenales(b, deLinea)) { hallazgos.push(noSeLeeComoTexto(repo, b)); continue; }
        avisos.push(`${quien}: ${b} es binario; no se buscaron señales en él`);
        // la corrida (que trae `binariosCubiertos`): un binario que una señal fuerte de línea cubre no se midió
        if (out.binariosCubiertos && deLinea.some((s) => s.strength === 'strong' && aplica(s, b))) out.binariosCubiertos.push(b);
      }
    }
    // lo sin seguimiento se mira archivo por archivo, sin juntar sus líneas: una carpeta generada sin ignorar (un giga de
    // texto) no queda entera en memoria (T-2368). Sus hallazgos van después de los del diff, como siempre
    const deLoNuevo = [];
    // git lista un repo que está dentro de este (con commits o sin) como `carpeta/`, y un enlace a una carpeta como un
    // archivo más. Lo de adentro no es de este repo y git no lo guarda en él: se avisa con su nombre y no se lee (T-2368).
    // Cualquier otra cosa que no se pueda leer sigue dejando la medición incompleta
    const otraCarpeta = (rel) => {
      if (!sinSeguirDeGit.has(rel)) return null;
      const abs = path.join(repo, rel);
      try {
        if (rel.endsWith('/')) { fs.lstatSync(path.join(abs, '.git')); return 'repo'; }
        return fs.lstatSync(abs).isSymbolicLink() && fs.statSync(abs).isDirectory() ? 'enlace' : null;
      } catch (_) { return null; }
    };
    for (const rel of rels.filter((r) => sinSeguirDeGit.has(r) || !sha)) {
      const otra = otraCarpeta(rel);
      if (otra === 'repo') { avisos.push(`${quien}: ${rel.replace(/\/$/, '')} es otro repo dentro de ${repo}: no se revisaron sus archivos (git no los guarda en este repo)`); continue; }
      if (otra === 'enlace') { avisos.push(`${quien}: ${rel} es un enlace a otra carpeta, dentro de ${repo}: no se revisaron sus archivos (git no los guarda en este repo)`); continue; }
      let txt;
      try {
        const bytes = fs.readFileSync(path.join(repo, rel));
        txt = leerTexto(bytes);
        if (txt === null) {
          // en una terminación que las señales miran, «no medido» (T-2144); lo demás, como siempre
          if (miraLasSenales(rel, deLinea)) { hallazgos.push(noSeLeeComoTexto(repo, rel)); continue; }
          txt = bytes.toString('utf8');
        }
      } catch (e) {
        // borrado: no hay líneas que buscar, y sin base las que tenía un archivo seguido no se pueden ver. Cualquier otra
        // cosa deja la medición incompleta
        if (e && e.code === 'ENOENT') {
          if (!sha && cambios.some((c) => c.ruta === rel)) avisos.push(`${quien}: ${rel} ya no está en ${repo} y ese repo no tiene base: sus líneas borradas no se miraron`);
          continue;
        }
        fallas.push(`${quien}: no pude leer ${rel} en ${repo} (${e && e.code ? e.code : String(e)})`);
        continue;
      }
      // las señales que no miran este archivo no encuentran nada en sus líneas
      const suyas = deLinea.filter((s) => aplica(s, rel));
      if (!suyas.length) continue;
      txt.split('\n').forEach((t, i) => {
        for (const s of suyas) if (s.re.test(t)) deLoNuevo.push({ id: s.id, strength: s.strength, says: s.says, repo, file: rel, line: i + 1, borrada: false, texto: corto(t) });
      });
    }
    for (const l of lineas) {
      for (const s of deLinea) {
        if (aplica(s, l.file) && s.re.test(l.texto)) hallazgos.push({ id: s.id, strength: s.strength, says: s.says, repo, file: l.file, line: l.line, borrada: l.borrada, texto: corto(l.texto) });
      }
    }
    for (const h of deLoNuevo) hallazgos.push(h);
    for (const rel of rels) {
      // primero las señales de ruta, que casi nunca coinciden: «¿es código?» relee la configuración en cada pregunta, y
      // con una carpeta generada eran miles de lecturas (T-2368)
      const deEsta = deRuta.filter((s) => s.re.test(rel));
      if (!deEsta.length || !isCodeFile(rel)) continue;
      for (const s of deEsta) hallazgos.push({ id: s.id, strength: s.strength, says: s.says, repo, file: rel, line: null, borrada: false, texto: '' });
    }
    // un archivo que ya quedó «no medido» por no leerse como texto no se nombra dos veces
    const yaNoMedido = new Set(hallazgos.filter((h) => h.id === SIN_DETECTOR && h.repo === repo).map((h) => h.file));
    hallazgos.push(...sinDetector(repo, rels, lista).filter((h) => !yaNoMedido.has(h.file)));
  } catch (e) {
    fallas.push(`${quien}: no pude leer las líneas cambiadas en ${repo} (${primerRenglon(e)}${primerErrorDePaquete(e)})`);
  }
}

/**
 * Las señales en el cambio de una corrida con historia (el núcleo, lib/run-mode.js): el repo de la corrida contra `base` (el
 * commit de arranque) y cada repo hermano contra su base con `main` (el merge-base con `origin/main`, o con `main`), con
 * lo preparado y lo sin seguimiento. Un repo sin base es una falla: la medición queda incompleta («no medido»).
 * `{ hallazgos, avisos, fallas }`, como `buscar`.
 */
function buscarEnCorrida({ repo, base = null, hermanos = [] } = {}, senales, { git = gitPorDefecto } = {}) {
  const out = { hallazgos: [], avisos: [], fallas: [] };
  const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };
  const vistos = new Set();
  for (const dado of [repo, ...hermanos]) {
    if (!dado) continue;
    // los nombres de `git diff --name-only` son desde la raíz del repo: una carpeta de adentro se mide desde su raíz
    let r = dado;
    try { r = git(dado, ['rev-parse', '--show-toplevel']).trim() || dado; } catch (_) { r = dado; }
    if (vistos.has(real(r))) continue;
    vistos.add(real(r));
    try {
      let sha = dado === repo ? base : null;
      // un hermano con una mezcla de main sin cerrar se mide desde la base de la mezcla: lo que trae no es del cambio
      const correr = (a) => { try { return { ok: true, out: String(git(r, a)).trim() }; } catch (e) { return { ok: false, err: primerRenglon(e) }; } };
      for (const ref of sha ? [] : ['origin/main', 'main']) {
        sha = mergeBaseWithOpenMerge(ref, correr).sha || null;
        if (sha) break;
      }
      if (!sha) { out.fallas.push(`la corrida: ${r} no tiene base con main: no se midió`); continue; }
      const nombres = (args) => git(r, args).split('\0').filter(Boolean);
      // git lista como `carpeta/` un repo anidado o una copia de trabajo sin seguimiento, y un enlace a una carpeta como
      // un archivo más: no son líneas de este repo, y leerlas daría EISDIR, una falla que volvería «no medido» al cambio
      const esCarpeta = (rel) => {
        if (rel.endsWith('/')) return true;
        try { return fs.statSync(path.join(r, rel)).isDirectory(); } catch (_) { return false; }
      };
      const sinSeguir = nombres(['ls-files', '-z', '--others', '--exclude-standard']);
      for (const rel of sinSeguir.filter(esCarpeta)) out.avisos.push(`la corrida: ${rel} en ${r} es una carpeta (otro repo o un enlace): no se buscaron señales en ella`);
      const rels = [...new Set([
        ...nombres(['diff', '--name-only', '-z', '--no-renames', sha]),
        ...nombres(['diff', '--name-only', '-z', '--no-renames', '--cached', sha]),
        ...sinSeguir.filter((rel) => !esCarpeta(rel)),
      ])];
      const binariosCubiertos = [];
      if (rels.length) buscarEnRepo(r, rels, { sha, senales, git, quien: 'la corrida', renombres: false }, { ...out, binariosCubiertos });
      for (const b of binariosCubiertos) out.fallas.push(`la corrida: ${b} en ${r} es binario y lo cubre una señal fuerte: no se midió`);
    } catch (e) {
      out.fallas.push(`la corrida: no pude leer el cambio de ${r} (${primerRenglon(e)})`);
    }
  }
  return out;
}

/** La huella de las señales fuertes: id, archivo, texto de la línea y si es borrada; contadas, sin el número de línea. */
function huella(hallazgos) {
  const filas = hallazgos.filter((h) => h.strength === 'strong').map((h) => `${h.repo}\t${h.file}\t${h.id}\t${h.borrada ? '-' : '+'}\t${h.texto}`).sort();
  return crypto.createHash('sha256').update(filas.join('\n')).digest('hex').slice(0, 16);
}

const descripcion = (h) => `${h.says}, ${h.file}${h.line ? `:${h.line}` : ''}${h.borrada ? ' (borrada)' : ''}`;

module.exports = { DEBILES, DEL_ARNES, LENGUAJES_CON_DATOS, SIN_DETECTOR, MIGRACION, esDePrueba, validarSenales, cargar, buscar, buscarEnCorrida, huella, descripcion, lineasDelDiff, leerTexto };
