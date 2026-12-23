#!/usr/bin/env node
/**
 * shell-readers-differential.test.js — los lectores de comandos del arnés contra un mismo corpus, y el corpus contra un
 * parser de referencia.
 *
 * No se unifica el código de los lectores: se unifica la verdad esperada. El corpus
 * (`scripts/tests/fixtures/shell-corpus.jsonl`) trae cada comando con su partición correcta; cada lector del inventario
 * (`scripts/tests/fixtures/shell-readers.json`) lo parte con su propio código, y la prueba exige una de tres cosas:
 * coincide, el lector lo declara ilegible, o la diferencia está en la lista de excepciones con su motivo. Cada excepción
 * nombra su lector, su forma y los comandos exactos que excusa (`casos`): otro comando de la misma forma que difiera da
 * rojo. Un caso que ya no difiere también da rojo, para que la lista no crezca sola.
 *
 * El parser de referencia es `shfmt` (sólo en pruebas). Sin él en el PATH, esa parte dice «no medido» y no cuenta como
 * verde; la parte entre lectores corre igual. Sólo la CI lo instala, con versión y suma fijas: no lo pide ninguna máquina.
 *
 * 🔴 Las mutaciones que más pesan: T7 (un lector que parte distinto pasa en silencio, o una excepción sin uso queda),
 * T3 y T22 (una diferencia o un lector que tira se cuentan como ilegible), T9 (sin la referencia, la prueba da verde).
 *
 * Correr: node --test scripts/tests/shell-readers-differential.test.js
 *
 * stable-data: el corpus y el inventario son archivos fijos; la referencia es una versión fija de shfmt.
 */
'use strict';
// tmp-de-la-maquina: «/tmp» aparece sólo como texto de comandos y carpeta de trabajo de juguete que los lectores leen;
// nada se escribe ahí. La carpeta de verdad de la prueba sale de os.tmpdir() con mkdtemp.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const L = require(path.join(ROOT, 'scripts', 'tests', 'lib', 'shell-readers.js'));

const CORPUS = L.leerCorpus();
const INV = L.leerInventario();

/**
 * Compara cada comando con cada adaptador. Devuelve las diferencias sin excusa, las excepciones sin uso y la cuenta.
 * `adaptadores` y `excepciones` se pueden cambiar para probar la propia prueba.
 */
function diferencial({ corpus = CORPUS, adaptadores = L.ADAPTADORES, excepciones = INV.excepciones } = {}) {
  const excusa = new Map(excepciones.map((e) => [`${e.lector}|${e.forma}`, { ...e, usados: new Set() }]));
  const sinExcusa = [];
  const ilegibles = {};
  for (const c of corpus) {
    for (const [lector, adaptar] of Object.entries(adaptadores)) {
      let leido;
      try { leido = adaptar(c.cmd); } catch (e) {
        sinExcusa.push({ lector, renglon: c.renglon, cmd: c.cmd, error: e.message });
        continue;
      }
      if (leido && leido.ilegible) { ilegibles[lector] = (ilegibles[lector] || 0) + 1; continue; }
      const d = L.comparar(c.esperado, leido);
      if (!d) continue;
      const e = excusa.get(`${lector}|${c.forma}`);
      if (e && (e.casos || []).includes(c.cmd)) { e.usados.add(c.cmd); continue; }
      sinExcusa.push({ lector, renglon: c.renglon, forma: c.forma, cmd: c.cmd, ...d });
    }
  }
  // una excepción sobra entera si no excusó nada, y en parte si alguno de sus casos ya no difiere
  const sinUso = [...excusa.values()].filter((e) => adaptadores[e.lector] && (e.casos || []).some((c) => !e.usados.has(c)))
    .map((e) => ({ lector: e.lector, forma: e.forma, sobran: e.casos.filter((c) => !e.usados.has(c)) }));
  return { sinExcusa, sinUso, ilegibles, comandos: corpus.length, lectores: Object.keys(adaptadores).length, excepciones: excepciones.length };
}

const muestra = (x) => JSON.stringify(x, null, 1).slice(0, 4000);

