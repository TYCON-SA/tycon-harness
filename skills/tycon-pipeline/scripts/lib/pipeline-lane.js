/**
 * pipeline-lane.js — una parte de pipeline.js (el despachador la carga para sus subcomandos).
 *
 * Responsabilidad: los revisores y el pase sobre el carril de arreglo rápido de la sesión, sin corrida.
 *
 * Lo que cambia mientras corre (los avisos del portón, la sesión para la que se trabaja) y las rutas del despachador
 * se leen de `estadoPipeline`, en el módulo compartido, en el momento de usarlos.
 */
const { deepReviewConfig, estadoPipeline, fs, os, path, sessionIdFileKey, sessionLogPath, stateDirOf } = require('./pipeline-shared.js');
const { computeAdvisorSet, salidaGrande } = require('./pipeline-advisor-set.js');
const { computeDeepReviewGate } = require('./pipeline-deep-review.js');
const { conModelosDeLaCorrida } = require('./pipeline-models.js');
const { deepReviewAlwaysPaths, runSizeLib } = require('./pipeline-risk.js');
const { insideOf } = require('./path-resolver.js');

/**
 * Las corridas de pruebas anotadas del camino corto (`marker.js adhoc test`), una por repo, para el revisor de pruebas:
 * en el camino corto no hay `tests-result.json` del portón, y la evidencia es ésta. Se lee como el freno de guardar
 * (save-brake.js frenoDeLasPruebas): `conCodigo` con su misma cuenta de código, que es la que pide corrida; con un solo
 * repo, la corrida general (también la anota `--repo`); con varios, la de cada repo. `vigente` dice si la huella de la
 * corrida es la de lo que se guarda; sin corrida, `corrida: null`.
 */
function pruebasDelCarril(a, base, repos, medida) {
  const { archivos } = base.cuentaDelCarril(a, { medida });
  const varios = base.reposDelCarril(a).length > 1;
  return repos.map((repo) => {
    // un archivo adentro del repo (el repo mismo no es un archivo de código)
    const delRepo = insideOf(repo, { strict: true });
    const conCodigo = archivos.some((f) => delRepo(f));
    const clave = Object.keys((a && a.pruebasPorRepo) || {}).find((k) => base.mismoRepo(k, repo));
    const p = varios ? (clave ? a.pruebasPorRepo[clave] : null) : a && a.pruebas;
    if (!p) return { repo, conCodigo, corrida: null };
    const huella = varios ? base.huellaDelCarril(a, medida, { repo }) : base.huellaDelCarril(a, medida);
    return { repo, conCodigo, corrida: { comando: p.comando, codigo: p.codigo, cuantas: p.cuantas == null ? null : p.cuantas, at: p.at, vigente: !!p.huella && p.huella === huella && base.huellaCompleta(huella) } };
  });
}

