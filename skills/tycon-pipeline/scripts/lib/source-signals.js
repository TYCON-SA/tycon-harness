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
 *   descripcion(h)             «una llamada a un proceso, src/a.tsx:42».
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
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
  const r = spawnSync('git', ['-C', repo, '--literal-pathspecs', '-c', 'core.quotepath=false', ...args], { windowsHide: true, encoding: 'utf8', timeout: 10000, maxBuffer: SALIDA_MAX });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(String(r.stderr || '').split('\n')[0] || `git salió con ${r.status}`);
  return r.stdout;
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
    const sinSeguirDeGit = new Set(git(repo, ['ls-files', '-z', '--others', '--exclude-standard', '--', ...rels]).split('\0').filter(Boolean));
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
        avisos.push(`${quien}: ${b} es binario; no se buscaron señales en él`);
        // la corrida (que trae `binariosCubiertos`): un binario que una señal fuerte de línea cubre no se midió
        if (out.binariosCubiertos && deLinea.some((s) => s.strength === 'strong' && aplica(s, b))) out.binariosCubiertos.push(b);
      }
    }
    for (const rel of rels.filter((r) => sinSeguirDeGit.has(r) || !sha)) {
      let txt;
      try { txt = fs.readFileSync(path.join(repo, rel), 'utf8'); } catch (e) {
        // borrado: no hay líneas que buscar, y sin base las que tenía un archivo seguido no se pueden ver. Cualquier otra
        // cosa deja la medición incompleta
        if (e && e.code === 'ENOENT') {
          if (!sha && cambios.some((c) => c.ruta === rel)) avisos.push(`${quien}: ${rel} ya no está en ${repo} y ese repo no tiene base: sus líneas borradas no se miraron`);
          continue;
        }
        fallas.push(`${quien}: no pude leer ${rel} en ${repo} (${e && e.code ? e.code : String(e)})`);
        continue;
      }
      txt.split('\n').forEach((t, i) => lineas.push({ file: rel, line: i + 1, borrada: false, texto: t }));
    }
    for (const l of lineas) {
      for (const s of deLinea) {
        if (aplica(s, l.file) && s.re.test(l.texto)) hallazgos.push({ id: s.id, strength: s.strength, says: s.says, repo, file: l.file, line: l.line, borrada: l.borrada, texto: corto(l.texto) });
      }
    }
    for (const rel of rels) {
      if (!isCodeFile(rel)) continue;
      for (const s of deRuta) if (s.re.test(rel)) hallazgos.push({ id: s.id, strength: s.strength, says: s.says, repo, file: rel, line: null, borrada: false, texto: '' });
    }
    hallazgos.push(...sinDetector(repo, rels, lista));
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

module.exports = { DEBILES, DEL_ARNES, LENGUAJES_CON_DATOS, SIN_DETECTOR, MIGRACION, esDePrueba, validarSenales, cargar, buscar, buscarEnCorrida, huella, descripcion, lineasDelDiff };