test('T1 Corpus_TieneLaParticionYElOrigen_DeCadaRenglon @story-10.12 @ac-1', () => {
  assert.ok(CORPUS.length >= 300, `el corpus tiene ${CORPUS.length} comandos; pide al menos 300`);
  const malos = CORPUS.filter((c) => typeof c.cmd !== 'string' || !c.esperado || !Array.isArray(c.esperado.segmentos)
    || !/^(banco|arreglo|forma):\S/.test(c.origen || '') || typeof c.forma !== 'string'
    || c.esperado.segmentos.some((s) => !Array.isArray(s.palabras) || s.palabras.some((p) => typeof p !== 'string')));
  assert.deepStrictEqual(malos.map((c) => c.renglon), [], 'renglones sin partición esperada, sin forma o sin origen');
});

test('T2 Corpus_CubreLasFormasDeLaTabla @story-10.12 @ac-2', () => {
  const formas = new Set(CORPUS.map((c) => c.forma));
  const pedidas = ['comillas-simples', 'comillas-dobles', 'comillas-pegadas', 'comillas-mezcladas', 'barra', 'ansi-c', 'y', 'o',
    'punto-y-coma', 'tuberia', 'tuberia-con-error', 'segundo-plano', 'renglones', 'redireccion', 'redireccion-fd', 'heredoc',
    'heredoc-con-comillas', 'heredoc-tab', 'heredoc-dos', 'sustitucion', 'sustitucion-anidada', 'comilla-invertida',
    'proceso', 'subshell', 'grupo', 'bash-c', 'asignacion', 'envoltorio', 'comentario', 'llaves', 'case', 'if', 'bucle'];
  assert.deepStrictEqual(pedidas.filter((f) => !formas.has(f)), [], 'formas sin ningún comando en el corpus');
  assert.ok(CORPUS.some((c) => /^arreglo:/.test(c.origen)), 'el corpus no trae comandos de los arreglos de los frenos');
  assert.ok(CORPUS.some((c) => /^banco:/.test(c.origen)), 'el corpus no trae comandos del banco');
});

test('T3 Diferencial_DosLectoresDistintos_DaRojo @story-10.12 @ac-3', () => {
  const corpus = [{ renglon: 1, forma: 'y', origen: 'forma:y', cmd: 'a && b', esperado: { segmentos: [{ palabras: ['a'] }, { palabras: ['b'] }] } }];
  const r = diferencial({ corpus, excepciones: [], adaptadores: {
    bueno: () => ({ segmentos: [{ palabras: ['a'] }, { palabras: ['b'] }] }),
    malo: () => ({ segmentos: [{ palabras: ['a', '&&', 'b'] }] }),
  } });
  assert.strictEqual(r.sinExcusa.length, 1);
  assert.strictEqual(r.sinExcusa[0].lector, 'malo');
  assert.deepStrictEqual(r.sinExcusa[0].obtenido, [['a', '&&', 'b']]);
  assert.deepStrictEqual(r.sinExcusa[0].esperado, [['a'], ['b']]);
});

test('T4 Diferencial_IlegibleNoCuentaComoDiferencia @story-10.12 @ac-3', () => {
  const corpus = [{ renglon: 1, forma: 'comillas-simples', origen: 'forma:x', cmd: "echo 'a", esperado: { segmentos: [{ palabras: ['echo', 'a'] }] } }];
  const r = diferencial({ corpus, excepciones: [], adaptadores: { prudente: () => ({ ilegible: true }) } });
  assert.deepStrictEqual(r.sinExcusa, []);
  assert.strictEqual(r.ilegibles.prudente, 1);
});

test('T5 Inventario_LectorSinAdaptadorNiMotivo_DaRojo @story-10.12 @ac-4', () => {
  const revisar = (inv) => inv.lectores.filter((l) => !(l.adaptador && L.ADAPTADORES[l.nombre])
    && !(typeof l.sin_adaptador === 'string' && l.sin_adaptador.trim().length > 20));
  assert.deepStrictEqual(revisar({ lectores: [{ nombre: 'nuevo', archivo: 'x.js' }] }).map((l) => l.nombre), ['nuevo']);
  // el inventario real: los trece (el freno de producción ya no lleva copia del lector), cada uno con su adaptador o su
  // motivo, y cada archivo existe
  assert.strictEqual(INV.lectores.length, 13);
  assert.deepStrictEqual(revisar(INV).map((l) => l.nombre), []);
  for (const l of INV.lectores) assert.ok(fs.existsSync(path.join(ROOT, l.archivo)), `no existe ${l.archivo}`);
  // y cada adaptador nombra a un lector del inventario
  const nombres = new Set(INV.lectores.map((l) => l.nombre));
  assert.deepStrictEqual(Object.keys(L.ADAPTADORES).filter((n) => !nombres.has(n)), []);
});