// ── --adhoc: los revisores y el pase del camino rápido ──
// Sin corrida, con el carril firmado de la sesión. `advisors` arma los archivos con los del carril y el diff de cada
// repo contra su base, mide contra el primer repo del carril (o `--repo`), y guarda el `expected` y la hora en el
// registro del carril; si lo que ya miraron los revisores sigue valiendo, lo dice y no pide ninguno (`still-reviewed`).
// `check-count` cuenta los revisores lanzados por la sesión desde esa hora y, completo, escribe la constancia de revisores
// con la huella del carril. `deep-review-gate` decide el pase con el criterio de siempre; un pase que no corre por el portón
// deja su constancia de salteo. No corren las guardas de vuelta ni la marca de inicio del paso de revisores, que son de una
// corrida.
// `advisors --adhoc --conflict` es la vuelta de choque (T-883): cuando lo único que vence las constancias es un choque
// con main resuelto a mano (adhoc-base.js `estadoDeLaConstancia`), pide sólo los revisores de esos archivos, con los
// renglones de lo resuelto en la nota, como la vuelta de main de la corrida. Su `check-count` renueva las dos
// constancias con el sello de cuando se pidió, y deja anotada la vuelta de choque. El pase no vuelve a correr: resolver
// un choque no es código nuevo que pida otro pase. El de revisores vencido por otra cosa pide la vuelta entera.
function cmdRevisoresDelCarril(cmd, args) {
  const io = require('./story-gate-io.js');
  const base = require('./adhoc-base.js');
  const dir = stateDirOf(os.homedir());
  const sid = sessionIdFileKey();
  const salir = (texto, codigo = 2) => { process.stderr.write(`🛑 ${cmd} --adhoc: ${texto}\n`); process.exit(codigo); };
  // el carril se elige una vez, por `--repo` o la carpeta del proceso (@story-10.34 B4): con dos caminos cortos en la
  // sesión, el de esa copia; con uno, ése. De acá para abajo todo lee y escribe el carril de ese número
  const elegido = io.carrilDeLaSesion(dir, sid, { cwd: path.resolve(String(args.repo || process.cwd())) });
  if (elegido && elegido.problema) salir(elegido.problema);
  const numero = elegido ? elegido.numero : sid;
  const leerCarril = () => io.carrilVigente(dir, numero);
  const a = elegido ? io.adhocFirmado(dir, numero, elegido.carril) : null;
  // con la corrida abierta, el carril manda sólo si la regla común lo dice (story-gate-io.js `quienManda`, T-1785)
  const regla = io.quienManda(io.readMarker(dir, sid), a);
  if (regla.manda === 'corrida') salir(`hay una ejecución abierta en esta sesión y manda la ejecución (${regla.motivo}). Corré el comando sin --adhoc.`);
  if (!a) salir('esta sesión no tiene un camino rápido abierto con su firma (marker.js adhoc set).');
  // lo que miran los revisores: la medida del carril, con las dos rutas de cada cambio, lo anotado y lo que git no sigue
  const medida = base.medirLoPropio(a);
  const porRepo = base.rutasDe(medida, a, { como: 'todo' });
  for (const av of medida.avisos) process.stderr.write(`⚠️  ${av}\n`);
  const repos = Object.keys(porRepo);
  let repo = repos[0] || null;
  if (process.argv.includes('--repo')) {
    // sólo un repo del carril: con una carpeta ajena, su configuración decidiría por el carril
    let pedido;
    try { pedido = fs.realpathSync(path.resolve(args.repo)); } catch (e) { salir(`--repo ${args.repo}: no existe (${e.code || e.message}).`); }
    if (!repos.includes(pedido)) salir(`--repo ${args.repo} no es un repo del camino rápido (${repos.join(', ') || 'ninguno anotado'}).`);
    repo = pedido;
  }
  if (!repo) salir('el camino rápido todavía no anotó ningún archivo: no hay nada que revisar.');
  const files = [...new Set(repos.flatMap((r) => porRepo[r].map((rel) => path.join(r, rel))))];
  const escribir = (cambios) => io.writeAdhoc(dir, numero, { ...leerCarril(), ...cambios });
  // lo que piden el modo de trabajo del carril y las reglas propias de la organización; sin modo, null y todo sale como siempre
  const delModo = require('./mode-owed.js').debe(a, medida);

  // una vuelta de revisores por sesión a la vez: `check-count` cuenta lo lanzado por la sesión desde una hora, y dos
  // vueltas a la par de dos carriles se contarían mezcladas
  if (cmd === 'advisors') {
    const otra = vueltaPendienteEnOtroCarril(io, dir, sid, numero);
    if (otra) salir(`el camino corto de ${otra.copia} (${otra.numero}) tiene una vuelta de revisores pedida desde ${otra.desde} sin su constancia: cerrala primero (\`pipeline.js check-count --adhoc\` desde esa copia). La sesión lleva una vuelta de revisores a la vez.`);
  }

  if (cmd === 'advisors' && args.conflicto) {
    const carril = leerCarril();
    const huella = base.huellaDelCarril(carril, medida);
    if (!base.huellaCompleta(huella)) salir('git no contestó al medir el carril: la huella quedó incompleta y no sirve de constancia. Reintentá.');
    const rev = base.estadoDeLaConstancia(carril.revisores, carril, medida, { huella });
    const pase = carril.pase ? base.estadoDeLaConstancia(carril.pase, carril, medida, { huella }) : null;
    if (!rev.vigente && !rev.choques) salir('lo que vence la constancia de revisores no es sólo un choque con main resuelto a mano (o no hay una constancia con su sello): corré la vuelta entera, `pipeline.js advisors --adhoc`.');
    const choques = [...(rev.choques || []), ...((pase && pase.choques) || [])]
      .filter((c, i, todos) => todos.findIndex((x) => base.mismoRepo(x.repo, c.repo) && x.f === c.f) === i);
    if (!choques.length) salir('las constancias siguen valiendo: no hay un choque que revisar.');
    const set = computeAdvisorSet({ repo, story: null, files });
    const todos = set.all || [];
    const { advisorAffectedByDelta } = require('./pipeline-advisor-set.js');
    const deEsos = todos.filter((adv) => advisorAffectedByDelta(adv, choques.map((c) => c.f)).affected);
    const chica = todos.filter((adv) => require('./review-change-policy.js').REVISORES_DE_LA_VUELTA_CHICA.includes(adv));
    const vuelven = deEsos.length ? deEsos : (chica.length ? chica : todos);
    // el pase se renueva sólo si lo único que lo vence es el choque (o sigue valiendo): uno vencido por otra cosa, o que
    // no corrió, se pide con deep-review-gate como siempre. Un salteo tampoco: su firma es de lo que vio (marker-adversarial.js)
    const conPase = !!pase && !carril.pase.salteado && (pase.vigente || !!pase.choques);
    const anotados = choques.map((c) => ({ repo: c.repo, f: c.f, renglones: c.renglones }));
    if (delModo) conElNivelDelModo(set, vuelven, args, a);
    escribir({ revisoresEsperados: { expected: vuelven, desde: new Date().toISOString(), repo, ...base.constanciaDelCarril(carril), choque: { archivos: anotados, pase: conPase } } });
    const texto = base.choquesEnTexto(choques);
    salidaGrande(JSON.stringify({
      ...set, all: vuelven, files: choques.map((c) => path.join(c.repo, c.f)), repo, adhoc: true, mode: 'conflict-round',
      skipped: todos.filter((a2) => !vuelven.includes(a2)).map((name) => ({ name, reason: 'la vuelta de choque sólo mira los archivos del choque' })),
      conflicts: texto, pruebas: pruebasDelCarril(carril, base, repos, medida),
      nota: `vuelta de choque: lo único que cambió desde la revisión es un choque con main resuelto a mano: ${texto}. Lo resuelto es lo único que no vio nadie: lanzá los revisores de \`all\` mirando esos renglones, y después \`pipeline.js check-count --adhoc\`.`
        + (conPase ? ' Renueva también la constancia del pase.' : ' La constancia del pase no se renueva (no está, o la vence otra cosa): después, `pipeline.js deep-review-gate --adhoc`.'),
    }, null, 2) + '\n', 0);
    return;
  }
  if (cmd === 'advisors') {
    const set = computeAdvisorSet({ repo, story: null, files });
    set.files = files;
    set.repo = repo;
    set.adhoc = true;
    set.pruebas = pruebasDelCarril(leerCarril(), base, repos, medida);
    if (delModo) conElNivelDelModo(set, set.all, args, a);
    // la huella de lo que van a ver los revisores: si cambia antes de contarlos, lo que miraron ya no es lo que se guarda
    // con su sello (adhoc-base.js `constanciaDelCarril`): traer main sin choque, un comentario o una prueba no la vencen.
    // Volver a pedir la lista para mirarla no reinicia la cuenta: con lo mismo pedido (la misma lista, el mismo repo, sin
    // vuelta de choque, la huella igual a la de ahora y el sello igual: la huella sólo cuenta código y riesgo, el sello ve
    // también una guía o un dato) queda el pedido de antes y su hora. Cualquier cambio, o un sello que falta, la reinicia
    const carril = leerCarril();
    const previo = carril.revisoresEsperados;
    const ahora = base.constanciaDelCarril(carril);
    // lo revisado sigue valiendo: miraron todos los que pide, y la constancia alcanza a lo de ahora con la regla del freno
    // de guardar. No hay a quién lanzar: no se pide otra vuelta, y una que quedó pedida por un cambio que se deshizo se
    // suelta, que nadie la va a cerrar. La de una vuelta de choque no alcanza: ésos miraron sólo los renglones del choque
    const rev = carril.revisores;
    if (rev && !rev.vueltaDeChoque && Array.isArray(rev.ran) && set.all.length && set.all.every((x) => rev.ran.includes(x))
      && base.constanciaVigente(rev, carril, medida, { huella: ahora.huella })) {
      if (previo && !(Date.parse(rev.at) >= Date.parse(previo.desde))) escribir({ revisoresEsperados: undefined });
      salidaGrande(JSON.stringify({ ...set, all: [], reviewed: set.all, mode: 'still-reviewed',
        nota: `lo revisado sigue valiendo: los ${set.all.length} revisores ya miraron este camino corto (${rev.at || 'sin hora anotada'}), y desde entonces no cambió nada que pida otra vuelta. No lances ninguno ni corras check-count: por los revisores no falta nada para guardar.` }, null, 2) + '\n', 0);
      return;
    }
    const mismo = previo && !previo.choque && previo.repo === repo && base.huellaCompleta(ahora.huella) && previo.huella === ahora.huella
      && previo.sello && ahora.sello && JSON.stringify(previo.sello) === JSON.stringify(ahora.sello)
      && Array.isArray(previo.expected) && previo.expected.length === set.all.length && set.all.every((x) => previo.expected.includes(x));
    if (!mismo) escribir({ revisoresEsperados: { expected: set.all, desde: new Date().toISOString(), repo, ...ahora } });
    set.nota = 'camino rápido: lanzá los revisores de `all` y después `pipeline.js check-count --adhoc`. Al de pruebas pasale `pruebas`: en el camino corto es su evidencia, no .advisors/tests-result.json.'
      + (mismo ? ` Lo revisado no cambió desde que se pidió (${previo.desde}): la cuenta sigue desde esa hora.` : '');
    salidaGrande(JSON.stringify(set, null, 2) + '\n', 0);
    return;
  }
  if (cmd === 'check-count') {
    const esperado = a.revisoresEsperados;
    if (!esperado || !Array.isArray(esperado.expected)) salir('el camino rápido todavía no pidió sus revisores: corré `pipeline.js advisors --adhoc` y lanzá los que devuelve.');
    const desde = Date.parse(esperado.desde);
    // el registro de cada sesión por la que pasó el carril: después de la toma (adhoc-take.js), lo que lanzó la sesión vieja
    // desde el pedido también cuenta. Uno de la cadena que no se puede leer falla cerrado, como en una corrida.
    // La hora de la adopción parte los registros: de las sesiones de antes, sólo lo anterior (una sesión retomada con su
    // id puede abrir otro carril y lanzar revisores que no son de éste); de la actual, sólo lo posterior (antes el carril
    // no era suyo). El carril no lleva historia, así que el filtro por historia de la corrida no los separa
    let lineas = [];
    if (esperado.expected.length) {
      const runs = path.dirname(sessionLogPath());
      const propio = path.join(runs, `${sid}.jsonl`);
      const adoptado = Date.parse(a.adoptedAt);
      const leer = (f) => {
        const crudo = fs.readFileSync(f, 'utf8');
        if (!Number.isFinite(adoptado)) return crudo;
        const esPropio = path.resolve(f) === path.resolve(propio);
        return crudo.split('\n').filter((l) => {
          let d;
          try { d = JSON.parse(l); } catch { return true; }
          const t = Date.parse(d && d.ts);
          return !Number.isFinite(t) || (esPropio ? t >= adoptado : t <= adoptado);
        }).join('\n');
      };
      const ejecucion = require('./advisor-round.js').lineasDeLaEjecucion({ marker: { ...a, startedAt: esperado.desde }, sid, dir: runs, leer });
      if (ejecucion.problemas.length) salir(`${ejecucion.problemas.join(' · ')}: no hay contra qué contar.`);
      lineas = ejecucion.lineas;
    }
    const ran = [...new Set(lineas.filter((e) => e.advisor && Date.parse(e.ts) >= desde).map((e) => e.advisor))];
    const faltan = esperado.expected.filter((r) => !ran.includes(r));
    if (faltan.length) salir(`faltan ${faltan.length} de ${esperado.expected.length} revisores lanzados desde ${esperado.desde}: ${faltan.join(', ')}`);
    const carril = leerCarril();
    const huella = base.huellaDelCarril(carril);
    if (!base.huellaCompleta(huella)) salir('git no contestó al medir el carril: la huella quedó incompleta y no sirve de constancia. Reintentá.');
    if (esperado.huella && esperado.huella !== huella && !base.constanciaVigente(esperado, carril, undefined, { huella })) salir('los archivos del carril cambiaron después de pedir los revisores: lo que revisaron no es lo que se guarda. Volvé a correr `pipeline.js advisors --adhoc` y lanzalos de nuevo.');
    // la constancia es de lo que vieron los revisores: la huella y el sello de cuando se pidieron
    const vista = esperado.huella ? { huella: esperado.huella, ...(esperado.sello ? { sello: esperado.sello } : {}) } : { huella };
    const at = new Date().toISOString();
    // la vuelta de choque renueva las dos constancias (la del pase, si lo único que la vencía era el choque) y lo anota
    const choque = esperado.choque && Array.isArray(esperado.choque.archivos) ? { archivos: esperado.choque.archivos, at } : null;
    // el pase se vuelve a medir ahora (pudo cambiar después del pedido), y sólo se renueva con el sello de lo revisado
    const estadoPase = choque && esperado.choque.pase && esperado.sello && carril.pase && !carril.pase.salteado
      ? base.estadoDeLaConstancia(carril.pase, carril, undefined, { huella }) : null;
    const conPase = !!estadoPase && (estadoPase.vigente || !!estadoPase.choques);
    escribir({ revisores: { ...vista, at, ran, expected: esperado.expected, ...(choque ? { vueltaDeChoque: choque } : {}) },
      ...(conPase ? { pase: { ...carril.pase, ...vista, vueltaDeChoque: choque } } : {}) });
    return salidaGrande(`${JSON.stringify({ ok: true, ran: ran.length, expected: esperado.expected.length, huella, ...(choque ? { conflictRound: true, renewsDeepReview: !!conPase } : {}) }, null, 2)}\n`, 0);
  }
  // deep-review-gate: se decide en CADA repo del carril con sus propios archivos y su configuración, y manda el más
  // estricto (si en uno corre, corre). Sin historia, el tamaño (liviana: sólo documentación) se mide sobre esos
  // archivos, con el mismo clasificador; el portón lo mira donde siempre, después de la configuración y la superficie.
  const decisiones = [];
  // la suspensión del perfil no apaga el pase que pide el modo
  const pideElPase = !!delModo && delModo.pasos.includes('adversarial-pass');
  const avisos = [];
  for (const r of repos) {
    const deEse = porRepo[r].map((rel) => path.join(r, rel));
    const tam = runSizeLib.classifyStory({
      files: porRepo[r], alwaysPaths: deepReviewAlwaysPaths(r), deepReviewCfg: deepReviewConfig(r), roots: [r],
    });
    const runSize = { size: tam.size, reason: `archivos del camino rápido: ${tam.reason}`, firmado: true };
    const conModelos = conModelosDeLaCorrida({ ...args, repo: r, files: deEse, story: null, runSize }, { carril: a });
    if (pideElPase) conModelos.suspension = { activa: false };
    // lo del carril se mide desde la base de su medida en ese repo (la misma que leen los frenos), aunque ya esté
    // commiteado. Sin base (lo anotado y el commit) no sirve, y se mide contra la bifurcación de coverage-base.
    let salida = null;
    const suBase = medida.porRepo[r] && medida.porRepo[r].base;
    if (suBase && suBase.de !== 'sin-base' && suBase.sha) salida = suBase.sha;
    else process.stderr.write(`⚠️  deep-review-gate: ${r} no tiene la base del carril medida; mido contra la bifurcación con la rama principal\n`);
    const marcador = salida ? { baseSha: salida, repoPath: r } : null;
    // los archivos del carril son la lista del diff: se miden (T-1339), aunque la línea de comandos no trajo `--files`
    const res = computeDeepReviewGate({ ...conModelos, repo: r, files: deEse, filesDeclarado: true, delCarril: true, story: null, runSize, marcador });
    if (!res || res.run === null) salir(`${r}: ${(res && res.reason) || 'no pude decidir el pase'}`);
    decisiones.push({ repo: r, res });
    avisos.push(...estadoPipeline.avisosDelPorton);
  }
  const { result, salteado } = veredictoDelCarril(decisiones);
  if (salteado) {
    const { huella, sello } = base.constanciaDelCarril(leerCarril());
    if (!base.huellaCompleta(huella)) salir('git no contestó al medir el carril: la huella quedó incompleta y no sirve de constancia. Reintentá.');
    escribir({ pase: { huella, ...(sello ? { sello } : {}), at: new Date().toISOString(), salteado: true,
      // un salteo por la suspensión no cumple el pase que pide un modo (mode-owed.js)
      ...(decisiones.some((d) => d.res.risk === 'suspendido') ? { suspendido: true } : {}), motivo: decisiones.map((d) => `${d.repo}: ${d.res.reason}`).join(' · ') } });
  }
  if (delModo) sumarAvisos(result, avisos);
  return salidaGrande(`${JSON.stringify({ ...result, adhoc: true, files, por_repo: decisiones.map((d) => ({ repo: d.repo, run: d.res.run, decision: d.res.decision || null, reason: d.res.reason })) }, null, 2)}\n`, 0);
}

