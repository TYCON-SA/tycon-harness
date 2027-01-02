'use strict';
/**
 * rule-check.js — qué regla pide cada control (@story-9.9): se pide lo de hoy, con el nombre de la regla.
 *
 * Lo que hoy decide sigue decidiendo: con historia, `computeDelicate` de pipeline-risk.js; sin historia, `riesgoDeArchivos`
 * de risk-paths.js con `carril: 'corto'`. Esta pieza no copia esa regla: le pone nombre. El motivo de hoy pasa a la regla
 * de fábrica de su tema (scripts/lib/work-rules.js), con el archivo que la disparó, y el modo dice qué controles le faltan.
 * Lo que los detectores de topics.js ven y hoy nadie pide va aparte, en `sombra`: nunca entra en `adds` ni en lo sumado
 * (se anota para decidir a los 30 días del estreno). Sin modo nadie la llama, y todo sigue como hoy.
 *
 *   evaluate(o)                 { hits, adds, noAplica, unmeasured, sombra, hoy }
 *       o: { story, repo, files, planText, batch, base, pasos, modeId, choice, tree }. Con `story`, mide como la historia;
 *       sin ella, como el camino corto. `pasos`: los del modo (`workMode.pasos`). `modeId`, su id: con él suman también las
 *       reglas propias de la organización (work-rules.js `ownHits`), salvo las que una persona salteó en el cambio de
 *       `choice`, el `workMode`; `tree`, su perfil, para las pruebas. `hits`:
 *       [{ regla, nombre, tema, archivo, por, adds }], uno por regla; `adds`: los controles que pide alguna regla y el
 *       modo no tiene (`reviewers`, `adversarial-pass`, `live-check`, `human-plan`); `noAplica`: los que no aplican (el
 *       plan en un modo sin plan); `unmeasured`: lo que no se pudo medir o usar;
 *       `sombra`: [{ regla, tema, archivo, texto, sumaria }], lo que los detectores verían de más.
 *   nombrar(hoy, { story, repo, files })  los hits de un veredicto de hoy
 *   renglon(hit, controles)     el renglón para una persona: «revisores y pase: lo pide la regla Base de datos, por x.sql»
 *   delicada(marker, args)      `computeDelicate`; con modo, el motivo dice la regla y el archivo
 *   sumar(marker, res, o)       el marcador con lo que falta en `workMode.sumados` y en `pasos` (sólo de `adds`)
 *   sumarRevisionDelPlan(m, s, o) la revisión del plan que una regla suma a un modo sin «Revisar el plan», en `sumados`
 *   alCerrar(marker, o)         `sumar` sobre lo declarado (al cerrar el arranque) o sobre el diff real (al cerrar «Preparar»)
 *   addedBy(marker, regla, o)   lo que una regla propia le pide a la corrida y falta: { marker, rule, adds, file }
 *   withoutRule(marker, regla, o) la corrida sin lo que le sumó esa regla, ya salteada (work-mode-choice.js `skipRule`)
 *   renglones(marker)           los renglones de lo sumado, para una pantalla: [{ paso, regla, archivo, texto }]
 *   delCarril(carril, o)        la sombra del camino corto en `adhoc test`: al carril y una vez por regla al registro
 *
 * Una regla propia sólo suma: lo que pide el riesgo de hoy se pide igual, y su renglón va primero.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const S = require('./steps.js');
const WR = () => require(path.join(ROOT, 'scripts', 'lib', 'work-rules.js'));
const T = () => require('./topics.js');

// el paso de la corrida que hace cada control; que el plan lo apruebe una persona no es un paso (lo decide plan-review.js)
const PASOS_DEL_CONTROL = Object.freeze({ reviewers: ['reviewers', 'findings'], 'adversarial-pass': ['adversarial-pass'], 'live-check': ['live-check'] });
const DICHO = Object.freeze({ reviewers: 'revisores', 'adversarial-pass': 'pase', 'live-check': 'probar en vivo', 'human-plan': 'el plan lo aprueba una persona',
  'plan-review': 'revisión del plan' });
const FULL = Object.freeze(['reviewers', 'adversarial-pass', 'human-plan']);
// lo que declara la historia, con su regla; cualquier otro valor no vacío es `declarada`
const DE_LO_DECLARADO = Object.freeze({ seguridad: 'permisos', produccion: 'produccion', plata: 'pagos', 'dependencia-nueva': 'dependencias' });
// los motivos de hoy (`riesgoDeArchivos` y `computeDelicate`): cada uno tiene su regla en `nombrar`
const MOTIVOS = Object.freeze(['rutas-sensibles', 'superficie-compartida', 'produccion', 'porton-instalador-migracion', 'controles',
  'dependencias', 'concurrencia', 'riesgo-alto-por', 'sensible', 'no-pude-saber']);

const IDS = S.STEPS.map((s) => s.id);
const ordered = (ids) => IDS.filter((id) => ids.includes(id));
const isFlag = (id) => Boolean(S.byId(id) && S.byId(id).flag);
const fabrica = (id) => WR().FACTORY_RULES.find((r) => r.id === id) || null;

function gatesLog(obj) {
  try {
    const dir = require('./state-dir.js').stateDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'gates.log'), `${JSON.stringify({ ts: new Date().toISOString(), ...obj })}\n`);
  } catch (_) { /* un registro que no se escribe no frena la corrida */ }
}

