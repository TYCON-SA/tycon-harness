'use strict';
/**
 * slow-suites-goal.test.js — la meta de las suites lentas, contra su registro (`slow-suites-goal.json` y, una suite por
 * archivo, las bajadas de `slow-suites-goal/`).
 *
 * La suite completa del arnés tiene que tardar menos de 20 min de reloj en la Mac de quien mantiene. Las suites que se
 * bajan para llegar se bajan en su tiempo, no en lo que prueban: los mismos casos, cada uno rojo cuando se rompe lo que
 * mira, y nada escondido (ni a la noche, ni salteado, ni con el tope achicado, ni fuera de la lista). Este guion lee el
 * registro y compara cada suite bajada con su versión del commit de la medición de antes. El antes y el después se miden
 * en un día normal, con la carga que haya y la regla de trabajadores sin variable; si el después no llega a 20 min, el
 * registro dice cuánto falta y trae la excepción escrita del dueño. Las partes de GitHub traen siempre su corrida de antes;
 * la de después sale de la CI del pedido y se anota antes de cerrar la historia.
 *
 *   T18 Lentas_TablaCompletaEnElRegistro — las dos mediciones, las bajadas con su meta, las partes de GitHub
 *   T19 Lentas_MismosCasos               — cada suite bajada tiene todos los casos del commit de antes (puede sumar)
 *   T20 Lentas_RomperDaRojo              — cada bajada dice qué se rompió y qué caso suyo dio rojo
 *   T21 Guia_TrabajadoresLentasYBase     — las dos guías: cuántas a la vez y por qué, las lentas, la base del portón
 *   T22 Lentas_NadaSeEscondio            — ni a la noche, ni salteado, ni tope menor, ni fuera de suites.json
 *   T30 Lentas_MedicionConCarga          — el antes y el después también en un día normal, con su carga
 *   T31 Lentas_UnArchivoPorSuite         — cada suite bajada en su archivo, y dos pedidos con suites distintas no chocan
 *   T32 Lentas_PartidaEnOtroArchivo      — una suite partida declara sus partes; cuentan como de la suite, y sin motivo frena
 *   T33 Lentas_CasoRetirado              — un caso sacado sin declararlo frena; declarado con su historia y su motivo, no
 *
 * 🔴 Falla con: un registro sin medir, un después sobre la meta sin lo que falta o sin la excepción del dueño, una meta
 *    de suite mal calculada, una suite con un caso de menos o renombrado (salvo el que el registro declara en
 *    `casos_renombrados` o en `casos_retirados`, con su historia y su motivo; un retirado va con su nombre entero, estaba
 *    en el commit de antes y ya no está en la suite), un `skip`
 *    nuevo, un peso o un tope menor, o una suite que pasó a correr sólo cuando se la toca. Una suite partida en otro
 *    archivo lo declara en `partida_en`, con su historia y su motivo: los casos, los saltos y los topes de sus partes
 *    cuentan como suyos. Cada parte es un archivo nuevo (no existía en el commit de antes), no se repite, está en
 *    suites.json en la misma sección y con lo mismo que requiere la suite, corre siempre y no es pesada.
 * Una bajada medida después de la medición de antes trae su propio `commit_antes`, el del público donde se midió su antes:
 * sus casos, sus saltos y sus topes se comparan con ese commit, que tiene que ser un ancestro de HEAD.
 * stable-data: no crea commits ni lee el reloj; de git sólo lee el propio clon (`show`, `cat-file -e`, `rev-parse`,
 * `merge-base --is-ancestor` y, para una suite partida, `log --diff-filter=A` del commit que creó cada parte).
 * 0 deps (node:test). Lee git del propio clon; sin el commit de antes (un clon recortado, o el árbol armado del privado,
 * que no trae la historia del público), T19 y T22 lo dicen y no miden.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { sinGitDelPadre } = require(path.join(__dirname, '..', 'lib', 'clean-git-env.js'));

const ROOT = path.resolve(__dirname, '..', '..');
const REGISTRO = path.join(__dirname, 'slow-suites-goal.json');
// las bajadas, un archivo por suite (`<nombre de la suite>.json`, con la lista de sus bajadas): un pedido que baja una
// suite suma o toca sólo el suyo, y dos pedidos con suites distintas no chocan en la cola
const CARPETA = path.join(__dirname, 'slow-suites-goal');
const META_RELOJ_S = 20 * 60;

/** El registro con sus bajadas: las de la carpeta, por nombre de archivo y en el orden de cada uno. */
const registro = () => {
  const r = JSON.parse(fs.readFileSync(REGISTRO, 'utf8'));
  const archivos = fs.existsSync(CARPETA) ? fs.readdirSync(CARPETA).filter((f) => f.endsWith('.json')).sort() : [];
  return { ...r, bajadas: [...(r.bajadas || []), ...archivos.flatMap((f) => JSON.parse(fs.readFileSync(path.join(CARPETA, f), 'utf8')))] };
};
const git = (...a) => spawnSync('git', ['-C', ROOT, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const enCommit = (commit, rel) => {
  const r = git('show', `${commit}:${rel}`);
  return r.status === 0 ? r.stdout : null;
};
/**
 * ¿Está el commit en este clon? Puede faltar en un clon recortado o en una copia sin la historia del público (el árbol
 * que arma el privado con el público encima): ahí la comparación no se mide, y se dice, porque no es un verde.
 */
function commitDisponible(t, commit) {
  if (git('cat-file', '-e', `${commit}^{commit}`).status === 0) return true;
  const recortado = git('rev-parse', '--is-shallow-repository').stdout.trim() === 'true';
  t.skip(`NO MEDIDO: ${recortado ? 'clon recortado' : 'copia sin la historia del público'}, sin el commit de antes (${commit}). No es un verde.`);
  return false;
}
/**
 * El commit contra el que se compara una bajada: el que declara en `commit_antes`, o el de la medición global. Ese commit
 * propio tiene que ser un ancestro de HEAD: uno de otra rama no es el punto de partida de la suite.
 */
function commitAntesDe(r, b) {
  if (b.commit_antes == null) return r.antes.commit;
  assert.match(String(b.commit_antes), /^[0-9a-f]{40}$/, `${b.archivo}: commit_antes es un commit entero`);
  return b.commit_antes;
}
/**
 * Las puntas de la historia de la copia: HEAD y, con una mezcla a medio commitear, lo que se está mezclando (MERGE_HEAD).
 * En esa mezcla los archivos de main ya están en la copia y sus commits todavía no están detrás de HEAD.
 */
const puntas = () => (git('rev-parse', '-q', '--verify', 'MERGE_HEAD').status === 0 ? ['HEAD', 'MERGE_HEAD'] : ['HEAD']);
const esAncestro = (commit) => puntas().some((p) => git('merge-base', '--is-ancestor', commit, p).status === 0);

/** Los casos de una suite: los nombres de `test(`/`it(`/`describe(` en node:test; en bash, sus `T<n>` y lo que nombra `corre`. */
function casos(archivo, texto) {
  const out = new Set();
  if (/\.(?:c|m)?js$/.test(archivo)) {
    for (const m of texto.matchAll(/\b(?:test|it|describe)\s*\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g)) out.add(m[2]);
  } else {
    for (const m of texto.matchAll(/\bT\d+[a-z]?\b/g)) out.add(m[0]);
    for (const m of texto.matchAll(/\bcorre\s+([A-Za-z][\w-]*)/g)) out.add(m[1]);
  }
  return [...out].sort();
}
const saltos = (texto) => (texto.match(/\.(?:skip|todo)\s*\(|\b(?:skip|todo)\s*:\s*(?!false\b)[^,}\s]/g) || []).length;
const topes = (texto) => [...texto.matchAll(/\btimeout\s*[:=]\s*(\d[\d_]*)/g)].map((m) => Number(m[1].replace(/_/g, ''))).sort((a, b) => b - a);

/** Las hojas numéricas de `obj` cuya ruta nombra a `nombre` o es un `factor`/`floor` de un tope, con su ruta. */
function numerosDe(obj, nombre, ruta = [], out = new Map()) {
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) numerosDe(v, nombre, [...ruta, k], out);
  } else if (typeof obj === 'number' && (ruta.includes(nombre) || /^(?:factor|floor)$/.test(ruta[ruta.length - 1]))) {
    out.set(ruta.join('.'), obj);
  }
  return out;
}
const entradaDe = (suites, archivo) => [...(suites.diarias || []), ...(suites.semanales || [])].find((e) => {
  const base = e.raiz === 'agent-skills' ? 'skills' : 'scripts';
  return `${base}/${e.ruta}` === archivo;
});
/**
 * Los archivos de una suite bajada: el suyo y los que declara en `partida_en`, si se partió para alejarla de un tope.
 * Cada parte trae su archivo, su historia y su motivo; sus casos, sus saltos y sus topes cuentan como de la suite.
 */
