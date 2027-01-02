/**
 * pipeline-risk.js — una parte de pipeline.js (la cargan otras partes).
 *
 * Responsabilidad: el tamaño y el riesgo de una corrida.
 *
 * Lo que cambia mientras corre (los avisos del portón, la sesión para la que se trabaja) y las rutas del despachador
 * se leen de `estadoPipeline`, en el módulo compartido, en el momento de usarlos.
 */
const { estadoPipeline, companionLib, deepReviewConfig, esLaStoryDelMarcador, fs, matchGlob, parseFrontmatterPipeline, path, readSessionMarker, readText } = require('./pipeline-shared.js');
const { relativeInside, slashPath } = require('./path-resolver.js');

// ── Frontmatter helpers para next/start/risk-class ───────────────────────────
// parseFrontmatterPipeline (más abajo) es single-line; esto da las LISTAS del frontmatter (`files_to_modify`,
// `files_to_create`). Las lee la función común, igual escritas con sangría, al margen o en línea: con un lector propio
// que entendía sólo la primera, una historia escrita de las otras dos se clasificaba sin sus archivos.
const { declaredPaths, configListPaths } = require('./frontmatter-list.js');
function parseFrontmatterList(content, key) {
  return declaredPaths(content, key);
}

// ── pipeline.js risk-class ───
// Clasifica la story en LOW o NORMAL: lo usan la revisión adversarial de la story y el tamaño de la corrida. Ningún
// plan se aprueba solo por ser LOW: lo aprueba una persona, o la coordinadora con la revisión automática.
// Además dice si la story es delicada (`computeDelicate`): el plan de una delicada lo aprueba siempre el dev.
// ── El tamaño de la corrida: liviana (sólo documentación) o completa. Lo clasifica lib/run-size.js por
// lo que la story DECLARA; `args.runSize` (el forzado del marcador, que sólo leen las ramas de línea de comandos)
// manda. Sin story legible, completa. El repo aporta sus superficies del pase adversarial.
const runSizeLib = require('./run-size.js');
// las expresiones de riesgo alto (migraciones, rutas sensibles, concurrencia): una sola copia, en topics.js (@story-9.9)
const topicsLib = require('./topics.js');
function computeRunSize(args) {
  if (args.runSize && runSizeLib.SIZES.includes(args.runSize.size)) {
    const forzado = { size: args.runSize.size, reason: `forzado a mano: ${args.runSize.reason || '(sin motivo)'}`, first_code_file: null, forced: true };
    // `set-size` sólo ve lo que la story declara: si el cambio toca código, liviana sin la firma del dueño apagaría el
    // pase. Ahí manda lo que el cambio toca, y el forzado no vale.
    if (forzado.size !== 'liviana' || args.runSize.firmado) return forzado;
    const real = computeRunSize({ ...args, runSize: null });
    if (real.size === 'liviana') return forzado;
    return { ...real, reason: `forzada a liviana sin la firma de una persona, y el cambio toca código: no vale · ${real.reason}`, forced_ignored: true };
  }
  const content = args.story && fs.existsSync(args.story) ? readText(args.story) : '';
  const repo = args.repo && fs.existsSync(args.repo) ? args.repo : null;
  // Lo declarado Y lo que el cambio toca de verdad (`--files`, el diff): una story que declara un .md y toca código no
  // puede salir liviana (pase adversarial). Sin story no hay tamaño: sólo con el diff no se sabe qué faltó declarar.
  // con una parte válida (sólo como argumento explícito: el plan), lo declarado es su lista
  const parte = parteDelArg(args);
  const declared = parte ? parte.files : runSizeLib.declaredFiles(content);
  // la absoluta que cae en el repo, como su ruta desde él (con `/`); la de afuera, como vino
  const rel = (f) => { const r = repo && path.isAbsolute(f) ? relativeInside(repo, f) : null; return r !== null ? r : f; };
  const touched = Array.isArray(args.files) ? args.files.map(rel) : [];
  if (!declared.length) return runSizeLib.classifyStory({ files: [] });
  const files = [...new Set([...declared, ...touched])];
  return runSizeLib.classifyStory({
    files,
    alwaysPaths: repo ? deepReviewAlwaysPaths(repo) : [],
    deepReviewCfg: repo ? deepReviewConfig(repo) : null,
    roots: repo ? [repo] : [],
  });
}

/**
 * La parte con la que se mide (lib/batch-scope.js), sólo si viene como argumento explícito (`args.batch`): la pasan el
 * comando `risk-class` y la revisión del plan, nadie más. Sin ella, o con una que no vale, null: la historia entera.
 */
