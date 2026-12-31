'use strict';
/**
 * batch-scope.js — la parte de una historia que se está haciendo (la tanda que anota `marker.js set-batch`).
 *
 * Una parte vale si declara `files:` no vacío o, sin él, si la historia le ata al menos un archivo (la regla de atar,
 * `tandasQueNombran`: su lista son los atados más los que no se atan a ninguna tanda); cada archivo suyo está en
 * `files_to_create` o `files_to_modify` de la historia, y ningún archivo de código suyo es de otra parte abierta (dos
 * partes abiertas que comparten código se miden como la historia entera; una guía, `suites.json` o
 * `sprint-status.yaml` compartidos no la invalidan).
 * Con una parte válida, el riesgo, la marca de delicada y el tamaño del plan miden la parte más lo que el cambio toca;
 * el pase, su modelo y la revisión de la historia siguen por la historia entera. En duda (la historia no se lee, el
 * bloque no se entiende, la parte no está), la historia entera.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { slashPath } = require('./path-resolver.js');

const sinPunto = (r) => r.replace(/^\.\//, '');
// Los renglones de lista del frontmatter (`- ruta  # comentario`), con la ruta como la lee la lista (entre comillas o no).
function renglonesDeLista(fm) {
  return fm.split(/\r?\n/).map((l) => l.match(/^\s*-\s+(?:(["'])(.*?)\1|([^\s#]+))(.*)$/)).filter(Boolean)
    .map((m) => ({ ruta: sinPunto((m[2] !== undefined ? m[2] : m[3]).trim()), resto: m[4] }));
}

/** Una ruta dentro de una carpeta `.advisors`, en cualquier nivel (también la de un subproyecto, `Back/.advisors/…`). */
const esRegistroDeCorrida = (ruta) => String(ruta).split(/[\\/]/).includes('.advisors');

/**
 * Si un texto de la historia nombra el archivo `rel`: el nombre del archivo, entero, ni pegado a otra palabra ni
 * seguido de otra extensión (un punto final sí lo cierra). Escrito con carpetas, nombra esa ruta: vale si es la de
 * `rel` o una cola suya (`tabs/x.js`), o si `rel` es cola de lo escrito (la ruta desde la carpeta de arriba); otra ruta
 * relativa con el mismo nombre (`lib/x.js` para `src/x.js`) es otro archivo. Una ruta absoluta o desde la casa
 * (`/opt/…`, `~/…`) vale como el nombre a secas: suele ser la copia instalada del mismo archivo. Si otro archivo
 * declarado se llama igual, el nombre solo no dice cuál es: hace falta la ruta entera.
 * Las rutas se comparan sin distinguir mayúsculas ni la forma de los acentos.
 * Límites conocidos (no se separan sin adivinar): el nombre a secas ata aunque quiera decir otro archivo; una ruta con
 * algo pegado adelante (`lista:-src/x.js`) o dos nombres unidos por barra (`a.test.js/x.js`) se leen como otra ruta; un
 * declarado en la raíz (`package.json`) lo ata cualquier `carpeta/package.json`, y uno ajeno más adentro que termina
 * igual (`skills/a/src/x.js` para `src/x.js`) también ata; una ruta con un tramo entre signos (`<pkg>/`, `{m}/`,
 * `[id]/`, `(grupo)/`), una URL o un tachado (`~~x~~`) se corta en el signo, se lee como absoluta y ata.
 */