function archivosDeLaSuite(b) {
  const partes = (b.partida_en || []).map((p) => {
    assert.ok(p && p.archivo && p.historia && String(p.motivo || '').trim(), `${b.archivo}: una parte sin su archivo, su historia o su motivo`);
    assert.notEqual(p.archivo, b.archivo, `${b.archivo}: una parte que es la misma suite`);
    return p.archivo;
  });
  assert.equal(new Set(partes).size, partes.length, `${b.archivo}: una parte declarada dos veces`);
  return [b.archivo, ...partes];
}
/**
 * Los casos de antes que hoy no están y el registro no explica. `b` es la bajada; `antes` y `hoy`, los nombres de los casos.
 * Uno renombrado a propósito cuenta con su nombre nuevo, y uno retirado no se pide: los dos, sólo si el registro los
 * declara con su historia y su motivo. Un retirado se compara por su nombre entero: el que no estaba antes, o el que
 * todavía está, frena.
 */
function casosPerdidos(b, antes, hoy) {
  const renombrados = new Map((b.casos_renombrados || []).map((r) => {
    assert.ok(r.antes && r.ahora && r.historia && String(r.motivo || '').trim(), `${b.archivo}: un renombrado sin su historia o su motivo`);
    return [r.antes, r.ahora];
  }));
  const retirados = new Set((b.casos_retirados || []).map((r) => {
    assert.ok(r && r.caso && String(r.historia || '').trim() && String(r.motivo || '').trim(), `${b.archivo}: un retirado sin su nombre, su historia o su motivo`);
    assert.ok(antes.includes(r.caso), `${b.archivo}: el retirado «${r.caso}» no estaba en el commit de antes: va el nombre entero de un caso`);
    assert.ok(!hoy.has(r.caso), `${b.archivo}: el retirado «${r.caso}» todavía está en la suite`);
    assert.ok(!renombrados.has(r.caso), `${b.archivo}: «${r.caso}» está declarado como renombrado y como retirado`);
    return r.caso;
  }));
  return antes.filter((c) => !retirados.has(c)).map((c) => renombrados.get(c) || c).filter((c) => !hoy.has(c));
}
/**
 * Los casos que la suite le pasó a la parte en el commit que creó la parte: los que la suite tenía justo antes, ya no
 * tiene y la parte trae. Vacío si la parte no nació de la suite (o no se encuentra el commit que la creó).
 */