test('T6 Excepciones_LaQueYaNoHaceFalta_DaRojo @story-10.12 @ac-5', () => {
  const corpus = [{ renglon: 1, forma: 'y', origen: 'forma:y', cmd: 'a && b', esperado: { segmentos: [{ palabras: ['a'] }, { palabras: ['b'] }] } }];
  const r = diferencial({ corpus, adaptadores: { bueno: () => ({ segmentos: [{ palabras: ['a'] }, { palabras: ['b'] }] }) },
    excepciones: [{ lector: 'bueno', forma: 'y', clase: 'defecto-conocido', motivo: 'ya lo arreglaron', casos: ['a && b'] }] });
  assert.strictEqual(r.sinUso.length, 1);
  // la excepción excusa sus comandos, no la forma entera: otro comando de la misma forma que difiere da rojo
  const dos = [...corpus, { renglon: 2, forma: 'y', origen: 'forma:y', cmd: 'c && d', esperado: { segmentos: [{ palabras: ['c'] }, { palabras: ['d'] }] } }];
  const r2 = diferencial({ corpus: dos, adaptadores: { malo: () => ({ segmentos: [{ palabras: ['x'] }] }) },
    excepciones: [{ lector: 'malo', forma: 'y', clase: 'defecto-conocido', motivo: 'lee mal el primero, y sólo ése', casos: ['a && b'] }] });
  assert.deepStrictEqual(r2.sinExcusa.map((d) => d.cmd), ['c && d']);
  assert.strictEqual(r2.sinUso.length, 0);
  // cada excepción real trae su lector, su forma, su clase y un motivo
  for (const e of INV.excepciones) {
    assert.ok(L.ADAPTADORES[e.lector], `excepción de un lector sin adaptador: ${e.lector}`);
    assert.ok(['a-proposito', 'defecto-conocido'].includes(e.clase), `clase desconocida: ${e.clase}`);
    assert.ok(typeof e.motivo === 'string' && e.motivo.length > 20, `excepción sin motivo: ${e.lector}|${e.forma}`);
    assert.ok(Array.isArray(e.casos) && e.casos.length > 0, `excepción sin los comandos que excusa: ${e.lector}|${e.forma}`);
  }
});

test('T7 Diferencial_CorpusReal_EnVerde @story-10.12 @ac-3 @ac-6', () => {
  const r = diferencial();
  const porClase = {};
  for (const e of INV.excepciones) porClase[e.clase] = (porClase[e.clase] || 0) + 1;
  // la cuenta, a la vista en la salida de la prueba
  console.log(`diferencial: ${r.comandos} comandos · ${r.lectores} lectores · ${r.excepciones} excepciones declaradas `
    + `(${Object.entries(porClase).map(([k, v]) => `${v} ${k}`).join(', ')}) · ilegibles: `
    + (Object.entries(r.ilegibles).map(([k, v]) => `${k} ${v}`).join(', ') || 'ninguno'));
  assert.deepStrictEqual(r.sinExcusa.length, 0, `diferencias sin excepción:\n${muestra(r.sinExcusa.slice(0, 10))}`);
  assert.deepStrictEqual(r.sinUso.map((e) => `${e.lector}|${e.forma}`), [], 'excepciones que ya no hacen falta: sacalas de shell-readers.json');
});

// ── las formas que el lector común no lee, contra el corpus ───────────────────────────────────────────────────────
// La lista cerrada `FORMAS_SIN_LEER` y el corpus se cuidan entre sí: cada forma tiene al menos un comando que la declara
// (`esperado.formasSinLeer`), el lector la reporta en ese comando, ningún caso declara una forma que la lista no tiene, y
// ningún comando del corpus da una forma sin declararla (una forma que empieza a saltar en comandos de todos los días se
// ve acá).
const LECTOR_COMUN = require(path.join(ROOT, 'scripts', 'lib', 'shell-parse.js'));
function formasContraCorpus({ lista = LECTOR_COMUN.FORMAS_SIN_LEER, corpus = CORPUS,
  leer = (cmd) => LECTOR_COMUN.leerComando(cmd, { cwd: '/tmp', home: '/home/x' }).formasSinLeer.map((f) => f.forma) } = {}) {
  const declaradas = (c) => (c.esperado && Array.isArray(c.esperado.formasSinLeer) ? c.esperado.formasSinLeer : []);
  const sinCaso = lista.filter((f) => !corpus.some((c) => declaradas(c).includes(f)));
  const inventadas = corpus.flatMap((c) => declaradas(c).filter((f) => !lista.includes(f)).map((f) => ({ renglon: c.renglon, forma: f })));
  const noReportadas = []; const sinDeclarar = [];
  for (const c of corpus) {
    const dadas = new Set(leer(c.cmd));
    for (const f of declaradas(c)) if (lista.includes(f) && !dadas.has(f)) noReportadas.push({ renglon: c.renglon, forma: f, cmd: c.cmd });
    for (const f of dadas) if (!declaradas(c).includes(f)) sinDeclarar.push({ renglon: c.renglon, forma: f, cmd: c.cmd });
  }
  return { sinCaso, inventadas, noReportadas, sinDeclarar };
}