function nombrador(fm, rel) {
  // los acentos en una sola forma en los tres lados (la ruta, la lista y el texto): Mac guarda una y se escribe la otra
  rel = String(rel).normalize('NFC');
  const items = renglonesDeLista(fm).map((it) => ({ ...it, ruta: String(it.ruta).normalize('NFC') }));
  const gemelos = items.filter((it) => path.basename(it.ruta) === path.basename(rel) && it.ruta !== sinPunto(rel)).length;
  const buscado = (gemelos ? sinPunto(rel) : path.basename(rel)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // con la ruta entera, tampoco vale como cola de otra ruta más larga (`lib/src/a/x.js` no nombra a `src/a/x.js`)
  const antes = gemelos ? '[^\\w./-]' : '[^\\w.-]';
  const patron = `(^|${antes})${buscado}(?=$|[^\\w.-]|\\.(?![\\w-]))`;
  if (gemelos) return (texto) => new RegExp(patron).test(String(texto).normalize('NFC'));
  // si la ruta escrita nombra la declarada lo decide el resolvedor de rutas (writtenNamesPath): sin tramos vacíos, `.`
  // ni `..`, sin mayúsculas y con los acentos en una sola forma; un tramo de elipsis o comodín deja la cola que sigue
  const R = require('./path-resolver.js');
  const propia = sinPunto(rel);
  const literal = slashPath(sinPunto(rel)).replace(/\/+$/, '');
  return (texto) => {
    const t = String(texto).normalize('NFC');
    for (const m of t.matchAll(new RegExp(patron, 'g'))) {
      const fin = m.index + m[0].length;
      // la ruta declarada, escrita entera: la nombra, tenga los caracteres que tenga (`@`, acentos, espacios)
      if (t.slice(0, fin).endsWith(literal) && !/[\w.-]/.test(t[fin - literal.length - 1] || ' ')) return true;
      // la ruta escrita que termina en el nombre: hacia atrás, hasta un separador de texto
      let inicio = m.index + m[1].length;
      while (inicio > 0 && !/[\s`'"()[\]{}<>,;:|=«»“”‘’¿¡!?]/.test(t[inicio - 1])) inicio--;
      let cruda = slashPath(t.slice(inicio, fin));
      // la negrita cierra con asteriscos después del nombre; un comodín no: sólo ahí se sacan los de adelante
      if (t[fin] === '*') cruda = cruda.replace(/^\*+/, '');
      // anclada fuera del repo (absoluta, `~`, una variable, un disco) vale como el nombre: suele ser la copia instalada
      if (R.writtenNamesPath(cruda, propia)) return true;
    }
    return false;
  };
}

/** Los ID de las filas de la tabla de pruebas que nombran el archivo `rel`, con la misma regla que ata un archivo. */
function filasQueNombran(content, rel) {
  if (esRegistroDeCorrida(rel)) return [];
  const fm = (String(content).match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || '';
  const nombra = nombrador(fm, rel);
  const ids = [];
  for (const l of String(content).slice(fm.length).split(/\r?\n/)) {
    const fila = l.match(/^\|\s*([A-Za-z]+\d+\w*)\s*\|/);
    if (fila && nombra(l)) ids.push(fila[1]);
  }
  return ids;
}

/**
 * Las tandas a las que la historia ata un archivo, cualquiera sea su estado: el comentario de su renglón en la lista
 * (`# tanda` y su nombre o su letra), una fila de la tabla de pruebas de esa tanda (`tests` / `tests_pending`) o una
 * tarea de esa tanda (`tasks` / `tasks_pending`) que lo nombra. Las tandas salen de `parsePipelinesBlock`, que lee
 * el bloque en forma de lista y de mapa. Devuelve `[{ name, status }]`. La usan la parte (`validarParte`) y la matriz.
 * Lo que vive en `.advisors/` no se ata a ninguna: es el registro de la ejecución, no algo que una tanda entregue.
 */
function tandasQueNombran(content, rel) {
  if (esRegistroDeCorrida(rel)) return [];
  const fm = (String(content).match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || '';
  const cuerpo = String(content).slice(fm.length);
  const tandas = require('./story-checks.js').parsePipelinesBlock(content)
    .map((t) => ({ name: t.name, status: t.status, tests: [...t.tests, ...t.testsPending], tasks: [...t.tasks, ...t.tasksPending] }));
  if (!tandas.length) return [];
  const items = renglonesDeLista(fm);
  const nombra = nombrador(fm, rel);
  const atadas = new Set();
  // el comentario de su renglón en la lista que nombra la tanda, con la ruta como la lee la lista (entre comillas o no)
  // la ruta del renglón y la pedida, con los acentos en una sola forma (como el nombrador)
  const pedida = sinPunto(String(rel).normalize('NFC'));
  for (const it of items) {
    if (String(it.ruta).normalize('NFC') !== pedida) continue;
    for (const [, letra] of (it.resto.split('#')[1] || '').matchAll(/\btanda\s+([\w-]+)/gi)) {
      for (const t of tandas) if (t.name.toLowerCase() === letra.toLowerCase() || t.name.split('-')[0].toLowerCase() === letra.toLowerCase()) atadas.add(t);
    }
  }
  // una fila de la tabla de pruebas, por su ID
  for (const l of cuerpo.split(/\r?\n/)) {
    const fila = l.match(/^\|\s*([A-Za-z]+\d+\w*)\s*\|/);
    if (fila && nombra(l)) for (const t of tandas) if (t.tests.includes(fila[1])) atadas.add(t);
  }
  // una tarea, con sus renglones de continuación: hasta un renglón en blanco o un título
  for (const bloque of cuerpo.split(/\r?\n(?=\s*-\s*\[.\])/)) {
    const tarea = bloque.match(/^\s*-\s*\[.\][^\n]*?\bTask\s+(\d+)\b/);
    if (tarea && nombra(bloque.split(/\r?\n(?=\s*(?:#|\r?$))/m)[0])) for (const t of tandas) if (t.tasks.includes(Number(tarea[1]))) atadas.add(t);
  }
  return [...atadas].map((t) => ({ name: t.name, status: t.status }));
}

/**
 * La lista de una tanda que no declara `files:`: los archivos de la historia que se le atan (`tandasQueNombran`, o el
 * `files:` de otra parte, que ata a esa otra) más los que no se atan a ninguna tanda, que cualquiera puede tocar.
 * `{ files, atados }`: sin ningún atado propio, la tanda no tiene lista.
 */
function listaDerivada(texto, nombre, tandas) {
  const declarados = require('./run-size.js').declaredFiles(texto).map(normRuta).filter(Boolean);
  const deOtraParte = new Set();
  for (const t of tandas) if (t.name !== nombre && Array.isArray(t.files)) for (const f of t.files) deOtraParte.add(normRuta(f));
  const files = [];
  let atados = 0;
  for (const f of [...new Set(declarados)]) {
    const nombres = tandasQueNombran(texto, f).map((t) => t.name);
    if (nombres.includes(nombre)) { files.push(f); atados++; } else if (!nombres.length && !deOtraParte.has(f)) files.push(f);
  }
  return { files, atados };
}

/** Una ruta como la escribe la historia, en la forma en que se compara: sin comentario, comillas ni `./`, con `/`. */
function normRuta(f) {
  // la regla del resolvedor de rutas: sin la barra final (`src/db/` es la carpeta `src/db`) y sin el prefijo «(repo) »
  // que las listas de la historia permiten (una carpeta entre paréntesis, como `(app)/page.tsx`, es parte de la ruta)
  return require('./path-resolver.js').writtenPath(f);
}

/** Lo que dos partes abiertas pueden compartir sin dejar de valer: lo que igual cuenta en la medición de cada una. */
const COMPARTIBLE = /(^|\/)(suites\.json|sprint-status\.ya?ml)$/i;

/** ¿El archivo cuenta como código para el pisado entre partes? La regla del tamaño (`classifyFile`), sin lo compartible. */
function esCodigoDeParte(f) {
  if (COMPARTIBLE.test(f)) return false;
  return require('./run-size.js').classifyFile(f).kind === 'code';
}

/**
 * La parte `nombre` de la historia (su texto): `{ existe, done, valid, reason, files, sensible, nombre }`. `existe: false`
 * si la historia no la tiene (o no tiene bloque). Nunca tira: lo que no se entiende da una parte inválida.
 */
function validarParte(texto, nombre) {
  const story = require('./story-checks.js');
  let tandas;
  try { tandas = story.parsePipelinesBlock(texto); } catch (e) { return { existe: false, valid: false, reason: `no pude leer el bloque pipelines (${e.message})`, nombre }; }
  const t = tandas.find((x) => x.name === nombre);
  if (!t) return { existe: false, valid: false, reason: `la parte «${nombre}» no está en la historia`, nombre };
  const done = String(t.status || '').toLowerCase() === 'done';
  const base = { existe: true, done, nombre, sensible: t.sensible || null };
  if (Array.isArray(t.problemas) && t.problemas.length) return { ...base, valid: false, files: [], reason: `la parte ${nombre} no se puede leer entera (${t.problemas.join('; ')})` };
  const declarada = Array.isArray(t.files) ? t.files.map(normRuta).filter(Boolean) : [];
  // sin `files:`, la lista sale de lo que la historia le ata a la tanda (más lo que no ata a ninguna)
  let derivada = null;
  if (!declarada.length) {
    derivada = listaDerivada(texto, nombre, tandas);
    if (!derivada.atados) return { ...base, valid: false, files: [], reason: `la parte ${nombre} no declara files: y ningún archivo atado a la tanda ${nombre}` };
  }
  const files = derivada ? derivada.files : declarada;
  const deLaHistoria = new Set(require('./run-size.js').declaredFiles(texto).map(normRuta));
  const fuera = files.filter((f) => !deLaHistoria.has(f));
  if (fuera.length) return { ...base, valid: false, files, reason: `${fuera[0]} está en files: de la parte ${nombre} y no en files_to_create ni files_to_modify de la historia` };
  for (const otra of tandas) {
    if (otra === t || String(otra.status || '').toLowerCase() === 'done') continue;
    // lo de la otra parte: su `files:` o, sin él, lo que la historia le ata (lo que no se ata a ninguna no pisa)
    const suyos = new Set(Array.isArray(otra.files) && otra.files.length ? otra.files.map(normRuta)
      : files.filter((f) => tandasQueNombran(texto, f).some((x) => x.name === otra.name)));
    const pisa = files.find((f) => suyos.has(f) && esCodigoDeParte(f));
    if (pisa) return { ...base, valid: false, files, reason: `${pisa} es código de la parte ${nombre} y de la parte abierta ${otra.name}: se mide la historia entera` };
  }
  return { ...base, valid: true, files, reason: null, ...(derivada ? { derivada: true } : {}) };
}

/**
 * La parte con la que se mide, o null (sin parte, o una que no vale: la historia entera). `story`: la ruta de la
 * historia; `batch`: el nombre de la parte. Una historia que no se lee da null. Una parte done no se mide, salvo con
 * `deLaCorrida`: la tanda de la corrida abierta, que la sesión cerró en la historia antes de «Preparar».
 */
function parteMedible(story, batch, { deLaCorrida = false } = {}) {
  if (!batch || !story) return null;
  let texto;
  try { texto = fs.readFileSync(story, 'utf8'); } catch (e) {
    // una historia que no está no tiene parte; una que está y no se lee se dice: se mide la historia entera sin saberlo
    if (e.code !== 'ENOENT') process.stderr.write(`⚠️  no pude leer la historia ${story} (${e.code || e.message}): no sé su parte ${batch}, se mide la historia entera.\n`);
    return null;
  }
  const p = validarParte(texto, batch);
  if (!p.valid) process.stderr.write(`⚠️  no sé la parte ${batch} de ${story} (${p.reason || 'no es válida'}): se mide la historia entera.\n`);
  return p.valid && (!p.done || deLaCorrida) ? p : null;
}

/** La huella de la lista de una parte: lo que la revisión del plan guarda y la aprobación delegada compara. */
function huellaDeLaLista(files) {
  return crypto.createHash('sha256').update([...(files || [])].map(normRuta).sort().join('\n')).digest('hex');
}

/** El valor de `sensible:` declarado (la historia o la parte), o null: el mismo formato que arriba. */
function sensibleDeclarado(valor) {
  if (valor === null || valor === undefined) return null;
  if (Array.isArray(valor)) return valor.length ? valor.join(', ') : null;
  const v = String(valor).replace(/\s+#.*$/, '').trim().replace(/^['"]|['"]$/g, '').trim();
  return v && v !== '[]' && v.toLowerCase() !== 'false' ? v : null;
}

/**
 * El plan vuelve a «Aprobar el plan», pendiente con una persona: el paso sale de los hechos, entra a los pendientes y la
 * aprobación se borra. Devuelve el marcador (mutado). Sólo el esquema de pasos de ahora (2); en uno viejo no hace nada.
 */
function volverAlPlan(marker, { porDelicado = false } = {}) {
  if (!marker || marker.stepScheme !== 2) return marker;
  marker.stepsCompleted = (marker.stepsCompleted || []).filter((s) => String(s) !== 'approve-plan');
  const pend = (marker.stepsPending || []).map(String);
  // un modo de trabajo sin «Aprobar el plan» no lo tiene que reponer (lib/run-mode.js)
  const enElModo = !marker.workMode || !Array.isArray(marker.workMode.pasos) || marker.workMode.pasos.includes('approve-plan');
  if (enElModo && !pend.includes('approve-plan')) marker.stepsPending = ['approve-plan', ...pend];
  delete marker.planApproval;
  // el cierre que lo devolvió a una persona queda anotado: hasta que una persona lo apruebe, ningún guardado pasa
  if (porDelicado) marker.planVueltoAPersona = { at: new Date().toISOString() };
  return marker;
}

/** ¿El plan volvió a una persona en el cierre y todavía no lo aprobó una? (la aprobación delegada no cuenta) */
const planEsperaPersona = (marker) => !!(marker && marker.planVueltoAPersona && (!marker.planApproval || marker.planApproval.mode === 'revision'));

/** La rama de trabajo de la que salen las ramas de historia en los repos de producto. */
const RAMA_DE_TRABAJO = 'dev';

/** El remoto de un repo y el nombre de su rama principal: `{ remoto, rama }`. Tira si no se sabe cuál es el remoto. */
function principalDe(repo, git) {
  const remotos = git(repo, ['remote']).split('\n').map((s) => s.trim()).filter(Boolean);
  const remoto = remotos.includes('origin') ? 'origin' : (remotos.length === 1 ? remotos[0] : null);
  if (!remoto) throw new Error(remotos.length ? `varios remotos y ninguno se llama origin (${remotos.join(', ')})` : 'el repo no tiene remoto');
  let rama = null;
  try { rama = git(repo, ['symbolic-ref', '--short', `refs/remotes/${remoto}/HEAD`]).replace(`${remoto}/`, '').trim(); } catch (_) { rama = null; }
  if (!rama) {
    for (const r of ['main', 'master']) {
      try { git(repo, ['rev-parse', '--verify', '-q', `refs/remotes/${remoto}/${r}`]); rama = r; break; } catch (_) { /* la siguiente */ }
    }
  }
  return { remoto, rama: rama || 'main' };
}

/**
 * Contra qué se mide lo que cambió un repo: `{ sha, traido }`. `sha`, el punto en común más cercano de la rama con la
 * principal o con `dev`. `traido`, sólo con una unión sin guardar (`MERGE_HEAD`): el commit de esas dos ramas que la unión
 * ya puso en la carpeta (open-merge-base.js), o null si no trae nada de ellas. Las dos ramas se traen antes; con
 * `traer: false` no usa la red, y valen las que ya están en esta copia. Tira si no se puede saber.
 */
function baseDelRepo(repo, { git = gitDe, traer = true } = {}) {
  // la rama principal del remoto: la que dice su HEAD, o main, o master; el remoto, origin o el único que hay
  const { remoto, rama } = principalDe(repo, git);
  const deLaCopia = (r) => `refs/remotes/${remoto}/${r}`;
  const probar = (args) => { try { return { ok: true, out: git(repo, args) }; } catch (e) { return { ok: false, err: e.message }; } };
  const uniendo = probar(['rev-parse', '--verify', '-q', 'MERGE_HEAD']).ok;
  const comun = (r) => {
    if (traer) git(repo, ['fetch', '--quiet', '--no-tags', '--', remoto, r]);
    const punta = traer ? 'FETCH_HEAD' : deLaCopia(r);
    const sha = git(repo, ['merge-base', 'HEAD', punta]);
    const mb = uniendo ? require('./open-merge-base.js').mergeBaseWithOpenMerge(punta, probar) : {};
    return { sha, traido: mb.enMezcla ? mb.sha : null };
  };
  // la rama exacta: `for-each-ref` también contesta las que cuelgan de ella (`dev/x`)
  const hayDeTrabajo = () => (traer ? git(repo, ['ls-remote', '--heads', '--', remoto, `refs/heads/${RAMA_DE_TRABAJO}`])
    : git(repo, ['for-each-ref', '--format=%(refname)', deLaCopia(RAMA_DE_TRABAJO)]).split('\n').includes(deLaCopia(RAMA_DE_TRABAJO)));
  const candidatas = [comun(rama)];
  // una rama que sale de `dev` se mide contra dev si está más cerca: lo que dev tiene de otras historias y todavía no
  // llegó a la principal no es de esta rama. Sin `dev` en el remoto, sólo la principal
  if (rama !== RAMA_DE_TRABAJO && hayDeTrabajo()) {
    try { candidatas.push(comun(RAMA_DE_TRABAJO)); } catch (e) {
      // exit 1: dev no tiene historia en común con la rama, y no sirve de base
      if (e.status !== 1) throw e;
    }
  }
  // el más cercano a `punta`: el que le deja menos commits afuera
  const masCercano = (shas, punta) => shas.map((sha) => ({ sha, adelante: Number(git(repo, ['rev-list', '--count', `${sha}..${punta}`])) }))
    .sort((x, y) => x.adelante - y.adelante)[0].sha;
  const traidos = candidatas.map((c) => c.traido).filter(Boolean);
  return { sha: masCercano(candidatas.map((c) => c.sha), 'HEAD'), traido: traidos.length ? masCercano(traidos, 'MERGE_HEAD') : null };
}

/**
 * `archivos` (lo que cambió contra `base`) sin lo que puso en la carpeta una unión sin guardar con la rama principal o con
 * `dev` (`traido`, de `baseDelRepo`; null, tal cual). Cuenta lo que tocó un commit de la rama, aunque ya esté empujado en
 * la que se une; lo que difiere de lo traído; y lo traído que se borró o volvió a como estaba, que contra `base` no se ve.
 * `enLaCarpeta(sha)`: lo que difiere de ese commit, con lo sin seguimiento. `entre(rango)`: lo que cambió entre commits.
 */
function sinLoTraido({ archivos, base, traido, enLaCarpeta, entre }) {
  if (!traido) return archivos;
  const distintos = enLaCarpeta(traido);
  const unidos = new Set(entre(`HEAD...${traido}`));
  const suyos = new Set([...entre(`${base}..HEAD`), ...distintos]);
  return [...new Set([...archivos.filter((f) => suyos.has(f)), ...distintos.filter((f) => unidos.has(f))])];
}

/**
 * Los archivos que cambió un repo contra su base (`baseDelRepo`), pruebas incluidas, más lo que está sin guardar:
 * `{ archivos }`, o `{ problema }` si no se pudo medir (sin red, git que no contesta). `traer`, como en `baseDelRepo`.
 */
function cambiosDelRepo(repo, { git = gitDe, traer = true } = {}) {
  let base;
  try { base = baseDelRepo(repo, { git, traer }); } catch (e) {
    return { problema: `no pude ${traer ? 'traer' : 'leer'} la rama principal para medir el diff entero (${String(e.message || e).split('\n')[0]})` };
  }
  let archivos;
  try {
    // separadas por NUL: sin eso git pone entre comillas y escapa una ruta con tildes o eñes, y las reglas no la reconocen
    const lista = ([sub, ...resto]) => git(repo, [sub, '-z', ...resto]).split('\0').filter(Boolean);
    // sin detección de renombres: un archivo movido cuenta por sus dos rutas (la vieja puede ser la delicada)
    const entre = (rango) => lista(['diff', '--name-only', '--no-renames', rango]);
    const enLaCarpeta = (sha) => [...new Set([...entre(sha), ...lista(['diff', '--name-only', '--no-renames', '--cached', sha]),
      ...lista(['ls-files', '--others', '--exclude-standard'])])];
    archivos = sinLoTraido({ archivos: enLaCarpeta(base.sha), base: base.sha, traido: base.traido, enLaCarpeta, entre });
  } catch (e) { return { problema: `no pude listar el diff entero (${String(e.message || e).split('\n')[0]})` }; }
  // sólo se descuenta el papeleo del arnés: la evidencia de `.advisors/` y los trozos de memoria
  const { esPapeleo } = require('./adhoc-list.js');
  return { archivos: archivos.filter((f) => !esPapeleo(f)).sort() };
}

/**
 * El cierre de una corrida con el plan aprobado por delegación, en su repo: lo cambiado (`cambiosDelRepo`) se vuelve a
 * medir con la marca de delicada. `{ medir: false }` sin plan delegado, salvo con `siempre`; `{ problema }` si no se pudo
 * medir; `{ delicado, archivos }` con lo medido. `delicada(files)`: la marca de la historia sobre esa lista
 * (computeDelicate).
 */
function cierreDelPlanDelegado({ marker, repo, delicada, git = gitDe, siempre = false }) {
  if (!siempre && (!marker || !marker.planApproval || marker.planApproval.mode !== 'revision')) return { medir: false };
  if (!repo) return { problema: 'la corrida no dice su repo' };
  const c = cambiosDelRepo(repo, { git });
  if (c.problema) return c;
  const d = delicada(c.archivos);
  return { delicado: d && d.value ? d : null, archivos: c.archivos };
}

/**
 * Los otros repos en los que la corrida cambió algo, además del suyo: `[{ repo, nombre, rama, ajena, declarado }]`. Son los
 * de la foto del pedido (save-ok.js `reposDeLaCorrida`): el de la historia, los hermanos declarados con cambios y los que
 * editó la sesión, estén declarados o no. Un hermano que está en el disco y no es un repo de git no se puede medir: va con
 * `problema`. Otra copia del repo de la corrida entra sólo si la sesión editó en ella: ahí trabajan otras. `ajena`: la rama
 * no es la de la corrida ni nombra la historia. Tira si no se puede saber cuáles son.
 */
function otrosRepos({ marker, story }) {
  const so = require('./save-ok.js');
  const cr = require('./companion-repos.js');
  const R = require('./path-resolver.js');
  const propio = so.raizDe(marker.repoPath);
  const hermanos = cr.companionRoots(marker.repoPath, story);
  const declarados = [propio, story ? so.raizDe(story) : null, ...hermanos].filter(Boolean);
  const editados = archivosEditados(marker);
  const rama = cr.ramaDe(propio);
  const numero = cr.numeroDeLaStory(story);
  const sueltos = hermanos.filter((h) => !so.raizDe(h)).map((repo) => ({ repo, nombre: path.basename(repo), rama: null, ajena: false, declarado: true, problema: 'no es un repo de git' }));
  const repos = so.reposDeLaCorrida({ marker: { ...marker, storyPath: story }, hermanos })
    .filter((r) => !R.samePath(r, propio) && (!R.sameRepo(r, propio) || editados.some((f) => R.isInside(f, r))));
  return [...sueltos, ...repos.map((repo) => {
    const suya = cr.ramaDe(repo);
    return { repo, nombre: path.basename(repo), rama: suya, ajena: !!suya && suya !== rama && !cr.ramaNombraLaStory(suya, numero),
      declarado: declarados.some((d) => R.samePath(d, repo) || R.sameRepo(d, repo)) };
  })];
}

/** Las rutas reales de lo que la sesión editó en la corrida (`fileEvents`). */
function archivosEditados(marker) {
  const { realPath } = require('./path-resolver.js');
  return [...new Set((Array.isArray(marker.fileEvents) ? marker.fileEvents : []).map((e) => e && e.path).filter(Boolean))].map((f) => realPath(f));
}

/** `otros` (`otrosRepos`) con lo que cambió cada uno: `archivos` (sin la propia historia) o `problema`. `traer`, como en `cambiosDelRepo`. */
function cambiosDeLosOtros({ marker, story, traer = true, otros = otrosRepos({ marker, story }) }) {
  const { realPath } = require('./path-resolver.js');
  const historia = story ? realPath(story) : null;
  return otros.map((o) => {
    if (o.problema) return o;
    const c = cambiosDelRepo(o.repo, { traer });
    return c.problema ? { ...o, ...c } : { ...o, archivos: c.archivos.filter((f) => realPath(path.join(o.repo, f)) !== historia) };
  });
}

/**
 * El cierre en todos los repos de la corrida: el suyo (`cierreDelPlanDelegado`) y los otros (`cambiosDeLosOtros`), cada
 * uno medido con su configuración. Una lista con lo de cada uno; los otros traen `nombre`, `rama` y `ajena`. Si el suyo no
 * se pudo medir, va solo. `siempre`: también con un plan que aprobó una persona. `delicada(files, repo)`: la marca de la
 * historia en ese repo. `lista()`: los otros repos (`otrosRepos`).
 */
function cierreDeLosRepos({ marker, repo, story, delicada, lista, siempre }) {
  const propio = { repo, ...cierreDelPlanDelegado({ marker, repo, delicada: (files) => delicada(files, repo), siempre }) };
  if (propio.medir === false || propio.problema) return [propio];
  let otros;
  try { otros = cambiosDeLosOtros({ marker, story, otros: lista() }); } catch (e) {
    return [propio, { problema: `no pude saber qué otros repositorios cambió la historia (${String(e.message || e).split('\n')[0]})` }];
  }
  return [propio, ...otros.map((o) => {
    if (o.problema) return { ...o, problema: `no pude medir el repositorio ${o.nombre} (${o.problema})` };
    const d = delicada(o.archivos, o.repo);
    return { ...o, delicado: d && d.value ? d : null };
  })];
}

/** El motivo de lo delicado de cada repo, en un renglón; el de otro repo empieza con su nombre: «(formularios) …». */
const motivoDe = (delicados) => delicados.map((r) => `${r.nombre ? `(${r.nombre}) ` : ''}${r.delicado.reason}`).join('; ');

/** De qué otros repos y de qué ramas sale lo que frenó (`[{ nombre, rama, ajena }]`), en renglones para la persona. */
function deDondeViene(lugares, storyId) {
  return (lugares || []).flatMap((l) => [`  Está en otro repositorio de la historia: ${l.nombre}, rama ${l.rama || '(ninguna)'}.`,
    ...(l.ajena ? [`  Esa rama no nombra la historia ${storyId}: si el cambio es de otra tarea, decíselo a la persona antes de que apruebe.`] : [])]);
}

/**
 * Un aviso por cada repo que la sesión editó y que el de la ejecución no declara como compañero: sus pruebas y las señales
 * del modo de trabajo miran sólo los declarados. No frena. `lista()`: los otros repos (`otrosRepos`), que se piden sólo si
 * la sesión editó en otro repo de git.
 */
function avisarSinDeclarar({ marker, lista }) {
  const { isInside, realPath, nearestGitFolder } = require('./path-resolver.js');
  if (!marker || !marker.repoPath) return;
  const propio = realPath(marker.repoPath);
  if (!archivosEditados(marker).some((f) => !isInside(f, propio) && nearestGitFolder(f))) return;
  let otros;
  try { otros = lista(); } catch (e) {
    process.stderr.write(`⚠️  cierre: no pude mirar si la historia cambió un repositorio sin declarar (${String(e.message || e).split('\n')[0]}).\n`);
    return;
  }
  for (const o of otros.filter((x) => !x.declarado)) {
    process.stderr.write(`⚠️  cierre: la historia cambió el repositorio ${o.nombre}, que el de la ejecución no declara como compañero: sus pruebas y las `
      + 'señales del modo no lo miran. Se declara en .tycon/advisors.yaml, en evidence.companion_repos.\n');
  }
}

/** Lo delicado en palabras para una persona, por la regla de fábrica que lo dice: se muestra tal cual. */
const QUE_TOCA = Object.freeze({
  'base-de-datos': 'Cómo se guardan los datos',
  permisos: 'Quién puede entrar o ver algo',
  secretos: 'Cómo se cuidan las claves',
  pagos: 'Lo que se cobra o se paga',
  produccion: 'Cómo se publica, o lo que ya usan los clientes',
  'controles-del-arnes': 'Cómo se revisa, se prueba o se instala el trabajo',
  dependencias: 'Una pieza hecha por otros, que se suma o cambia de versión',
  concurrencia: 'Una parte que hace varias cosas al mismo tiempo',
  declarada: 'Una parte que la historia marca como delicada',
});
const SIN_COMPROBAR = 'No se pudo comprobar si toca algo importante';
/**
 * Todo lo que toca un cambio que salió delicado. `delicado` trae sólo el primer motivo (computeDelicate corta ahí): los
 * demás salen de lo que declara la historia, medida con un archivo que no toca nada, y de pasar cada archivo por cada
 * regla, para que una tabla no quede callada detrás de otra cosa. Un archivo que no se puede mirar no calla a los demás.
 */
function queToca(delicado, { story = null, repo = null, files = [] } = {}) {
  const RP = require('./risk-paths.js');
  const PR = require('./pipeline-risk.js');
  const v = (value, rule, reason) => ({ value, rule, reason: `${rule}: ${reason}` });
  const deUno = (f) => {
    try {
      const c = PR.concurrenciaDelAlcance([{ rel: f, abs: require('path').join(repo, f) }], { repo, raices: [repo] });
      return [RP.riesgoDeArchivos([f], { repo }), v(RP.RE_RUTA_SENSIBLE.test(f), 'rutas-sensibles', f), v(RP.RE_PORTON.test(f), 'porton-instalador-migracion', f),
        v(RP.RE_PRODUCCION.test(f), 'produccion', f), v(RP.esManifiesto(f), 'dependencias', f), v(Boolean(c.archivo), 'concurrencia', `${c.archivo} ${c.por}`),
        v(Boolean(c.noPude), 'no-pude-saber', c.noPude)];
    } catch (e) { return [v(true, 'no-pude-saber', e.message)]; }
  };
  const declarado = story ? [[PR.computeDelicate({ story, repo, files: ['README.md'] }), []]] : [];
  const hits = [[delicado, files], ...declarado, ...(repo ? files.flatMap((f) => deUno(f).map((x) => [x, [f]])) : [])]
    .flatMap(([x, lista]) => require('./rule-check.js').nombrar(x, { story, repo, files: lista }));
  return [...new Set(hits.map(({ regla }) => {
    if (regla === null) return SIN_COMPROBAR;
    if (/^(superficie|concurrencia)-/.test(regla)) return 'Una parte que el equipo pidió mirar siempre';
    return QUE_TOCA[regla] || 'Una parte que conviene mirar antes de publicar';
  }))];
}

/**
 * Con lo delicado en manos de la revisión del plan (plan-review.js `delicadaPorSuRevision`), el cierre no frena: mide el
 * cambio entero y deja en gates.log de `estado` qué toca, para quien lo mira antes de publicarlo. El último renglón
 * `delicate-to-look-at` de la historia es el que vale; sin poder medir, lo dice en `toca`.
 */
function anotarQueToca({ marker, medir, story, estado, sid }) {
  let toca = [];
  let reason = null;
  try {
    const medidos = medir();
    const mal = medidos.find((r) => r.problema);
    if (mal) throw new Error(mal.problema);
    const delicados = medidos.filter((r) => r.delicado);
    if (delicados.length) {
      reason = motivoDe(delicados);
      toca = [...new Set(delicados.flatMap((r) => queToca(r.delicado, { story, repo: r.repo, files: r.archivos })))];
    }
  } catch (e) {
    toca = [SIN_COMPROBAR];
    reason = `no pude saber: ${String((e && e.message) || e).split('\n')[0]}`;
  }
  // es la única señal para quien lo mira al final: si no se puede escribir se dice (appendLog lo callaría), sin frenar
  try {
    fs.appendFileSync(require('path').join(estado, 'gates.log'),
      `${JSON.stringify({ ts: new Date().toISOString(), sessionId: sid, name: 'delicate-to-look-at', status: 'ok', story: marker.storyId, toca, reason })}\n`);
  } catch (e) {
    process.stderr.write(`⚠️  cierre: no pude anotar qué toca este cambio (${e.code || e.message}). Quien lo mira antes de publicarlo no lo va a ver: decíselo. Toca: ${toca.join(' · ') || 'nada delicado'}.\n`);
  }
}

/**
 * El freno del cierre, con el marcador de la sesión (`markerPath`): `{ texto }` si no guarda, o null. Si el diff entero
 * sale delicado con el plan aprobado por la coordinadora, «Aprobar el plan» vuelve a pendiente con una persona (se
 * escribe en el marcador y en gates.log de `estado`); el código queda en la rama. Sin red, no guarda. Si la organización
 * deja lo delicado a la revisión del plan, no frena: anota qué toca (`anotarQueToca`). El diff entero es el de todos los
 * repos que cambió la corrida (`cierreDeLosRepos`); uno editado y sin declarar además se avisa (`avisarSinDeclarar`).
 */
function frenoDelCierre({ markerPath, estado, sid }) {
  let marker;
  // el marcador puede venir escrito por el bash de Git (`/c/…`): sus rutas van a git, en la forma de esta máquina
  try { marker = require('./path-resolver.js').nativeRecord(JSON.parse(fs.readFileSync(markerPath, 'utf8'))); } catch (e) {
    // sin marcador no hay corrida que cerrar; uno que no se lee (roto, sin permiso) no deja saber si el plan era delegado
    if (e && e.code === 'ENOENT') return null;
    return { texto: `🔒 cierre: no pude leer el marcador de la corrida (${String(e.message || e).split('\n')[0]}). Sin leerlo no sé si el plan lo aprobó la coordinadora: no se guarda.` };
  }
  const repo = (marker && marker.repoPath) || null;
  const story = marker && marker.storyPath ? (path.isAbsolute(marker.storyPath) ? marker.storyPath : path.join(repo || process.cwd(), marker.storyPath)) : null;
  // los otros repos, una sola vez: los usan el aviso y la medida
  let otros = null;
  const lista = () => { otros = otros || otrosRepos({ marker, story }); return otros; };
  avisarSinDeclarar({ marker, lista });
  const alFinal = !!(marker && marker.planApproval) && require('./plan-review.js').delicadaPorSuRevision(marker);
  // el cierre ya lo devolvió a una persona: repetir el commit no lo saltea
  if (planEsperaPersona(marker) && !alFinal) {
    return { texto: ['🔒 cierre: el diff entero salió delicado y «Aprobar el plan» volvió a una persona. Hasta que lo apruebe ella, no se guarda (la aprobación de la coordinadora no alcanza).',
      ...deDondeViene(marker.planVueltoAPersona.otrosRepos, marker.storyId)].join('\n') };
  }
  // con lo delicado al final, se anota qué toca haya aprobado quien haya aprobado el plan
  if (!marker || !marker.planApproval || (marker.planApproval.mode !== 'revision' && !alFinal)) return null;
  // con modo de trabajo, el motivo dice qué regla lo pide (rule-check.js); el veredicto es el de computeDelicate
  const RC = require('./rule-check.js');
  const medir = () => cierreDeLosRepos({ marker, repo, story, lista, siempre: alFinal,
    delicada: (files, r) => (files.length ? RC.delicada(marker, { story, repo: r, files }) : { value: false }) });
  if (alFinal) {
    anotarQueToca({ marker, medir, story, estado, sid });
    return null;
  }
  // la coordinadora ya lo aprobó como delicado, con `plan-approval:delicada` delegada en el perfil: no hay qué reabrir
  if (marker.planApproval.delicada === true) return null;
  const medidos = medir();
  const io = require('./story-gate-io.js');
  // primero lo que no se pudo medir: con el plan reabierto por lo demás, una persona lo aprobaría sin saber de eso
  const mal = medidos.find((x) => x.problema);
  if (mal) {
    try { io.appendLog(estado, 'gates.log', sid, { name: 'close-whole-diff', status: 'blocked', story: marker.storyId, reason: mal.problema }); } catch (_) { /* el freno sale igual */ }
    return { texto: `🔒 cierre: ${mal.problema}. El plan lo aprobó la coordinadora: sin medir el diff entero no se guarda.` };
  }
  const delicados = medidos.filter((x) => x.delicado);
  if (!delicados.length) return null;
  const reason = motivoDe(delicados);
  const deOtros = delicados.filter((x) => x.nombre).map(({ nombre, rama, ajena }) => ({ nombre, rama, ajena }));
  volverAlPlan(marker, { porDelicado: true });
  if (deOtros.length && marker.planVueltoAPersona) marker.planVueltoAPersona.otrosRepos = deOtros;
  // las rutas de la corrida, absolutas contra su repo, como las escribe marker.js (lib/run-dir.js)
  fs.writeFileSync(markerPath, JSON.stringify(require('./run-dir.js').marcadorConRutas(marker, { avisar: true }), null, 2));
  try {
    io.appendLog(estado, 'gates.log', sid, { name: 'plan-reopened', status: 'ok', story: marker.storyId, motivo: 'el diff entero sale delicado', regla: delicados[0].delicado.rule, reason,
      ...(deOtros.length ? { otrosRepos: deOtros } : {}) });
  } catch (_) { /* el freno sale igual */ }
  return {
    texto: [
      `🔒 cierre: el diff entero sale delicado — ${reason}.`,
      ...deDondeViene(deOtros, marker.storyId),
      '  El plan lo aprobó la coordinadora para una parte; con este diff lo aprueba una persona. «Aprobar el plan» volvió a',
      '  pendiente, y el código queda en la rama.',
      '  Salidas (de una persona): aprobar el plan para el diff entero, o cerrar la historia como deuda con marker.js close-as-debt.',
    ].join('\n'),
  };
}

/**
 * Las rutas de `concurrency_paths:` de la configuración del repo (una lista; sin el archivo o sin declaración,
 * ninguna). El archivo se elige como en `deepReviewAlwaysPaths`: `.tycon/advisors.yaml`, y `.tycon/advisors.yml` si el
 * primero no está o su texto está vacío. La lista se lee con el mismo lector que `deep_review_always_paths:`
 * (`configListPaths` de frontmatter-list.js), en todas sus formas; cada ruta, sin la barra final ni el prefijo de repo.
 * Un archivo que existe y no se lee tira el error: quien llama lo dice, no lo toma como «sin declaración».
 */
function rutasDeConcurrencia(repo) {
  const leer = (nombre) => {
    try { return fs.readFileSync(require('path').join(repo, '.tycon', nombre), 'utf8'); } catch (e) {
      if (e && e.code === 'ENOENT') return null;
      throw e;
    }
  };
  const texto = leer('advisors.yaml') || leer('advisors.yml');
  if (!texto) return [];
  return require('./frontmatter-list.js').configListPaths(texto, 'concurrency_paths').map(normRuta).filter(Boolean);
}
// `**/` es cero o más carpetas (`src/**/lock.js` también es src/lock.js), como en lib/match-glob.js; un `**` suelto, cualquier cosa
const comoPatron = (p) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\u0002').replace(/\*\*/g, '\u0001').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')
  .replace(/\u0002/g, '(?:.*/)?').replace(/\u0001/g, '.*')}(/.*)?$`);

/**
 * Las dos señales, como aviso (no cambian el riesgo ni el pase; la concurrencia, además, hace delicada la historia en
 * `computeDelicate` de pipeline-risk.js, que mira también el contenido): «ninguna prueba lo ataja» (un archivo
 * de código a modificar que ningún archivo de prueba del árbol nombra, por su nombre sin extensión; nunca se miran
 * `specs/qa/` ni `.advisors/`) y concurrencia (la parte toca una ruta que el repo declara en `concurrency_paths:`; sin
 * declaración, nada: no se mira el contenido). Con una parte válida, miran la parte; sin ella, la historia entera.
 * `raices`: el repo y sus compañeros declarados. Devuelve una lista de textos.
 */
function senales({ story, repo, batch, raices }) {
  const out = [];
  if (!story || !repo) return out;
  let texto;
  try { texto = fs.readFileSync(story, 'utf8'); } catch (e) {
    out.push(`ninguna prueba lo ataja: no medido, no pude leer la historia (${String(e.message || e).split('\n')[0]})`);
    return out;
  }
  const parte = batch ? parteMedible(story, batch) : null;
  const runSize = require('./run-size.js');
  const modificar = (() => {
    const m = texto.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!m) return [];
    const lineas = m[1].split(/\r?\n/);
    const i = lineas.findIndex((l) => /^files_to_modify\s*:/.test(l));
    if (i < 0) return [];
    // la lista en línea (`[a, b]`), con un comentario en el renglón de la clave, o en bloque con comentarios entre ítems
    const enLinea = lineas[i].replace(/^files_to_modify\s*:\s*/, '').replace(/\s+#.*$/, '').trim();
    if (enLinea.startsWith('[')) return enLinea.replace(/^\[|\]$/g, '').split(',').map(normRuta).filter(Boolean);
    const r = [];
    for (const l of lineas.slice(i + 1)) {
      if (/^\s*(#.*)?$/.test(l)) continue;
      const it = l.match(/^\s*-\s+(.*)$/);
      if (it) r.push(normRuta(it[1])); else if (/^\S/.test(l)) break;
    }
    return r.filter(Boolean);
  })();
  const alcance = parte ? parte.files : runSize.declaredFiles(texto).map(normRuta);
  const codeFiles = require('./code-files.js');
  const aModificar = alcance.filter((f) => modificar.includes(f) && runSize.classifyFile(f).kind === 'code' && !codeFiles.isTestFile(f));
  if (aModificar.length) {
    const pruebas = [];
    const sinListar = [];
    for (const r of (raices && raices.length ? raices : [repo])) {
      let lista = [];
      try { lista = gitDe(r, ['ls-files']).split('\n').filter(Boolean); } catch (e) { sinListar.push(`${r} (${String(e.message || e).split('\n')[0]})`); }
      for (const f of lista) {
        if (/^(specs\/qa|\.advisors)\//.test(f) || !codeFiles.isTestFile(f)) continue;
        try { pruebas.push(fs.readFileSync(require('path').join(r, f), 'utf8')); } catch (_) { /* una que no se lee no nombra nada */ }
      }
    }
    const todo = pruebas.join('\n');
    // sin poder listar las pruebas de un repo, la señal no se mide: se dice, en vez de avisar sin base
    if (sinListar.length) out.push(`ninguna prueba lo ataja: no medido, no pude listar las pruebas de ${sinListar.join(', ')}`);
    else {
      for (const f of aModificar) {
        const nombre = require('path').posix.basename(f).replace(/\.[^.]+$/, '');
        const re = new RegExp(`(^|[^\\w-])${nombre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\w-]|$)`);
        if (nombre && !re.test(todo)) out.push(`ninguna prueba lo ataja: ${f} se modifica y ningún archivo de prueba lo nombra`);
      }
    }
  }
  let conc = [];
  try { conc = rutasDeConcurrencia(repo).map(comoPatron); } catch (e) {
    out.push(`concurrencia: no medido, no pude leer .tycon/advisors.yaml (${String(e.message || e).split('\n')[0]})`);
  }
  for (const f of alcance) {
    if (conc.some((re) => re.test(f))) out.push(`concurrencia: ${f} está en concurrency_paths de .tycon/advisors.yaml`);
  }
  return out;
}

function gitDe(repo, args) {
  // con tope propio: la lista del árbol entero (`ls-files`) pasa 1 MiB en un repo grande, y sin él Node la corta (ENOBUFS).
  // Sin el monitor de archivos del repo (`core.fsmonitor`), que es un programa
  return require('./path-resolver.js').gitOrThrow(repo, ['-c', 'core.fsmonitor=false', ...args], { timeout: 30000, maxBuffer: 64 * 1024 * 1024 }).trim();
}

module.exports = { sinPunto, renglonesDeLista, esRegistroDeCorrida, tandasQueNombran, filasQueNombran, normRuta, validarParte, parteMedible, huellaDeLaLista, sensibleDeclarado, esCodigoDeParte, volverAlPlan, planEsperaPersona, QUE_TOCA, queToca, cierreDelPlanDelegado, baseDelRepo, sinLoTraido, cambiosDeLosOtros, frenoDelCierre, senales, rutasDeConcurrencia, comoPatron };
