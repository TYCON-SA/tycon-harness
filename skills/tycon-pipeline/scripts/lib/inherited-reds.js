#!/usr/bin/env node
'use strict';
/**
 * inherited-reds.js — lo que la puerta encontró rojo y ya estaba rojo antes del cambio avisa, no frena.
 *
 * Dos jueces, en este orden:
 *
 * 1. LA FOTO NOCTURNA. La validación de cada pedido juzga contra la última foto nocturna (scripts/ci/pr-verdict.js): un
 *    rojo que ya estaba en la foto avisa, y sólo frena lo nuevo. La puerta pasa su resumen por ese mismo juez, con la
 *    foto que viaja en el árbol que mide (scripts/controls-bench/ultimo-suites.json): la regla es una sola. Se compara
 *    por caso cuando la foto y el resumen traen los casos de la suite (`casos` de la foto, `fallas[].casos` del
 *    resumen): un caso nuevo dentro de una suite que ya estaba roja la deja roja. Sin los casos de algún lado (una foto
 *    anterior a ese campo, una lista en su tope), por suite, y se dice. La foto vale tal como llegó en el árbol (sin
 *    cambios sin commitear) y si es de esa mañana (36 horas).
 *
 * 2. LA BASE, EN EL MOMENTO. Lo que la foto no perdonó —o todo, si no hay foto o no sirve— se corre
 *    solo sobre la base, sin el cambio: la bifurcación de HEAD con `origin/main`, armada como un árbol aparte
 *    (`git worktree add --detach`) una vez por corrida y borrada al terminar. Cada suite corre con el mismo corredor de
 *    la puerta (run-suites-json.js --suite) dentro de scripts/ci/run-capped.js, que la corta entera al llegar al tope.
 *    El veredicto sale de la marca del tope y de la salida, nada más: la marca → «no medido: pasó el tope»; salida 0 →
 *    no heredada; salida 1 con la suite en las fallas del resumen de la base → heredada, salvo que los casos de ahora
 *    traigan uno que la base no tiene (con las dos listas completas): ése la deja no heredada; cualquier otra cosa → «no
 *    medido». Nadie la declara a mano: lo decide la medición. Una sola corrida alcanza: una suite de azar que da rojo en
 *    la base queda heredada acá, y la validación del pedido la sigue juzgando contra la foto.
 *    En el árbol armado del privado (`--assembled`, con `--private <raíz> --public <raíz>`) la base es el árbol armado de
 *    los dos `origin/main` (lib/private-tree.js buildAtMain), con el reloj de ahora: un caso que la foto no conoce se
 *    perdona sólo si también falla ahí. Sin las dos raíces, sin `origin/main` en alguno o sin poder armarlo, «no medido».
 *    No se mide (cada roja dice «no medido» y su motivo): sin `origin/main`; con el árbol igual a la base y sin cambios;
 *    en el árbol armado sin las dos raíces; en una carpeta que no es git; la suite que no está
 *    en la base; una ausente (no existe en el cambio); las que pasan del tope de suites. En la base la suite corre sin
 *    TYCON_SKILLS_DIR: las skills son las de la base, no las del cambio. Si el árbol que se mide es una subcarpeta del
 *    repo, en la base se mide la misma subcarpeta. Límite conocido: el árbol de la base trae sólo lo commiteado (sin lo
 *    que git ignora, como `node_modules`); una suite que necesita eso da rojo en la base por el entorno y queda
 *    heredada. Las suites del arnés no lo necesitan.
 *    Verde en la base no alcanza para cobrarle el rojo al cambio: la base se midió sola y la rama, en la corrida completa
 *    (con otras suites antes y la máquina cargada). Por eso, si la base da verde, la misma suite se corre sola también en
 *    la rama, con el mismo corredor, tope y medidor. Verde ahí → «no-reproduce»: el rojo sale sólo en la corrida completa
 *    (orden, carga u otra suite de la corrida); no se le cobra al cambio, pero no es heredada: queda en las heredadas con
 *    `measured_on: branch-alone` y el portón lo dice aparte. Roja sola en la rama → no heredada, frena. No se corre la rama
 *    sola cuando la corrida ya era una sola suite (`--suite`: ya se midió sola) ni en el árbol armado del privado.
 *    Topes: TYCON_INHERITED_BASE_MAX suites por corrida (3; 0 apaga esta parte y deja todo como antes) y
 *    TYCON_INHERITED_BASE_TIMEOUT_S segundos por suite (600).
 *
 * 3. LA PUNTA DE MAIN (lib/main-check.js). Lo que la foto y la base no perdonaron se mide sobre la última versión de
 *    `origin/main`, en una copia de main que se reusa, con el resultado de main guardado entre sesiones. Corre sólo cuando
 *    quien llama lo pide (`TYCON_MAIN_CHECK=1`, que pone el portón): corrido a mano se juzga como antes. Lo que main también
 *    tiene roto, con los mismos casos, es de main: sigue rojo en el resumen (`fallas`, el informe y lo guardado lo ven rojo)
 *    y queda nombrado en `main_fails`; si no queda otra cosa roja, la corrida espera a main (`waiting_on_main`, salida 78).
 *    Un «no sé» (sin origin, la copia no se pudo armar, el tope, la suite no está en main, el árbol armado del privado) deja
 *    el rojo como de la historia. Topes: TYCON_MAIN_CHECK_MAX suites que se corren en main (3; lo ya guardado no cuenta;
 *    0 apaga el juez) y TYCON_MAIN_CHECK_TIMEOUT_S segundos por suite (600).
 *
 * Lo heredado sale de `fallas` y de `ausentes` del resumen de run-suites-json.js y pasa a `inherited.suites`, cada una
 * con `measured_on` (`snapshot`, `base` o `branch-alone`). La cabecera `inherited` lleva la fecha de la foto (null sin foto
 * que perdonara) y, si alguna salió roja en la base, `base: {sha, at}`. Lo medido en la base queda en `base_check`, con el
 * veredicto y el motivo de cada suite. El informe y la lista de «repetir primero» ven sólo lo nuevo.
 *
 * Con suites sin medir en la corrida no se perdona nada: no decidir no es verde.
 *
 * CLI: node inherited-reds.js apply <árbol> <resumen suites.json> [--assembled [--private <raíz> --public <raíz>]]
 *   0 todo lo rojo ya estaba rojo · 1 queda algún rojo nuevo (o sin medir) · 2 no se pudo decidir · 10 no aplica (sin
 *   foto y con la medición en la base apagada) · 78 todo lo que queda rojo está roto igual en la punta de main: la
 *   corrida espera a main (sólo con TYCON_MAIN_CHECK=1)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { mergeBaseWithOpenMerge } = require('./open-merge-base.js');

const SNAPSHOT = path.join('scripts', 'controls-bench', 'ultimo-suites.json');
const JUDGE = path.join('scripts', 'ci', 'pr-verdict.js');
// El nocturno corre de madrugada: 36 horas cubren el día entero de esa foto y no el siguiente.
const MAX_AGE_MS = 36 * 3600 * 1000;
const RUNNER = path.join(__dirname, 'run-suites-json.js');
// El corte por tope es el del repo de este guion: los árboles que se miden no siempre lo traen.
const RUN_CAPPED = path.resolve(__dirname, '..', '..', '..', '..', 'scripts', 'ci', 'run-capped.js');

const nombre = (ruta) => path.basename(String(ruta));
const rutaDe = (f) => (f && f.entrada && typeof f.entrada.ruta === 'string' ? f.entrada.ruta : null);

/** Un tope leído de la variable `clave` (su valor en `v`); uno que no es un entero ≥ 0 vale el de por defecto y se dice. */
function enteroDe(v, clave, porDefecto, avisos) {
  if (v === undefined || v === '') return porDefecto;
  const n = Number(v);
  if (Number.isInteger(n) && n >= 0) return n;
  avisos.push(`${clave}=${v} no es un entero ≥ 0: uso ${porDefecto}`);
  return porDefecto;
}
function entero(clave, porDefecto, avisos) {
  return enteroDe(process.env[clave], clave, porDefecto, avisos);
}