function movidosAlCrearla(suite, parte) {
  const creada = git('log', '--diff-filter=A', '--format=%H', ...puntas(), '--', parte).stdout.trim().split('\n').filter(Boolean).pop();
  if (!creada) return [];
  const antes = enCommit(`${creada}^`, suite);
  const despues = enCommit(creada, suite);
  const enLaParte = enCommit(creada, parte);
  if (antes === null || despues === null || enLaParte === null) return [];
  const quedan = new Set(casos(suite, despues));
  const recibe = new Set(casos(parte, enLaParte));
  return casos(suite, antes).filter((c) => !quedan.has(c) && recibe.has(c));
}
/**
 * Lo que está mal en una parte declarada de una suite bajada, en palabras; vacío si nada. Una parte es un archivo que no
 * existía en el commit de antes y nació de la suite (al crearla se llevó casos de ella), y corre como la suite: en
 * suites.json, en la misma sección, con lo mismo que requiere, siempre y fuera de las pesadas. Una suite que ya
 * existía, o una que nació aparte, aportaría sus casos y sus topes como si fueran de la suite.
 */
function problemasDeLaParte({ b, parte, suitesAhora, pesadasAntes, pesadasAhora, existiaAntes, movidos }) {
  const out = [];
  if (existiaAntes) out.push('ya existía en el commit de antes: una parte es un archivo nuevo');
  if (!movidos.length) out.push(`no nació de ${b.archivo}: al crearla no se llevó ninguno de sus casos`);
  const e = entradaDe(suitesAhora, parte);
  if (!e) return [...out, 'no está en suites.json'];
  if (comoCorre(suitesAhora, parte) !== comoCorre(suitesAhora, b.archivo)) out.push('no corre como la suite (sección, requiere o dónde se mide)');
  if (e.gate_only_when_touching) out.push('corre sólo cuando se la toca');
  const n = path.basename(parte);
  if (pesadasAhora.split(n).length > pesadasAntes.split(n).length) out.push('entró a heavy-suites.json');
  return out;
}
/** La sección de suites.json donde está la entrada de `archivo` (`diarias` o `semanales`), o null. */
const seccionDe = (suites, archivo) => ['diarias', 'semanales'].find((s) => (suites[s] || []).some((e) => e === entradaDe({ [s]: suites[s] }, archivo)));
/** Cómo corre una entrada: su sección, lo que requiere y si se mide en otro lado. Una parte corre igual que su suite. */
const comoCorre = (suites, archivo) => {
  const e = entradaDe(suites, archivo) || {};
  return JSON.stringify({ seccion: seccionDe(suites, archivo), requiere: e.requiere || [], measured_elsewhere: e.measured_elsewhere || null });
};
const textoDeLaSuite = (b, leer) => archivosDeLaSuite(b).map(leer).join('\n');