/**
 * Suma a la salida de `advisors --adhoc` el nivel y el esfuerzo que el modo del carril da a cada revisor de `lista`. Sin
 * poder leer la copia del modo no suma nada (el motivo ya salió por la salida de error) y se lanza como siempre.
 */
function conElNivelDelModo(set, lista, args, carril) {
  const conModelos = conModelosDeLaCorrida(args, { carril });
  if (!conModelos.modo) return;
  sumarAvisos(set, require('./pipeline-advisor-context.js').aplicarModelosDeRevisores(set, lista, conModelos, set.all));
}
/** Los avisos de los modelos en la salida, sin repetir. No se anotan en ningún marcador: el carril no lleva esa cuenta. */
function sumarAvisos(out, avisos) {
  const textos = [...new Set((avisos || []).map((w) => w.message))];
  if (textos.length) out.models_warnings = textos;
}

/**
 * La vuelta de revisores que otro carril de la misma sesión pidió y todavía no cerró: `{ numero, copia, desde }`, o
 * null. Pedida es `revisoresEsperados`; cerrada, una constancia de revisores (`revisores.at`) de esa hora o después.
 */
function vueltaPendienteEnOtroCarril(io, dir, sid, numero) {
  for (const c of io.carrilesQueLleva(dir, sid).carriles) {
    if (c.numero === numero) continue;
    const esperado = c.carril.revisoresEsperados;
    if (!esperado || !esperado.desde) continue;
    const pedida = Date.parse(esperado.desde);
    const cerrada = Date.parse((c.carril.revisores && c.carril.revisores.at) || '');
    if (Number.isFinite(cerrada) && (!Number.isFinite(pedida) || cerrada >= pedida)) continue;
    const copia = io.copiaPrincipal(c.carril);
    return { numero: c.numero, copia: (copia && copia.real) || c.carril.cwd || c.archivo, desde: esperado.desde };
  }
  return null;
}

/**
 * El pase del carril con el veredicto de cada repo (`[{ repo, res }]`): manda el más estricto. Si en uno corre, corre;
 * si no, el que pregunta o espera a la persona; si no, el primero. `salteado` sólo si ninguno corre, pregunta ni espera:
 * es lo único que deja la constancia del salteo sin firma (T-1610).
 */
function veredictoDelCarril(decisiones) {
  const corre = decisiones.find((d) => d.res.run === true);
  const espera = decisiones.find((d) => d.res.decision === 'ask' || d.res.decision === 'wait');
  const manda = corre || espera || decisiones[0];
  return { result: { ...manda.res, repo: manda.repo }, salteado: !corre && !espera };
}

module.exports = { cmdRevisoresDelCarril, veredictoDelCarril, vueltaPendienteEnOtroCarril };