/** Lo que el juez imprime con `--json`: el objeto va primero, y después sus avisos. */
function salidaDelJuez(texto) {
  const fin = texto.indexOf('\n}\n');
  if (!texto.startsWith('{') || fin < 0) throw new Error('el juez no imprimió su resultado');
  return JSON.parse(texto.slice(0, fin + 2));
}

// Cuántos casos trae failedCases de run-suites-json.js (su MAX_CASES): con la lista llena, faltan casos y la suite se
// juzga entera. Una prueba ata los dos números (inherited-reds.test.js, Inherited_NoCaseNames_BySuiteAsToday).
const TOPE_DE_CASOS = 40;
// El nombre de caso de la validación de los pedidos, del repo de este guion (como el corte por tope): sin él, por suite,
// y el motivo lo dice.
const RAIZ_DEL_REPO = path.resolve(__dirname, '..', '..', '..', '..');
const juezDelRepo = () => { try { return require(path.join(RAIZ_DEL_REPO, 'scripts', 'ci', 'pr-verdict.js')); } catch (_) { return null; } };
// La foto guarda sus casos saneados (suites-report.js, con `sanear` de tokens-digest.js): los del portón pasan por el mismo
// saneado, para que un caso con una ruta de la máquina se llame igual en los dos lados. Sin él, tal cual.
const saneado = (() => {
  try { return require(path.join(RAIZ_DEL_REPO, 'scripts', 'metrics', 'tokens-digest.js')).sanear; } catch (_) { return (s) => s; }
})();