test('T18 Lentas_TablaCompletaEnElRegistro — las dos mediciones, las bajadas con su meta y las partes de GitHub', () => {
  const r = registro();
  for (const k of ['antes', 'despues']) {
    const m = r[k];
    assert.ok(m && typeof m === 'object', `falta la medición «${k}»: el registro no está medido`);
    assert.match(String(m.commit), /^[0-9a-f]{40}$/, `${k}: el commit del público donde corrió`);
    assert.ok(m.fecha, `${k}: la fecha`);
    assert.ok(typeof m.carga === 'number', `${k}: la carga al arrancar`);
    assert.ok(Number.isInteger(m.trabajadores) && m.trabajadores > 0, `${k}: cuántas a la vez`);
    for (const c of ['suites', 'reloj_s', 'suma_s']) assert.ok(Number(m[c]) > 0, `${k}: ${c}`);
  }
  assert.notEqual(r.despues.commit, r.antes.commit, 'el después corre en otro commit que el antes');
  if (r.despues.reloj_s >= META_RELOJ_S) {
    assert.equal(r.despues.falta_s, r.despues.reloj_s - META_RELOJ_S + 1,
      `la suite completa tarda ${r.despues.reloj_s} s: falta_s dice cuánto falta para menos de ${META_RELOJ_S}`);
    assert.match(String(r.despues.excepcion || ''), /dueñ/, 'el después no llega a la meta y no tiene la excepción del dueño');
  }
  assert.ok(r.bajadas.length > 0, 'ninguna suite bajada');
  for (const b of r.bajadas) {
    assert.ok(b.archivo && b.cambio, `una bajada sin archivo o sin lo que se cambió: ${JSON.stringify(b)}`);
    assert.equal(b.meta_s, Math.max(Math.ceil(b.antes_s / 2), 60), `${b.archivo}: la meta es la mitad de ${b.antes_s} s o 60 s`);
    assert.ok(b.despues_s <= b.meta_s || /dueñ/.test(String(b.excepcion || '')),
      `${b.archivo}: tarda ${b.despues_s} s, la meta es ${b.meta_s} s y no tiene la excepción del dueño`);
  }
  assert.ok(r.github.length > 0, 'faltan las partes de GitHub');
  for (const g of r.github) {
    assert.ok(g.parte && g.corrida_antes, `una parte sin su nombre o su corrida de antes: ${JSON.stringify(g)}`);
    assert.ok(Number(g.antes_s) > 0, `${g.parte}: los segundos de antes`);
    if (g.despues_s != null || g.corrida_despues != null) {
      assert.ok(Number(g.despues_s) > 0 && g.corrida_despues, `${g.parte}: los segundos de después con su corrida`);
    }
  }
});

test('T19 Lentas_MismosCasos — cada suite bajada tiene todos los casos del commit de antes (puede sumar)', (t) => {
  const r = registro();
  assert.ok(r.antes && r.bajadas.length > 0, 'el registro no está medido');
  const bases = r.bajadas.map((b) => commitAntesDe(r, b));
  for (const c of new Set([r.antes.commit, ...bases])) if (!commitDisponible(t, c)) return;
  for (const [i, b] of r.bajadas.entries()) {
    if (bases[i] !== r.antes.commit) assert.ok(esAncestro(bases[i]), `${b.archivo}: su commit_antes no es un ancestro de HEAD`);
    const antes = enCommit(bases[i], b.archivo);
    assert.ok(antes !== null, `${b.archivo} no existía en el commit de antes`);
    assert.ok(casos(b.archivo, antes).length > 0, `${b.archivo}: no encontré sus casos`);
    // un caso de menos o renombrado sin declararlo frena; uno nuevo no: la suite puede crecer después de bajada. Los de
    // sus partes declaradas cuentan como suyos
    const hoy = new Set(archivosDeLaSuite(b).flatMap((a) => casos(a, fs.readFileSync(path.join(ROOT, a), 'utf8'))));
    assert.deepEqual(casosPerdidos(b, casos(b.archivo, antes), hoy), [], `${b.archivo}: le faltan casos que tenía, o cambiaron de nombre`);
  }
});