test('Corpus_CadaFormaTieneSuCaso @story-10.32 @ac-3', () => {
  const limpio = { sinCaso: [], inventadas: [], noReportadas: [], sinDeclarar: [] };
  assert.deepStrictEqual(formasContraCorpus(), limpio, 'la lista de formas sin leer y el corpus no coinciden');
  // una forma de la lista sin ningún caso en el corpus: rojo, y la nombra
  const sinEval = CORPUS.filter((c) => !((c.esperado.formasSinLeer || []).includes('eval')));
  assert.deepStrictEqual(formasContraCorpus({ corpus: sinEval }).sinCaso, ['eval']);
  const conOtra = formasContraCorpus({ lista: [...LECTOR_COMUN.FORMAS_SIN_LEER, 'forma-nueva'] });
  assert.deepStrictEqual(conOtra.sinCaso, ['forma-nueva']);
  // un caso con una forma que la lista no tiene: rojo, y la nombra
  const inventado = [...CORPUS, { renglon: 9999, forma: 'simple', origen: 'forma:simple', cmd: 'ls', esperado: { segmentos: [{ palabras: ['ls'] }], formasSinLeer: ['forma-inventada'] } }];
  assert.deepStrictEqual(formasContraCorpus({ corpus: inventado }).inventadas, [{ renglon: 9999, forma: 'forma-inventada' }]);
  // un lector que deja de reportar una forma, y uno que la reporta donde el corpus no la declara
  assert.ok(formasContraCorpus({ leer: () => [] }).noReportadas.some((x) => x.forma === 'coproc'), 'un lector mudo deja formas sin reportar');
  const deMas = formasContraCorpus({ leer: (cmd) => (cmd === 'ls' ? ['eval'] : LECTOR_COMUN.leerComando(cmd, { cwd: '/tmp', home: '/home/x' }).formasSinLeer.map((f) => f.forma)),
    corpus: [...CORPUS, { renglon: 9998, forma: 'simple', origen: 'forma:simple', cmd: 'ls', esperado: { segmentos: [{ palabras: ['ls'] }] } }] });
  assert.deepStrictEqual(deMas.sinDeclarar, [{ renglon: 9998, forma: 'eval', cmd: 'ls' }]);
});

test('T22 Diferencial_LectorQueTira_DaRojo @story-10.12 @ac-20', () => {
  const corpus = [{ renglon: 1, forma: 'y', origen: 'forma:y', cmd: 'a && b', esperado: { segmentos: [{ palabras: ['a'] }] } }];
  const r = diferencial({ corpus, excepciones: [], adaptadores: { roto: () => { throw new Error('se cayó'); } } });
  assert.strictEqual(r.sinExcusa.length, 1);
  assert.match(r.sinExcusa[0].error, /se cayó/);
  assert.strictEqual(r.ilegibles.roto, undefined);
});

// ── el parser de referencia ──────────────────────────────────────────────────────────────────────────
const SHFMT = L.buscarShfmt();