/** Los casos del portón por nombre de suite, y los que llegaron al tope (incompletos). */
function casosDelPorton(fallas) {
  const casos = {};
  const incompletos = [];
  for (const f of fallas) {
    if (!f || !Array.isArray(f.casos) || !f.casos.length) continue;
    casos[nombre(f.ruta)] = f.casos.map((c) => saneado(String(c)));
    if (f.casos.length >= TOPE_DE_CASOS) incompletos.push(nombre(f.ruta));
  }
  return { casos, incompletos };
}

/**
 * El juez de la foto: `{ ok: true, snap, viejos, porCaso, avisos }` con los nombres que la foto ya traía rojos (y, por
 * suite, los casos nuevos y los heredados), o `{ ok: false, line }`.
 */
function porLaFoto(tree, rojos, fallas = []) {
  const judge = path.join(tree, JUDGE);
  const snapshot = path.join(tree, SNAPSHOT);
  const tocada = spawnSync('git', ['-C', tree, 'status', '--porcelain', '--', SNAPSHOT], { windowsHide: true, encoding: 'utf8' });
  if (tocada.status !== 0) return { ok: false, line: 'no pude ver si la foto nocturna tiene cambios en el árbol: no se perdona nada' };
  if (tocada.stdout.trim()) return { ok: false, line: 'la foto nocturna tiene cambios sin commitear en el árbol: no se perdona nada' };
  let snap;
  try { snap = JSON.parse(fs.readFileSync(snapshot, 'utf8')); } catch (e) {
    return { ok: false, line: `la foto nocturna no se deja leer (${e.message}): no se perdona nada` };
  }
  const edad = Date.now() - Date.parse(snap && snap.ts);
  if (!(edad <= MAX_AGE_MS)) {
    return { ok: false, line: `la foto nocturna es de ${(snap && snap.ts) || 'fecha ilegible'}, no de esta mañana: no se perdona nada` };
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'heredados-'));
  try {
    const actual = path.join(dir, 'suites.json');
    const { casos, incompletos } = casosDelPorton(fallas);
    fs.writeFileSync(actual, JSON.stringify({ kind: 'bash-tests', ts: new Date().toISOString(), failures: rojos, casos, casos_incompletos: incompletos }));
    const r = spawnSync(process.execPath, [judge, '--tcg', tree, '--suites-actual', actual, '--suites-snapshot', snapshot, '--json'],
      { windowsHide: true, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    if (r.status !== 0 && r.status !== 1) {
      const ultima = String(r.stdout || r.stderr || '').trim().split('\n').pop();
      return { ok: false, line: `el juez de los pedidos no pudo decidir (${ultima || `salió ${r.status}`}): no se perdona nada` };
    }
    const juez = salidaDelJuez(r.stdout);
    const viejos = new Set(juez.viejos.map((t) => t.replace(/^suite /, '').replace(/ \(.*\)$/, '')));
    // un juez anterior a la comparación por caso no trae `porCaso`: todo queda por suite, como antes, y se dice
    const avisos = (juez.avisos || []).filter((a) => /se juzgó por suite/.test(a));
    if (!juez.porCaso) avisos.push('suites: se juzgó por suite — el juez de los pedidos del árbol no compara por caso');
    return { ok: true, snap, viejos, porCaso: juez.porCaso || {}, avisos };
  } catch (e) {
    return { ok: false, line: `no pude leer lo que decidió el juez de los pedidos (${e.message}): no se perdona nada` };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Los casos de la falla de ahora que la de la base no tiene (por nombre, con el juez de los pedidos): `{ nuevos }`, o
 * `{ nuevos: null, porque }` si no se puede comparar (el juez no cargó, o un lado no trae su lista completa): entonces
 * se juzga por suite.
 */
function casosNuevos(ahora, enLaBase) {
  const juez = juezDelRepo();
  if (!juez || typeof juez.nombreDeCaso !== 'function') return { nuevos: null, porque: 'no cargó el juez de los pedidos (scripts/ci/pr-verdict.js)' };
  const lista = (f) => (f && Array.isArray(f.casos) && f.casos.length && f.casos.length < TOPE_DE_CASOS ? f.casos : null);
  const a = lista(ahora);
  const b = lista(enLaBase);
  if (!a || !b) return { nuevos: null, porque: 'falta la lista de casos de un lado' };
  // los dos lados con el mismo saneado: el motivo, que nombra los casos nuevos, no publica una ruta de la máquina
  const nombrar = (c) => juez.nombreDeCaso(saneado(String(c)));
  const deLaBase = new Set(b.map(nombrar));
  return { nuevos: [...new Set(a.map(nombrar).filter(Boolean))].filter((c) => !deLaBase.has(c)) };
}

/** Una sola línea de la salida de un comando, para el motivo. */
const ultimaLinea = (r) => String((r && (r.stderr || r.stdout)) || '').trim().split('\n').pop().slice(0, 200);

/**
 * Corre las fallas sobre la base. Devuelve `{ base, suites, heredadas }`: `suites` con el veredicto de cada una
 * (`heredada` · `no-heredada` · `no-medido`, con su motivo) y `heredadas` las fallas que dieron rojo también ahí.
 */
function medirEnLaBase(tree, fallas, ausentes, { max, timeout, assembled, privateRoot = null, publicRoot = null, coverage = false, ramaSola = true }) {
  const suites = [];
  const heredadas = [];
  const todas = (motivo) => {
    for (const f of fallas) suites.push({ ruta: rutaDe(f) || String(f && f.ruta), raiz: (f && f.entrada && f.entrada.raiz) || null, verdict: 'no-medido', motivo });
  };
  const fin = (base) => {
    for (const a of ausentes) suites.push({ ruta: String(a), raiz: null, verdict: 'no-medido', motivo: 'no medido: la suite no existe en el cambio' });
    return { base, suites, heredadas };
  };
  const g = (...a) => spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', tree, ...a], { windowsHide: true, encoding: 'utf8' });
  if (assembled && !(privateRoot && publicRoot)) { todas('no medido: el árbol armado del privado mezcla dos repos y no sé de qué repos'); return fin(null); }
  if (!fallas.length) return fin(null);
  if (assembled) return medirEnLosDosMain(fallas, ausentes, { max, timeout, privateRoot, publicRoot, suites, heredadas, todas, fin, coverage });
  if (g('rev-parse', '--is-inside-work-tree').status !== 0) { todas('no medido: el árbol no es un repo de git'); return fin(null); }
  if (g('rev-parse', '--verify', '--quiet', 'origin/main^{commit}').status !== 0) { todas('no medido: no hay origin/main contra qué medir'); return fin(null); }
  // con una mezcla de main sin cerrar, la base de la mezcla: un rojo que trajo main es heredado aunque HEAD no lo tenga
  const mb = mergeBaseWithOpenMerge('origin/main', (a) => { const r = g(...a); return { ok: r.status === 0, out: String(r.stdout || '').trim(), err: ultimaLinea(r) || `git salió ${r.status}` }; });
  const base = mb.sha || '';
  if (!base) { todas(`no medido: no pude calcular la base (${mb.error})`); return fin(null); }
  const head = g('rev-parse', 'HEAD').stdout.trim();
  const sucio = g('status', '--porcelain');
  if (head === base && sucio.status === 0 && !sucio.stdout.trim()) { todas('no medido: el árbol es la base, sin cambios'); return fin(base); }

  const medibles = losMedibles(fallas, max, suites);
  if (!medibles) return fin(base);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'heredados-base-'));
  const arbolBase = path.join(dir, 'base');
  let armado = false;
  try {
    const wt = g('worktree', 'add', '--detach', '--quiet', arbolBase, base);
    if (wt.status !== 0) {
      for (const f of medibles) suites.push({ ruta: rutaDe(f), raiz: f.entrada.raiz || null, verdict: 'no-medido', motivo: `no medido: no se pudo armar la base (${ultimaLinea(wt)})` });
      return fin(base);
    }
    armado = true;
    // el árbol que se mide puede ser una subcarpeta del repo (el portón acotado a un proyecto): en la base, la misma
    const prefijo = g('rev-parse', '--show-prefix').stdout.trim();
    const raizBase = prefijo ? path.join(arbolBase, prefijo) : arbolBase;
    correrEnLaBase(medibles, { raizBase, raizRama: ramaSola ? tree : null, dir, timeout, extra: [], suites, heredadas, coverage });
    return fin(base);
  } finally {
    if (armado) g('worktree', 'remove', '--force', arbolBase);
    fs.rmSync(dir, { recursive: true, force: true });
    g('worktree', 'prune');
  }
}

/** Las fallas que se miden (hasta `max`, con su entrada de la lista); las demás van a `suites` con su motivo. null si ninguna. */
function losMedibles(fallas, max, suites) {
  const medibles = [];
  for (const f of fallas) {
    if (!rutaDe(f)) suites.push({ ruta: String(f && f.ruta), raiz: null, verdict: 'no-medido', motivo: 'no medido: la falla no trae su entrada de suites.json' });
    else if (medibles.length < max) medibles.push(f);
    else suites.push({ ruta: rutaDe(f), raiz: f.entrada.raiz || null, verdict: 'no-medido', motivo: `no medido: pasó del tope de ${max} suites` });
  }
  if (!medibles.length) return null;
  if (!fs.existsSync(RUN_CAPPED)) {
    for (const f of medibles) suites.push({ ruta: rutaDe(f), raiz: f.entrada.raiz || null, verdict: 'no-medido', motivo: `no medido: falta ${RUN_CAPPED}` });
    return null;
  }
  return medibles;
}

/**
 * Corre cada falla sola sobre la base ya armada en `raizBase`, con el corredor de la puerta y su tope, y anota en `suites`
 * el veredicto de cada una (y en `heredadas` las que dieron rojo también ahí). `extra`: opciones más para el corredor.
 */
function correrEnLaBase(medibles, { raizBase, raizRama = null, dir, timeout, extra, suites, heredadas, coverage = false }) {
  let enLaBase = null;
  let ilegible = '';
  try {
    const d = JSON.parse(fs.readFileSync(path.join(raizBase, 'scripts', 'tests', 'suites.json'), 'utf8'));
    enLaBase = [...(d.diarias || []), ...(d.semanales || [])];
  } catch (e) { ilegible = e.code === 'ENOENT' ? '' : e.message; enLaBase = e.code === 'ENOENT' ? [] : null; }
  if (!enLaBase) {
    for (const f of medibles) suites.push({ ruta: rutaDe(f), raiz: f.entrada.raiz || null, verdict: 'no-medido', motivo: `no medido: la lista de suites de la base no se deja leer (${ilegible})` });
    return;
  }
  // las skills de la base, no las del cambio: el corredor lee la variable antes que el clon
  const env = { ...process.env };
  delete env.TYCON_SKILLS_DIR;
  // la marca con que el portón prende el juez de main no llega a la suite: en la corrida completa no estaba, y una suite
  // que corre un portón de juguete adentro prendería un juez anidado
  delete env.TYCON_MAIN_CHECK;
  // sin el medidor en la rama, tampoco el que llega heredado del ambiente: la base se mide en las mismas condiciones
  // (vacía, no borrada: Node se la vuelve a poner a un hijo cuyo ambiente no la trae; el corredor la borra antes de lanzar
  // el medidor, que con la variable vacía no arranca)
  if (!coverage) env.NODE_V8_COVERAGE = '';
  // la misma suite sola en la rama, con el mismo corredor, tope y medidor que la base (las skills de la rama, como en la
  // corrida): `{ verde: true }`, o `{ verde: false, motivo }` (roja sola también, o no se pudo medir)
  const envRama = { ...process.env };
  delete envRama.TYCON_MAIN_CHECK;
  if (!coverage) envRama.NODE_V8_COVERAGE = '';
  const correrSola = (raizR, ruta, i) => {
    const marcaR = path.join(dir, `tope-rama-${i}`);
    const r = spawnSync(process.execPath, [RUN_CAPPED, '--seconds', String(timeout), '--mark', marcaR, '--',
      process.execPath, RUNNER, raizR, path.join(dir, `rama-${i}.json`), '--suite', ruta,
      ...(coverage ? ['--coverage', path.join(dir, `cov-rama-${i}`)] : [])],
    { windowsHide: true, cwd: raizR, env: envRama, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: (timeout + 60) * 1000 });
    if (fs.existsSync(marcaR)) return { verde: false, motivo: `sola en la rama pasó el tope de ${timeout} s` };
    if (r.status === 0) return { verde: true };
    return { verde: false, motivo: r.status === 1 ? 'roja también sola en la rama' : `sola en la rama salió ${r.status}` };
  };
  medibles.forEach((f, i) => {
    const ruta = rutaDe(f);
    const raiz = f.entrada.raiz || null;
    if (!enLaBase.some((s) => s && s.ruta === ruta && (s.raiz || null) === raiz)) {
      suites.push({ ruta, raiz, verdict: 'no-medido', motivo: 'no medido: la suite no está en la base' });
      return;
    }
    const out = path.join(dir, `resumen-${i}.json`);
    const marca = path.join(dir, `tope-${i}`);
    const r = spawnSync(process.execPath, [RUN_CAPPED, '--seconds', String(timeout), '--mark', marca, '--',
      process.execPath, RUNNER, raizBase, out, '--suite', ruta, ...extra,
      // con el medidor de cobertura si la rama se midió con él: la base se mide en las mismas condiciones (issue #1855)
      ...(coverage ? ['--coverage', path.join(dir, `cov-${i}`)] : [])],
    { windowsHide: true, cwd: raizBase, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: (timeout + 60) * 1000 });
    if (fs.existsSync(marca)) { suites.push({ ruta, raiz, verdict: 'no-medido', motivo: `no medido: pasó el tope de ${timeout} s` }); return; }
    if (r.status === 0) {
      // Verde en la base, medida sola. La rama se midió en la corrida completa (con las otras suites antes y la máquina
      // cargada): para comparar en las mismas condiciones, la misma suite se corre sola también en la rama. Si ahí pasa,
      // el rojo depende del orden o de la carga de la corrida y no del cambio: avisa, no frena (issue #1855)
      const sola = raizRama ? correrSola(raizRama, ruta, i) : null;
      if (sola && sola.verde) {
        suites.push({ ruta, raiz, verdict: 'no-reproduce', motivo: 'verde sola en la base y verde sola en la rama: no se reproduce sola (orden, carga u otra suite de la corrida); no se le cobra al cambio, pero no es heredada — avisa, no frena' });
        heredadas.push(f);
        return;
      }
      suites.push({ ruta, raiz, verdict: 'no-heredada', motivo: sola && sola.motivo ? `verde en la base: el rojo es del cambio (${sola.motivo})` : 'verde en la base: el rojo es del cambio' });
      return;
    }
    let roja = null;
    if (r.status === 1) {
      try { roja = (JSON.parse(fs.readFileSync(out, 'utf8')).fallas || []).find((x) => rutaDe(x) === ruta) || null; } catch (_) { roja = null; }
    }
    // Roja en la base también: con los casos de los dos lados, un caso que la base no tenía la vuelve del cambio.
    const comp = roja ? casosNuevos(f, roja) : null;
    if (comp && comp.nuevos && comp.nuevos.length) {
      suites.push({ ruta, raiz, verdict: 'no-heredada', motivo: `roja también en la base, pero con caso(s) nuevo(s): ${comp.nuevos.join(' · ')}` });
      return;
    }
    if (roja) {
      suites.push({ ruta, raiz, verdict: 'heredada', motivo: comp.nuevos ? 'roja también en la base, sin el cambio'
        : `roja también en la base, sin el cambio (se juzgó por suite: ${comp.porque})` });
      heredadas.push(f);
    } else {
      const como = r.error ? r.error.message : (r.signal ? `cortada por ${r.signal}` : `salió ${r.status}`);
      suites.push({ ruta, raiz, verdict: 'no-medido', motivo: `no medido: en la base la suite ${como} sin dar un rojo legible` });
    }
  });
}

/**
 * En el árbol armado del privado la base es el árbol armado de los dos `origin/main` (lib/private-tree.js buildAtMain),
 * medido en el momento: un caso que la foto nocturna no conoce (una deuda que vence hoy) se perdona sólo si también falla
 * ahí. Sin `origin/main` en alguno o sin poder armarlo, cada falla queda «no medido», con el motivo.
 */
function medirEnLosDosMain(fallas, ausentes, { max, timeout, privateRoot, publicRoot, suites, heredadas, todas, fin, coverage = false }) {
  const medibles = losMedibles(fallas, max, suites);
  if (!medibles) return fin(null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'heredados-main-'));
  try {
    let armado;
    try { armado = require('./private-tree.js').buildAtMain(privateRoot, publicRoot, dir); } catch (e) {
      for (const f of medibles) suites.push({ ruta: rutaDe(f), raiz: f.entrada.raiz || null, verdict: 'no-medido', motivo: `no medido: no pude armar los dos main (${e.message})` });
      return fin(null);
    }
    const base = `${armado.private.commit.slice(0, 10)}+${armado.public.commit.slice(0, 10)}`;
    correrEnLaBase(medibles, { raizBase: armado.tree, raizRama: null, dir, timeout, extra: ['--skills', armado.skills], suites, heredadas, coverage });
    return fin(base);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function apply(tree, summaryPath, { assembled = false, privateRoot = null, publicRoot = null } = {}) {
  const lines = [];
  const max = entero('TYCON_INHERITED_BASE_MAX', 3, lines);
  const timeout = entero('TYCON_INHERITED_BASE_TIMEOUT_S', 600, lines) || 600;
  // El tercer juez corre sólo cuando quien llama lo pide (el portón pone TYCON_MAIN_CHECK=1): corrido a mano, se juzga
  // como antes. Sus topes se leen literales, para que la lista única de variables los reconozca con su lector.
  const maxMain = enteroDe(process.env.TYCON_MAIN_CHECK_MAX, 'TYCON_MAIN_CHECK_MAX', 3, lines);
  const timeoutMain = enteroDe(process.env.TYCON_MAIN_CHECK_TIMEOUT_S, 'TYCON_MAIN_CHECK_TIMEOUT_S', 600, lines) || 600;
  const mainOn = process.env.TYCON_MAIN_CHECK === '1' && maxMain > 0;
  const hayFoto = fs.existsSync(path.join(tree, JUDGE)) && fs.existsSync(path.join(tree, SNAPSHOT));
  if (!hayFoto && max === 0 && !mainOn) {
    return { code: 10, lines: [...lines, 'sin foto nocturna o sin el juez de los pedidos en el árbol: lo rojo se juzga como siempre'] };
  }
  let summary;
  try { summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8')); } catch (e) {
    return { code: 2, lines: [...lines, `el resumen de la corrida no se deja leer (${e.message}): no se perdona nada`] };
  }
  const unmeasured = Array.isArray(summary.unmeasured_suites) ? summary.unmeasured_suites : [];
  if (summary.no_medido || unmeasured.length) {
    return { code: 2, lines: [...lines, `la corrida tiene suites sin medir: no medido no es verde, no se perdona nada`] };
  }
  // la rama se midió con el medidor de cobertura (el resumen trae su sección): la base y main, también
  const coverage = Boolean(summary.coverage);
  let fallas = Array.isArray(summary.fallas) ? summary.fallas : [];
  let ausentes = Array.isArray(summary.ausentes) ? summary.ausentes : [];
  const rojos = [...new Set([...fallas.map((f) => nombre(f && f.ruta)), ...ausentes.map(nombre)])];
  if (!rojos.length) return { code: 0, lines };

  const heredadas = [];
  let snap = null;
  if (hayFoto) {
    const foto = porLaFoto(tree, rojos, fallas);
    // sin la base ni el juez de main no queda quién decida: 2; con el juez de main prendido, sigue hasta él
    if (!foto.ok && max === 0 && !mainOn) return { code: 2, lines: [...lines, foto.line] };
    if (!foto.ok) lines.push(`${foto.line}; lo rojo se mide en la base`);
    else {
      snap = foto.snap;
      for (const a of foto.avisos) lines.push(a.replace(/^suites: /, ''));
      for (const [n, c] of Object.entries(foto.porCaso)) {
        if (c.nuevos.length) lines.push(`${n}: caso(s) nuevo(s): ${c.nuevos.join(' · ')} — frena${c.viejos.length ? `; ya rojo(s) en el nocturno: ${c.viejos.join(' · ')} — avisan` : ''}`);
      }
      const viejos = foto.viejos;
      heredadas.push(...fallas.filter((f) => viejos.has(nombre(f && f.ruta))).map((f) => ({ ...f, measured_on: 'snapshot' })));
      heredadas.push(...ausentes.filter((a) => viejos.has(nombre(a))).map((a) => ({ ruta: a, ausente: true, measured_on: 'snapshot' })));
      fallas = fallas.filter((f) => !viejos.has(nombre(f && f.ruta)));
      ausentes = ausentes.filter((a) => !viejos.has(nombre(a)));
      for (const h of heredadas) lines.push(`ya estaba rojo en el nocturno (${snap.ts || 'fecha ilegible'}): ${nombre(h.ruta)} — avisa, no frena`);
    }
  }
  let baseCheck = null;
  if (max > 0 && (fallas.length || ausentes.length)) {
    // una corrida de una sola suite (`--suite`) ya la midió sola en la rama: no hay otra corrida sola con qué compararla
    const ramaSola = !summary.suite_only;
    const m = medirEnLaBase(tree, fallas, ausentes, { max, timeout, assembled, privateRoot, publicRoot, coverage, ramaSola });
    const at = new Date().toISOString();
    baseCheck = { base: m.base, at, suites: m.suites };
    const vienen = new Set(m.heredadas);
    // las que no se reproducen solas (verde en la base y verde sola en la rama) quedan con su propio origen, a la vista
    const noReproduce = new Set(m.suites.filter((s) => s.verdict === 'no-reproduce').map((s) => s.ruta));
    heredadas.push(...m.heredadas.map((f) => ({ ...f, measured_on: noReproduce.has(rutaDe(f)) ? 'branch-alone' : 'base' })));
    fallas = fallas.filter((f) => !vienen.has(f));
    for (const s of m.suites) {
      lines.push(s.verdict === 'heredada'
        ? `roja también en la base (${(m.base || '').slice(0, 10)}), sin el cambio: ${nombre(s.ruta)} — avisa, no frena`
        : `${nombre(s.ruta)}: ${s.motivo}`);
    }
    if (m.heredadas.some((f) => !noReproduce.has(rutaDe(f)))) baseCheck.inheritedBase = { sha: m.base, at };
  }
  // 3. LA PUNTA DE MAIN (lib/main-check.js): lo que la foto y la base no perdonaron se mide sobre la última versión de
  // origin/main. Lo que main también tiene roto, con los mismos casos, es de main: sigue rojo en el resumen (el informe
  // y lo guardado de la completa roja lo ven rojo, como hoy) y queda nombrado en `main_fails`; si no queda otra cosa
  // roja, la corrida espera a main (78). Un «no sé» deja el rojo como de la historia: nadie espera por un «no sé».
  let mainCheck = null;
  let esperaMain = false;
  if (mainOn && (fallas.length || ausentes.length)) {
    const m = require('./main-check.js').judge({ tree, fallas, ausentes, assembled, max: maxMain, timeout: timeoutMain, coverage });
    mainCheck = { sha: m.sha, at: m.at, suites: m.suites };
    lines.push(...m.lines);
    const deMain = m.suites.filter((s) => s.verdict === 'main-falla');
    for (const s of m.suites) {
      lines.push(s.verdict === 'main-falla'
        ? `de main: ${nombre(s.ruta)} — ${s.motivo} (${(m.sha || '').slice(0, 10)}); no es de la historia`
        : `${nombre(s.ruta)}: ${s.motivo}`);
    }
    summary.main_fails = deMain.map((s) => s.ruta);
    esperaMain = deMain.length > 0 && m.suites.every((s) => s.verdict === 'main-falla') && deMain.length === fallas.length && !ausentes.length;
    if (esperaMain) summary.waiting_on_main = { sha: m.sha, suites: deMain.map((s) => ({ ruta: s.ruta, raiz: s.raiz, casos: s.casos, ...(coverage ? { coverage: true } : {}) })) };
  }
  if (heredadas.length || baseCheck || mainCheck) {
    summary.fallas = fallas;
    summary.ausentes = ausentes;
    if (heredadas.length) {
      summary.inherited = { snapshot_ts: snap ? snap.ts || null : null, snapshot_build: snap ? snap.build || null : null, suites: heredadas };
      if (baseCheck && baseCheck.inheritedBase) summary.inherited.base = baseCheck.inheritedBase;
    }
    if (baseCheck) {
      delete baseCheck.inheritedBase;
      summary.base_check = baseCheck;
    }
    if (mainCheck) summary.main_check = mainCheck;
    const tmpOut = `${summaryPath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpOut, `${JSON.stringify(summary, null, 2)}\n`);
    fs.renameSync(tmpOut, summaryPath);
  }
  if (esperaMain) return { code: 78, lines };
  return { code: fallas.length + ausentes.length ? 1 : 0, lines };
}

module.exports = { apply, casosNuevos, medirEnLaBase };

if (require.main === module) {
  const [cmd, tree, summaryPath, ...resto] = process.argv.slice(2);
  const opciones = { assembled: false, privateRoot: null, publicRoot: null };
  let malo = false;
  for (let i = 0; i < resto.length; i++) {
    if (resto[i] === '--assembled') opciones.assembled = true;
    else if (resto[i] === '--private' && resto[i + 1]) opciones.privateRoot = resto[++i];
    else if (resto[i] === '--public' && resto[i + 1]) opciones.publicRoot = resto[++i];
    else malo = true;
  }
  if (cmd !== 'apply' || !tree || !summaryPath || malo) {
    process.stderr.write('uso: node inherited-reds.js apply <árbol> <resumen suites.json> [--assembled [--private <raíz> --public <raíz>]]\n');
    process.exitCode = 2;
  } else {
    const r = apply(tree, summaryPath, opciones);
    for (const l of r.lines) process.stderr.write(`🟡 [test-gate] ${l}\n`);
    process.exitCode = r.code;
  }
}