test('T33 Lentas_CasoRetirado — un caso sacado sin declararlo frena; declarado con su historia y su motivo, no', () => {
  const antes = ['T1 uno', 'T2 dos', 'T3 tres'];
  const hoy = new Set(['T1 uno', 'T3 tres']);
  const con = (retirados, mas = {}) => ({ archivo: 'x.test.js', casos_retirados: retirados, ...mas });
  const dos = { caso: 'T2 dos', historia: '1.1', motivo: 'lo que probaba ya no existe' };
  assert.deepEqual(casosPerdidos({ archivo: 'x.test.js' }, antes, hoy), ['T2 dos'], 'sin declararlo, el caso falta');
  assert.deepEqual(casosPerdidos(con([dos]), antes, hoy), [], 'declarado con su historia y su motivo, no falta');
  assert.deepEqual(casosPerdidos(con([dos]), antes, new Set(['T1 uno'])), ['T3 tres'], 'el retirado no tapa a otro que falta');
  assert.throws(() => casosPerdidos(con([{ ...dos, motivo: ' ' }]), antes, hoy), /sin su nombre, su historia o su motivo/);
  assert.throws(() => casosPerdidos(con([{ ...dos, historia: '' }]), antes, hoy), /sin su nombre, su historia o su motivo/);
  assert.throws(() => casosPerdidos(con([{ ...dos, caso: 'T1 uno' }]), antes, hoy), /todavía está en la suite/);
  for (const caso of ['T9 nunca estuvo', 'T2', 'T2*', '*', '.*']) {
    assert.throws(() => casosPerdidos(con([{ ...dos, caso }]), antes, hoy), /no estaba en el commit de antes/, `«${caso}» no es el nombre entero de un caso`);
  }
  assert.throws(() => casosPerdidos(con([dos], { casos_renombrados: [{ antes: 'T2 dos', ahora: 'T3 tres', historia: '1.1', motivo: 'x' }] }), antes, hoy), /renombrado y como retirado/);
});

test('T20 Lentas_RomperDaRojo — cada bajada dice qué se rompió y qué caso suyo dio rojo', () => {
  const r = registro();
  assert.ok(r.bajadas.length > 0, 'el registro no está medido');
  for (const b of r.bajadas) {
    assert.ok(String(b.rompi || '').trim(), `${b.archivo}: falta qué se rompió a propósito`);
    const lista = casos(b.archivo, fs.readFileSync(path.join(ROOT, b.archivo), 'utf8'));
    assert.ok(lista.some((c) => String(b.caso_rojo || '').includes(c)), `${b.archivo}: «${b.caso_rojo}» no es uno de sus casos`);
  }
});

test('T21 Guia_TrabajadoresLentasYBase — las dos guías dicen cuántas a la vez y por qué, cómo ver las lentas y la base del portón', () => {
  for (const g of ['guides/test-execution-discipline.md', 'guides/harness-pieces.md']) {
    const texto = g === 'guides/harness-pieces.md' ? require('./lib/pieces-guide.js').piecesText(ROOT) : fs.readFileSync(path.join(ROOT, g), 'utf8');
    assert.match(texto, /núcleos menos dos/, `${g}: cuántas suites corren a la vez`);
    assert.match(texto, /dos núcleos (?:quedan )?para la persona/i, `${g}: por qué no más`);
    assert.match(texto, /suite-times\.js slow/, `${g}: cómo se listan las lentas`);
    assert.match(texto, /bifurcación con main/, `${g}: un portón a mano acota desde la bifurcación con main`);
  }
});