function parteDelArg(args) {
  if (!args || !args.batch) return null;
  return require('./batch-scope.js').parteMedible(args.story, args.batch);
}

/** El tamaño forzado a mano en el marcador de esta sesión, si es de la misma story: `{ size, reason }` o null. */
function runSizeDelMarcador(storyPath) {
  const m = readSessionMarker();
  if (!m || !m.sizeForced || !runSizeLib.SIZES.includes(m.size)) return null;
  if (!esLaStoryDelMarcador(storyPath, m)) return null;
  return { size: m.size, reason: m.sizeForced.reason, firmado: !!m.sizeForced.firmado };
}

function computeRiskClass(args) {
  const storyPath = args.story;
  // el camino corto no tiene historia (T-1339): se mide sólo con los archivos del carril. Una historia nombrada que no
  // se puede leer sigue siendo un error
  const delCarril = !!args.delCarril && !storyPath && Array.isArray(args.files) && args.files.length > 0;
  if (!delCarril && (!storyPath || !fs.existsSync(storyPath))) {
    return { risk: 'NORMAL', error: `--story inválido: ${storyPath}`, delicate: computeDelicate(args) };
  }
  const content = delCarril ? '' : readText(storyPath);
  const fm = parseFrontmatterPipeline(content);
  // con una parte válida, su lista MÁS lo que el cambio toca (une); sin ella, `--files` reemplaza lo declarado, como siempre
  const parte = parteDelArg(args);
  const scopeFiles = parte
    ? [...new Set([...parte.files, ...(args.files || [])])]
    : args.files && args.files.length
      ? args.files
      : [...parseFrontmatterList(content, 'files_to_create'), ...parseFrontmatterList(content, 'files_to_modify')];

  const criteria = [];
  const add = (name, pass, detail) => criteria.push({ name, pass, detail });

  add('sin-migraciones-sql', !scopeFiles.some((f) => topicsLib.RE_MIGRACION_SQL.test(f)),
    'migraciones de schema cambian datos — siempre plan HITL');
  add('sin-scope-firmado', !fm.signed_for_sprint && !fm.signed_ac_ref,
    `signed_for_sprint=${fm.signed_for_sprint || '(ausente)'} signed_ac_ref=${fm.signed_ac_ref || '(ausente)'} — stories firmadas con cliente siempre plan HITL`);
  // en una corrida liviana (sólo documentación) el tamaño solo no sube el riesgo.
  const runSize = computeRunSize(args);
  if (runSize.size === 'liviana') {
    add('superficie-chica', scopeFiles.length > 0,
      `${scopeFiles.length} archivos en scope, todos documentación: corrida liviana, el tamaño no cuenta`);
  } else {
    add('superficie-chica', scopeFiles.length > 0 && scopeFiles.length <= 6,
      `${scopeFiles.length} archivos en scope (límite 6; 0 archivos = scope no declarado → NORMAL)`);
  }
  add('sin-paths-sensibles', !scopeFiles.some((f) => topicsLib.RE_RUTA_SENSIBLE.test(f)),
    'archivos de auth/seguridad/pagos siempre plan HITL');
  if (parte) {
    add('sin-pipelines-multi-tanda', true, `la parte ${parte.nombre} es válida: la dependencia entre partes la dice blocked_by`);
  } else {
    add('sin-pipelines-multi-tanda', !/^pipelines:/m.test(content),
      'stories con entregas en tandas tienen interdependencias — plan HITL');
  }
  // un freno del repo (lo que nombra su manifiesto de controles) no es una historia chica; sin manifiesto, no aplica
  const repoDeLosFrenos = args.repo && fs.existsSync(args.repo) ? args.repo : repoDeLaStory(storyPath);
  const frenos = frenosDelManifiesto(repoDeLosFrenos);
  if (frenos && frenos.error) {
    add('sin-frenos', false, `no pude leer el manifiesto de controles (scripts/ci/controls-from-base.json: ${frenos.error}): en duda, la corrida es NORMAL`);
  } else if (frenos) {
    const tocados = [...new Set(scopeFiles.map((f) => rutaComparable(f, [repoDeLosFrenos]).rel).filter((r) => frenos.files.has(r)))];
    add('sin-frenos', tocados.length === 0, tocados.length
      ? `el alcance toca frenos del manifiesto de controles (${tocados.join(', ')}) — plan HITL y pase adversarial`
      : 'ningún archivo del alcance es un freno del manifiesto de controles');
  }

  const allPass = criteria.every((c) => c.pass);
  return {
    risk: allPass ? 'LOW' : 'NORMAL',
    run_size: runSize.size,
    criteria,
    delicate: computeDelicate(args),
    ...(args.batch ? { batch: parte ? { name: parte.nombre, valid: true } : { name: args.batch, valid: false, reason: 'la parte no vale: se mide la historia entera' } } : {}),
    note: allPass
      ? 'LOW-risk: la revisión adversarial de la story se saltea. El plan lo aprueba una persona, o la coordinadora con la revisión automática.'
      : 'NORMAL: «Aprobar el plan» con la persona, o la coordinadora con la revisión automática si la story no es delicada.',
  };
}