test('T8 Referencia_DistintoDelCorpus_DaRojo @story-10.12 @ac-7', (t) => {
  if (!SHFMT) {
    // NFR4: lo que no se midió no es verde. La prueba no falla en una máquina sin shfmt, pero lo dice y se marca
    t.todo('no medido: falta shfmt en el PATH (la CI de Linux lo trae)');
    console.log('referencia: no medido: falta shfmt');
    return;
  }
  const distintos = [];
  let declarados = 0;
  for (const c of CORPUS) {
    const r = L.referencia(c.cmd, SHFMT);
    const d = r.ilegible ? { error: r.error } : L.comparar(c.esperado, r, { estricto: true });
    if (!d) continue;
    if (c.referencia_difiere) { declarados++; continue; }
    distintos.push({ renglon: c.renglon, cmd: c.cmd, ...d });
  }
  console.log(`referencia: ${CORPUS.length} comandos contra shfmt · ${declarados} diferencias declaradas`);
  assert.deepStrictEqual(distintos.length, 0, `el corpus y shfmt difieren:\n${muestra(distintos.slice(0, 10))}`);
  // una diferencia declarada que ya no existe también es rojo
  const sobran = CORPUS.filter((c) => c.referencia_difiere && !L.comparar(c.esperado, L.referencia(c.cmd, SHFMT), { estricto: true }));
  assert.deepStrictEqual(sobran.map((c) => c.renglon), [], 'renglones con referencia_difiere que ya coinciden');
});

test('T9 Referencia_SinShfmt_DiceNoMedido @story-10.12 @ac-9', () => {
  assert.strictEqual(L.buscarShfmt({ PATH: path.join(ROOT, 'scripts', 'tests', 'fixtures', 'no-hay-nada-aca') }), null);
  // y lo encuentra con un PATH que sólo trae su carpeta, sin `which` ni nada más
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'shfmt-falso-'));
  const falso = path.join(dir, process.platform === 'win32' ? 'shfmt.exe' : 'shfmt');
  fs.writeFileSync(falso, '#!/bin/sh\n', { mode: 0o755 });
  try { assert.strictEqual(L.buscarShfmt({ PATH: dir }), falso); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  // y la parte entre lectores no depende de shfmt: el corpus trae lo esperado escrito
  assert.ok(CORPUS.every((c) => c.esperado && c.esperado.segmentos));
});

test('T10 Referencia_SoloLaCarganPruebas @story-10.12 @ac-8', () => {
  const dirs = ['scripts/hooks', 'scripts/lib', 'skills/tycon-pipeline/scripts', 'scripts/production'];
  const hallados = [];
  const recorrer = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'tests' && e.name !== 'node_modules') recorrer(p); continue; }
      if (!/\.(js|cjs|sh|ps1)$/.test(e.name)) continue;
      const t = fs.readFileSync(p, 'utf8');
      if (/\bshfmt\b|tree-sitter|mvdan\.cc\/sh/.test(t)) hallados.push(path.relative(ROOT, p));
    }
  };
  for (const d of dirs) recorrer(path.join(ROOT, d));
  assert.deepStrictEqual(hallados, [], 'un freno o una biblioteca nombra el parser de referencia');
});