// lo que sigue a la ruta en un motivo de computeDelicate
const TRAS_LA_RUTA = / \(| empieza a nombrar | usa hilos| está en |: /;

/**
 * El archivo de un veredicto de hoy: `file` de riesgoDeArchivos, o lo primero del motivo de computeDelicate. El motivo
 * empieza con la ruta, que puede traer « (» o «: »: entre los archivos conocidos (`candidatos`), el más largo con el que
 * empieza; si ninguno, el corte por la frase que sigue.
 */
function archivoDe(hoy, candidatos = []) {
  if (hoy.file) return hoy.file;
  const det = String(hoy.reason || '').slice(String(hoy.rule).length + 2);
  const conocido = candidatos.filter((c) => c && det.startsWith(c) && (det.length === c.length || det.slice(c.length).search(TRAS_LA_RUTA) === 0))
    .sort((a, b) => b.length - a.length)[0];
  return conocido || det.split(TRAS_LA_RUTA)[0].trim() || null;
}

/** Los valores que declara la historia en el motivo de hoy (`riesgo_alto_por:` o `sensible:`), y la lista de YAML de arriba. */
function valoresDeclarados(hoy, story) {
  const por = String(hoy.reason || '');
  const clave = hoy.rule === 'riesgo-alto-por' ? 'riesgo_alto_por: ' : 'sensible: ';
  const i = por.lastIndexOf(clave);
  const valores = i < 0 ? [] : por.slice(i + clave.length).split(',');
  if (hoy.rule === 'sensible' && story && /la story declara/.test(por)) {
    try { valores.push(...require('./pipeline-risk.js').parseFrontmatterList(fs.readFileSync(story, 'utf8'), 'sensible')); } catch (_) { /* con el del motivo alcanza */ }
  }
  // una lista en un renglón (`[plata, seguridad]`) o con comillas: cada valor sin sus corchetes ni sus comillas
  return [...new Set(valores.map((v) => String(v).replace(/^[\s[\]"']+|[\s[\]"']+$/g, '').toLowerCase()).filter(Boolean))];
}

/** Los hits de un veredicto de hoy: el motivo con su regla y el archivo que la disparó. Sin veredicto, []. */
function nombrar(hoy, { story = null, repo = null, files = null } = {}) {
  if (!hoy || !hoy.value) return [];
  const conocidos = [...(files || []), ...(repo && files ? relativas(files, repo) : []), ...(story && !hoy.file ? declarados(story) : [])];
  const archivo = archivoDe(hoy, conocidos.map(String));
  const por = String(hoy.reason || '');
  const deRepo = (pre) => `${pre}-${WR().slug(path.basename(path.resolve(repo || '.')))}`;
  const hit = (regla, o = {}) => {
    const f = fabrica(regla);
    return { regla, nombre: o.nombre || (f ? f.name : regla), tema: o.tema || (f ? f.topic : null), archivo: o.sinArchivo ? null : archivo, por,
      adds: [...(o.adds || (f ? f.adds : FULL))] };
  };
  const t = T();
  switch (hoy.rule) {
    case 'rutas-sensibles':
      return [t.RE_RUTA_PERMISOS.test(archivo) && 'permisos', t.RE_RUTA_PAGOS.test(archivo) && 'pagos',
        !t.RE_RUTA_PERMISOS.test(archivo) && !t.RE_RUTA_PAGOS.test(archivo) && 'secretos'].filter(Boolean).map((id) => hit(id));
    case 'superficie-compartida':
      return [hit(deRepo('superficie'), { nombre: `Superficie compartida de ${path.basename(path.resolve(repo || '.'))}`, tema: 'folder' })];
    case 'produccion': return [hit('produccion')];
    case 'porton-instalador-migracion':
      return [hit(t.RE_MIGRACION_DEL_PORTON.test(archivo || '') || / empieza a nombrar /.test(por) ? 'base-de-datos' : 'controles-del-arnes')];
    case 'controles': return [hit('controles-del-arnes')];
    case 'dependencias': return [hit('dependencias')];
    case 'concurrencia':
      // la carpeta declarada se reconoce por la frase de computeDelicate, no por el nombre del archivo
      return [/ está en concurrency_paths de /.test(por)
        ? hit(deRepo('concurrencia'), { nombre: `Concurrencia de ${path.basename(path.resolve(repo || '.'))}`, tema: 'folder' })
        : hit('concurrencia')];
    case 'riesgo-alto-por':
    case 'sensible': {
      const ids = [...new Set(valoresDeclarados(hoy, story).map((v) => DE_LO_DECLARADO[v] || 'declarada'))];
      return (ids.length ? ids : ['declarada']).map((id) => hit(id, { sinArchivo: true }));
    }
    case 'no-pude-saber': return [{ regla: null, nombre: 'no medido', tema: null, archivo: null, por, adds: [...FULL] }];
    default: return [{ regla: hoy.rule, nombre: hoy.rule, tema: null, archivo, por, adds: [...FULL] }];
  }
}

/** Las rutas relativas a `repo`. Las de afuera no van (no se miran en la sombra), salvo con `outside`: como vinieron. */
function relativas(files, repo, { outside = false } = {}) {
  const raiz = path.resolve(repo);
  return [...new Set((files || []).map((f) => {
    const s = String(f).replace(/\s+#.*$/, '').trim();
    const rel = (path.isAbsolute(s) ? path.relative(raiz, s) : s.replace(/^\.\//, '')).split(path.sep).join('/');
    if (!rel.startsWith('../') && !path.isAbsolute(rel)) return rel;
    return outside ? s : '';
  }).filter(Boolean))];
}

/** Lo que los detectores ven y hoy nadie pide: cada hallazgo cuya regla de fábrica sumaría un control que hoy no se pide. */
function sombraDe({ files, repo, hoyPide }) {
  if (!repo || !files.length) return [];
  const nombre = path.basename(path.resolve(repo));
  let vistos;
  try { vistos = T().detect({ files: files.map((file) => ({ repo: nombre, file })), roots: { [nombre]: repo } }).hits; } catch (e) {
    // sin los detectores la sombra no midió: se anota así, no como «nada de más»
    return [{ regla: null, tema: null, archivo: null, texto: `no medido: los detectores fallaron (${e.message})`, sumaria: [] }];
  }
  const out = [];
  for (const h of vistos) {
    const r = WR().FACTORY_RULES.find((x) => x.topic === h.topic && x.modes === 'all');
    const sumaria = r ? r.adds.filter((c) => !hoyPide.has(c)) : [];
    if (!sumaria.length || out.some((x) => x.regla === r.id && x.archivo === h.file)) continue;
    out.push({ regla: r.id, tema: h.topic, archivo: h.file, texto: h.texto, sumaria });
  }
  return out;
}

/** Los archivos que declara la historia (`files_to_create` y `files_to_modify`), para la sombra con historia. */
function declarados(story) {
  try {
    const txt = fs.readFileSync(story, 'utf8');
    const P = require('./pipeline-risk.js');
    return [...P.parseFrontmatterList(txt, 'files_to_create'), ...P.parseFrontmatterList(txt, 'files_to_modify')];
  } catch (_) { return []; }
}

function evaluate({ story = null, repo = null, files = null, planText = '', batch = null, base = null, pasos = null, modeId = null, choice = null, tree } = {}) {
  let hoy;
  try {
    hoy = story
      ? require('./pipeline-risk.js').computeDelicate({ story, repo, planText, ...(batch ? { batch } : {}), ...(files && files.length ? { files } : {}) })
      : require('./risk-paths.js').riesgoDeArchivos(files || [], { repo, carril: 'corto', base });
  } catch (e) { hoy = { value: true, rule: 'no-pude-saber', reason: `no pude saber: ${String((e && e.message) || e).split('\n')[0]}` }; }
  const repoMedido = repo || (story ? require('./pipeline-risk.js').repoDeLaStory(story, null) : null);
  const crudos = files && files.length ? files : story ? declarados(story) : [];
  const lista = repoMedido ? relativas(crudos, repoMedido) : [];
  const deHoy = nombrar(hoy, { story, repo, files });
  const delModo = new Set(pasos || []);
  const conPlan = delModo.has('approve-plan');
  const own = WR().ownHits({ files: repoMedido ? relativas(crudos, repoMedido, { outside: true }) : [], repo: repoMedido, modeId, choice, tree, hasPlan: conPlan });
  const hits = [...deHoy, ...own.hits];
  const pedidos = [...new Set(hits.flatMap((h) => h.adds))];
  const adds = pedidos.filter((c) => (c === 'human-plan' ? conPlan : !delModo.has(c)));
  const noAplica = pedidos.includes('human-plan') && !conPlan ? [{ control: 'human-plan', motivo: 'no aplica: el modo no tiene plan' }] : [];
  const unmeasured = [...(hoy.rule === 'no-pude-saber' ? [hoy.reason] : []), ...own.unmeasured];
  // la sombra compara los detectores con el riesgo de hoy: lo que pide una regla propia no la achica
  const sombra = sombraDe({ files: lista, repo: repoMedido, hoyPide: new Set(deHoy.flatMap((h) => h.adds)) });
  return { hits, adds, noAplica, unmeasured, sombra, hoy };
}

/** «revisores y pase: lo pide la regla Base de datos, por db/0042.sql» */
function renglon(hit, controles = hit.adds) {
  const dichos = (controles || []).map((c) => DICHO[c] || c);
  const que = dichos.length > 1 ? `${dichos.slice(0, -1).join(', ')} y ${dichos[dichos.length - 1]}` : (dichos[0] || 'nada');
  if (!hit.regla) return `${que}: no medido (${hit.por.replace(/^no pude saber: /, '')})`;
  return `${que}: lo pide la regla ${hit.nombre}${hit.archivo ? `, por ${hit.archivo}` : ''}`;
}

/**
 * `computeDelicate` con el marcador: sin modo, tal cual; con modo, el mismo veredicto y el motivo con la regla. Con lo
 * delicado en manos de la revisión (plan-review.js `delicadaPorSuRevision`), el motivo queda tal cual también con modo: no lo
 * aprueba una persona, y de ese texto saca el cierre qué partes tocó el cambio.
 */
function delicada(marker, args) {
  const r = require('./pipeline-risk.js').computeDelicate(args);
  if (!marker || !marker.workMode || !r || !r.value) return r;
  const hits = nombrar(r, { story: args && args.story, repo: args && args.repo, files: args && args.files });
  if (require('./plan-review.js').delicadaPorSuRevision(marker)) return { ...r, reglas: hits };
  return { ...r, reglas: hits, reason: hits.map((h) => renglon(h, ['human-plan'])).join('; ') };
}

/**
 * Los pasos de `nucleo` que no tienen su renglón en `sumados`: los que sumó una regla antes de pasar por una versión
 * anterior. Los que sumó el núcleo (`delNucleo`) tienen su motivo. Una versión anterior borra también `delNucleo`: después
 * de pasar por ella, lo del núcleo se vuelve a medir como el resto y, si nada lo pide, se dice «no se sabe».
 */
function huerfanos(wm) {
  const con = new Set([...(wm && Array.isArray(wm.sumados) ? wm.sumados : []).map((s) => s.paso),
    ...(wm && Array.isArray(wm.delNucleo) ? wm.delNucleo : [])]);
  return (wm && Array.isArray(wm.nucleo) ? wm.nucleo : []).filter((p) => !con.has(p));
}

/** El marcador con los pasos que faltan (los de `res.adds`) en `workMode.pasos` y `workMode.sumados`. La sombra no entra. */
function sumar(marker, res, { log = gatesLog, step = null } = {}) {
  const wm = marker && marker.workMode;
  if (!wm || !res || !Array.isArray(res.adds) || !res.adds.length) return marker;
  const previos = Array.isArray(wm.sumados) ? wm.sumados : [];
  const nuevos = [];
  // un paso de `nucleo` sin su renglón en `sumados` (lo borró una versión anterior) se vuelve a anotar con la regla
  const sinMotivo = new Set(huerfanos(wm));
  for (const h of res.hits || []) {
    for (const c of h.adds.filter((x) => res.adds.includes(x))) {
      for (const paso of PASOS_DEL_CONTROL[c] || []) {
        if (((wm.pasos || []).includes(paso) && !sinMotivo.has(paso)) || [...previos, ...nuevos].some((s) => s.paso === paso)) continue;
        nuevos.push({ paso, regla: h.regla, nombre: h.nombre, archivo: h.archivo, por: step, texto: renglon(h, [c]) });
      }
    }
  }
  if (!nuevos.length) return marker;
  const hechos = new Set((marker.stepsCompleted || []).map(String));
  // los pasos sumados van también en `nucleo`, unidos a lo que ya tenía: una versión anterior del arnés, al volver atrás,
  // rearma los pasos desde el modo y conserva sólo `nucleo`. Nadie lee `nucleo` para decir el motivo: eso va en `sumados`
  const nucleo = [...new Set([...(Array.isArray(wm.nucleo) ? wm.nucleo : []), ...nuevos.map((s) => s.paso)])];
  const out = { ...marker, workMode: { ...wm, sumados: [...previos, ...nuevos], nucleo, pasos: ordered([...(wm.pasos || []), ...nuevos.map((s) => s.paso)]) } };
  out.stepsPending = ordered([...(marker.stepsPending || []).map(String), ...nuevos.map((s) => s.paso).filter((p) => !isFlag(p) && !hechos.has(p))]);
  // con la rama de la corrida: el renglón del pedido de ese repo lee los de su rama (work-mode-choice.js prLine)
  let rama = null;
  try { rama = require('./run-mode.js').branchOf(marker.repoPath); } catch (_) { rama = null; }
  for (const s of nuevos) {
    log({ name: 'rule-added', status: 'ok', repo: marker.repoPath || null, rama, tanda: wm.tanda == null ? null : wm.tanda, step, paso: s.paso,
      regla: s.regla, archivo: s.archivo, renglon: s.texto });
  }
  return out;
}

/**
 * El commit de la rama principal o de `dev` que una unión sin guardar puso en la carpeta de `raiz` (batch-scope.js
 * `baseDelRepo`, sin usar la red). null sin unión, o si no se puede saber: ahí cuenta todo lo que cambió.
 */
function traidoPorLaUnion(raiz) {
  if (require('./path-resolver.js').spawnGit(raiz, ['rev-parse', '--verify', '-q', 'MERGE_HEAD'], { timeout: 60000 }).status !== 0) return null;
  try { return require('./batch-scope.js').baseDelRepo(raiz, { traer: false }).traido; } catch (_) { return null; }
}

/**
 * Los archivos que cambió la corrida contra `marker.baseSha` (pruebas incluidas, también lo sin guardar), o `{ error }`:
 * `{ files, historiaCambio }`. git da las rutas desde la raíz del repo, y la corrida puede estar en una subcarpeta: se
 * leen desde la raíz y salen relativas a la carpeta de la corrida (lo de afuera, con su ruta real). Como en el cierre de
 * la tanda, no cuentan el papeleo del arnés (la evidencia, la memoria) ni la propia historia, que se vuelve a leer aparte.
 */
function archivosDeLaCorrida(marker, story) {
  if (!marker.baseSha || !marker.repoPath) return { error: 'la corrida no guardó su base (baseSha)' };
  if (!/^[0-9a-f]{7,64}$/i.test(String(marker.baseSha))) return { error: 'la base guardada (baseSha) no es un commit' };
  const { spawnGit, relativeInside } = require('./path-resolver.js');
  const correr = (cwd, args) => {
    // sin el monitor de archivos del repo (`core.fsmonitor`), que es un programa; con tope: un git colgado no traba el
    // cierre, y lo que no termina cuenta como no medido
    const r = spawnGit(cwd, ['-c', 'core.fsmonitor=false', ...args], { timeout: 60000, maxBuffer: 16 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(String(r.stderr || `git ${args[0]} salió ${r.status}`).split('\n')[0]);
    return String(r.stdout);
  };
  try {
    const raiz = correr(String(marker.repoPath), ['rev-parse', '--show-toplevel']).trim();
    if (!raiz) throw new Error('git no dijo la raíz del repo');
    if (spawnGit(raiz, ['-c', 'core.fsmonitor=false', 'merge-base', '--is-ancestor', marker.baseSha, 'HEAD'], { timeout: 60000 }).status !== 0) {
      return { error: `la base ${String(marker.baseSha).slice(0, 8)} no es anterior a HEAD` };
    }
    const lista = (args) => correr(raiz, args).split('\0').filter(Boolean);
    const entre = (rango) => lista(['diff', '-z', '--name-only', '--no-renames', rango, '--']);
    const enLaCarpeta = (sha) => [...new Set([...entre(sha), ...lista(['ls-files', '-z', '--others', '--exclude-standard'])])];
    // lo que puso en la carpeta una unión con la rama principal sin guardar no es de la corrida (batch-scope.js)
    const rels = require('./batch-scope.js').sinLoTraido({ archivos: enLaCarpeta(marker.baseSha), base: marker.baseSha, traido: traidoPorLaUnion(raiz), enLaCarpeta, entre });
    const { esPapeleo } = require('./adhoc-list.js');
    // con la ruta real: git da la raíz resuelta y la historia puede venir por un enlace (en macOS, /var y /private/var)
    const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };
    const laHistoria = story ? real(story) : null;
    // cada ruta, relativa a la carpeta de la corrida (como la declara la historia), aunque se la nombre por un enlace;
    // lo de afuera de esa carpeta va con su ruta real
    const repoReal = real(String(marker.repoPath));
    const files = [];
    let historiaCambio = false;
    for (const rel of rels) {
      const abs = path.join(raiz, rel);
      if (laHistoria && real(abs) === laHistoria) { historiaCambio = true; continue; }
      const comoRuta = relativeInside(repoReal, abs) || null;
      if (esPapeleo(rel) || (comoRuta && esPapeleo(comoRuta))) continue;
      files.push(comoRuta || abs);
    }
    return { files, historiaCambio };
  } catch (e) { return { error: `no pude listar el diff de la corrida (${e.message})` }; }
}

/**
 * `res` más lo que las reglas piden por los otros repos de la corrida (batch-scope.js `cambiosDeLosOtros`), cada uno con su
 * configuración y sin usar la red. El archivo dice su repo: «(formularios) src/pagos.js». Uno que no se pudo medir cuenta
 * como el de la corrida sin medir: `sinMedir(motivo)` da su resultado.
 */
function conLosOtrosRepos(res, { marker, story, pasos, org, sinMedir }) {
  let otros;
  try { otros = require('./batch-scope.js').cambiosDeLosOtros({ marker, story, traer: false }); } catch (e) {
    otros = [{ nombre: null, problema: `no pude saber qué otros repositorios cambió la historia (${String((e && e.message) || e).split('\n')[0]})` }];
  }
  const out = { ...res, hits: [...res.hits], adds: [...res.adds], unmeasured: [...(res.unmeasured || [])] };
  for (const o of otros) {
    if (!o.problema && !o.archivos.length) continue;
    const suyo = o.problema ? sinMedir(o.nombre ? `${o.nombre}: ${o.problema}` : o.problema)
      : evaluate({ story, repo: o.repo, files: o.archivos, pasos, ...org });
    for (const h of suyo.hits) {
      const archivo = h.archivo ? `(${o.nombre}) ${h.archivo}` : null;
      if (!out.hits.some((x) => x.regla === h.regla && x.archivo === archivo && x.por === h.por)) out.hits.push({ ...h, archivo });
    }
    out.adds = [...new Set([...out.adds, ...suyo.adds])];
    out.unmeasured.push(...(suyo.unmeasured || []).filter((u) => u !== suyo.hoy.reason && !out.unmeasured.includes(u)));
  }
  return out;
}

/** Al cerrar el arranque (lo declarado) o «Preparar» (el diff real): el marcador con lo que suman las reglas. */
function alCerrar(marker, { paso, log = gatesLog, tree } = {}) {
  // sólo una corrida del pipeline pasa por acá, y siempre arranca de una historia. El camino corto, que no tiene, no
  // cierra pasos: lo mide el freno de guardar (save-brake.js), con riesgoDeArchivos, como hoy
  if (!marker || !marker.workMode || !marker.storyPath) return marker;
  const story = path.isAbsolute(marker.storyPath) ? marker.storyPath : path.join(marker.repoPath || process.cwd(), marker.storyPath);
  // lo de `nucleo` sin motivo se mide como si el modo no lo tuviera: si la regla sigue aplicando vuelve a quedar anotada, y
  // si no se puede medir queda «no medido»; nunca un motivo inventado
  const sinMotivo = huerfanos(marker.workMode);
  const pasos = (marker.workMode.pasos || []).filter((p) => !sinMotivo.includes(p));
  // las reglas de la organización: las de este modo, sin las que una persona salteó en este cambio
  const org = { modeId: marker.workMode.id, choice: marker.workMode, tree };
  const propias = () => WR().ownRules(org.modeId, org).rules;
  let res;
  if (paso === 'prepare-commit') {
    const d = archivosDeLaCorrida(marker, story);
    // sin medir no hay verde: las reglas cuentan como disparadas, también las propias que valen en este modo
    const sinMedir = (motivo) => {
      const todo = [...new Set([...FULL, ...propias().flatMap((r) => r.adds)])];
      return { hits: [{ regla: null, nombre: 'no medido', archivo: null, por: `no pude saber: ${motivo}`, adds: todo }],
        adds: todo.filter((c) => c !== 'human-plan' && !pasos.includes(c)) };
    };
    // sin archivos, sólo si la historia tampoco cambió: lo que declara (riesgo_alto_por, sensible) se vuelve a leer
    const sinCambios = !d.error && !d.files.length && !d.historiaCambio;
    if (d.error) res = sinMedir(d.error);
    else if (sinCambios) res = { hits: [], adds: [], unmeasured: [], hoy: { reason: null } };
    else res = evaluate({ story, repo: marker.repoPath, files: d.files.length ? d.files : null, pasos, ...org });
    // la historia puede tocar más de un repo: lo delicado cuenta igual en cualquiera
    if (!d.error) res = conLosOtrosRepos(res, { marker, story, pasos, org, sinMedir });
    if (sinCambios && !res.hits.length && !res.unmeasured.length) return marker;
  } else {
    res = evaluate({ story, repo: marker.repoPath, pasos, ...org });
  }
  // una regla propia que no se puede usar o medir se dice, al arrancar y con el diff real: quien la escribió cree que vale.
  // Lo que no se pudo medir del riesgo de hoy ya va en su renglón
  for (const u of res.unmeasured || []) if (u !== res.hoy.reason) process.stderr.write(`⚠️  reglas de trabajo: ${u}\n`);
  const out = require('./run-mode.js').stampAdded(sumar(marker, res, { log, step: paso }), { log });
  // lo que sumó una regla y falta hacer, con la regla y el archivo: el orden, que frena después, sólo nombra el paso
  const faltan = paso === 'prepare-commit' ? renglones(out).filter((r) => !require('./run-facts.js').isDone(out, r.paso)) : [];
  for (const t of new Set(faltan.map((r) => r.texto))) process.stderr.write(`ℹ️  falta hacer ${t}\n`);
  const piden = new Set((out.workMode.sumados || []).map((s) => s.regla));
  for (const r of piden.size ? propias().filter((x) => piden.has(x.id) && soloDe(out, x.id).length) : []) {
    process.stderr.write(`ℹ️  la regla «${r.name}» es de tu organización. Si la persona no la quiere en este cambio: node ${require('./story-gate.js').MARKER_JS} skip-rule ${r.id}   → arma el cuadro donde lo decide\n`);
  }
  return out;
}

/**
 * Los pasos que la regla `regla` le sumó a la corrida y falta hacer, sin los que el modo de ahora ya trae (los de su
 * constancia). «Hallazgos» va con los revisores: si ya corrieron, lo que encontraron se resuelve igual. La revisión del plan
 * que sumó una regla no es un paso.
 */
function soloDe(marker, regla) {
  const done = (paso) => require('./run-facts.js').isDone(marker, paso);
  const s = require('./run-mode.js').stampedSteps({ storyPath: marker.storyPath, tanda: marker.batch == null ? null : marker.batch });
  return (marker.workMode.sumados || []).filter((x) => x.regla === regla && S.byId(x.paso) && !done(x.paso) && !(x.paso === 'findings' && done('reviewers'))
    && !(s.ok && s.pasos.includes(x.paso)));
}

/**
 * Lo que la regla propia `regla` le pide a la corrida y falta: `{ marker, rule, adds, file }`, con `adds` vacío si nada. Que
 * una persona apruebe el plan va sólo al lado de un paso, y si el modo lo deja a la revisión: sola, se contesta aprobando el
 * plan. «Preparar» frena sin guardar el marcador: si lo sumado no está anotado, se vuelve a medir el diff, y `marker` lo trae.
 */
function addedBy(marker, regla, { log = gatesLog, tree } = {}) {
  const RM = require('./run-mode.js');
  const rule = WR().ownRules(marker.workMode.id, { choice: marker.workMode, tree }).rules.find((r) => r.id === regla);
  if (!rule) return { adds: [] };
  const m = soloDe(marker, regla).length ? marker : alCerrar(RM.sync(marker, { log }).marker, { paso: 'prepare-commit', log, tree });
  // sin el registro del modo, la corrida dejó de tener uno: ninguna regla propia le pide nada
  if (!m.workMode) return { adds: [] };
  const suyos = soloDe(m, regla);
  const plan = m.workMode.pasos.includes('approve-plan') && !require('./run-facts.js').isDone(m, 'approve-plan') && !require('./plan-review.js').sinRevisionDelModo(m)
    && RM.checkOn(m, 'by_person', { log }) === false;
  return { marker: m, rule, adds: suyos.length ? rule.adds.filter((a) => (a === 'human-plan' ? plan : suyos.some((s) => s.paso === a))) : [], file: suyos.length ? suyos[0].archivo : null };
}

/**
 * La corrida sin lo que le sumó la regla `regla`, ya salteada, y falta hacer. Lo del núcleo queda, los pasos del modo los
 * rearma `sync`, y se vuelve a medir: un paso que también pide otra regla vuelve, con el nombre de ésa.
 */
function withoutRule(marker, regla, { log = gatesLog, tree } = {}) {
  const RM = require('./run-mode.js');
  const wm = marker.workMode;
  const suyos = soloDe(marker, regla);
  if (!suyos.length) return marker;
  const fuera =suyos.map((s) => s.paso).filter((p) => !(wm.delNucleo || []).includes(p));
  const quedan = (ids) => (ids || []).filter((p) => !fuera.includes(p));
  const sin = { ...marker, workMode: { ...wm, sumados: wm.sumados.filter((s) => !suyos.includes(s)), nucleo: quedan(wm.nucleo), pasos: quedan(wm.pasos) } };
  // la constancia primero: `sync` vuelve a tomar los pasos que ella dice que se sumaron
  const m = RM.sync(RM.stampAdded(sin, { log }), { log }).marker;
  return alCerrar(m, { paso: suyos[0].por, log, tree });
}

/**
 * La revisión del plan que una regla le sumó a un modo sin «Revisar el plan» (plan-review.js approverOf `sumaRevision`:
 * `{ regla, nombre, archivo, por }`): el marcador con su renglón en `workMode.sumados` y su `rule-added` en gates.log,
 * como lo demás que suman las reglas, para que el pedido la nombre. No entra en `pasos` ni en los pendientes: la revisión
 * del plan es parte de «Aprobar el plan», no un paso. Una vez por corrida. Si no la sumó una regla (la nube de Claude),
 * trae `texto` con el porqué. `corrio`: si la revisión corrió sobre el plan aprobado (true, false, o null si no se supo);
 * el pedido lo dice, para no hacer creer que hubo una revisión.
 */
function sumarRevisionDelPlan(marker, suma, { log = gatesLog, step = 'approve-plan', corrio = null } = {}) {
  const wm = marker && marker.workMode;
  if (!wm || !suma) return marker;
  const previos = Array.isArray(wm.sumados) ? wm.sumados : [];
  if (previos.some((s) => s.paso === 'plan-review')) return marker;
  const h = { regla: suma.regla || null, nombre: suma.nombre || suma.regla || 'no medido', archivo: suma.archivo || null, por: suma.por || 'no pude saber' };
  const texto = suma.texto ? `${DICHO['plan-review']}: ${suma.texto}` : renglon(h, ['plan-review']);
  let rama = null;
  try { rama = require('./run-mode.js').branchOf(marker.repoPath); } catch (_) { rama = null; }
  log({ name: 'rule-added', status: 'ok', repo: marker.repoPath || null, rama, tanda: wm.tanda == null ? null : wm.tanda, step, paso: 'plan-review',
    regla: h.regla, archivo: h.archivo, renglon: texto, corrio: typeof corrio === 'boolean' ? corrio : null });
  return { ...marker, workMode: { ...wm, sumados: [...previos, { paso: 'plan-review', regla: h.regla, nombre: h.nombre, archivo: h.archivo, por: step, texto }] } };
}

/** Los renglones de lo que sumaron las reglas en la corrida, para una pantalla: no se recalcula nada. */
function renglones(marker) {
  const s = marker && marker.workMode && Array.isArray(marker.workMode.sumados) ? marker.workMode.sumados : [];
  // lo de `nucleo` sin renglón (lo borró una versión anterior, o lo sumó el núcleo) se dice sin inventar el motivo
  const sinMotivo = huerfanos(marker && marker.workMode).filter((p) => p !== 'findings')
    .map((p) => ({ paso: p, regla: null, archivo: null, texto: `${DICHO[p] || p}: sumado antes en la corrida; no se sabe qué lo pidió` }));
  return [...s.map((x) => ({ paso: x.paso, regla: x.regla, archivo: x.archivo, texto: x.texto })), ...sinMotivo];
}

/**
 * La sombra del camino corto, al correr `adhoc test`: lo que las reglas verían de más sobre los archivos del carril
 * (`porRepo`: { repo: [rutas relativas] }). Nunca pide nada: va al carril con la huella de lo probado. `nombres` son las
 * reglas de lo que hoy se pide. Lo de más va también al registro de frenos (`reglas-de-trabajo`, en sombra), una vez por
 * carril y por regla. Devuelve `{ huella, sombra, nombres, anotadas }`.
 */
function delCarril(carril, { huella = null, porRepo = {}, sesion = null, home = undefined, sinMedida = null } = {}) {
  const wm = carril && carril.workMode;
  const pasos = wm && Array.isArray(wm.pasos) ? wm.pasos : [...FULL];
  // sin la lista del carril, la sombra no midió: se anota así, no como un carril sin nada de más
  const sombra = sinMedida ? [{ regla: null, tema: null, archivo: null, texto: `no medido: ${sinMedida}`, sumaria: [] }] : [];
  // sin ningún repo para medir no se midió nada: no es un carril sin nada de más
  if (!sinMedida && !Object.keys(porRepo || {}).length) sombra.push({ regla: null, tema: null, archivo: null, texto: 'no medido: el carril no tiene ningún repo para medir', sumaria: [] });
  const nombres = [];
  for (const [repo, files] of Object.entries(porRepo || {})) {
    if (!files || !files.length) continue;
    let r;
    try { r = evaluate({ repo, files, pasos }); } catch (e) {
      r = { hits: [], sombra: [{ regla: null, tema: null, archivo: null, texto: `no medido: ${e.message}`, sumaria: [] }] };
    }
    for (const h of r.hits) if (h.regla) nombres.push({ regla: h.regla, nombre: h.nombre, archivo: h.archivo, repo });
    for (const x of r.sombra) sombra.push(x);
    // el riesgo de hoy que no se pudo medir en ese repo tampoco es un carril sin nada de más
    for (const u of r.unmeasured || []) sombra.push({ regla: null, tema: null, archivo: null, texto: `no medido: ${u}`, sumaria: [] });
  }
  // al registro de frenos, una vez por carril y por regla; un carril sin nada de más, una vez, para que haya proporción.
  // La regla puede ser de la organización (texto libre): guard-record.js anota «otra» si no tiene la forma de un id
  const anotadas = [...(carril && carril.reglas && Array.isArray(carril.reglas.anotadas) ? carril.reglas.anotadas : [])];
  const anotar = (regla, veredicto, archivo) => {
    if (anotadas.includes(`${veredicto}:${regla}`)) return;
    anotadas.push(`${veredicto}:${regla}`);
    try {
      require(path.join(ROOT, 'scripts', 'lib', 'guard-record.js'))
        .anotar({ freno: 'reglas-de-trabajo', regla, veredicto: veredicto === 'paso' ? 'paso' : 'sombra', cmd: archivo || '', sesion, ...(home ? { home } : {}) });
    } catch (_) { /* anotar nunca tira; sin registro, la sombra queda igual en el carril */ }
  };
  if (!sombra.length) anotar('sin-hallazgo', 'paso', null);
  for (const x of sombra) anotar(x.regla || 'no-medido', 'sombra', x.archivo);
  return { huella, sombra, nombres, anotadas };
}

/** `delCarril` con los archivos del carril como los mide su huella (adhoc-base.js). Nunca tira: sin medida, `no-medido`. */
function alProbarElCarril(carril, { huella = null, sesion = null } = {}) {
  let porRepo;
  let fallas = [];
  try {
    const AB = require('./adhoc-base.js');
    // la medida no tira: un repo que no pudo medir queda en `fallas` y fuera de la lista, y eso no es un carril limpio
    const medida = AB.medirLoPropio(carril);
    fallas = (medida && Array.isArray(medida.fallas)) ? medida.fallas : [];
    porRepo = AB.rutasDe(medida, carril, { como: 'todo', repos: AB.reposDelCarril(carril) });
  } catch (e) {
    return delCarril(carril, { huella, sesion, porRepo: {}, sinMedida: e.message });
  }
  return delCarril(carril, { huella, porRepo, sesion, sinMedida: fallas.length ? fallas.join('; ') : null });
}

module.exports = { evaluate, nombrar, renglon, delicada, sumar, sumarRevisionDelPlan, alCerrar, addedBy, withoutRule, renglones, delCarril, alProbarElCarril, MOTIVOS, DE_LO_DECLARADO };