test('T30 Lentas_MedicionConCarga — el antes y el después también en un día normal, con su carga y sus trabajadores', () => {
  const r = registro();
  for (const k of ['antes_con_carga', 'despues_con_carga']) {
    const m = r[k];
    assert.ok(m && typeof m === 'object', `falta la medición «${k}»`);
    assert.match(String(m.commit), /^[0-9a-f]{40}$/, `${k}: el commit`);
    assert.ok(m.fecha, `${k}: la fecha`);
    assert.ok(typeof m.carga === 'number', `${k}: la carga al arrancar`);
    assert.ok(Number.isInteger(m.trabajadores) && m.trabajadores > 0, `${k}: cuántas a la vez`);
    for (const c of ['suites', 'reloj_s', 'suma_s']) assert.ok(Number(m[c]) > 0, `${k}: ${c}`);
  }
  assert.equal(r.antes_con_carga.commit, r.antes.commit, 'el antes con carga corre en el commit del antes');
  assert.equal(r.despues_con_carga.commit, r.despues.commit, 'y el después en el del después');
});

// 🔴 Falla con: las bajadas en una sola lista del registro, donde cada pedido que baja una suite suma su renglón al final
//    del mismo lugar y choca con todos los demás en la cola; o un archivo de la carpeta que no lleva el nombre de su suite.
test('T31 Lentas_UnArchivoPorSuite — cada suite bajada en su archivo, y dos pedidos con suites distintas no chocan', () => {
  assert.ok(!('bajadas' in JSON.parse(fs.readFileSync(REGISTRO, 'utf8'))), 'las bajadas viven en la carpeta, una suite por archivo, no en la lista del registro');
  // la carpeta sólo trae los archivos de las suites: un `.json.bak`, otra extensión o una subcarpeta no se leería y
  // dejaría una bajada sin validar
  const entradas = fs.readdirSync(CARPETA, { withFileTypes: true });
  assert.deepEqual(entradas.filter((e) => !e.isFile() || !e.name.endsWith('.json')).map((e) => e.name), [], `${path.relative(ROOT, CARPETA)}: sólo archivos <suite>.json`);
  const archivos = entradas.map((e) => e.name);
  assert.ok(archivos.length > 0, `la carpeta ${path.relative(ROOT, CARPETA)} no tiene bajadas`);
  for (const f of archivos) {
    const lista = JSON.parse(fs.readFileSync(path.join(CARPETA, f), 'utf8'));
    assert.ok(Array.isArray(lista) && lista.length > 0, `${f}: una lista con las bajadas de su suite`);
    for (const b of lista) assert.equal(`${path.basename(String(b.archivo))}.json`, f, `${f}: trae una bajada de ${b.archivo}, que va en su propio archivo`);
    // una suite por archivo: dos suites con el mismo nombre en carpetas distintas compartirían archivo y volverían a chocar
    assert.equal(new Set(lista.map((b) => b.archivo)).size, 1, `${f}: dos suites distintas con el mismo nombre; renombrá una`);
  }
  // dos pedidos que bajan suites distintas, sobre el registro de hoy: cada uno suma su archivo y git los junta sin choque.
  // El git del laboratorio va sin las variables de git del proceso que lo lanza: desde un gancho, en un worktree, harían
  // que escriba en el repo de verdad.
  const d = fs.mkdtempSync(path.join(require('os').tmpdir(), 'lentas-choque-'));
  const env = sinGitDelPadre();
  const g = (...a) => {
    const r = spawnSync('git', ['-C', d, '-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', env });
    assert.equal(r.status, 0, `git ${a.join(' ')} en el laboratorio:\n${r.stdout}${r.stderr}`);
    return r;
  };
  try {
    g('init', '-q', '-b', 'main');
    fs.copyFileSync(REGISTRO, path.join(d, 'slow-suites-goal.json'));
    fs.cpSync(CARPETA, path.join(d, 'slow-suites-goal'), { recursive: true });
    g('add', '-A'); g('commit', '-q', '-m', 'base');
    const sumar = (rama, archivo) => {
      g('checkout', '-q', '-b', rama, 'main');
      const f = path.join(d, 'slow-suites-goal', `${path.basename(archivo)}.json`);
      assert.ok(!fs.existsSync(f), `${path.basename(f)} ya existe en el registro: el laboratorio necesita una suite nueva`);
      fs.writeFileSync(f, `${JSON.stringify([{ archivo, antes_s: 200, meta_s: 100, despues_s: 90 }], null, 2)}\n`);
      g('add', '-A'); g('commit', '-q', '-m', rama);
    };
    sumar('a', 'scripts/tests/una-lenta.test.js');
    sumar('b', 'scripts/tests/otra-lenta.test.sh');
    g('checkout', '-q', 'a');
    g('merge', '-q', '--no-edit', 'b');
    assert.equal(fs.readdirSync(path.join(d, 'slow-suites-goal')).length, archivos.length + 2, 'la mezcla trae las dos suites nuevas');
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

test('T22 Lentas_NadaSeEscondio — ni a la noche, ni salteado, ni tope menor, ni fuera de suites.json', (t) => {
  const r = registro();
  assert.ok(r.antes && r.bajadas.length > 0, 'el registro no está medido');
  const bases = r.bajadas.map((b) => commitAntesDe(r, b));
  for (const c of new Set([r.antes.commit, ...bases])) if (!commitDisponible(t, c)) return;
  const leer = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const suitesAhora = JSON.parse(leer('scripts/tests/suites.json'));
  const pesadasAhora = leer('scripts/ci/heavy-suites.json');
  const pesosAhora = JSON.parse(leer('scripts/ci/suites-weights.json'));
  const topePortables = (s) => Number((/TYCON_PORTABLE_CAP_MS \|\| (\d+)/.exec(s) || [])[1]);
  assert.ok(topePortables(leer('scripts/tests/portable-suites.test.sh')) >= topePortables(enCommit(r.antes.commit, 'scripts/tests/portable-suites.test.sh')),
    'el tope de las portables bajó');
  for (const [i, b] of r.bajadas.entries()) {
    const base = bases[i];
    if (base !== r.antes.commit) assert.ok(esAncestro(base), `${b.archivo}: su commit_antes no es un ancestro de HEAD`);
    const suitesAntes = JSON.parse(enCommit(base, 'scripts/tests/suites.json'));
    const pesadasAntes = enCommit(base, 'scripts/ci/heavy-suites.json') || '';
    const pesosAntes = JSON.parse(enCommit(base, 'scripts/ci/suites-weights.json'));
    const nombre = path.basename(b.archivo);
    const ahora = entradaDe(suitesAhora, b.archivo);
    const antes = entradaDe(suitesAntes, b.archivo);
    assert.ok(ahora, `${b.archivo} salió de suites.json`);
    if (antes && !antes.gate_only_when_touching) assert.ok(!ahora.gate_only_when_touching, `${b.archivo}: pasó a correr sólo cuando se la toca`);
    const veces = (texto) => texto.split(nombre).length - 1;
    assert.ok(veces(pesadasAhora) <= veces(pesadasAntes), `${b.archivo}: entró a heavy-suites.json`);
    const pa = numerosDe(pesosAntes, nombre);
    const pn = numerosDe(pesosAhora, nombre);
    for (const [k, v] of pa) assert.ok(pn.has(k) && pn.get(k) >= v, `${b.archivo}: suites-weights.json ${k} bajó de ${v} a ${pn.get(k)}`);
    // cada parte declarada salió de la suite y corre como ella (problemasDeLaParte dice qué se mira)
    for (const parte of archivosDeLaSuite(b).slice(1)) {
      assert.deepEqual(problemasDeLaParte({ b, parte, suitesAhora, pesadasAntes, pesadasAhora,
        existiaAntes: enCommit(base, parte) !== null, movidos: movidosAlCrearla(b.archivo, parte) }), [], `${parte} (parte de ${b.archivo})`);
    }
    // los saltos y los topes de las partes cuentan como de la suite
    const codigoAntes = enCommit(base, b.archivo);
    const codigoAhora = textoDeLaSuite(b, leer);
    assert.ok(saltos(codigoAhora) <= saltos(codigoAntes), `${b.archivo}: un caso salteado o pendiente nuevo`);
    const ta = topes(codigoAntes);
    const tn = topes(codigoAhora);
    assert.ok(tn.length >= ta.length && ta.every((v, i) => tn[i] >= v), `${b.archivo}: un tope menor (${ta} → ${tn})`);
  }
});

// T32 Lentas_PartidaEnOtroArchivo
// 🔴 Falla con: contar como faltantes los casos que una suite movió a otro archivo al partirse (T-608: unit.test.js se
//    partió para alejarla del tope del freno de guiones), o aceptar una parte sin su historia y su motivo, que sería
//    la forma de sacar casos de una suite bajada sin decirlo.
test('T32 Lentas_PartidaEnOtroArchivo — una suite partida declara sus partes; cuentan como de la suite, y sin motivo frena', () => {
  const b = { archivo: 'a/suite.test.js', partida_en: [{ archivo: 'a/suite-2.test.js', historia: 'T-608', motivo: 'lejos del tope' }] };
  assert.deepEqual(archivosDeLaSuite(b), ['a/suite.test.js', 'a/suite-2.test.js']);
  const textos = { 'a/suite.test.js': "test('uno', () => {});", 'a/suite-2.test.js': "test('dos', () => {}, { timeout: 5 });" };
  const texto = textoDeLaSuite(b, (a) => textos[a]);
  assert.deepEqual(casos('a/suite.test.js', texto), ['dos', 'uno'], 'los casos de la parte cuentan como de la suite');
  assert.deepEqual(topes(texto), [5], 'y sus topes también');
  assert.deepEqual(archivosDeLaSuite({ archivo: 'a/s.test.js' }), ['a/s.test.js'], 'sin partes, la suite es su archivo');
  for (const mala of [{ archivo: 'a/x.test.js', historia: 'T-608' }, { archivo: 'a/x.test.js', motivo: 'x' }, { historia: 'T-608', motivo: 'x' }]) {
    assert.throws(() => archivosDeLaSuite({ archivo: 'a/s.test.js', partida_en: [mala] }), /sin su archivo, su historia o su motivo/, JSON.stringify(mala));
  }
  assert.throws(() => archivosDeLaSuite({ archivo: 'a/s.test.js', partida_en: [{ archivo: 'a/s.test.js', historia: 'T', motivo: 'm' }] }), /la misma suite/);
  const parte = { archivo: 'a/p.test.js', historia: 'T', motivo: 'm' };
  assert.throws(() => archivosDeLaSuite({ archivo: 'a/s.test.js', partida_en: [parte, parte] }), /declarada dos veces/);
  // una parte corre como su suite: otra sección, otro `requiere` o medida en otro lado no es la misma suite
  const suites = (p) => ({ diarias: [{ raiz: 'arnes', ruta: 'tests/s.test.js', requiere: ['agent-skills'] }, ...(p.diarias || [])], semanales: p.semanales || [] });
  const igual = { raiz: 'arnes', ruta: 'tests/p.test.js', requiere: ['agent-skills'] };
  assert.equal(comoCorre(suites({ diarias: [igual] }), 'scripts/tests/p.test.js'), comoCorre(suites({}), 'scripts/tests/s.test.js'));
  for (const [que, p] of [['otra sección', { semanales: [igual] }], ['otro requiere', { diarias: [{ ...igual, requiere: ['agent-skills', 'ado'] }] }],
    ['medida en otro lado', { diarias: [{ ...igual, measured_elsewhere: 'x' }] }]]) {
    assert.notEqual(comoCorre(suites(p), 'scripts/tests/p.test.js'), comoCorre(suites(p), 'scripts/tests/s.test.js'), que);
  }
  // lo que T22 mira de cada parte: cada problema, solo, da su motivo
  const sAhora = suites({ diarias: [igual] });
  const bien = { b: { archivo: 'scripts/tests/s.test.js' }, parte: 'scripts/tests/p.test.js', suitesAhora: sAhora, pesadasAntes: '', pesadasAhora: '', existiaAntes: false, movidos: ['uno'] };
  assert.deepEqual(problemasDeLaParte(bien), [], 'una parte nueva, nacida de la suite y que corre como ella');
  for (const [que, cambio, motivo] of [
    ['ya existía', { existiaAntes: true }, /ya existía/],
    ['nació aparte', { movidos: [] }, /no nació de/],
    ['fuera de suites.json', { suitesAhora: suites({}) }, /no está en suites\.json/],
    ['otra sección', { suitesAhora: suites({ semanales: [igual] }) }, /no corre como la suite/],
    ['sólo cuando se la toca', { suitesAhora: suites({ diarias: [{ ...igual, gate_only_when_touching: true }] }) }, /sólo cuando se la toca/],
    ['pesada', { pesadasAhora: '["p.test.js"]' }, /heavy-suites/],
  ]) assert.match(problemasDeLaParte({ ...bien, ...cambio }).join(' · '), motivo, que);
  // la suite partida de verdad declara su parte, que nació de ella; una suite que nació aparte no se llevó nada
  // (que todos sus casos siguen entre los dos archivos lo mide T19)
  const unit = registro().bajadas.find((x) => x.archivo.endsWith('/unit.test.js'));
  assert.ok(unit && archivosDeLaSuite(unit).length === 2, 'unit.test.js declara su parte');
  assert.ok(movidosAlCrearla(unit.archivo, archivosDeLaSuite(unit)[1]).length > 100, 'la parte se llevó los casos de la segunda mitad');
  assert.deepEqual(movidosAlCrearla(unit.archivo, 'scripts/tests/slow-suites-goal.test.js'), [], 'una suite que nació aparte no se llevó ninguno');
});