test('T25 Corpus_FormasDeWindows @story-10.12 @ac-23', () => {
  const formas = new Set(CORPUS.map((c) => c.forma));
  const pedidas = ['win-ruta-gitbash', 'win-ruta-unidad', 'win-barras-invertidas', 'win-cd-delante', 'win-pushd', 'win-git-C', 'win-cmd'];
  assert.deepStrictEqual(pedidas.filter((f) => !formas.has(f)), [], 'formas de Windows que el corpus no trae');
  // y cada una con lo que la nombra: una forma no cubre cualquier renglón
  const de = (f) => CORPUS.filter((c) => c.forma === f).map((c) => c.cmd);
  assert.ok(de('win-ruta-gitbash').every((c) => /(^|\s)\/[a-z]\//.test(c)), 'una ruta de Git Bash (/c/…) en cada renglón');
  assert.ok(de('win-ruta-unidad').every((c) => /\b[A-Z]:/.test(c)), 'una unidad (C:) en cada renglón');
  assert.ok(de('win-barras-invertidas').every((c) => /[A-Z]:\\/.test(c)), 'una ruta con barras invertidas en cada renglón');
  assert.ok(de('win-pushd').every((c) => /^pushd /.test(c)) && de('win-git-C').every((c) => /git -C /.test(c)));
  assert.ok(de('win-cd-delante').every((c) => /^cd \S/.test(c)) && de('win-cmd').every((c) => /^cmd(\.exe)? /.test(c)));
  // una barra citada se compara tal cual: un lector que la saca dentro de comillas difiere
  const citada = { segmentos: [{ palabras: ['rm', 'C:\\Users\\x'] }] };
  assert.ok(L.comparar(citada, { segmentos: [{ palabras: ['rm', 'C:Usersx'] }] }), 'se comió la barra citada');
  assert.strictEqual(L.comparar(citada, { segmentos: [{ palabras: ['rm', 'C:\\Users\\x'] }] }), null);
  // donde el shell ya la sacó (sin comillas), se tolera que un lector la deje
  assert.strictEqual(L.comparar({ segmentos: [{ palabras: ['rm', 'C:Usersx'] }] }, { segmentos: [{ palabras: ['rm', 'C:\\Users\\x'] }] }), null);
});

test('T26 CI_WindowsInstalaShfmt @story-10.12 @ac-24', () => {
  const ci = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const ini = ci.indexOf('\n  windows-pr:');
  assert.ok(ini > 0, 'no encuentro el trabajo windows-pr');
  const fin = ci.indexOf('\n  quality:', ini);
  const job = ci.slice(ini, fin > 0 ? fin : undefined);
  const paso = job.indexOf('El parser de referencia de los lectores de comandos');
  assert.ok(paso > 0 && paso < job.indexOf('El escenario de Windows de este pedido'), 'shfmt se instala antes del escenario');
  assert.match(job, /SHFMT_VERSION: v\d+\.\d+\.\d+/);
  assert.match(job, /SHFMT_SUM: h1:[A-Za-z0-9+/]{43}=/);
  assert.match(job, /grep -qxF "\$\{SHFMT_SUM\}"/, 'compara la suma antes de usarlo');
  // la diferencial es una de las suites de los frenos que corre la Windows del pedido
  const W = require(path.join(ROOT, 'scripts', 'ci', 'windows-pr.js'));
  assert.ok(W.BRAKE_SUITES.test('shell-readers-differential.test.js'));
});

test('T27 Shfmt_NoEsRequisitoFueraDeLaCI @story-10.12 @ac-22', () => {
  // ni el instalador ni sus guiones lo nombran: no es requisito de ninguna máquina
  const hallados = [];
  const mirar = (p) => { if (/\bshfmt\b|mvdan\.cc\/sh/.test(fs.readFileSync(p, 'utf8'))) hallados.push(path.relative(ROOT, p)); };
  const recorrer = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!['tests', 'node_modules'].includes(e.name)) recorrer(p); continue; }
      if (/\.(js|cjs|mjs|sh|ps1|json)$/.test(e.name)) mirar(p);
    }
  };
  for (const d of ['scripts/setup', 'npm', 'install']) recorrer(path.join(ROOT, d));
  for (const f of fs.readdirSync(ROOT)) if (/^install.*\.(sh|ps1|js)$/.test(f)) mirar(path.join(ROOT, f));
  assert.deepStrictEqual(hallados, [], 'el instalador nombra shfmt');
  // y sin shfmt, la comparación dice «no medido» (T8 y T9), nunca rojo
  assert.strictEqual(L.buscarShfmt({ PATH: path.join(ROOT, 'scripts', 'tests', 'fixtures', 'no-hay-nada-aca') }), null);
});

test('T23 CI_ShfmtConVersionYSuma @story-10.12 @ac-10', () => {
  const ci = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(ci, /SHFMT_VERSION: v\d+\.\d+\.\d+/, 'el paso de shfmt no fija la versión');
  assert.match(ci, /SHFMT_SUM: h1:[A-Za-z0-9+/]{43}=/, 'el paso de shfmt no fija la suma del módulo');
  assert.match(ci, /grep -qxF "\$\{SHFMT_SUM\}" "\$\(go env GOMODCACHE\)\/cache\/download\/mvdan\.cc\/sh\/v3\/@v\/\$\{SHFMT_VERSION\}\.ziphash"/, 'el paso de shfmt no compara la suma antes de usarlo');
});

test('T24 Lectores_ExportarElPartidor_NoCambiaNada @story-10.12 @ac-21', () => {
  const exportados = [
    [['integrations', 'github', 'scripts', 'command-reader.js'], ['segmentosConCorte']],
    [['skills', 'tycon-pipeline', 'scripts', 'lib', 'stash-guard.js'], ['palabras']],
    [['skills', 'tycon-pipeline', 'scripts', 'on-deprecated-edit.js'], ['comandos', 'palabras']],
    [['skills', 'tycon-pipeline', 'scripts', 'lib', 'bash-gate-words.js'], ['palabrasDelComando']],
  ];
  for (const [ruta, nombres] of exportados) {
    const m = require(path.join(ROOT, ...ruta));
    for (const n of nombres) assert.strictEqual(typeof m[n], 'function', `${ruta.join('/')} no exporta ${n}`);
  }
});