/**
 * Los frenos que nombra el manifiesto de controles de un repo (scripts/ci/controls-from-base.json): `controls[].script`,
 * `controls[].rules` (una cadena o un objeto con `path`, también los `optional`) y `workflows[].path`. `content` no
 * cuenta: es lo que el manifiesto declara que no es regla. Más angosto que `archivosDeControles` a propósito: esa suma
 * el código que cargan los guiones (bibliotecas compartidas que no son frenos). `{ files: Set }`, `{ error }` si no se
 * puede leer, o null sin manifiesto. Nunca tira.
 */
function frenosDelManifiesto(raiz) {
  if (!raiz) return null;
  const f = path.join(raiz, 'scripts', 'ci', 'controls-from-base.json');
  let texto;
  try { texto = fs.readFileSync(f, 'utf8'); } catch (e) { return e && e.code === 'ENOENT' ? null : { error: (e && e.code) || String(e) }; }
  let inv;
  try { inv = JSON.parse(texto); } catch (e) { return { error: `no es JSON válido (${String((e && e.message) || e).split('\n')[0]})` }; }
  if (!inv || !Array.isArray(inv.controls)) return { error: 'no tiene «controls»' };
  const ruta = (r) => (typeof r === 'string' ? r : r && typeof r.path === 'string' ? r.path : null);
  const files = new Set([
    ...inv.controls.flatMap((c) => (c && typeof c === 'object' ? [c.script, ...(Array.isArray(c.rules) ? c.rules.map(ruta) : [])] : [])),
    ...(Array.isArray(inv.workflows) ? inv.workflows.map(ruta) : []),
  ].filter((x) => typeof x === 'string' && x).map((x) => slashPath(x).replace(/^\.\//, '')));
  return { files };
}

// ── ¿La story es delicada? ──
// Su plan es nivel 2: lo aprueba siempre el dev, nunca la coordinadora con la revisión automática. Las reglas por
// archivo (de los archivos de la story y de las rutas que nombra el plan, `args.planText`) son las de lib/risk-paths.js,
// las mismas del camino rápido; la historia suma las suyas: `riesgo_alto_por:` primero, `sensible:` antes de los
// controles y los archivos de dependencias al final. La primera que se cumple da el motivo. En duda, delicada: lo que no
// se puede leer cuenta como delicado, con «no pude saber».
const riskPaths = require('./risk-paths.js');
// rutas que nombra un plan: absolutas o relativas, con `/` o con `\` (Windows), una carpeta, o un nombre suelto con una
// extensión conocida
const RE_RUTA_DEL_PLAN = /(?:[A-Za-z]:)?[\\/]?(?:[\w.@-]+[\\/])+[\w.@-]*|[\w@-]+\.(?:c?js|mjs|ts|tsx|jsx|sh|ps1|ya?ml|json|sql|cs|csproj|md|py)\b/g;

function rutasDelPlan(texto) {
  const out = new Set();
  for (const m of String(texto || '').matchAll(RE_RUTA_DEL_PLAN)) {
    const r = m[0].replace(/[.,;:)]+$/, '');
    if (r.replace(/[\\/]/g, '')) out.add(r);
  }
  return [...out];
}

// Lo que un plan sólo corre no lo vuelve delicado. Una ruta cuenta si «## Archivos» la nombra, o si aparece fuera de
// esa sección de cualquier forma que no sea el comando que la ejecuta: en código (entre comillas invertidas, o un
// renglón de un bloque cercado), un comando simple, con uno de estos programas delante, y la ruta como lo que ejecuta.
// La ruta sola entre comillas es un nombre: «Cambio `x`» y «Corro `x`» no se distinguen sin leer el verbo.
const PROGRAMAS_QUE_CORREN = new Set(['node', 'bash', 'sh', 'zsh', 'pwsh', 'python', 'python3']);
// un segundo comando, una tubería o una redirección pueden esconder un cambio: ese código cuenta entero
const RE_COMANDO_COMPUESTO = /[;&|<>]|\$\(/;
const RE_GANCHO_DE_GIT = /(^|\/)\.githooks(\/|$)/;

/** El plan en piezas `{ codigo, texto }`: la prosa, cada código entre comillas invertidas y cada renglón cercado. */
function piezasDelPlan(texto) {
  const piezas = [];
  let cercado = false;
  for (const renglon of String(texto || '').split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(renglon)) { cercado = !cercado; continue; }
    if (cercado) { piezas.push({ codigo: true, texto: renglon }); continue; }
    // el código en línea va entre una o más comillas invertidas
    const partes = renglon.split(/`+/);
    // una comilla sin cerrar deja lo que sigue del lado de la prosa
    const cerradas = partes.length % 2 === 1 ? partes.length : partes.length - 1;
    partes.forEach((p, i) => piezas.push({ codigo: i % 2 === 1 && i < cerradas, texto: p }));
  }
  return piezas;
}

/**
 * Las palabras de un código que el comando ejecuta: `{ palabras, corre }`, con `corre` los índices de las que ejecuta
 * (después de `node --test`, todas las que no son opciones; si no, la primera que no es opción). null si el código no es
 * un comando simple con un programa que ejecuta delante.
 */
function loQueSeCorre(codigo) {
  if (RE_COMANDO_COMPUESTO.test(codigo)) return null;
  const todas = codigo.trim().split(/\s+/).map((w) => w.replace(/^['"]|['"]$/g, '')).filter(Boolean);
  if (!todas.length || !PROGRAMAS_QUE_CORREN.has(todas[0])) return null;
  const palabras = todas.slice(1);
  const noOpciones = palabras.map((w, i) => (w.startsWith('-') ? -1 : i)).filter((i) => i >= 0);
  const conTest = todas[0] === 'node' && palabras.includes('--test');
  return { palabras, corre: new Set(conTest ? noOpciones : noOpciones.slice(0, 1)) };
}

// «## Suposiciones sobre el código» cita el código que el plan leyó para comprobarlo (`archivo:línea`), no lo que
// cambia: lo que cambia va en «## Archivos» (steps/step-03-plan.md). Con esa lista, sus rutas no cuentan.
const TITULO_CITAS = /^##\s+Suposiciones sobre el c[oó]digo\s*$/i;

/** El plan sin la sección de las suposiciones: de su título hasta el título siguiente de nivel 1 o 2. */
function sinCitas(texto) {
  const fuera = [];
  let enCitas = false;
  for (const renglon of String(texto || '').split(/\r?\n/)) {
    if (/^#{1,2}\s/.test(renglon.trim())) enCitas = TITULO_CITAS.test(renglon.trim());
    if (!enCitas) fuera.push(renglon);
  }
  return fuera.join('\n');
}

/**
 * Las rutas del plan que cuentan para la marca de delicada. Sin «## Archivos», o sin ninguna ruta en ella, todas: sin la
 * lista de lo que se cambia no se sabe qué sólo se corre. Con ella, las citas de «## Suposiciones sobre el código» no.
 * Una ruta que sólo se corre se descuenta si, sola, no es delicada, o lo es por los controles o por el gancho de git:
 * correr un instalador, una migración, algo de producción o de la superficie compartida escribe en lo que el plan no
 * declaró, y cuenta.
 */
function rutasQueCuentanDelPlan(texto, { repo = null, raices = [] } = {}) {
  const { seccion } = require(path.join(estadoPipeline.SCRIPTS_DIR, '..', '..', '..', 'scripts', 'lib', 'signature-sources.js'));
  const archivos = texto ? seccion(texto, 'Archivos') : null;
  const deArchivos = archivos ? rutasDelPlan(archivos.join('\n')) : [];
  if (!deArchivos.length) return rutasDelPlan(texto);
  const cuentan = new Set(deArchivos);
  const seCorren = new Set();
  for (const pieza of piezasDelPlan(sinCitas(texto))) {
    const corrida = pieza.codigo ? loQueSeCorre(pieza.texto) : null;
    if (!corrida) { for (const r of rutasDelPlan(pieza.texto)) cuentan.add(r); continue; }
    // lo que se ejecuta es una ruta entera: código en línea (`node -e "…"`) o rutas unidas por coma la nombran y cuentan
    corrida.palabras.forEach((w, i) => {
      const rutas = rutasDelPlan(w);
      const ejecuta = corrida.corre.has(i) && rutas.length === 1 && rutas[0] === w.replace(/[.,;:)]+$/, '');
      for (const r of rutas) (ejecuta ? seCorren : cuentan).add(r);
    });
  }
  const soloSeCorre = (ruta) => {
    // relativa a la raíz que la contiene, como las demás rutas: la absoluta de un repo hermano no queda afuera
    const r = riskPaths.riesgoDeArchivos([rutaComparable(ruta, raices)], { repo, raices, superficie: tocaSuperficieCompartida });
    return !r.value || r.rule === 'controles' || (r.rule === 'porton-instalador-migracion' && RE_GANCHO_DE_GIT.test(r.file || ''));
  };
  for (const r of seCorren) if (!cuentan.has(r) && !soloSeCorre(r)) cuentan.add(r);
  return [...cuentan];
}

/**
 * Una ruta de la story o del plan, en la forma en que se compara: sin el comentario del renglón (`- ruta   # nota`), sin
 * comillas, con `/`, y relativa a la raíz que la contiene cuando es absoluta. `{ rel, abs, base }`.
 */
function rutaComparable(f, raices) {
  let s = slashPath(String(f).replace(/\s+#.*$/, '').trim().replace(/^['"]|['"]$/g, ''));
  const absoluta = path.isAbsolute(s) || /^[A-Za-z]:\//.test(s);
  let rel = s.replace(/^\.\//, '');
  if (absoluta) {
    for (const r of raices) {
      // la raíz misma no da una ruta relativa: sigue con la próxima
      const x = relativeInside(r, s);
      if (x) { rel = x; break; }
    }
  }
  return { rel, abs: absoluta ? s : null, base: path.posix.basename(rel.replace(/\/$/, '')) };
}

/** El repo de la story: el `--repo`, o la carpeta con `.git` más cercana hacia arriba. null si no hay. */
function repoDeLaStory(storyPath, repo) {
  if (repo) return repo;
  let d = path.dirname(path.resolve(storyPath));
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const arriba = path.dirname(d);
    if (arriba === d) return null;
    d = arriba;
  }
}

/**
 * La sombra del riesgo por contenido (risk-by-content.js): pide el juicio del modelo sobre el diff, aparte, y vuelve en
 * el acto. No cambia la decisión, que sigue siendo de la lista. Nunca tira.
 */
function sombraDelRiesgo(pedido) {
  try { require('./risk-by-content.js').pedirJuicio(pedido); } catch (_) { /* sin sombra, la decisión no cambia */ }
}

/** La regla de riesgo con el modo de risk-by-content.js: en `sombra`, `riesgoDeArchivos` tal cual. */
function conElModo(files, opciones, deLaSombra) {
  return require('./risk-by-content.js').riesgoConElModo(files, opciones, deLaSombra);
}

/**
 * Con repos compañeros declarados que no están en disco (`faltan`): por qué no se sabe si la historia los toca, o null si
 * se sabe que no. Se sabe con las tres: cada uno falta en toda la máquina (`seguro`), ni la historia ni el plan lo nombran
 * en ningún lado (el criterio del pase adversarial), y cada archivo es de un repo que está (`presentes`, con el medido
 * adelante) o es nuevo de éste (`nuevos`).
 */
function dudaDeLosQueFaltan({ faltan, content, planText, files, nuevos, presentes }) {
  const [repo, ...otros] = presentes;
  const plano = (s) => String(s || '').normalize('NFC').toLowerCase();
  const sinBuscar = faltan.find((f) => !f.seguro);
  if (sinBuscar) return `${sinBuscar.entrada} puede estar en otra carpeta de la máquina`;
  for (const [quien, texto] of [['la historia', plano(content)], ['el plan', plano(planText)]]) {
    const nombrado = faltan.find((f) => {
      const nombre = plano(f.entrada).split(/[\\/]+/).filter(Boolean).pop();
      return !nombre || texto.includes(nombre);
    });
    if (nombrado) return `${quien} nombra a ${nombrado.entrada}`;
  }
  if (!files.length) return 'la historia no dice qué archivos toca';
  const esta = (f) => {
    // una ruta absoluta de un repo que está ya viene relativa a él (`rutaComparable`)
    if (f.abs) return f.rel !== f.abs && fs.existsSync(f.abs);
    // `(<repo>) <ruta>` dice de quién es el archivo: alcanza con que ese repo esté
    const conRepo = companionLib.parseRepoPrefixed(f.rel);
    if (conRepo) return Boolean(companionLib.resolveRepoRef(conRepo.ref, repo, otros).root);
    return Boolean(companionLib.resolveDeclared(f.rel, repo, otros).where);
  };
  const saleDeAca = (rel) => /^(\.\.(\/|$)|\/|~|\(|[a-z]:)/i.test(path.posix.normalize(rel));
  const dudoso = files.find((f) => !esta(f) && (saleDeAca(f.rel) || !nuevos.has(f.rel)));
  return dudoso ? `${dudoso.rel} puede ser suyo` : null;
}

function computeDelicate(args) {
  const si = (rule, detalle) => ({ value: true, rule, reason: `${rule}: ${detalle}` });
  const noPude = (motivo) => ({ value: true, rule: 'no-pude-saber', reason: `no pude saber: ${motivo}` });
  const storyPath = args && args.story;
  // el camino corto, sin historia (T-1339): lo delicado lo dice la regla del freno de guardar sobre los archivos del carril
  if (!storyPath && args && args.delCarril && Array.isArray(args.files) && args.files.length) {
    if (args.repo) sombraDelRiesgo({ repo: args.repo, origen: 'carril', rutas: args.files });
    try {
      const r = conElModo(args.files, { repo: args.repo, carril: 'corto' }, { repos: args.repo ? [args.repo] : [], origen: 'carril', rutas: args.files });
      return r && r.value ? { value: true, rule: r.rule, reason: r.reason } : { value: false, rule: null, reason: 'ningún archivo del carril es de riesgo alto' };
    } catch (e) { return noPude(`no pude medir los archivos del carril (${e.message})`); }
  }
  let content;
  try { content = fs.readFileSync(storyPath, 'utf8'); } catch (e) { return noPude(`no pude leer la story (${storyPath}: ${e.code || e.message})`); }
  const repo = repoDeLaStory(storyPath, args.repo);
  let raices = repo ? [repo] : [];
  const faltan = [];
  if (repo) {
    // uno declarado con su ruta entera (o con `~`) no se busca en el resto de la máquina: no es seguro que falte
    const seguro = (m, quien) => !/^([~/\\]|[A-Za-z]:)/.test(m) && require('./evidence-config.js').parseEvidenceConfig(quien).absent.includes(m);
    try { raices = [repo, ...companionLib.companionRoots(repo, storyPath, { onMissing: (m, quien) => faltan.push({ entrada: m, seguro: seguro(m, quien) }) })]; } catch (e) { return noPude(`no pude leer los repos compañeros (${e.message})`); }
  }
  const losQueFaltan = faltan.map((f) => f.entrada).join(', ');
  // la base contra la punta de cada repo de la historia, juzgada aparte
  for (const raiz of raices) sombraDelRiesgo({ repo: raiz, origen: 'historia' });
  // sin parte ni --files, un plan con su «## Archivos» se mide por lo que el plan cambia, no por lo que la historia
  // declara: un cierre en papel de una historia cuyo código ya entró no es delicado. Lo que la corrida cambie de verdad
  // lo vuelve a medir el freno del cierre (lib/batch-scope.js frenoDelCierre) sobre el diff entero
  const delPlan = args.planText ? rutasQueCuentanDelPlan(args.planText, { repo, raices }) : [];
  const conLista = !!(args.planText && (require(path.join(estadoPipeline.SCRIPTS_DIR, '..', '..', '..', 'scripts', 'lib', 'signature-sources.js')).seccion(args.planText, 'Archivos') || []).some((l) => rutasDelPlan(l).length));
  const deLaHistoria = conLista ? [] : [...parseFrontmatterList(content, 'files_to_create'), ...parseFrontmatterList(content, 'files_to_modify')];
  // con una parte válida (argumento explícito), su lista MÁS lo que el cambio toca; sin ella, como siempre
  const parte = parteDelArg(args);
  const comparables = (lista, en = raices) => [...new Map(lista.map((f) => rutaComparable(f, en)).filter((x) => x.rel).map((x) => [x.rel, x])).values()];
  const files = comparables([
    ...(parte ? [...parte.files, ...(args.files || [])] : args.files && args.files.length ? args.files : deLaHistoria),
    ...delPlan,
  ]);
  // un compañero declarado que no está en disco: si la historia puede tocarlo, sus controles no se pueden mirar. Lo que la
  // ejecución cambie de verdad lo vuelve a medir el freno del cierre, con la lista de lo que cambió
  if (faltan.length) {
    // el repo de la historia también está, aunque se mida otro que no lo declara: lo que ella declara puede ser de él
    const presentes = [...raices, repoDeLaStory(storyPath)].filter(Boolean);
    const declarados = ['files_to_create', 'files_to_modify', 'files_to_delete'].map((campo) => parseFrontmatterList(content, campo));
    const nuevos = new Set(comparables([...declarados[0], ...(args.files || [])], presentes).map((f) => f.rel));
    const todos = comparables([...files.map((f) => f.abs || f.rel), ...declarados.flat()], presentes);
    const duda = dudaDeLosQueFaltan({ faltan, content, planText: args.planText, files: todos, nuevos, presentes });
    if (duda) return noPude(`el repo declara ${losQueFaltan} y no está en disco: ${duda}`);
  }
  const fmTexto = ((content || '').match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || '';
  // la decisión escrita en la historia gana sobre las reglas por archivo: lo que la máquina no lee (plata, clientes…)
  const porDecision = riskPaths.leerRiesgoAltoPor(fmTexto);
  if (porDecision && porDecision.valores.length) return si('riesgo-alto-por', `la historia declara riesgo_alto_por: ${porDecision.valores.join(', ')}`);
  // `sensible:` con cualquier valor no vacío: en el renglón, o como lista de YAML en los renglones de abajo. Va entre el
  // portón y lo sensible del arnés, donde estuvo siempre.
  const sensibleDeclarado = () => {
    const decl = fmTexto.match(/^sensible[ \t]*:[ \t]*(.*)$/m);
    if (!decl) return null;
    const valor = decl[1].replace(/\s+#.*$/, '').trim().replace(/^['"]|['"]$/g, '').trim();
    const lista = fmTexto.slice(decl.index + decl[0].length).match(/^\r?\n[ \t]+-[ \t]*(\S.*)$/m);
    if ((valor && valor !== '[]') || (!valor && lista)) return si('sensible', `la story declara sensible: ${valor || lista[1]}`);
    return null;
  };
  // el de arriba marca todas las partes y una parte no lo deshace; sin él, el de la parte marca sólo esa
  const sensibleDeLaParte = () => {
    const arriba = sensibleDeclarado();
    if (arriba || !parte) return arriba;
    const v = require('./batch-scope.js').sensibleDeclarado(parte.sensible);
    return v ? si('sensible', `la parte ${parte.nombre} declara sensible: ${v}`) : null;
  };
  const r = conElModo(files, { repo, raices, superficie: tocaSuperficieCompartida, antesDeLosControles: sensibleDeLaParte }, { repos: raices, origen: 'historia' });
  if (r.value) return { value: true, rule: r.rule, reason: r.reason };
  // un archivo de dependencias puede traer una dependencia nueva: ante la duda, riesgo alto. Es de la historia entera:
  // con una parte, también cuentan los de las otras
  const dep = (parte ? comparables([...deLaHistoria, ...files.map((f) => f.rel)]) : files).find((f) => riskPaths.esManifiesto(f.rel));
  if (dep) return si('dependencias', `${dep.rel} (archivo de dependencias)`);
  // concurrencia: un error de hilos, colas o candados no se ve en una prueba corrida una vez, así que el plan lo firma
  // una persona. Cuenta la ruta que el repo declara en `concurrency_paths:` y el
  // archivo de código del alcance que ya usa hilos, colas, candados o servicios de fondo
  const conc = concurrenciaDelAlcance(files, { repo, raices });
  if (conc.noPude) return noPude(conc.noPude);
  if (conc.archivo) return si('concurrencia', `${conc.archivo} ${conc.por}`);
  return { value: false, rule: null, reason: faltan.length ? `ninguna (el repo declara ${losQueFaltan}, que no está en disco, y la historia no lo toca)` : 'ninguna' };
}

// lo que delata hilos, colas, candados o servicios de fondo en el código, y cuánto se lee de cada archivo: en topics.js,
// una sola copia con el tema `concurrency` (@story-9.9)
const { CONCURRENCIA, CONCURRENCIA_BYTES } = topicsLib;

/**
 * El primer archivo del alcance con concurrencia: `{ archivo, por }`, `{ noPude }` o `{}`. Mira la ruta declarada en
 * `concurrency_paths:` y el contenido de los archivos de código que existen (una prueba no cuenta: usar hilos en una
 * prueba no comparte datos de producción; un archivo que todavía no existe no se puede mirar). Un archivo que existe
 * y no se lee, o una declaración ilegible, es «no pude saber».
 */
function concurrenciaDelAlcance(files, { repo, raices }) {
  const scope = require('./batch-scope.js');
  let declaradas = [];
  if (repo) {
    try { declaradas = scope.rutasDeConcurrencia(repo).map(scope.comoPatron); } catch (e) { return { noPude: `no pude leer .tycon/advisors.yaml (${e.code || e.message})` }; }
  }
  const codeFiles = require('./code-files.js');
  for (const f of files) {
    if (declaradas.some((re) => re.test(f.rel))) return { archivo: f.rel, por: 'está en concurrency_paths de .tycon/advisors.yaml' };
    if (runSizeLib.classifyFile(f.rel).kind !== 'code' || codeFiles.isTestFile(f.rel)) continue;
    const candidatos = f.abs ? [f.abs] : (raices.length ? raices : []).map((r) => path.join(r, f.rel));
    for (const abs of candidatos) {
      let texto;
      try {
        const fd = fs.openSync(abs, 'r');
        try { const b = Buffer.alloc(CONCURRENCIA_BYTES); texto = b.subarray(0, fs.readSync(fd, b, 0, CONCURRENCIA_BYTES, 0)).toString('utf8'); } finally { fs.closeSync(fd); }
      } catch (e) {
        if (e.code === 'ENOENT' || e.code === 'ENOTDIR' || e.code === 'EISDIR') continue;
        return { noPude: `no pude leer ${f.rel} para ver si usa hilos o colas (${e.code || e.message})` };
      }
      const m = CONCURRENCIA.exec(texto);
      if (m) return { archivo: f.rel, por: `usa hilos, colas, candados o servicios de fondo (${m[0].replace(/^[^\w]/, '').trim()})` };
      break;
    }
  }
  return {};
}

// ── Superficie compartida declarada por repo ─────────────────────
// El gate por risk-class mide TAMAÑO de diff (≤6 archivos → LOW → se saltea el pase adversarial).
// Hay defectos que no son función del tamaño sino de QUIÉN
// ejecuta el código roto: pueden terminar el proceso del host, o sea que se
// llevan puestos a todos los plugins cargados. Dos archivos en Services/Plugins/ no tienen el
// mismo radio de daño que dos archivos en una pantalla.
//
// Se declara POR REPO y no se adivina con una heurística global de nombres: el dueño del repo sabe
// cuál es su superficie compartida, y una regla que adivina acierta en unos repos y molesta en
// otros — un control que molesta se termina apagando. Costo de un falso positivo: un pase
// adversarial de más (~25 min, en background). Costo de un falso negativo: un hotfix.
//
//   .tycon/advisors.yaml
//   deep_review_always_paths:
//     - custom-forms/.../Services/Plugins/**
//
// La llave está dada de alta en lib/config-lint.js (si no, el lint la reportaría como desconocida
// en todos los repos que la usen — un control que grita en falso se apaga).
function deepReviewAlwaysPaths(repo) {
  const txt = readText(path.join(repo, '.tycon', 'advisors.yaml')) ||
              readText(path.join(repo, '.tycon', 'advisors.yml'));
  if (!txt) return [];
  // 🔴 La lista se lee en todas las formas que YAML acepta (en bloque, al margen, en corchetes, la ruta sola, con
  // comentarios, un ancla o una marca), con el mismo lector que `concurrency_paths:`. Un lector que entiende una sola
  // forma descarta las otras en silencio: el repo declaró su superficie, el pase se saltea igual y el veredicto afirma
  // que no había nada declarado. Las rutas van como están escritas.
  return configListPaths(txt, 'deep_review_always_paths');
}

/** ¿Alguno de los archivos del diff cae en la superficie compartida declarada? */
function tocaSuperficieCompartida(repo, files) {
  const patrones = deepReviewAlwaysPaths(repo);
  if (!Array.isArray(files) || !files.length) return null;
  // 🔴 Stories de dos repos: un archivo de un repo hermano se juzga contra la superficie compartida que
  //    declara SU repo (su `.tycon/advisors.yaml`). Sin esto se saltearía («fuera del repo»): un cambio en la superficie
  //    compartida del frontend hermano nunca pediría el pase adversarial.
  for (const f of files) {
    const o = companionLib.ownerOf(f, repo);
    if (o.propio || !o.root) continue;
    for (const pat of deepReviewAlwaysPaths(o.root)) {
      if (matchGlob(o.rel, pat)) return { file: `${path.basename(o.root)}/${o.rel}`, pattern: pat, repo: o.root };
    }
  }
  if (!patrones.length) return null;
  // Normalizar antes de comparar: un absoluto con otro prefijo,
  // un `./` adelante o un `..` en el medio no matchearían NINGÚN patrón — falso negativo mudo, que
  // es justo el modo de falla que este control existe para cerrar.
  const raiz = path.resolve(repo);
  for (const f of files) {
    const abs = path.isAbsolute(f) ? path.resolve(f) : path.resolve(raiz, f);
    const rel = path.relative(raiz, abs).replace(/\\/g, '/');
    if (rel.startsWith('../')) continue;        // fuera del repo: no es superficie de ESTE repo
    for (const pat of patrones) {
      if (matchGlob(rel, pat)) return { file: rel, pattern: pat };
    }
  }
  return null;
}

module.exports = { frenosDelManifiesto, parseFrontmatterList, computeRiskClass, computeDelicate, tocaSuperficieCompartida, computeRunSize, runSizeDelMarcador, repoDeLaStory, runSizeLib, deepReviewAlwaysPaths,
  // las mismas medidas para el plan de un cambio sin historia (lib/storyless-plan.js)
  rutasDelPlan, concurrenciaDelAlcance };
